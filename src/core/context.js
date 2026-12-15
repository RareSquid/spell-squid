/* --------------------------------------------------------------------------
 * Context-aware word choice.
 *
 * A spellchecker that only asks "is this token in the dictionary" is blind to
 * the mistakes that matter most in real writing: every word in "its a lovely
 * day" is spelled correctly. These rules look at a word's neighbours and flag
 * the handful of confusions where the surrounding text makes the intended word
 * unambiguous.
 *
 * Precision is the whole game. A rule fires only when the trigger context
 * cannot be read the other way — "its" before a determiner or a verb is always
 * "it's", but "its" before a noun is a genuine possessive and is left alone.
 * Anything ambiguous is deliberately not flagged: a wrong correction is worse
 * than a missed one, because the user trusts the squiggle.
 *
 * DOM-free and data-driven, like the rest of core/. Add a rule by adding data.
 * ------------------------------------------------------------------------ */

/* Words that can follow a possessive "its" only if it is really "it is".
 * Determiners, auxiliaries and the adverbs that sit between them. */
const ITS_CONTRACTION_AFTER = new Set(('a an the not been being going got goten very really quite just still now '
  + 'always never also only probably definitely actually certainly surely perhaps maybe almost hardly barely '
  + 'rather pretty fairly extremely incredibly absolutely completely totally entirely nearly about around '
  + 'already yet ever even again soon later today tomorrow tonight yesterday here there everywhere nowhere '
  + 'all both each either neither any some many much more most less least few several such what who how why '
  + 'when where which that this these those my your his her our their its').split(/\s+/));

/* "their" before one of these is "there is/are/was…": a possessive cannot be
 * followed by a finite verb. "will" is excluded on purpose — "their will to
 * survive" is a real noun phrase. */
const THERE_VERBS = new Set(('is are was were has have had can could should must may might do does did '
  + 'would shall ought need dare used').split(/\s+/));

/* Comparatives and the fixed phrases that take "than", never "then". */
const COMPARATIVE_BEFORE_THAN = new Set(('better worse more less fewer greater smaller bigger larger higher lower '
  + 'older younger newer faster slower easier harder sooner later longer shorter stronger weaker cheaper dearer '
  + 'richer poorer happier sadder busier freer safer cleaner brighter darker heavier lighter thicker thinner '
  + 'wider narrower deeper shallower nearer farther further rather other else').split(/\s+/));

/* Determiners and adjectives that make "affect" the noun "effect". The verb
 * "affect" follows a subject or a modal, never a determiner. */
const EFFECT_BEFORE = new Set(('a an the this that any no some each every either neither one positive negative '
  + 'side profound significant direct indirect adverse lasting immediate potential desired unintended cumulative '
  + 'net overall real visible noticeable measurable substantial considerable minimal little much great huge major '
  + 'minor serious damaging harmful beneficial good bad ill profound knock-on ripple flow-on downstream upstream '
  + 'added bonus marginal negligible dramatic marked striking obvious clear apparent evident likely possible '
  + 'probable expected unexpected surprising remarkable extraordinary ordinary usual normal typical special '
  + 'particular specific general broad narrow wide deep shallow strong weak powerful mild severe acute chronic '
  + 'temporary permanent lasting enduring fleeting brief short long term short-term long-term').split(/\s+/));

/* Modals and auxiliaries after which "loose" is the verb "lose". */
const LOSE_BEFORE = new Set(('will would shall can could may might must should ought gonna '
  + "won't can't couldn't wouldn't shouldn't mustn't mightn't needn't daren't "
  + "don't didn't doesn't hasn't haven't hadn't isn't aren't wasn't weren't").split(/\s+/));

/* Determiners and copulas after which "lose" is the adjective "loose". */
const LOOSE_BEFORE = new Set(('a an the this that any no some each every is are was were be been being am '
  + 'seem seems seemed look looks looked feel feels felt become becomes became get gets got getting go goes '
  + 'going went turn turns turned come comes came run runs running ran stay stays stayed remain remains remained '
  + 'keep keeps kept kept too very so quite rather pretty extremely really fairly somewhat slightly').split(/\s+/));

/* Modals, auxiliaries and coordinating conjunctions after which "practice" is
 * the Australian verb "practise". "and practice piano" joins two verb phrases;
 * the noun would need a determiner ("and a daily practice"). */
const PRACTISE_BEFORE = new Set(('will would shall can could may might must should ought gonna '
  + "won't can't couldn't wouldn't shouldn't mustn't mightn't needn't "
  + "don't didn't doesn't let's lets let please just also always never often sometimes usually rarely "
  + 'and or but then to wanna hafta gotta').split(/\s+/));

/* Determiners and possessives after which "practise" is the noun "practice". */
const PRACTICE_BEFORE = new Set(('a an the this that any no some each every either neither my your his her its our '
  + 'their best good bad common standard normal usual regular daily weekly monthly annual established accepted '
  + 'current existing prevailing local international national global industry business professional medical legal '
  + 'clinical nursing teaching engineering accounting auditing management leadership governance').split(/\s+/));

/* Determiners, possessives and the attributive nouns that make "license" the
 * Australian noun "licence". The verb "license" follows a modal or "to", never
 * a determiner, so this is the unambiguous direction. */
const LICENCE_BEFORE = new Set(('a an the this that any no some each every either neither my your his her its our '
  + 'their driver drivers driving software business liquor marriage fishing gun pilot medical export import '
  + 'end-user site creative commons public private personal commercial provisional full current valid expired '
  + 'suspended revoked renewed new old fake genuine official temporary permanent annual monthly weekly daily '
  + 'yearly planning professional nursing teaching engineering architectural legal financial banking insurance '
  + 'travel tour operator vendor supplier manufacturer distributor retailer contractor consultant freelancer '
  + 'employee employer user customer client patient student teacher doctor nurse pilot captain officer agent '
  + 'broker dealer trader merchant shop store company firm corporation organization institution agency department '
  + 'government council authority board committee court lawyer solicitor accountant engineer architect designer '
  + 'developer programmer contractor vendor supplier distributor retailer operator provider carrier insurer '
  + 'lessor lessee landlord tenant occupier owner holder applicant licensee licensor').split(/\s+/));

/* Modals, "to" and coordinating conjunctions after which "licence" is the
 * Australian verb "license". */
const LICENSE_BEFORE = new Set(('will would shall can could may might must should ought to gonna '
  + "won't can't couldn't wouldn't shouldn't mustn't mightn't needn't "
  + "don't didn't doesn't let's lets let please just also always never often sometimes usually rarely "
  + 'and or but then wanna hafta gotta').split(/\s+/));

/**
 * @typedef {{word: string, replacement: string, before?: Set<string>, after?: Set<string>}} Rule
 * `before` is the set of words that may precede the trigger; `after` the set
 * that may follow it. A rule with neither fires on the word alone.
 */

/** @type {Rule[]} */
const RULES = [
  // its / it's
  { word: 'its', replacement: "it's", after: ITS_CONTRACTION_AFTER },
  { word: "it's", replacement: 'its', after: new Set(['own']) },
  // your / you're
  { word: 'your', replacement: "you're", after: new Set(['welcome']) },
  { word: "you're", replacement: 'your', after: new Set(['own']) },
  // their / there / they're
  { word: 'their', replacement: 'there', after: THERE_VERBS },
  { word: 'there', replacement: 'their', after: new Set(['own']) },
  { word: "they're", replacement: 'their', after: new Set(['own']) },
  // than / then
  { word: 'then', replacement: 'than', before: COMPARATIVE_BEFORE_THAN },
  // affect / effect (noun only)
  { word: 'affect', replacement: 'effect', before: EFFECT_BEFORE },
  // lose / loose
  { word: 'loose', replacement: 'lose', before: LOSE_BEFORE },
  { word: 'lose', replacement: 'loose', before: LOOSE_BEFORE },
  // Australian practise (verb) / practice (noun)
  { word: 'practice', replacement: 'practise', before: PRACTISE_BEFORE },
  { word: 'practise', replacement: 'practice', before: PRACTICE_BEFORE },
  // Australian licence (noun) / license (verb)
  { word: 'license', replacement: 'licence', before: LICENCE_BEFORE },
  { word: 'licence', replacement: 'license', before: LICENSE_BEFORE },
];

/* Index by the trigger word so a token lookup is O(1), not a scan of rules. */
const BY_WORD = new Map();
for (const rule of RULES) {
  let list = BY_WORD.get(rule.word);
  if (!list) BY_WORD.set(rule.word, list = []);
  list.push(rule);
}

/**
 * The context issue for a token, if a rule fires unambiguously.
 *
 * @param {{word: string, start: number, end: number}} token
 * @param {string|null} prevWord lowercased word before the token, or null
 * @param {string|null} nextWord lowercased word after the token, or null
 * @param {(word: string) => boolean} accepts dictionary membership test
 * @returns {{start:number,end:number,word:string,kind:'context',suggestions:string[],reason:string}|null}
 */
export function contextIssue(token, prevWord, nextWord, accepts) {
  const rules = BY_WORD.get(token.word.toLowerCase());
  if (!rules) return null;
  for (const rule of rules) {
    if (rule.before && (!prevWord || !rule.before.has(prevWord))) continue;
    if (rule.after && (!nextWord || !rule.after.has(nextWord))) continue;
    // Both the trigger and the replacement must be real words, or this is a
    // spelling problem, not a word-choice one.
    if (!accepts(token.word) || !accepts(rule.replacement)) continue;
    const replacement = matchTokenCase(token.word, rule.replacement);
    return {
      start: token.start,
      end: token.end,
      word: token.word,
      kind: 'context',
      suggestions: [replacement],
      reason: `${token.word} → ${replacement}`,
    };
  }
  return null;
}

/* Mirror the trigger's case so "Its" offers "It's", not "it's". */
function matchTokenCase(source, target) {
  const letters = [...source].filter((c) => /\p{L}/u.test(c));
  if (!letters.length) return target;
  const upper = letters.filter((c) => /\p{Lu}/u.test(c)).length;
  if (upper === letters.length) return target.toUpperCase();
  if (upper === 1 && /\p{Lu}/u.test(source[0])) {
    return target[0].toUpperCase() + target.slice(1);
  }
  return target;
}

export const CONTEXT_RULES = RULES;
