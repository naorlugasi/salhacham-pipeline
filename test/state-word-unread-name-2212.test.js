import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts } from '../src/catalog/concepts.js';
import { buildProducts } from '../scripts/build-products.mjs';

/**
 * 22.12.2026 (products session; backend's empty meat cells): a chain name that reads as no concept of its own still
 * states the barcode's fresh/frozen state, when it shares a word with the names the barcode was voted from. Victory's
 * "טחון בקר 1 קג מחפוד קפוא עוף ירושלים" reads as nothing (the maker's "עוף" trips the beef guard), so its "קפוא" was
 * never counted and 7290002105749 stayed fresh beef-ground at every chain. Names are the chains' own, published 22.12.
 */
const concepts = loadConcepts();
const unit = (gtin, name, price) => ({ storeItemId: gtin, code: gtin, gtin, name, brand: 'לא ידוע', price, isWeighted: false, unit: "יח'", inStock: true, promotions: [] });
const chain = (chainId, items) => ({ catalog: { chainId, storeId: '1', items }, online: null });
const productOf = (gtin, names, price = 55) => {
  const chains = Object.fromEntries(Object.entries(names).map(([chainId, name]) => [chainId, chain(chainId, [unit(gtin, name, price)])]));
  return buildProducts(chains, { minChains: 1, concepts }).find((p) => p.gtin === gtin);
};

test('22.12 an unread name that shares the product\'s words states its frozen word for the barcode', () => {
  const names = {
    carrefour: 'טחון בקר 100% בשר 1',
    hazihinam: 'בקר טחון גלאט הרב מחפוד',
    ramilevy: 'בשר טחון נקי 1 ק"ג מ',
    victory: 'טחון בקר 1 קג מחפוד קפוא עוף ירושלים',
  };
  assert.equal(productOf('7290002105749', names).conceptId, 'beef-ground-frozen');
  const { victory, ...rest } = names;
  assert.equal(productOf('7290002105749', rest).conceptId, 'beef-ground', 'no name says frozen');
});

test('22.12 an unread name that shares no word with the product says nothing (a reused barcode)', () => {
  const p = productOf('7290002105749', { carrefour: 'טחון בקר 100% בשר 1', hazihinam: 'בקר טחון גלאט הרב מחפוד', victory: 'מגש פיצה משפחתית קפואה' });
  assert.equal(p.conceptId, 'beef-ground');
});

test('22.12 a fresh word on another name still settles nothing', () => {
  const p = productOf('7290002105749', { carrefour: 'טחון בקר טרי 1 קג', hazihinam: 'בקר טחון גלאט הרב מחפוד', victory: 'טחון בקר 1 קג מחפוד קפוא עוף ירושלים' });
  assert.equal(p.conceptId, 'beef-ground');
});
