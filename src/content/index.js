/* --------------------------------------------------------------------------
 * Content-script entry point.
 *
 * Boot: settings → dictionary → scan the document for editable regions →
 * observe. Nothing here writes into the page's editors except the word the
 * user explicitly picks, and that goes through execCommand / setRangeText so
 * Gmail's own model stays in sync.
 * ------------------------------------------------------------------------ */

import { api, loadSettings, loadChecker, saveError } from './api.js';
import { Overlay } from './overlay.js';
import { EditorSession, ignoreKey } from './session.js';

const MARK = 'data-spell-squid';
const RUN_FLAG = 'data-spell-squid-run';

const state = {
  settings: null,
  checker: null,
  overlay: new Overlay(),
  sessions: new Map(), // element → session
  byId: new Map(), // session id → session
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
    for (const session of state.sessions.values()) session.dispose();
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

function isCheckableField(el) {
  if (el.disabled || el.readOnly) return false;
  if (el.hasAttribute(`${MARK}-skip`)) return false;
  const type = (el.getAttribute('type') || 'text').toLowerCase();
  if (el.tagName === 'INPUT' && !['text', 'search', 'email', 'url', 'tel'].includes(type)) return false;
  // A site that says "do not check this field" wins — unless the attribute is
  // ours (we set spellcheck=false to stop Firefox double-flagging).
  if (el.getAttribute('spellcheck') === 'false' && !el.hasAttribute('data-spell-squid-native')) return false;
  if (isSearchish(el)) return false;
  return true;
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

  for (const el of found) {
    if (state.sessions.has(el)) continue;
    const kind = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' ? 'field' : 'ce';
    const session = new EditorSession(el, kind, {
      checker: state.checker,
      overlay: state.overlay,
      onChecked,
    });
    state.sessions.set(el, session);
    state.byId.set(session.id, session);
    session.setNativeSpellcheck(state.settings.suppressNative);
    session.schedule(80);
  }

  for (const [el, session] of [...state.sessions]) {
    if (el.isConnected && found.has(el)) continue;
    session.dispose();
    state.sessions.delete(el);
    state.byId.delete(session.id);
  }

  publishStats('scan');
}

function scheduleScan(delay = 500) {
  clearTimeout(scanTimer);
  scanTimer = setTimeout(scan, delay);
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
  const session = sessionForNode(event.target);
  if (session) session.schedule(240);
  else scheduleScan(600);
}

function onFocusIn() {
  scheduleScan(350);
}

function onScroll() {
  if (scrollPending) return;
  scrollPending = true;
  requestAnimationFrame(() => {
    scrollPending = false;
    if (!state.active) return;
    state.overlay.hideCard();
    for (const session of state.sessions.values()) {
      if (session.marked) session.paint();
    }
  });
}

function onResize() {
  for (const session of state.sessions.values()) {
    if (session.marked) session.paint();
  }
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
    attributeFilter: ['spellcheck', 'contenteditable'],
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