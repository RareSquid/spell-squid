/* --------------------------------------------------------------------------
 * Turning a rendered editable region into checkable text.
 *
 * The walker mirrors what the browser lays out: block-level elements and <br>
 * start a new block, so "hello<br>world" never becomes the word "helloworld".
 * Each block carries a text string plus the parts mapping every character
 * back to a text node and offset, which is what lets us put an underline
 * under "colour" without touching the page's own DOM.
 * ------------------------------------------------------------------------ */

const SKIP_TAGS = new Set([
  'script', 'style', 'noscript', 'template', 'svg', 'canvas', 'video', 'audio',
  'code', 'pre', 'kbd', 'samp', 'var', 'textarea', 'input', 'select', 'option',
  'img', 'picture', 'iframe', 'object', 'button',
]);

// Displays that keep their children in the same line box as their siblings.
const INLINE_MEDIA = /^(inline|inline-block|inline-flex|inline-grid|inline-table|contents|ruby|ruby-base|ruby-text|ruby-text-container)$/;

class BlockBuilder {
  constructor() {
    this.blocks = [];
    this.current = null;
    this.afterGap = false;
  }

  text(value, node) {
    if (!value) return;
    if (!this.current) {
      this.current = { text: '', parts: [], afterGap: this.afterGap };
      this.afterGap = false;
      this.blocks.push(this.current);
    }
    const start = this.current.text.length;
    this.current.text += value;
    this.current.parts.push({ node, start, end: start + value.length });
  }

  /** Force the next text node onto a new block: a line break happened. */
  break() {
    this.current = null;
  }

  /** Something we do not read sits here ("the `code` the"), so the words either
   * side of it are not neighbours. */
  gap() {
    this.break();
    this.afterGap = true;
  }
}

function isSkippedElement(el) {
  const name = el.localName;
  if (SKIP_TAGS.has(name)) return true;
  if (el.getAttribute('contenteditable') === 'false') return true;
  if (el.hasAttribute('data-spell-squid-skip')) return true;
  return false;
}

function walk(el, builder, styles) {
  for (let child = el.firstChild; child; child = child.nextSibling) {
    if (child.nodeType === Node.TEXT_NODE) {
      builder.text(child.nodeValue, child);
      continue;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) continue;
    if (isSkippedElement(child)) {
      builder.gap();
      continue;
    }
    if (child.localName === 'br') {
      builder.break();
      continue;
    }
    let display = styles.get(child);
    if (display === undefined) {
      const computed = getComputedStyle(child);
      display = computed.display === 'none' || computed.visibility === 'hidden' ? 'none' : computed.display;
      styles.set(child, display);
    }
    if (display === 'none') {
      builder.break();
      continue;
    }
    const block = !INLINE_MEDIA.test(display);
    if (block) builder.break();
    walk(child, builder, styles);
    if (block) builder.break();
  }
}

/**
 * @param {HTMLElement} root contenteditable host
 * @returns {Array<{text: string, afterGap: boolean, parts: Array<{node: Text, start: number, end: number}>}>}
 */
export function collectBlocks(root) {
  const builder = new BlockBuilder();
  const styles = new Map();
  walk(root, builder, styles);
  return builder.blocks;
}

/** One range per text node that the [start, end) span crosses. A node that has
 * shrunk since it was read is skipped: a re-check is already on its way. */
export function rangesFor(block, start, end) {
  const out = [];
  for (const part of block.parts) {
    if (part.end <= start) continue;
    if (part.start >= end) break;
    const from = Math.max(start, part.start) - part.start;
    const to = Math.min(end, part.end) - part.start;
    if (to <= from || to > part.node.length) continue;
    const range = document.createRange();
    range.setStart(part.node, from);
    range.setEnd(part.node, to);
    out.push(range);
  }
  return out;
}