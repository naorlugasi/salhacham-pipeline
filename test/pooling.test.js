import test from 'node:test';
import assert from 'node:assert/strict';
import { poolBundles, capPools } from '../src/pricing/pooling.js';
import { priceLine, round2 } from '../src/pricing/promotions.js';

const multi = { type: 'multi', minQty: 3, totalPrice: 10, promotionId: 'P1', description: '3 ב-10 מגוון' };
const line = (name, qty, unitPrice, promos) => ({ name, qty, unitPrice, lineTotal: qty * unitPrice, savings: 0, promo: null, _promos: promos, _weighted: false });

test('two lines of the same "3 ב-10" promotion pool their units', () => {
  const a = line('A', 2, 4.9, [multi]); const b = line('B', 1, 5.9, [multi]);
  const extra = poolBundles([a, b]);
  assert.equal(extra, 5.7, '4.9+4.9+5.9 = 15.7 → 10');
  assert.equal(a.lineTotal + b.lineTotal, 10);
  assert.equal(a.promo, '3 ב-10 מגוון');
  assert.deepEqual(a.pooled, { promotionId: 'P1', with: ['B'] });
  assert.equal(a.savings + b.savings, 5.7);
});

// 28.11.2026 (receipt audit findings 256-258, "6 ב 20" chips): the bundles cover the dearest units, the cheapest
// are left over - the lowest total the rule allows. Until then the dearest unit was the leftover (16 here).
test('leftover units stay at shelf price - the cheapest ones; the bundle covers the dearest', () => {
  const a = line('A', 2, 4, [multi]); const b = line('B', 2, 6, [multi]);
  assert.equal(poolBundles([a, b]), 6, '20 at shelf -> 14');
  assert.equal(round2(a.lineTotal + b.lineTotal), 14, '4 units: one bundle of 6+6+4 for 10 + a 4 ₪ unit left over');
  // shares stay pro rata to shelf value, so no line pays more than its shelf price
  assert.equal(a.lineTotal, 5.6);
  assert.equal(b.lineTotal, 8.4);
  assert.ok(a.savings > 0 && b.savings > 0);
});

test('a "6 ב-20" over nine bags of two prices: one bundle of the six dearest, three cheapest at shelf', () => {
  const six = { type: 'multi', minQty: 6, totalPrice: 20, promotionId: 'P6', description: '6 ב-20' };
  const lines = [line('A', 3, 4, [six]), line('B', 3, 4, [six]), line('C', 3, 5.9, [six])];
  const shelf = 4 * 6 + 5.9 * 3;
  const extra = poolBundles(lines);
  // dearest six: 5.9 x3 + 4 x3 = 29.7 -> 20; leftover three at 4 = 12. The old order: 20 + 5.9 x3 = 37.7.
  assert.equal(round2(lines.reduce((s, l) => s + l.lineTotal, 0)), 32);
  assert.equal(extra, round2(shelf - 32));
  for (const l of lines) assert.ok(l.savings >= 0 && l.lineTotal <= l.unitPrice * l.qty);
});

test('a bundle that costs more than its units is not formed, even among the dearest', () => {
  const pricey = { type: 'multi', minQty: 2, totalPrice: 9, promotionId: 'P7' };
  const a = line('A', 1, 6, [pricey]); const b = line('B', 1, 6, [pricey]); const c = line('C', 2, 4, [pricey]);
  c.lineTotal = 8; // 2 x 4 = 8 is below "2 ב-9": C alone takes no bundle
  poolBundles([a, b, c]);
  // units 6,6,4,4: the first bundle (12 -> 9) saves, a second (8 -> 9) would cost more: 9 + 4 + 4 = 17, not 18
  assert.equal(sum3([a, b, c]), 17);
});

test('2+1 across items: the cheapest unit is free', () => {
  const free = { type: 'bundleFree', minQty: 3, freeQty: 1, promotionId: 'P2' };
  const a = line('A', 2, 10, [free]); const b = line('B', 1, 7, [free]);
  poolBundles([a, b]);
  assert.equal(a.lineTotal + b.lineTotal, 20);
});

test('no pooling when a line alone already gets the deal, for club/maxQty rules, weighted or fractional lines, or a single line', () => {
  const a = line('A', 3, 4.9, [multi]); a.lineTotal = 10; a.savings = 4.7; const b = line('B', 1, 4.9, [multi]);
  assert.equal(poolBundles([a, b]), 0.0 + poolBundles([]), 'A already priced at 10 and B alone is 4.9: pooling 4 equal units gives 10 + 4.9, no gain');
  const club = { ...multi, club: true }; const c1 = line('C', 2, 4.9, [club]); const c2 = line('D', 1, 4.9, [club]);
  assert.equal(poolBundles([c1, c2]), 0);
  const capped = { ...multi, maxQty: 3 }; const d1 = line('E', 2, 4.9, [capped]); const d2 = line('F', 1, 4.9, [capped]);
  assert.equal(poolBundles([d1, d2]), 0);
  const w = line('W', 2, 4.9, [multi]); w._weighted = true; const w2 = line('W2', 1, 4.9, [multi]);
  assert.equal(poolBundles([w, w2]), 0);
  assert.equal(poolBundles([line('S', 2, 4.9, [multi])]), 0);
});

test('a line joins only one pool: the best one', () => {
  const p2 = { type: 'multi', minQty: 2, totalPrice: 8, promotionId: 'P9' };
  const a = line('A', 1, 5, [multi, p2]); const b = line('B', 2, 5, [multi]); const c = line('C', 1, 5, [p2]);
  poolBundles([a, b, c]);
  // pool P1 (A+B, 3 units → 10, gain 5) beats P9 (A+C, 2 units → 8, gain 2); C stays alone
  assert.equal(a.lineTotal + b.lineTotal, 10);
  assert.equal(c.lineTotal, 5);
  assert.equal(c.pooled, undefined);
});

// capPools (27.11.2026): a promotion's maxQty is shared by every basket line it prices.
// Lines are priced by the real priceLine(), as src/pricing/compare.js does, so `_rule` is what the register applied.
const priced = (name, qty, unitPrice, promos, weighted = false) => {
  const r = priceLine({ unitPrice, qty, promotions: promos, isWeighted: weighted });
  return { name, qty, unitPrice, lineTotal: r.total, savings: r.savings, promo: r.promoText, hint: null, club: null, _promos: promos, _weighted: weighted, _rule: r.promo };
};
const capped = { type: 'unit', minQty: 1, unitPrice: 4.9, maxQty: 2, promotionId: 'C1', description: '4.90 טבלאות מוגבל 2 יח\'' };

test('a capped promotion over three lines: two units at the promo price, the third at the shelf price', () => {
  const lines = [priced('A', 1, 9.9, [capped]), priced('B', 1, 9.9, [capped]), priced('C', 1, 9.9, [capped])];
  assert.equal(sum3(lines), 14.7, 'per line, each bar is inside its own cap');
  const delta = capPools(lines);
  assert.equal(delta, 5);
  assert.deepEqual(lines.map((l) => l.lineTotal), [4.9, 4.9, 9.9], 'equal shelf prices: the earlier lines keep the promotion');
  assert.deepEqual(lines.map((l) => l.savings), [5, 5, 0]);
  assert.equal(lines[2].promo, null);
  assert.equal(lines[2]._rule, null, 'promoDetail of the line outside the cap is null');
  assert.equal(lines[0]._rule, capped);
  assert.deepEqual(lines[2].pooled, { promotionId: 'C1', with: ['A', 'B'] });
});

// 28.11.2026 (audit findings 256-258): the units the promotion saves most on are inside the cap. Until then the
// dearest units stayed outside ([1.9, 8, 3.8] here).
test('the units the capped promotion saves most on are inside the cap; ties go to the earlier line', () => {
  const rule = { type: 'unit', minQty: 1, unitPrice: 1.9, maxQty: 3, promotionId: 'C2' };
  const lines = [priced('A', 1, 3.3, [rule]), priced('B', 2, 4.0, [rule]), priced('C', 2, 3.3, [rule])];
  capPools(lines);
  // 5 units, cap 3: both 4.0 units (saving 2.1) and the earlier 3.3 unit get 1.9; C's two 3.3 units pay the shelf price
  assert.deepEqual(lines.map((l) => l.lineTotal), [1.9, 3.8, 6.6]);
  assert.equal(lines[2].promo, null);
  assert.equal(lines[2]._rule, null);
  assert.equal(lines[1]._rule, rule);
  for (const l of lines) assert.ok(l.savings >= 0);
});

test('a percent cap: the dearest units are inside; a unit rule above the shelf price wastes no cap', () => {
  const pct = { type: 'percent', minQty: 1, percent: 50, maxQty: 2, promotionId: 'C5' };
  const a = priced('A', 2, 4, [pct]); const b = priced('B', 1, 10, [pct]);
  capPools([a, b]);
  assert.deepEqual([a.lineTotal, b.lineTotal], [6, 5], 'B (saves 5) and one A unit (saves 2) inside; one A unit at 4');
  const unit = { type: 'unit', minQty: 1, unitPrice: 5, maxQty: 2, promotionId: 'C6' };
  const lines = [priced('A', 1, 4.5, [unit]), priced('B', 1, 9, [unit]), priced('C', 1, 8, [unit])];
  capPools(lines);
  assert.deepEqual(lines.map((l) => l.lineTotal), [4.5, 5, 5], 'A saves nothing at 5: B and C keep the promotion');
});

test('a capped bundle rule takes the dearest units into the cap', () => {
  const rule = { type: 'multi', minQty: 2, totalPrice: 10, maxQty: 2, promotionId: 'C7' };
  const lines = [priced('A', 2, 6, [rule]), priced('B', 2, 7, [rule]), priced('C', 2, 8, [rule])];
  assert.equal(sum3(lines), 30, 'per line each pair is one bundle inside its own cap');
  capPools(lines);
  assert.deepEqual(lines.map((l) => l.lineTotal), [12, 14, 10], 'the one bundle the cap allows covers C (16 -> 10); the old order gave A (40 in all)');
  assert.equal(lines[0]._rule, null);
  assert.equal(lines[2]._rule, rule);
});

test('a line partly inside the cap keeps the promotion for its inside units only', () => {
  const rule = { type: 'percent', minQty: 1, percent: 50, maxQty: 3, promotionId: 'C3' };
  const a = priced('A', 2, 10, [rule]); const b = priced('B', 2, 10, [rule]);
  assert.equal(a.lineTotal + b.lineTotal, 20);
  capPools([a, b]);
  assert.equal(a.lineTotal, 10);
  assert.equal(b.lineTotal, 15, 'one unit at 5, one at the shelf 10');
  assert.equal(b.savings, 5);
  assert.equal(b._rule, rule);
});

test('a capped bundle rule: only maxQty units across the lines form bundles', () => {
  const rule = { type: 'multi', minQty: 2, totalPrice: 10, maxQty: 4, promotionId: 'C4' };
  const lines = [priced('A', 2, 6, [rule]), priced('B', 2, 6, [rule]), priced('C', 2, 6, [rule])];
  assert.equal(sum3(lines), 30);
  capPools(lines);
  assert.equal(sum3(lines), 32, 'two bundles of 2 for 10 + 2 units at 6');
});

test('caps are not pooled for club rules, weighted or fractional lines, other promotionIds, or a basket inside the cap', () => {
  const club = { ...capped, club: true };
  const c = [priced('A', 1, 9.9, [club]), priced('B', 1, 9.9, [club]), priced('C', 1, 9.9, [club])];
  assert.equal(capPools(c), 0);
  const w = [priced('W1', 1, 9.9, [capped], true), priced('W2', 1, 9.9, [capped], true), priced('W3', 1, 9.9, [capped], true)];
  assert.equal(capPools(w), 0, 'weighed lines never pool');
  const other = { ...capped, promotionId: 'C9' };
  assert.equal(capPools([priced('A', 1, 9.9, [capped]), priced('B', 1, 9.9, [other]), priced('C', 1, 9.9, [capped])]), 0);
  assert.equal(capPools([priced('A', 1, 9.9, [capped]), priced('B', 1, 9.9, [capped])]), 0, '2 units, cap 2');
  const single = priced('S', 5, 9.9, [capped]);
  assert.equal(single.lineTotal, 4.9 * 2 + 9.9 * 3, 'one line: priceLine already caps it');
  assert.equal(capPools([single]), 0);
  const uncapped = { ...capped, maxQty: undefined };
  assert.equal(capPools([priced('A', 1, 9.9, [uncapped]), priced('B', 1, 9.9, [uncapped]), priced('C', 1, 9.9, [uncapped])]), 0);
});

test('a line whose winning rule is another promotion does not use up the cap', () => {
  const better = { type: 'unit', minQty: 1, unitPrice: 3, promotionId: 'X' };
  const lines = [priced('A', 1, 9.9, [capped, better]), priced('B', 1, 9.9, [capped]), priced('C', 1, 9.9, [capped])];
  assert.equal(lines[0]._rule, better);
  assert.equal(capPools(lines), 0, 'only B and C use C1: 2 units, inside the cap of 2');
});

test('the cap clears a "take one more" hint for the same promotion and keeps the club saving honest', () => {
  const lines = [priced('A', 1, 9.9, [capped]), priced('B', 1, 9.9, [capped]), priced('C', 1, 9.9, [capped])];
  lines[2].hint = { addQty: 1, lineTotal: 9.8, promo: lines[2].promo };
  lines[2].club = { lineTotal: 3.9, promo: 'מועדון', savings: 1 };
  capPools(lines);
  assert.equal(lines[2].hint, null);
  assert.equal(lines[2].club.savings, 6);
});

// Review fixes 27.11.2026, on shapes seen in the real catalogues (frozen 19.11 snapshot).
test('one promotionId with two rule shapes: each shape keeps its own rule, and line order does not matter', () => {
  // yochananof 374217 "עד 6 יח'": "3 ב-18" on the cheaper items, "18 ₪ ליחידה בקניית 3" on the dearer ones
  const m = { type: 'multi', minQty: 3, totalPrice: 18, maxQty: 6, promotionId: 'Y1' };
  const u = { type: 'unit', minQty: 3, unitPrice: 18, maxQty: 6, promotionId: 'Y1' };
  for (const flip of [false, true]) {
    const a = priced('A', 4, 11.9, [m]); const b = priced('B', 4, 18.1, [u]);
    const lines = flip ? [b, a] : [a, b];
    assert.equal(sum3(lines), 101.9);
    assert.equal(capPools(lines), 0, 'no item is priced with another item\'s rule');
    assert.equal(a.lineTotal, 29.9);
    assert.equal(b.lineTotal, 72);
    assert.ok(a.savings >= 0 && b.savings >= 0);
  }
});

test('units outside the cap still get the line\'s other, uncapped promotion', () => {
  // osherad: "קנור 7.9 מוג 3" on items that also carry "2 ב 20"
  const k = { type: 'unit', minQty: 1, unitPrice: 7.9, maxQty: 3, promotionId: 'K1' };
  const t = { type: 'multi', minQty: 2, totalPrice: 20, promotionId: 'T1', description: '2 ב 20' };
  const two = [priced('A', 3, 11.9, [k, t]), priced('B', 2, 11.9, [k, t])];
  assert.equal(capPools(two), 4.2);
  assert.deepEqual(two.map((l) => l.lineTotal), [23.7, 20], 'B: its own "2 ב 20", not the shelf 23.8');
  assert.equal(two[1]._rule, t);
  assert.equal(two[1].promo, '2 ב 20');
  const three = [priced('A', 2, 11.9, [k, t]), priced('B', 2, 11.9, [k, t]), priced('C', 2, 11.9, [k, t])];
  capPools(three);
  assert.deepEqual(three.map((l) => l.lineTotal), [15.8, 19.8, 20], 'B: one unit inside at 7.9 + one at the shelf beats its 2 ב 20');
  assert.equal(three[1]._rule, k);
});

test('a line better off without the capped promotion leaves the pool and frees its units', () => {
  const k = { type: 'unit', minQty: 1, unitPrice: 7.9, maxQty: 3, promotionId: 'K1' };
  const t = { type: 'multi', minQty: 2, totalPrice: 19, promotionId: 'T1' };
  const a = priced('A', 2, 11.9, [k]); const b = priced('B', 2, 11.9, [k, t]);
  assert.equal(capPools([a, b]), 3.2);
  assert.equal(a.lineTotal, 15.8, 'A keeps both units inside the cap');
  assert.equal(b.lineTotal, 19, 'B: 2 ב-19 beats 7.9 + 11.9');
  assert.equal(b._rule, t);
});

test('the club alternative is created when the capped regular price rises above it', () => {
  const clubRule = { type: 'unit', minQty: 1, unitPrice: 8.9, club: true, clubLabel: 'מועדון', promotionId: 'CL' };
  const lines = [priced('A', 1, 9.9, [capped, clubRule]), priced('B', 1, 9.9, [capped, clubRule]), priced('C', 1, 9.9, [capped, clubRule])];
  assert.equal(lines[2].club, null, 'per line the regular 4.9 beats the club 8.9');
  capPools(lines);
  assert.equal(lines[2].lineTotal, 9.9);
  assert.equal(lines[2].club.lineTotal, 8.9);
  assert.equal(lines[2].club.savings, 1);
  assert.equal(lines[2].club.label, 'מועדון');
  assert.equal(lines[2]._clubRule, clubRule);
  assert.equal(lines[0].club, null, 'inside the cap the regular price still beats the club');
});

function sum3(lines) { return Math.round(lines.reduce((s, l) => s + l.lineTotal, 0) * 100) / 100; }
