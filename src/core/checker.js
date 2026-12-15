import nspell from 'nspell';
import { neighbours, hasConfidentNeighbour, matchCase, rank } from './suggest.js';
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

// Things that must never be spell-checked. Masked before tokenising.
const MASK_RES = [
  /(?:https?:\/\/|ftp:\/\/|www\.)[^\s<>"'`]+/giu,
  /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu,
  /(?<![\p{L}\p{N}])[\p{L}\p{N}-]+\.(?:com|net|org|edu|gov|io|co|ai|app|dev|au|uk|nz|us|ca|de|fr|tv)\b/giu,
  /\S*[\\/]\S*/gu, // paths, and/or, machine names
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

function inRanges(start, end, ranges) {
  for (const [a, b] of ranges) {
    if (start < b && end > a) return true;
  }
  return false;
}

const CAPS = /^\p{Lu}[\p{Lu}\p{M}\p{N}]*$/u;
const HAS_DIGIT = /\d/u;
const UPPER_AFTER_FIRST = /^(?!\p{Lu}\p{Lu})\p{Lu}\p{Ll}*\p{Lu}/u; // iPhone, McDonald

// "3pm" and "mp3" must not hand "pm" / "mp" to the dictionary as words.
function continuesRun(text, start) {
  return start > 0 && /[\p{L}\p{N}]/u.test(text[start - 1]);
}

export class SpellSquid {
  /**
   * @param {object} spell nspell instance
   * @param {{supplement?: string[], personal?: string[], variants?: Map<string,string>}} opts
   */
  constructor(spell, { supplement = [], personal = [], variants = new Map() } = {}) {
    this.spell = spell;
    this.supplement = new Set(supplement.filter(Boolean).map((w) => w.toLowerCase()));
    this.variants = variants;
    this.personal = new Set();
    this.verdicts = new Map();
    this.suggestions = new Map();
    for (const word of personal) this.addPersonal(word);
  }

  /** Build from raw file contents (works in the browser and in Node). */
  static fromText({ aff, dic, supplement = '', variants = '', personal = [] }) {
    const spell = nspell(aff, dic);
    const words = supplement
      .split(/\r?\n/)
      .map((line) => line.replace(/#.*$/, '').trim())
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

  /** The Australian form of a word, when the table knows one. */
  auForm(word) {
    const au = this.variants.get(word.toLowerCase());
    if (!au) return null;
    return matchCase(word, au);
  }

  /* ---------------------------------------------------------------- words */

  addPersonal(word) {
    const clean = String(word || '').trim();
    if (!clean) return false;
    if (this.personal.has(clean.toLowerCase())) return false;
    this.personal.add(clean.toLowerCase());
    this.spell.add(clean);
    this.verdicts.clear();
    this.suggestions.delete(clean.toLowerCase());
    return true;
  }

  removePersonal(word) {
    const clean = String(word || '').trim().toLowerCase();
    if (!this.personal.has(clean)) return false;
    this.personal.delete(clean);
    this.spell.remove(clean);
    this.verdicts.clear();
    return true;
  }

  get personalWords() {
    return [...this.personal].sort();
  }

  setPersonal(words) {
    for (const word of [...this.personal]) this.removePersonal(word);
    for (const word of words ?? []) this.addPersonal(word);
    this.verdicts.clear();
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
    const lower = word.toLowerCase();
    if (this.personal.has(lower) || this.supplement.has(lower)) return 'good';
    if (this.#isCorrect(word)) return 'good';
    // Unknown, but shaped like a name (Sarah), an abbreviation (EBITDA) or a
    // product (iPhone). Nothing is silently ignored — these are underlined —
    // but suggesting "Umber" for "Uber" is noise, so they carry no suggestions.
    if (CAPS.test(word) || UPPER_AFTER_FIRST.test(word) || /^\p{Lu}/u.test(word)) {
      // A capitalised word one confident typo-edit from the dictionary is a
      // misspelling, not a name: "Recieve" at the start of a sentence used to
      // get an empty card. "Uber" → "Umber" is a distant substitution, so it
      // stays unknown.
      return hasConfidentNeighbour(this.spell, word) ? 'bad' : 'unknown';
    }
    return 'bad';
  }

  #isCorrect(word) {
    if (this.spell.correct(word)) return true;
    if (word.includes('-') || word.includes('\u2011')) {
      const parts = word.split(/[-\u2011]/).filter(Boolean);
      if (parts.length < 2) return false;
      if (parts.every((p) => p.length === 1 || this.spell.correct(p))) return true;
      if (parts.every((p) => p.length === 1 || this.spell.correct(p)
        || COMPOUND_PARTS.has(p.toLowerCase()))) return true;
      // "co-ordinated" → "coordinated"
      if (this.spell.correct(parts.join(''))) return true;
      return false;
    }
    if (word.includes("'") || word.includes('\u2019')) {
      const idx = Math.max(word.lastIndexOf("'"), word.lastIndexOf('\u2019'));
      if (idx > 0) {
        const head = word.slice(0, idx);
        const tail = word.slice(idx + 1).toLowerCase();
        if (head.length > 1 && this.spell.correct(head) && /^(s|ll|re|ve|d|t|m)$/.test(tail)) return true;
      }
    }
    return false;
  }

  suggest(word, limit = 5) {
    const key = `${word}\u0000${limit}`;
    const hit = this.suggestions.get(key);
    if (hit) return hit;

    const lower = word.toLowerCase();
    const out = [];
    const seen = new Set();
    const push = (text) => {
      const k = text.toLowerCase();
      if (k === lower || seen.has(k)) return false;
      seen.add(k);
      out.push(matchCase(word, text));
      return true;
    };

    // The Australian form of a known US spelling leads every suggestion list:
    // "maneuver" alone would otherwise suggest "makeover".
    const au = this.auForm(word);
    if (au) push(au);

    // A lowercase misspelling should not be answered with a capitalised
    // neighbour ("color" → "Colo") when better candidates exist.
    const wantsLower = /^\p{Ll}/u.test(word);
    const capitals = [];
    const add = (text) => {
      if (out.length >= limit) return;
      if (wantsLower && /^\p{Lu}/u.test(text)) { capitals.push(text); return; }
      push(text);
    };

    // Our own candidate generation: nspell's suggester misses adjacent
    // transpositions ("teh" → "the") and whole classes of two-edit typos.
    for (const entry of rank(word, neighbours(this.spell, word, { deep: true }))) {
      add(entry.text);
    }

    // nspell still contributes affix-derived forms our generator cannot reach
    // ("basic's"), and covers anything the edit sweep missed.
    if (out.length < limit) {
      for (const text of this.spell.suggest(word) ?? []) add(text);
    }

    // Hyphenated compounds: fix the bad part, keep the rest.
    if (out.length < limit && (word.includes('-') || word.includes('\u2011'))) {
      const parts = word.split(/[-\u2011]/);
      const fixed = parts.map((part) => {
        const low = part.toLowerCase();
        if (part.length === 1 || this.spell.correct(part) || COMPOUND_PARTS.has(low)) return part;
        const best = rank(part, neighbours(this.spell, part))[0];
        return best ? matchCase(part, best.text) : part;
      });
      const joined = fixed.join('-');
      if (joined !== word) add(joined);
    }

    if (out.length < 2) {
      for (const text of capitals) {
        if (out.length >= limit) break;
        push(text);
      }
    }

    if (this.suggestions.size > MAX_CACHE) this.suggestions.clear();
    const result = out.slice(0, limit);
    this.suggestions.set(key, result);
    return result;
  }

  /* ---------------------------------------------------------------- text */

  /**
   * @param {string} text
   * @param {{repeated?: boolean, previous?: {lastWord?: string, sentenceEnded?: boolean}}} [opts]
   *   `previous` carries the trailing state of the block before this one, so a
   *   sentence (or a repeated word) that crosses a <br> or a <div> is seen.
   * @returns {Array<{start:number,end:number,word:string,kind:string,suggestions:string[]}>}
   */
  checkText(text, { repeated = true, previous = null } = {}) {
    if (!text) return [];
    const masked = maskRanges(text);
    const issues = [];

    // Tokenise once: the context rules need each word's neighbours, and the
    // spelling pass needs the same tokens. Masked spans and digit runs are not
    // words and break the neighbour chain.
    const tokens = [];
    for (const m of text.matchAll(WORD_RE)) {
      const word = m[0];
      const start = m.index;
      const end = start + word.length;
      if (inRanges(start, end, masked) || continuesRun(text, start)) {
        tokens.push(null);
        continue;
      }
      tokens.push({ word, start, end, lower: word.toLowerCase(), verdict: this.verdict(word) });
    }

    const accepts = (word) => this.verdict(word) === 'good';
    // Capitalisation is decided inside the block, after sentence punctuation.
    // A block's first word is not assumed to start a sentence: email lines and
    // list items routinely continue one ("had had enough" on its own line), and
    // flagging those would be noise. The pronoun "i" is always capitalised.
    let sentenceStart = false;
    let prev = previous && previous.lastWord
      ? { word: previous.lastWord, lower: previous.lastWord.toLowerCase(), start: -1, end: -1 }
      : null;
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (!token) { prev = null; sentenceStart = false; continue; }
      const { word, start, end, verdict } = token;
      const next = tokens[i + 1];

      if (verdict === 'bad') {
        const issue = { start, end, word, kind: 'spelling', auForm: this.auForm(word) };
        // Suggestion search is the expensive part of checking and only the
        // card needs it. Compute it when something reads it, not on every
        // keystroke-driven re-check of the whole editor.
        Object.defineProperty(issue, 'suggestions', {
          enumerable: true,
          get: () => this.suggest(word),
        });
        issues.push(issue);
      } else if (verdict === 'unknown') {
        // Not in the dictionary and not something we can suggest for. It still
        // gets a squiggle: an unmatched word is never silently accepted.
        issues.push({ start, end, word, kind: 'unknown', suggestions: [] });
      } else if (verdict === 'good' || verdict === 'skip') {
        // Single-letter words ("a", "an", "I", "i") are skipped by the spelling
        // pass but still take part in article agreement and capitalisation.
        if (repeated && prev && verdict === 'good') {
          // A cross-block previous word has no offsets in this block; the
          // boundary itself is the whitespace, so the repeat still counts.
          const gap = prev.end >= 0 ? text.slice(prev.end, start) : ' ';
          if (/^\s+$/.test(gap) && prev.lower === token.lower
              && !ALLOWED_REPEATS.has(token.lower)) {
            issues.push({
              start, end, word, kind: 'repeated', suggestions: [],
              previous: prev.end >= 0 ? { start: prev.start, end: prev.end } : null,
            });
          }
        }
        // Word choice: only for words the dictionary accepts, so a flag is
        // about which word was meant, not how it was spelled.
        if (verdict === 'good') {
          const context = contextIssue(token, prev ? prev.lower : null, next ? next.lower : null, accepts);
          if (context) issues.push(context);
        }
        // Sentence capitalisation and the pronoun "i".
        const caps = capitalisationIssue(token, sentenceStart);
        if (caps) issues.push(caps);
        // Article agreement: only judge a following word the dictionary knows,
        // so a name or an unknown token never triggers a false "an".
        if (next && next.verdict === 'good') {
          const article = articleIssue(token, next.word);
          if (article) issues.push(article);
        }
      }
      // The neighbour chain tracks every real word, including single letters
      // ("A lose cable") and unknown names: a context rule needs to see the
      // determiner even though "A" is too short to spell-check. Only a masked
      // span or a digit run breaks the chain.
      prev = token;
      // A sentence ends at the next word's start: the text before it carries
      // the boundary punctuation and any abbreviation ("e.g.", "etc."), while
      // the next word's own letters are never included.
      sentenceStart = next ? endsSentence(text, next.start) : false;
    }
    return issues;
  }

  /**
   * Trailing state of a block, to hand to the next block's checkText so a
   * sentence or a repeated word crossing the boundary is not lost.
   * @param {string} text
   * @returns {{lastWord: string|null, sentenceEnded: boolean}}
   */
  trailingContext(text) {
    if (!text) return { lastWord: null, sentenceEnded: false };
    const masked = maskRanges(text);
    let lastWord = null;
    for (const m of text.matchAll(WORD_RE)) {
      const start = m.index;
      const end = start + m[0].length;
      if (inRanges(start, end, masked) || continuesRun(text, start)) continue;
      lastWord = m[0];
    }
    return { lastWord, sentenceEnded: endsSentence(text, text.length) };
  }

  /** Words in `text` plus how many were tested — used for the popup counters. */
  countWords(text) {
    let n = 0;
    for (const m of text.matchAll(WORD_RE)) {
      if (continuesRun(text, m.index)) continue;
      if (this.verdict(m[0]) !== 'skip') n += 1;
    }
    return n;
  }
}

export default SpellSquid;