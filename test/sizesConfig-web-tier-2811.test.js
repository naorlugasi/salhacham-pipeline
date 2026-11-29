// Receipt audit r9 (28.11.2026): the reviewed web-tier file config/products/sizes.json - its shape and its new entries.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { packsOfPieces } from '../scripts/build-products.mjs';

const sizes = JSON.parse(readFileSync(new URL('../config/products/sizes.json', import.meta.url), 'utf8')).sizes;

test('no reviewed size is left in the old N x M shape: a count of pieces is { value: 1, count, perPack }', () => {
  for (const [gtin, e] of Object.entries(sizes)) {
    const s = e.size;
    if (s.unit === 'unit' && s.value > 1 && s.count > 1) assert.fail(`${gtin} still stored as ${s.count} x ${s.value}`);
  }
  assert.deepEqual(sizes['7296073277255'].size, { value: 1, unit: 'unit', count: 6, perPack: 72 });
  assert.deepEqual(sizes['7290017872070'].size, { value: 1, unit: 'unit', count: 3, perPack: 50 });
});

test('the published shape of a converted entry is what the old shape was published as (no change for the build)', () => {
  assert.deepEqual(packsOfPieces({ value: 72, unit: 'unit', count: 6 }), sizes['7296073277255'].size);
  assert.deepEqual(packsOfPieces(sizes['7296073277255'].size), sizes['7296073277255'].size);
});

test('every entry has a size well-formed enough to publish, a source and a date', () => {
  for (const [gtin, e] of Object.entries(sizes)) {
    assert.ok(/^\d{8,14}$/.test(gtin), gtin);
    assert.ok(e.size.value > 0 && ['g', 'ml', 'unit'].includes(e.size.unit) && Number.isInteger(e.size.count), gtin);
    assert.ok(e.source && /^\d{4}-\d{2}-\d{2}$/.test(e.since), gtin);
  }
});

test('the 28.11 web-tier entries carry the page they were read from; a lookup that found no number added nothing', () => {
  for (const g of ['7290019611066', '7290109062105', '7290003485024', '7290003485680']) {
    assert.match(sizes[g].source, new RegExp(`^https://www\\.cheapersal\\.co\\.il/product/${g}$`));
    assert.equal(sizes[g].since, '2026-11-28');
  }
  assert.deepEqual(sizes['7290109062105'].size, { value: 2000, unit: 'ml', count: 1 });
  // pages that print a unit but no number ("נפח: גרם"): no size means no size
  // (the three Tutti / popcorn barcodes are sized from hazihinam's own fields since 29.11 - size-units.json UQ:גרם - not from this file)
  for (const g of ['7290109064208', '7290109064222', '7290109064192']) assert.equal(sizes[g], undefined, g);
  // sugar: cheapersal prints no number, chp's page title states 1 ק"ג (read 29.11, receipt audit 204/209)
  assert.deepEqual(sizes['7290003485222'].size, { value: 1000, unit: 'g', count: 1 });
  assert.match(sizes['7290003485222'].source, /chp\.co\.il/);
  // garlic stays out (chp's 1 kg was wrong, r1)
  assert.equal(sizes['7290008101806'], undefined);
});
