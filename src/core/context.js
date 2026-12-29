/* --------------------------------------------------------------------------
 * Context-aware word choice.
 *
 * A spellchecker that only asks "is this token in the dictionary" is blind to
 * the mistakes that matter most in real writing: every word in "its a lovely
 * day" is spelled correctly. These rules look at a word's neighbours and flag
 * the handful of confusions where the surrounding text makes the intended word
 * unambiguous.
 *
 * Precision is the whole game: a wrong correction is worse than a missed one,
 * because the user trusts the squiggle. Before adding a word to a set, try to
 * write a correct sentence it would flag ("the factors that affect me"); if you
 * can, leave it out. test/unit/precision.test.mjs collects those sentences.
 *
 * DOM-free and data-driven, like the rest of core/. Add a rule by adding data.
 * ------------------------------------------------------------------------ */

const words = (...lists) => new Set(lists.join(' ').split(/\s+/));

const NEGATIVE_MODALS = "won't can't cannot couldn't wouldn't shouldn't mustn't mightn't needn't don't didn't doesn't";
const MODALS = `will would shall can could may might must should ought gonna ${NEGATIVE_MODALS}`;
const DETERMINERS = 'a an the this these those my your his her our their its it them us you any all';

/* "its" before one of these can only be "it is" / "it has". Words that also
 * open a noun phrase ("its many users", "its most popular") are left out. */
const ITS_CONTRACTION_AFTER = words('a an the not been being going got gotten just probably definitely actually '
  + 'certainly surely maybe perhaps always never also about around yet again tomorrow tonight here there '
  + 'each either neither any some what who how why when where which that this these those '
  + 'my your his her our their');

/* Degree adverbs are ambiguous on their own: "its very good." is a contraction,
 * "its very good service" a possessive. They need the phrase to close. */
const DEGREE_ADVERBS = words('very really quite pretty fairly extremely incredibly absolutely completely totally so too');
const VERY_NOUNS = words('nature core existence essence heart soul purpose name presence foundation foundations being '
  + 'survival limits');

/* "their" before one of these is "there is/are/was…". Words that are also nouns
 * or adjectives ("their need", "their used car", "their will") are left out. */
const THERE_VERBS = words("is are was were has have had could should may does did would shall ought isn't aren't wasn't "
  + "weren't hasn't haven't");

/* Comparatives and the fixed phrases that take "than", never "then". */
const COMPARATIVES = words('better worse more less fewer greater smaller bigger larger higher lower '
  + 'older younger newer faster slower easier harder sooner longer shorter stronger weaker cheaper dearer '
  + 'richer poorer happier sadder busier freer safer cleaner brighter darker heavier lighter thicker thinner '
  + 'wider narrower deeper shallower nearer farther further rather other');

/* Determiners and adjectives that make "affect" the noun "effect". "this" and
 * "that" are out: "how does this affect me", "factors that affect it". */
const EFFECT_BEFORE = words('a an the no some positive negative side profound significant direct indirect adverse '
  + 'lasting immediate potential desired unintended cumulative net real visible noticeable measurable substantial '
  + 'considerable minimal little great huge major minor serious damaging harmful beneficial good bad ill knock-on '
  + 'ripple flow-on downstream upstream added marginal negligible dramatic marked striking obvious apparent '
  + 'expected unexpected surprising remarkable special particular strong weak powerful mild severe temporary '
  + 'permanent long-term short-term');

/* Determiners and copulas after which "lose" is the adjective "loose". */
const LOOSE_BEFORE = words('a an the is are was were be been being am seem seems seemed look looks looked feel feels felt '
  + 'become becomes became came comes very');

/* "and practice piano" joins two verb phrases; "theory and practice of law"
 * joins two nouns. The conjunction and "to" therefore need an object after. */
const PRACTISE_BEFORE = words(MODALS, "let's please just also always never often sometimes usually rarely wanna hafta gotta");
const PRACTISE_JOINERS = words('and or but then to');
const NOT_AN_OBJECT = words('of in for that is are was were at on by with and or to from as which who has have had '
  + 'before after should can will may must manager managers management nurse nurses guide guides guideline guidelines '
  + 'note notes question questions test tests exam exams session sessions room rooms');

/* Determiners and possessives after which "practise" is the noun "practice". */
const PRACTICE_BEFORE = words('a an the this any some every my your his her its our their best good bad common standard '
  + 'normal usual regular daily weekly monthly annual established accepted current existing prevailing local '
  + 'international national global industry business professional medical legal clinical nursing teaching '
  + 'engineering accounting auditing management leadership governance');

/* Determiners and attributive nouns that make "license" the noun "licence". */
const LICENCE_BEFORE = words('a an the this any no some each every my your his her its our their driver drivers '
  + "driver's driving software business liquor marriage fishing gun pilot medical export import end-user site "
  + 'commons public private personal commercial provisional full current valid expired suspended revoked renewed new '
  + 'old fake genuine official temporary permanent annual planning professional open-source');

/* Nouns before "advise" that make it "advice". "her" and "any" are out: "let
 * her advise you". */
const ADVICE_BEFORE = words('some my your his their our the good bad free legal medical financial professional expert sound');

const COPULAS = words("is are was were am be been isn't aren't wasn't weren't i'm he's she's it's you're we're they're not");

/* Words that show a phrase has ended, so what came before it was complete. */
const CLOSERS = words('but because to when if that so since although though');

/* "tire" is a noun after these. "this", "that", "her", "old" and "back" are out:
 * "this tires me", "let her tire herself out", "the old tire easily", "my back tires". */
const TYRE_BEFORE_LIST = 'a the my your our their its flat spare new front rear car truck bike bicycle tractor '
  + 'trailer winter snow burst punctured';
const TYRE_BEFORE = words(TYRE_BEFORE_LIST);

const CHEQUE_OWNERS = words('a the my your his her our their this that');

/* "a two-story house" has storeys; "a two-story arc" does not. */
const STOREY_COUNTS = 'single one two three four five six seven eight nine ten double triple multi'.split(' ');
const BUILDINGS = words('house houses home homes building buildings block apartment apartments townhouse townhouses '
  + 'office offices extension carpark hotel warehouse dwelling');

/**
 * @typedef {object} Rule
 * @property {string} word the trigger, lowercase with a straight apostrophe
 * @property {string} replacement
 * @property {Set<string>} [before] words that may precede the trigger
 * @property {Set<string>} [notBefore] words that must not precede it
 * @property {Set<string>} [after] words that may follow it
 * @property {Set<string>} [notAfter] words that must not follow it
 * @property {Set<string>} [then] words that may come two after it
 * @property {Set<string>} [notThen] words that must not come two after it
 * @property {boolean} [followed] a word must follow directly
 * @property {boolean} [closes] the phrase must end after the next word
 *   (`after` set) — see phraseCloses
 * @property {boolean} [notConditional] skip inside an "if … then" sentence
 * @property {Set<string>} [behind] words that may come two before it
 * @property {boolean} [first] nothing may precede it in the phrase
 * @property {boolean} [last] nothing may follow it in the phrase
 * @property {boolean} [nextLast] nothing may follow the next word
 */

/** @type {Rule[]} */
const RULES = [
  // its / it's
  { word: 'its', replacement: "it's", after: ITS_CONTRACTION_AFTER },
  { word: 'its', replacement: "it's", after: DEGREE_ADVERBS, notThen: VERY_NOUNS, closes: true },
  { word: "it's", replacement: 'its', after: words('own') },
  // your / you're
  { word: 'your', replacement: "you're", after: words('a an the not gonna') },
  { word: 'your', replacement: "you're", after: words('welcome'), closes: true },
  { word: "you're", replacement: 'your', after: words('own') },
  // whose / who's
  { word: 'whose', replacement: "who's", after: words('a the not been gonna') },
  { word: "who's", replacement: 'whose', after: words('own') },
  // their / there / they're
  { word: 'their', replacement: 'there', after: THERE_VERBS },
  { word: 'there', replacement: 'their', after: words('own') },
  { word: "they're", replacement: 'their', after: words('own') },
  // than / then
  { word: 'then', replacement: 'than', before: COMPARATIVES, notConditional: true },
  // could of → could have
  {
    word: 'of',
    replacement: 'have',
    before: words("could would should must might couldn't wouldn't shouldn't"),
    notAfter: words('course necessity'),
  },
  // affect / effect (noun only)
  { word: 'affect', replacement: 'effect', before: EFFECT_BEFORE },
  // lose / loose
  { word: 'loose', replacement: 'lose', before: words(MODALS) },
  { word: 'lose', replacement: 'loose', before: LOOSE_BEFORE },
  // Australian practise (verb) / practice (noun)
  { word: 'practice', replacement: 'practise', before: PRACTISE_BEFORE },
  { word: 'practice', replacement: 'practise', before: PRACTISE_JOINERS, followed: true, notAfter: NOT_AN_OBJECT },
  { word: 'practise', replacement: 'practice', before: PRACTICE_BEFORE },
  // Australian licence (noun) / license (verb)
  { word: 'license', replacement: 'licence', before: LICENCE_BEFORE },
  { word: 'licence', replacement: 'license', before: words(MODALS) },
  { word: 'licence', replacement: 'license', before: words('to'), after: words(DETERMINERS) },
  // advice (noun) / advise (verb)
  { word: 'advise', replacement: 'advice', before: ADVICE_BEFORE },
  { word: 'advice', replacement: 'advise', before: words('will would should must can could please') },
  // missing endings and apostrophes the dictionary cannot see
  { word: 'suppose', replacement: 'supposed', before: COPULAS, after: words('to') },
  { word: 'breath', replacement: 'breathe', before: words("can can't cannot could couldn't") },
  { word: 'wont', replacement: "won't", notBefore: words('his her my your their our its as was is are were'), notAfter: words('to') },
  { word: 'cant', replacement: "can't", notBefore: words('the a of and religious') },
  { word: 'weather', replacement: 'whether', after: words('or'), then: words('not') },
  { word: 'payed', replacement: 'paid', notAfter: words('out') },
  { word: 'loosing', replacement: 'losing', before: words("am are is was were be been i'm you're he's she's it's we're they're not keep keeps kept") },
  { word: 'therefor', replacement: 'therefore', after: words('i we you he she they it the this that') },

  // American nouns that are also ordinary words
  { word: 'tire', replacement: 'tyre', before: TYRE_BEFORE },
  { word: 'tires', replacement: 'tyres', before: words(TYRE_BEFORE_LIST, 'two three four all-season') },
  { word: 'tire', replacement: 'tyre', after: words('pressure tread treads') },
  { word: 'curb', replacement: 'kerb', before: words('the'), notAfter: words('on in of to for') },
  { word: 'check', replacement: 'cheque', before: words('blank'), last: true },
  { word: 'check', replacement: 'cheque', before: words('by'), behind: words('pay paid payment payments paying'), last: true },
  { word: 'check', replacement: 'cheque', before: CHEQUE_OWNERS, behind: words('cash cashed cashing deposit deposited depositing') },
  { word: 'meters', replacement: 'metres', notBefore: words('the these those gas water power parking smart'), after: words('tall deep wide high long away apart squared') },
  { word: 'meters', replacement: 'metres', after: words('per'), then: words('second minute hour') },
  { word: 'meters', replacement: 'metres', before: words('square cubic') },
  { word: 'meter', replacement: 'metre', before: words('square cubic') },
  ...STOREY_COUNTS.map((count) => ({ word: `${count}-story`, replacement: `${count}-storey`, after: BUILDINGS })),

  // to / too
  { word: 'to', replacement: 'too', before: words('way'),
    behind: words("is are was were be been it's that's there's he's she's i'm you're we're they're"), after: words('much many late early long expensive hard big small far difficult') },
  { word: 'to', replacement: 'too', before: words("is are was were be it's that's i'm you're we're they're"),
    after: words('late early expensive difficult big small far much'), nextLast: true },
  // where / were
  { word: 'were', replacement: 'where', after: words('is are'), first: true },
  { word: 'where', replacement: 'were', before: words('they we'), after: words('going supposed able told asked given trying looking hoping planning') },
  // led, passed, gone
  { word: 'lead', replacement: 'led', before: words('has have had was were been'), after: words('by'), notThen: words('weight mass volume') },
  { word: 'lead', replacement: 'led', before: words('has have had'), after: words('to') },
  { word: 'past', replacement: 'passed', before: words('has have had'), after: words('away by') },
  { word: 'passed', replacement: 'past', before: words('half'), after: words('one two three four five six seven eight nine ten eleven twelve') },
  { word: 'went', replacement: 'gone', before: words("have has had i've you've we've they've could've should've would've"), notAfter: words('missing') },
  // one word or two
  { word: 'apart', replacement: 'a part', after: words('of'), notThen: words('course') },
  { word: 'everyday', replacement: 'every day', last: true,
    notBefore: words('the a an of in for to from and or as is are was were your my our their his her its very so more most') },
  // set phrases
  { word: 'bare', replacement: 'bear', after: words('with'), then: words('me us') },
  { word: 'peak', replacement: 'pique', after: words('my your his her our their'), then: words('interest curiosity') },
  { word: 'peaked', replacement: 'piqued', after: words('my your his her our their'), then: words('interest curiosity') },
  { word: 'peak', replacement: 'peek', before: words('sneak') },
  { word: 'reign', replacement: 'rein', before: words('free') },
  { word: 'wreck', replacement: 'wreak', after: words('havoc') },
  { word: 'say', replacement: 'se', before: words('per') },
  { word: 'intensive', replacement: 'intents and', before: words('all'), after: words('purposes') },
  { word: 'principal', replacement: 'principle', before: words('in'), behind: words('agree agreed agrees correct possible'), last: true },
  { word: 'stationary', replacement: 'stationery', before: words('office') },
  { word: 'women', replacement: 'woman', before: words('a another'), after: words('who is was has with') },
  { word: 'women', replacement: 'woman', before: words('a another'), last: true },
];

/* Index by the trigger word so a token lookup is O(1), not a scan of rules. */
const BY_WORD = new Map();
for (const rule of RULES) {
  const list = BY_WORD.get(rule.word);
  if (list) list.push(rule);
  else BY_WORD.set(rule.word, [rule]);
}

/**
 * @typedef {object} Context the words around a token, lowercased, each null
 *   when punctuation or a line break separates it
 * @property {string|null} beforePrev
 * @property {string|null} prev
 * @property {string|null} next
 * @property {string|null} afterNext
 * @property {boolean} ends punctuation or the end of the text follows the word
 * @property {boolean} nextEnds punctuation or the end of the text follows `next`
 * @property {boolean} afterNextEnds the same for `afterNext`
 * @property {boolean} conditional an "if"/"when" came earlier in the sentence
 */

/** "its very good." / "your welcome to stay": nothing is left for a possessive to own. */
function phraseCloses(rule, context) {
  if (rule.word === 'your') return context.nextEnds || CLOSERS.has(context.afterNext);
  return context.afterNext !== null && context.afterNextEnds;
}

function matches(rule, context) {
  const { beforePrev, prev, next, afterNext } = context;
  if (rule.before && !rule.before.has(prev)) return false;
  if (rule.notBefore?.has(prev)) return false;
  if (rule.after && !rule.after.has(next)) return false;
  if (rule.behind && !rule.behind.has(beforePrev)) return false;
  if (rule.first && prev !== null) return false;
  if (rule.last && !context.ends) return false;
  if (rule.nextLast && !context.nextEnds) return false;
  if (rule.followed && next === null) return false;
  if (rule.notAfter?.has(next)) return false;
  if (rule.then && !rule.then.has(afterNext)) return false;
  if (rule.notThen?.has(afterNext)) return false;
  if (rule.notConditional && context.conditional) return false;
  return !rule.closes || phraseCloses(rule, context);
}

/**
 * The context issue for a token, if a rule fires unambiguously.
 *
 * @param {{word: string, lower: string, start: number, end: number}} token
 * @param {Context} context
 * @returns {{start:number,end:number,word:string,kind:'context',suggestions:string[]}|null}
 */
export function contextIssue(token, context) {
  const rule = BY_WORD.get(token.lower)?.find((candidate) => matches(candidate, context));
  if (!rule) return null;
  const { word, start, end } = token;
  return { start, end, word, kind: 'context', suggestions: [matchTokenCase(word, rule.replacement)] };
}

/* Mirror the trigger's case so "Its" offers "It's", not "it's". */
function matchTokenCase(source, target) {
  if (source.length > 1 && source === source.toUpperCase()) return target.toUpperCase();
  if (/^\p{Lu}/u.test(source)) return target[0].toUpperCase() + target.slice(1);
  return target;
}

export const CONTEXT_RULES = RULES;
