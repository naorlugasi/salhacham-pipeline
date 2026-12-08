import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts, assignConcept, matchingConcepts } from '../src/catalog/concepts.js';
import { conceptVote, yieldToStatedKind } from '../scripts/build-products.mjs';
import { compatible, variantSignature, rules } from '../src/pricing/substituteRules.js';

/**
 * 8.12.2026 - QA round 4, issue 5: a name that says "פרנה" is a frena, whatever shape (rolls, bites, a pack) or
 * flavour (garlic, onion, za'atar) the name adds. The shape is a size, the flavour a kind. Before, frena rolls sat in
 * bread-rolls, garlic frena in garlic, and a chain with only the rolls answered a 550 g frena with rye bread.
 * Every name is a real chain name of the 8.12 catalogs.
 */
const concepts = loadConcepts();
const is = (name, id) => assert.equal(assignConcept(name, concepts), id, `${name} -> ${id}`);
const isNot = (name, id) => assert.ok(!matchingConcepts(name, concepts).some((c) => c.id === id), `${name} is not ${id}`);
const vote = (...names) => {
  const v = conceptVote(names.map((name) => ({ name, brand: null })), concepts);
  return v.winner ? yieldToStatedKind(v.winner, v.stated, concepts, v.against) : null;
};
const item = (name, size) => ({ name, conceptId: 'bread-frena', category: 'מאפים ולחם', isWeighted: false, size, brand: null });

test('frena in any shape is a frena: rolls, bites, packs, "in the Moroccan style"', () => {
  for (const name of ["מארז לחמניות פרנה 4 יח'", "מארז לחמניות פרנה ביס 10 יח'", 'פרנה בייקרי- אובלי125*4ג', 'עשיריית פרנה ביס פרנה ביקריי', 'מארז 4לחמניות פרנה',
    'לחם פרינה  מארז 4יח', 'מארז 4 יח מאפה בסגנון  מרוקאי- פרנה', 'פרנה 550 גר', 'מיני פרנה עשיריה']) is(name, 'bread-frena');
  for (const name of ["מארז לחמניות פרנה 4 יח'", 'לחמניה פרנה 4 יחידות']) isNot(name, 'bread-rolls');
  assert.equal(vote("מארז פרנה 150גר'*4 י", 'לחמניה פרנה 4 יחידות', 'לחם פרינה  מארז 4יח', 'מארז 4לחמניות פרנה'), 'bread-frena');
  // near misses: plain rolls stay rolls, a perfume is not a bread
  is('לחמניות המבורגר 6 יח', 'bread-rolls');
  isNot('פרנהייט א.ד.ט לגבר 100מל', 'bread-frena');
});

test('a flavour never pulls a frena into a vegetable or a spice; it is a kind of frena', () => {
  for (const name of ['פרנה שום', 'פרנה שום מארז 3 יח', 'פרנה בצל מארז 3 יח', 'פרנה זעתר מארז 3 יח', 'פרנה בטעמים']) is(name, 'bread-frena');
  for (const [name, id] of [['פרנה שום', 'garlic'], ['פרנה בצל מארז 3 יח', 'onion-yellow'], ['פרנה זעתר מארז 3 יח', 'za-atar']]) isNot(name, id);
  assert.ok(variantSignature('פרנה שום', rules(), 'bread-frena').includes('kind:garlic'));
  assert.ok(variantSignature('פרנה בצל מארז 3 יח', rules(), 'bread-frena').includes('kind:onion'));
  const plain = item('פרנה 550 גר', { value: 550, unit: 'g', count: 1 });
  assert.equal(compatible({ product: plain, candidate: item('פרנה שום', { value: 550, unit: 'g', count: 1 }), requireSize: false, purpose: 'missing' }).ok, false);
});

test('frena rolls stand in for a 550 g loaf as another size (Naor to QA 8.12.2026: yes, with the shopper\'s confirmation)', () => {
  const loaf = item('פרנה 550 גר', { value: 550, unit: 'g', count: 1 });
  for (const [name, size] of [['פרנה בייקרי- אובלי125*4ג', { value: 125, unit: 'g', count: 4 }], ["מארז לחמניות פרנה ביס 10 יח'", { value: 35, unit: 'g', count: 10 }]]) {
    const missing = compatible({ product: loaf, candidate: item(name, size), requireSize: true, purpose: 'missing' });
    assert.equal(missing.ok, true, name);
    assert.ok(missing.caveats.includes('other-size'), name);
    const cheaper = compatible({ product: loaf, candidate: item(name, size), requireSize: true, purpose: 'cheaper' });
    assert.equal(cheaper.confirmOnly, true, name);
  }
});

test('a challah roll is a roll (the sweet kind), not a tie that leaves it with no concept', () => {
  for (const name of ['לחמניית חלה מתוקה', 'מארז 4 לחמניית חלה', 'לחמניות חלה עם שומשו']) is(name, 'bread-rolls');
  assert.ok(variantSignature('לחמניית חלה מתוקה', rules(), 'bread-rolls').includes('kind:sweet'));
  is('חלה מתוקה 500 גרם', 'challah');
});
