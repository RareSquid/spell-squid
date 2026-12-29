/* --------------------------------------------------------------------------
 * Measuring positions inside <input> and <textarea>.
 *
 * A Range cannot reach the text of a form field, so this mirrors the text into
 * a hidden, identically-styled div, measures the spans there, and translates
 * the boxes back into viewport coordinates.
 * ------------------------------------------------------------------------ */

const COPIED = [
  'fontFamily', 'fontSize', 'fontStyle', 'fontWeight', 'fontVariant', 'fontStretch',
  'letterSpacing', 'wordSpacing', 'lineHeight', 'textTransform', 'textIndent',
  'textAlign', 'direction', 'tabSize', 'paddingTop', 'paddingRight', 'paddingBottom',
  'paddingLeft',
];

const px = (value) => Number.parseFloat(value) || 0;

/**
 * @param {HTMLInputElement|HTMLTextAreaElement} field
 * @param {string} text the field's current value
 * @param {Array<{start: number, end: number}>} spans offsets into `text`
 * @param {ShadowRoot} container where the mirror is laid out: inside our own
 *   shadow root, so page CSS cannot restyle it and page scripts never see it
 * @returns {Array<Array<{left: number, top: number, width: number, height: number, right: number, bottom: number}>>}
 */
export function measureFieldSpans(field, text, spans, container) {
  const result = spans.map(() => []);
  if (!spans.length || !text) return result;
  const style = getComputedStyle(field);
  const multiline = field.tagName === 'TEXTAREA';

  const mirror = document.createElement('div');
  mirror.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;'
    + 'contain:layout;overflow-wrap:break-word;';
  for (const prop of COPIED) mirror.style[prop] = style[prop];
  mirror.style.whiteSpace = multiline ? 'pre-wrap' : 'pre';
  // Firefox counts an <input>'s padding in clientLeft and leaves it out of
  // clientWidth, so its inner box comes from the border box. A <textarea> needs
  // clientWidth, which leaves out the scrollbar.
  const box = field.getBoundingClientRect();
  const border = {
    left: px(style.borderLeftWidth),
    top: px(style.borderTopWidth),
    x: px(style.borderLeftWidth) + px(style.borderRightWidth),
    y: px(style.borderTopWidth) + px(style.borderBottomWidth),
  };
  const innerWidth = multiline ? field.clientWidth : box.width - border.x;
  mirror.style.width = `${innerWidth - px(style.paddingLeft) - px(style.paddingRight)}px`;

  const holders = [];
  let cursor = 0;
  const ordered = spans
    // Never spread a span: it is an issue, and its `suggestions` getter is slow.
    .map(({ start, end }, index) => ({ start, end, index }))
    .sort((a, b) => a.start - b.start);
  for (const { start, end, index } of ordered) {
    if (start < cursor) {
      // Two issues can sit on one word; they share its box.
      holders.push({ holder: holders.at(-1).holder, index });
      continue;
    }
    const holder = document.createElement('span');
    holder.textContent = text.slice(start, end);
    mirror.append(text.slice(cursor, start), holder);
    holders.push({ holder, index });
    cursor = end;
  }
  mirror.append(text.slice(cursor));
  container.append(mirror);

  try {
    const origin = mirror.getBoundingClientRect();
    // A single-line field centres its text in whatever height it is given.
    const centring = multiline ? 0 : (box.height - border.y - mirror.clientHeight) / 2;
    const dx = box.left + border.left - origin.left - field.scrollLeft;
    const dy = box.top + border.top - origin.top - field.scrollTop + centring;
    for (const { holder, index } of holders) {
      result[index] = [...holder.getClientRects()]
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

/** Replace `[start, end)` in a field, keeping undo and page frameworks in sync. */
export function replaceFieldRange(field, start, end, replacement) {
  field.focus({ preventScroll: true });
  field.setSelectionRange(start, end);
  // Goes through the editor like typing does, so Ctrl+Z undoes it.
  if (document.execCommand('insertText', false, replacement)) return;
  field.setRangeText(replacement, start, end, 'end');
  field.dispatchEvent(new InputEvent('input', {
    bubbles: true,
    inputType: 'insertReplacementText',
    data: replacement,
  }));
}
