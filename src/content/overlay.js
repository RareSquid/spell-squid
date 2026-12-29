/* --------------------------------------------------------------------------
 * The overlay: one fixed, page-isolated shadow host per document that draws
 * underlines over flagged words and hosts the suggestion card.
 *
 * Marks are absolutely positioned boxes in viewport coordinates (what
 * Range.getClientRects() gives us). Nothing is inserted into the editor's own
 * DOM, which is what keeps Gmail's compose model intact while typing.
 *
 * Marks never take pointer events. A click on a flagged word belongs to the
 * editor, which puts the caret where the user aimed; index.js then asks
 * issueAt() whether a mark was under it. The shadow root is closed so the page
 * can neither read the card nor press its buttons.
 * ------------------------------------------------------------------------ */

import { SuggestionCard } from './card.js';

const HOST_ID = 'spell-squid-host';

/** Identity of a flagged word that survives a re-check rebuilding its object. */
const issueKey = (issue) => `${issue.kind}:${issue.start}:${issue.end}:${issue.word}`;

const describe = (issue) => {
  const [fix] = issue.kind === 'spelling' ? [] : issue.suggestions;
  switch (issue.kind) {
    case 'repeated': return `Repeated word: ${issue.word}`;
    case 'context': return `Wrong word? ${issue.word} → ${fix}`;
    case 'capitalisation': return `Capitalise: ${fix}`;
    case 'article': return `Article: ${issue.word} → ${fix}`;
    default: return issue.word;
  }
};

const SQUIGGLE = "url(\"data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg'"
  + " width='6' height='4'%3E%3Cpath d='M0 2Q1.5 0.6 3 2Q4.5 3.4 6 2' fill='none'"
  + " stroke='%23e8548c' stroke-width='1.2' stroke-linecap='round'/%3E%3C/svg%3E\")";

/* A mark's box is the word's whole line box plus a small pad, and the wavy band
 * is drawn at the bottom of it. The horizontal pad stays small so that a click
 * in the gap between two words does not count as a click on either. */
const HIT_PAD_X = 2;
const HIT_PAD_TOP = 3;
const HIT_PAD_BOTTOM = 4;
const BAND_HEIGHT = 5;
const BAND_BOTTOM = HIT_PAD_BOTTOM + 1;

/** Marks this far outside the viewport are not drawn. */
const VIEWPORT_SLACK = 40;

const CSS = `
  :host { all: initial; }
  .layer { position: fixed; inset: 0; overflow: hidden; pointer-events: none; contain: layout paint; }
  .marks { position: absolute; inset: 0; }

  .mark {
    position: absolute;
    border-radius: 3px;
  }
  .mark::after {
    content: '';
    position: absolute;
    left: ${HIT_PAD_X}px;
    right: ${HIT_PAD_X}px;
    bottom: ${BAND_BOTTOM}px;
    height: ${BAND_HEIGHT}px;
    border-radius: 2px;
    background-image: ${SQUIGGLE};
    background-repeat: repeat-x;
    background-position: left bottom;
    background-size: 6px 4px;
  }
  .mark.open { background-color: rgba(232, 84, 140, 0.16); }

  .card {
    position: fixed;
    z-index: 2;
    width: 300px;
    max-width: calc(100vw - 16px);
    background: #0B0D10;
    border: 1px solid #343B44;
    border-radius: 4px;
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45), 0 2px 6px rgba(0, 0, 0, 0.35);
    color: #DDE1E6;
    font: 400 13px/1.45 system-ui, -apple-system, 'Segoe UI', sans-serif;
    pointer-events: auto;
  }
  .card[hidden] { display: none; }

  .head { display: flex; align-items: baseline; gap: 8px; padding: 9px 11px 8px; border-bottom: 1px solid #1B1E23; }
  .label { flex: none; font-size: 10px; letter-spacing: 0.09em; text-transform: uppercase; color: #98A1AC; }
  .word { font-weight: 700; font-size: 13px; color: #DDE1E6; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  .rows { padding: 4px; max-height: 190px; overflow-y: auto; }
  .rows[hidden] { display: none; }
  .row {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    width: 100%; padding: 6px 8px; border: 0; border-radius: 3px;
    background: transparent; color: #DDE1E6;
    font: inherit; text-align: left; cursor: pointer;
  }
  .row:hover, .row:focus-visible { background: #262A30; outline: none; }
  .row-word { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tag {
    flex: none; font-size: 9px; letter-spacing: 0.08em; text-transform: uppercase;
    color: #86D4DD; border: 1px solid #3D434C; border-radius: 2px; padding: 0 3px;
  }

  .actions { display: flex; gap: 2px; padding: 4px; border-top: 1px solid #1B1E23; }
  .action {
    flex: 1; padding: 6px 8px; border: 0; border-radius: 3px; background: transparent;
    color: #86D4DD; font: 700 11px/1.2 system-ui, sans-serif;
    letter-spacing: 0.03em; cursor: pointer;
  }
  .action:hover, .action:focus-visible { background: #262A30; color: #97DAE2; outline: none; }
  .action.ghost { color: #98A1AC; font-weight: 400; }
  .action.ghost:hover, .action.ghost:focus-visible { color: #DDE1E6; }
`;

/** Remove what an earlier instance left behind when the extension was reloaded. */
export function removeStaleOverlay() {
  document.getElementById(HOST_ID)?.remove();
}

export class Overlay {
  /** @param {(action: {type: string, session: object, issue: object, word?: string}) => void} onAction */
  constructor(onAction) {
    this.onAction = onAction;
    this.host = null;
    this.shadow = null;
    this.marksLayer = null;
    this.card = null;
    /** session → {el, issues}: its layer, and the issue behind each mark in it. */
    this.groups = new Map();
    this.active = null;
    this.activeKey = null;
  }

  /** @returns {ShadowRoot} */
  mount() {
    if (!this.host) this.#build();
    // The page can drop the host (document.open, a framework replacing <html>'s
    // children). Put the same one back: it still holds the marks and the card.
    if (!this.host.isConnected) document.documentElement.append(this.host);
    return this.shadow;
  }

  #build() {
    this.host = document.createElement('div');
    this.host.id = HOST_ID;
    this.host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
    this.shadow = this.host.attachShadow({ mode: 'closed' });

    const style = document.createElement('style');
    style.textContent = CSS;
    const layer = document.createElement('div');
    layer.className = 'layer';
    this.marksLayer = document.createElement('div');
    this.marksLayer.className = 'marks';
    layer.append(this.marksLayer);
    this.shadow.append(style, layer);

    this.card = new SuggestionCard(this.shadow, (type, word) => {
      const { active: session, card: { issue } } = this;
      this.hideCard();
      if (session && issue) this.onAction({ type, session, issue, word });
    });
  }

  #group(session) {
    let group = this.groups.get(session);
    if (!group) {
      const el = document.createElement('div');
      this.marksLayer.append(el);
      group = { el, issues: [] };
      this.groups.set(session, group);
    }
    return group;
  }

  /** Erase a session's marks. */
  clear(session) {
    const group = this.groups.get(session);
    if (group) {
      group.el.textContent = '';
      group.issues = [];
    }
    if (this.active === session) this.hideCard();
  }

  /** Forget a session whose editor is gone. */
  remove(session) {
    this.clear(session);
    this.groups.get(session)?.el.remove();
    this.groups.delete(session);
  }

  /**
   * @param {object} session
   * @param {Array<{issue: object, rects: Array<{left:number,top:number,width:number,height:number}>}>} marks
   * @returns {boolean} whether anything was drawn
   */
  paint(session, marks) {
    this.mount();
    const group = this.#group(session);
    const { clientWidth, clientHeight } = document.documentElement;
    const fragment = document.createDocumentFragment();
    group.issues = [];

    for (const { issue, rects } of marks) {
      for (const rect of rects) {
        if (rect.top > clientHeight + VIEWPORT_SLACK || rect.bottom < -VIEWPORT_SLACK) continue;
        if (rect.left > clientWidth + VIEWPORT_SLACK) continue;
        const mark = document.createElement('i');
        mark.className = 'mark';
        mark.title = describe(issue);
        mark.style.left = `${Math.round(rect.left) - HIT_PAD_X}px`;
        mark.style.top = `${Math.round(Math.max(0, rect.top - HIT_PAD_TOP))}px`;
        mark.style.width = `${Math.round(rect.width) + HIT_PAD_X * 2}px`;
        mark.style.height = `${Math.round(rect.height) + HIT_PAD_TOP + HIT_PAD_BOTTOM}px`;
        fragment.append(mark);
        group.issues.push(issue);
      }
    }
    group.el.replaceChildren(fragment);
    // A repaint can be caused by the text moving under an open card; the card
    // follows its mark instead of disappearing or staying behind.
    if (this.active === session) this.#followCard(group);
    return group.issues.length > 0;
  }

  /** Re-anchor an open card on its mark, or close it if the mark is gone. */
  #followCard(group) {
    const index = group.issues.findIndex((issue) => issueKey(issue) === this.activeKey);
    if (index < 0) {
      this.hideCard();
      return;
    }
    // A re-check rebuilds the issue objects; keep the card pointing at the live
    // one so a pick replaces the right offsets.
    this.card.issue = group.issues[index];
    this.#highlight(group);
    this.card.reposition(group.el.children[index].getBoundingClientRect());
  }

  #highlight(group) {
    group.issues.forEach((issue, i) => {
      group.el.children[i].classList.toggle('open', issueKey(issue) === this.activeKey);
    });
  }

  /** The flagged word drawn at a viewport point in `session`, if any. */
  issueAt(session, x, y) {
    const group = this.groups.get(session);
    if (!group) return null;
    const index = [...group.el.children].findIndex((mark) => {
      const box = mark.getBoundingClientRect();
      return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    });
    return index < 0 ? null : { issue: group.issues[index], box: group.el.children[index].getBoundingClientRect() };
  }

  openCard(session, issue, anchor) {
    this.active = session;
    this.activeKey = issueKey(issue);
    this.#highlight(this.groups.get(session));
    this.card.show({ issue, anchor });
  }

  /** Is the card open on this word? */
  isOpenFor(session, issue) {
    return this.active === session && this.activeKey === issueKey(issue);
  }

  hideCard() {
    if (!this.active) return;
    const group = this.groups.get(this.active);
    this.active = null;
    this.activeKey = null;
    this.card.hide();
    if (group) this.#highlight(group);
  }

  get cardVisible() {
    return Boolean(this.active);
  }
}
