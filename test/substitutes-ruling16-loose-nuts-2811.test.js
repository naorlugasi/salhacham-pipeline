import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { findSubstitutes, _setConceptLookup, _setFamilyTree } from '../src/pricing/substitutes.js';
import { compatible, rules, saleForm } from '../src/pricing/substituteRules.js';

/**
 * Owner ruling 16 of the receipt audit (Naor, 28.11.2026, said directly to the orchestrator; receipt-audit-2026-11-20/
 * phase2, step r7-en-ruling11-16-policies): loose nuts or seeds by weight are NOT comparable with a packed bag -
 * ruling 8 (loose and packed stand in for each other, per kilo) covers produce only. A weighed nut line is replaced
 * only by a weighed one. No behaviour change: compatible() already reads the form of sale outside rules.json
 * `formOfSale` (produce) as isWeighted alone, reason 'form-of-sale'. These tests pin it, on a line the chain cannot
 * fill, with a bag of known weight (the one case ruling 8 lets through in produce). Names are the chains' own, from
 * the 19.11 snapshot; the rules are the live rules.json, the concepts' size unit is pinned here.
 */
const NUTS = 'פיצוחים ופירות יבשים';
const CONCEPTS = { walnuts: { id: 'walnuts', sizeUnit: 'g' }, 'almonds-snack': { id: 'almonds-snack', sizeUnit: 'g' }, 'seeds-sunflower': { id: 'seeds-sunflower', sizeUnit: 'g' } };
_setConceptLookup((id) => CONCEPTS[id] ?? null);
_setFamilyTree([]);
test.after(() => { _setConceptLookup(null); _setFamilyTree(null); });

const r = rules();
const g = (value) => ({ value, unit: 'g', count: 1 });
const weighed = (conceptId, name, brand = null) => ({ name, conceptId, category: NUTS, isWeighted: true, size: null, brand });
const bag = (conceptId, name, size, brand = null) => ({ name, conceptId, category: NUTS, isWeighted: false, size, brand });
const missing = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: true, sizeUnit: 'g', purpose: 'missing', ...more });

const PAIRS = [
  ['walnuts', weighed('walnuts', 'אגוז מלך במשקל', 'דין שיווק'), bag('walnuts', 'אגוז מלך 250 גר', g(250)), weighed('walnuts', 'אגוז מלך רבעים שקיל')],
  ['almonds-snack', weighed('almonds-snack', 'שקד טבעי', 'קטיף.'), bag('almonds-snack', 'שקד טבעי 200 גר', g(200), 'זארובי'), weighed('almonds-snack', 'שקד אמריקאי טבעי')],
  ['seeds-sunflower', weighed('seeds-sunflower', 'גרעין שחור קלוי במשק', 'דין שיווק'), bag('seeds-sunflower', 'גרעין שחור קלוי ששון הקולה (150 גרם)', g(150), 'ששון הקולה'), weighed('seeds-sunflower', 'גרעינים שחורים קלויים')],
];

test('ruling 16: nuts and seeds have no form of sale but isWeighted (ruling 8 is produce only)', () => {
  for (const [, loose, packed] of PAIRS) {
    assert.equal(saleForm(loose, [loose.name], r), null, loose.name);
    assert.equal(saleForm(packed, [packed.name], r), null, packed.name);
  }
});

test('ruling 16: a weighed nut or seed line refuses a packed bag of known weight on a missing line, both ways', () => {
  for (const [conceptId, loose, packed] of PAIRS) {
    assert.equal(missing(loose, packed, { qty: 0.198, referencePrice: 59.9, candidatePrice: 14.9 }).reason, 'form-of-sale', `${conceptId}: weighed line, packed bag`);
    assert.equal(missing(packed, loose, { qty: 1, referencePrice: 14.9, candidatePrice: 59.9 }).reason, 'form-of-sale', `${conceptId}: packed line, weighed row`);
  }
});

test('ruling 16: a weighed nut or seed line still takes a weighed row of the same product', () => {
  for (const [conceptId, loose, , otherLoose] of PAIRS) {
    assert.equal(missing(loose, otherLoose, { qty: 0.198, referencePrice: 59.9, candidatePrice: 54.9 }).ok, true, `${conceptId}: ${otherLoose.name}`);
  }
});

test('ruling 16: at a chain that sells walnuts only in bags, the weighed walnut line is offered the weighed row only', () => {
  const p = (id, name, isWeighted, size) => ({ id, gtin: id, name, conceptId: 'walnuts', category: NUTS, size, unit: isWeighted ? 'ק"ג' : "יח'", isWeighted, aliases: [], privateLabelOf: null, brand: null, basePrice: 59.9 });
  const shopper = p('2000000000101', 'אגוז מלך במשקל', true, null);
  const bagged = p('7290000000301', 'אגוז מלך 250 גר', false, g(250));
  const quarters = p('2000000000102', 'אגוז מלך רבעים שקיל', true, null);
  const row = (q, price) => ({ storeItemId: `S_${q.id}`, gtin: q.gtin, code: q.gtin, name: q.name, price, isWeighted: q.isWeighted, unit: q.unit, inStock: true, promotions: [] });
  const args = { product: shopper, qty: 0.198, chainId: 'chain', policy: 'cheapest', purpose: 'missing', referencePrice: 59.9 };
  const onlyBag = new MappingEngine({ products: [shopper, bagged, quarters], catalogs: { chain: { items: [row(bagged, 14.9)] } }, strictGtin: true });
  assert.deepEqual(findSubstitutes({ ...args, mapping: onlyBag }), [], 'the bag is never the weighed line\'s stand-in');
  const both = new MappingEngine({ products: [shopper, bagged, quarters], catalogs: { chain: { items: [row(bagged, 14.9), row(quarters, 54.9)] } }, strictGtin: true });
  assert.deepEqual(findSubstitutes({ ...args, mapping: both }).map((s) => s.product.id), [quarters.id]);
});
