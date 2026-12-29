/* --------------------------------------------------------------------------
 * Which elements hold prose worth checking.
 *
 * Gmail's compose body is not reliably a `[contenteditable]` element: it can
 * carry no such attribute at all, and is then only identifiable by what the
 * caret is in. So discovery follows the caret as well as the selector, which
 * also covers open shadow roots and documents running with designMode.
 * ------------------------------------------------------------------------ */

import { NATIVE_MARK } from './session.js';

/** A page can opt an element out of checking with this attribute. */
const SKIP = '[data-spell-squid-skip]';

/* Fields that were a password at any point: a "show password" button turns them
 * into ordinary text inputs, and their contents still must not be read. */
const secretFields = new WeakSet();

export const isField = (el) => el?.localName === 'input' || el?.localName === 'textarea';

function isSearchBox(el) {
  if (el.type === 'search' || el.getAttribute('role') === 'searchbox') return true;
  const hints = [el.name, el.id, el.getAttribute('aria-label'), el.placeholder].join(' ');
  return /(?<!re)search|filter|query|omni/i.test(hints);
}

/* Autofill tokens for a name, an address, a card number: never prose. Read from
 * the attribute, because Firefox's `autocomplete` property drops some of them. */
const PERSONAL_DATA = /(?:^|\s)(?:username|name|honorific-|(?:given|additional|family)-name|nickname|email|tel|url|impp|one-time-code|(?:new|current)-password|cc-|street-address|address-|postal-code|country|bday|organization)/i;

const isPersonalData = (el) => PERSONAL_DATA.test(el.getAttribute('autocomplete') ?? '');

export function isCheckableField(el) {
  if (el.type === 'password') secretFields.add(el);
  if (el.localName === 'input' && el.type !== 'text') return false;
  if (secretFields.has(el) || el.disabled || el.readOnly || el.closest(SKIP)) return false;
  // A site that says "do not check this field" wins — unless the attribute is
  // ours (we set spellcheck=false to stop Firefox double-flagging).
  if (el.getAttribute('spellcheck') === 'false' && !el.hasAttribute(NATIVE_MARK)) return false;
  if (isPersonalData(el) || isSearchBox(el)) return false;
  // Hidden inputs (Gmail keeps several, e.g. `hist_state`) produce issues
  // nobody can see or click.
  return el.getClientRects().length > 0;
}

/** Can this element still be edited as rich text? */
export function isRichEditor(el) {
  return (el.isContentEditable || el.ownerDocument.designMode === 'on') && !el.closest(SKIP);
}

/** The parent, crossing out of a shadow root through its host. */
export const parentOf = (el) => el.parentElement ?? el.getRootNode().host ?? null;

/** What has focus, looking inside open shadow roots. */
export function deepActiveElement() {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

/**
 * The editor `node` belongs to: the field itself, or the outermost element of the
 * editable region around it (focus can land on a link inside the editor).
 * @returns {Element|null}
 */
export function editorAround(node) {
  // With designMode on, focus lands on the document itself.
  const el = node instanceof Document ? node.body : node;
  if (!(el instanceof Element)) return null;
  if (isField(el)) return isCheckableField(el) ? el : null;
  if (el.ownerDocument.designMode === 'on') return isRichEditor(el) ? el.ownerDocument.body : null;
  let editor = el;
  while (editor && !editor.isContentEditable) editor = parentOf(editor);
  while (editor?.parentElement?.isContentEditable) editor = editor.parentElement;
  return editor && isRichEditor(editor) ? editor : null;
}

/** Every editor a selector can find, plus the one the caret is in. */
export function findEditors() {
  const found = new Set();
  for (const el of document.querySelectorAll('[contenteditable]')) {
    if (el.isContentEditable && isRichEditor(el) && !el.parentElement?.isContentEditable) found.add(el);
  }
  for (const el of document.querySelectorAll('input, textarea')) {
    if (isCheckableField(el)) found.add(el);
  }
  const focused = editorAround(deepActiveElement());
  if (focused) found.add(focused);
  return found;
}
