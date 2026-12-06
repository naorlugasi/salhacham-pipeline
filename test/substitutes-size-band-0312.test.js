// Owner ruling, Naor 3.12.2026 ("כן לשניהם", relayed by the main session; rules.json sizeBand): the cheaper offer on a line
// the chain sells. Same size within ±15% (a missing line keeps ±25% and the ×3 span). Another size when the whole packs of
// it that cover the line hold half to twice the line's amount - a multipack against singles too - offer-only and
// confirm-only, at least 10% cheaper per unit of measure, at most two a line. The cases are the backend's (QA's pack-shape
// misses, side-session note backend-size-band-cases-2026-12-03).
import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { findSubstitutes, _setConceptLookup } from '../src/pricing/substitutes.js';
import { readFileSync } from 'node:fs';
import { compatible, compileRules, rules, RULES_FILE } from '../src/pricing/substituteRules.js';

const CONCEPTS = { 'soda-water': { id: 'soda-water', sizeUnit: 'ml' }, tealights: { id: 'tealights', sizeUnit: 'unit' }, pretzels: { id: 'pretzels', sizeUnit: 'g' }, cornflakes: { id: 'cornflakes', sizeUnit: 'g' } };
_setConceptLookup((id) => CONCEPTS[id] ?? null);
test.after(() => _setConceptLookup(null));

const size = (value, unit, count = 1) => ({ value, unit, count });
const item = (conceptId, name, s) => ({ name, conceptId, category: 'משקאות', isWeighted: false, size: s });
const cheaper = (p, c, qty = 1) => compatible({ product: p, candidate: c, requireSize: true, sizeUnit: CONCEPTS[p.conceptId].sizeUnit, purpose: 'cheaper', qty });
const BAND = ['other-size'];

test('rules.json sizeBand: ±15% same size, half to twice the line, 10% per unit, two a line', () => {
  const { departments, excludeGroups, excludeConcepts, ...numbers } = rules().sizeBand;
  assert.deepEqual(numbers, { sameSize: 0.15, min: 0.5, max: 2, minSavingPerUnit: 0.1, maxPerLine: 2 });
  // only where a size is an amount (main 3.12.2026): food, drink, cleaning, paper and disposables - never cosmetics, hair,
  // pharmacy, kitchenware or appliances (a kettle's litres are its capacity), pets, baby or general
  for (const d of ['משקאות', 'שימורים', 'ניקיון וטואלטיקה', 'בית וכלים', 'בעלי חיים', 'תינוקות']) assert.ok(departments.has(d), d);
  // (בית וכלים, pets and baby are in since the products session's sizeIs map marks their capacities and dimensions)
  for (const d of ['טיפוח ויופי', 'פארם ותוספים', 'כללי']) assert.ok(!departments.has(d), d);
  for (const g of ['cleaning-body-face', 'cleaning-hair-care']) assert.ok(excludeGroups.has(g), g);
  assert.equal(compileRules({}).sizeBand, null, 'without the key the cheaper route is as before');
  assert.throws(() => compileRules({ sizeBand: { min: 1.2, max: 2 } }), /must hold 1/);
});

test("QA's pack shapes: the line's amount, whole packs covering it, a multipack against singles", () => {
  const schweppes = item('soda-water', 'סודה שוופס 6*500 מ"ל', size(500, 'ml', 6));
  const tempo = item('soda-water', 'סודה טמפו 1.5 ליטר', size(1500, 'ml'));
  assert.deepEqual([cheaper(schweppes, tempo).caveats, cheaper(schweppes, tempo).sizeBand, cheaper(schweppes, tempo).packs], [BAND, true, 2], '1.5 L x 2 for 6 x 500 ml (R1#1-5)');
  const lights100 = item('tealights', 'נרות טי לייט 100 יח', size(1, 'unit', 100));
  const lights50 = item('tealights', 'נרות טי לייט 50 יח', size(1, 'unit', 50));
  assert.deepEqual([cheaper(lights100, lights50).sizeBand, cheaper(lights100, lights50).packs], [true, 2], '50 x 2 for 100 (R1#6)');
  const osem80 = item('pretzels', 'בייגלה אסם 80 גרם', size(80, 'g'));
  const meir400 = item('pretzels', 'בייגלה מאיר 400 גרם', size(400, 'g'));
  assert.deepEqual([cheaper(osem80, meir400, 4).sizeBand, cheaper(osem80, meir400, 4).packs], [true, 1], 'one 400 g for four 80 g (R3#12, 1.25x)');
  assert.equal(cheaper(osem80, meir400, 1).reason, 'size', 'five times one 80 g line: outside the band');
  const telma = item('cornflakes', 'קורנפלקס תלמה 850 גרם', size(850, 'g'));
  const own500 = item('cornflakes', 'קורנפלקס 500 גרם', size(500, 'g'));
  assert.deepEqual([cheaper(telma, own500).sizeBand, cheaper(telma, own500).packs], [true, 2], 'two 500 g for 850 g (R3#14, 1.18x)');
});

test('same size is ±15% on the cheaper route; a missing line keeps ±25% and the ×3 span', () => {
  const p156 = item('pretzels', 'בייגלה 156 גרם', size(156, 'g'));
  assert.deepEqual(cheaper(p156, item('pretzels', 'בייגלה 140 גרם', size(140, 'g'))), { ok: true, packs: 1 }, '0.90: the same size');
  assert.deepEqual(cheaper(p156, item('pretzels', 'בייגלה 120 גרם', size(120, 'g'))).caveats, BAND, '0.77: another size now');
  const missing = compatible({ product: p156, candidate: item('pretzels', 'בייגלה 120 גרם', size(120, 'g')), requireSize: true, sizeUnit: 'g', purpose: 'missing', qty: 1 });
  assert.deepEqual(missing, { ok: true, packs: 1 }, 'a missing line still reads 0.77 as the same size');
  const span = compatible({ product: p156, candidate: item('pretzels', 'בייגלה 400 גרם', size(400, 'g')), requireSize: true, sizeUnit: 'g', purpose: 'missing', qty: 1 });
  assert.deepEqual([span.caveats, span.sizeBand], [BAND, undefined], 'the missing span is unchanged, no band flag');
});

test('the callers: at least 10% cheaper per unit of measure, and no more than two other sizes a line', () => {
  const shopper = { id: '1', gtin: '1', name: 'בייגלה 400 גרם', conceptId: 'pretzels', category: 'חטיפים וממתקים', size: size(400, 'g'), unit: "יח'", isWeighted: false, aliases: [], privateLabelOf: null, brand: 'א' };
  const other = (id, grams, brand) => ({ ...shopper, id, gtin: id, name: `בייגלה ${grams} גרם`, size: size(grams, 'g'), brand });
  const cands = [other('2', 300, 'ב'), other('3', 600, 'ג'), other('4', 700, 'ד'), other('5', 500, 'ה')];
  const row = (p, price) => ({ storeItemId: `S_${p.id}`, gtin: p.gtin, code: p.gtin, name: p.name, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [] });
  // 10.00 for 400 g = 2.50 / 100 g. 300 g at 7.20 (2.40, 4% cheaper): not offered. 600 g at 12 (2.00), 700 g at 13.30
  // (1.90), 500 g at 10.50 (2.10): each 16-24% cheaper - only two of them are kept
  const mapping = new MappingEngine({ products: [shopper, ...cands], catalogs: { c: { items: [row(shopper, 10), row(cands[0], 7.2), row(cands[1], 12), row(cands[2], 13.3), row(cands[3], 10.5)] } }, strictGtin: true });
  const offers = findSubstitutes({ product: shopper, qty: 1, chainId: 'c', mapping, policy: 'cheapest', purpose: 'cheaper', referencePrice: 10, referenceLine: 10 });
  const ids = offers.map((o) => o.product.id);
  assert.equal(ids.includes('2'), false, 'under 10% per gram');
  assert.equal(ids.length, 2);
  assert.ok(offers.every((o) => o.confirmOnly && o.offerOnly && o.caveats?.includes('other-size')));
});

// main 3.12.2026, three corrections before the band went live.
test('only where a size is an amount: cosmetics and hair keep the old cheaper route, a kettle is never offered two', () => {
  const shampoo = (name, ml) => ({ name, conceptId: 'shampoo', category: 'ניקיון וטואלטיקה', conceptGroup: { id: 'cleaning-hair-care' }, isWeighted: false, size: size(ml, 'ml') });
  const route = (p, c) => compatible({ product: p, candidate: c, requireSize: true, sizeUnit: 'ml', purpose: 'cheaper', qty: 1 });
  assert.deepEqual(route(shampoo('שמפו 500 מ"ל', 500), shampoo('שמפו 400 מ"ל', 400)), { ok: true, packs: 1 }, 'the same size at ±25%, as before');
  assert.equal(route(shampoo('שמפו 500 מ"ל', 500), shampoo('שמפו 250 מ"ל', 250)).reason, 'size', 'no smaller packs in the hair group');
  const kettle = (name, ml) => ({ name, conceptId: 'kettle-electric', category: 'בית וכלים', isWeighted: false, size: size(ml, 'ml') });
  assert.equal(route(kettle('קומקום 3 ליטר', 3000), kettle('קומקום 1.8 ליטר', 1800)).reason, 'size', 'a capacity is no amount');
});

test('the single bigger pack up to three of one shopper pack stays where the band does not take it', () => {
  const p = (grams) => item('pretzels', `בייגלה ${grams} גרם`, size(grams, 'g'));
  const big = cheaper(p(400), p(1000));
  assert.deepEqual([big.ok, big.caveats, big.offerOnly, big.confirmOnly, big.sizeBand], [true, ['other-size'], true, true, undefined], '2.5 of the line: above the band, the 29.11 bigger pack');
  assert.equal(cheaper(p(400), p(1400)).reason, 'size', 'beyond three times one pack');
});

test('a missing line takes a multipack against singles on the amounts, inside the ×3 span', () => {
  const soda = (name, s) => item('soda-water', name, s);
  const one = soda('סודה 1.5 ליטר', size(1500, 'ml'));
  const six = soda('סודה 6*500 מ"ל', size(500, 'ml', 6));
  const missing = (p, c, qty) => compatible({ product: p, candidate: c, requireSize: true, sizeUnit: 'ml', purpose: 'missing', qty });
  assert.deepEqual(missing(six, one, 1), { ok: true, caveats: ['other-size'], packs: 2 });
  assert.equal(missing(one, soda('סודה 12*500 מ"ל', size(500, 'ml', 12)), 1).reason, 'pack', 'four times the line'); // (6.12.2026: beyond the span a multipack against singles is still the pack rule's)
});

test('rules.json sizeIs: a concept whose size is a capacity or a dimension never takes the band', () => {
  const raw = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
  const withCapacity = compileRules({ ...raw, sizeIs: { pretzels: 'capacity' } });
  const p = (grams) => item('pretzels', `בייגלה ${grams} גרם`, size(grams, 'g'));
  const judge = (r) => compatible({ product: p(800), candidate: p(400), requireSize: true, sizeUnit: 'g', purpose: 'cheaper', qty: 1 }, r);
  assert.equal(judge(compileRules(raw)).sizeBand, true);
  assert.equal(judge(withCapacity).reason, 'size', 'no band: two smaller packs are refused as before');
  assert.throws(() => compileRules({ sizeIs: { x: 'volume' } }), /capacity \| dimension/);
});
