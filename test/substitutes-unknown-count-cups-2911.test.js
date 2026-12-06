import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MappingEngine } from '../src/catalog/mapping.js';
import { compareCart } from '../src/pricing/compare.js';
import { findSubstitute, findSubstitutes, _setConceptLookup } from '../src/pricing/substitutes.js';
import { compatible, compileRules, rules, _setRules, RULES_FILE } from '../src/pricing/substituteRules.js';

/**
 * 29.11.2026, receipt audit (receipt-audit-2026-11-20/phase2, step close-en-unknown-count):
 *   - findings 741, 894, 901 (R4 line 33, R5 line 49): shufersal's own paper hot cups 'שופרסל כוס שתיה חמה 10OZ'
 *     (7296073748342) and '... 8BOZ' (7296073748335) have no pack count in any published record (size null). For most
 *     products an unknown size is offered as 'size-unconfirmed'; in the piece-measured cups concept the candidate's
 *     unknown COUNT was refused on 'size'. Now a cup whose stated volume is inside the size tolerance of the shopper's,
 *     its count unknown, is offered for a missing line with 'size-unconfirmed' and confirmOnly (owner ruling 18: such
 *     an offer always needs the shopper's confirm), after every cup whose count is known, never applied, never a
 *     cheaper offer. A cup that states no volume ("8BOZ" is no reading) stays refused (X537), and so does a cold or
 *     plastic one (the kind and material rules are untouched). It relaxes the candidate side of the 2.10 rule and
 *     contradicts refuted 538 ("unsized 7296073748342 stays out"), so it is behind rules.json `nearestUnknownCount`,
 *     which ships EMPTY: the shipped rules still refuse the cup (pinned below), and the cup tests turn it on here.
 *   - finding 261 (R3 line 67, victory): once the shopper's ready popcorn is sized 240 g (the tree's fix, from
 *     hazihinam's own Quantity 240 גרם), the 200 g cinema popcorn leads and the 60 g Elite bag is no stand-in (beyond
 *     OTHER_SIZE_SPAN). With the size null, the order is the candidates' own price per gram - the 60 g bag first.
 * Names are the chains' own, from the 19.11 catalogs (frozen-2026-11-19-r10); the concepts' size units are pinned here.
 */
const CONCEPTS = {
  'disposable-cups': { id: 'disposable-cups', sizeUnit: 'unit' },
  popcorn: { id: 'popcorn', sizeUnit: 'g' },
};
_setConceptLookup((id) => CONCEPTS[id] ?? null);
test.after(() => _setConceptLookup(null));

const RAW = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
const SHIPPED = compileRules(RAW);
_setRules({ ...RAW, nearestUnknownCount: { concepts: ['disposable-cups'] } });
test.after(() => _setRules(null));
const r = rules();
const HOME = 'ניקיון וטואלטיקה';
const SNACKS = 'חטיפים וממתקים';
const product = (id, name, conceptId, category, size, more = {}) => ({ id, gtin: id, name, conceptId, category, size, unit: "יח'", isWeighted: false, aliases: [], privateLabelOf: null, brand: null, ...more });
const row = (p, price, name = p.name) => ({ storeItemId: `S_${p.id}`, gtin: p.gtin, code: p.gtin, name, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [] });
const at = (products, items) => new MappingEngine({ products, catalogs: { chain: { items } }, strictGtin: true });
const units = (count) => ({ value: 1, unit: 'unit', count });
const g = (value) => ({ value, unit: 'g', count: 1 });

// the shoppers of R5 line 49 and R4 line 33
const SHAMAI = product('7290011431020', 'כוסות שתיה חמה 10 OZ שמאי 50 יח', 'disposable-cups', HOME, units(50), { brand: 'שמאי', basePrice: 13.9 });
const HANAMAL = product('835811008996', 'כוסות קרטון 50 10O', 'disposable-cups', HOME, { value: 300, unit: 'ml', count: 1 }, { brand: 'הנמל', basePrice: 12.9 });
// shufersal's cups
const TEN_OZ = product('7296073748342', 'שופרסל כוס שתיה חמה 10OZ', 'disposable-cups', HOME, null, { brand: 'HEFEI PAPER CUPS', privateLabelOf: 'shufersal' });
const EIGHT_BOZ = product('7296073748335', 'שופרסל כוס שתיה חמה 8BOZ', 'disposable-cups', HOME, null, { brand: 'HEFEI PAPER CUPS', privateLabelOf: 'shufersal' });
const AT50 = product('7290019375951', '50כוסות נייר בינוני 240מ', 'disposable-cups', HOME, units(50), { brand: 'A.T' });
const UNKNOWN_COUNT = { ok: true, caveats: ['size-unconfirmed'], confirmOnly: true, countUnknown: true, packs: 1 };
const judge = (shopper, candidate, more = {}, rr = r) => compatible({ product: shopper, candidate, requireSize: true, sizeUnit: 'unit', referencePrice: shopper.basePrice, candidatePrice: 12.9, candidateName: candidate.name, purpose: 'missing', qty: 1, ...more }, rr);

test('741/894/901: a 10 oz paper hot cup with no count is offered for a missing line - size-unconfirmed, confirmOnly', () => {
  assert.deepEqual(judge(SHAMAI, TEN_OZ), UNKNOWN_COUNT, 'against the 50-pack of 10 oz cups');
  assert.deepEqual(judge(HANAMAL, TEN_OZ), UNKNOWN_COUNT, 'against the 300 ml cups whose name states 50');
  // a cup that states a count is unaffected
  assert.deepEqual(judge(SHAMAI, AT50), { ok: true, packs: 1 });
});

test('741/894/901: owner ruling 21 (Naor 30.11.2026) ships the switch on for disposable-cups; switched off, the cup is refused', () => {
  assert.deepEqual(RAW.nearestUnknownCount?.concepts, ['disposable-cups']);
  for (const shopper of [SHAMAI, HANAMAL]) assert.deepEqual(judge(shopper, TEN_OZ, {}, SHIPPED), UNKNOWN_COUNT);
  const OFF = compileRules({ ...RAW, nearestUnknownCount: { concepts: [] } });
  for (const shopper of [SHAMAI, HANAMAL]) assert.equal(judge(shopper, TEN_OZ, {}, OFF).reason, 'size', 'the 2.10 rule without the switch');
  assert.throws(() => compileRules({ ...RAW, nearestUnknownCount: { concepts: ['popcorn'] } }), /no `nearest` rule/);
});

test('741/894/901: nothing is invented - no stated volume, a far volume, a cheaper offer or a family leaf stay refused', () => {
  // "8BOZ" is no reading of a volume: a cup that states none is unknown on the candidate's side (X537)
  assert.equal(judge(SHAMAI, EIGHT_BOZ).reason, 'size');
  assert.equal(judge(HANAMAL, EIGHT_BOZ).reason, 'size');
  // a cup outside the size tolerance of the shopper's (4 oz for 10 oz) with no count: refused, as before
  assert.equal(judge(SHAMAI, product('7290103701031', 'כוס נייר טאצ 4 OZ', 'disposable-cups', HOME, null)).reason, 'size');
  // a cheaper offer on a line the chain sells is never built on an unknown count
  assert.equal(judge(SHAMAI, TEN_OZ, { purpose: 'cheaper', candidatePrice: 9.9 }).reason, 'size');
  // across a family
  assert.equal(judge(SHAMAI, { ...TEN_OZ, conceptId: 'disposable-plates' }, { sameSizeUnit: true }).ok, false);
});

test('741/894/901: kind and material are untouched - a cold or plastic cup of unknown count is still refused', () => {
  const cold = product('7290000000301', 'כוסות לשתיה קרה 10OZ', 'disposable-cups', HOME, null);
  const plastic = product('7290000000302', 'כוס פלסטיק שקופה 10OZ', 'disposable-cups', HOME, null);
  assert.equal(judge(SHAMAI, cold).ok, false, 'cold for hot');
  assert.equal(judge(SHAMAI, plastic).ok, false, 'plastic for paper');
});

test('741/894/901: the unknown-count cup is listed after every cup whose count is known, whatever the price', () => {
  const mapping = at([SHAMAI, TEN_OZ, EIGHT_BOZ, AT50], [row(TEN_OZ, 8.9), row(EIGHT_BOZ, 8.9), row(AT50, 12.9)]);
  const args = { product: SHAMAI, qty: 1, chainId: 'chain', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: 13.9 };
  const list = findSubstitutes(args);
  assert.deepEqual(list.map((s) => s.product.id), [AT50.id, TEN_OZ.id], 'the known 50-pack first, the cheaper 10 oz of unknown count after; 8BOZ not at all');
  assert.deepEqual([list[1].caveats, list[1].confirmOnly], [['size-unconfirmed'], true]);
  assert.equal(findSubstitute(args).product.id, AT50.id);
  // alone, it is the offer - confirmOnly
  const alone = at([SHAMAI, TEN_OZ], [row(TEN_OZ, 12.9)]);
  const only = findSubstitute({ ...args, mapping: alone });
  assert.deepEqual([only?.product.id, only?.caveats, only?.confirmOnly], [TEN_OZ.id, ['size-unconfirmed'], true]);
});

test('741/894/901: compareCart offers the unknown-count cup and never applies it, also under auto', () => {
  const mapping = at([SHAMAI, TEN_OZ], [row(TEN_OZ, 12.9)]);
  const chains = [{ id: 'chain', name: 'Chain', branches: [{ id: 'chain-b1', name: 'Branch', city: 'תל אביב' }] }];
  for (const apply of ['ask', 'auto']) {
    const line = compareCart({ cart: { lines: [{ productId: SHAMAI.id, qty: 1 }] }, chains, mapping, substitutes: { policy: 'cheapest', apply } }).rows[0].lines[0];
    assert.notEqual(line.status, 'substituted', apply);
    assert.equal(line.lineTotal, 0, apply);
    assert.deepEqual({ id: line.alternative?.productId, caveats: line.alternative?.caveats, confirmOnly: line.alternative?.confirmOnly }, { id: TEN_OZ.id, caveats: ['size-unconfirmed'], confirmOnly: true }, apply);
  }
});

// --- 261: the nearest size leads once the shopper's size is known ------------------------------------------------------

const READY = product('7290109064222', 'פופקורן מלוח מוכן', 'popcorn', SNACKS, null);
const ELITE = product('7290115679960', 'חטיף פופקורן עלית בטעם טבעי', 'popcorn', SNACKS, g(60), { brand: 'שטראוס פריטו ליי (מלוחים)' });
const CINEMA = product('783495092445', 'פופקורן קולנוע 200 גר`', 'popcorn', SNACKS, g(200));
const victory = (shopper) => at([shopper, ELITE, CINEMA], [row(ELITE, 5.2, 'פופקורן 60 גרם'), row(CINEMA, 11.9, 'פופקורן קולנוע 200 גר`')]);
const popcornArgs = (shopper) => ({ product: shopper, qty: 1, chainId: 'chain', mapping: victory(shopper), policy: 'cheapest', purpose: 'missing', referencePrice: 9.9 });

test('261: with the shopper\'s 240 g known, the 200 g cinema popcorn leads; the 60 g bag is beyond the span', () => {
  const sized = { ...READY, size: g(240) };
  const list = findSubstitutes(popcornArgs(sized));
  assert.deepEqual(list.map((s) => s.product.id), [CINEMA.id, '7290115679960']); // (6.12.2026, ruling 2: the 60 g bag beyond the span is listed after, confirm-only)
  assert.equal(findSubstitute(popcornArgs(sized)).product.id, CINEMA.id);
  // the mechanism, pinned: the shopper's size unknown, the candidates' own price per gram puts the 60 g bag first
  // (ownMeasurePrices: 200 g is beyond OTHER_SIZE_SPAN of 60 g, so it has no measure and goes after) - the tree's size
  // fix is what moves the cell
  assert.deepEqual(findSubstitutes(popcornArgs(READY)).map((s) => s.product.id), [ELITE.id, CINEMA.id]);
});
