import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { loadConcepts, assignConcept, matchingConcepts } from '../src/catalog/concepts.js';
import { conceptVote, yieldToStatedKind } from '../scripts/build-products.mjs';
import { compatible, variantSignature, rules } from '../src/pricing/substituteRules.js';

/**
 * 6.12.2026 - two rulings of Naor on QA's question cards, as whole-family rounds.
 * (1) "תירס זה לא תחליף, נגיסי עוף זה כן": a corn / vegetarian schnitzel or nugget never shares a concept or a kind
 * with a chicken one - corn with no word of chicken is never a chicken concept, and a schnitzel that states both
 * ("שניצל עוף ותירס") is chicken of the kind corn. Mini chicken schnitzels (fingers, minis, nuggets, schnitzelonim,
 * crispy sticks) are one concept, chicken-nuggets, so they stand in for one another; the vegetarian minis are
 * veggie-nuggets. (2) A barista / "לקפה" milk is its own kind (pipeline's kinds); here only the membership:
 * "משקה חלב לקפה" is a milk drink, a coffee-flavoured one is not. Names are the chains' own.
 */
const concepts = loadConcepts();
const r = rules();
const notAForm = JSON.parse(readFileSync(new URL('../config/substitutes/rules.json', import.meta.url), 'utf8')).form._notAForm;
const is = (name, id) => assert.equal(assignConcept(name, concepts), id, `${name} -> ${id}`);
const isNot = (name, id) => assert.ok(!matchingConcepts(name, concepts).some((c) => c.id === id), `${name} is not ${id}`);
const vote = (...names) => {
  const v = conceptVote(names.map((name) => ({ name, brand: null })), concepts);
  return v.winner ? yieldToStatedKind(v.winner, v.stated, concepts, v.against) : null;
};
const item = (conceptId, name, category = 'בשר ועוף') => ({ name, conceptId, category, isWeighted: false, size: { value: 600, unit: 'g', count: 1 }, brand: 'x' });
const ok = (a, b) => ['missing', 'cheaper'].every((purpose) => compatible({ product: a, candidate: b, requireSize: false, purpose }).ok);
const CHICKEN = ['schnitzel-chicken', 'schnitzel-chicken-frozen', 'chicken-nuggets', 'chicken-nugget-shapes'];

test('corn and vegetarian schnitzels and nuggets are never a chicken concept', () => {
  for (const name of ['שניצל תירס 750 גרם', 'שניצל תירס טבעול 1 ק"ג', 'נגיסי תירס רמי לוי 750 גרם', 'נאגטס תירס זוגלובק 1 ק"ג', 'קריספי סטיקס תירס', 'שניצלוני תירס צמחוני 650',
    'שניצל צמחי 400 גרם', 'שניצל טופו 300 גרם', 'נאגטס מן הצומח 300 גרם', 'נגיסים צמחוניים 500 גרם']) {
    for (const id of CHICKEN) isNot(name, id);
  }
  for (const name of ['שניצל תירס 750 גרם', 'שניצל תירס טבעול 1 ק"ג']) is(name, 'schnitzel-corn');
  for (const name of ['שניצל צמחי 400 גרם', 'שניצל טופו 300 גרם']) is(name, 'schnitzel-veggie');
  for (const name of ['נגיסי תירס רמי לוי 750 גרם', 'נאגטס תירס זוגלובק 1 ק"ג', 'קריספי סטיקס תירס', 'שניצלוני תירס צמחוני 650', 'נאגטס מן הצומח 300 גרם', 'נגיסים צמחוניים 500 גרם']) is(name, 'veggie-nuggets');
  // a frozen 1 kg "חטיפי תירס" that another chain calls corn nuggets is the nuggets, not a snack bag
  assert.equal(vote('חטיפי תירס זוגלובק 1 ק"ג', 'נאגטס תירס זוגלובק 1 ק"ג'), 'veggie-nuggets');
  is('חטיף תירס גבינה 60 גרם', 'corn-snack-cheese');
});

test('a schnitzel that states chicken and corn is chicken, of the kind corn - no stand-in for the plain one in either direction', () => {
  is('שניצל עוף ותירס 700 גרם', 'schnitzel-chicken');
  isNot('שניצל עוף ותירס 700 גרם', 'schnitzel-corn');
  assert.ok(variantSignature('שניצל עוף ותירס 700 גרם', r, 'schnitzel-chicken').includes('kind:corn'));
  const plain = item('schnitzel-chicken', 'שניצל עוף 700 גרם');
  const corn = item('schnitzel-chicken', 'שניצל עוף ותירס 700 גרם');
  assert.equal(ok(plain, corn), false);
  assert.equal(ok(corn, plain), false);
});

test('mini chicken schnitzels are one concept with the nuggets and stand in for one another', () => {
  for (const name of ['נגיסי עוף 600 גרם', 'שניצלונים עוף טוב 600 גרם', 'אצבעות שניצל עוף 600 גרם', 'מיני שניצל עוף 700 גרם', 'שניצל עוף מיני 700 גרם', 'נאגטס עוף 500 גרם',
    'מקלוני שניצל שומשום 600 גרם', 'נשנושי שניצל 500 גרם']) is(name, 'chicken-nuggets');
  // the full schnitzel stays
  for (const name of ['שניצל עוף 700 גרם', 'שניצל עוף דק 1 ק"ג']) is(name, 'schnitzel-chicken');
  const nuggets = item('chicken-nuggets', 'נגיסי עוף 600 גרם');
  for (const name of ['אצבעות שניצל עוף 600 גרם', 'מיני שניצל עוף 600 גרם', 'שניצלונים עוף 600 גרם']) {
    const mini = item('chicken-nuggets', name);
    assert.equal(ok(mini, nuggets), true, `${name} -> nuggets`);
    assert.equal(ok(nuggets, mini), true, `nuggets -> ${name}`);
  }
  // "אצבעות" is the finger shape here, not the wafer form
  for (const id of ['chicken-nuggets', 'veggie-nuggets', 'schnitzel-chicken', 'schnitzel-chicken-frozen']) assert.ok(notAForm[id].includes('wafer'), id);
});

test('chicken nuggets and vegetarian nuggets are different concepts in different families; inside the vegetarian ones the base is the kind', () => {
  const byId = new Map(concepts.map((c) => [c.id, c]));
  assert.equal(byId.get('veggie-nuggets').category, 'טבעוני');
  assert.equal(byId.get('chicken-nuggets').category, 'בשר ועוף');
  assert.ok(variantSignature('נאגטס תירס 500 גרם', r, 'veggie-nuggets').includes('kind:corn'));
  assert.ok(variantSignature('נאגטס טופו 300 גרם', r, 'veggie-nuggets').includes('kind:tofu'));
  assert.ok(variantSignature('שניצל טופו 300 גרם', r, 'schnitzel-veggie').includes('kind:tofu'));
  const corn = item('veggie-nuggets', 'נאגטס תירס 500 גרם', 'טבעוני');
  const tofu = item('veggie-nuggets', 'נאגטס טופו 500 גרם', 'טבעוני');
  assert.equal(ok(corn, tofu), false);
  assert.equal(ok(item('chicken-nuggets', 'נגיסי עוף 600 גרם'), corn), false);
  assert.equal(ok(corn, item('chicken-nuggets', 'נגיסי עוף 600 גרם')), false);
  assert.equal(ok(item('schnitzel-chicken', 'שניצל עוף 700 גרם'), item('schnitzel-corn', 'שניצל תירס 700 גרם', 'טבעוני')), false);
});

test('smoked tofu does not claim a tofu schnitzel or tofu nuggets; a filled potato bite is not a chicken nugget', () => {
  for (const name of ['שניצל טופו 300 גרם', 'נאגטס טופו 300 גרם']) isNot(name, 'tofu-smoked');
  isNot('שניצלונים תפו"א במילוי בשר', 'chicken-nuggets');
});

test('milk for coffee: "משקה חלב לקפה" is a milk drink of the kind barista; a coffee-flavoured milk drink is not that concept', () => {
  assert.ok(matchingConcepts('משקה חלב לקפה 1 ליטר', concepts).some((c) => c.id === 'milk-drink-flavored'));
  isNot('משקה חלב בטעם קפה 250 מל', 'milk-drink-flavored');
  assert.ok(variantSignature('משקה חלב לקפה 1 ליטר', r, 'milk-drink-flavored').includes('kind:barista'));
  for (const [id, name] of [['oat-milk-drink', 'משקה שיבולת שועל בריסטה 1 ליטר'], ['soy-milk-drink', 'משקה סויה בריסטה 1 ליטר'], ['almond-milk', 'משקה שקדים בריסטה 1 ליטר']]) {
    assert.ok(variantSignature(name, r, id).includes('kind:barista'), name);
    const plain = { ...item(id, name.replace(' בריסטה', ''), 'חלב וביצים'), size: { value: 1000, unit: 'ml', count: 1 } };
    const barista = { ...item(id, name, 'חלב וביצים'), size: { value: 1000, unit: 'ml', count: 1 } };
    assert.equal(ok(plain, barista), false, `${id} plain -> barista`);
    assert.equal(ok(barista, plain), false, `${id} barista -> plain`);
  }
});
