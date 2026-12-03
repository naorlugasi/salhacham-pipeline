// 3.12.2026 (backend R3, Hazi Hinam receipt; Naor's rule the same day: a general fix, never one barcode): a name that
// ends in a bare number and no unit - Rami Levy's "פופקורן אורג500" - gave no size, and the line was refused on size.
// scripts/build-products.mjs reads such a number as the size in a food concept measured in grams or millilitres, and
// keeps it only when the product's price agrees with its concept's (implausibleBareSizes).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts } from '../src/catalog/concepts.js';
import { projectProduct, bareTrailingNumber, implausibleBareSizes } from '../scripts/build-products.mjs';

const concepts = loadConcepts();
const gOf = (names, price = 10) => ({
  chains: new Set(names.map((_, i) => `c${i}`)), names, named: names.map((name, i) => ({ chain: `c${i}`, name, brand: null })),
  brands: names.map(() => null), prices: names.map(() => price), weighted: 0, plFamilies: new Map(), chainFields: [], promoDescriptions: [],
});

test('bareTrailingNumber: the number a name ends in, glued or spaced, a multiple of 5 from 20 to 3000', () => {
  assert.equal(bareTrailingNumber('פופקורן אורג500'), 500);
  assert.equal(bareTrailingNumber('סוכריות גומי אבטיח 150'), 150);
  assert.equal(bareTrailingNumber('יין אלאמוס מאלבק 750'), 750);
  assert.equal(bareTrailingNumber('קוניאק רמי מרטן 1738'), null, 'a name, not a volume');
  assert.equal(bareTrailingNumber('משקה פרוטאין בננה 33'), null);
  assert.equal(bareTrailingNumber('שוקו.מריר 90%'), null);
  assert.equal(bareTrailingNumber('פופקורן 500 גרם'), null, 'a unit follows: the name tier reads it');
  assert.equal(bareTrailingNumber('קפה 1.5'), null);
  assert.equal(bareTrailingNumber('צידנית 2025'), null);
});

test('projectProduct: a food concept in grams takes the bare number; a shade code on a lipstick does not', () => {
  const choc = projectProduct('7296073747826', gOf(['שוקו.מריר 90% פרימיום100'], 15.9), concepts);
  assert.equal(choc.conceptId, 'chocolate-bar-dark');
  assert.deepEqual(choc.size, { value: 100, unit: 'g', count: 1 });
  assert.equal(choc.sizeSource, 'name');
  assert.equal(choc.bareSized, true);
  const lip = projectProduct('3600531000000', gOf(['מייבלין שפתון טדי טינט20'], 59.9), concepts);
  assert.equal(lip.size, null);
  // two names that end in different numbers state no size
  assert.equal(projectProduct('7296073747000', gOf(['שוקולד מריר 100', 'שוקולד מריר 150']), concepts).bareSized, false);
});

test('implausibleBareSizes: kept when the price per gram is within 3x of the concept, dropped otherwise or with too few peers', () => {
  const peer = (i) => ({ id: `p${i}`, conceptId: 'chocolate-bar-dark', isWeighted: false, size: { value: 100, unit: 'g', count: 1 }, sizeSource: 'name', basePrice: 10 + i });
  const peers = Array.from({ length: 5 }, (_, i) => peer(i));
  const ok = { id: 'b1', name: 'שוקולד מריר ואגס 100', conceptId: 'chocolate-bar-dark', isWeighted: false, size: { value: 100, unit: 'g', count: 1 }, sizeSource: 'name', basePrice: 10.9 };
  const off = { ...ok, id: 'b2', name: 'שוקולד 20', size: { value: 20, unit: 'g', count: 1 } };
  const info = new Map([['b1', { bare: true }], ['b2', { bare: true }]]);
  const { kept, dropped } = implausibleBareSizes([...peers, ok, off], info);
  assert.deepEqual(kept.map((k) => k.id), ['b1']);
  assert.deepEqual([...dropped], ['b2']);
  assert.deepEqual([...implausibleBareSizes([...peers.slice(0, 4), ok], info).dropped], ['b1'], 'four peers cannot tell');
});
