import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { compareCart } from '../src/pricing/compare.js';
import { loadSeed } from './helpers.js';

const seed = loadSeed();
const mapping = new MappingEngine(seed);

test('comparison prices every chain, marks missing items and the best complete basket', () => {
  const cart = { lines: [{ productId: 'milk-3', qty: 2 }, { productId: 'cucumber', qty: 1.5 }, { productId: 'tahini', qty: 1 }, { productId: 'bamba', qty: 3 }] };
  const result = compareCart({ cart, chains: seed.chains, mapping, address: { city: 'תל אביב' } });
  assert.equal(result.itemCount, 4);
  const shufersal = result.rows.find((r) => r.chainId === 'shufersal');
  assert.equal(shufersal.deliverable, true);
  assert.deepEqual(shufersal.missing.map((m) => m.productId), ['tahini']);
  assert.equal(shufersal.availabilityText, 'ברשת זו חסרים 1 מוצרים מתוך 4');
  assert.equal(shufersal.isComplete, false);
  const complete = result.rows.filter((r) => r.isComplete);
  assert.ok(complete.length >= 3);
  const best = result.rows.find((r) => r.isBestValue);
  assert.equal(best.chainId, result.bestChainId);
  assert.ok(best.isComplete, 'best value is a complete basket');
  assert.ok(complete.every((r) => r.grandTotal >= best.grandTotal));
  assert.equal(result.rows[0].chainId, best.chainId, 'best complete basket is sorted first');
});

test('quantity promotions are weighed by cart quantity', () => {
  const cart = { lines: [{ productId: 'bamba', qty: 3 }] };
  const result = compareCart({ cart, chains: seed.chains, mapping, address: null });
  const yochananof = result.rows.find((r) => r.chainId === 'yochananof');
  assert.equal(yochananof.lines[0].promo, '3 ב-10 ₪');
  assert.equal(yochananof.subtotal, 10);
  const two = compareCart({ cart: { lines: [{ productId: 'bamba', qty: 2 }] }, chains: seed.chains, mapping });
  assert.equal(two.rows.find((r) => r.chainId === 'yochananof').lines[0].promo, null);
});

test('priceDate carries the item\'s per-item update stamp; unavailable lines have none', () => {
  const cart = { lines: [{ productId: 'milk-3', qty: 1 }] };
  const result = compareCart({ cart, chains: seed.chains, mapping, address: { city: 'תל אביב' } });
  const shufersal = result.rows.find((r) => r.chainId === 'shufersal');
  assert.equal(shufersal.lines[0].priceDate, '2026-09-07', 'seed catalogs stamp every item with the file date');
  const missingCart = { lines: [{ productId: 'tahini', qty: 1 }] }; // shufersal does not sell tahini (seedCatalogs.js)
  const missing = compareCart({ cart: missingCart, chains: seed.chains, mapping, address: { city: 'תל אביב' } });
  const line = missing.rows.find((r) => r.chainId === 'shufersal').lines[0];
  assert.equal(line.status, 'missing');
  assert.equal(line.priceDate, null);
});

test('promoDetail carries the winning rule; club.detail appears when the club price is cheaper (1א)', () => {
  const cart = { lines: [{ productId: 'bissli', qty: 9 }] };
  const result = compareCart({ cart, chains: seed.chains, mapping, address: null });
  const rami = result.rows.find((r) => r.chainId === 'ramilevy');
  const line = rami.lines[0];
  assert.equal(line.promo, '9 ב-30 ₪');
  assert.deepEqual(line.promoDetail, {
    type: 'multi', minQty: 9, maxQty: 18, unitPriceEffective: 3.33, validTo: '2026-10-15',
    club: false, label: '9 ב-30 ₪', promotionId: 'ramilevy-bissli-9x30',
  });
  assert.ok(line.club, 'the club price beats the regular bundle');
  assert.equal(line.club.label, 'מועדון רמי לוי');
  assert.deepEqual(line.club.detail, {
    type: 'unit', minQty: 1, maxQty: null, unitPriceEffective: 3, validTo: '2026-10-15',
    club: true, label: 'מועדון רמי לוי', promotionId: 'ramilevy-bissli-club',
  });
});

test('a line without a promotion has promoDetail null', () => {
  const cart = { lines: [{ productId: 'milk-3', qty: 1 }] };
  const result = compareCart({ cart, chains: seed.chains, mapping, address: { city: 'תל אביב' } });
  const shufersal = result.rows.find((r) => r.chainId === 'shufersal');
  assert.equal(shufersal.lines[0].promoDetail, null);
});

test('substitutes are used when the primary product is missing or out of stock', () => {
  const cart = { lines: [{ productId: 'beer', qty: 1, substituteProductId: 'cola' }] };
  const result = compareCart({ cart, chains: seed.chains, mapping });
  const shufersal = result.rows.find((r) => r.chainId === 'shufersal'); // beer out of stock there
  assert.equal(shufersal.lines[0].status, 'substituted');
  assert.equal(shufersal.lines[0].usedProductId, 'cola');
  assert.equal(shufersal.isComplete, true);
  const demo = result.rows.find((r) => r.chainId === 'demo'); // beer missing there
  assert.equal(demo.lines[0].status, 'substituted');
  const withoutSub = compareCart({ cart: { lines: [{ productId: 'beer', qty: 1 }] }, chains: seed.chains, mapping });
  assert.equal(withoutSub.rows.find((r) => r.chainId === 'shufersal').lines[0].status, 'out_of_stock');
  assert.equal(withoutSub.rows.find((r) => r.chainId === 'demo').lines[0].status, 'missing');
});

test('a chain is never withheld because of the address (decision 20.9: online-only, no location asked)', () => {
  const cart = { lines: [{ productId: 'milk-3', qty: 1 }] };
  const result = compareCart({ cart, chains: seed.chains, mapping, address: { city: 'אילת' } });
  for (const row of result.rows) assert.equal(row.deliverable, true, `${row.chainId} stays comparable`);
  assert.ok(result.bestChainId, 'a cheapest chain is still chosen');
});

test('delivery fee, free delivery threshold and minimum order', () => {
  const small = compareCart({ cart: { lines: [{ productId: 'milk-3', qty: 1 }] }, chains: seed.chains, mapping, address: { city: 'תל אביב' } });
  const rami = small.rows.find((r) => r.chainId === 'ramilevy');
  assert.equal(rami.deliveryFee, 19.9);
  assert.equal(rami.belowMinOrder, true);
  assert.equal(rami.grandTotal, Math.round((rami.subtotal + 19.9) * 100) / 100);
  const big = compareCart({ cart: { lines: [{ productId: 'laundry', qty: 4 }] }, chains: seed.chains, mapping, address: { city: 'תל אביב' } });
  const ramiBig = big.rows.find((r) => r.chainId === 'ramilevy');
  assert.equal(ramiBig.freeDelivery, true);
  assert.equal(ramiBig.deliveryFee, 0);
});

test('when no chain has everything, best value is the one with the highest coverage', () => {
  const cart = { lines: [{ productId: 'tahini', qty: 1 }, { productId: 'feta', qty: 1 }, { productId: 'beer', qty: 1 }, { productId: 'bissli', qty: 1 }, { productId: 'laundry', qty: 1 }] };
  const result = compareCart({ cart, chains: seed.chains, mapping, address: { city: 'תל אביב' } });
  assert.ok(result.rows.every((r) => !r.isComplete));
  const best = result.rows.find((r) => r.isBestValue);
  const maxCoverage = Math.max(...result.rows.filter((r) => r.deliverable).map((r) => r.coverage));
  assert.equal(best.coverage, maxCoverage);
});

test('rows carry the chain flags and the price list provenance; products that left the catalog are reported, not priced', () => {
  const chains = seed.chains.map((c) => (c.id === 'ramilevy' ? { ...c, pickupOnly: true, parent: 'shufersal' } : c));
  const cart = { lines: [{ productId: 'milk-3', qty: 1 }, { productId: 'vanished', qty: 2 }] };
  const result = compareCart({ cart, chains, mapping, address: { city: 'תל אביב' } });
  assert.equal(result.itemCount, 1);
  assert.deepEqual(result.unknownProducts, [{ productId: 'vanished', qty: 2 }]);
  const rami = result.rows.find((r) => r.chainId === 'ramilevy');
  assert.deepEqual([rami.pickupOnly, rami.inStoreOnly, rami.parent], [true, false, 'shufersal']);
  assert.equal(result.rows.find((r) => r.chainId === 'shufersal').pickupOnly, false);
  assert.equal(rami.priceList.generatedAt, '2026-09-07T00:00:00.000Z');
  assert.equal(rami.priceList.store, null, 'seeded catalogs have no store');
  assert.ok(rami.lines.every((l) => l.productId !== 'vanished'));
  assert.equal(rami.isComplete, true, 'a product gone from the catalog does not count as missing at every chain');
  assert.equal(rami.total, 1);
});

test('an unverified delivery fee stays out of the total, and an unknown minimum raises no warning', () => {
  const chains = [
    { id: 'known', name: 'Known', branches: [{ id: 'k1', name: 'B', city: 'תל אביב', deliveryFee: 35.9, minOrder: 250, deliveryTerms: { verifiedAt: '2026-09-20', source: 'https://example.test/terms' } }] },
    { id: 'unknown', name: 'Unknown', branches: [{ id: 'u1', name: 'B', city: 'תל אביב', deliveryFee: null, minOrder: null, deliveryTerms: { verified: false } }] },
  ];
  // Both need a price list of their own, or the comparison drops them for having none.
  const engine = new MappingEngine({ ...seed, catalogs: { known: seed.catalogs.shufersal, unknown: seed.catalogs.shufersal } });
  const cart = { lines: [{ productId: 'milk-3', qty: 1 }] };
  const rows = compareCart({ cart, chains, mapping: engine }).rows;
  const unknown = rows.find((r) => r.chainId === 'unknown');
  const known = rows.find((r) => r.chainId === 'known');
  assert.equal(unknown.deliveryKnown, false);
  assert.equal(unknown.deliveryFee, 0, 'nothing invented');
  assert.equal(unknown.grandTotal, unknown.subtotal);
  assert.equal(unknown.belowMinOrder, false, 'an unknown minimum never warns');
  assert.equal(known.deliveryKnown, true);
  assert.equal(known.deliveryTerms.verifiedAt, '2026-09-20');
  assert.equal(known.belowMinOrder, true, 'a verified minimum still warns');
});

test('the customer chooses whether the delivery fee counts in the ranking (decision 20.9)', () => {
  // A pickup chain charges no delivery, so counting the fee hands it the comparison even when its
  // shopping costs more. Neither reading is wrong, so both are offered.
  const chains = [
    { id: 'delivers', name: 'Delivers', branches: [{ id: 'd1', name: 'B', city: 'תל אביב', deliveryFee: 35.9, minOrder: null }] },
    { id: 'collect', name: 'Collect', pickupOnly: true, branches: [{ id: 'c1', name: 'B', city: 'תל אביב', deliveryFee: 0, minOrder: null }] },
  ];
  const engine = new MappingEngine({ ...seed, catalogs: { delivers: seed.catalogs.ramilevy, collect: seed.catalogs.shufersal } });
  const cart = { lines: [{ productId: 'milk-3', qty: 1 }] };
  const byTotal = compareCart({ cart, chains, mapping: engine });
  const byGoods = compareCart({ cart, chains, mapping: engine, ranking: 'goods' });
  assert.equal(byTotal.ranking, 'total');
  assert.equal(byGoods.ranking, 'goods');
  const cheaperGoods = byGoods.rows.find((r) => r.isBestValue);
  const cheaperTotal = byTotal.rows.find((r) => r.isBestValue);
  assert.equal(cheaperGoods.chainId, 'delivers', 'its shopping is cheaper');
  assert.equal(cheaperTotal.chainId, 'collect', 'but the fee hands it to the pickup chain');
  assert.equal(byGoods.rows[0].chainId, 'delivers', 'the order follows the choice too');
});

test('a collection point charges its pickup fee, never a delivery fee of zero (22.9)', () => {
  // Yochananof's terms add ₪15 "דמי שירות" to every pickup order. Before 22.9 its branches carried
  // deliveryFee: 0 with deliveryKnown: true, and that zero won a 12-item basket by ₪29.40.
  const chains = [
    { id: 'delivers', name: 'Delivers', branches: [{ id: 'd1', name: 'B', city: 'תל אביב', fulfilment: 'delivery', deliveryFee: 10, minOrder: null }] },
    { id: 'collect', name: 'Collect', pickupOnly: true, branches: [{ id: 'c1', name: 'B', city: 'תל אביב', fulfilment: 'pickup', deliveryFee: null, deliveryKnown: false, pickupFee: 15, pickupFeeKnown: true, freeDeliveryAbove: 0 }] },
    { id: 'collectUnknown', name: 'Collect?', pickupOnly: true, branches: [{ id: 'c2', name: 'B', city: 'תל אביב', deliveryFee: null }] },
  ];
  const engine = new MappingEngine({ ...seed, catalogs: { delivers: seed.catalogs.ramilevy, collect: seed.catalogs.shufersal, collectUnknown: seed.catalogs.shufersal } });
  const cart = { lines: [{ productId: 'milk-3', qty: 1 }] };
  const rows = compareCart({ cart, chains, mapping: engine }).rows;
  const collect = rows.find((r) => r.chainId === 'collect');
  const unknown = rows.find((r) => r.chainId === 'collectUnknown');
  const delivers = rows.find((r) => r.chainId === 'delivers');
  assert.deepEqual([collect.feeType, collect.deliveryFee, collect.pickupFee, collect.deliveryKnown], ['pickup', 15, 15, true]);
  assert.equal(collect.grandTotal, Math.round((collect.subtotal + 15) * 100) / 100, 'the pickup fee enters the total');
  assert.equal(collect.freeDelivery, false, 'a free-delivery threshold means nothing to a pickup order');
  assert.deepEqual([unknown.feeType, unknown.deliveryFee, unknown.deliveryKnown], ['pickup', 0, false], 'no pickup fee published = unknown, not free');
  assert.deepEqual([delivers.feeType, delivers.deliveryFee, delivers.pickupFee], ['delivery', 10, null]);
});

test('a promotion capped at maxQty is shared by every basket line it prices (receipt audit 27.11.2026, capPools)', () => {
  // milk 3% and milk 1% at shufersal (6.9 each, no promotions in the seed) put under one capped promotion
  const items = mapping.catalogs.shufersal.items.filter((i) => ['7290000042220', '7290000103211'].includes(i.gtin));
  assert.equal(items.length, 2);
  const saved = items.map((i) => i.promotions);
  const rule = { type: 'unit', minQty: 1, unitPrice: 4.9, maxQty: 2, promotionId: 'seed-cap-2', description: 'חלב ב-4.90 מוגבל 2 יח\'' };
  for (const i of items) i.promotions = [rule];
  try {
    const cart = { lines: [{ productId: 'milk-3', qty: 2 }, { productId: 'milk-1', qty: 1 }] };
    const shufersal = compareCart({ cart, chains: seed.chains, mapping }).rows.find((r) => r.chainId === 'shufersal');
    const [three, one] = shufersal.lines;
    assert.equal(three.lineTotal, 9.8, 'the earlier line keeps both units inside the cap');
    assert.equal(one.lineTotal, 6.9, 'the third unit pays the shelf price');
    assert.equal(one.promo, null);
    assert.equal(one.promoDetail, null);
    assert.deepEqual(one.pooled, { promotionId: 'seed-cap-2', with: [three.name] });
    assert.equal(three.promoDetail.maxQty, 2);
    assert.equal(shufersal.subtotal, 16.7);
  } finally {
    items.forEach((i, n) => { i.promotions = saved[n]; });
  }
});

test('a "מגוון" bundle covers the dearest units and leaves the cheapest at shelf price (receipt audit 28.11.2026, findings 256-258)', () => {
  // milk 3% (6.9) and white cheese (5.7) at shufersal put under one "4 ב-20" promotion, three of each
  const items = mapping.catalogs.shufersal.items.filter((i) => ['7290000042220', '7290000042510'].includes(i.gtin));
  assert.equal(items.length, 2);
  const saved = items.map((i) => i.promotions);
  const rule = { type: 'multi', minQty: 4, totalPrice: 20, promotionId: 'seed-pool-4', description: '4 ב-20 מגוון' };
  for (const i of items) i.promotions = [rule];
  try {
    const cart = { lines: [{ productId: 'milk-3', qty: 3 }, { productId: 'white-cheese', qty: 3 }] };
    const shufersal = compareCart({ cart, chains: seed.chains, mapping }).rows.find((r) => r.chainId === 'shufersal');
    const [milk, cheese] = shufersal.lines;
    // bundle: 6.9 x3 + 5.7 = 26.4 -> 20, two cheeses left at 5.7: 31.4 (the old order, dearest left out: 33.8)
    assert.equal(shufersal.subtotal, 31.4);
    assert.equal(Math.round((milk.lineTotal + cheese.lineTotal) * 100) / 100, 31.4);
    assert.ok(milk.savings > 0 && cheese.savings > 0, 'shares pro rata to shelf value: no line pays above its shelf price');
    assert.ok(milk.lineTotal < 20.7 && cheese.lineTotal < 17.1);
    assert.deepEqual(milk.pooled, { promotionId: 'seed-pool-4', with: [cheese.name] });
    assert.equal(milk.promoDetail.promotionId, 'seed-pool-4');
  } finally {
    items.forEach((i, n) => { i.promotions = saved[n]; });
  }
});
