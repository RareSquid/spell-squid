/* --------------------------------------------------------------------------
 * Sound-alike lookup, for words spelled the way they are heard.
 *
 * "fone" and "enuff" are too far from "phone" and "enough" for an edit-distance
 * sweep, but they sound the same. Each word is reduced to a consonant skeleton;
 * words that share one are candidates, and the ranker decides between them.
 *
 * The index covers the whole dictionary, so it is built the first time a card
 * asks for suggestions and never on the typing path.
 * ------------------------------------------------------------------------ */

/** Ordered rewrites: earlier rules must see the letters later ones consume. */
const REWRITES = [
  [/^(?:kn|gn|pn)/, 'n'],
  [/^wr/, 'r'],
  [/^ps/, 's'],
  [/^x/, 's'],
  [/(?:ou|au)gh$/, 'of'], // enough, cough, laugh; see also SILENT_GH
  [/gh(?=t)/g, ''],
  [/gh/g, 'g'],
  [/ph/g, 'f'],
  [/(?:tion|sion|cian|tian)/g, 'xn'],
  [/(?:tch|ch)/g, 'c'],
  [/(?:sh|sch)/g, 'x'],
  [/th/g, '0'],
  [/dg(?=[eiy])/g, 'j'],
  [/ck/g, 'k'],
  [/c(?=[eiy])/g, 's'],
  [/c(?!$)(?=[^eiyh])/g, 'k'],
  [/qu?/g, 'k'],
  [/x(?=[aeiou]|$)/g, 'ks'],
  [/z/g, 's'],
];

/* "though", "through" and "high" end in a silent gh; "tough" does not. */
const SILENT_GH = /gh$/;

/** @returns {string} the word's consonant skeleton, with a leading-vowel marker */
export function phoneticKey(word) {
  let key = word.toLowerCase().replace(/[^\p{L}]/gu, '');
  for (const [pattern, sound] of REWRITES) key = key.replace(pattern, sound);
  const lead = /^[aeiou]/.test(key) ? 'a' : '';
  return lead + key.replace(/[aeiouyhw]/g, '').replace(/(.)\1+/g, '$1');
}

export class PhoneticIndex {
  /** @param {Iterable<string>} words */
  constructor(words) {
    /** key → space-separated words: far lighter than 100k small arrays. */
    this.byKey = new Map();
    for (const word of words) {
      if (word.length < 3 || !/^[a-z]+$/.test(word)) continue;
      this.#add(phoneticKey(word), word);
      if (SILENT_GH.test(word)) this.#add(phoneticKey(word.slice(0, -2)), word);
    }
  }

  #add(key, word) {
    if (key.length < 2) return;
    const known = this.byKey.get(key);
    this.byKey.set(key, known ? `${known} ${word}` : word);
  }

  /** @returns {string[]} dictionary words that sound like `word` */
  lookup(word) {
    return this.byKey.get(phoneticKey(word))?.split(' ') ?? [];
  }
}
