/* One session per editable region: owns its issues, its marks, and the
 * replacement of a word the user accepts. */

import { collectBlocks, rangesFor } from './segmenter.js';
import { measureFieldSpans, replaceFieldRange } from './mirror.js';

/* Records that `spellcheck="false"` is ours and not the site's opt-out. It is an
 * attribute so that it survives the extension being reloaded under the page. */
export const NATIVE_MARK = 'data-spell-squid-native';

/** Text with the non-breaking spaces editors swap in and out made ordinary. */
const plain = (el) => el.textContent.replace(/\u00a0/g, ' ');

const ignoreKey = (issue) => `${issue.kind}:${issue.word.toLowerCase()}`;

export class EditorSession {
  /**
   * @param {HTMLElement} el
   * @param {'ce'|'field'} kind
   * @param {{getChecker: () => object, overlay: object, onChecked: (session: EditorSession) => void}} ctx
   */
  constructor(el, kind, ctx) {
    this.el = el;
    this.kind = kind;
    this.ctx = ctx;
    this.issues = [];
    this.wordCount = 0;
    this.marked = false;
    this.ignored = new Set();
    this.timer = 0;
    this.destroyed = false;
    this.siteSpellcheck = null;
  }

  schedule(delay) {
    if (this.destroyed) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.check(), delay);
  }

  check() {
    clearTimeout(this.timer);
    if (this.destroyed || !this.el.isConnected) return;

    const blocks = this.kind === 'field'
      ? [{ text: this.el.value }]
      : collectBlocks(this.el);
    this.issues = [];
    this.wordCount = 0;
    let previousWord = null;
    let afterGap = false;
    for (const block of blocks) {
      afterGap ||= block.afterGap;
      // An empty editor must not cost a dictionary load.
      if (!block.text.trim()) continue;
      const result = this.ctx.getChecker().analyse(block.text, {
        previousWord: afterGap ? null : previousWord,
      });
      afterGap = false;
      previousWord = result.trailingWord;
      this.wordCount += result.words;
      for (const issue of result.issues) {
        if (this.ignored.has(ignoreKey(issue))) continue;
        // Assign, never spread: a spread would run the lazy `suggestions` getter
        // and put the expensive search back on the typing path.
        issue.block = block;
        this.issues.push(issue);
      }
    }
    this.paint();
    this.ctx.onChecked(this);
  }

  paint() {
    if (this.destroyed) return;
    if (!this.issues.length) {
      this.ctx.overlay.clear(this);
      this.marked = false;
      return;
    }
    const rects = this.kind === 'field'
      ? measureFieldSpans(this.el, this.el.value, this.issues, this.ctx.overlay.mount())
      : this.issues.map((issue) => this.#contentRects(issue));
    // Only paint what is inside the editor's own viewport; a long thread can
    // hold thousands of issues and few of them are visible.
    const bounds = this.el.getBoundingClientRect();
    const visible = (rect) => rect.bottom > bounds.top - 8 && rect.top < bounds.bottom + 8
      && rect.right > bounds.left - 8 && rect.left < bounds.right + 8;
    const marks = this.issues.map((issue, i) => ({ issue, rects: rects[i].filter(visible) }));
    this.marked = this.ctx.overlay.paint(this, marks);
  }

  #contentRects(issue) {
    return rangesFor(issue.block, issue.start, issue.end)
      .flatMap((range) => [...range.getClientRects()])
      .filter((rect) => rect.width >= 1 && rect.height >= 1);
  }

  /** The text now at the issue's offsets, which typing may have moved. */
  #textAt(issue) {
    if (this.kind === 'field') return this.el.value.slice(issue.start, issue.end);
    return rangesFor(issue.block, issue.start, issue.end).join('');
  }

  /** Nothing selected: a click placed the caret rather than ending a drag. */
  get caretCollapsed() {
    if (this.kind === 'field') return this.el.selectionStart === this.el.selectionEnd;
    return window.getSelection()?.isCollapsed ?? true;
  }

  /**
   * Replace the flagged word with `word`.
   * @param {{start?: number, end?: number}} [span] a wider span to replace
   */
  replace(issue, word, { start = issue.start, end = issue.end } = {}) {
    // The text can change between a check and a click. Never overwrite a word
    // other than the one the card showed.
    if (this.#textAt(issue) === issue.word) {
      if (this.kind === 'field') replaceFieldRange(this.el, start, end, word);
      else this.#replaceContent(rangesFor(issue.block, start, end), word);
    }
    this.schedule(0);
  }

  #replaceContent(ranges, word) {
    const range = document.createRange();
    range.setStart(ranges[0].startContainer, ranges[0].startOffset);
    const last = ranges.at(-1);
    range.setEnd(last.endContainer, last.endOffset);
    const before = range.toString();

    this.el.focus({ preventScroll: true });
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);

    const lead = document.createRange();
    lead.setStart(this.el, 0);
    lead.setEnd(range.startContainer, range.startOffset);
    const at = lead.toString().length;
    const original = plain(this.el);
    if (document.execCommand('insertText', false, word)) {
      this.#restoreSpace(original.slice(0, at) + word, original.slice(at + before.length));
      return;
    }
    // Some editors cancel the command and apply the edit themselves; doing it
    // again would insert the word twice.
    if (range.toString() !== before) return;
    range.deleteContents();
    range.insertNode(document.createTextNode(word));
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
    this.el.dispatchEvent(new InputEvent('input', {
      bubbles: true,
      inputType: 'insertReplacementText',
      data: word,
    }));
  }

  /**
   * Firefox drops the space after an inline element when an edit empties it:
   * replacing the word in "I <b>recieve</b> the" gives "I receivethe". Put the
   * space back, at the caret the edit left behind.
   */
  #restoreSpace(head, tail) {
    if (/^\s/.test(tail) && plain(this.el) === head + tail.slice(1)) {
      document.execCommand('insertText', false, ' ');
    }
  }

  /** Remove a repeated word together with the space that separated it. */
  removeRepeat(issue) {
    if (issue.previousEnd !== null) {
      this.replace(issue, '', { start: issue.previousEnd });
      return;
    }
    // The first copy is in the block before, so the space after goes instead.
    const { text } = issue.block;
    let { end } = issue;
    while (end < text.length && /\s/.test(text[end])) end += 1;
    this.replace(issue, '', { end });
  }

  ignore(issue) {
    this.ignored.add(ignoreKey(issue));
    this.check();
  }

  /** Stop Firefox's own checker from double-flagging the same words. */
  suppressNative() {
    const current = this.el.getAttribute('spellcheck');
    if (current === 'false') return;
    this.siteSpellcheck = current;
    this.el.setAttribute('spellcheck', 'false');
    this.el.setAttribute(NATIVE_MARK, 'off');
  }

  restoreNative() {
    if (!this.el.hasAttribute(NATIVE_MARK)) return;
    this.el.removeAttribute(NATIVE_MARK);
    if (this.siteSpellcheck === null) this.el.removeAttribute('spellcheck');
    else this.el.setAttribute('spellcheck', this.siteSpellcheck);
  }

  dispose() {
    this.destroyed = true;
    clearTimeout(this.timer);
    this.restoreNative();
    this.ctx.overlay.remove(this);
    this.issues = [];
  }
}
