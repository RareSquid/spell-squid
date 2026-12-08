import nspell from 'nspell';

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
    return /^\p{Lu}/u.test(word) ? au[0].toUpperCase() + au.slice(1) : au;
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
    if (CAPS.test(word) || UPPER_AFTER_FIRST.test(word) || /^\p{Lu}/u.test(word)) return 'unknown';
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
    let list = this.spell.suggest(word) ?? [];
    if (!list.length && word.includes('-')) {
      // "pre-aproved" → suggest the bad part alone, keep the rest.
      const parts = word.split('-');
      const fixed = parts.map((p) => {
        if (p.length === 1 || this.spell.correct(p) || COMPOUND_PARTS.has(p.toLowerCase())) return p;
        return this.spell.suggest(p)[0] ?? p;
      });
      const joined = fixed.join('-');
      if (joined !== word) list = [joined];
    }
    const lower = word.toLowerCase();
    const out = [];
    const seen = new Set();
    // The Australian form of a known US spelling leads every suggestion list:
    // "maneuver" alone would otherwise suggest "makeover".
    const au = this.auForm(word);
    if (au && au.toLowerCase() !== lower) {
      out.push(au);
      seen.add(au.toLowerCase());
    }
    // A lowercase misspelling should not be answered with a capitalised
    // neighbour ("color" → "Colo") when better candidates exist.
    const wantsLower = /^\p{Ll}/u.test(word);
    const capitals = [];
    for (const s of list) {
      const k = s.toLowerCase();
      if (k === lower || seen.has(k)) continue;
      seen.add(k);
      if (wantsLower && /^\p{Lu}/u.test(s)) {
        capitals.push(s);
        continue;
      }
      out.push(s);
      if (out.length >= limit) break;
    }
    if (out.length < 2) {
      for (const s of capitals) {
        out.push(s);
        if (out.length >= limit) break;
      }
    }
    if (this.suggestions.size > MAX_CACHE) this.suggestions.clear();
    this.suggestions.set(key, out);
    return out;
  }

  /* ---------------------------------------------------------------- text */

  /**
   * @param {string} text
   * @param {{repeated?: boolean}} [opts]
   * @returns {Array<{start:number,end:number,word:string,kind:'spelling'|'repeated',suggestions:string[]}>}
   */
  checkText(text, { repeated = true } = {}) {
    if (!text) return [];
    const masked = maskRanges(text);
    const issues = [];
    let prev = null;

    for (const m of text.matchAll(WORD_RE)) {
      const word = m[0];
      const start = m.index;
      const end = start + word.length;
      if (inRanges(start, end, masked) || continuesRun(text, start)) {
        prev = null;
        continue;
      }
      const verdict = this.verdict(word);
      if (verdict === 'bad') {
        const auForm = this.auForm(word);
        issues.push({
          start,
          end,
          word,
          kind: 'spelling',
          auForm,
          suggestions: this.suggest(word),
        });
      } else if (verdict === 'unknown') {
        // Not in the dictionary and not something we can suggest for. It still
        // gets a squiggle: an unmatched word is never silently accepted.
        issues.push({ start, end, word, kind: 'unknown', suggestions: [] });
      } else if (verdict === 'good' && repeated && prev) {
        const gap = text.slice(prev.end, start);
        if (/^\s+$/.test(gap) && prev.word.toLowerCase() === word.toLowerCase()
            && !ALLOWED_REPEATS.has(word.toLowerCase())) {
          issues.push({
            start,
            end,
            word,
            kind: 'repeated',
            suggestions: [],
            previous: { start: prev.start, end: prev.end },
          });
        }
      }
      prev = verdict === 'skip' ? null : { word, start, end };
    }
    return issues;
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