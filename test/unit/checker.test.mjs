import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SpellSquid } from '../../src/core/checker.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const source = (name) => readFileSync(join(root, 'dict', name), 'utf8');
const aff = source('en_AU.aff');
const dic = source('en_AU.dic');
const supplement = source('supplement.txt');
const variants = source('au-variants.txt');

const make = () => SpellSquid.fromText({ aff, dic, supplement, variants });
const checker = make();

const bad = (text) => checker.checkText(text).map((i) => i.word);
const verdict = (word) => checker.verdict(word);

test('australian spellings are accepted', () => {
  for (const word of [
    'colour', 'behaviour', 'organise', 'realise', 'analyse', 'centre', 'metre',
    'travelled', 'travelling', 'cancelled', 'defence', 'licence', 'offence',
    'aluminium', 'tyre', 'grey', 'fibre', 'catalogue', 'dialogue', 'enrol',
    'fulfil', 'sceptical', 'manoeuvre', 'pyjamas', 'program', 'mum', 'jail',
  ]) {
    assert.equal(verdict(word), 'good', `${word} should be accepted`);
  }
});

test('american spellings are flagged, with the AU form first', () => {
  const cases = {
    color: 'colour',
    behavior: 'behaviour',
    organize: 'organise',
    realize: 'realise',
    analyze: 'analyse',
    traveled: 'travelled',
    defense: 'defence',
    aluminum: 'aluminium',
    center: 'centre',
    fiber: 'fibre',
    skeptical: 'sceptical',
    maneuver: 'manoeuvre',
    pajamas: 'pyjamas',
    mom: 'mum',
  };
  for (const [us, au] of Object.entries(cases)) {
    assert.equal(verdict(us), 'bad', `${us} should be flagged`);
    assert.equal(checker.suggest(us)[0], au, `${us} should lead with ${au}`);
  }
});

test('the variant table only lists pairs that work', () => {
  const pairs = variants
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*$/, '').trim())
    .filter(Boolean)
    .map((line) => line.split(/\s+/));
  assert.ok(pairs.length > 100, 'variant table should carry real coverage');
  for (const [us, au] of pairs) {
    assert.ok(au, `malformed pair: ${us}`);
    assert.equal(verdict(au), 'good', `${au} (from ${us}) must be accepted`);
    assert.equal(verdict(us), 'bad', `${us} must be flagged, not accepted`);
    assert.equal(checker.auForm(us), au);
    const capUs = us[0].toUpperCase() + us.slice(1);
    assert.equal(checker.auForm(capUs), au[0].toUpperCase() + au.slice(1));
  }
});

test('common typos are caught', () => {
  for (const word of ['recieve', 'seperate', 'occured', 'accomodate', 'definately', 'wierd', 'adress', 'untill', 'wich']) {
    assert.equal(verdict(word), 'bad', `${word} should be flagged`);
    assert.ok(checker.suggest(word).length > 0, `${word} should have suggestions`);
  }
});

test('unknown names and abbreviations are flagged, with no suggestions', () => {
  // Matched by the dictionary: still accepted, no squiggle.
  for (const word of ['PDF', 'iPhone', 'YouTube', 'McDonald', 'Sarah', 'London', 'Qantas']) {
    assert.equal(checker.verdict(word), 'good', `${word} should be accepted`);
  }
  // Not matched by anything: flagged as unknown, never silently accepted.
  for (const word of ['Uber', 'NSW', 'EBITDA', 'Zürich', 'Smythe', 'Telstra']) {
    assert.equal(checker.verdict(word), 'unknown', `${word} should be flagged`);
  }
  const issues = checker.checkText('Uber NSW EBITDA iPhone');
  assert.deepEqual(issues.map((issue) => issue.word), ['Uber', 'NSW', 'EBITDA']);
  for (const issue of issues) {
    assert.equal(issue.kind, 'unknown');
    assert.deepEqual(issue.suggestions, []);
  }
});

test('a name can be absorbed by the personal dictionary', () => {
  const local = make();
  assert.equal(local.verdict('Zorp'), 'unknown');
  local.addPersonal('Zorp');
  assert.equal(local.verdict('Zorp'), 'good');
});

test('urls, emails, paths and money are not checked', () => {
  const text = 'See https://example.com/foo-bar and mail me at first.last@example.com '
    + 'or C:\\Users\\me\\notes.txt for $1,250.50 by 3pm on 12/08/2026.';
  assert.deepEqual(bad(text), []);
});

test('hyphenated and apostrophised words survive intact', () => {
  assert.deepEqual(bad('A pre-approved, co-ordinated, self-contained e-mail.'), []);
  assert.deepEqual(bad("I don't think it's colour's fault."), []);
  assert.deepEqual(bad('well-known pre-aproved'), ['pre-aproved']);
  assert.equal(checker.suggest('pre-aproved')[0], 'pre-approved');
});

test('repeated words are reported once, at the second occurrence', () => {
  const issues = checker.checkText('This is is a test.');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].kind, 'repeated');
  assert.equal(issues[0].start, 'This is '.length);
  assert.equal(issues[0].word, 'is');
  assert.deepEqual(bad('had had enough, that that was it'), []);
});

test('offsets point at the exact word', () => {
  const text = 'The colour of teh sky.';
  const issues = checker.checkText(text);
  assert.equal(issues.length, 1);
  const { start, end } = issues[0];
  assert.equal(text.slice(start, end), 'teh');
});

test('personal dictionary wins over the base dictionary', () => {
  const local = make();
  assert.equal(local.verdict('squidly'), 'bad');
  local.addPersonal('squidly');
  assert.equal(local.verdict('squidly'), 'good');
  assert.equal(local.checkText('a squidly thing').length, 0);
  local.removePersonal('squidly');
  assert.equal(local.verdict('squidly'), 'bad');
});

test('addPersonal then setPersonal round-trips', () => {
  const local = make();
  local.setPersonal(['zorp', 'Blorp']);
  assert.deepEqual(local.personalWords, ['blorp', 'zorp']);
  local.setPersonal([]);
  assert.deepEqual(local.personalWords, []);
  assert.equal(local.verdict('zorp'), 'bad');
});

test('supplement words are accepted', () => {
  for (const word of ['webmail', 'rego', 'donut', 'superannuation', "g'day"]) {
    assert.equal(verdict(word), 'good', `${word} should be accepted from the supplement`);
  }
});

test('checking a long document stays fast enough for live typing', () => {
  const body = Array.from({ length: 400 }, (_, i) => `Sentence ${i} of a long email about the colour scheme and the teh.`).join(' ');
  // A shared CI runner is slower and noisier than any desktop.
  const budget = process.env.CI ? 1600 : 400;
  const started = performance.now();
  const issues = checker.checkText(body);
  const elapsed = performance.now() - started;
  assert.equal(issues.length, 400);
  assert.ok(elapsed < budget, `400 sentences took ${elapsed.toFixed(0)}ms`);
});

test('the word count covers only the words it tested', () => {
  // Sarah and NSW are counted (they are unmatched words, not skips); 3pm is
  // skipped because it carries a digit.
  assert.equal(checker.analyse('Sarah met NSW at 3pm.').words, 4);
});