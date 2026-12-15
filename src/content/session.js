/* One session per editable region: owns its issues, its marks, and the
 * replacement of a word the user accepts. */

import { collectBlocks, rangesFor } from './segmenter.js';
import { measureFieldSpans, replaceFieldRange } from './mirror.js';

let nextId = 1;

export function ignoreKey(issue) {
  return `${issue.kind}:${issue.word.toLowerCase()}`;
}

export class EditorSession {
  /**
   * @param {HTMLElement} el
   * @param {'ce'|'field'} kind
   * @param {{checker: object, overlay: object, onChecked?: Function}} ctx
   */
  constructor(el, kind, ctx) {
    this.id = `s${nextId++}`;
    this.el = el;
    this.kind = kind;
    this.ctx = ctx;
    this.issues = [];
    this.blocks = [];
    this.wordCount = 0;
    this.ignored = new Set();
    this.timer = 0;
    this.marked = false;
    this.nativeTouched = false;
    this.destroyed = false;
    el.setAttribute('data-spell-squid', 'editor');
  }

  schedule(delay = 260) {
    if (this.destroyed) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.check(), delay);
  }

  check() {
    this.timer = 0;
    if (this.destroyed || !this.el.isConnected) return;
    const { checker } = this.ctx;
    if (!checker) return;

    const issues = [];
    let words = 0;
    if (this.kind === 'field') {
      this.blocks = [];
      const text = this.el.value ?? '';
      words = checker.countWords(text);
      for (const issue of checker.checkText(text)) issues.push(issue);
    } else {
      this.blocks = collectBlocks(this.el);
      // Carry the trailing state of each block into the next so a repeated
      // word or a sentence that crosses a <br>/<div> boundary is not lost.
      let previous = null;
      for (const block of this.blocks) {
        words += checker.countWords(block.text);
        // Assign, never spread: a spread would evaluate the lazy `suggestions`
        // getter and put the expensive search back on the typing path.
        for (const issue of checker.checkText(block.text, { previous })) {
          issue.block = block;
          issues.push(issue);
        }
        previous = checker.trailingContext(block.text);
      }
    }

    this.wordCount = words;
    this.issues = issues.filter((issue) => !this.ignored.has(ignoreKey(issue)));
    this.paint();
    this.ctx.onChecked?.(this);
  }

  paint() {
    if (this.destroyed) return;
    if (!this.issues.length) {
      this.ctx.overlay.clear(this);
      this.marked = false;
      return;
    }
    const marks = [];
    for (let i = 0; i < this.issues.length; i += 1) {
      marks.push({ issue: this.issues[i], rects: [] });
    }
    if (this.kind === 'field') {
      const spans = this.issues.map((issue) => ({ start: issue.start, end: issue.end }));
      const measured = measureFieldSpans(this.el, this.el.value ?? '', spans);
      for (let i = 0; i < marks.length; i += 1) marks[i].rects = measured[i] ?? [];
    } else {
      for (let i = 0; i < marks.length; i += 1) {
        marks[i].rects = this.#contentRects(this.issues[i]);
      }
    }
    // Only paint what is inside the editor's own viewport; a long thread can
    // hold thousands of issues and none of them are visible.
    const bounds = this.el.getBoundingClientRect();
    for (const mark of marks) {
      mark.rects = mark.rects.filter((rect) => rect.bottom > bounds.top - 8
        && rect.top < bounds.bottom + 8
        && rect.right > bounds.left - 8
        && rect.left < bounds.right + 8);
    }
    this.ctx.overlay.paint(this, marks);
  }

  #contentRects(issue) {
    const out = [];
    if (!issue.block) return out;
    for (const range of rangesFor(issue.block, issue.start, issue.end)) {
      for (const rect of range.getClientRects()) {
        if (rect.width < 1 || rect.height < 1) continue;
        out.push({
          left: rect.left,
          top: rect.top,
          width: rect.width,
          height: rect.height,
          right: rect.right,
          bottom: rect.bottom,
        });
      }
    }
    return out;
  }

  /** Replace the flagged word with `word`. */
  replace(issue, word, endOverride) {
    const end = endOverride ?? issue.end;
    if (this.kind === 'field') {
      replaceFieldRange(this.el, issue.start, end, word);
      this.schedule(0);
      return true;
    }
    const ranges = rangesFor(issue.block, issue.start, end);
    if (!ranges.length) return false;
    const first = ranges[0];
    const last = ranges[ranges.length - 1];
    const selection = window.getSelection();
    const range = document.createRange();
    range.setStart(first.startContainer, first.startOffset);
    range.setEnd(last.endContainer, last.endOffset);

    this.el.focus({ preventScroll: true });
    selection.removeAllRanges();
    selection.addRange(range);

    let ok = false;
    try {
      ok = document.execCommand('insertText', false, word);
    } catch {
      ok = false;
    }
    if (!ok) {
      range.deleteContents();
      const node = document.createTextNode(word);
      range.insertNode(node);
      const caret = document.createRange();
      caret.setStart(node, word.length);
      caret.collapse(true);
      selection.removeAllRanges();
      selection.addRange(caret);
      this.el.dispatchEvent(new InputEvent('input', {
        bubbles: true,
        inputType: 'insertReplacementText',
        data: word,
      }));
    }
    this.schedule(0);
    return true;
  }

  /** Remove a repeated word together with one side of its whitespace. */
  removeIssue(issue) {
    const block = issue.block;
    const text = block ? block.text : (this.el.value ?? '');
    let end = issue.end;
    while (end < text.length && text[end] === ' ') end += 1;
    if (end === issue.end) return this.replace(issue, '');
    return this.replace(issue, '', end);
  }

  /** Stop Firefox's own checker from double-flagging the same words. */
  setNativeSpellcheck(off) {
    if (off) {
      if (this.el.getAttribute('spellcheck') !== 'false') {
        this.el.setAttribute('spellcheck', 'false');
        this.el.setAttribute('data-spell-squid-native', 'off');
        this.nativeTouched = true;
      }
    } else if (this.nativeTouched) {
      this.el.removeAttribute('spellcheck');
      this.el.removeAttribute('data-spell-squid-native');
      this.nativeTouched = false;
    }
  }

  dispose() {
    this.destroyed = true;
    clearTimeout(this.timer);
    this.ctx.overlay.clear(this);
    this.el.removeAttribute('data-spell-squid');
    this.issues = [];
    this.blocks = [];
  }
}