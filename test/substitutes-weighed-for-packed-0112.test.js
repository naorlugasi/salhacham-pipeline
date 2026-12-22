import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { findSubstitutes, _setConceptLookup, _setFamilyTree } from '../src/pricing/substitutes.js';
import { compatible, rules, weighedForPackedStandIn } from '../src/pricing/substituteRules.js';

/**
 * Owner ruling of 1.12.2026 (Naor, in the QA session, on the Victory salmon case: asked whether to offer the weighed
 * fillet for a packed line, "כן, להציע"). The reverse of ruling 20's trays: a PACKED meat, poultry or fish line the chain
 * cannot fill, at a chain that sells the same product only by weight, is offered the weighed row - per kilo for the
 * grams of the shopper's packs, caveat 'other-form-of-sale', confirmOnly - and only when no packed row answers it
 * (rules.json formOfSale.weighedForPacked). Same concept only (fresh and frozen are separate concepts). Names and
 * prices are the chains' own (7296073755104 the shopper's 500 g pack; Victory 7290000644783 at 89.90/kg).
 */
const MEAT = 'בשר ועוף';
const CONCEPTS = {
  'salmon-portions-frozen': { id: 'salmon-portions-frozen', sizeUnit: 'g', category: MEAT },
  'salmon-portions': { id: 'salmon-portions', sizeUnit: 'g', category: MEAT },
  walnuts: { id: 'walnuts', sizeUnit: 'g', category: 'פיצוחים ופירות יבשים' },
};
_setConceptLookup((id) => CONCEPTS[id] ?? null);
_setFamilyTree([]);
test.after(() => { _setConceptLookup(null); _setFamilyTree(null); });

const r = rules();
const g = (value) => ({ value, unit: 'g', count: 1 });
const product = (id, name, conceptId, size, more = {}) => ({ id, gtin: id, name, conceptId, category: MEAT, size, unit: more.isWeighted ? 'ק"ג' : "יח'", isWeighted: false, aliases: [], privateLabelOf: null, brand: null, ...more });
const PACK = product('7296073755104', 'נתחי פילה סלמון ע.ע קפוא', 'salmon-portions-frozen', g(500), { basePrice: 49.9 });
const WEIGHED = product('7290000644783', 'דגי תנובה נתחי פילה סלמון קפוא', 'salmon-portions-frozen', null, { isWeighted: true });
const judge = (shopper, candidate, more = {}) => compatible({ product: shopper, candidate, requireSize: true, sizeUnit: 'g', referencePrice: 49.9, candidatePrice: 89.9, candidateName: candidate.name, purpose: 'missing', qty: 1, ...more }, r);

test('a packed frozen salmon line takes the weighed frozen fillet: per kilo, other form of sale, confirmOnly', () => {
  assert.equal(weighedForPackedStandIn(PACK, WEIGHED, r), true);
  assert.deepEqual(judge(PACK, WEIGHED), { ok: true, caveats: ['other-form-of-sale'], confirmOnly: true, packs: 0.5, weighedFallback: true }, 'one 500 g pack is 0.5 kg of the weighed row');
  assert.equal(judge(PACK, WEIGHED, { qty: 2 }).packs, 1, 'two packs, one kilo');
});

test('nothing else is relaxed - a cheaper offer, an unsized pack, fresh for frozen, a dearer kilo, other departments', () => {
  assert.equal(judge(PACK, WEIGHED, { purpose: 'cheaper' }).reason, 'form-of-sale', 'a cheaper offer stays the same form of sale');
  assert.equal(judge({ ...PACK, size: null }, WEIGHED).reason, 'form-of-sale', 'a pack of unknown weight cannot be priced per kilo');
  // (fresh is not frozen: until 22.12.2026 refused outright; since then - main session under Naor's 6.12 rulings, rules.json
  // stateTwins.withFormOfSale - the twin with the other form of sale is the one allowed pair, a confirm-only fallback
  // carrying both caveats, never a plain stand-in)
  const twin = judge(PACK, { ...WEIGHED, conceptId: 'salmon-portions', name: 'נתחי פילה סלמון טרי' });
  assert.deepEqual([twin.ok, [...twin.caveats].sort(), twin.confirmOnly, twin.stateFallback], [true, ['fresh-not-frozen', 'other-form-of-sale'], true, true], 'fresh for frozen only as the confirm-only twin');
  assert.equal(judge(PACK, WEIGHED, { candidatePrice: 200 }).reason, 'price-band', '200/kg against 99.80/kg');
  const NUTS = 'פיצוחים ופירות יבשים';
  assert.equal(judge({ ...PACK, conceptId: 'walnuts', category: NUTS, name: 'אגוז מלך 250 גר', size: g(250) }, { ...WEIGHED, conceptId: 'walnuts', category: NUTS, name: 'אגוז מלך במשקל' }, { referencePrice: 14.9, candidatePrice: 59.9 }).reason, 'form-of-sale', 'nuts: a packed line is not offered the weighed row (not ruled)');
});

test('packed first - the weighed fillet is offered only at a chain with no packed frozen salmon', () => {
  const otherPack = product('7290000000777', 'נתחי סלמון קפואים 400 גרם', 'salmon-portions-frozen', g(400));
  const row = (q, price) => ({ storeItemId: `S_${q.id}`, gtin: q.gtin, code: q.gtin, name: q.name, price, isWeighted: q.isWeighted, unit: q.unit, inStock: true, promotions: [] });
  const args = { product: PACK, qty: 1, chainId: 'victory', policy: 'cheapest', purpose: 'missing', referencePrice: 49.9 };
  const onlyWeighed = new MappingEngine({ products: [PACK, WEIGHED, otherPack], catalogs: { victory: { items: [row(WEIGHED, 89.9)] } }, strictGtin: true });
  assert.deepEqual(findSubstitutes({ ...args, mapping: onlyWeighed }).map((s) => [s.product.id, s.caveats, s.confirmOnly, s.lineTotal]), [[WEIGHED.id, ['other-form-of-sale'], true, 44.95]]);
  const both = new MappingEngine({ products: [PACK, WEIGHED, otherPack], catalogs: { victory: { items: [row(WEIGHED, 89.9), row(otherPack, 39.9)] } }, strictGtin: true });
  assert.deepEqual(findSubstitutes({ ...args, mapping: both }).map((s) => s.product.id), [otherPack.id]);
});

test('guard: a weighed row is offered only when its own product is of the concept it answers (products track, 1.12.2026)', () => {
  const TURKEY = 'turkey-breast';
  CONCEPTS[TURKEY] = { id: TURKEY, sizeUnit: 'g', category: MEAT };
  CONCEPTS['pastrami-turkey'] = { id: 'pastrami-turkey', sizeUnit: 'g', category: 'נקניקים' };
  const pack = product('7290000000888', 'חזה הודו 500 גרם', TURKEY, g(500), { basePrice: 34.9 });
  // the weighed turkey-breast product of the chain resolves, through its concept, to a weighed barcoded row whose own
  // product is pastrami ('חזה הודו גולן' sold by weight) - that is no turkey breast
  const weighedBreast = product('victory:900001', 'חזה הודו במשקל', TURKEY, null, { gtin: null, isWeighted: true });
  const pastrami = product('7290000000999', 'חזה הודו גולן', 'pastrami-turkey', null, { isWeighted: true, category: 'נקניקים' });
  const row = (q, price, conceptId) => ({ storeItemId: `S_${q.id}`, gtin: q.gtin, code: q.gtin ?? q.id, name: q.name, price, isWeighted: true, unit: 'ק"ג', inStock: true, promotions: [], conceptId });
  const args = { product: pack, qty: 1, chainId: 'victory', policy: 'cheapest', purpose: 'missing', referencePrice: 34.9 };
  const wrong = new MappingEngine({ products: [pack, weighedBreast, pastrami], catalogs: { victory: { items: [row(pastrami, 69.9, TURKEY)] } }, strictGtin: true });
  assert.deepEqual(findSubstitutes({ ...args, mapping: wrong }), [], 'a pastrami row is never offered for turkey breast');
  const right = new MappingEngine({ products: [pack, weighedBreast], catalogs: { victory: { items: [row({ ...weighedBreast, gtin: null }, 69.9, TURKEY)] } }, strictGtin: true });
  assert.deepEqual(findSubstitutes({ ...args, mapping: right }).map((s) => [s.product.id, s.caveats, s.confirmOnly]), [[weighedBreast.id, ['other-form-of-sale'], true]]);
});

test('guard: the barcode\'s product decides over the row\'s concept tag (backend, 1.12.2026: 7290000652832)', () => {
  const pair = product('7290000652832', 'זוג סלמון קפוא ללא עור 100% דג- תנובה', 'salmon-portions-frozen', null, { isWeighted: true });
  const item = { storeItemId: 'S_pair', gtin: pair.gtin, code: pair.gtin, name: pair.name, price: 89.9, isWeighted: true, unit: 'ק"ג', inStock: true, promotions: [], conceptId: 'salmon-frozen' };
  const mapping = new MappingEngine({ products: [PACK, pair], catalogs: { victory: { items: [item] } }, strictGtin: true });
  assert.deepEqual(findSubstitutes({ product: PACK, qty: 1, chainId: 'victory', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: 49.9 }).map((s) => s.product.id), [pair.id]);
});
