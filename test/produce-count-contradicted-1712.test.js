// A produce product whose chain names contradict each other on the piece count has no size (main session 17.12.2026,
// products' rule): Osher Ad's "שום 4 ראשים" against Yochananof's "שום יבש יחידה" on 5827076685376 published count 4.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildProducts } from '../scripts/build-products.mjs';

const GTIN = '5827076685376';
const chains = (rows) => Object.fromEntries(rows.map(([c, name, price]) => [c, { catalog: { items: [{ gtin: GTIN, name, price, isWeighted: false }] }, online: null }]));
const build = (rows) => buildProducts(chains(rows), { report: {} }).find((p) => p.gtin === GTIN);

test('a count above one against a name that states a single piece: no size, from any tier', () => {
  const p = build([['osherad', 'שום 4 ראשים', 5.9], ['yochananof', 'שום יבש יחידה', 2.9], ['shufersal', 'שום יבש', 3.2]]);
  assert.equal(p.category, 'ירקות ופירות');
  assert.equal(p.size, null);
  assert.equal(p.sizeSource, null);
});

test('no single-piece name: the count stands', () => {
  const p = build([['osherad', 'שום 4 ראשים', 5.9], ['yochananof', 'שום 4 ראשים', 6.1], ['shufersal', 'שום יבש', 3.2]]);
  assert.equal(p.size?.count ?? p.size?.value, 4);
});
