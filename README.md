<p align="center"><img src="icons/icon-128.png" width="96" alt="Spell Squid logo"></p>

<h1 align="center">Spell Squid</h1>

<p align="center"><b>Australian English spellchecking for Firefox, wherever you type.</b><br>
Catches typos, American spellings and wrong words. Everything stays on your computer.</p>

<p align="center">
  <a href="https://github.com/RareSquid/spell-squid/releases"><img src="https://img.shields.io/github/v/release/RareSquid/spell-squid?label=version&color=e8548c" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/Firefox-140%2B-e8548c" alt="Firefox 140 or later">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-e8548c" alt="MIT licence"></a>
</p>

<p align="center"><img src="docs/images/hero.png" width="900" alt="An email with several mistakes underlined, and Spell Squid's card offering colour in place of color"></p>

<div align="center">

### Download

**[Install Spell Squid](https://github.com/RareSquid/spell-squid/releases/latest/download/spell-squid.xpi)**

Open the link in Firefox 140 or later on a computer, and choose **Add**. It updates itself after that.

[All releases](https://github.com/RareSquid/spell-squid/releases) · [Changelog](CHANGELOG.md) · [Help](#faq)

</div>

> [!NOTE]
> Spell Squid is built around Gmail. Every release is tested in Firefox against a copy of Gmail's compose
> window, and 0.4.0 was also [checked by hand in a real Gmail account](docs/development.md#manual-gmail-check).

<table align="center">
  <tr>
    <td align="center" width="25%"><h3>49,823</h3>dictionary entries<br><sub>Australian English</sub></td>
    <td align="center" width="25%"><h3>2,500+</h3>American spellings<br><sub>matched to the Australian one</sub></td>
    <td align="center" width="25%"><h3>~50 ms</h3>to check 60,000 words<br><sub>on a desktop PC</sub></td>
    <td align="center" width="25%"><h3>0</h3>words sent anywhere<br><sub>no accounts or tracking</sub></td>
  </tr>
</table>

## Why Spell Squid

- **It's Australian first.** `color` offers `colour`, `organize` offers `organise` and `mom` offers `mum`,
  at the top of the list.
- **It reads the sentence.** `Its a lovely day` and `better then that` are spelled correctly and still
  wrong. Spell Squid catches both.
- **It's private.** The dictionary is built in, so your writing never leaves your browser.
- **It stays out of the way.** Underlines are drawn above the page, not inside your text. Your email only
  changes when you pick a suggestion, and Ctrl+Z undoes it.

## Features

<table>
  <tr>
    <td width="50%" valign="top"><img src="docs/images/australian.png" alt="The card for organize, with organise first and marked AU"><br><b>Australian spelling</b><br>American spellings are named as such, with the Australian one first. That includes <code>reorganizing</code>, <code>color-coded</code> and <code>pediatrician</code>.</td>
    <td width="50%" valign="top"><img src="docs/images/word-choice.png" alt="The card for Its, offering It's"><br><b>Wrong words</b><br><code>its</code> and <code>it's</code>, <code>your</code> and <code>you're</code>, <code>then</code> and <code>than</code>, <code>could of</code>, <code>licence</code> and <code>license</code>, <code>flat tire</code>, <code>paid by check</code>.</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src="docs/images/typos.png" alt="The card for definately, with definitely first"><br><b>Better suggestions</b><br>Finds the word you meant, including swapped letters and words spelled by ear.</td>
    <td width="50%" valign="top"><img src="docs/images/repeated.png" alt="The card for a repeated the, with a Remove word button"><br><b>Repeated words</b><br>Spots <code>the the</code>, even across a line break, and removes the extra one.</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src="docs/images/dictionary.png" alt="The card for the name Squidleigh, with Add to dictionary and Ignore"><br><b>Your own words</b><br>Add names and jargon once and they're never flagged again.</td>
    <td width="50%" valign="top"><img src="docs/images/popup.png" alt="The toolbar popup, with two switches and the personal dictionary"><br><b>Simple controls</b><br>Turn checking on or off and manage your dictionary from the toolbar.</td>
  </tr>
</table>

- **Works in**: email bodies, subject lines, comment boxes, forms and most rich text editors.
- **Capitals**: the start of a sentence, `i` on its own, and names such as `london`.
- **Articles**: `a apple` and `an useful tool`, judged by sound rather than spelling.
- **Left alone**: web addresses, email addresses, file paths and code.

## Using it

1. Type as usual. Mistakes get a pink underline.
2. Click an underlined word to see suggestions.
3. Pick one, or choose **Add to dictionary** or **Ignore**. Press Escape to close the card.

Spell Squid turns off Firefox's own spellchecker in the fields it checks, so words aren't underlined
twice. You can change that in the toolbar popup.

## FAQ

<details>
<summary><b>Why does it need access to every website?</b></summary>

Any page can have a text field, and Firefox has no narrower permission that allows checking as you type.
Spell Squid only looks at fields you can write in. It skips passwords, search boxes and fields that a
site marks as personal details, such as your name or address.

</details>

<details>
<summary><b>Why are names underlined?</b></summary>

Spell Squid underlines every word it doesn't know, so that a real mistake is never hidden. Click the name
and choose **Add to dictionary**, and it won't be flagged again.

</details>

<details>
<summary><b>Nothing is underlined. What's wrong?</b></summary>

Reload the page first, then check that **Check my writing** is on in the toolbar popup. Firefox doesn't
let extensions run on some pages, including its own settings and Mozilla's add-ons site. If it still
doesn't work, see [when a site doesn't work](docs/development.md#when-a-site-doesnt-work).

</details>

<details>
<summary><b>Does it work in Google Docs?</b></summary>

No. Google Docs draws its text as a picture, which leaves nothing for an extension to read.

</details>

<details>
<summary><b>Why isn't it on Mozilla's add-ons site?</b></summary>

It's released here instead. Mozilla still checks and signs every release, and Firefox won't install one
that isn't signed.

</details>

## What it won't do

- **Send your writing anywhere**, for any reason.
- **Rewrite your style.** It flags mistakes, not opinions.
- **Guess.** Word-choice rules only fire when the sentence makes the right word clear, so some mistakes
  get through.
- **Change your text by itself.** Every correction is one you clicked.

## Known limits

- **Names and abbreviations are underlined** until you add them, including common ones like `Telstra`.
- **It isn't a full grammar checker.** It knows a set of common mix-ups, not tense or style.
- **Your dictionary stays in one Firefox profile.** It doesn't sync between computers.
- **The suggestion card needs a mouse.** There's no keyboard shortcut for it yet.
- **Some editors can't be read**, including Google Docs.

Known bugs are in [TODO.md](TODO.md).

## Privacy

Spell Squid makes no network requests and collects nothing. Your settings, your personal dictionary and
a one-line summary of the last check (the site's name, the time, word count and issue count) are kept in Firefox on
your computer. The summary isn't saved in private windows. Firefox itself contacts GitHub to look for
updates.

## Feedback

Found a mistake it missed, or a word it shouldn't flag? [Open an issue](https://github.com/RareSquid/spell-squid/issues)
with the sentence. Issues are public, so leave out anything private.

## Building from source

You need [Node](https://nodejs.org) 22 or later.

```bash
npm ci
npm run build                    # makes dist/
npx playwright install firefox   # once, for the browser tests
npm test
```

To try your build, open `about:debugging` in Firefox, choose **This Firefox** › **Load Temporary Add-on**
and pick `dist/manifest.json`. Firefox removes it when it restarts.

[Development guide](docs/development.md) · [Releasing an update](UPDATE-WORKFLOW.md)

## Acknowledgements

The dictionary is the Australian English one from [SCOWL](http://wordlist.aspell.net/), by way of
[LibreOffice](https://github.com/LibreOffice/dictionaries), and is read with
[nspell](https://github.com/wooorm/nspell). The popup is set in
[DM Sans](https://github.com/googlefonts/dm-fonts).

## License

[MIT](LICENSE). The [dictionary](dict/README_en_AU.txt) and [DM Sans](assets/fonts/DMSans-OFL.txt) keep
their own licences, and every notice ships inside the extension.
