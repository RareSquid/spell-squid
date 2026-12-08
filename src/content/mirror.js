/* --------------------------------------------------------------------------
 * Measuring positions inside <input> and <textarea>.
 *
 * Gmail's compose body is contenteditable and can be measured with Ranges, but
 * the subject line is an <input>, where a Range cannot reach the text. This
 * mirrors the field's text into a hidden, identically-styled div, measures the
 * spans there, and translates the boxes back into viewport coordinates.
 * ------------------------------------------------------------------------ */

const COPIED = [
  'fontFamily', 'fontSize', 'fontStyle', 'fontWeight', 'fontVariant',
  'letterSpacing', 'wordSpacing', 'lineHeight', 'textTransform', 'textIndent',
  'textAlign', 'direction', 'paddingTop', 'paddingRight', 'paddingBottom',
  'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth',
  'borderLeftWidth', 'borderTopStyle', 'borderLeftStyle',
];

const px = (value) => Number.parseFloat(value) || 0;

/**
 * @param {HTMLInputElement|HTMLTextAreaElement} field
 * @param {string} text the field's current value
 * @param {Array<{start: number, end: number}>} spans offsets into `text`
 * @returns {Array<Array<{left: number, top: number, width: number, height: number}>>}
 */
export function measureFieldSpans(field, text, spans) {
  if (!spans.length || !text) return spans.map(() => []);
  const style = getComputedStyle(field);
  const multiline = field.tagName === 'TEXTAREA';

  const mirror = document.createElement('div');
  mirror.setAttribute('aria-hidden', 'true');
  mirror.style.cssText = 'position:fixed;left:0;top:0;margin:0;border-style:solid;visibility:hidden;'
    + 'pointer-events:none;contain:layout;overflow-wrap:break-word;word-break:normal;';
  for (const prop of COPIED) mirror.style[prop] = style[prop];
  mirror.style.whiteSpace = multiline ? 'pre-wrap' : 'pre';
  mirror.style.width = `${field.clientWidth - px(style.paddingLeft) - px(style.paddingRight)}px`;
  mirror.style.height = 'auto';

  const nodes = [];
  let cursor = 0;
  const ordered = spans
    .map((span, index) => ({ ...span, index }))
    .sort((a, b) => a.start - b.start);

  for (const span of ordered) {
    if (span.start > cursor) mirror.appendChild(document.createTextNode(text.slice(cursor, span.start)));
    const holder = document.createElement('span');
    holder.textContent = text.slice(span.start, span.end);
    mirror.appendChild(holder);
    nodes.push({ holder, index: span.index });
    cursor = span.end;
  }
  if (cursor < text.length) mirror.appendChild(document.createTextNode(text.slice(cursor)));

  const parent = document.body || document.documentElement;
  parent.appendChild(mirror);

  const result = spans.map(() => []);
  try {
    const origin = mirror.getBoundingClientRect();
    const fieldRect = field.getBoundingClientRect();
    const dx = fieldRect.left + px(style.borderLeftWidth) - origin.left - field.scrollLeft;
    const dy = fieldRect.top + px(style.borderTopWidth) - origin.top - field.scrollTop;
    for (const { holder, index } of nodes) {
      const range = document.createRange();
      range.selectNodeContents(holder);
      const rects = range.getClientRects();
      result[index] = [...rects]
        .filter((rect) => rect.width >= 1 && rect.height >= 1)
        .map((rect) => ({
          left: rect.left + dx,
          top: rect.top + dy,
          width: rect.width,
          height: rect.height,
          right: rect.right + dx,
          bottom: rect.bottom + dy,
        }));
    }
  } finally {
    mirror.remove();
  }
  return result;
}

/** Replace `[start, end)` in a field and keep frameworks in sync. */
export function replaceFieldRange(field, start, end, replacement) {
  field.focus();
  field.setSelectionRange(start, end);
  let ok = false;
  try {
    // setRangeText respects the browser's own line/value bookkeeping.
    field.setRangeText(replacement, start, end, 'end');
    ok = true;
  } catch {
    const value = field.value;
    field.value = value.slice(0, start) + replacement + value.slice(end);
    field.setSelectionRange(start + replacement.length, start + replacement.length);
    ok = true;
  }
  if (ok) {
    field.dispatchEvent(new InputEvent('input', {
      bubbles: true,
      inputType: 'insertReplacementText',
      data: replacement,
    }));
  }
  return ok;
}