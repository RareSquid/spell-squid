/* --------------------------------------------------------------------------
 * American → Australian spelling, by rule.
 *
 * A table of pairs always misses the next derived form: it had "organize" but
 * not "reorganizing", "color" but not "discoloring". These rules rewrite the
 * American pattern and the dictionary decides: a rewrite only counts when it
 * lands on an accepted word.
 *
 * The card names the result "American spelling", so a rule must not claim an
 * ordinary typo. "yor" is not American for "your", nor "untill" for "until":
 * that is why the patterns are tied to their stems. test/unit/australian.test.mjs
 * collects those typos.
 *
 * Irregular pairs, and American words the dictionary wrongly accepts, live in
 * dict/au-variants.txt. DOM-free and data-driven, like the rest of core/.
 * ------------------------------------------------------------------------ */

const OUR_STEMS = 'arb|ard|arm|behavi|cand|clam|clang|col|demean|misdemean|dol|enam|endeav|fav|ferv|flav|glam|harb|hon|hum'
  + '|lab|neighb|od|parl|ranc|rig|rum|sav|savi|splend|succ|tum|val|vap|vig';
const RE_STEMS = 'accout|calib|cent|fib|goit|lit|louv|lust|maneuv|manoeuv|meag|met|mit|nit|och|philt|piast|reconnoit|sab|saltpet'
  + '|scept|sepulch|somb|spect|theat';

/* Words spelled -ise everywhere, so "advertize" is a typo and not American. */
const ALWAYS_ISE = 'adv|advert|appr|chast|comprom|desp|dev|disgu|enterpr|exc|exerc|franch|improv|merchand|rev|superv|surpr|telev';

/* Verbs stressed on the last syllable double their l everywhere: "controled"
 * is a typo, "traveled" is American. */
const ALWAYS_DOUBLE = 'ann|comp|contr|disp|enr|exc|exp|extr|imp|inst|patr|prop|reb|rep';

/** @type {Array<[RegExp, string]>} each match in a word is tried on its own */
const RULES = [
  // organize, organization, analyze
  [new RegExp(`(?<=[aeiouy].*(?:[^aeiou]|[^aeiou][oe]|qu))(?<!^(?:${ALWAYS_ISE}))iz(?=[eia])`, 'g'), 'is'],
  [/(?<=l)yz(?=[eia])/g, 'ys'],
  // color, center, centered
  [new RegExp(`(?<=${OUR_STEMS})or`, 'g'), 'our'],
  [new RegExp(`(?<=${RE_STEMS})er`, 'g'), 're'],
  [new RegExp(`(?<=${RE_STEMS})er(?=ed|ing)`, 'g'), 'r'],
  // traveled, counselor, marvelous, woolen, worshiped
  [new RegExp(`(?<=[aeiouy].*[^aeiou][aeiou]|[iu][ae]|ewe)(?<!^(?:${ALWAYS_DOUBLE})[aeiou])l(?=ed$|ing|er|ist|ors?$|ous)`, 'g'), 'll'],
  [/(?<=woo)l(?=en|y)|(?<=crysta|tranqui)l(?=i[zt])/g, 'll'],
  [/(?<=worshi|kidna)p(?=ed|ing|er)/g, 'pp'],
  // enroll, skillful
  [/(?<=enro|fulfi|insti|insta|disti|appa|enthra|ski|wi)ll(?=$|s$|ful|ment)/g, 'l'],
  // catalog, cataloging
  [/(?<=catal|dial|travel|monol|epil|prol|homol)og(?=s?$)/g, 'ogue'],
  [/(?<=catal|dial)og(?=ed|ing|er)/g, 'ogu'],
  // defense, likable, acknowledgment
  [/(?<=def|off|pret)ense/g, 'ence'],
  [/(?<=lik|siz|sal|shar|blam|shak)abl/g, 'eabl'],
  [/dgment/g, 'dgement'],
  // mold, plow, gray, skeptic, checkered, sulfate
  [/(?<=^(?:re|un)?m|^sm)ol(?=[dt])/g, 'oul'],
  [/plow/g, 'plough'],
  [/gray/g, 'grey'],
  [/skeptic/g, 'sceptic'],
  [/(?<=^che)ck(?=ered|erb)/g, 'qu'],
  [/sulf/g, 'sulph'],
  // medical and scientific: ae
  [/(?<=an|syn|kin|^)esthe/g, 'aesthe'],
  [/(?<=an|leuk|isch|ur|glyc|tox|septic|bacter|tular|hypox|vir)em(?=i)/g, 'aem'],
  [/hem(?=at|o[gprs]|angi)/g, 'haem'],
  [/ped(?=iatr|oph|ic(?!u))/g, 'paed'],
  [/gynec/g, 'gynaec'],
  [/cesar/g, 'caesar'],
  [/(?<=^|de)fec(?=al|es)/g, 'faec'],
  [/arche(?=olog)/g, 'archae'],
  [/pale(?=o)/g, 'palae'],
  [/^eti(?=olog)/g, 'aeti'],
  // and oe
  [/^estr(?=[aou])/g, 'oestr'],
  [/esoph/g, 'oesoph'],
  [/edem(?=a)/g, 'oedem'],
  [/rrhe(?=a|i)/g, 'rrhoe'],
  [/(?<=apn|dyspn)e(?=a|i)/g, 'oe'],
  [/^ameb/g, 'amoeb'],
  [/^celiac/g, 'coeliac'],
  [/maneuv/g, 'manoeuv'],
];

const FROM_ISE = new RegExp(`^(?!(?:un|re)?(?:${ALWAYS_ISE}|prom|prem|parad|treat|expert)is)(.{2,}[^aeiou])is(?:e[ds]|ing|ations?|ers?|able)$`);

/**
 * The -ise verb an unlisted derived word comes from: the dictionary has
 * "demonise" but not "demonisation". Null for "revisation" and the like, which
 * are not words however real the verb.
 */
export const iseVerb = (word) => {
  if (!word.includes('is', 3)) return null; // runs on every miss: stay cheap
  const [, stem] = word.match(FROM_ISE) ?? [];
  return stem ? `${stem}ise` : null;
};

/* "colorized" needs two rules. No real word needs more than three. */
const MAX_RULES = 3;
const MAX_LENGTH = 30;

/**
 * The Australian spelling of an American word, or null.
 * @param {string} word lowercase
 * @param {(word: string) => boolean} isAccepted the dictionary's verdict
 */
export function toAustralian(word, isAccepted) {
  if (word.length < 4 || word.length > MAX_LENGTH) return null;
  const seen = new Set([word]);
  let forms = [word];
  for (let depth = 0; depth < MAX_RULES && forms.length; depth += 1) {
    const next = [];
    for (const form of forms) {
      for (const [pattern, replacement] of RULES) {
        for (const { 0: match, index } of form.matchAll(pattern)) {
          const rewritten = form.slice(0, index) + replacement + form.slice(index + match.length);
          if (seen.has(rewritten)) continue;
          seen.add(rewritten);
          if (isAccepted(rewritten)) return rewritten;
          next.push(rewritten);
        }
      }
    }
    forms = next;
  }
  return null;
}
