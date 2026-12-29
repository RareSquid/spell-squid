# Spell Squid

Firefox MV3 extension: Australian English spelling, word-choice, capitalisation and article checks in any text field, built around Gmail's compose window. Plain ES modules bundled by esbuild; `nspell` + en_AU Hunspell dictionary; no background script, no network. Firefox ≥ 140.

**Gmail compatibility is the hard requirement.** It took a lot of work; do not change discovery, replacement or layout-following without running both e2e scripts. The fixtures model Gmail; only a manual pass (`docs/development.md`) proves the real site.

## Commands

- `npm run build` → `dist/` (the only loadable folder; git-ignored)
- `npm run test:unit` · `npm run test:e2e` (builds first; needs `npx playwright install firefox`)
- Fast e2e: run `node test/e2e/run.mjs --shard=N/3` for N=1..3 in parallel plus `node test/e2e/addon.mjs`; `run.mjs "text"` filters by name
- `npm run lint` (`web-ext lint` on `dist/`, must be 0/0/0) · `npm run package`
- Load: `about:debugging` → This Firefox → Load Temporary Add-on → `dist/manifest.json`
- Release: `UPDATE-WORKFLOW.md` (a pushed `v*` tag signs and publishes; never tag or push one unasked)
- No Node on PATH? `bun scripts/build.mjs`; `deno test --no-check -A --node-modules-dir=manual test/unit/*.test.mjs`; `deno run -A --node-modules-dir=manual test/e2e/run.mjs`; `bunx web-ext@8 lint --self-hosted --source-dir dist`
- No formatter or ESLint configured: 2-space, single quotes, semicolons, ~110 columns

## Map

```
src/manifest.base.json   template; build stamps version from package.json
src/core/                DOM-free, unit-tested
  checker.js             analyse(text,{previousWord}) → {issues, words, trailingWord}; suggest(); personal words
  australian.js          US → AU spelling rules; the dictionary validates each rewrite
  suggest.js phonetic.js candidates + ranking; lazy sound-alike index
  context.js grammar.js  word-choice rules (data); capitals and a/an
src/shared/settings.js   storage access and validation (content + popup)
src/content/             content script, every frame of every page
  index.js               lifecycle, events, observers, sessions
  fields.js              which elements are editors
  session.js             one per editor: check, measure, replace, native spellcheck
  segmenter.js mirror.js text ↔ DOM ranges; measuring inside input/textarea
  overlay.js card.js     closed shadow root: marks, suggestion card
  layout.js              repaint when editors move
  dictionary.js diagnostics.js
src/popup/               toolbar popup
dict/                    supplement.txt (accept), au-variants.txt (irregular US → AU); compiled into content.js
```

## Contracts

- No runtime messaging. Contexts communicate only through `storage.local` + `storage.onChanged`.
- Keys: `enabled`, `suppressNative` (bool, default true), `personal` (string[]), `diagnostics` (bool, default false), `stats` `{host, words, issues, at}`, `lastError` `{message, at}`.
- Issue: `{start, end, word, kind, suggestions}`; kinds `spelling` (lazy `suggestions` getter, + `auForm`), `unknown`, `repeated` (+ `previousEnd`), `context`, `capitalisation`, `article`.
- Page attributes: `data-spell-squid-native` (our `spellcheck=false`), `data-spell-squid-skip` (page opt-out), `data-spell-squid-stats` (diagnostics only).

## Permissions and security

- `storage`: settings. `<all_urls>` + `all_frames`: any page can hold a text field; `activeTab` cannot check as you type.
- No `web_accessible_resources`, no `getURL` in pages: either exposes the install UUID. Default MV3 CSP; no remote code.
- Overlay shadow root stays closed; act only on `isTrusted` clicks.
- No `innerHTML`. Page text goes through `textContent`.
- Never read passwords (even revealed), autofill fields or search boxes. Never store or log the user's text; `stats` is not saved in private windows.

## Gotchas

- Gmail's body may have no `contenteditable` attribute: it is found by the caret and must stay attached after focus leaves.
- Never insert nodes into an editor. Replace with `execCommand('insertText')`; Firefox eats the space after an inline element it empties, hence `#restoreSpace`.
- Marks are `pointer-events: none`; clicks reach the editor, then `overlay.issueAt()` hit-tests. This is what lets the caret land in flagged words.
- Never spread an issue: it triggers the expensive `suggestions` getter.
- `au-variants.txt` overrides the dictionary: a word listed there is flagged even if en_AU accepts it.
- `australian.js` rules are tied to stems so an ordinary typo (`yor`, `untill`) is never labelled American; add typos to `test/unit/australian.test.mjs` before widening one.
- Never mutate nspell (`add`/`remove`): it deletes real dictionary words.
- Anchor any regex starting with a repeated class with a lookbehind, or long pasted strings freeze the tab.
- New word-choice rule: first add correct sentences it must not flag to `test/unit/precision.test.mjs`.
- Every unmatched word is underlined, names included. That is a product decision.
- The e2e stub forces the shadow root open and uses real mouse clicks.
- Known open bugs: `TODO.md`. Bug fixes add a line to `CHANGELOG.md` under `[Unreleased]`.
