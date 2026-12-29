/* Correct English that a careless rule would flag, and input that a careless
 * regex would hang on. A wrong correction costs more trust than a missed one,
 * so a new rule must keep every sentence here quiet. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SpellSquid } from '../../src/core/checker.js';
import { CONTEXT_RULES } from '../../src/core/context.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const source = (name) => readFileSync(join(root, 'dict', name), 'utf8');
const make = () => SpellSquid.fromText({
  aff: source('en_AU.aff'),
  dic: source('en_AU.dic'),
  supplement: source('supplement.txt'),
  variants: source('au-variants.txt'),
});
const checker = make();
const flags = (text) => checker.checkText(text).map((i) => `${i.kind}:${i.word}→${i.suggestions[0]}`);

const CORRECT = [
  'We felt better. Then we left.',
  'If you feel better then go home.',
  'See you later then.',
  'Take vitamin A. Apples are good.',
  'I got an A in maths.',
  'Plan A is good.',
  'A is for apple.',
  'Bring your A game.',
  'Add a herb to the pot.',
  'It is a usable tool with an uninteresting name.',
  'The factors that affect me.',
  'How does this affect me?',
  'People that lose weight.',
  'I would rather lose.',
  "The screw isn't loose.",
  'Theory and practice of law.',
  'A return to practice.',
  'Bring a passport and licence.',
  'Give me access to licence details.',
  'Their need is great.',
  'Their used car broke.',
  'Its very nature is odd.',
  'Its very nature.',
  'Its very good service won awards.',
  'Its most popular feature.',
  'Its many users.',
  'Read your welcome pack.',
  'You could of course wait.',
  'As is his wont.',
  'He is wont to wander.',
  'Let her advise you.',
  'Listen to advice.',
  'The weather or the traffic.',
  'I suppose to some it matters.',
  'Use the metric system, i.e. this one.',
  'Well... maybe not.',
  "It's time to renew my rego's plates.",
  'A webmail-based tool.',
  'Open the U.S. office.',
  "'Tis the season.",
  'This tires me quickly.',
  'Let her tire herself out.',
  'They never tire of it.',
  'The curb on spending worked.',
  'Curb your enthusiasm.',
  'Please check the report.',
  'Write a check for null values.',
  'A quick check by the team.',
  'I will check in later.',
  'Smart meters were installed.',
  'The parking meter is broken.',
  'A gas meter reading.',
  'A two-story arc.',
  'Every story has an end.',
  'It appealed to many people.',
  'The plan is to slow down.',
  'It is subject to much debate.',
  'The aim is to big up the team.',
  'They were going home.',
  'Show them where to go.',
  'The place where we met.',
  'The lead singer left.',
  'She has lead paint at home.',
  'He has past convictions.',
  'He passed half of them.',
  'We went home and they went out.',
  'They live apart.',
  'Everyday life is busy.',
  'I use it for the everyday.',
  'A bare wall with a painting.',
  'Peak hour traffic is bad.',
  'The peak of the mountain.',
  'The reign of the king.',
  'We saw a wreck.',
  'I have a say in it.',
  'Intensive care is full.',
  'All intensive courses are full.',
  'The school principal spoke.',
  'The car was stationary.',
  'A quiet street.',
  'It was quiet all day.',
  'A women-only gym.',
  'The way to many hearts is food.',
  'It is the best way to early retirement.',
  'It is a long way to big cities.',
  'The first half passed quickly.',
  'It has been quiet a few days.',
  'There was a reduction in principal.',
  'We were worlds apart of course.',
  'The sample was lead by weight.',
  'The old tire easily.',
  'My back tires quickly.',
  'The keys they have went missing.',
  'The meters away from the road are old.',
  'It is not wrong per se.',
  'The women who came.',
  'The rope was payed out slowly.',
  'The program and the programme are both fine.',
  'He was sent to gaol after the judgment.',
];

test('correct English is left alone', () => {
  for (const text of CORRECT) assert.deepEqual(flags(text), [], text);
});

test('real mistakes the dictionary cannot see are caught', () => {
  const cases = {
    'You could of told me.': 'context:of→have',
    'Your a star.': "context:Your→You're",
    'your welcome to stay': "context:your→you're",
    'Its very good.': "context:Its→It's",
    'Whose been here?': "context:Whose→Who's",
    'I am suppose to go.': 'context:suppose→supposed',
    'I wont go.': "context:wont→won't",
    'I cant go.': "context:cant→can't",
    'She can’t breath.': 'context:breath→breathe',
    'Thanks for the good advise.': 'context:advise→advice',
    'Ask weather or not it rains.': 'context:weather→whether',
    'It’s own fault.': 'context:It’s→Its',
    'I won’t loose it.': 'context:loose→lose',
    'I have a flat tire.': 'context:tire→tyre',
    'We need four tires.': 'context:tires→tyres',
    'He parked by the curb.': 'context:curb→kerb',
    'I paid by check.': 'context:check→cheque',
    'I cashed the check today.': 'context:check→cheque',
    'It is ten meters long.': 'context:meters→metres',
    'Fifty square meters.': 'context:meters→metres',
    'A two-story house.': 'context:two-story→two-storey',
    'There are way to many.': 'context:to→too',
    'He came at half passed three.': 'context:passed→past',
    'It is to late.': 'context:to→too',
    'Were is the file?': 'context:Were→Where',
    'They where going home.': 'context:where→were',
    'It has lead to delays.': 'context:lead→led',
    'He has past away.': 'context:past→passed',
    'I should have went home.': 'context:went→gone',
    'She is apart of the team.': 'context:apart→a part',
    'I walk everyday.': 'context:everyday→every day',
    'Please bare with me.': 'context:bare→bear',
    'That peaked my interest.': 'context:peaked→piqued',
    'A sneak peak.': 'context:peak→peek',
    'It is not wrong per say.': 'context:say→se',
    'For all intensive purposes it works.': 'context:intensive→intents and',
    'I agree in principal.': 'context:principal→principle',
    'She is a women.': 'context:women→woman',
    'I payed the bill.': 'context:payed→paid',
    'We are loosing money.': 'context:loosing→losing',
  };
  for (const [text, want] of Object.entries(cases)) assert.deepEqual(flags(text), [want], text);
});

test('a rule never offers a word the checker then flags', () => {
  for (const { word, replacement } of CONTEXT_RULES) {
    for (const part of replacement.split(' ')) {
      assert.ok(['good', 'skip'].includes(checker.verdict(part)), `${word} offers ${replacement}`);
    }
  }
});

test('suggestions cover apostrophes, joined words, sounds and names', () => {
  const cases = {
    dont: "don't", didnt: "didn't", im: "I'm", ive: "I've", youre: "you're", Dont: "Don't",
    alot: 'a lot', infact: 'in fact', thankyou: 'thank you', aswell: 'as well',
    fone: 'phone', enuff: 'enough', nite: 'night', definatly: 'definitely',
    london: 'London', austraila: 'Australia', monday: 'Monday',
  };
  for (const [typo, want] of Object.entries(cases)) {
    const list = checker.suggest(typo);
    assert.ok(list.slice(0, 2).includes(want), `${typo} should offer ${want} near the top, got [${list.join(', ')}]`);
  }
});

test('a suggestion is never itself flagged', () => {
  for (const typo of ['sydny', 'londn', 'austraila', 'recieve', 'color', 'alot', 'Recieve']) {
    for (const suggestion of checker.suggest(typo)) {
      for (const word of suggestion.split(' ')) {
        assert.ok(['good', 'skip'].includes(checker.verdict(word)), `${typo} offered ${suggestion}`);
      }
    }
  }
});

test('removing a personal word never removes a dictionary word', () => {
  const local = make();
  local.addPersonal('world');
  local.removePersonal('world');
  assert.equal(local.verdict('world'), 'good');
  local.addPersonal('Blorp');
  local.removePersonal('blorp');
  assert.equal(local.verdict('Blorp'), 'unknown');
});

test('a personal list that is not a list is ignored', () => {
  const local = make();
  local.setPersonal('nonsense');
  local.setPersonal(undefined);
  assert.deepEqual(local.personalWords, []);
});

test('pathological input stays linear', () => {
  const inputs = {
    'unbroken string': 'ab1'.repeat(60000),
    hyphens: '-'.repeat(100000),
    'one long word': `A${'b'.repeat(100000)}`,
    'at signs': 'a@'.repeat(50000),
    'long prose': 'This is a good sentence about the colour scheme. '.repeat(6400),
    whitespace: `word.${' '.repeat(100000)}word`,
  };
  // A freeze takes minutes, so a slow CI runner can have a wider margin.
  const budget = process.env.CI ? 6000 : 1500;
  for (const [name, text] of Object.entries(inputs)) {
    const started = performance.now();
    checker.checkText(text);
    const elapsed = performance.now() - started;
    assert.ok(elapsed < budget, `${name} took ${elapsed.toFixed(0)}ms`);
  }
});
