/* --------------------------------------------------------------------------
 * The overlay: one fixed, page-isolated shadow host per document that draws
 * underlines over flagged words and hosts the suggestion card.
 *
 * Marks are absolutely positioned boxes in viewport coordinates (what
 * Range.getClientRects() gives us). Nothing is inserted into the editor's own
 * DOM, which is what keeps Gmail's compose model intact while typing.
 * ------------------------------------------------------------------------ */

import { SuggestionCard } from './card.js';
import { api } from './api.js';

/** Identity of a flagged word that survives a re-check rebuilding its object. */
const issueKey = (issue) => `${issue.kind}:${issue.start}:${issue.end}:${issue.word}`;

const UNDERLINE = "#e8548c";
const SQUIGGLE = "url(\"data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg'"
  + " width='6' height='4'%3E%3Cpath d='M0 2Q1.5 0.6 3 2Q4.5 3.4 6 2' fill='none'"
  + " stroke='%23e8548c' stroke-width='1.2' stroke-linecap='round'/%3E%3C/svg%3E\")";

/* A mark is a click target that happens to draw a squiggle, not a squiggle you
 * have to hit: a 5 px strip under a 14 px word is a 5 px target. The element's
 * box is the word's whole line box plus a small pad, and the wavy band is drawn
 * at the bottom of it, exactly where the old strip sat.
 *
 * The horizontal pad stays at 2 px so the gap between two words still places
 * the caret; the band itself is inset by it and never reaches into that gap. */
const HIT_PAD_X = 2;
const HIT_PAD_TOP = 3;
const HIT_PAD_BOTTOM = 4;
const BAND_HEIGHT = 5;
const BAND_BOTTOM = HIT_PAD_BOTTOM + 1; // band bottom = word's bottom - 1, as before

const FONT_FACES = (regular, bold) => `
  @font-face { font-family: 'SpellSquid Sans'; font-weight: 400; font-display: swap; src: url('${regular}') format('truetype'); }
  @font-face { font-family: 'SpellSquid Sans'; font-weight: 700; font-display: swap; src: url('${bold}') format('truetype'); }
`;

const CSS = `
  :host { all: initial; }
  .layer { position: fixed; inset: 0; overflow: hidden; pointer-events: none; contain: layout paint; }
  .marks { position: absolute; inset: 0; }

  .mark {
    position: absolute;
    pointer-events: auto;
    cursor: pointer;
    border-radius: 3px;
    transition: background-color 60ms linear;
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
  .mark:hover, .mark:focus-visible {
    background-color: rgba(232, 84, 140, 0.12);
    outline: none;
  }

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
    font: 400 13px/1.45 'SpellSquid Sans', system-ui, -apple-system, 'Segoe UI', sans-serif;
    pointer-events: auto;
    -webkit-font-smoothing: antialiased;
  }
  .card[hidden] { display: none; }

  .head { display: flex; align-items: baseline; gap: 8px; padding: 9px 11px 8px; border-bottom: 1px solid #1B1E23; }
  .label { flex: none; font-size: 10px; letter-spacing: 0.09em; text-transform: uppercase; color: #98A1AC; }
  .word { font-weight: 700; font-size: 13px; color: #DDE1E6; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  .rows { padding: 4px; max-height: 190px; overflow-y: auto; }
  .rows[hidden] { display: none; }
  .rows.empty { display: none; }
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
    color: #86D4DD; font: 700 11px/1.2 'SpellSquid Sans', system-ui, sans-serif;
    letter-spacing: 0.03em; cursor: pointer;
  }
  .action:hover, .action:focus-visible { background: #262A30; color: #97DAE2; outline: none; }
  .action.ghost { color: #98A1AC; font-weight: 400; }
  .action.ghost:hover, .action.ghost:focus-visible { color: #DDE1E6; }
`;

export class Overlay {
  constructor() {
    this.host = null;
    this.shadow = null;
    this.marksLayer = null;
    this.card = null;
    this.groups = new Map();
    this.active = null;
    this.activeKey = null;
    this.onActivate = null;
    this.fontStyleId = 'spell-squid-fonts';
  }

  /** @returns {ShadowRoot} */
  mount() {
    if (this.host?.isConnected) return this.shadow;

    const host = document.createElement('div');
    host.id = 'spell-squid-host';
    host.setAttribute('data-spell-squid', 'root');
    host.style.cssText = 'all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
    this.shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = CSS;
    this.shadow.appendChild(style);

    const layer = document.createElement('div');
    layer.className = 'layer';
    this.marksLayer = document.createElement('div');
    this.marksLayer.className = 'marks';
    layer.appendChild(this.marksLayer);
    this.shadow.appendChild(layer);

    this.host = host;
    (document.documentElement || document.body).appendChild(host);

    this.#injectFonts();

    this.marksLayer.addEventListener('mousedown', (event) => {
      if (event.target.closest('.mark')) event.preventDefault();
    });
    this.marksLayer.addEventListener('click', (event) => {
      const mark = event.target.closest('.mark');
      if (!mark) {
        this.hideCard();
        return;
      }
      const session = this.sessionFor(mark.dataset.session);
      if (!session) return;
      const issue = session.issues[Number(mark.dataset.issue)];
      if (!issue) return;
      this.openCard(session, issue, mark.getBoundingClientRect());
    });

    return this.shadow;
  }

  #injectFonts() {
    if (document.getElementById(this.fontStyleId)) return;
    try {
      const regular = api.runtime.getURL('assets/fonts/DMSans-Regular.ttf');
      const bold = api.runtime.getURL('assets/fonts/DMSans-Bold.ttf');
      const style = document.createElement('style');
      style.id = this.fontStyleId;
      style.textContent = FONT_FACES(regular, bold);
      (document.head || document.documentElement).appendChild(style);
    } catch {
      /* without the font the card falls back to the system sans */
    }
  }

  sessionFor(id) {
    return this.sessions?.get(id) ?? null;
  }

  attachSessions(map) {
    this.sessions = map;
  }

  #group(session) {
    let group = this.groups.get(session);
    if (!group) {
      group = document.createElement('div');
      group.className = 'group';
      group.style.cssText = 'position:absolute;inset:0;pointer-events:none;';
      this.marksLayer.appendChild(group);
      this.groups.set(session, group);
    }
    return group;
  }

  clear(session) {
    const group = this.groups.get(session);
    if (group) group.textContent = '';
    if (this.active === session) this.hideCard();
  }

  clearAll() {
    for (const group of this.groups.values()) group.textContent = '';
    this.hideCard();
  }

  /**
   * @param {object} session
   * @param {Array<{issue: object, rects: Array<{left:number,top:number,width:number,height:number}>}>} marks
   */
  paint(session, marks) {
    this.mount();
    const group = this.#group(session);
    // A repaint can be caused by the text moving under an open card; the card
    // follows its mark instead of disappearing or staying behind.
    const follows = this.active === session && this.cardVisible;
    group.textContent = '';

    const fragment = document.createDocumentFragment();
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = document.documentElement.clientHeight;

    marks.forEach(({ issue, rects }, issueIndex) => {
      for (const rect of rects) {
        if (rect.width < 1) continue;
        if (rect.top > viewportHeight + 40 || rect.bottom < -40) continue;
        if (rect.left > viewportWidth + 40) continue;
        const mark = document.createElement('i');
        mark.className = 'mark';
        mark.dataset.session = session.id;
        mark.dataset.issue = String(issueIndex);
        // The whole word is the target: the line box it sits on, grown by the
        // pads. The squiggle is drawn at the bottom of this box by ::after.
        mark.style.left = `${Math.round(rect.left) - HIT_PAD_X}px`;
        mark.style.top = `${Math.round(Math.max(0, rect.top - HIT_PAD_TOP))}px`;
        mark.style.width = `${Math.max(2, Math.round(rect.width) + HIT_PAD_X * 2)}px`;
        mark.style.height = `${Math.round(rect.height) + HIT_PAD_TOP + HIT_PAD_BOTTOM}px`;
        mark.title = issue.kind === 'repeated' ? `Repeated word: ${issue.word}`
          : issue.kind === 'context' ? `Wrong word? ${issue.word} → ${issue.suggestions[0] ?? ''}`
            : issue.kind === 'capitalisation' ? `Capitalise: ${issue.suggestions[0] ?? issue.word}`
              : issue.kind === 'article' ? `Article: ${issue.word} → ${issue.suggestions[0] ?? ''}`
                : issue.word;
        fragment.appendChild(mark);
      }
    });
    group.appendChild(fragment);
    session.marked = group.childElementCount > 0;
    if (follows) this.#followCard();
  }

  /** Re-anchor an open card on its mark, or close it if the mark is gone. */
  #followCard() {
    const group = this.groups.get(this.active);
    if (!group || !this.activeKey) {
      this.hideCard();
      return;
    }
    for (const mark of group.children) {
      const issue = this.active.issues[Number(mark.dataset.issue)];
      if (!issue || issueKey(issue) !== this.activeKey) continue;
      // A re-check rebuilds the issue objects; keep the card pointing at the
      // live one so a pick replaces the right offsets.
      if (issue !== this.card.issue) this.card.issue = issue;
      this.card.reposition(mark.getBoundingClientRect());
      return;
    }
    this.hideCard();
  }

  openCard(session, issue, anchor) {
    this.mount();
    if (!this.card) {
      this.card = new SuggestionCard(this.shadow, {
        onPick: (word) => this.onActivate?.({ type: 'pick', session, issue: this.card.issue, word }),
        onAdd: () => this.onActivate?.({ type: 'add', session, issue: this.card.issue }),
        onIgnore: () => this.onActivate?.({ type: 'ignore', session, issue: this.card.issue }),
        onRemove: () => this.onActivate?.({ type: 'remove', session, issue: this.card.issue }),
      });
    }
    this.active = session;
    this.activeKey = issueKey(issue);
    this.card.show({ issue, anchor });
  }

  hideCard() {
    if (this.card?.visible) this.card.hide();
    this.active = null;
    this.activeKey = null;
  }

  get cardVisible() {
    return Boolean(this.card?.visible);
  }

  get cardIssue() {
    return this.card?.issue ?? null;
  }

  destroy() {
    this.host?.remove();
    this.host = null;
    this.shadow = null;
    this.groups.clear();
    this.card = null;
  }
}