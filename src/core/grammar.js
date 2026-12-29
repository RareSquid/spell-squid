/* --------------------------------------------------------------------------
 * Sentence capitalisation and article agreement.
 *
 * Two things a dictionary-only checker cannot see: a sentence that starts
 * lowercase, and "a apple" / "an dog". Both are decided from the surrounding
 * text, not the word alone, and both keep the case the user typed.
 *
 * Precision rules: capitalisation only fires on a word the dictionary accepts
 * (a misspelling is already flagged, and double-marking it is noise), and an
 * abbreviation dot ("etc.", "e.g.", "Mr.") or an ellipsis does not start a
 * sentence. The article rule judges the *sound* of the next word.
 *
 * DOM-free and data-driven, like the rest of core/.
 * ------------------------------------------------------------------------ */

/* Dots that end an abbreviation or initials ("the U.S. office"), not a sentence. The final dot is optional: it
 * covers both "etc." (dot present) and "e.g" (dot is the boundary itself). */
const ABBREV_DOT = /(?:\b(?:(?:[a-z]\.)+[a-z]|e\.g|i\.e|etc|vs|viz|cf|al|Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|No|Fig|approx|dept|est|Inc|Ltd|Co|Corp|a\.m|p\.m))\.?$/i;

/* Sentence-ending punctuation, optionally followed by a closing quote/bracket.
 * "Well... maybe" trails off; it does not end. */
const SENTENCE_END = /(?:[!?]|(?<!\.)\.)["'”’)\]]*$/;

/* Longer than any abbreviation plus its closers. Looking only this far back
 * keeps a whole-document check linear in its length. */
const LOOKBACK = 24;

/**
 * Does the text before `offset` end a sentence?
 * @param {string} text
 * @param {number} offset start of the word being considered
 */
export function endsSentence(text, offset) {
  let end = offset;
  while (end > 0 && /\s/.test(text[end - 1])) end -= 1;
  const before = text.slice(Math.max(0, end - LOOKBACK), end);
  return SENTENCE_END.test(before) && !ABBREV_DOT.test(before);
}

/* /juː/ openings: a vowel letter that is really a consonant sound, so "a
 * university", "a user", "a European" — but "an uninteresting", "an usher". */
const JU_SOUND = /^(?:uni(?!n|m|denti)|unanim|unesco|us[aeu]|ut[eio]|ubiq|ur[aeio]|uk|eu|ewe)/;

/* /wʌ/ openings: "a one-time offer", "a once-in-a-lifetime chance". */
const ONE_SOUND = /^(?:one|once)(?!\p{L})|^one(?:self|time)$/u;

/* Silent h: a consonant letter that is really a vowel sound, so "an hour".
 * "Herb" is not here: Australian English pronounces its h. */
const SILENT_H = /^(?:hour|honou?r|honest|heir)/;

/* Acronyms pronounced as words, not letter by letter. */
const WORD_ACRONYMS = new Set(('NASA NATO UNESCO UNICEF ASAP PIN RAM ROM GIF JPEG SCSI SIM VAT AIDS SARS LIDAR SONAR '
  + 'RADAR').split(' '));

/* All-caps words longer than this are shouting, not initials. */
const MAX_INITIALS = 5;

/* Letters whose name begins with a vowel sound: A E F H I L M N O R S X. */
const VOWEL_SOUND_LETTERS = new Set('aefhilmnorsx');

/* No article is ever followed by one of these, so an "a" before them is a
 * letter or a label ("A is for apple", "a and b"). */
const NEVER_AFTER_ARTICLE = new Set('a am an and are as at by do i if in is it of on or to was were'.split(' '));

/**
 * Does `word` begin with a vowel sound? Used to choose between "a" and "an".
 * @param {string} word the following word, as typed
 * @returns {boolean|null} null when the word is not judgeable
 */
export function startsWithVowelSound(word) {
  const lower = word.toLowerCase();
  const first = lower[0];
  if (!first || !/\p{L}/u.test(first)) return null;

  const initials = word.length > 1 && word.length <= MAX_INITIALS
    && /^\p{Lu}+$/u.test(word) && !WORD_ACRONYMS.has(word);
  if (initials) return VOWEL_SOUND_LETTERS.has(first);

  if (SILENT_H.test(lower)) return true;
  if (ONE_SOUND.test(lower) || JU_SOUND.test(lower)) return false;
  return 'aeiou'.includes(first);
}

/**
 * Capitalisation issue for the first word of a sentence, or the pronoun "i".
 * @param {{word:string,start:number,end:number}} token
 * @param {boolean} sentenceStart
 * @returns {{start:number,end:number,word:string,kind:'capitalisation',suggestions:string[]}|null}
 */
export function capitalisationIssue({ word, start, end }, sentenceStart) {
  const issue = (fixed) => ({ start, end, word, kind: 'capitalisation', suggestions: [fixed] });
  if (word === 'i') return issue('I');
  // Other single letters are an article or part of an abbreviation ("e.g.").
  if (!sentenceStart || word.length < 2 || !/^\p{Ll}/u.test(word)) return null;
  return issue(word[0].toUpperCase() + word.slice(1));
}

/**
 * Article agreement issue for "a"/"an" before `nextWord`.
 * @param {{word:string,start:number,end:number}} token the article
 * @param {string|null} nextWord the following word, as typed
 * @returns {{start:number,end:number,word:string,kind:'article',suggestions:string[]}|null}
 */
export function articleIssue({ word, start, end }, nextWord) {
  const article = word.toLowerCase();
  if (article !== 'a' && article !== 'an') return null;
  if (!nextWord || NEVER_AFTER_ARTICLE.has(nextWord.toLowerCase())) return null;
  const vowel = startsWithVowelSound(nextWord);
  if (vowel === null) return null;
  const want = vowel ? 'an' : 'a';
  if (article === want) return null;
  const fixed = /^\p{Lu}/u.test(word) ? want[0].toUpperCase() + want.slice(1) : want;
  return { start, end, word, kind: 'article', suggestions: [fixed] };
}
