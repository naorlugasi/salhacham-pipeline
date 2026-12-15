import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractAttrs } from '../src/catalog/attrs.js';
import { buildProducts } from '../scripts/build-products.mjs';

test('15.12: a state word is read on food, כללי and pets only - Disney "פרוזן" on brush heads is a name', () => {
  assert.equal(extractAttrs(['ראשי מברשת אורל בי פרוזן'], { category: 'טיפוח ויופי' }).attrs.state, undefined);
  assert.equal(extractAttrs(['צבע לשיער חום קפוא'], { category: 'טיפוח ויופי' }).attrs.state, undefined);
  assert.equal(extractAttrs(['אוכמניות פרוזן'], { category: 'ירקות ופירות' }).attrs.state, 'frozen');
  assert.equal(extractAttrs(['שום קפוא'], { category: 'כללי' }).attrs.state, 'frozen');
  assert.equal(extractAttrs(['אוכמניות פרוזן'], {}).attrs.state, 'frozen', 'no category: read as before');
});

test('15.12: a piece count on a shared produce code needs a strict majority of chain families', () => {
  const row = (name, price) => ({ gtin: '7290000000411', name, price, isWeighted: false });
  const chains = (rows) => Object.fromEntries(rows.map(([c, name, price]) => [c, { catalog: { items: [row(name, price)] }, online: null }]));
  const garlic = (rows) => buildProducts(chains(rows), { report: {} }).find((p) => p.gtin === '7290000000411');
  const one = garlic([['osherad', 'שום 4 ראשים', 5.9], ['shufersal', 'שום יבש', 6.4], ['yochananof', 'מארז שום יבש', 3.5], ['ramilevy', 'שום יבש יבוא', 2.5]]);
  assert.equal(one.size, null);
  const most = garlic([['osherad', 'שום 4 ראשים', 5.9], ['shufersal', 'שום 4 ראשים', 6.4], ['yochananof', 'מארז שום 4 ראשים', 6.5], ['ramilevy', 'שום יבש', 2.5]]);
  assert.equal(most.size?.count, 4);
});
