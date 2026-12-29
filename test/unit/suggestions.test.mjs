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

/* The suggestion engine is the product. These cases are the ones the old
 * engine demonstrably got wrong: nspell's suggester does not generate adjacent
 * transpositions, so "teh" never offered "the" at all. */
const TRANSPOSED = {
  teh: 'the',
  thier: 'their',
  gaurd: 'guard',
  peice: 'piece',
  sieze: 'seize',
  neice: 'niece',
  freind: 'friend',
  wierd: 'weird',
};

test('a transposed typo offers the intended word first', () => {
  for (const [typo, want] of Object.entries(TRANSPOSED)) {
    assert.equal(checker.suggest(typo)[0], want, `${typo} should lead with ${want}`);
  }
});

test('a transposition is preferred over an unrelated same-distance neighbour', () => {
  // "wich" is one insertion from "which" and one substitution from "rich".
  assert.equal(checker.suggest('wich')[0], 'which');
  // "suprise" needs an inserted r; "sunrise" needs a substitution.
  assert.equal(checker.suggest('suprise')[0], 'surprise');
});

test('two-edit typos still find the intended word', () => {
  for (const [typo, want] of Object.entries({
    basicly: 'basically',
    maintainance: 'maintenance',
    particurly: 'particularly',
    incidently: 'incidentally',
    tounge: 'tongue',
    yatch: 'yacht',
  })) {
    const list = checker.suggest(typo);
    assert.ok(list.includes(want), `${typo} should offer ${want}, got [${list.join(', ')}]`);
  }
});

test('suggestions keep the case of the word that was typed', () => {
  assert.equal(checker.suggest('Recieve')[0], 'Receive');
  assert.equal(checker.suggest('RECIEVE')[0], 'RECEIVE');
  assert.equal(checker.suggest('Teh')[0], 'The');
  assert.equal(checker.suggest('TEH')[0], 'THE');
});

test('an all-caps American spelling offers the all-caps Australian form', () => {
  assert.equal(checker.auForm('COLOR'), 'COLOUR');
  assert.equal(checker.suggest('COLOR')[0], 'COLOUR');
  assert.equal(checker.auForm('Color'), 'Colour');
  assert.equal(checker.suggest('Color')[0], 'Colour');
  assert.equal(checker.suggest('color')[0], 'colour');
});

test('a capitalised typo is a spelling issue with suggestions, not a dead end', () => {
  // "Recieve" at the start of a sentence used to be classed as a name and got
  // an empty card. It is one transposition from a dictionary word.
  assert.equal(checker.verdict('Recieve'), 'bad');
  const issues = checker.checkText('Recieve the report.');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].kind, 'spelling');
  assert.equal(issues[0].suggestions[0], 'Receive');
});

test('names and abbreviations are still unknown, with no suggestions', () => {
  for (const word of ['Uber', 'NSW', 'EBITDA', 'Telstra', 'Squidleigh', 'Zürich', 'Smythe']) {
    assert.equal(checker.verdict(word), 'unknown', `${word} should stay unknown`);
    assert.deepEqual(checker.checkText(word).flatMap((i) => i.suggestions), [], `${word} should offer nothing`);
  }
});

test('suggestions are computed on demand, not while checking text', () => {
  // A full re-check runs on every keystroke; suggestion search is the expensive
  // part and belongs to the card, not to the typing path.
  const local = make();
  let calls = 0;
  const realSuggest = local.suggest.bind(local);
  local.suggest = (word, limit) => { calls += 1; return realSuggest(word, limit); };
  const issues = local.checkText('I recieve teh color report and seperate figures.');
  assert.equal(calls, 0, 'checkText must not search for suggestions');
  assert.ok(issues.length >= 4);
  assert.equal(issues[0].suggestions[0], 'receive');
  assert.ok(calls >= 1, 'reading suggestions should compute them');
});

test('suggestion search stays inside the live-typing budget', () => {
  const local = make();
  // A shared CI runner is slower and noisier than any desktop.
  const budget = process.env.CI ? 1600 : 400;
  const started = performance.now();
  for (const word of ['teh', 'recieve', 'seperate', 'definately', 'accomodate', 'basicly', 'maintainance']) {
    local.suggest(word);
  }
  const elapsed = performance.now() - started;
  assert.ok(elapsed < budget, `7 suggestion searches took ${elapsed.toFixed(0)}ms`);
});

test('everyday typos lead with the intended word', () => {
  for (const [typo, want] of Object.entries({
    awfull: 'awful', carefull: 'careful', usefull: 'useful', wellcome: 'welcome', generaly: 'generally',
    comming: 'coming', commited: 'committed', collegue: 'colleague', liase: 'liaise', personel: 'personnel',
    potatos: 'potatoes', heros: 'heroes', theif: 'thief', whereever: 'wherever', wernt: "weren't", dosent: "doesn't",
    suprised: 'surprised', aswell: 'as well',
  })) {
    assert.equal(checker.suggest(typo)[0], want, `${typo} got [${checker.suggest(typo).join(', ')}]`);
  }
});

test('a vulgar word is never offered for a typo', () => {
  assert.ok(!checker.suggest('comming').includes('cumming'));
  assert.ok(!checker.suggest('shitt').includes('shit'));
});
