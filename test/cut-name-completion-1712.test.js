// A name cut at 20 characters by a chain's price file gives way to a same-barcode name that completes it (QA, main 17.12.2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completeCutName, buildProducts } from '../scripts/build-products.mjs';

test('a completer keeps every word, extends the last one, and is 3+ characters longer', () => {
  assert.equal(completeCutName('ביסלי מוגזמים בטעם מ', ['ביסלי מוגזמים בטעם מלפפון חמוץ 60 גרם']), 'ביסלי מוגזמים בטעם מלפפון חמוץ 60 גרם');
  assert.equal(completeCutName('אפרופו שוקולד לבן 40', ['אפרופו שוקולד לבן 40 גרם']), 'אפרופו שוקולד לבן 40 גרם');
  assert.equal(completeCutName('בייגלה שטוחים בטעם ת', ['אסם בייגלה שטוחים בטעם תאילנדי 270 גר']), 'אסם בייגלה שטוחים בטעם תאילנדי 270 גר');
});

test('differently worded, barely longer, or not 20 long: the name stands', () => {
  assert.equal(completeCutName('פריסקיז גרייבי 156 ג', ['מזון לח לחתול נתחי סלמון']), 'פריסקיז גרייבי 156 ג');
  assert.equal(completeCutName('כוורת 9 תאים קלאס יח', ["כוורת 9 תאים קלאס יח'"]), 'כוורת 9 תאים קלאס יח');
  assert.equal(completeCutName('ביסלי גריל 70 גרם', ['ביסלי גריל 70 גרם אסם']), 'ביסלי גריל 70 גרם');
});

test('in the build: three truncating chains no longer outvote the full name', () => {
  const gtin = '7290000068176';
  const rows = [['carrefour', 'ביסלי מוגזמים בטעם מ'], ['osherad', 'ביסלי מוגזמים בטעם מ'], ['keshet', 'ביסלי מוגזמים בטעם מ'], ['tivtaam', 'ביסלי מוגזמים בטעם מלפפון חמוץ 60 גרם']];
  const chains = Object.fromEntries(rows.map(([c, name]) => [c, { catalog: { items: [{ gtin, name, price: 5, isWeighted: false }] }, online: null }]));
  const p = buildProducts(chains, { report: {} }).find((x) => x.gtin === gtin);
  assert.match(p.name, /מלפפון חמוץ/);
});
