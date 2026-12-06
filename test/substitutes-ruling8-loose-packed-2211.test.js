import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { findSubstitutes, _setConceptLookup, _setFamilyTree } from '../src/pricing/substitutes.js';
import { compatible, rules, saleForm, gramsOf, weightEquivalent } from '../src/pricing/substituteRules.js';

/**
 * Ruling 8 of the receipt audit, engine part (Naor, 22.11.2026, "כן, כולן"; receipt-audit-2026-11-20/phase2, step
 * r2-en-loose-packed): loose (weighed) and packed forms of the same produce stand in for each other, with the price
 * compared per kilo and a visible caveat ('other-form-of-sale'). Produce only (rules.json `formOfSale`); the same form
 * is the default and the other form a stand-in for a line the chain cannot fill, inside the concept. Names, sizes and
 * prices are the chains' own, from the 19.11 catalogs (R1 line 11 oranges, R5 line 94 cherry tomatoes). The concepts'
 * size units are pinned here (the concept config belongs to another track); the rules are the live rules.json.
 */
const CONCEPTS = {
  'tomato-cherry': { id: 'tomato-cherry', sizeUnit: null },
  'orange-fresh': { id: 'orange-fresh', sizeUnit: null },
  walnuts: { id: 'walnuts', sizeUnit: 'g' },
};
_setConceptLookup((id) => CONCEPTS[id] ?? null);
test.after(() => { _setConceptLookup(null); _setFamilyTree(null); });

const r = rules();
const PRODUCE = 'ירקות ופירות';
const g = (value, count = 1) => ({ value, unit: 'g', count });
const weighed = (conceptId, name, more = {}) => ({ name, conceptId, category: PRODUCE, isWeighted: true, size: null, brand: null, ...more });
const box = (conceptId, name, size, more = {}) => ({ name, conceptId, category: PRODUCE, isWeighted: false, size, brand: null, ...more });
const missing = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: false, purpose: 'missing', ...more });
const cheaper = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: false, purpose: 'cheaper', ...more });
const OTHER_FORM = ['other-form-of-sale'];

const cherry = weighed('tomato-cherry', 'עגבניות שרי');
const cherryBox = box('tomato-cherry', 'עגבניות שרי אשכולות', g(460), { brand: 'קטיף' });

test('ruling 8: the form of sale is read from the names, in produce only', () => {
  assert.equal(saleForm({ category: PRODUCE, isWeighted: true }, ['תפוז'], r), 'loose');
  assert.equal(saleForm({ category: PRODUCE, isWeighted: true }, ['תפוז ארוז'], r), 'packed');
  assert.equal(saleForm({ category: PRODUCE, isWeighted: true }, ['תפוז ברשת'], r), 'packed');
  assert.equal(saleForm({ category: PRODUCE, isWeighted: true }, ['אבוקדו ארוזברשת'], r), 'packed');
  assert.equal(saleForm({ category: PRODUCE, isWeighted: true }, ['עגבניות שרי אשכולות במארז'], r), 'packed');
  // a loose word wins over a packed one; "שקיל" is loose, "שקית" packed
  assert.equal(saleForm({ category: PRODUCE, isWeighted: true }, ['עגבניות שרי צהוב תפזורת'], r), 'loose');
  assert.equal(saleForm({ category: PRODUCE, isWeighted: true }, ['עגבניות שרי שקיל'], r), 'loose');
  // 'במשקל' only says weighed, so a packed word still decides (real rows 'קלמנטינה ארוז במשקל', 'דלעת ארוזה  במשקל')
  assert.equal(saleForm({ category: PRODUCE, isWeighted: true }, ['קלמנטינה ארוז במשקל'], r), 'packed');
  assert.equal(saleForm({ category: PRODUCE, isWeighted: true }, ['דלעת ארוזה  במשקל'], r), 'packed');
  assert.equal(saleForm({ category: PRODUCE, isWeighted: true }, ['קלמנטינה במשקל'], r), 'loose');
  // a bare 'שק' is a cut 'שקיל' at the chain's name width, not a sack
  assert.equal(saleForm({ category: PRODUCE, isWeighted: true }, ['עגבניות שרי לובלו שק'], r), 'loose');
  // sold by the unit is packed whatever it says
  assert.equal(saleForm({ category: PRODUCE, isWeighted: false }, ['עגבניות שרי'], r), 'pack');
  // outside produce: no form of sale but isWeighted (nuts, spices, cheese - confirmed 100 stays Naor's call)
  assert.equal(saleForm({ category: 'פיצוחים ופירות יבשים', isWeighted: true }, ['אגוזי מלך ארוז'], r), null);
});

test('ruling 8: a weighed produce line takes the same product in boxes of known weight, whole boxes, per kilo (R5 line 94)', () => {
  // 1.272 kg of cherry tomatoes and a 460 g box at 9.90: three boxes (never 2.77, never one), 21.5 a kilo
  assert.deepEqual(missing(cherry, cherryBox, { qty: 1.272, referencePrice: 21.9, candidatePrice: 9.9 }), { ok: true, caveats: OTHER_FORM, packs: 3 });
  // and back: two 460 g boxes answered by the loose row are 0.92 kg of it (a weighed row is priced by the kilo)
  assert.deepEqual(missing(cherryBox, cherry, { qty: 2, referencePrice: 9.9, candidatePrice: 21.9 }), { ok: true, caveats: OTHER_FORM, packs: 0.92 });
  // a cheaper offer stays the same form of sale
  assert.equal(cheaper(cherry, cherryBox, { referencePrice: 21.9, candidatePrice: 9.9 }).reason, 'form-of-sale');
  // a box that states no weight (no size, or a count) cannot be compared per kilo and is no stand-in
  assert.equal(missing(cherry, { ...cherryBox, size: null }, { qty: 1.272 }).reason, 'form-of-sale');
  assert.equal(missing(cherry, { ...cherryBox, size: { value: 1, unit: 'unit', count: 6 } }, { qty: 1.272 }).reason, 'form-of-sale');
  assert.equal(missing({ ...cherryBox, size: null }, cherry, { qty: 1 }).reason, 'form-of-sale');
  // one difference at a time: never across a family leaf, never with another flavour on top
  assert.equal(missing(cherry, { ...cherryBox, conceptId: 'tomato-magi', name: 'עגבניות מגי' }, { qty: 1 }).reason, 'form-of-sale');
});

test('ruling 8: the price band reads the price per kilo, so a box far dearer a kilo is refused', () => {
  // a 150 g chocolate truffle box the tree left in orange-fresh, at 17.50, is 116.7 a kilo against 7.90
  const orange = weighed('orange-fresh', 'תפוז');
  const truffle = box('orange-fresh', 'טראפל בלגי תפוז 150 גרם', g(150));
  assert.equal(missing(orange, truffle, { qty: 1.26, referencePrice: 7.9, candidatePrice: 17.5 }).reason, 'price-band');
  // a 2 kg net of oranges at 12.90 is 6.45 a kilo: inside the band
  assert.deepEqual(missing(orange, box('orange-fresh', 'תפוזים רשת 2 קג', g(2000)), { qty: 1.26, referencePrice: 7.9, candidatePrice: 12.9 }), { ok: true, caveats: OTHER_FORM, packs: 1 });
});

test('ruling 8: loose and a packed bag sold by the kilo are two forms - a stand-in for a missing line only (R1 line 11)', () => {
  const orange = weighed('orange-fresh', 'תפוז');
  const bag = weighed('orange-fresh', 'תפוז ארוז');
  // osherad: the net at 4.90 a kilo for loose oranges at 5.90 - by the kilo already, so the shopper's own kilos
  assert.deepEqual(missing(orange, bag, { qty: 1.26, referencePrice: 5.9, candidatePrice: 4.9, candidateName: 'תפוז ברשת' }), { ok: true, caveats: OTHER_FORM, packs: 1.26 });
  // hazihinam's bag at 3.90 is under half its loose 7.90: refused until owner ruling 15 (27.11.2026), now a
  // 'much-cheaper' offer on top of the other form, confirmed by the shopper
  assert.deepEqual(missing(orange, bag, { qty: 1.26, referencePrice: 7.9, candidatePrice: 3.9 }), { ok: true, caveats: OTHER_FORM, confirmOnly: true, muchCheaper: true, packs: 1.26 });
  // the upper side is unchanged
  assert.equal(missing(orange, bag, { qty: 1.26, referencePrice: 3.9, candidatePrice: 7.9 }).reason, 'price-band');
  assert.equal(cheaper(orange, bag, { referencePrice: 7.9, candidatePrice: 3.9 }).reason, 'form-of-sale', 'the packed bag is never the cheaper same product');
  // the chain's own name is read too: a card named "תפוז" whose row is "תפוז ברשת" is the net
  assert.equal(cheaper(orange, orange, { referencePrice: 7.9, candidatePrice: 4.9, candidateName: 'תפוז ברשת' }).reason, 'form-of-sale');
  // the same form stays as it was
  assert.deepEqual(cheaper(orange, weighed('orange-fresh', 'תפוז גדול'), { referencePrice: 7.9, candidatePrice: 6.9 }), { ok: true });
  assert.deepEqual(cheaper(bag, weighed('orange-fresh', 'תפוז ברשת'), { referencePrice: 4.9, candidatePrice: 3.9 }), { ok: true });
});

test('ruling 8 does not reach outside produce: nuts and cheese stay weighed only against weighed (confirmed 100, refuted 175)', () => {
  const nuts = { name: 'אגוזים קלופים', conceptId: 'walnuts', category: 'פיצוחים ופירות יבשים', isWeighted: true, size: null, brand: null };
  const bag = { name: 'אגוזי מלך קלופים 500 גר', conceptId: 'walnuts', category: 'פיצוחים ופירות יבשים', isWeighted: false, size: g(500), brand: null };
  // (ruling 16 as amended by Naor 1.12.2026: a nut bag is offered only as the fallback of rules.json formOfSale.bags -
  // confirmOnly, and dropped beside a weighed stand-in - not as ruling 8's produce stand-in)
  const verdict = missing(nuts, bag, { requireSize: true, qty: 0.198 });
  assert.deepEqual([verdict.ok, verdict.bagFallback, verdict.confirmOnly], [true, true, true]);
  const bulgarian = { name: 'בולגרית 24%', conceptId: 'bulgarian-cheese', category: 'חלב וביצים', isWeighted: true, size: null, brand: null };
  // (since 6.12.2026 - Naor to the main session, "צריך לסגור את כל המקרי קצה פה" - the cheese counter takes a packed tray
  // for a weighed line the chain cannot fill, as meat does under ruling 20: confirm-only, the other form of sale)
  const tray = missing(bulgarian, { ...bulgarian, isWeighted: false, size: g(250), name: 'בולגרית 24% 250 גר' }, { qty: 0.3 });
  assert.deepEqual([tray.ok, tray.caveats, tray.confirmOnly], [true, ['other-form-of-sale'], true]);
});

test('ruling 8: the per-kilo measure of a weighed-against-box line', () => {
  assert.equal(gramsOf(g(460)), 460);
  assert.equal(gramsOf(g(150, 2)), 300);
  assert.equal(gramsOf({ value: 1, unit: 'unit', count: 6 }), null);
  // three boxes at 29.70 buy 1.38 kg for a need of 1.272: 27.38 for the shopper's own kilos
  assert.ok(Math.abs(weightEquivalent(cherry, cherryBox, 29.7, 3, 1.272) - 29.7 * 1.272 / 1.38) < 1e-9);
  // the loose row for two boxes: exactly the shopper's quantity
  assert.ok(Math.abs(weightEquivalent(cherryBox, cherry, 20.15, 0.92, 2) - 20.15) < 1e-9);
  assert.equal(weightEquivalent(cherry, cherry, 10, 1, 1), null, 'the same form of sale converts nothing');
});

test('ruling 8: a weighed line at a chain with boxes only is offered the boxes, cheapest per kilo first (R5 line 94, carrefour)', () => {
  const shopper = { id: '2000000000001', gtin: '2000000000001', name: 'עגבניות שרי', conceptId: 'tomato-cherry', category: PRODUCE, size: null, unit: 'ק"ג', isWeighted: true, aliases: [], privateLabelOf: null, brand: null, basePrice: 21.9 };
  const p = (id, name, size, brand) => ({ id, gtin: id, name, conceptId: 'tomato-cherry', category: PRODUCE, size, unit: "יח'", isWeighted: false, aliases: [], privateLabelOf: null, brand });
  const big = p('7290012086113', 'עגבניות שרי אשכולות', g(460), 'קטיף');
  const small = p('7290016334890', 'עגבניות שרי מארז', g(250), 'מיה'); // (6.12.2026: 'שרי מיקס' is the mixed-colour assortment now, variant.fold._מיקס)
  const unsized = p('7290018443835', 'עגבניות שרי מארז', null, 'תלמים');
  const row = (q, price) => ({ storeItemId: `S_${q.id}`, gtin: q.gtin, code: q.gtin, name: q.name, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [] });
  const mapping = new MappingEngine({ products: [shopper, big, small, unsized], catalogs: { chain: { items: [row(big, 9.9), row(small, 7), row(unsized, 5)] } }, strictGtin: true });
  const list = findSubstitutes({ product: shopper, qty: 1.272, chainId: 'chain', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: 21.9 });
  assert.deepEqual(list.map((s) => [s.product.id, s.packs, s.lineTotal, s.caveats]), [
    ['7290012086113', 3, 29.7, OTHER_FORM],
    // (five 250 g boxes, 1,250 g, are 1.7% short of 1.272 kg - within rules.json weighedShortfall, main session 6.12.2026; six until then)
    ['7290016334890', 5, 35, OTHER_FORM],
  ], 'whole boxes for 1.272 kg, 21.5 a kilo before 28; the box with no weight is not offered');
});
