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

const ofKind = (text, kind) => checker.checkText(text)
  .filter((i) => i.kind === kind)
  .map((i) => `${i.word}→${i.suggestions[0]}`);

/* ------------------------------------------------------- capitalisation */

test('a lowercase word after a full stop is capitalised', () => {
  assert.deepEqual(ofKind('Hello. world is round.', 'capitalisation'), ['world→World']);
  assert.deepEqual(ofKind('The end. and then more.', 'capitalisation'), ['and→And']);
  assert.deepEqual(ofKind('Stop! go away.', 'capitalisation'), ['go→Go']);
  assert.deepEqual(ofKind('Really? yes it is.', 'capitalisation'), ['yes→Yes']);
});

test('a correctly capitalised sentence start is left alone', () => {
  assert.deepEqual(ofKind('Hello. World is round.', 'capitalisation'), []);
  assert.deepEqual(ofKind('The end. And then more.', 'capitalisation'), []);
});

test('a lowercase word mid-sentence is not capitalised', () => {
  assert.deepEqual(ofKind('The cat sat on the mat.', 'capitalisation'), []);
  assert.deepEqual(ofKind('I went to the store and bought milk.', 'capitalisation'), []);
});

test('an abbreviation dot does not start a new sentence', () => {
  assert.deepEqual(ofKind('Bring apples, pears, etc. and bananas.', 'capitalisation'), []);
  assert.deepEqual(ofKind('See e.g. the report.', 'capitalisation'), []);
  assert.deepEqual(ofKind('Mr. smith is here.', 'capitalisation'), []);
});

test('the pronoun i is capitalised on its own', () => {
  assert.deepEqual(ofKind('i went to the store.', 'capitalisation'), ['i→I']);
  assert.deepEqual(ofKind('So i said.', 'capitalisation'), ['i→I']);
  assert.deepEqual(ofKind('What did i do?', 'capitalisation'), ['i→I']);
});

test('a capital I and the letter i in a word are left alone', () => {
  assert.deepEqual(ofKind('I went to the store.', 'capitalisation'), []);
  assert.deepEqual(ofKind('The skin is thin.', 'capitalisation'), []);
});

test('a misspelled word is not also flagged for capitalisation', () => {
  // "teh" after a full stop is a spelling issue; capitalising it too would
  // double-mark the same word.
  const text = 'Hello. teh cat sat.';
  assert.deepEqual(ofKind(text, 'capitalisation'), []);
  assert.deepEqual(ofKind(text, 'spelling'), ['teh→the']);
});

test('capitalisation keeps the offsets of the word', () => {
  const text = 'Hello. world is round.';
  const issue = checker.checkText(text).find((i) => i.kind === 'capitalisation');
  assert.equal(text.slice(issue.start, issue.end), 'world');
});

/* --------------------------------------------------------------- a / an */

test('a before a vowel sound is an', () => {
  assert.deepEqual(ofKind('A apple a day.', 'article'), ['A→An']);
  assert.deepEqual(ofKind('I ate an banana.', 'article'), ['an→a']);
  assert.deepEqual(ofKind('She has a umbrella.', 'article'), ['a→an']);
  assert.deepEqual(ofKind('It is an dog.', 'article'), ['an→a']);
});

test('an before a consonant sound is a', () => {
  assert.deepEqual(ofKind('An banana.', 'article'), ['An→A']);
  assert.deepEqual(ofKind('An university.', 'article'), ['An→A']); // /juː/ takes "a"
  assert.deepEqual(ofKind('A university.', 'article'), []);
});

test('silent h takes an', () => {
  assert.deepEqual(ofKind('A hour ago.', 'article'), ['A→An']);
  assert.deepEqual(ofKind('A honest man.', 'article'), ['A→An']);
  assert.deepEqual(ofKind('An hotel.', 'article'), ['An→A']); // pronounced h takes "a"
  assert.deepEqual(ofKind('A hotel.', 'article'), []);
});

test('a ju sound takes a, not an', () => {
  assert.deepEqual(ofKind('An university.', 'article'), ['An→A']);
  assert.deepEqual(ofKind('A university.', 'article'), []);
  assert.deepEqual(ofKind('An user.', 'article'), ['An→A']);
  assert.deepEqual(ofKind('A European trip.', 'article'), []);
  assert.deepEqual(ofKind('An European trip.', 'article'), ['An→A']);
});

test('a one sound takes a, not an', () => {
  assert.deepEqual(ofKind('A one-time offer.', 'article'), []);
  assert.deepEqual(ofKind('An one-time offer.', 'article'), ['An→A']);
});

test('an acronym is judged by its first letter sound', () => {
  assert.deepEqual(ofKind('An FBI agent.', 'article'), []);
  assert.deepEqual(ofKind('A FBI agent.', 'article'), ['A→An']);
  assert.deepEqual(ofKind('A MP said.', 'article'), ['A→An']);
  assert.deepEqual(ofKind('An MP said.', 'article'), []);
  assert.deepEqual(ofKind('An NASA launch.', 'article'), ['An→A']); // pronounced as a word
});

test('a correct article is left alone', () => {
  assert.deepEqual(ofKind('A dog and an apple.', 'article'), []);
  assert.deepEqual(ofKind('An hour and a minute.', 'article'), []);
  assert.deepEqual(ofKind('The cat sat.', 'article'), []);
});

test('article rules keep the case of the word typed', () => {
  assert.deepEqual(ofKind('A apple.', 'article'), ['A→An']);
  assert.deepEqual(ofKind('a apple.', 'article'), ['a→an']);
});

test('article rules do not fire on a masked span or a name', () => {
  assert.deepEqual(ofKind('See https://example.com/a-page here.', 'article'), []);
  assert.deepEqual(ofKind('A Squidleigh thing.', 'article'), []); // unknown word, not judged
});

/* ------------------------------------------- cross-block sentence state */

test('a block continuing a sentence is not capitalised', () => {
  // A block's first word is not assumed to start a sentence: email lines and
  // list items routinely continue one, and flagging those would be noise.
  assert.deepEqual(ofKind('world is round.', 'capitalisation'), []);
  assert.deepEqual(ofKind('store and bought milk.', 'capitalisation'), []);
});

test('a repeated word across a block boundary is reported', () => {
  const issues = checker.checkText('the cat sat.', { previousWord: 'the' });
  const repeated = issues.filter((i) => i.kind === 'repeated');
  assert.equal(repeated.length, 1);
  assert.equal(repeated[0].word, 'the');
});

test('a line ending a sentence does not repeat into the next', () => {
  assert.equal(checker.analyse('I like this.').trailingWord, null);
  assert.equal(checker.analyse('I like this ').trailingWord, 'this');
  assert.deepEqual(checker.checkText('"the" cat', { previousWord: 'the' }), []);
});
