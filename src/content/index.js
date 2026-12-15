/* --------------------------------------------------------------------------
 * Content-script entry point.
 *
 * Boot: settings → dictionary → scan the document for editable regions →
 * observe. Nothing here writes into the page's editors except the word the
 * user explicitly picks, and that goes through execCommand / setRangeText so
 * Gmail's own model stays in sync.
 * ------------------------------------------------------------------------ */

import { api, loadSettings, loadChecker, saveError } from './api.js';
import { LayoutWatcher } from './layout.js';
import { Overlay } from './overlay.js';
import { EditorSession, ignoreKey } from './session.js';

const MARK = 'data-spell-squid';
const RUN_FLAG = 'data-spell-squid-run';

/* Attribute flips that move content without resizing anything: Gmail adds a
 * class to the compose window to grow its Cc/Bcc row, and removes it on blur.
 * They are not reasons to rescan the document, only to re-measure the marks. */
const LAYOUT_ATTRS = new Set(['class', 'style', 'hidden', 'aria-hidden', 'aria-expanded']);

const state = {
  settings: null,
  checker: null,
  overlay: new Overlay(),
  layout: new LayoutWatcher(repaintSession),
  sessions: new Map(), // element → session
  byId: new Map(), // session id → session
  observedRoots: new Set(), // shadow roots with their own observer
  rootObservers: [],
  active: false,
};

let scanTimer = 0;
let scrollPending = false;
let statsTimer = 0;
let statsPending = null;
let observer = null;

/* ------------------------------------------------------------------ boot */

async function boot() {
  if (document.documentElement.getAttribute(RUN_FLAG) === '1') return;
  // Set before the first await: "never injected" and "injected then failed"
  // must be distinguishable from the page console.
  document.documentElement.setAttribute(RUN_FLAG, '1');

  try {
    state.settings = await loadSettings();
    state.overlay.attachSessions(state.byId);
    state.overlay.onActivate = handleCardAction;

    state.checker = await loadChecker(state.settings.personal);

    applySettings({ initial: true });
    watch();
    globalThis.__spellSquid = { state, scan, applySettings };
    document.documentElement.setAttribute('data-spell-squid-ready', '1');
  } catch (error) {
    console.warn('[spell-squid] failed to start:', error);
    await saveError(error);
  }
}

function applySettings({ initial = false } = {}) {
  const { enabled, suppressNative } = state.settings;
  state.active = Boolean(enabled);

  if (!state.active) {
    for (const session of state.sessions.values()) {
      session.dispose();
      state.layout.untrack(session);
    }
    state.sessions.clear();
    state.byId.clear();
    state.overlay.clearAll();
    return;
  }

  scan();
  for (const session of state.sessions.values()) {
    session.setNativeSpellcheck(suppressNative);
    session.schedule(initial ? 0 : 40);
  }
}

/* ------------------------------------------------------------------ scan */

function isSearchish(el) {
  if (el.getAttribute('role') === 'searchbox') return true;
  if (el.type === 'search') return true;
  const hints = [el.name, el.id, el.getAttribute('aria-label'), el.placeholder]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return /search|filter|query|omni/.test(hints);
}

function isVisible(el) {
  // Hidden inputs (Gmail keeps several, e.g. `hist_state`) must never be
  // checked: they produce issues nobody can see or click.
  return el.getClientRects().length > 0;
}

function isCheckableField(el) {
  if (el.disabled || el.readOnly) return false;
  if (el.hasAttribute(`${MARK}-skip`)) return false;
  if (!isVisible(el)) return false;
  const type = (el.getAttribute('type') || 'text').toLowerCase();
  if (el.tagName === 'INPUT' && !['text', 'search', 'email', 'url', 'tel'].includes(type)) return false;
  // A site that says "do not check this field" wins — unless the attribute is
  // ours (we set spellcheck=false to stop Firefox double-flagging).
  if (el.getAttribute('spellcheck') === 'false' && !el.hasAttribute('data-spell-squid-native')) return false;
  if (isSearchish(el)) return false;
  return true;
}

/* --------------------------------------------------------- editor discovery

 * Gmail's compose body is not reliably a `[contenteditable]` element: in the
 * current build the page carries no contenteditable attribute at all, and the
 * editor is only identifiable by what the caret is in. So discovery follows the
 * caret as well as the selector, which also covers editors inside an open
 * shadow root and documents running with designMode.
 */

function deepActiveElement(root = document) {
  let el = root.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

/** Nearest ancestor (crossing shadow boundaries) whose computed editability is on. */
function editableAncestor(node) {
  let el = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
  while (el) {
    if (el.isContentEditable && el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') return el;
    if (el.parentElement) {
      el = el.parentElement;
      continue;
    }
    const root = typeof el.getRootNode === 'function' ? el.getRootNode() : null;
    if (root && root.host) {
      el = root.host;
      continue;
    }
    break;
  }
  return null;
}

/** The editable region a node belongs to, by editability or designMode. */
function editableForNode(node) {
  const direct = editableAncestor(node);
  if (direct) return direct;
  const el = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
  const doc = el?.ownerDocument;
  if (doc?.designMode === 'on' && doc.body) return doc.body;
  return null;
}

function attach(el) {
  if (!el || state.sessions.has(el)) return null;
  if (el.parentElement?.closest(`[${MARK}="editor"]`)) return null;
  const kind = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' ? 'field' : 'ce';
  const session = new EditorSession(el, kind, {
    checker: state.checker,
    overlay: state.overlay,
    onChecked,
  });
  state.sessions.set(el, session);
  state.byId.set(session.id, session);
  session.setNativeSpellcheck(state.settings.suppressNative);
  state.layout.track(session);
  session.schedule(80);
  observeRootOf(el);
  return session;
}

function scan() {
  if (!state.active) return;
  const found = new Set();

  for (const el of document.querySelectorAll('[contenteditable]')) {
    const value = el.getAttribute('contenteditable');
    if (value === 'false' || value === 'inherit') continue;
    if (!el.isContentEditable) continue;
    if (el.closest(`#spell-squid-host, script, style, [${MARK}-skip]`)) continue;
    if (el.parentElement?.closest(`[${MARK}="editor"]`)) continue; // nested inside a watched editor
    found.add(el);
  }

  for (const el of document.querySelectorAll('input, textarea')) {
    if (!isCheckableField(el)) continue;
    if (el.parentElement?.closest(`[${MARK}="editor"]`)) continue;
    found.add(el);
  }

  // The editor the caret is in, whatever shape it has.
  const focused = editableForNode(deepActiveElement());
  if (focused && !focused.closest(`#spell-squid-host, [${MARK}-skip]`)) found.add(focused);

  for (const el of found) {
    attach(el);
  }

  for (const [el, session] of [...state.sessions]) {
    if (el.isConnected && found.has(el)) continue;
    session.dispose();
    state.layout.untrack(session);
    state.sessions.delete(el);
    state.byId.delete(session.id);
  }

  publishStats('scan');
}

/**
 * MutationObserver on documentElement cannot see inside a shadow root, so an
 * editor discovered there gets its own observer.
 */
function observeRootOf(el) {
  const root = typeof el.getRootNode === 'function' ? el.getRootNode() : null;
  if (!root || !root.host || state.observedRoots.has(root)) return;
  state.observedRoots.add(root);
  const observer = new MutationObserver(onMutations);
  observer.observe(root, { childList: true, subtree: true, characterData: true });
  state.rootObservers.push(observer);
}

function scheduleScan(delay = 500) {
  clearTimeout(scanTimer);
  scanTimer = setTimeout(scan, delay);
}

function describeElement(el) {
  if (!el) return null;
  const label = el.getAttribute?.('aria-label') || el.getAttribute?.('name')
    || String(el.className || '').slice(0, 28) || el.tagName;
  const root = typeof el.getRootNode === 'function' ? el.getRootNode() : null;
  return `${el.tagName}:${label} | editable=${el.isContentEditable}`
    + ` | shadowHost=${Boolean(root?.host)} | designMode=${el.ownerDocument?.designMode}`
    + ` | iframe=${window.top !== window} | on=${state.sessions.has(el)}`;
}

/**
 * Publish a page-visible summary of what the extension is doing.
 *
 * Firefox content scripts are sandboxed, so the page console cannot reach
 * `window.__spellSquid`. A single attribute on <html> is the only cheap way to
 * answer, from the page, "did it attach to the compose body, did it read any
 * words, did it flag anything" — which are three different bugs that look
 * identical from the compose window. Counts and field labels only, never text.
 */
function publishStats(reason) {
  const sessions = [...state.sessions.values()];
  const attached = new Set(sessions.map((session) => session.el));
  const summary = {
    reason,
    editors: sessions.map((session) => {
      const el = session.el;
      const label = el.getAttribute('aria-label') || el.getAttribute('name') || el.className || el.tagName;
      return `${session.kind}:${String(label).slice(0, 40)}`;
    }),
    issues: sessions.reduce((total, session) => total + session.issues.length, 0),
    marked: sessions.filter((session) => session.marked).length,
    words: sessions.reduce((total, session) => total + session.wordCount, 0),
    // Every contenteditable the page has, and why it was or was not attached.
    // Labels and flags only: this must never carry the user's text.
    candidates: [...document.querySelectorAll('[contenteditable]')].slice(0, 8).map((el) => {
      const label = el.getAttribute('aria-label') || el.getAttribute('name')
        || String(el.className || '').slice(0, 28) || el.tagName;
      return `${label} | attr=${el.getAttribute('contenteditable')} | editable=${el.isContentEditable} | on=${attached.has(el)}`;
    }),
    // What the caret is in: the signal that finds an editor with no
    // contenteditable attribute at all.
    focus: describeElement(deepActiveElement()),
    at: Date.now(),
  };
  document.documentElement.setAttribute('data-spell-squid-stats', JSON.stringify(summary));
}

/* ---------------------------------------------------------------- events */

function sessionForNode(node) {
  let el = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
  while (el) {
    const session = state.sessions.get(el);
    if (session) return session;
    el = el.parentElement;
  }
  return null;
}

function onInput(event) {
  // composedPath sees through an open shadow root; event.target is retargeted
  // to the host, which is not what we attached to.
  const target = event.composedPath?.()[0] ?? event.target;
  const session = sessionForNode(target);
  if (session) session.schedule(240);
  else scheduleScan(600);
}

function onFocusIn(event) {
  // The most reliable discovery signal there is: whatever the caret is in.
  const target = event.composedPath?.()[0] ?? event.target;
  const editable = editableForNode(target);
  if (editable && state.active && !state.sessions.has(editable)) {
    attach(editable);
  }
  // Focus is also what makes Gmail grow its recipient row, so sample the boxes.
  state.layout.poke();
  scheduleScan(350);
}

function onFocusOut() {
  // Blurring the recipient field is what collapses that row again: the text
  // moves under marks that were laid out for the previous geometry.
  state.layout.poke();
}

function onScroll() {
  if (scrollPending) return;
  scrollPending = true;
  requestAnimationFrame(() => {
    scrollPending = false;
    if (!state.active) return;
    state.overlay.hideCard();
    for (const session of state.sessions.values()) repaintSession(session);
    state.layout.sync();
  });
}

/** The editor's text has not changed but where it sits has: re-measure it. */
function repaintSession(session) {
  if (!state.active || session.destroyed || !session.issues.length) return;
  session.paint();
}

function onResize() {
  // A window resize is only one of the ways the editor can move; the watcher
  // samples the editor's own box, its wrappers and any transition in flight.
  state.layout.poke();
  for (const session of state.sessions.values()) repaintSession(session);
}

function onKeyDown(event) {
  if (event.key === 'Escape') state.overlay.hideCard();
}

function onPointerDown(event) {
  if (!state.overlay.cardVisible) return;
  const path = event.composedPath();
  if (state.overlay.host && path.includes(state.overlay.host)) return;
  state.overlay.hideCard();
}

function onMutations(records) {
  let rescan = false;
  for (const record of records) {
    const host = state.overlay.host;
    if (host && (record.target === host || host.contains(record.target))) continue;

    if (record.type === 'attributes') {
      if (record.attributeName === 'spellcheck' && state.settings?.suppressNative) {
        const session = state.sessions.get(record.target);
        // Gmail re-asserts spellcheck="true" when a compose window gets focus.
        if (session && record.target.getAttribute('spellcheck') !== 'false') {
          session.setNativeSpellcheck(true);
        }
      } else if (LAYOUT_ATTRS.has(record.attributeName)) {
        // Not a new editor, just a new layout: re-measure, never rescan.
        state.layout.poke();
      } else {
        rescan = true;
      }
      continue;
    }

    const session = sessionForNode(record.target);
    if (session) session.schedule(320);
    rescan = true;
  }
  if (rescan) scheduleScan(600);
}

function watch() {
  document.addEventListener('input', onInput, true);
  document.addEventListener('focusin', onFocusIn, true);
  document.addEventListener('focusout', onFocusOut, true);
  document.addEventListener('scroll', onScroll, { capture: true, passive: true });
  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('mousedown', onPointerDown, true);
  window.addEventListener('resize', onResize);
  api.storage.onChanged.addListener(onStorageChanged);

  observer = new MutationObserver(onMutations);
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['spellcheck', 'contenteditable', 'class', 'style', 'hidden', 'aria-hidden', 'aria-expanded'],
  });
}

/* ---------------------------------------------------------------- actions */

function handleCardAction({ type, session, issue, word }) {
  if (!issue || !session) return;
  if (type === 'pick') {
    state.overlay.hideCard();
    session.replace(issue, word);
  } else if (type === 'add') {
    state.overlay.hideCard();
    addPersonal(issue.word);
  } else if (type === 'ignore') {
    state.overlay.hideCard();
    session.ignored.add(ignoreKey(issue));
    session.check();
  } else if (type === 'remove') {
    session.removeIssue(issue);
  }
}

function addPersonal(word) {
  if (!state.checker.addPersonal(word)) return;
  const personal = state.checker.personalWords;
  Promise.resolve(api.storage.local.set({ personal })).catch(() => {});
  for (const session of state.sessions.values()) session.schedule(30);
}

function onStorageChanged(changes, area) {
  if (area && area !== 'local') return;
  let reapply = false;

  if (changes.enabled) {
    state.settings.enabled = changes.enabled.newValue !== false;
    reapply = true;
  }
  if (changes.suppressNative) {
    state.settings.suppressNative = changes.suppressNative.newValue !== false;
    reapply = true;
  }
  if (changes.personal && state.checker) {
    const next = Array.isArray(changes.personal.newValue) ? changes.personal.newValue : [];
    if (next.join('\u0000') !== state.checker.personalWords.join('\u0000')) {
      state.checker.setPersonal(next);
      for (const session of state.sessions.values()) session.schedule(30);
    }
  }
  if (reapply) applySettings({});
}

/* ------------------------------------------------------------------ stats */

function onChecked(session) {
  if (!state.active) return;
  publishStats('check');
  statsPending = {
    host: location.hostname,
    words: session.wordCount,
    issues: session.issues.length,
    at: Date.now(),
  };
  clearTimeout(statsTimer);
  statsTimer = setTimeout(() => {
    const stats = statsPending;
    if (!stats) return;
    Promise.resolve(api.storage.local.set({ stats })).catch(() => {});
  }, 4000);
}

boot();