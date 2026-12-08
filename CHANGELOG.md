# Changelog

All notable changes to spell-squid. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Nothing here has been tagged, released or published: there is no remote, no tag
and no signed build, so the version headings exist to match `package.json` and
carry no release date or compare links until they do.

## [Unreleased]

### Added

- Nothing yet.

## [0.2.0] — every unmatched word is underlined

### Changed

- **An unmatched word is never silently accepted.** `verdict()` gained a fourth
  answer: `unknown`. Names, abbreviations and product names the dictionary does
  not contain (`Telstra`, `NSW`, `EBITDA`, `Uber`) are now underlined instead of
  being skipped, and their card reads *Not in dictionary* with **Add to
  dictionary** / **Ignore** and **no suggestion rows** — suggesting "Umber" for
  "Uber" is noise, not help.
- `skip` is now reserved for things that are not words at all: single letters and
  tokens carrying a digit. `bad` still means "unknown lowercase word", and those
  keep their suggestions (with the Australian form first).
- Because names are flagged, *Add to dictionary* becomes the everyday escape
  hatch; the personal dictionary absorbs them permanently.

### Fixed

- Nothing; this release is a deliberate behaviour change requested after the
  0.1.3 fix made the extension visible in Gmail.

## [0.1.3] — fix: Gmail's compose body is not a [contenteditable] element

### Fixed

- **Editor discovery no longer depends on the `contenteditable` attribute.**
  Reported from a real Gmail session: `data-spell-squid-run` and `-ready` were
  `"1"` (running perfectly) while `candidates` was empty and the only attached
  editor was Gmail's hidden `hist_state` input — the compose body has no
  `contenteditable` attribute in that build. Discovery now also resolves the
  editor from the caret on `focusin` (`event.composedPath()[0]`, then up the
  ancestor chain, across open shadow boundaries, with `document.designMode` as a
  last resort). Typing is what reveals the editor, so it works even when no
  selector can describe it.
- **Hidden fields are no longer attached.** `isCheckableField` requires a
  non-zero client rect, so Gmail's `hist_state` and similar hidden inputs cannot
  produce issues that nobody can see or click.
- `input` events are read from `composedPath()[0]`, so typing inside an open
  shadow root re-checks instead of being retargeted to the host.
- Editors found inside a shadow root get their own `MutationObserver`; the one on
  `documentElement` cannot see inside it.

### Added

- `focus` in `data-spell-squid-stats`: tag, label, `editable=`, `shadowHost=`,
  `designMode=`, `iframe=` and `on=` for the element the caret is in.
- `test/fixtures/designmode-editor.html` plus an e2e check that types into a
  document with **zero** `contenteditable` attributes and expects squiggles.

## [0.1.2] — diagnostics: why is nothing underlined?

### Added

- `data-spell-squid-stats` on `<html>`: the last scan/check publishes which
  editors are attached (`ce:Message Body`, `field:Subject`), how many words were
  read, how many issues were found and marked, and — for every
  `[contenteditable]` on the page — whether it was skipped because it is not
  editable or because the scan missed it. Counts and field labels only; no page
  text ever leaves the editor. This turns "nothing happens in Gmail" into one
  console line instead of a desktop session.
- `data-spell-squid-ready` is documented next to `data-spell-squid-run`, so
  injected-but-stalled is distinguishable from never-injected.

### Fixed

- Nothing in behaviour; this release exists to make the next report answerable.

## [0.1.1] — fix: the extension loaded but never ran

### Fixed

- **Loading `src/` silently produced a dead extension.** The manifest named
  `content.js`, which only exists in `dist/`; Firefox listed the add-on as
  installed and injected nothing. The manifest template is now
  `src/manifest.base.json`, so `src/` has no loadable manifest and pointing
  Firefox at it fails loudly instead of quietly.
- **The dictionary is bundled into `content.js` instead of fetched at runtime.**
  A content-script `fetch` of an extension URL is one more thing a host page's
  CSP or a `web_accessible_resources` change can break; a bundled string cannot
  fail at runtime. `dist/content.js` is now 676 KB (was 77 KB).
- **Startup failures are visible.** A failed boot writes `lastError` to storage
  and the popup shows it in the attention colour, instead of the only trace
  being a `console.warn` in the page console.
- The content script sets `data-spell-squid-ready="1"` once watching is live, so
  "injected but stalled" is distinguishable from "working" without a debugger.

### Added

- `npm run firefox` — builds and launches Firefox with the add-on preloaded via
  `web-ext run` (throwaway profile: good for a smoke test, no Gmail session).

## [0.1.0] — initial work, not tagged

### Added

- Australian English spellchecker content script for Firefox (MV3) that runs on
  every page and underlines misspelled words in `contenteditable` editors,
  `<input>` fields and `<textarea>`s.
- Overlay rendering: marks are absolutely-positioned squiggle strips in a shadow
  root, measured from `Range.getClientRects()`. The page's editor DOM is never
  modified, which is what keeps Gmail's compose model intact.
- Gmail support: compose body (contenteditable) and subject line (`<input>`,
  measured through a hidden mirror), with `contenteditable="false"` quoted
  signatures and non-editable regions skipped.
- Suggestion card on clicking a squiggle: up to five suggestions with the
  Australian form first and tagged `AU`, plus *Add to dictionary* and *Ignore*.
- Repeated-word detection (`the the`) with a *Remove word* action.
- Bundled SCOWL en_AU dictionary (49,823 entries) and a 171-pair US→AU variant
  table that leads suggestions with the Australian spelling.
- Personal dictionary, master switch and a "Replace Firefox spellcheck" switch
  in the toolbar popup (Squid Suite dark palette, DM Sans).
- Masking so URLs, emails, file paths, money and hashtags are never checked;
  all-caps runs, digit-bearing tokens and unknown capitalised words are skipped.
- Block-aware segmentation so `<br>` never glues two words together and words
  split across inline nodes (`colo<b>ur</b>`) are still checked as one word.
- Toolbar icon set generated from `scripts/make_icons.py`.

### Changed

- Nothing yet — this is the first version.

### Fixed

- Nothing yet — this is the first version.

### Known gaps at this version

- Not yet run against a signed-in Gmail account; verified against a fixture that
  mirrors the current compose DOM. Manual checklist in `README.md`.
- No packaging signature; loadable only as a temporary add-on via
  `about:debugging`.
