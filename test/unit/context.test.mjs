import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SpellSquid } from '../../src/core/checker.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const source = (name) => readFileSync(join(root, 'dict', name), 'utf8');
const make = () => SpellSquid.fromText({
  aff: source('en_AU.aff'),
  dic: source('en_AU.dic'),
  supplement: source('supplement.txt'),
  variants: source('au-variants.txt'),
});
const checker = make();

/** The words a rule flags, as `word→suggestion` pairs. */
const flagged = (text) => checker.checkText(text)
  .filter((i) => i.kind === 'context')
  .map((i) => `${i.word}→${i.suggestions[0]}`);

test('its before a verb or determiner is it\'s', () => {
  assert.deepEqual(flagged('Its a lovely day.'), ['Its→It\'s']);
  assert.deepEqual(flagged('Its been great.'), ['Its→It\'s']);
  assert.deepEqual(flagged('I think its not right.'), ['its→it\'s']);
  assert.deepEqual(flagged('Its going to rain.'), ['Its→It\'s']);
});

test('a genuine possessive its is left alone', () => {
  assert.deepEqual(flagged('I love its colour.'), []);
  assert.deepEqual(flagged('The cat licked its paw.'), []);
  assert.deepEqual(flagged('Its own way.'), []);
  assert.deepEqual(flagged('The company and its staff.'), []);
});

test('it\'s own is its own', () => {
  assert.deepEqual(flagged("It's own fault."), ["It's→Its"]);
});

test('your welcome is you\'re welcome', () => {
  assert.deepEqual(flagged('Your welcome.'), ["Your→You're"]);
  assert.deepEqual(flagged('your welcome'), ["your→you're"]);
});

test('a genuine possessive your is left alone', () => {
  assert.deepEqual(flagged('Your report is ready.'), []);
  assert.deepEqual(flagged('Is this your book?'), []);
  assert.deepEqual(flagged('your own house'), []);
});

test('their before a verb is there', () => {
  assert.deepEqual(flagged('Their is a problem.'), ['Their→There']);
  assert.deepEqual(flagged('Their are two options.'), ['Their→There']);
  assert.deepEqual(flagged('I know their was a delay.'), ['their→there']);
});

test('a genuine possessive their is left alone', () => {
  assert.deepEqual(flagged('Their report is ready.'), []);
  assert.deepEqual(flagged('Their being late annoyed me.'), []);
  assert.deepEqual(flagged('Their will to survive.'), []);
});

test('there own and they\'re own are their own', () => {
  assert.deepEqual(flagged('There own fault.'), ['There→Their']);
  assert.deepEqual(flagged("Theyre own fault."), []); // "Theyre" is a spelling issue, not context
  assert.deepEqual(flagged("They're own fault."), ["They're→Their"]);
});

test('a comparative followed by then is than', () => {
  assert.deepEqual(flagged('Better then before.'), ['then→than']);
  assert.deepEqual(flagged('More then enough.'), ['then→than']);
  assert.deepEqual(flagged('Other then that.'), ['then→than']);
  assert.deepEqual(flagged('Rather then wait.'), ['then→than']);
  assert.deepEqual(flagged('It is bigger then mine.'), ['then→than']);
});

test('a genuine temporal then is left alone', () => {
  assert.deepEqual(flagged('We ate, then left.'), []);
  assert.deepEqual(flagged('If it rains then we stay.'), []);
  assert.deepEqual(flagged('Back then it was cheap.'), []);
});

test('affect after a determiner or adjective is effect', () => {
  assert.deepEqual(flagged('The affect was huge.'), ['affect→effect']);
  assert.deepEqual(flagged('A positive affect.'), ['affect→effect']);
  assert.deepEqual(flagged('Any adverse affect.'), ['affect→effect']);
});

test('a genuine verb affect is left alone', () => {
  assert.deepEqual(flagged('It will affect the price.'), []);
  assert.deepEqual(flagged('This may affect us.'), []);
  assert.deepEqual(flagged('The effect was huge.'), []);
});

test('loose after a modal is lose', () => {
  assert.deepEqual(flagged('I will loose the game.'), ['loose→lose']);
  assert.deepEqual(flagged("Don't loose it."), ['loose→lose']);
  assert.deepEqual(flagged('We might loose time.'), ['loose→lose']);
});

test('a genuine adjective loose is left alone', () => {
  assert.deepEqual(flagged('A loose cable.'), []);
  assert.deepEqual(flagged('The tooth is loose.'), []);
});

test('lose after a determiner or copula is loose', () => {
  assert.deepEqual(flagged('A lose cable.'), ['lose→loose']);
  assert.deepEqual(flagged('The screw is lose.'), ['lose→loose']);
});

test('a genuine verb lose is left alone', () => {
  assert.deepEqual(flagged('I will lose the game.'), []);
  assert.deepEqual(flagged('Did you lose it?'), []);
});

test('practice after a modal is the Australian verb practise', () => {
  assert.deepEqual(flagged('I will practice piano.'), ['practice→practise']);
  assert.deepEqual(flagged('You should practice daily.'), ['practice→practise']);
  assert.deepEqual(flagged('We can practice tomorrow.'), ['practice→practise']);
  assert.deepEqual(flagged('I will loose the game and practice piano.'), ['loose→lose', 'practice→practise']);
});

test('the noun practice is left alone', () => {
  assert.deepEqual(flagged('A daily practice.'), []);
  assert.deepEqual(flagged('The practice of law.'), []);
  assert.deepEqual(flagged('Best practice.'), []);
});

test('practise as a noun is the Australian noun practice', () => {
  assert.deepEqual(flagged('A daily practise.'), ['practise→practice']);
  assert.deepEqual(flagged('The practise of law.'), ['practise→practice']);
});

test('license after a determiner is the Australian noun licence', () => {
  assert.deepEqual(flagged('A driving license.'), ['license→licence']);
  assert.deepEqual(flagged('The software license.'), ['license→licence']);
  assert.deepEqual(flagged('My license expired.'), ['license→licence']);
});

test('the verb license is left alone', () => {
  assert.deepEqual(flagged('I need to license the software.'), []);
  assert.deepEqual(flagged('They will license it.'), []);
  assert.deepEqual(flagged('A driving licence.'), []);
});

test('licence as a verb is the Australian verb license', () => {
  assert.deepEqual(flagged('I need to licence the software.'), ['licence→license']);
  assert.deepEqual(flagged('They will licence it.'), ['licence→license']);
});

test('context rules keep the case of the word typed', () => {
  assert.deepEqual(flagged('Its been great.'), ['Its→It\'s']);
  assert.deepEqual(flagged('Better then before.'), ['then→than']);
  assert.deepEqual(flagged('A driving license.'), ['license→licence']);
});

test('a context issue carries the offsets of the word it flags', () => {
  const text = 'Its a lovely day.';
  const issues = checker.checkText(text).filter((i) => i.kind === 'context');
  assert.equal(issues.length, 1);
  assert.equal(text.slice(issues[0].start, issues[0].end), 'Its');
});

test('context rules do not fire inside masked spans', () => {
  assert.deepEqual(flagged('See https://example.com/its-a-page for details.'), []);
  assert.deepEqual(flagged('Mail first.last@example.com about its own way.'), []);
});

test('context rules are quiet on ordinary correct prose', () => {
  const prose = 'The report is ready and its colour is good. We ate, then left. '
    + 'Their being late annoyed me, but the effect was small. A loose cable is '
    + 'easy to fix, and the practice of law takes time. Your own house is yours.';
  assert.deepEqual(flagged(prose), []);
});
