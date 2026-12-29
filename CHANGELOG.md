# Changelog

All notable changes to spell-squid. Format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

0.4.0 is the first published release. The versions before it were never tagged or signed, so
their headings carry no release date or compare links.

## [Unreleased]

## [0.4.0] — automatic updates, and far more American spellings caught

Checked by hand in a real Gmail account.

### Added

- **Automatic updates.** Releases are signed by Mozilla (unlisted), hosted on GitHub
  Releases, and picked up by Firefox through `update_url`.
- **American spellings are recognised by rule, not only by list.** Derived forms such as
  `reorganizing`, `unfavorable`, `counselors`, `pediatrician` and `hemorrhage` now lead with
  the Australian spelling, as do possessives (`neighbor's`) and compounds (`color-coded`).
  About 2,500 American forms are matched, up from 171.
- **American words that depend on the sentence**: `flat tire`, `by the curb`, `paid by check`,
  `ten meters long`, `a two-story house`.
- **More word-choice rules**: `way to many`, `they where going`, `has lead to`, `should have
  went`, `apart of`, `I walk everyday`, `bare with me`, `sneak peak`, `free reign`, `per say`,
  `a women`, `payed` and others.
- **Several hundred more words are accepted**: Australian ones (`tradie`, `ensuite`,
  `rockmelon`, `wellbeing`) and modern ones (`chatbot`, `upskilling`, `neurodivergent`).

### Changed

- **New add-on ID.** Firefox treats this as a separate add-on from 0.3.0, so remove 0.3.0
  first. Its personal dictionary does not carry over.
- **Better first suggestions.** Doubled letters, plurals and typos inside American spellings
  now find the intended word (`carefull`, `potatos`, `organizaton`). A split into two words
  only leads when people really join that pair, and vulgar words are never suggested.
- `yogurt` is accepted beside `yoghurt`; both are normal Australian spellings.

### Fixed

- `programme`, `gaol`, `judgment`, `foetus`, `caesarean`, `coeliac` and other correct
  Australian spellings are no longer underlined.
- Correct words built from an `-ise` verb, such as `demonisation`, are no longer underlined.
- A capitalised American word such as `Behavior` no longer opens a card with no suggestions.
- American spellings the dictionary wrongly accepted, such as `groveled`, are now flagged.
- Underlines in Gmail's subject line and other padded text fields sit under their words.
- Typing in a text field no longer slows down as misspellings build up.
- The word after initials, as in `the U.S. office`, is no longer asked to start with a capital.

## [0.3.0] — the caret lands in flagged words, and the checker reads context

### Security

- **The page can no longer read or operate the overlay.** Its shadow root is closed
  and the card ignores synthetic clicks. A page script could previously press
  *Add to dictionary* and write to your personal dictionary.
- **The install's unique `moz-extension://` address is no longer exposed.** The
  card's font was loaded through a stylesheet in the page, which let any site
  fingerprint the install. The card now uses the system font and
  `web_accessible_resources` is gone from the manifest.
- **Page-visible diagnostics are off by default** (`diagnostics: true` in storage
  turns them on), and field text is measured out of the page's sight.
- **Passwords are never read**, including after a "show password" button turns the
  field into plain text. Fields marked for autofill data, and email, URL and phone
  fields, are skipped too.
- The "last checked" summary, which names the site, is not saved from private
  windows.
- Settings read from storage are validated, and the nspell and is-buffer licence
  notices ship with the extension.

### Added

- **Suggestions for more kinds of mistake**: missing apostrophes (`dont`, `im`),
  words run together (`alot`, `infact`, `thankyou`), words spelled by ear (`fone`,
  `enuff`, `becuz`) and names without their capital (`london`, `austraila`).
- **More word-choice rules**: `could of`, `your a`, `whose been`, `suppose to`,
  `can't breath`, `good advise`, `weather or not`, `I wont`, `I cant`.
- `test/e2e/addon.mjs`, which installs the built add-on in Firefox, and
  `test/unit/precision.test.mjs`, a list of correct sentences no rule may flag.
- `src/content/layout.js`: a `ResizeObserver` on each editor and the boxes that
  contain it, plus a short sampling window opened by focus changes, `class`/
  `style`/`hidden` flips and window resizes. Any box that moves repaints that
  session's marks — once per frame through a CSS transition.
- `test/fixtures/gmail-compose-resize.html` plus two e2e checks: marks cover
  their words across the row growing and collapsing, and the card re-anchors
  under the same shift.
- **A real suggestion engine** (`src/core/suggest.js`). nspell's suggester is a
  Hunspell port that does not generate adjacent transpositions, so `teh` never
  offered `the`, `peice` never offered `piece`, and `maintainance`, `particurly`,
  `basicly`, `tounge` and `yatch` got nothing or the wrong word. The engine now
  generates one- and two-edit candidates itself (deletions, insertions,
  substitutions and transpositions), validates them against the dictionary, and
  ranks them by a weighted Damerau-Levenshtein distance with QWERTY key
  adjacency, a letter-multiset bonus (a rearrangement beats a substitution) and
  a curated everyday-word tier. `teh → the`, `thier → their`, `wich → which`,
  `gaurd → guard`, `basicly → basically`, `maintainance → maintenance`,
  `tounge → tongue`, `yatch → yacht` all lead with the intended word. No
  frequency corpus is bundled: the common-word tier is hand-picked data, so no
  LDC/CC-BY-SA licence enters the extension.
- **Context-aware word choice** (`src/core/context.js`): a word can be spelled
  correctly and still be wrong. High-precision rules flag `its` → `it's` before
  a determiner/verb, `your welcome` → `you're welcome`, `their is` → `there is`,
  `better then` → `better than`, `the affect` → `the effect`, `will loose` →
  `will lose`, and the Australian noun/verb pairs `practice`/`practise` and
  `license`/`licence`. Each rule fires only when the surrounding text cannot be
  read the other way; genuine possessives and verbs are left alone. New issue
  kind `context`, card label *Wrong word?*.
- **Sentence capitalisation and the pronoun `i`** (`src/core/grammar.js`): a
  lowercase word after `.!?` is flagged (abbreviation dots like `etc.` and
  `e.g.` are not sentence ends), and a standalone `i` is always `I`. New kind
  `capitalisation`. A block's first word is not assumed to start a sentence, so
  continuation lines and list items are not noise.
- **Article agreement** (`src/core/grammar.js`): `a apple` → `an apple`,
  `an dog` → `a dog`, judged by the *sound* of the next word with curated
  exceptions for silent h (`an hour`), /juː/ (`a university`, `a European`),
  /wʌ/ (`a one-time offer`) and acronyms (`an FBI`, `a MP`, `a NASA`). New kind
  `article`.
- **Cross-block repeats**: `session.check` threads each block's trailing word into
  the next, so `the<br>the` is caught. `checker.analyse(text, {previousWord})`
  carries it; the engine stays DOM-free.
- `test/unit/suggestions.test.mjs`, `context.test.mjs`, `grammar.test.mjs`
  (54 new engine tests) and `test/fixtures/context-checks.html` plus three e2e
  checks (21 total). Every new rule has a test that fails with the rule
  neutralised.

### Changed

- **Suggestions keep the case of the word typed.** `Recieve` offers `Receive`,
  `RECIEVE` offers `RECEIVE`, and an all-caps American spelling offers the
  all-caps Australian form (`COLOR → COLOUR`, was `Colour`). `auForm` and the
  ranker both mirror the source word's case shape.
- **A capitalised typo is a spelling issue, not a dead end.** `Recieve` at the
  start of a sentence was classed `unknown` and got an empty card. A capitalised
  word one confident typo-edit from the dictionary (a transposition, a
  doubled/missing letter, or a near-key/vowel substitution) is now `bad` and
  gets suggestions. Names and abbreviations stay `unknown`: `Uber → Umber` is a
  distant substitution and `NSW → NEW` is an acronym, so neither is reclassified.
- **Suggestions are computed on demand.** `checkText` no longer searches for
  suggestions on every keystroke-driven re-check; the issue carries a lazy
  `suggestions` getter the card triggers when it opens. `session.check` assigns
  `issue.block` instead of spreading, so the getter is not evaluated early. The
  expensive two-edit sweep runs only when a word asks for it.
- **Clicking a flagged word puts the caret where you clicked.** Marks used to
  swallow the click, so you could not place the cursor in a flagged word. The click
  now reaches the editor and the card opens below without taking focus. Typing,
  Escape or a second click on the word dismisses it; double-click and drag select
  text as usual. The whole word is the target, not the 5 px strip under it.
- **The dictionary loads only when there is text to check**, not in every frame of
  every page. Page-wide style watching is likewise limited to pages with an editor.
- *Add to dictionary* is offered only for words the dictionary lacks. On a
  word-choice, capitalisation or article card it did nothing useful.
- The popup accepts several words at once.

### Fixed

- Picking a suggestion in a second editor no longer edits the first one. The card
  stayed bound to whichever editor it was first opened from.
- Replacing a bold or styled word no longer joins it to the next word.
- A replacement is no longer written over the wrong text when the editor changed
  while the card was open.
- Correct English is no longer flagged in many common cases: `the factors that
  affect me`, `the screw isn't loose`, `theory and practice of law`, `their need is
  great`, `its most popular feature`, `We felt better. Then we left.`, `an A in
  maths`, `a herb`, `i.e.` and a line ending `this.` followed by one starting
  `This`.
- Long text no longer freezes the tab. An email of 6,400 sentences took 7.4 s to
  check and now takes about 30 ms, and a long pasted string is no longer quadratic.
- Removing a word from the personal dictionary no longer removes the real word from
  the bundled one, and removing a capitalised word now works.
- Turning the extension off gives editors Firefox's own spellcheck back.
- Spellcheck keeps working in open tabs after the extension updates or reloads.
- Underlines in Gmail's body no longer vanish when focus moves to another field.
- Escape closes the card without also closing Gmail's compose window.
- Removing a repeated word before punctuation no longer leaves a stray space.
- Undo works after a replacement in a subject line or other field.
- The popup shows the last check, which it never loaded, and counts the whole page
  rather than the last field checked.
- Underlines sit on the text in tall single-line fields and under any page CSS.
- New editors are found on pages that never stop changing, and in fields inside open
  shadow roots.
- Editors that were closed are released from memory.
- Words added elsewhere are no longer lost when adding one from a page restored by
  the Back button.
- `Research notes` and similar fields are no longer mistaken for search boxes.
- **Marks stayed where the text used to be when the compose window resized.**
  Gmail grows a Cc/Bcc row while the recipient field has focus and collapses it
  on blur; the body moves by the height of that row, the window never resizes,
  and the only thing that had ever triggered a re-measure was the window
  `resize` event or a scroll. Marks are viewport-positioned, so they were left
  floating a row's height away from the words they belong to (`recieve` stayed
  at y=210 while the word moved to y=247 in the fixture). Nothing re-checks the
  text for this: the geometry of the editor's own box is now what the overlay
  follows.
- **An open suggestion card now follows its word** instead of being closed (or
  left behind) by the same reflow. It is re-anchored on the mark that matches
  the word it was opened for, and keeps pointing at the live issue object so a
  pick still replaces the right offsets after a re-check.
- Repainting is no longer skipped for a session whose marks were all scrolled
  out of view: the test was `session.marked`, which is `false` for an editor
  with issues that are currently off-screen, so scrolling back never restored
  the squiggles.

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
