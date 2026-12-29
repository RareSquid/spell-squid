# TODO

## Open

- [ ] **Subject-line underlines sit too far right** — in a padded `<input>`, marks and their click area are shifted by the left padding (measured in Firefox 159). Cause: Firefox's `clientLeft`/`clientWidth` on an `<input>` already account for its padding, and `measureFieldSpans()` in `src/content/mirror.js` applies it again. Fix: use the computed border width and the border box for single-line fields, and make the e2e subject check compare the mark's left edge with the word.
- [ ] **Marks hide behind modal dialogs** — in a `showModal()` dialog or fullscreen element, underlines and card are drawn underneath (inspection only). Fix (suspected): make the overlay host a manual popover, re-shown when a dialog opens.
- [ ] **Marks drift under CSS transforms** — text fields inside a scaled ancestor are measured unscaled, so underlines miss the word (inspection only). Fix (suspected): scale the mirror by the field's `getBoundingClientRect` over `offsetWidth`.

## Fixed
