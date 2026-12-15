/* --------------------------------------------------------------------------
 * Candidate generation and ranking for spelling suggestions.
 *
 * nspell's own suggester is a Hunspell port: it misses adjacent transpositions
 * outright ("teh" never offers "the", "peice" never offers "piece") and returns
 * nothing at all for several common two-edit typos ("maintainance",
 * "particurly"). So we generate candidates ourselves and use nspell only to
 * validate them against the dictionary and its affix rules.
 *
 * Everything here is DOM-free and synchronous. The expensive distance-2 sweep
 * is opt-in: the checker runs it when a word asks for suggestions (a card was
 * opened), never on the keystroke path.
 * ------------------------------------------------------------------------ */

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz';

/* QWERTY adjacency by physical key position. Rows are staggered, so a key's
 * neighbours are the keys half a step either side on the row above and below —
 * not the same column index. (Index alignment would call b and m neighbours,
 * which turns "Uber" → "Umber" into a confident typo and flags a name.) */
const ROWS = [
  { keys: 'qwertyuiop', offset: 0 },
  { keys: 'asdfghjkl', offset: 0.25 },
  { keys: 'zxcvbnm', offset: 0.75 },
];
const NEIGHBOURS = (() => {
  const pos = new Map();
  for (const row of ROWS) {
    for (let i = 0; i < row.keys.length; i += 1) pos.set(row.keys[i], { x: i + row.offset, y: ROWS.indexOf(row) });
  }
  const map = new Map();
  for (const [key, a] of pos) {
    const near = new Set();
    for (const [other, b] of pos) {
      if (other === key) continue;
      if (Math.abs(a.y - b.y) <= 1 && Math.abs(a.x - b.x) <= 0.75) near.add(other);
    }
    map.set(key, near);
  }
  return map;
})();

const VOWELS = new Set(['a', 'e', 'i', 'o', 'u']);

/* Edit costs, tuned so the intended word wins over an unrelated neighbour at
 * the same edit count: a transposition is the cheapest edit there is, and a
 * keyboard-adjacent or vowel-for-vowel substitution beats a distant one. */
const COST_TRANSPOSE = 0.45;
const COST_INDEL = 0.9;
const COST_ADJACENT = 0.55;
const COST_VOWEL = 0.7;
const COST_FAR = 1.0;

function substitutionCost(a, b) {
  if (a === b) return 0;
  const la = a.toLowerCase();
  const lb = b.toLowerCase();
  if (la === lb) return 0.1; // case only
  if (VOWELS.has(la) && VOWELS.has(lb)) return COST_VOWEL;
  if (NEIGHBOURS.get(la)?.has(lb)) return COST_ADJACENT;
  return COST_FAR;
}

/** Weighted Damerau-Levenshtein distance (adjacent transpositions included). */
export function editDistance(a, b) {
  const m = a.length;
  const n = b.length;
  if (!m) return n * COST_INDEL;
  if (!n) return m * COST_INDEL;
  let prev2 = null;
  let prev = new Float64Array(n + 1);
  let cur = new Float64Array(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j * COST_INDEL;
  for (let i = 1; i <= m; i += 1) {
    cur[0] = i * COST_INDEL;
    for (let j = 1; j <= n; j += 1) {
      const cost = substitutionCost(a[i - 1], b[j - 1]);
      let best = Math.min(prev[j] + COST_INDEL, cur[j - 1] + COST_INDEL, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, prev2[j - 2] + COST_TRANSPOSE);
      }
      cur[j] = best;
    }
    prev2 = prev;
    prev = cur;
    cur = new Float64Array(n + 1);
  }
  return prev[n];
}

/** Every one-edit variant of `word`, tagged with the edit that produced it. */
function edits1(word) {
  const out = [];
  const lower = word.toLowerCase();
  const n = lower.length;
  for (let i = 0; i < n; i += 1) {
    out.push({ text: lower.slice(0, i) + lower.slice(i + 1), kind: 'delete', at: i, char: lower[i] });
  }
  for (let i = 0; i < n - 1; i += 1) {
    if (lower[i] === lower[i + 1]) continue;
    out.push({
      text: lower.slice(0, i) + lower[i + 1] + lower[i] + lower.slice(i + 2),
      kind: 'transpose',
    });
  }
  for (let i = 0; i < n; i += 1) {
    for (const c of ALPHABET) {
      if (c === lower[i]) continue;
      out.push({ text: lower.slice(0, i) + c + lower.slice(i + 1), kind: 'replace', from: lower[i], to: c });
    }
  }
  for (let i = 0; i <= n; i += 1) {
    for (const c of ALPHABET) {
      out.push({ text: lower.slice(0, i) + c + lower.slice(i), kind: 'insert', at: i, char: c });
    }
  }
  return out;
}

/* Is this single edit the shape of a real typo rather than a different word?
 * A transposition is the strongest signal. A substitution counts when the keys
 * are near each other or it swaps one vowel for another ("seperate" →
 * "separate"). Insertions and deletions only count when they repair a doubled
 * or missing letter next to an identical one ("commitee" → "committee",
 * "goverment" → "government") — otherwise "Uber" → "Cuber" would read as a typo
 * and a name would get suggestions. */
function isConfidentEdit(edit, word) {
  if (edit.kind === 'transpose') return true;
  if (edit.kind === 'replace') return substitutionCost(edit.from, edit.to) < COST_FAR;
  if (edit.kind === 'insert') {
    const i = edit.at;
    return (i > 0 && word[i - 1] === edit.char) || (i < word.length && word[i] === edit.char);
  }
  if (edit.kind === 'delete') {
    const i = edit.at;
    return (i > 0 && word[i - 1] === edit.char) || (i < word.length && word[i] === edit.char);
  }
  return false;
}

/**
 * Dictionary-valid neighbours of `word`.
 *
 * Distance 1 is exhaustive. Distance 2 expands only the intermediates a real
 * typo produces — a deleted, transposed or inserted letter — and not the 26-way
 * substitution fan-out, which is where a naive sweep spends all its time. A
 * length lower bound skips the edit-distance DP for candidates that cannot
 * compete, so the expensive part runs on a handful of words, not thousands.
 *
 * @param {object} spell nspell instance
 * @param {string} word
 * @param {{deep?: boolean}} [opts] deep runs the two-edit sweep
 * @returns {Array<{text: string, distance: number, confident: boolean}>}
 */
export function neighbours(spell, word, { deep = false } = {}) {
  const lower = word.toLowerCase();
  const found = new Map();
  let best = Infinity;
  const consider = (text, confident) => {
    if (text === lower || text.length < 2) return;
    const known = found.get(text);
    if (known) {
      if (confident) known.confident = true;
      return;
    }
    // Each edit changes length by at most one, so this is a true lower bound.
    const floor = Math.abs(text.length - lower.length) * COST_INDEL;
    if (floor > best + 0.6) return;
    if (!spell.correct(text)) return;
    const distance = editDistance(lower, text);
    found.set(text, { text, distance, confident, letters: [...text].sort().join('') });
    if (distance < best) best = distance;
  };

  const first = edits1(lower);
  for (const edit of first) consider(edit.text, isConfidentEdit(edit, lower));

  // A transposition is the strongest typo signal there is; when distance 1
  // already found one, the answer is in hand. Otherwise the intended word may
  // still be two edits away ("yatch" → "hatch" is a near-key hit, but the word
  // being aimed at is "yacht"), so keep looking.
  const transposed = [...found.values()].some((entry) => entry.confident && entry.distance <= COST_TRANSPOSE + 1e-9);
  if (!deep || transposed) return [...found.values()];

  const second = new Set();
  for (const edit of first) {
    if (edit.kind === 'replace') continue;
    for (const e2 of edits1(edit.text)) {
      if (e2.kind === 'replace' && edit.kind === 'insert') continue;
      second.add(e2.text);
    }
  }
  for (const text of second) consider(text, false);
  return [...found.values()];
}

/** Does the dictionary hold a word one confident typo-edit away from `word`?
 * An all-caps token is an abbreviation until proven otherwise, so it needs the
 * strongest signal — a transposition or a doubled/missing letter — not a mere
 * near-key substitution ("NSW" → "NEW" must not turn an acronym into a typo). */
export function hasConfidentNeighbour(spell, word) {
  const lower = word.toLowerCase();
  const allCaps = /^\p{Lu}+$/u.test(word);
  for (const edit of edits1(lower)) {
    if (!isConfidentEdit(edit, lower)) continue;
    if (allCaps && edit.kind === 'replace') continue;
    if (edit.text !== lower && spell.correct(edit.text)) return true;
  }
  return false;
}

/* Case is part of the word the user typed: replacing "Recieve" with "receive"
 * mid-sentence is a second mistake. Mirror the source word's case shape. */
export function matchCase(source, target) {
  if (!target) return target;
  const letters = [...source].filter((c) => /\p{L}/u.test(c));
  if (!letters.length) return target;
  const upper = letters.filter((c) => /\p{Lu}/u.test(c)).length;
  if (upper === letters.length) return target.toUpperCase();
  if (upper === 0) return target.toLowerCase();
  if (upper === 1 && /\p{Lu}/u.test(source[0])) {
    return target[0].toUpperCase() + target.slice(1).toLowerCase();
  }
  return target;
}

/* A curated tier of everyday words. Edit distance alone cannot tell "weird"
 * from "wired" (both one transposition from "wierd") or "tongue" from "lounge"
 * (one substitution beats two edits), and a frequency corpus would drag an
 * LDC/CC-BY-SA licence into the bundle. This is a hand-picked list of function
 * words and high-frequency vocabulary — the words a typo is overwhelmingly
 * likely to be aiming at — used only to break near-ties, never to accept a
 * word the dictionary rejects. Data, not code: extend it in place. */
const COMMON_WORDS = new Set(('a about after again all also always am an and any are as at be because been before '
  + 'being but by can come could day did do does done down each even every few find first for from get give go good '
  + 'got great had has have he her here him his how i if in into is it its just know like little long look made make '
  + 'man many may me more most much must my new no not now of off on one only or other our out over own people said '
  + 'same say see she should so some still such take than that the their them then there these they thing think this '
  + 'those through time to too two up us use very want was way we well went were what when where which who will with '
  + 'would you your colour receive separate definite definitely accommodate weird which friend guard piece seize '
  + 'niece tongue yacht basically maintenance particularly incidentally address until rich write writing surprise '
  + 'calendar committee conscious environment government immediately independent knowledge necessary occasion '
  + 'possession privilege recommend referred relevant resistance successful tomorrow truly useful vacuum whether '
  + 'argument beginning business career category completely difference dilemma disappoint equipment exaggerate '
  + 'familiar finally forward guarantee genius grateful harass height humorous ignorance interrupt irrelevant '
  + 'length library licence management misspell occurrence opportunity parallel piece pleasant preferred prominent '
  + 'pronunciation questionnaire readable really receipt regardless remember repetitive rhythm secretary similar '
  + 'sincerely speech strategy supersede tattoo tendency threshold unfortunately unnecessary vengeance vicious '
  + 'warrant yacht receive relief relieve').split(/\s+/));

/** Rank weight for a candidate: smaller is better. */
function score(entry, letters) {
  let value = entry.distance;
  // A transposition or a moved letter keeps the same letters; a substitution
  // does not. "yatch" → "yacht" rearranges, "yatch" → "hatch" replaces, and the
  // rearrangement is what someone typing too fast actually did.
  if (entry.letters === letters) value -= 0.5;
  // Everyday vocabulary is what a typo is overwhelmingly aiming at. This only
  // breaks near-ties; it never accepts a word the dictionary rejected.
  if (COMMON_WORDS.has(entry.text)) value -= 0.6;
  return value;
}

/**
 * Rank candidates for `word`. Lower weighted distance wins; ties break toward
 * a shared prefix, then a shared suffix, then the shorter word, then
 * alphabetical order so the list is stable across runs.
 */
export function rank(word, candidates) {
  const lower = word.toLowerCase();
  const letters = [...lower].sort().join('');
  const prefix = (text) => {
    let i = 0;
    while (i < lower.length && i < text.length && lower[i] === text[i]) i += 1;
    return i;
  };
  const suffix = (text) => {
    let i = 0;
    while (i < lower.length && i < text.length && lower[lower.length - 1 - i] === text[text.length - 1 - i]) i += 1;
    return i;
  };
  return [...candidates].sort((a, b) => {
    const d = score(a, letters) - score(b, letters);
    if (Math.abs(d) > 1e-9) return d;
    const p = prefix(b.text) - prefix(a.text);
    if (p) return p;
    const s = suffix(b.text) - suffix(a.text);
    if (s) return s;
    const l = a.text.length - b.text.length;
    if (l) return l;
    return a.text < b.text ? -1 : a.text > b.text ? 1 : 0;
  });
}
