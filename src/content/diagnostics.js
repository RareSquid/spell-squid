/* --------------------------------------------------------------------------
 * Opt-in, page-visible diagnostics (`diagnostics: true` in storage.local).
 *
 * Content scripts are sandboxed, so the page console cannot see their state. An
 * attribute on <html> is the cheapest way to answer "did it attach, did it read
 * any words, did it flag anything". It is off by default because the page can
 * read it too. Counts and field labels only, never the user's text.
 * ------------------------------------------------------------------------ */

const STATS = 'data-spell-squid-stats';

function describe(el, attached) {
  if (!el) return null;
  const label = el.getAttribute('aria-label') || el.getAttribute('name')
    || (el.getAttribute('class') ?? '').slice(0, 40) || el.tagName;
  return `${el.tagName}:${label} | attr=${el.getAttribute('contenteditable')} | editable=${el.isContentEditable}`
    + ` | shadowHost=${Boolean(el.getRootNode().host)} | designMode=${el.ownerDocument.designMode}`
    + ` | iframe=${window.top !== window} | on=${attached.has(el)}`;
}

/**
 * @param {string} reason
 * @param {Map<Element, object>} sessions
 * @param {Element|null} focus what the caret is in
 */
export function publishDiagnostics(reason, sessions, focus) {
  const all = [...sessions.values()];
  document.documentElement.setAttribute(STATS, JSON.stringify({
    reason,
    editors: all.map((session) => `${session.kind}:${describe(session.el, sessions)}`),
    issues: all.reduce((total, session) => total + session.issues.length, 0),
    marked: all.filter((session) => session.marked).length,
    words: all.reduce((total, session) => total + session.wordCount, 0),
    candidates: [...document.querySelectorAll('[contenteditable]')].slice(0, 8).map((el) => describe(el, sessions)),
    focus: describe(focus, sessions),
    at: Date.now(),
  }));
}

export function clearDiagnostics() {
  document.documentElement.removeAttribute(STATS);
}
