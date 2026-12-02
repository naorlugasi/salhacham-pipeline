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
 *
 * Amended by Naor 1.12.2026 ("בעניין אגוזי המלך וכדומה במידה ואין שקול אפשר להציע שקית", R1 walnuts, COMPARE-27): the
 * weighed line still takes a weighed row first; only when the chain has no weighed stand-in is a packed bag of known
 * weight offered - per kilo, 'other-form-of-sale', confirmOnly (rules.json formOfSale.bags). A packed line is still
 * not offered a weighed row (not ruled), a cheaper offer stays the same form of sale, an unsized bag stays refused.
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

test('ruling 16 amended: a weighed nut or seed line may take a packed bag of known weight on a missing line - the other way is not ruled', () => {
  for (const [conceptId, loose, packed] of PAIRS) {
    const verdict = missing(loose, packed, { qty: 0.198, referencePrice: 59.9, candidatePrice: 14.9 });
    assert.deepEqual([verdict.ok, verdict.caveats, verdict.confirmOnly, verdict.bagFallback], [true, ['other-form-of-sale'], true, true], `${conceptId}: weighed line, packed bag`);
    assert.equal(missing(packed, loose, { qty: 1, referencePrice: 14.9, candidatePrice: 59.9 }).reason, 'form-of-sale', `${conceptId}: packed line, weighed row`);
    assert.equal(missing(loose, packed, { qty: 0.198, referencePrice: 59.9, candidatePrice: 14.9, purpose: 'cheaper' }).reason, 'form-of-sale', `${conceptId}: a cheaper offer stays the same form`);
    assert.equal(missing(loose, { ...packed, size: null }, { qty: 0.198, referencePrice: 59.9, candidatePrice: 14.9 }).reason, 'form-of-sale', `${conceptId}: an unsized bag cannot be compared per kilo`);
  }
});

test('ruling 16 amended: the bag is compared per kilo - a bag far dearer per kilo is refused', () => {
  const [, loose, packed] = PAIRS[0];
  assert.equal(missing(loose, packed, { qty: 0.198, referencePrice: 59.9, candidatePrice: 40 }).reason, 'price-band', '160/kg against 59.90/kg');
});

test('ruling 16: a weighed nut or seed line still takes a weighed row of the same product', () => {
  for (const [conceptId, loose, , otherLoose] of PAIRS) {
    assert.equal(missing(loose, otherLoose, { qty: 0.198, referencePrice: 59.9, candidatePrice: 54.9 }).ok, true, `${conceptId}: ${otherLoose.name}`);
  }
});

test('ruling 16 amended: weighed first - the bag is offered only at a chain with no weighed walnut row', () => {
  const p = (id, name, isWeighted, size) => ({ id, gtin: id, name, conceptId: 'walnuts', category: NUTS, size, unit: isWeighted ? 'ק"ג' : "יח'", isWeighted, aliases: [], privateLabelOf: null, brand: null, basePrice: 59.9 });
  const shopper = p('2000000000101', 'אגוז מלך במשקל', true, null);
  const bagged = p('7290000000301', 'אגוז מלך 250 גר', false, g(250));
  const quarters = p('2000000000102', 'אגוז מלך רבעים שקיל', true, null);
  const row = (q, price) => ({ storeItemId: `S_${q.id}`, gtin: q.gtin, code: q.gtin, name: q.name, price, isWeighted: q.isWeighted, unit: q.unit, inStock: true, promotions: [] });
  const args = { product: shopper, qty: 0.198, chainId: 'chain', policy: 'cheapest', purpose: 'missing', referencePrice: 59.9 };
  const onlyBag = new MappingEngine({ products: [shopper, bagged, quarters], catalogs: { chain: { items: [row(bagged, 14.9)] } }, strictGtin: true });
  assert.deepEqual(findSubstitutes({ ...args, mapping: onlyBag }).map((s) => [s.product.id, s.caveats, s.confirmOnly, s.packs]), [[bagged.id, ['other-form-of-sale'], true, 1]], 'no weighed row: the bag, confirmed by the shopper');
  const both = new MappingEngine({ products: [shopper, bagged, quarters], catalogs: { chain: { items: [row(bagged, 14.9), row(quarters, 54.9)] } }, strictGtin: true });
  assert.deepEqual(findSubstitutes({ ...args, mapping: both }).map((s) => s.product.id), [quarters.id]);
});

test('Naor 2.12.2026 ("כן, זולה לתשלום"): weighed against packed, the bag cheaper to pay leads when within 5% per kilo (Carrefour walnuts)', () => {
  const p = (id, name, isWeighted, size) => ({ id, gtin: id, name, conceptId: 'walnuts', category: NUTS, size, unit: isWeighted ? 'ק"ג' : "יח'", isWeighted, aliases: [], privateLabelOf: null, brand: null, basePrice: 89.9 });
  const shopper = p('2000000000101', 'אגוז מלך במשקל', true, null);
  const small = p('7290000000311', 'אגוז מלך 200 גרם', false, g(200));
  const big = p('7290000000312', 'אגוז מלך 280 גרם', false, g(280));
  const far = p('7290000000313', 'אגוז מלך 100 גרם', false, g(100));
  const row = (q, price) => ({ storeItemId: `S_${q.id}`, gtin: q.gtin, code: q.gtin, name: q.name, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [] });
  const args = { product: shopper, qty: 0.198, chainId: 'carrefour', policy: 'cheapest', purpose: 'missing', referencePrice: 89.9 };
  const mapping = new MappingEngine({ products: [shopper, small, big], catalogs: { carrefour: { items: [row(small, 17.2), row(big, 24)] } }, strictGtin: true });
  // 280 g at 24 is 85.7/kg, 200 g at 17.20 is 86.0/kg: within 5%, the 200 g pays less for 198 g and leads
  assert.deepEqual(findSubstitutes({ ...args, mapping }).map((s) => s.product.id), [small.id, big.id]);
  // outside 5% per kilo the per-kilo order stands: 100 g at 10 is 100/kg
  const wide = new MappingEngine({ products: [shopper, far, big], catalogs: { carrefour: { items: [row(far, 10), row(big, 24)] } }, strictGtin: true });
  assert.deepEqual(findSubstitutes({ ...args, mapping: wide }).map((s) => s.product.id), [big.id, far.id]);
});
