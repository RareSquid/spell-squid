# TODO

## Open

- [ ] **Marks hide behind modal dialogs** — in a `showModal()` dialog or fullscreen element, underlines and card are drawn underneath (inspection only). Fix (suspected): make the overlay host a manual popover, re-shown when a dialog opens.
- [ ] **Marks drift under CSS transforms** — text fields inside a scaled ancestor are measured unscaled, so underlines miss the word (inspection only). Fix (suspected): scale the mirror by the field's `getBoundingClientRect` over `offsetWidth`.

## Fixed
