/* --------------------------------------------------------------------------
 * Content-script entry point.
 *
 * Boot: settings → find editors → observe. The dictionary is only parsed once
 * an editor has text in it, because this script runs in every frame of every
 * page and most of them have nothing to check.
 *
 * Nothing here writes into the page's editors except the word the user
 * explicitly picks, and that goes through execCommand so Gmail's own model
 * stays in sync.
 * ------------------------------------------------------------------------ */

import { api, loadSettings, rememberWords, settingsAfter } from '../shared/settings.js';
import { clearDiagnostics, publishDiagnostics } from './diagnostics.js';
import { buildChecker } from './dictionary.js';
import {
  deepActiveElement, editorAround, findEditors, isCheckableField, isField, isRichEditor, parentOf,
} from './fields.js';
import { LayoutWatcher } from './layout.js';
import { Overlay, removeStaleOverlay } from './overlay.js';
import { EditorSession } from './session.js';

const INPUT_DELAY = 240;
const MUTATION_DELAY = 320;
const SCAN_DELAY = 600;
const STATS_DELAY = 4000;

/* What to observe. Class and style flips move marks without resizing anything
 * (Gmail grows its Cc/Bcc row that way), but they are frequent, so they are only
 * watched while there is an editor whose marks could move. */
const WATCH_IDLE = { childList: true, subtree: true, attributes: true, attributeFilter: ['contenteditable'] };
const WATCH_EDITORS = {
  childList: true,
  subtree: true,
  characterData: true,
  attributes: true,
  attributeFilter: ['contenteditable', 'spellcheck', 'class', 'style', 'hidden', 'aria-hidden', 'aria-expanded'],
};

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock']);

const state = {
  settings: null,
  checker: null,
  overlay: new Overlay(handleCardAction),
  layout: new LayoutWatcher(repaint),
  sessions: new Map(), // element → session
  shadowObservers: new Map(), // shadow root → its MutationObserver
  observer: new MutationObserver(onMutations),
  watching: null, // the options `observer` is running with
  running: null, // AbortController for the page listeners while enabled
};

let scanTimer = 0;
let scanDue = 0;
let statsTimer = 0;
let scrolled = null; // what has scrolled since the last frame
let pressedOnOpenWord = false;

/* --------------------------------------------------------------- lifecycle */

async function boot() {
  removeStaleOverlay();
  applySettings(await loadSettings());
  api.storage.onChanged.addListener((changes, area) => {
    const next = settingsAfter(state.settings, changes, area);
    if (next) applySettings(next);
  });
  // A page in the back/forward cache misses storage events.
  window.addEventListener('pageshow', async (event) => {
    if (event.persisted) applySettings(await loadSettings());
  });
}

function applySettings(next) {
  state.settings = next;
  if (state.checker && next.personal.join() !== state.personalKey) syncPersonal();
  if (!next.diagnostics) clearDiagnostics();
  if (!next.enabled) {
    stop();
    return;
  }
  start();
  for (const session of state.sessions.values()) {
    if (next.suppressNative) session.suppressNative();
    else session.restoreNative();
    session.schedule(40);
  }
}

function start() {
  if (state.running) return;
  state.running = new AbortController();
  const { signal } = state.running;
  const listen = (target, type, handler, options) => (
    target.addEventListener(type, handler, { capture: true, signal, ...options }));
  // On window rather than document, so Escape and clicks are seen before the
  // page's own handlers.
  listen(window, 'keydown', onKeyDown);
  listen(window, 'mousedown', onMouseDown);
  listen(window, 'click', onClick);
  listen(window, 'resize', () => { state.layout.poke(); repaintAll(); });
  listen(document, 'input', onInput);
  listen(document, 'focusin', onFocusIn);
  // Blurring Gmail's recipient field collapses its Cc/Bcc row again.
  listen(document, 'focusout', () => state.layout.poke());
  listen(document, 'scroll', onScroll, { passive: true });
  scan();
}

function stop() {
  if (!state.running) return;
  state.running.abort();
  state.running = null;
  clearTimeout(scanTimer);
  clearTimeout(statsTimer);
  scanTimer = 0;
  for (const session of [...state.sessions.values()]) detach(session);
  for (const observer of state.shadowObservers.values()) observer.disconnect();
  state.shadowObservers.clear();
  state.observer.disconnect();
  state.watching = null;
}

function getChecker() {
  if (!state.checker) {
    try {
      state.checker = buildChecker(state.settings.personal);
      state.personalKey = state.settings.personal.join();
    } catch (error) {
      stop();
      reportFailure(error);
      throw error;
    }
  }
  return state.checker;
}

function syncPersonal() {
  state.checker.setPersonal(state.settings.personal);
  state.personalKey = state.settings.personal.join();
}

function reportFailure(error) {
  console.warn('[spell-squid] failed to start:', error);
  const lastError = { message: String(error?.message ?? error), at: Date.now() };
  api.storage.local.set({ lastError }).catch(() => { /* the console line has it */ });
}

/* ---------------------------------------------------------------- sessions */

function sessionAround(node) {
  let el = node instanceof Element ? node : node?.parentElement;
  while (el) {
    const session = state.sessions.get(el);
    if (session) return session;
    el = parentOf(el);
  }
  return null;
}

function attach(el) {
  if (sessionAround(el)) return;
  const session = new EditorSession(el, isField(el) ? 'field' : 'ce', {
    getChecker,
    overlay: state.overlay,
    onChecked,
  });
  state.sessions.set(el, session);
  if (state.settings.suppressNative) session.suppressNative();
  state.layout.track(session);
  watchShadowRoot(el.getRootNode());
  session.schedule(80);
}

function detach(session) {
  state.sessions.delete(session.el);
  state.layout.untrack(session);
  session.dispose();
}

/** An editor found by its caret has no selector to be found by again, so it
 * stays until it is really gone, not until focus moves on. */
function isStillEditor({ el, kind }) {
  return el.isConnected && (kind === 'field' ? isCheckableField(el) : isRichEditor(el));
}

function scan() {
  scanTimer = 0;
  if (!state.running) return;
  for (const session of [...state.sessions.values()]) {
    if (!isStillEditor(session)) detach(session);
  }
  for (const el of findEditors()) attach(el);
  for (const [root, observer] of state.shadowObservers) {
    if (root.host.isConnected) continue;
    observer.disconnect();
    state.shadowObservers.delete(root);
  }
  watchDocument();
  diagnose('scan');
}

/** Scan soon. The earliest request wins: pushing the scan back on every
 * mutation would starve it on a page that never stops changing. */
function scheduleScan(delay = SCAN_DELAY) {
  const due = performance.now() + delay;
  if (scanTimer && scanDue <= due) return;
  clearTimeout(scanTimer);
  scanDue = due;
  scanTimer = setTimeout(scan, delay);
}

function watchDocument() {
  const wanted = state.sessions.size ? WATCH_EDITORS : WATCH_IDLE;
  if (state.watching === wanted) return;
  state.watching = wanted;
  // Observing the same target again replaces the options. The document, not
  // <html>: document.open() replaces <html>.
  state.observer.observe(document, wanted);
}

/** The document's observer and listeners cannot see inside a shadow root. */
function watchShadowRoot(root) {
  if (!root.host || state.shadowObservers.has(root)) return;
  const observer = new MutationObserver(onMutations);
  observer.observe(root, WATCH_EDITORS);
  root.addEventListener('scroll', onScroll, { capture: true, passive: true, signal: state.running.signal });
  state.shadowObservers.set(root, observer);
}

/* ------------------------------------------------------------------ events */

function onInput(event) {
  // composedPath sees through an open shadow root; event.target is retargeted
  // to the host, which is not what we attached to.
  const session = sessionAround(event.composedPath()[0]);
  state.overlay.hideCard();
  if (session) session.schedule(INPUT_DELAY);
  else scheduleScan();
}

function onFocusIn(event) {
  // The most reliable discovery signal there is: whatever the caret is in.
  const editor = editorAround(event.composedPath()[0]);
  if (editor) {
    attach(editor);
    watchDocument();
  }
  // Focus is also what makes Gmail grow its recipient row.
  state.layout.poke();
  scheduleScan(350);
}

function onKeyDown(event) {
  if (!state.overlay.cardVisible || MODIFIER_KEYS.has(event.key)) return;
  state.overlay.hideCard();
  if (event.key !== 'Escape') return;
  // Escape closes the card, not the compose window behind it.
  event.preventDefault();
  event.stopImmediatePropagation();
}

const isOnOverlay = (event) => event.composedPath().includes(state.overlay.host);

function onMouseDown(event) {
  pressedOnOpenWord = false;
  if (!state.overlay.cardVisible || isOnOverlay(event)) return;
  const session = sessionAround(event.composedPath()[0]);
  const hit = session && state.overlay.issueAt(session, event.clientX, event.clientY);
  pressedOnOpenWord = Boolean(hit && state.overlay.isOpenFor(session, hit.issue));
  state.overlay.hideCard();
}

/**
 * A plain click on a flagged word opens its card. The editor has already put the
 * caret where the user clicked, and keeps focus. Selecting text, double-clicking
 * and clicking the open word again are about the text, so they do not open it.
 */
function onClick(event) {
  if (!event.isTrusted || event.button !== 0 || event.detail !== 1) return;
  if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
  if (pressedOnOpenWord || isOnOverlay(event)) return;
  const session = sessionAround(event.composedPath()[0]);
  if (!session?.caretCollapsed) return;
  const hit = state.overlay.issueAt(session, event.clientX, event.clientY);
  if (hit) state.overlay.openCard(session, hit.issue, hit.box);
}

function onScroll(event) {
  if (scrolled) {
    scrolled.add(event.target);
    return;
  }
  scrolled = new Set([event.target]);
  requestAnimationFrame(() => {
    const targets = [...scrolled];
    scrolled = null;
    for (const session of state.sessions.values()) {
      if (!targets.some((target) => target.contains(session.el) || session.el.contains(target))) continue;
      if (state.overlay.active === session) state.overlay.hideCard();
      repaint(session);
    }
    state.layout.sync();
  });
}

/** The editor's text has not changed but where it sits has: re-measure it. */
function repaint(session) {
  if (session.issues.length) session.paint();
}

function repaintAll() {
  for (const session of state.sessions.values()) repaint(session);
}

const hasForeignElement = (nodes) => [...nodes].some((node) => node instanceof Element && node !== state.overlay.host);

function onMutations(records) {
  for (const { type, target, attributeName, addedNodes, removedNodes } of records) {
    if (type === 'attributes') {
      if (attributeName === 'contenteditable') scheduleScan();
      else if (attributeName !== 'spellcheck') state.layout.poke();
      // Gmail re-asserts spellcheck="true" when a compose window gets focus.
      else if (state.settings.suppressNative) state.sessions.get(target)?.suppressNative();
      continue;
    }
    sessionAround(target)?.schedule(MUTATION_DELAY);
    if (type === 'childList' && (hasForeignElement(addedNodes) || hasForeignElement(removedNodes))) scheduleScan();
  }
}

/* ----------------------------------------------------------------- actions */

function handleCardAction({ type, session, issue, word }) {
  if (type === 'pick') session.replace(issue, word);
  else if (type === 'remove') session.removeRepeat(issue);
  else if (type === 'ignore') session.ignore(issue);
  else if (type === 'add') {
    getChecker().addPersonal(issue.word);
    for (const open of state.sessions.values()) open.schedule(0);
    rememberWords(issue.word).catch((error) => console.warn('[spell-squid] could not save the word:', error));
  }
}

/* ------------------------------------------------------------------ status */

function onChecked(session) {
  if (session.issues.length) state.layout.poke();
  diagnose('check');
  clearTimeout(statsTimer);
  statsTimer = setTimeout(saveStats, STATS_DELAY);
}

/** The popup's one-line summary of the last page checked. */
function saveStats() {
  // Where someone writes in a private window is not ours to put on disk.
  if (api.extension?.inIncognitoContext) return;
  const sessions = [...state.sessions.values()];
  const words = sessions.reduce((total, session) => total + session.wordCount, 0);
  if (!words) return;
  const issues = sessions.reduce((total, session) => total + session.issues.length, 0);
  api.storage.local.set({ stats: { host: location.hostname, words, issues, at: Date.now() } })
    .catch(() => { /* best-effort: never break typing over it */ });
}

function diagnose(reason) {
  if (state.settings.diagnostics) publishDiagnostics(reason, state.sessions, deepActiveElement());
}

/* The global is the content script's own, invisible to the page. It stops a
 * second injection into the same document, and is how the e2e suite looks in. */
if (document instanceof HTMLDocument && !globalThis.__spellSquid) {
  globalThis.__spellSquid = { state, getChecker };
  boot().catch(reportFailure);
}
