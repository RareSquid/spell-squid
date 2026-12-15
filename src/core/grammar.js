/* --------------------------------------------------------------------------
 * Sentence capitalisation and article agreement.
 *
 * Two more things a dictionary-only checker cannot see: a sentence that starts
 * lowercase, and "a apple" / "an dog". Both are decided from the surrounding
 * text, not the word alone, and both keep the case the user typed.
 *
 * Precision rules: capitalisation only fires on a word the dictionary accepts
 * (a misspelling is already flagged, and double-marking it is noise), and an
 * abbreviation dot ("etc.", "e.g.", "Mr.") does not start a sentence. The
 * article rule judges the *sound* of the next word, with curated exception
 * lists for silent h, the /juː/ and /wʌ/ openings, and acronyms.
 *
 * DOM-free and data-driven, like the rest of core/.
 * ------------------------------------------------------------------------ */

/* Dots that end an abbreviation, not a sentence. The text is trimmed of trailing
 * whitespace first, so the dot is the last character; the optional final dot
 * covers both "etc." (dot present) and "e.g" (dot is the boundary itself). */
const ABBREV_DOT = /(?:\b(?:e\.g|i\.e|etc|vs|viz|cf|al|Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|No|Fig|approx|dept|est|Inc|Ltd|Co|Corp|a\.m|p\.m))\.?$/i;

/* Sentence-ending punctuation, optionally followed by a closing quote/bracket. */
const SENTENCE_END = /[.!?]["'”’)\]]*$/;

/**
 * Does the text before `offset` end a sentence?
 * @param {string} text
 * @param {number} offset start of the word being considered
 */
export function endsSentence(text, offset) {
  const before = text.slice(0, offset).replace(/\s+$/, '');
  if (!SENTENCE_END.test(before)) return false;
  return !ABBREV_DOT.test(before);
}

/* /juː/ openings: a vowel letter that is really a consonant sound, so "a
 * university", "a user", "a European". */
const JU_SOUND = new Set(('ubiquitous ubiquity uke ukulele Ukraine Ukrainian unicorn unicycle unification uniform '
  + 'unify union unique unit unite unity universal universe university usage use used useful user usual usually '
  + 'usurp usurer usury utensil uterus utilitarian utility utilize utopia utopian urea urethane urinal urine '
  + 'urologist urology uranium eucalyptus eulogy euphemism euphoria eureka European euro ewe ewer').split(/\s+/));

/* /wʌ/ openings: "a one-time offer", "a once-in-a-lifetime chance". */
const ONE_SOUND = new Set(['one', 'once', 'one-time', 'onetime', 'oneself']);

/* Silent h: a consonant letter that is really a vowel sound, so "an hour". */
const SILENT_H = new Set(('hour hourly hours honest honesty honestly honor honorary honorarium honour honourable '
  + 'honourably heir heiress heirloom herb herbal herbalist').split(/\s+/));

/* Acronyms pronounced as words, not letter by letter. */
const WORD_ACRONYMS = new Set(('NASA NATO UNESCO UNICEF ASAP PIN RAM ROM GIF JPEG SCSI SIM VAT AIDS SARS radar laser '
  + 'scuba snafu fubar taser teflon velcro xerox spam email internet web wifi wimax bluetooth ethernet doppler sonar '
  + 'lidar sus suss').split(/\s+/));

/* Letters whose name begins with a vowel sound: A E F H I L M N O R S X. */
const VOWEL_SOUND_LETTERS = new Set(['a', 'e', 'f', 'h', 'i', 'l', 'm', 'n', 'o', 'r', 's', 'x']);

const VOWEL_LETTERS = new Set(['a', 'e', 'i', 'o', 'u']);

/**
 * Does `word` begin with a vowel sound? Used to choose between "a" and "an".
 * @param {string} word the following word, as typed
 * @returns {boolean|null} null when the word is not judgeable
 */
export function startsWithVowelSound(word) {
  const lower = word.toLowerCase();
  const first = lower[0];
  if (!first || !/\p{L}/u.test(first)) return null;

  // An all-caps token is an acronym: judge by how it is said.
  if (/^\p{Lu}+$/u.test(word) && word.length > 1) {
    if (WORD_ACRONYMS.has(word)) return VOWEL_LETTERS.has(first);
    return VOWEL_SOUND_LETTERS.has(first);
  }

  if (ONE_SOUND.has(lower)) return false; // "a one-time offer"
  if (SILENT_H.has(lower)) return true; // "an hour"
  if (JU_SOUND.has(lower)) return false; // "a university"

  if (VOWEL_LETTERS.has(first)) {
    if (/^eu/i.test(lower)) return false; // "a European", "a eulogy"
    return true;
  }
  return false;
}

/**
 * Capitalisation issue for the first word of a sentence, or the pronoun "i".
 * @param {{word:string,start:number,end:number}} token
 * @param {boolean} sentenceStart
 * @returns {{start:number,end:number,word:string,kind:'capitalisation',suggestions:string[]}|null}
 */
export function capitalisationIssue(token, sentenceStart) {
  const { word, start, end } = token;
  // The pronoun "i" is always "I", wherever it stands.
  if (word === 'i') {
    return { start, end, word, kind: 'capitalisation', suggestions: ['I'] };
  }
  if (!sentenceStart) return null;
  // Single letters are not sentence-start words: they are the pronoun "i"
  // (handled above), an article, or part of an abbreviation ("e.g.", "i.e.").
  if (word.length < 2) return null;
  if (!/^\p{Ll}/u.test(word)) return null; // already capitalised (or not a letter)
  const fixed = word[0].toUpperCase() + word.slice(1);
  return { start, end, word, kind: 'capitalisation', suggestions: [fixed] };
}

/**
 * Article agreement issue for "a"/"an" before `nextWord`.
 * @param {{word:string,start:number,end:number}} token the article
 * @param {string|null} nextWord the following word, as typed
 * @returns {{start:number,end:number,word:string,kind:'article',suggestions:string[]}|null}
 */
export function articleIssue(token, nextWord) {
  const article = token.word.toLowerCase();
  if (article !== 'a' && article !== 'an') return null;
  if (!nextWord) return null;
  const vowel = startsWithVowelSound(nextWord);
  if (vowel === null) return null;
  const want = vowel ? 'an' : 'a';
  if (article === want) return null;
  const fixed = /^\p{Lu}/u.test(token.word) ? want[0].toUpperCase() + want.slice(1) : want;
  return { start: token.start, end: token.end, word: token.word, kind: 'article', suggestions: [fixed] };
}
