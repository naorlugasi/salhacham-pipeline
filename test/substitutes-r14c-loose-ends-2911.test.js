import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { compareCart, LINE_STATUS, DEFAULT_SUBSTITUTES } from '../src/pricing/compare.js';
import { _setConceptLookup } from '../src/pricing/substitutes.js';
import { createApp, sanitizeSubstitutes } from '../server/app.js';
import { DATA_DIR } from './helpers.js';

/**
 * Receipt audit r14c (29.11.2026), loose ends of round r14:
 *   - the legacy server's sanitizeSubstitutes keeps an absent `policy` absent (owner ruling 22, review 30.11): a legacy
 *     request {apply:'auto'} is "not chosen" - every brand offered, the own label only applied. It used to be filled
 *     with DEFAULT_SUBSTITUTES.policy ('cheapest'), which auto-applied other brands;
 *   - owner rulings 15/18: a much-cheaper candidate is never applied, also under an explicit {cheapest, auto};
 *   - the price band reads the shelf price on both sides: a promotion that takes a same-size other brand under half
 *     (R5 text #28 osherad, Hanamal 7.90 shelf / 3.90 promo against Sugat 10.90) is no 'much-cheaper' caveat.
 */
const CONCEPTS = { syrup: { id: 'syrup', sizeUnit: 'ml', category: 'משקאות' } };
_setConceptLookup((id) => CONCEPTS[id] ?? null);
test.after(() => _setConceptLookup(null));

const ml = (value) => ({ value, unit: 'ml', count: 1 });
const p = (id, name, brand, more = {}) => ({ id, gtin: id, name, conceptId: 'syrup', category: 'משקאות', size: ml(1000), unit: "יח'", isWeighted: false, aliases: [], privateLabelOf: null, brand, ...more });
const MINE = p('7290000072001', 'סירופ פטל פריגת 1 ליטר', 'פריגת');
const OTHER = p('7290000072003', 'סירופ פטל יכין 1 ליטר', 'יכין');
const OWN = p('7290000072004', 'סירופ פטל שופרסל 1 ליטר', 'שופרסל', { privateLabelOf: 'chain' });
const item = (x, price, promotions = []) => ({ storeItemId: `S_${x.id}`, gtin: x.gtin, code: x.gtin, name: x.name, price, isWeighted: false, unit: "יח'", inStock: true, promotions, size: x.size });
const chains = [{ id: 'chain', name: 'Chain', branches: [{ id: 'chain-b1', name: 'Branch', city: 'תל אביב' }] }];
const line = (products, items, substitutes) => {
  const mapping = new MappingEngine({ products, catalogs: { chain: { items } }, strictGtin: true });
  return compareCart({ cart: { lines: [{ productId: MINE.id, qty: 1 }] }, chains, mapping, substitutes }).rows[0].lines[0];
};

test('r14c: sanitizeSubstitutes validates policy only when sent and passes an absent policy through', () => {
  assert.equal(sanitizeSubstitutes(null), DEFAULT_SUBSTITUTES);
  assert.equal(sanitizeSubstitutes(undefined), DEFAULT_SUBSTITUTES);
  assert.deepEqual(sanitizeSubstitutes({ apply: 'auto' }), { apply: 'auto' });
  assert.equal('policy' in sanitizeSubstitutes({ apply: 'auto' }), false);
  assert.deepEqual(sanitizeSubstitutes({}), { apply: 'ask' });
  for (const policy of ['none', 'privateLabel', 'cheapest']) assert.deepEqual(sanitizeSubstitutes({ policy, apply: 'auto' }), { policy, apply: 'auto' });
  assert.throws(() => sanitizeSubstitutes({ policy: 'nonsense' }), (e) => e.status === 400);
  assert.throws(() => sanitizeSubstitutes({ apply: 'nonsense' }), (e) => e.status === 400);
  assert.throws(() => sanitizeSubstitutes('cheapest'), (e) => e.status === 400);
});

test('r14c: a legacy {apply:"auto"} applies the own label only; the cheaper other brand stays an offer', () => {
  const products = [MINE, OTHER, OWN];
  const items = [item(MINE, 14.9), item(OTHER, 10.9), item(OWN, 12.9)];
  const legacy = line(products, items, sanitizeSubstitutes({ apply: 'auto' }));
  assert.deepEqual([legacy.status, legacy.lineTotal, legacy.usedProductId, legacy.alternative?.productId], [LINE_STATUS.SUBSTITUTED, 12.9, OWN.id, OTHER.id]);
  // an explicit cheapest + auto still applies any brand by line price, as before
  const chosen = line(products, items, sanitizeSubstitutes({ policy: 'cheapest', apply: 'auto' }));
  assert.deepEqual([chosen.status, chosen.lineTotal, chosen.usedProductId], [LINE_STATUS.SUBSTITUTED, 10.9, OTHER.id]);
  // no substitutes at all is the default {cheapest, ask}: offered, nothing applied
  const none = line(products, items, sanitizeSubstitutes(null));
  assert.deepEqual([none.status, none.lineTotal, none.alternative?.productId], [LINE_STATUS.OK, 14.9, OTHER.id]);
});

test('r14c: POST /api/compare accepts {apply:"auto"} with no policy', async (t) => {
  const app = createApp({ dataDir: DATA_DIR, persist: false, logger: { error: () => {}, warn: () => {} } });
  const address = await app.listen(0);
  t.after(() => app.close());
  const res = await fetch(`http://127.0.0.1:${address.port}/api/compare`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lines: [{ productId: 'milk-3', qty: 1 }], substitutes: { apply: 'auto' } }),
  });
  assert.equal(res.status, 200);
});

test('rulings 15/18 (r14c): an explicit {cheapest, auto} never applies a much-cheaper candidate', () => {
  // the other brand alone, far under the band (3.90 against 14.90): offered with the caveat, confirmOnly, not applied
  const lone = line([MINE, OTHER], [item(MINE, 14.9), item(OTHER, 3.9)], { policy: 'cheapest', apply: 'auto' });
  assert.deepEqual([lone.status, lone.lineTotal, lone.productId], [LINE_STATUS.OK, 14.9, MINE.id]);
  assert.deepEqual([lone.alternative?.productId, lone.alternative?.caveats, lone.alternative?.confirmOnly], [OTHER.id, ['much-cheaper'], true]);
  // with an in-band own label behind it, the in-band one is applied and the much-cheaper one stays a confirmOnly offer
  const both = line([MINE, OTHER, OWN], [item(MINE, 14.9), item(OTHER, 3.9), item(OWN, 12.9)], { policy: 'cheapest', apply: 'auto' });
  assert.deepEqual([both.status, both.lineTotal, both.usedProductId], [LINE_STATUS.SUBSTITUTED, 12.9, OWN.id]);
  assert.deepEqual([both.alternative?.productId, both.alternative?.caveats, both.alternative?.confirmOnly], [OTHER.id, ['much-cheaper'], true]);
});

test('rulings 15/18 (r14c): the band reads shelf prices - a promotion under half is no much-cheaper caveat', () => {
  // R5 text #28 osherad: the other brand's shelf price 7.90 is inside the band of 10.90; its 3.90 promotion is a price,
  // not a sign of another product, so the offer carries no caveat and its linePrice is the promotion's
  const promo = [{ type: 'unit', minQty: 1, unitPrice: 3.9, maxQty: 3, club: false, validTo: '2099-12-31' }];
  const got = line([MINE, OTHER], [item(MINE, 10.9), item(OTHER, 7.9, promo)], { policy: 'cheapest', apply: 'ask' });
  assert.deepEqual([got.status, got.lineTotal, got.alternative?.productId, got.alternative?.lineTotal], [LINE_STATUS.OK, 10.9, OTHER.id, 3.9]);
  assert.equal('caveats' in got.alternative || 'confirmOnly' in got.alternative, false, JSON.stringify(got.alternative));
  // the same pack at a SHELF price under half is the much-cheaper case
  const shelf = line([MINE, OTHER], [item(MINE, 10.9), item(OTHER, 3.9)], { policy: 'cheapest', apply: 'ask' });
  assert.deepEqual([shelf.alternative?.caveats, shelf.alternative?.confirmOnly], [['much-cheaper'], true]);
});
