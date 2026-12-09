import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brandsFromNames } from '../src/catalog/brandFromName.js';

let seq = 0;
const p = (name, brand = null) => ({ id: `g${++seq}`, gtin: String(7290000000000 + seq), name, brand });
const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));

test('a known brand written in the name fills an empty brand', () => {
  const haribo = many(6, (i) => p(`הריבו דובונים ${i} גרם`, 'הריבו'));
  const gap = p('סוכריות גומי הריבו קולה 100 גרם');
  const got = brandsFromNames([...haribo, gap]);
  assert.equal(got.get(gap.id), 'הריבו');
  assert.equal(got.size, 1, 'a product that has a brand is never touched');
});

test('a brand of fewer than five products fills nothing', () => {
  const few = many(4, (i) => p(`הריבו דובונים ${i}`, 'הריבו'));
  const gap = p('סוכריות גומי הריבו');
  assert.equal(brandsFromNames([...few, gap]).size, 0);
});

test('a product word that other brands also write in their names is not a brand', () => {
  const organic = many(6, (i) => p(`קמח אורגני ${i}`, 'אורגני'));
  const others = many(6, (i) => p(`טחינה אורגני ${i}`, `מותג${i}`));
  const gap = p('עדשים אורגני 500 גרם');
  assert.equal(brandsFromNames([...organic, ...others, gap]).size, 0);
});

test('a brand its own products never write in their names fills nothing', () => {
  const silent = many(6, (i) => p(`שוקולד חלב ${i}`, 'שטראוס'));
  const gap = p('גבינה שטראוס 250 גרם');
  assert.equal(brandsFromNames([...silent, gap]).size, 0);
});

test('whole words only', () => {
  const brand = many(6, (i) => p(`דגני בוקר תלמה ${i}`, 'תלמה'));
  const gap = p('עוגיות מתלמהון 200 גרם');
  assert.equal(brandsFromNames([...brand, gap]).size, 0);
});

test('the longer phrase wins, and two brands of one length leave the field empty', () => {
  const short = many(6, (i) => p(`קפה עלית ${i}`, 'עלית'));
  const long = many(6, (i) => p(`חטיף עלית פסק זמן ${i}`, 'עלית פסק זמן'));
  // 'עלית' is in the names of the other brand too, so alone it would fail; give it enough own products
  const more = many(80, (i) => p(`שוקולד עלית מריר ${i}`, 'עלית'));
  const gap = p('וופל עלית פסק זמן 45 גרם');
  assert.equal(brandsFromNames([...short, ...more, ...long, gap]).get(gap.id), 'עלית פסק זמן');

  const a = many(6, (i) => p(`מרק אסם ${i}`, 'אסם'));
  const b = many(6, (i) => p(`מרק תלמ ${i}`, 'תלמ'));
  const both = p('מארז אסם תלמ 2 יח');
  assert.equal(brandsFromNames([...a, ...b, both]).has(both.id), false);
});

test('products without a barcode are neither evidence nor filled', () => {
  const haribo = many(6, (i) => ({ ...p(`הריבו ${i}`, 'הריבו'), gtin: null }));
  const gap = p('סוכריות הריבו');
  assert.equal(brandsFromNames([...haribo, gap]).size, 0);
  const real = many(6, (i) => p(`הריבו דובונים ${i}`, 'הריבו'));
  const weighed = { id: 'c1', gtin: null, name: 'הריבו במשקל', brand: null };
  assert.equal(brandsFromNames([...real, weighed]).size, 0);
});

test('a brand name listed as an everyday word is never read from a name', () => {
  const candles = many(6, (i) => p(`נרות שבת מנורה ${i}`, 'מנורה'));
  const lamp = p('מנורה גמבו 40W');
  assert.equal(brandsFromNames([...candles, lamp]).get(lamp.id), 'מנורה');
  assert.equal(brandsFromNames([...candles, lamp], { notBrands: ['מנורה'] }).size, 0);
});

test('the shipped word list parses and holds plain strings', async () => {
  const { readFileSync } = await import('node:fs');
  const j = JSON.parse(readFileSync(new URL('../config/products/brand-from-name.json', import.meta.url), 'utf8'));
  assert.ok(Array.isArray(j.notBrands) && j.notBrands.length > 0);
  for (const w of j.notBrands) assert.equal(typeof w, 'string');
});
