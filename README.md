# spell-squid — Australian English spellchecker for Firefox

A Firefox extension that underlines misspelled words on any page, in Australian
English, and works inside Gmail's compose window — body and subject line —
without touching Gmail's markup.

**Status, read this first.** The checking engine, the overlay and the Gmail-shaped
fixture are all verified (77 unit checks, 38 end-to-end checks and an installed
add-on check in Firefox, `web-ext lint` clean). The extension has **not** been run against a signed-in
Gmail account yet, and nothing has been published or signed. Gmail is modelled
by `test/fixtures/gmail-compose.html` from its current compose DOM; the manual
checklist under [Verification](#verification) is the step that has not been done.
Treat "works in Gmail" as *strongly indicated, not proven*, until you run it.

0.1.1 fixed a dead load from `src/`. 0.1.3 fixed the reason Gmail still showed
nothing with the extension running: **its compose body is not a
`[contenteditable]` element**, so editor discovery now follows the caret instead
of a selector. Both failures are documented under
[Troubleshooting](#troubleshooting).

```
npm install
npm run build          # → dist/
```

Then in Firefox: `about:debugging` → **This Firefox** → **Load Temporary Add-on…**
→ pick **`dist/manifest.json`** (not the repo root, not `src/`). The card's
*Location* must read `…/spell-squid/dist/`, and the popup's subtitle must show
the version in `package.json` — an older one means a stale load.
Temporary add-ons vanish when Firefox restarts; after every `npm run build`,
reload the add-on **and** reload the tab.

- [Screenshots](#screenshots)
- [What it does](#what-it-does)
- [Requirements](#requirements)
- [Build and test](#build-and-test)
- [Troubleshooting](#troubleshooting)
- [How it works](#how-it-works)
- [Source map](#source-map)
- [Data files](#data-files)
- [Contracts and conventions](#contracts-and-conventions)
- [Verification](#verification)
- [Known limitations and defects](#known-limitations-and-defects)
- [Where to add things](#where-to-add-things)
- [Roadmap](#roadmap)
- [Legal and license](#legal-and-license)

## Screenshots

Marks and suggestion card over the compose fixture (taken from the running
extension by `test/e2e/screenshots.mjs`):

![Suggestion card over the Gmail compose fixture](docs/screenshot-compose.png)

The toolbar popup, dark-only in the Squid Suite palette:

![Toolbar popup with settings and personal dictionary](docs/screenshot-popup.png)

## What it does

- Underlines misspelled words in Australian English in any text area of any page:
  `contenteditable` rich-text editors, `<input>` fields (including Gmail's subject
  line) and `<textarea>`.
- Leads suggestions with the Australian spelling when the word is a known
  American variant: `color` → `colour`, `maneuver` → `manoeuvre`, `mom` → `mum`
  (171 pairs in `dict/au-variants.txt`).
- Flags a repeated word (`the the`) with a *Remove word* action, including a
  repeat that crosses a line break (`the<br>the`).
- **Checks word choice, not just spelling.** High-precision context rules flag
  `its` → `it's`, `your welcome` → `you're welcome`, `their is` → `there is`,
  `better then` → `better than`, `the affect` → `the effect`, `will loose` →
  `will lose`, and the Australian noun/verb pairs `practice`/`practise` and
  `license`/`licence` — only where the surrounding text makes the intended word
  unambiguous. Also `could of` → `could have`, `your a` → `you're a`, `I wont` →
  `I won't`, `whose been` → `who's been`, `the good advise` → `the good advice`.
  Sentence capitalisation (`Hello. world`), the pronoun `i` → `I`,
  and article agreement (`a apple` → `an apple`, judged by sound) are checked too.
- **Suggestions that find the intended word.** A transposition-aware candidate
  generator and weighted ranker replace nspell's blind suggester: `teh → the`,
  `peice → piece`, `basicly → basically`, `maintainance → maintenance`,
  `tounge → tongue`, `yatch → yacht`. Suggestions keep the case you typed
  (`Recieve → Receive`, `COLOR → COLOUR`), and a capitalised typo gets
  suggestions instead of an empty card. Missing apostrophes (`dont`), words run
  together (`alot`, `infact`), words spelled by ear (`fone`, `enuff`) and names
  without their capital (`london`, `austraila`) are recognised as such.
- **Underlines every word the dictionary does not match**, including names and
  abbreviations it lacks (`Telstra`, `NSW`, `EBITDA`). Nothing is silently
  accepted; where no sensible correction exists the card shows the word as
  *Not in dictionary* with **Add to dictionary** and **Ignore**, and no
  suggestion rows.
- Click a flagged word and the caret goes where you clicked, as on any other word,
  while a card with up to five suggestions opens below it. Keep typing, press
  Escape or click the word again to dismiss it. Double-click and drag still select
  text and do not open the card.
- Personal dictionary, master on/off switch and a "Replace Firefox spellcheck"
  switch in the toolbar popup. Everything is stored in `browser.storage.local`.
- Never inserts elements into the page's editors and never reads or sends your
  text anywhere: the dictionary is bundled (49,823 entries) and all checking
  happens locally. No network access at runtime, no telemetry.

## Requirements

| Thing | Version used here | Notes |
|---|---|---|
| Firefox | 159.0 verified | manifest needs ≥ 140 (desktop) / ≥ 142 (Android) for `data_collection_permissions` |
| Node | 26.12.1 verified (`>=20` in `engines`) | only for building and testing; the extension itself is plain JS |
| Python 3 + Pillow | 3.12.10 / Pillow 12.3.0 | only for `npm run icons` (the PNGs are committed) |

The extension itself has no build-time dependency at runtime — `dist/` is
self-contained.

## Build and test

| Command | What it does |
|---|---|
| `npm run build` | bundles `src/` + copies `dict/`, `assets/`, `icons/` into `dist/`, stamping the manifest version from `package.json` |
| `npm run watch` | same, rebuilding `content.js` on change (inline sourcemaps) |
| `npm run test:unit` | `node --test test/unit/*.test.mjs` — engine only, no browser, ~0.3 s |
| `npm run test:e2e` | builds, then runs `run.mjs` (38 checks against the fixtures) and `addon.mjs` (the built add-on installed in Firefox). Needs `npx playwright install firefox` once |
| `node test/e2e/run.mjs --shard=1/3` | one third of the checks; start all three side by side to finish in ~10 s. Any other argument filters by test name |
| `npm test` | unit then e2e |
| `npm run lint` | `web-ext lint` on `dist/` — currently 0 errors, 0 warnings, 0 notices |
| `npm run firefox` | builds, then launches Firefox with the add-on preloaded (`web-ext run`, throwaway profile — no Gmail session) |
| `npm run package` | builds and writes `dist/spell_squid_australian_english-<version>.zip` (rename to `.xpi` to install) |
| `npm run icons` | redraws `icons/icon-*.png` from `scripts/make_icons.py` |
| `npm run dict` | re-downloads `dict/en_AU.*` from LibreOffice dictionaries |
| `node test/e2e/screenshots.mjs` | writes `test/e2e/artifacts/*.png` (git-ignored) and prints the card's suggestion rows |

Do not run `npm run lint` against the repo root — `web-ext` must see `dist/`,
otherwise it lints `node_modules`.

## Troubleshooting

Work through these in order. Each one has a single observable answer, which is
the whole point: "nothing happens" has three different causes and they look
identical from the compose window.

**1. Is the add-on loaded from `dist/`?** In `about:debugging` → *This Firefox*,
the Spell Squid card's **Location** must end in `spell-squid/dist/`. If it says
`spell-squid/src/`, remove it and load `dist/manifest.json`. Firefox will happily
list an add-on whose content script does not exist.

**2. Is it running on this page?** With text in an editor, the page's console
(`Ctrl+Shift+K`) should find the overlay:

```js
document.querySelector('#spell-squid-host')
```

`null` means nothing has been flagged yet, or the script never ran: wrong folder
(1), the site is on Firefox's restricted list, or Firefox restarted and dropped
the temporary add-on. A failure to start is shown in the toolbar popup as
`Error: …` in pink, and in the console as `[spell-squid] failed to start:`.

**3. Turn on diagnostics.** They are off by default because the page can read them
too. In `about:debugging`, **Inspect** the add-on and run:

```js
browser.storage.local.set({ diagnostics: true })
```

**4. Did it find the field?** Now, in the page's console:

```js
JSON.parse(document.documentElement.getAttribute('data-spell-squid-stats'))
```

That returns what the last scan/check saw — no user text, only counts and field
labels:

- `editors` — one line each for the compose body (`ce:…Message Body…`) and the
  subject (`field:…Subject…`) when both are attached. If your field is missing from that list, the scan skipped it.
- `candidates` — every `[contenteditable]` on the page with
  `attr=… | editable=… | on=…`, i.e. why an element was not attached:
  `attr=false` (not editable), `editable=false` (Firefox says it is not
  editable), or `on=false` with both true (scan skipped it — a bug). **An empty
  `candidates` list with a working editor is the signature of a host app whose
  editor has no `contenteditable` attribute** — that was Gmail, and it is why
  discovery now follows the caret.
- `focus` — the element the caret is in, with `editable=`, `shadowHost=`,
  `designMode=`, `iframe=` and `on=`. If the editor is real but nothing is
  attached, this is the line that says what it actually is.
- `words` — how many words the segmenter actually read. `0` with an attached
  editor means the block walker saw no text.
- `issues` / `marked` — how many were flagged, and how many sessions painted.

With text in the body, expect `words` in the tens and `issues` > 0. `words` > 0
with `issues` = 0 means the checker read the text and considered it correct in
Australian English.

**5. It works elsewhere but not in Gmail.** Reload the Gmail tab after loading
the add-on. Then check that the
compose window is the standard one (a `contenteditable` body); if Gmail ever
moves compose into an `iframe` or a canvas editor, the scan will not see it and
that is a known gap in [Known limitations](#known-limitations-and-defects).

Reset a wedged install by removing the add-on in `about:debugging`, reloading
the tab, and loading `dist/manifest.json` again — there is no state outside
`browser.storage.local`.

## How it works

Three layers, only the first of which is interesting to a non-browser project:

```
            ┌──────────────────────────────────────────────┐
 text  ────▶│ core/checker.js  (nspell + en_AU.dic)        │  pure JS, no DOM
            │ tokenise → mask URLs/emails/paths → verdict  │  unit-tested in Node
            └───────────────┬──────────────────────────────┘
                            │ issues: {start, end, word, kind, suggestions}
        ┌───────────────────▼───────────────────┐
        │ content/segmenter.js                  │  DOM → text blocks + parts
        │ walk blocks/<br>, skip code/pre/svg,  │  (each char maps back to a
        │ contenteditable=false, display:none   │  Text node + offset)
        └───────────────────┬───────────────────┘
                            │ blocks
        ┌───────────────────▼───────────────────┐
        │ content/session.js                    │  one per editable region
        │ check → measure rects → paint         │  debounced 240–320 ms
        └───────────────────┬───────────────────┘
                            │ rects (viewport coords)
        ┌───────────────────▼───────────────────┐
        │ content/overlay.js + card.js          │  one shadow-DOM host per page
        │ fixed layer, squiggle marks           │  marks + suggestion card
        └───────────────────────────────────────┘
```

The design decision that makes Gmail work: **the overlay never writes into the
editor.** Gmail's compose body is a React-managed `contenteditable`; wrapping
words in `<span>`s (what a naive spellchecker does) corrupts its model, breaks
the caret and can duplicate text on send. Instead we measure with
`Range.getClientRects()` and draw absolutely-positioned squiggle marks in a
`position: fixed` shadow root at `z-index: 2147483647`. Each mark's box is the
word's whole line box (a few px of pad on every side) and the wavy 5 px band is
drawn at the bottom of it by `::after`.

**Marks never take pointer events.** A click on a flagged word goes to the editor,
which places the caret natively; a `click` listener on `window` then asks the
overlay whether a mark lies under that point and opens the card. The shadow root
is closed and the card ignores synthetic events, so a page script can neither
read it nor press *Add to dictionary*. The only write to the
editor is the replacement the user explicitly picks, done with
`document.execCommand('insertText')` after selecting the word's range — which
fires `input`, so Gmail sees a normal edit and Ctrl+Z undoes it. Form fields use
the same command, with `setRangeText` as the fallback. Before writing, the text
under the issue is compared with the word on the card, so a stale card never
overwrites something else.

**Editor discovery cannot rely on `[contenteditable]`.** Gmail's current compose
body carries no `contenteditable` attribute at all (0 matches on the page while
the body is fully editable), so a selector-based scan attaches to nothing and the
extension looks dead while running perfectly. Discovery therefore has three
sources, in this order: `[contenteditable]` elements (fast path for ordinary
pages), `input`/`textarea` fields that are visible and not search boxes, and —
the one that matters for Gmail — **whatever the caret is in**, resolved on
`focusin` through `event.composedPath()[0]`, then up the ancestor chain, across
shadow boundaries, with `document.designMode === 'on'` as the last resort. Such an
editor cannot be found again by selector, so it stays attached after the caret
leaves, until it is removed or stops being editable. An
editor found inside an open shadow root gets its own `MutationObserver`, because
the one on `document` cannot see inside it. If you add a host app, add a
fixture for its shape before trusting the scan — `test/fixtures/designmode-editor.html`
exists because a page can be fully editable with no contenteditable attribute
anywhere.

The subject line needs a different measurement path (`content/mirror.js`): a
Range cannot reach inside an `<input>`, so the value is rendered into a hidden,
identically-styled div inside our shadow root (where page CSS cannot restyle it
and page scripts cannot see it), each flagged span is measured there, and the boxes are
translated back to the field's content box (accounting for `scrollLeft`/`scrollTop`).

Block segmentation matters as much as the overlay: `hello<br>world` must not
become the word `helloworld`, and words split across inline nodes
(`colo<b>ur</b>`) must not become two errors. `segmenter.js` walks the DOM,
starts a new block at every block-level element or `<br>`, and keeps a `parts`
table so any character offset maps back to a real `(Text node, offset)` pair.

To stop Firefox's own checker double-flagging `colour` with a US dictionary, the
extension sets `spellcheck="false"` on editors it manages (toggle in the popup)
and re-asserts it when Gmail sets `spellcheck="true"` back. It records its own
attribute edit as `data-spell-squid-native="off"` so a site's own
`spellcheck="false"` is still respected on later scans, and puts the site's value
back when an editor is released or the extension is turned off.

Robustness rules that are load-bearing — do not relax them:

- Debounce is 240 ms after `input`, 320 ms after DOM mutations (Gmail re-renders
  constantly), and every re-check is a full re-scan of the editor. That is cheap
  because checking is linear in the length of the text: 64,000 words take ~30 ms.
  `test/unit/precision.test.mjs` fails if a pattern goes quadratic.
- **The dictionary is parsed on first use**, not at boot: this script runs in every
  frame of every page, and parsing costs ~50 ms and ~20 MB.
- On scroll the marks are re-measured, rAF-throttled, because a Gmail thread
  scrolls inside its own container and `position: fixed` marks would otherwise
  stay put.
- **Marks follow the editor's box, not an event.** A `ResizeObserver` watches
  each editor and the boxes that contain it (firing once per frame through a
  CSS transition), and focus changes, class/style flips and window resizes open
  a short sampling window — `layout.js` re-measures whatever box moved. Gmail's
  compose grows a Cc/Bcc row when the recipient field is focused and collapses
  it on blur, moving every line of the body without resizing the window, so a
  `resize` listener alone never sees it.
- A mutation inside our own host is ignored, and our host lives in a shadow root,
  so the observer cannot feed back into itself.

## Source map

| File | Role |
|---|---|
| `src/manifest.base.json` | MV3 manifest template; the build stamps `version` and writes `dist/manifest.json`. Deliberately **not** called `manifest.json`: `dist/` must be the only loadable folder. `matches: <all_urls>`, `all_frames: true`, `permissions: ["storage"]` only |
| `src/core/checker.js` | The engine: masking, tokenising, verdicts, suggestions, personal dictionary, repeated-word detection, and the context/capitalisation/article passes. **No DOM** — keep it that way so it stays unit-testable |
| `src/core/suggest.js` | Candidate generation (one- and two-edit, transposition-aware) and weighted ranking: Damerau-Levenshtein + QWERTY adjacency + letter-multiset bonus + a curated common-word tier. Case preservation. **No DOM** |
| `src/core/context.js` | High-precision word-choice rules (its/it's, your/you're, there/their, than/then, affect/effect, lose/loose, AU practise/practice + licence/license). Data-driven, **no DOM** |
| `src/core/grammar.js` | Sentence capitalisation, the pronoun `i`, and article agreement judged by sound (silent h, /juː/, /wʌ/, acronyms). **No DOM** |
| `src/core/phonetic.js` | Sound-alike keys and the lazy index behind them. **No DOM** |
| `src/shared/settings.js` | `browser`/`chrome` shim, storage defaults and validation, personal-dictionary writes. Used by the content script and the popup |
| `src/content/dictionary.js` | Dictionary imports (bundled as text) and the checker built from them |
| `src/content/fields.js` | Editor discovery: selector, fields, caret, shadow roots, designMode, and what is never read |
| `src/content/diagnostics.js` | Opt-in page-visible diagnostics |
| `src/content/segmenter.js` | DOM → blocks + offset→`(node, offset)` mapping; the skip rules live here |
| `src/content/mirror.js` | Measuring inside `<input>`/`<textarea>`; field-range replacement |
| `src/content/session.js` | One session per editable region: check, measure, paint, replace, remove, native-spellcheck suppression |
| `src/content/layout.js` | Watches editor geometry (`ResizeObserver` on the editor and its wrappers, plus sampled boxes after focus/attribute/window changes) so marks repaint when the page reflows without a window resize |
| `src/content/overlay.js` | Shadow host, layer CSS, mark creation, hit-testing, card wiring, Squid Suite tokens |
| `src/content/card.js` | The suggestion card, built with DOM APIs (no `innerHTML`) |
| `src/content/index.js` | Lifecycle, sessions, event wiring, mutation observers, settings sync, the popup's status line |
| `src/popup/*` | Toolbar popup: two switches, personal dictionary list, status line |
| `scripts/build.mjs` | esbuild bundle + static copy + manifest version stamp |
| `scripts/make_icons.py` | Icon generator (Pillow), badge + "A" + pink squiggle |
| `scripts/fetch-dict.mjs` | Re-downloads the dictionary and its licence notice |
| `test/unit/checker.test.mjs` | 15 engine tests, including validation of every variant pair |
| `test/unit/suggestions.test.mjs` | Suggestion ranking, case preservation, capitalised-typo verdict, lazy search and its budget |
| `test/unit/context.test.mjs` | Word-choice rules: each fires only in its unambiguous context and stays quiet on correct prose |
| `test/unit/grammar.test.mjs` | Capitalisation, the pronoun `i`, article agreement and cross-block state |
| `test/unit/precision.test.mjs` | Correct sentences that must stay unflagged, mistakes that must be caught, and pathological input |
| `test/e2e/run.mjs` | 38 DOM checks in Playwright Firefox against `test/fixtures/`, with a stubbed `browser` API |
| `test/e2e/addon.mjs` | Installs `dist/` as a temporary add-on and drives the Gmail fixture: manifest, sandbox, real storage |
| `test/fixtures/gmail-compose.html` | Gmail-shaped compose: body, subject input, quoted signature, URL/email line |
| `test/fixtures/gmail-scroll.html` | Long body in its own scroller, for the scroll-repaint check |
| `test/fixtures/gmail-compose-resize.html` | Compose that grows a Cc/Bcc row when the recipient field is focused, moving the body without resizing the window; each flagged word is its own span so a mark can be compared with the word's box |
| `test/fixtures/designmode-editor.html` | Editable document with **no** `contenteditable` attribute (designMode), for the caret-based discovery check |
| `test/fixtures/caret-editor.html` | An editor in a shadow root that only the caret reveals, beside an ordinary field |
| `test/fixtures/fields.html` | Fields that must and must not be checked, under hostile page CSS |
| `test/fixtures/context-checks.html` | Compose body exercising word-choice, capitalisation, article and cross-block repeat checks |

## Data files

| File | What it is |
|---|---|
| `dict/en_AU.aff`, `dict/en_AU.dic` | SCOWL en_AU from LibreOffice dictionaries (49,823 entries, 554 KB). Committed, and **compiled into `dist/content.js` at build time** (esbuild `text` loader) so the running extension never fetches them — editing a dictionary file needs `npm run build` and an add-on reload |
| `dict/README_en_AU.txt` | The copyright and permission notice that must ship with the above |
| `dict/supplement.txt` | Extra accepted words (Australian colloquialisms, email/software vocabulary). One word per line, `#` comments |
| `dict/au-variants.txt` | US→AU pairs, `american australian`, used to lead the suggestion list. A unit test asserts every pair: the AU form is accepted **and** the US form is flagged, so a rotten entry fails the suite |
| `assets/fonts/DMSans-Regular.ttf`, `-Bold.ttf`, `DMSans-OFL.txt` | Popup type. The in-page card uses the system font: loading ours into a page would expose the install's unique `moz-extension://` address to it |

If a word is rejected but correct, prefer `dict/supplement.txt` (data, no code)
over a special case in `checker.js`.

## Contracts and conventions

- **One version string.** Edit `package.json`; `scripts/build.mjs` stamps the
  manifest. The popup reads it from `runtime.getManifest()`. Never type a version
  literal anywhere else.
- **Never inject nodes into a page's editor.** Marks and the card live in the
  overlay's shadow root. If a feature seems to need an editor write, it belongs
  in `session.replace()`.
- **Never write page text into `innerHTML`.** `card.js` builds DOM; the string
  builder was removed because `web-ext lint` flagged it and a word from the page
  must never be parsed as markup.
- **`core/checker.js` stays DOM-free.** Both the node tests and the browser
  depend on that split.
- **Nothing unmatched is silently accepted.** `verdict()` has four answers:
  `good` (dictionary, supplement or personal list), `bad` (unknown lowercase
  word — gets suggestions), `unknown` (unknown but name/abbreviation/product
  shaped — underlined, no suggestions) and `skip` (not a word: a single letter,
  or a token carrying a digit). Only non-words are skipped, plus `code`/`pre`,
  `contenteditable="false"` regions, `display:none`, and the masked spans
  (URLs, emails, paths, money). Changing any of that is a product decision and
  needs a case in `test/unit/checker.test.mjs`.
- **Design tokens** are the Squid Suite palette (canvas `#101216`, badge
  `#1B1E23`, plate `#262A30`, well `#0B0D10`, bone `#DDE1E6`, muted `#98A1AC`,
  cyan `#86D4DD` = interaction, pink `#FFA0C4` = attention). Dark mode only. The
  one exception is the squiggle itself, `#e8548c`, a deepened pink so a 2 px
  stroke reads on both white and dark page backgrounds.
- **`dist/` is generated** and git-ignored; a fresh clone must run `npm run build`
  before Firefox can load it.
- Test scripts belong in this repo, with paths relative to the repo root (both
  `run.mjs` and `screenshots.mjs` derive everything from `import.meta.dirname`).

## Verification

```
$ npm run test:unit      # 77 pass
$ npm run test:e2e       # 38 e2e checks, then 5 installed-add-on checks
$ npm run lint           # errors 0  notices 0  warnings 0
```

The e2e names in `run.mjs` say what each check covers. The ones that carry the
Gmail behaviour, against `test/fixtures/gmail-compose.html` unless named otherwise:

1. dictionary loads in-page and answers `colour` = good, `color` = bad, first
   suggestion `colour`;
2. exact mark set over the compose body and subject (signature, URL, email and
   the split-across-nodes `colour` all correct);
3. the editor's `innerHTML` is byte-identical before and after painting, and no
   element of ours exists inside it;
4. the subject `<input>` mark sits on the input's own line (mirror measurement);
5. clicking a flagged word opens the card with `colour` first, an `AU` tag, and the
   two actions;
6. the whole word is the click target, the caret lands exactly where the click did,
   typing continues from there, and double-click and drag select text;
7. picking `colour` rewrites the body, fires an `input` event, and leaves exactly
   one `color` mark (the subject line's);
8. *Add to dictionary* persists to storage and clears the mark;
9. *Remove word* fixes `is is`;
10. typing new text produces a fresh check;
11. Escape closes the card;
12. setting `enabled: false` in storage clears every mark;
13. marks follow the text when a scrolled thread moves;
14. the `data-spell-squid-stats` attribute names the compose body and subject as
    attached, reports the issue/word counts, and does **not** attach Gmail's
    hidden `hist_state` input;
15. an unmatched name (`Squidleigh`) is underlined and its card reads *Not in
    dictionary* with zero suggestion rows;
16. an editable document with no `contenteditable` attribute at all (designMode)
    is discovered from the caret and underlined after typing;
17. marks cover their words when the compose window grows a Cc/Bcc row on focus
    and collapses it on blur — no window `resize` fires for either
    (`gmail-compose-resize.html`, every mark compared with its word's box);
18. the suggestion card stays open and re-anchors on its word when the same
    layout shift happens under it;
19. a context issue (`Its a lovely day`) opens a *Wrong word?* card offering
    `It's`, and picking it rewrites the word and fires an `input` event
    (`context-checks.html`);
20. capitalisation (`Hello. world` → `World`), the pronoun `i` → `I`, article
    agreement (`A apple` → `An`, `An dog` → `A`) and a cross-block repeat
    (`the<br>the`) are all flagged (`context-checks.html`);
21. the editor's `innerHTML` is byte-identical before and after the context
    checks paint, with no element of ours inside it
    (`context-checks.html`).

**The manual Gmail pass that has not been done** — do this before claiming Gmail
support, and record the result in `CHANGELOG.md`:

1. Load `dist/` as a temporary add-on, open `https://mail.google.com`, compose a
   new message.
2. Type `I recieve the color report.` in the body: expect marks under `recieve`
   and `color`.
3. Click inside `color`: the caret lands where you clicked. Pick `colour`: the word
   changes, the mark disappears, and Gmail keeps its own formatting/undo working
   (`Ctrl+Z` should undo the replacement).
4. Put `Quarterly color figures` in the subject: expect a mark there too.
5. Send the message to yourself and confirm the body arrived as typed — this is
   the check that proves the editor was not corrupted.
6. Repeat in a reply (quoted text present) and in a Gmail window that has been
   resized and scrolled.
7. Click into the To field and then click back into the body: the row of
   recipient chips grows and collapses, and the squiggles must move with the
   text — never stay where the words used to be.

## Known limitations and defects

Ranked by risk. None of these is hidden from the popup or the fixture.

1. **No run against a real signed-in Gmail account** — the fixture mirrors the
   current compose DOM but cannot prove Gmail's own editor logic. Highest risk,
   see the checklist above.
2. **Every unmatched word is underlined, including names and abbreviations the
   dictionary lacks** (`Telstra`, `NSW`, `EBITDA`). That is the requested rule —
   nothing is silently accepted — and the cost is noise on a page full of local
   names. The escape hatches are *Add to dictionary* in the card and
   `dict/supplement.txt`; there is no per-word "ignore forever" without adding
   the word.
3. **CSS transforms on an ancestor are unhandled.** Marks use viewport
   coordinates from `getClientRects()`, so a `transform: scale()`/`translate()`
   layout can drift. Untested for that case.
4. **Suggestion ranking is heuristic, not corpus-backed.** The engine generates
   transposition-aware candidates and ranks them by weighted edit distance, key
   adjacency, a letter-multiset bonus and a curated common-word tier. This fixes
   the cases nspell missed (`teh → the`, `basicly → basically`) but a rare word
   can still outrank the intended one when both are the same distance away. A
   frequency corpus would sharpen this but would drag an LDC/CC-BY-SA licence
   into the bundle, so the tier is hand-picked data instead.
5. **Shadow DOM editors are only entered when open** and only once focused — a
   closed shadow root cannot be reached from a content script at all, and
   discovery waits for the caret. An editor whose text is rendered to canvas
   (Google Docs) can never be checked.
6. **Word-choice rules are a curated, high-precision set, not a grammar.**
   `its`/`it's`, `your`/`you're`, `there`/`their`/`they're`, `than`/`then`,
   `affect`/`effect`, `lose`/`loose` and the AU `practice`/`practise`,
   `license`/`licence` pairs are checked only in unambiguous contexts. There is
   no full homophone disambiguation, tense agreement, or style checking; a
   confusion outside the rule set is not flagged.
7. **`<input>` measurement is a mirror**, so exotic field styling
   (`text-indent`, RTL, `transform`) may offset marks. The subject line and plain
   text fields are correct in the fixture.
8. **Marks re-measure on scroll in an rAF**, capped by a 60 ms-ish throttle;
   on a very long document in a slow profile the squiggles can lag a frame behind
   the text. Not measurable as a defect on this machine.
9. **No context-menu or keyboard way to open the card** — interaction is
   click-only.
10. **Personal dictionary is `storage.local`**: per profile, not synced, and lost
    with the profile.
11. **Unsigned and unpublished.** `npm run package` produces a zip that Firefox
    will only load via `about:debugging` (temporary) until it is signed by AMO.
12. **Modal dialogs**: see `TODO.md`.

## Where to add things

| Change | File |
|---|---|
| A word the checker wrongly rejects | `dict/supplement.txt` |
| A US→AU pair | `dict/au-variants.txt` (+ the validating test is automatic) |
| A new checking rule or a tokenisation change | `src/core/checker.js` + `test/unit/checker.test.mjs` |
| A word-choice (confusion) rule | `src/core/context.js` + a correct sentence it must not flag in `test/unit/precision.test.mjs` |
| A capitalisation or article rule / sound exception | `src/core/grammar.js` + `test/unit/grammar.test.mjs` |
| Suggestion ranking or candidate generation | `src/core/suggest.js` + `test/unit/suggestions.test.mjs` |
| A region that must not be checked | `src/content/segmenter.js` (`SKIP_TAGS`, `isSkippedElement`) |
| A new kind of issue | `checker.js` (kind) → `card.js` (label/actions) → `overlay.js` (mark title) → `session.js` (fix) |
| Card layout, colours, wording | `src/content/card.js` + the CSS string in `src/content/overlay.js` |
| A new setting | `DEFAULTS` and `normalise()` in `src/shared/settings.js`, controls in `src/popup/`, handling in `index.js` → `applySettings()` |
| Editor detection (a new host shape) | `src/content/fields.js` |
| An icon or colour tweak | `scripts/make_icons.py`, then `npm run icons` |
| Anything packaging- or manifest-related | `src/manifest.base.json`, `scripts/build.mjs` |

## Roadmap

Not started, in rough priority order: sign and publish to AMO; per-site
on/off; right-click context menu on a squiggle; editor support across shadow
roots; a suggestion ranker that learns from accepted corrections; dictionary
switching (AU / GB / NZ) with the same table-driven approach; widening the
word-choice rule set and adding tense/number agreement.

Done since the last revision: sentence-capitalisation, the pronoun `i`, article
agreement, a curated set of homophone/confusion checks, cross-block repeated
words, and a transposition-aware suggestion ranker with case preservation.

## Legal and license

MIT — see `LICENSE`, copyright "RareSquid and the spell-squid contributors".

Bundled third-party: the en_AU Hunspell dictionary from the SCOWL word lists via
LibreOffice dictionaries (BSD-style, Kevin Atkinson, plus public-domain
contributions — full notice in `dict/README_en_AU.txt`), and DM Sans (SIL Open
Font License 1.1 — `assets/fonts/DMSans-OFL.txt`), nspell and is-buffer (MIT). All
notices ship in the packaged extension.

The extension checklist runs locally and stores only what the popup shows
(settings, personal words, a one-line "last checked" summary, which is not written
from private windows). No text leaves the
browser; `browser_specific_settings.gecko.data_collection_permissions` declares
`["none"]` accordingly.
