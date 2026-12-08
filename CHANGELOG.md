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
