import nspell from 'nspell';
import { PhoneticIndex } from './phonetic.js';
import {
  capitalise, hasConfidentNeighbour, matchCase, MAX_SUGGEST_LENGTH, neighbours, NEVER_SUGGEST, rank,
} from './suggest.js';
import { iseVerb, toAustralian } from './australian.js';
import { contextIssue } from './context.js';
import { endsSentence, capitalisationIssue, articleIssue } from './grammar.js';

/* --------------------------------------------------------------------------
 * Australian English spelling verdicts.
 *
 * This module is deliberately DOM-free: `node --test test/unit` runs it with
 * no browser. Everything the overlay needs is a list of {start, end, word,
 * kind, suggestions} offsets into the text that was checked.
 * ------------------------------------------------------------------------ */

// A candidate word: letters (with combining marks), optionally joined by an
// apostrophe or hyphen. "don’t", "pre-approved", "co-operate" stay one token.
const WORD_RE = /[\p{L}\p{M}]+(?:['\u2019\u2011-][\p{L}\p{M}]+)*/gu;

/* Things that must never be spell-checked. Masked before tokenising.
 *
 * Every pattern that opens with a repeated class is anchored by a lookbehind on
 * the same class. Without it, a long unbroken string (a pasted token, a data
 * URL) is rescanned from each of its characters and freezes the tab. */
const MASK_RES = [
  /(?:https?:\/\/|ftp:\/\/|www\.)[^\s<>"'`]+/giu,
  /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu,
  /(?<![\p{L}\p{N}-])[\p{L}\p{N}-]+\.(?:com|net|org|edu|gov|io|co|ai|app|dev|au|uk|nz|us|ca|de|fr|tv)\b/giu,
  /(?<!\S)\S*[\\/]\S*/gu, // paths, and/or, machine names
  /\$\s?\d[\d,.]*/gu,
  /@[\p{L}\p{N}_.-]+/gu, // handles
];

// Repeats that are real English, not a typo.
const ALLOWED_REPEATS = new Set(['had', 'that', 'very', 'no', 'so']);

// Parts of a hyphenated compound that the dictionary check does not need to
// recognise on their own. "pre-approved" and "co-ordinated" are correct
// English even though "pre" and "ordinated" are not standalone words.
const COMPOUND_PARTS = new Set([
  'pre', 'post', 'ante', 'anti', 'auto', 'bi', 'co', 'counter', 'cross', 'de',
  'dis', 'ex', 'extra', 'half', 'ill', 'inter', 'intra', 'macro', 'meta',
  'micro', 'mid', 'mini', 'mis', 'mono', 'multi', 'neo', 'non', 'over', 'pan',
  'poly', 'post', 'pro', 'pseudo', 'quasi', 're', 'semi', 'self', 'sub',
  'super', 'trans', 'tri', 'ultra', 'un', 'under', 'uni', 'vice', 'well',
]);

const MAX_CACHE = 20000;

function maskRanges(text) {
  const ranges = [];
  for (const re of MASK_RES) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      if (!m[0]) continue;
      ranges.push([m.index, m.index + m[0].length]);
    }
  }
  if (ranges.length < 2) return ranges;
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [ranges[0]];
  for (let i = 1; i < ranges.length; i += 1) {
    const last = merged[merged.length - 1];
    if (ranges[i][0] <= last[1]) last[1] = Math.max(last[1], ranges[i][1]);
    else merged.push(ranges[i]);
  }
  return merged;
}

const HAS_DIGIT = /\d/u;

/* The longest word in the dictionary is well under this. Anything longer is a
 * pasted token: underline it, but never search for what it might have been. */
const MAX_WORD = 45;

// "3pm" and "mp3" must not hand "pm" / "mp" to the dictionary as words.
function continuesRun(text, start) {
  return start > 0 && /[\p{L}\p{N}]/u.test(text[start - 1]);
}

/** Lookup form of a word: case and typographic punctuation do not matter. */
const fold = (word) => word.toLowerCase().replace(/\u2019/g, "'").replace(/\u2011/g, '-');

const isGrade = (token) => token.word === 'A';

/** Does a clause end at `offset`? */
const endsPhrase = (text, offset) => /^\s*(?:$|[.,;:!?)\r\n])/.test(text.slice(offset, offset + 8));

/** Only spaces between two words: they are read together. */
const isGap = (between) => /^[^\S\r\n]+$/.test(between);

const CONDITIONALS = new Set(['if', 'when', 'once', 'unless', 'until']);

/** "i.e." and "(i)" are not the pronoun. */
const isLoneLetter = (text, end) => /^(?:\.\p{L}|\))/u.test(text.slice(end, end + 2));

export class SpellSquid {
  /**
   * @param {object} spell nspell instance
   * @param {{supplement?: string[], personal?: string[], variants?: Map<string,string>}} opts
   */
  constructor(spell, { supplement = [], personal = [], variants = new Map() } = {}) {
    this.spell = spell;
    this.supplement = new Set(supplement.filter(Boolean).map(fold));
    this.variants = variants;
    this.personal = new Set();
    this.verdicts = new Map();
    this.suggestions = new Map();
    this.auForms = new Map();
    this.phonetics = null;
    // What the suggestion engine validates candidates against. nspell itself is
    // never mutated: removing a personal word must not remove the dictionary's.
    this.lexicon = { correct: (word) => this.#isKnown(word) };
    this.setPersonal(personal);
  }

  /** In the dictionary, the supplement or the personal list, as one word. */
  #isKnown(word) {
    const key = fold(word);
    if (this.personal.has(key)) return true;
    // The dictionary accepts a few American forms ("groveled"). The table wins.
    if (this.variants.has(key)) return false;
    if (this.supplement.has(key) || this.spell.correct(word)) return true;
    const verb = iseVerb(key);
    return Boolean(verb && (this.supplement.has(verb) || this.spell.correct(verb)));
  }

  #soundsLike(word) {
    this.phonetics ??= new PhoneticIndex(Object.keys(this.spell.data));
    return this.phonetics.lookup(word);
  }

  #forget() {
    this.verdicts.clear();
    this.suggestions.clear();
    this.auForms.clear();
  }

  /** Build from raw file contents (works in the browser and in Node). */
  static fromText({ aff, dic, supplement = '', variants = '', personal = [] }) {
    const spell = nspell(aff, dic);
    const words = supplement
      .split(/\r?\n/)
      .flatMap((line) => line.replace(/#.*$/, '').split(/\s+/))
      .filter(Boolean);
    const variantMap = new Map();
    for (const line of variants.split(/\r?\n/)) {
      const clean = line.replace(/#.*$/, '').trim();
      if (!clean) continue;
      const [us, au] = clean.split(/\s+/);
      if (us && au) variantMap.set(us.toLowerCase(), au);
    }
    return new SpellSquid(spell, { supplement: words, personal, variants: variantMap });
  }

  /** The Australian form of an American spelling, in the case it was typed, or null. */
  auForm(word) {
    if (word.length > MAX_WORD) return null;
    const cached = this.auForms.get(word);
    if (cached !== undefined) return cached;
    const result = this.#findAuForm(word);
    if (this.auForms.size > MAX_CACHE) this.auForms.clear();
    this.auForms.set(word, result);
    return result;
  }

  #findAuForm(word) {
    const lower = word.toLowerCase();
    const au = this.variants.get(lower) ?? toAustralian(lower, (text) => this.#isKnown(text));
    if (au) return matchCase(word, au);

    // "neighbor's" → "neighbour's", "color-coded" → "colour-coded"
    const [, stem, ending] = word.match(/^(.{2,})(['\u2019]s)$/iu) ?? [];
    if (stem) {
      const base = this.auForm(stem);
      return base && base + ending;
    }
    if (!/[-\u2011]/.test(word)) return null;
    let changed = false;
    const parts = word.split(/([-\u2011])/).map((part) => {
      if (part.length < 2 || this.#isCompoundPart(part)) return part;
      const base = this.auForm(part);
      if (base) changed = true;
      return base ?? part;
    });
    return changed && parts.every((part) => part.length < 2 || this.#isCompoundPart(part)) ? parts.join('') : null;
  }

  /* ---------------------------------------------------------------- words */

  addPersonal(word) {
    const key = fold(String(word || '').trim());
    if (!key || this.personal.has(key)) return false;
    this.personal.add(key);
    this.#forget();
    return true;
  }

  removePersonal(word) {
    if (!this.personal.delete(fold(String(word || '').trim()))) return false;
    this.#forget();
    return true;
  }

  get personalWords() {
    return [...this.personal].sort();
  }

  setPersonal(words) {
    this.personal.clear();
    for (const word of Array.isArray(words) ? words : []) this.addPersonal(word);
    this.#forget();
  }

  /**
   * Is this token spelled correctly in Australian English?
   *
   * 'good'    — matched by the dictionary, the supplement or the personal list.
   * 'bad'     — unknown, and a lowercase word, so suggestions are useful.
   * 'unknown' — unknown but not a shape we can suggest for (a name, an
   *             abbreviation, a product): still underlined, no suggestions.
   * 'skip'    — not a word at all (a single letter, or it carries a digit).
   */
  verdict(word) {
    const cached = this.verdicts.get(word);
    if (cached) return cached;
    const result = this.#computeVerdict(word);
    if (this.verdicts.size > MAX_CACHE) this.verdicts.clear();
    this.verdicts.set(word, result);
    return result;
  }

  #computeVerdict(word) {
    if (word.length < 2) return 'skip';
    if (HAS_DIGIT.test(word)) return 'skip';
    if (this.#isCorrect(word)) return 'good';
    if (word.length > MAX_WORD) return 'unknown';
    // "Behavior" starting a sentence is American, not somebody's name.
    if (this.auForm(word)) return 'bad';
    // Unknown, but shaped like a name (Sarah), an abbreviation (EBITDA) or a
    // product (iPhone). Nothing is silently ignored — these are underlined —
    // but suggesting "Umber" for "Uber" is noise, so they carry no suggestions.
    if (/^\p{Lu}/u.test(word)) {
      // A capitalised word one confident typo-edit from the dictionary is a
      // misspelling, not a name: "Recieve" at the start of a sentence used to
      // get an empty card. "Uber" → "Umber" is a distant substitution, so it
      // stays unknown.
      return hasConfidentNeighbour(this.lexicon, word) ? 'bad' : 'unknown';
    }
    return 'bad';
  }

  #isCorrect(word) {
    if (this.#isKnown(word)) return true;
    const parts = word.split(/[-\u2011]/).filter(Boolean);
    if (parts.length > 1) {
      // "co-ordinated" → "coordinated"
      return parts.every((part) => this.#isCompoundPart(part)) || this.#isKnown(parts.join(''));
    }
    const possessive = word.match(/^(.{2,})['\u2019](?:s|ll|re|ve|d|t|m)$/iu);
    return Boolean(possessive && this.#isKnown(possessive[1]));
  }

  #isCompoundPart(part) {
    return part.length === 1 || COMPOUND_PARTS.has(part.toLowerCase()) || this.#isKnown(part);
  }

  /**
   * Up to `limit` replacements for `word`, best first, in the case it was typed.
   * Expensive on a miss: call it when a card opens, never while checking text.
   */
  suggest(word, limit = 5) {
    const key = `${word}\u0000${limit}`;
    const hit = this.suggestions.get(key);
    if (hit) return hit;
    if (this.suggestions.size > MAX_CACHE) this.suggestions.clear();
    const result = word.length > MAX_WORD ? [] : this.#search(word, limit);
    this.suggestions.set(key, result);
    return result;
  }

  #search(word, limit) {
    const out = [];
    const seen = new Set([word]);
    const push = (text) => {
      // "sydny" → "Sydney": keep a capital the dictionary insists on.
      const cased = matchCase(word, text);
      const answer = cased === text || text.includes(' ') || this.#isKnown(cased) ? cased : text;
      if (out.length >= limit || seen.has(answer) || NEVER_SUGGEST.has(text.toLowerCase())) return;
      seen.add(answer);
      out.push(answer);
    };

    // The Australian form of a known US spelling leads every suggestion list:
    // "maneuver" alone would otherwise suggest "makeover".
    const au = this.auForm(word);
    if (au) push(au);

    // "london": the word is right, only its capital is missing.
    const capitalised = capitalise(word);
    if (this.#isKnown(capitalised)) push(capitalised);

    const ranked = rank(word, neighbours(this.lexicon, word, {
      deep: true,
      soundsLike: (text) => this.#soundsLike(text),
      australian: (text) => toAustralian(text, (form) => this.#isKnown(form)),
    }));
    for (const entry of ranked) push(entry.text);

    // nspell still contributes affix-derived forms our generator cannot reach
    // ("basic's"), and covers anything the edit sweep missed.
    const capitals = [];
    if (out.length < limit && word.length <= MAX_SUGGEST_LENGTH) {
      const wantsLower = /^\p{Ll}/u.test(word);
      for (const text of this.spell.suggest(word) ?? []) {
        // A lowercase misspelling should not be answered with a capitalised
        // neighbour ("color" → "Colo") when better candidates exist.
        if (wantsLower && /^\p{Lu}/u.test(text)) capitals.push(text);
        else push(text);
      }
    }

    const repaired = this.#repairCompound(word);
    if (repaired) push(repaired);
    if (out.length < 2) capitals.forEach(push);
    return out;
  }

  /** Hyphenated compounds: fix the bad part, keep the rest. */
  #repairCompound(word) {
    const parts = word.split(/[-\u2011]/);
    if (parts.length < 2) return null;
    const fixed = parts.map((part) => {
      if (!part || this.#isCompoundPart(part)) return part;
      const [best] = rank(part, neighbours(this.lexicon, part));
      return best ? matchCase(part, best.text) : part;
    }).join('-');
    return fixed === word ? null : fixed;
  }

  /* ---------------------------------------------------------------- text */

  /**
   * Split text into words once, for every pass that needs them. A masked span
   * (a URL, an address) or a digit run is a null: not a word, and a break
   * between the words either side of it.
   */
  #tokenise(text) {
    const masked = maskRanges(text);
    const tokens = [];
    let mask = 0;
    for (const { 0: word, index: start } of text.matchAll(WORD_RE)) {
      const end = start + word.length;
      while (mask < masked.length && masked[mask][1] <= start) mask += 1;
      const hidden = mask < masked.length && masked[mask][0] < end;
      tokens.push(hidden || continuesRun(text, start)
        ? null
        : { word, start, end, lower: fold(word), verdict: this.verdict(word) });
    }
    return tokens;
  }

  /**
   * Check one block of text.
   *
   * @param {string} text
   * @param {{previousWord?: string|null}} [opts] the `trailingWord` of the block
   *   before this one, so a repeat across a <br> or a <div> is seen
   * @returns {{issues: Array<{start:number,end:number,word:string,kind:string,suggestions:string[]}>,
   *   words: number, trailingWord: string|null}}
   */
  analyse(text, { previousWord = null } = {}) {
    if (!text) return { issues: [], words: 0, trailingWord: null };
    const tokens = this.#tokenise(text);
    const issues = [];
    let words = 0;
    // A block's first word is not assumed to start a sentence: email lines and
    // list items routinely continue one ("had enough" on its own line), and
    // flagging those would be noise. The pronoun "i" is always capitalised.
    let sentenceStart = false;
    let conditional = false;
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (!token) { sentenceStart = false; continue; }
      if (token.verdict !== 'skip') words += 1;
      if (sentenceStart) conditional = false;

      if (token.verdict === 'bad') issues.push(this.#spellingIssue(token));
      else if (token.verdict === 'unknown') {
        // Not in the dictionary and not something we can suggest for. It still
        // gets a squiggle: an unmatched word is never silently accepted.
        const { start, end, word } = token;
        issues.push({ start, end, word, kind: 'unknown', suggestions: [] });
      } else {
        this.#usageIssues(issues, text, tokens, i, { sentenceStart, conditional, previousWord });
      }

      if (CONDITIONALS.has(token.lower)) conditional = true;
      // The text before the next word carries the boundary punctuation and any
      // abbreviation ("e.g.", "etc.").
      const next = tokens[i + 1];
      sentenceStart = next ? endsSentence(text, next.start) : false;
    }
    const last = tokens.at(-1);
    const trailingWord = last && !text.slice(last.end).trim() ? last.word : null;
    return { issues, words, trailingWord };
  }

  #spellingIssue({ start, end, word }) {
    const checker = this;
    return {
      start,
      end,
      word,
      kind: 'spelling',
      auForm: this.auForm(word),
      // Searching is the expensive part and only the card needs it, so it runs
      // when something reads it. Spreading an issue would trigger it.
      get suggestions() { return checker.suggest(word); },
    };
  }

  /** Repeats, word choice, capitals and articles, for a correctly spelled word. */
  #usageIssues(issues, text, tokens, i, { sentenceStart, conditional, previousWord }) {
    const token = tokens[i];
    const beside = (a, b) => Boolean(a && b) && isGap(text.slice(a.end, b.start));
    const { start, end, word, lower, verdict } = token;
    const [prev, next, afterNext] = [tokens[i - 1], tokens[i + 1], tokens[i + 2]];
    const hasPrev = beside(prev, token);
    const hasNext = beside(token, next);
    const hasAfterNext = hasNext && beside(next, afterNext);

    if (verdict === 'good') {
      const before = i > 0
        ? prev && /^\s+$/.test(text.slice(prev.end, start)) && prev.lower
        : previousWord && !text.slice(0, start).trim() && fold(previousWord);
      if (before === lower && !ALLOWED_REPEATS.has(lower)) {
        issues.push({
          start, end, word, kind: 'repeated', suggestions: [],
          previousEnd: i > 0 ? prev.end : null,
        });
      }

      const context = contextIssue(token, {
        beforePrev: hasPrev && beside(tokens[i - 2], prev) ? tokens[i - 2].lower : null,
        ends: endsPhrase(text, end),
        prev: hasPrev ? prev.lower : null,
        next: hasNext && !isGrade(next) ? next.lower : null,
        afterNext: hasAfterNext ? afterNext.lower : null,
        nextEnds: hasNext && endsPhrase(text, next.end),
        afterNextEnds: hasAfterNext && endsPhrase(text, afterNext.end),
        conditional,
      });
      if (context) issues.push(context);
    }

    if (!isLoneLetter(text, end)) {
      const capital = capitalisationIssue(token, sentenceStart);
      if (capital) issues.push(capital);
    }

    // Only judge a following word the dictionary knows, so a name never gets a
    // false "an". A capital A mid-sentence is a grade or a label, not an article.
    const isLabel = isGrade(token) && i > 0 && !sentenceStart;
    if (hasNext && next.verdict === 'good' && !isLabel) {
      const article = articleIssue(token, next.word);
      if (article) issues.push(article);
    }
  }

  /** The issues alone, for a caller with a single block. */
  checkText(text, opts) {
    return this.analyse(text, opts).issues;
  }
}
