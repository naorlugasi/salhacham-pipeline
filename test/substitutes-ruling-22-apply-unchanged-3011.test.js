import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { compareCart, LINE_STATUS, offerPolicyOf, applyPolicyOf } from '../src/pricing/compare.js';
import { _setConceptLookup } from '../src/pricing/substitutes.js';

/**
 * Owner ruling 22 (Naor 30.11.2026), review of step r14-engine: "What is auto-applied does not change; an other-brand
 * cheaper offer is an offer." Ruling 6's maker tier orders what is OFFERED only:
 *   - an explicit {cheapest, auto} applies the cheapest by line price, as before 30.11 (not the same-maker leader);
 *   - a shopper who never chose a policy (`policy` absent) is offered every brand and has the own label applied, as the
 *     pre-30.11 default {privateLabel, auto} did; another brand is never applied for them;
 *   - whatever is applied, a cheaper offer stays on the line as `alternative`;
 *   - under 'ask', a same-maker leader keeps the cheapest offer by line price listed behind it;
 *   - the caveat count leads the maker tier (an exact other brand before the same brand in another size).
 */
const CONCEPTS = { syrup: { id: 'syrup', sizeUnit: 'ml', category: 'משקאות' } };
_setConceptLookup((id) => CONCEPTS[id] ?? null);
test.after(() => _setConceptLookup(null));

const ml = (value) => ({ value, unit: 'ml', count: 1 });
const p = (id, name, brand, more = {}) => ({ id, gtin: id, name, conceptId: 'syrup', category: 'משקאות', size: ml(1000), unit: "יח'", isWeighted: false, aliases: [], privateLabelOf: null, brand, ...more });
const MINE = p('7290000071001', 'סירופ פטל פריגת 1 ליטר', 'פריגת');
const SAME_MAKER = p('7290000071002', 'סירופ פטל פריגת בקבוק 1 ליטר', 'פריגת');
const OTHER = p('7290000071003', 'סירופ פטל יכין 1 ליטר', 'יכין');
const OWN = p('7290000071004', 'סירופ פטל שופרסל 1 ליטר', 'שופרסל', { privateLabelOf: 'chain' });
const item = (x, price) => ({ storeItemId: `S_${x.id}`, gtin: x.gtin, code: x.gtin, name: x.name, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [], size: x.size });
const chains = [{ id: 'chain', name: 'Chain', branches: [{ id: 'chain-b1', name: 'Branch', city: 'תל אביב' }] }];
const line = (products, items, substitutes) => {
  const mapping = new MappingEngine({ products, catalogs: { chain: { items } }, strictGtin: true });
  return compareCart({ cart: { lines: [{ productId: MINE.id, qty: 1 }] }, chains, mapping, substitutes }).rows[0].lines[0];
};

test('ruling 22 review: offerPolicyOf / applyPolicyOf - an absent policy offers every brand and applies the own label', () => {
  assert.deepEqual([offerPolicyOf({ apply: 'auto' }), applyPolicyOf({ apply: 'auto' })], ['cheapest', 'privateLabel']);
  for (const policy of ['cheapest', 'privateLabel']) assert.deepEqual([offerPolicyOf({ policy }), applyPolicyOf({ policy })], [policy, policy]);
});

test('ruling 22 review: explicit {cheapest, auto} applies the cheapest by line price, not the same-maker leader', () => {
  const products = [MINE, SAME_MAKER, OTHER];
  const items = [item(MINE, 14.9), item(SAME_MAKER, 12.9), item(OTHER, 10.9)];
  const auto = line(products, items, { policy: 'cheapest', apply: 'auto' });
  assert.equal(auto.status, LINE_STATUS.SUBSTITUTED);
  assert.equal(auto.usedProductId ?? auto.substituteProductId ?? auto.productIdUsed, OTHER.id, JSON.stringify(auto));
  assert.equal(auto.lineTotal, 10.9, 'the shopper pays the 10.90 as before 30.11');
  // under 'ask' the same maker leads the offers (ruling 6) and the 10.90 is listed right behind it
  const ask = line(products, items, { policy: 'cheapest', apply: 'ask' });
  assert.equal(ask.status, LINE_STATUS.OK);
  assert.equal(ask.lineTotal, 14.9);
  assert.deepEqual(ask.alternatives.map((a) => a.productId), [SAME_MAKER.id, OTHER.id]);
  assert.deepEqual(ask.alternative, ask.alternatives[0]);
});

test('ruling 22 review: no policy chosen + auto applies the own label only; the cheaper other brand stays an offer', () => {
  const products = [MINE, OTHER, OWN];
  const items = [item(MINE, 14.9), item(OTHER, 10.9), item(OWN, 12.9)];
  const auto = line(products, items, { apply: 'auto' });
  assert.equal(auto.status, LINE_STATUS.SUBSTITUTED);
  assert.equal(auto.lineTotal, 12.9, 'the own label is applied, as under the pre-30.11 default {privateLabel, auto}');
  assert.equal(auto.alternative?.productId, OTHER.id, 'the cheaper other brand stays on the line as an offer');
  // a same-maker offer dearer than the applied own label does not hide the cheaper other brand
  const withMaker = line([...products, SAME_MAKER], [...items, item(SAME_MAKER, 13.9)], { apply: 'auto' });
  assert.deepEqual([withMaker.lineTotal, withMaker.alternative?.productId], [12.9, OTHER.id]);
  // with no own label at all, nothing is applied for such a shopper: the other brand is an offer
  const noOwn = line([MINE, OTHER], [item(MINE, 14.9), item(OTHER, 10.9)], { apply: 'auto' });
  assert.equal(noOwn.status, LINE_STATUS.OK);
  assert.equal(noOwn.lineTotal, 14.9);
  assert.equal(noOwn.alternative?.productId, OTHER.id);
  // an explicit privateLabel offers the own label only
  const pl = line(products, items, { policy: 'privateLabel', apply: 'ask' });
  assert.deepEqual([pl.alternative?.productId, pl.alternatives], [OWN.id, []]);
});

test('ruling 22 review: the caveat count leads the maker tier - an exact other brand before the same brand in another size', () => {
  const BIG = p('7290000071005', 'סירופ פטל פריגת 1.5 ליטר', 'פריגת', { size: ml(1500) });
  const got = line([MINE, BIG, OTHER], [item(MINE, 14.9), item(BIG, 13.9), item(OTHER, 12.9)], { policy: 'cheapest', apply: 'ask' });
  assert.equal(got.alternative?.productId, OTHER.id, JSON.stringify(got.alternatives));
});
