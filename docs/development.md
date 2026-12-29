# Development

Commands, the file map and the rules for changing code are in [CLAUDE.md](../CLAUDE.md).
Releasing is in [UPDATE-WORKFLOW.md](../UPDATE-WORKFLOW.md), known bugs in
[TODO.md](../TODO.md).

- A correct word gets flagged: add it to `dict/supplement.txt`. List each form, except that a verb in
  `-ise` brings `-ised`, `-ising`, `-isation`, `-iser` and `-isable` with it.
- An American spelling is missing: if it follows a pattern, add its stem to a rule in
  `src/core/australian.js`; if it's irregular, add the pair to `dict/au-variants.txt`. If it's
  also an ordinary word (`tire`, `check`), it needs a sentence rule in `src/core/context.js`.
- The README's pictures are out of date: `npm run build`, then
  `node test/e2e/screenshots.mjs --readme`.

## Why it works in Gmail

**It never adds anything to the editor.** Gmail manages its own compose body, and wrapping
words in extra elements breaks the caret and can corrupt the message. Spell Squid measures
where each word sits and draws the underlines in a separate layer above the page. The only
edit it makes is the suggestion you pick, sent through the browser's own insert command so
Gmail sees normal typing and Ctrl+Z works.

**It finds the editor by the caret.** Gmail's compose body may have no `contenteditable`
attribute, so searching the page for one finds nothing. Spell Squid also checks whatever
the caret is in, and stays attached after the caret leaves.

**Clicks go to the page first.** The underlines ignore the mouse, so the caret lands where
you clicked. Spell Squid then checks whether an underline was at that point and opens the
card.

**It follows the layout.** Gmail moves the message when the recipient row grows or shrinks,
without resizing the window. Spell Squid watches the editor's position instead of relying
on resize events.

**Subject lines are measured in a copy.** Browsers don't expose word positions inside an
`<input>`, so the text is laid out in a hidden, identically styled copy.

## Manual Gmail check

The automated tests use a copy of Gmail's compose window. Only this proves the real one.
It was last done for 0.4.0. Repeat it after changing how editors are found, measured or edited,
and record the result in `CHANGELOG.md`.

1. Load `dist/manifest.json` as a temporary add-on and start a new message in Gmail.
2. Type `I recieve the color report.` Both mistakes are underlined.
3. Click inside `color`. The caret lands where you clicked. Pick `colour`, then press
   Ctrl+Z: the change is undone.
4. Put `Quarterly color figures` in the subject. `color` is underlined, in the right place.
5. Click into the To field and back into the body. The underlines move with the text.
6. Send it to yourself. The message arrives exactly as typed.
7. Repeat in a reply with quoted text, and in a compose window you've resized and scrolled.

## When a site doesn't work

1. In `about:debugging`, check that the add-on's **Location** ends in `spell-squid/dist/`,
   then reload the page. If it failed to start, the toolbar popup says why.
2. Diagnostics are off by default because the page can read them. To turn them on, click
   **Inspect** next to the add-on and run:

   ```js
   browser.storage.local.set({ diagnostics: true })
   ```

3. Click into the field, type something, then run this in the page's own console:

   ```js
   JSON.parse(document.documentElement.getAttribute('data-spell-squid-stats'))
   ```

It holds counts and field labels, never your text:

- `editors`: the fields being checked. If yours is missing, it wasn't recognised.
- `focus`: what the caret is in, and whether Firefox considers it editable.
- `candidates`: every `contenteditable` element, and why any were passed over.
- `words`: how many words were read. `0` in a field with text means the text wasn't found.
- `issues` and `marked`: how many mistakes were found, and how many fields were underlined.

Before supporting a new kind of editor, add a page like it to `test/fixtures/`. Set
`diagnostics` back to `false` when you're done.
