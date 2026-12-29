# TODO

## Open

- [ ] **Words joined by a slash are never checked** — `recieve/send` and `color/flavor` get no underline, because the path mask in `src/core/checker.js` hides any token holding a slash. Fix (suspected): mask only real paths, and check a lone `word/word` pair.
- [ ] **Accents typed as separate marks are flagged** — `café` and `naïve` in decomposed Unicode, common in text pasted from a Mac, count as misspelled. Fix (suspected): normalise to NFC inside `fold()` and before `spell.correct()`, keeping offsets into the original text.
- [ ] **Subject-line underlines sit too far right** — marks in a padded `<input>` shift by its left padding, which `measureFieldSpans()` in `src/content/mirror.js` applies twice (measured in Firefox 159). Fix: use the computed border and border box; compare mark and word edges in e2e.
- [ ] **Marks hide behind modal dialogs** — in a `showModal()` dialog or fullscreen element, underlines and card are drawn underneath (inspection only). Fix (suspected): make the overlay host a manual popover, re-shown when a dialog opens.
- [ ] **Marks drift under CSS transforms** — text fields inside a scaled ancestor are measured unscaled, so underlines miss the word (inspection only). Fix (suspected): scale the mirror by the field's `getBoundingClientRect` over `offsetWidth`.

## Fixed
