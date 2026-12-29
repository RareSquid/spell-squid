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

test('derived American forms find their Australian spelling', () => {
  const cases = {
    reorganizing: 'reorganising', demonization: 'demonisation', soliloquize: 'soliloquise', psychoanalyzed: 'psychoanalysed',
    colorful: 'colourful', discolored: 'discoloured', unfavorable: 'unfavourable', neighborly: 'neighbourly',
    colorized: 'colourised', centering: 'centring', epicenter: 'epicentre', kilometers: 'kilometres',
    fiberglass: 'fibreglass', reconnoitered: 'reconnoitred', outmaneuvered: 'outmanoeuvred',
    counselors: 'counsellors', signaling: 'signalling', woolen: 'woollen', worshiped: 'worshipped',
    enrollments: 'enrolments', skillfully: 'skilfully', cataloging: 'cataloguing', defenseless: 'defenceless',
    likable: 'likeable', acknowledgment: 'acknowledgement', moldy: 'mouldy', snowplow: 'snowplough',
    grayish: 'greyish', skeptics: 'sceptics', sulfuric: 'sulphuric', anesthetized: 'anaesthetised',
    leukemia: 'leukaemia', hemorrhage: 'haemorrhage', pediatrician: 'paediatrician', gynecologist: 'gynaecologist',
    archeology: 'archaeology', estrogen: 'oestrogen', esophagus: 'oesophagus', diarrhea: 'diarrhoea', celiac: 'coeliac',
    crystalized: 'crystallised', tranquilizes: 'tranquillises', rasterizing: 'rasterising',
    groveling: 'grovelling', artifacts: 'artefacts', cozy: 'cosy', practicing: 'practising',
  };
  for (const [us, au] of Object.entries(cases)) {
    assert.equal(checker.verdict(us), 'bad', `${us} should be flagged`);
    assert.equal(checker.auForm(us), au);
    assert.equal(checker.suggest(us)[0], au);
    assert.equal(checker.verdict(au), 'good', `${au} should be accepted`);
  }
});

test('possessives and compounds are converted whole', () => {
  assert.equal(checker.auForm("neighbor's"), "neighbour's");
  assert.equal(checker.auForm('neighbor\u2019s'), 'neighbour\u2019s');
  assert.equal(checker.auForm('color-coded'), 'colour-coded');
  assert.equal(checker.auForm('Color-Coded'), 'Colour-Coded');
});

test('a capitalised American word is offered its Australian form', () => {
  for (const [us, au] of Object.entries({
    Behavior: 'Behaviour', Favorite: 'Favourite', Esophagus: 'Oesophagus', Catalog: 'Catalogue', COLORS: 'COLOURS',
  })) {
    const [issue] = checker.checkText(`${us} matters.`);
    assert.equal(issue.kind, 'spelling');
    assert.equal(issue.suggestions[0], au);
  }
});

test('an ordinary typo is not called American', () => {
  for (const typo of ('yor sorce corse jorney corage flor theer wher hier untill usefull beautifull controled compeled '
    + 'caled sentense absense managable noticable advertize surprize exercize revize prizon theif').split(' ')) {
    assert.equal(checker.auForm(typo), null, `${typo} is a typo, not an American spelling`);
  }
});

test('a typo inside an American spelling still finds the Australian word', () => {
  assert.equal(checker.suggest('organizaton')[0], 'organisation');
  assert.ok(checker.suggest('favorit').slice(0, 2).includes('favourite'));
});

test('Australian words and spellings are accepted', () => {
  for (const word of ('programme programmes program gaol judgment judgement foetus caesarean coeliac encyclopaedia yogurt '
    + 'yoghurt whiskey veranda tradie ensuite rockmelon kindy schnitty eucalypt wellbeing convenor kerb tyre cheque '
    + 'storey artefact cosy upskilling neurodivergent chatbot').split(' ')) {
    assert.equal(checker.verdict(word), 'good', `${word} should be accepted`);
  }
});

test('words derived from a known -ise verb are accepted, invented ones are not', () => {
  for (const word of ['demonisation', 'annualisation', 'strategiser']) assert.equal(checker.verdict(word), 'good', word);
  for (const word of ['revisation', 'exercisation', 'promisation', 'blorpisation']) {
    assert.equal(checker.verdict(word), 'bad', word);
  }
});

test('a personal word beats the American table', () => {
  const local = make();
  assert.equal(local.verdict('groveled'), 'bad');
  local.addPersonal('groveled');
  assert.equal(local.verdict('groveled'), 'good');
});
