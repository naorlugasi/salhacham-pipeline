import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { findSubstitutes } from '../src/pricing/substitutes.js';

/**
 * 29.11.2026 - receipt audit 733/891/892/897 (fin-engine). Once the chains' quantity fields (frozen-2026-11-19-r11,
 * reproject --fulls) gave the disposable cups their true pack counts, most cups came level on the count, and:
 *  - 891/897: 7290013310576 (50 x 240 ml) was refused on 'size' at carrefour - its carrefour name 'כוסות 8BOZ לשתייה חמ'
 *    states no volume, only hazihinam's 'כוסות נייר 240 מ"ל' does, and the volume was read from two names only;
 *  - 892 / X322: 7290104855122 (240 ml) was refused at osherad - its osherad name is cut at 20 characters
 *    ('כוסות נייר 240 מ"ל 5') against victory's '(50)', and two counts gave none;
 *  - with every cup at 50, the cheapest cup inside the size tolerance led, a 260 ml or 240 ml one for a 10 oz line
 *    (X319, X539: the 9 oz cup is the offer for a 10 oz line, not the cheaper 8 oz one).
 * The names are the published ones.
 */
const cup = (id, name, size, basePrice = 9.9) => ({ id, gtin: id, name, brand: null, conceptId: 'disposable-cups', category: 'ניקיון וטואלטיקה', isWeighted: false, size, basePrice, aliases: [] });
const fifty = { value: 1, unit: 'unit', count: 50 };
const item = (p, price, name = p.name) => ({ storeItemId: p.gtin, code: p.gtin, gtin: p.gtin, name, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [] });

const HANAMAL210 = cup('7290001670255', 'כוסות קרטון הנמל 50 יח', fifty, 4.9);
const HOSTESS240 = cup('7290013310576', 'כוסות 8BOZ לשתייה חמ', fifty, 7);
const INSULATED25 = cup('7290120320796', 'כוסות קרטון מבודד 8OZ', { value: 1, unit: 'unit', count: 25 }, 8.9);
const PALACE240 = cup('7290104855122', 'כוסות נייר b8 פאלאס (50)', { value: 240, unit: 'ml', count: 1 }, 4.9);
const HANAMAL120 = cup('835811009016', 'כוסות קרטון 50 יח OZ הנמל', { value: 120, unit: 'ml', count: 1 }, 5.9);
const SHAMAI10 = cup('7290011431020', 'כוסות שתיה חמה 10 OZ שמאי 50 יח', fifty, 13.9);
const NINE = cup('7290000540757', 'כוסות 9oz לשתיה חמה', fifty);
const TEN300 = cup('835811008996', 'כוסות קרטון 50 10O', { value: 300, unit: 'ml', count: 1 }, 12.9);
const SANO260 = cup('7290108358957', 'סנו סושי כוסות לשתיה חמה 260 מ"ל', fifty, 5.9);
const C295 = cup('7290109061160', 'כוסות איכותיות לשתיה חמה 295 סמ"ק', fifty, 9);

const ask = (product, items, chainId, referencePrice = product.basePrice) => {
  const products = [product, ...items.map(([p]) => p)];
  const mapping = new MappingEngine({
    products,
    catalogs: {
      [chainId]: { items: items.map(([p, price, name]) => item(p, price, name)) },
      // hazihinam and victory carry the names that state the volume and the count
      hazihinam: { items: [item(HOSTESS240, 7, 'כוסות נייר 240 מ"ל'), item(HANAMAL210, 4.9, 'כוסות קרטון 210 מ"ל')] },
      victory: { items: [item(PALACE240, 8.9, 'כוסות נייר b8 פאלאס (50)')] },
    },
    strictGtin: true,
  });
  return findSubstitutes({ product, qty: 1, chainId, mapping, policy: 'cheapest', purpose: 'missing', referencePrice }).map((e) => e.product.id);
};

test('891: the 240 ml 50-pack whose volume only another chain\'s name states leads a 25-pack for 210 ml cups', () => {
  const list = ask(HANAMAL210, [[HOSTESS240, 7], [INSULATED25, 8.9], [HANAMAL120, 5.93, 'כוסות קרטון 50 יח OZ הנמל']], 'carrefour');
  assert.equal(list[0], HOSTESS240.id);
  assert.ok(list.indexOf(INSULATED25.id) > 0, 'the 25-pack is listed after it');
  assert.equal(list.at(-1), HANAMAL120.id, 'the 120 ml cup, outside the tolerance, last - whatever its brand');
});

test('892 / X322: a chain name cut short is no count - the 240 ml 50-pack leads the 120 ml cups at osherad', () => {
  const list = ask(HANAMAL210, [[PALACE240, 4.9, 'כוסות נייר 240 מ"ל 5'], [HANAMAL120, 5.9, 'כוסות קרטון 50 יח OZ הנמל']], 'osherad');
  assert.deepEqual(list, [PALACE240.id, HANAMAL120.id]);
});

test('897 / X539: for a 10 oz line the 9 oz cup leads the cheaper 8 oz one and the dearer true 10 oz one; the 8 oz one is listed', () => {
  const list = ask(SHAMAI10, [[HOSTESS240, 7], [NINE, 9.9], [TEN300, 11.9, 'כוסות קרטון  50  10O']], 'carrefour');
  assert.equal(list[0], NINE.id);
  assert.ok(list.includes(HOSTESS240.id), 'the 240 ml 50-pack is listed (its volume from hazihinam\'s name)');
  assert.ok(list.includes(TEN300.id));
});

test('X319 / 733: the 295 ml cup leads a cheaper 260 ml one for a 10 oz line and for a 300 ml one', () => {
  assert.deepEqual(ask(SHAMAI10, [[SANO260, 5.9], [C295, 9]], 'yochananof', 9).slice(0, 2), [C295.id, SANO260.id]);
  assert.equal(ask(TEN300, [[SANO260, 5.9], [C295, 9]], 'yochananof', 9)[0], C295.id, 'the 300 ml line, its count read from its name');
});

test('review 29.11 / ruling 6: a same-brand cup inside the tolerance leads a nearer other-brand cup; a far-off cup is last whatever its brand', () => {
  const branded = (p, brand) => ({ ...p, brand });
  const SHOPPER = branded(TEN300, 'הנמל');
  const OWN236 = branded(cup('7290120320369', 'כוסות קרטון הנמל 236 מ"ל 50 יח', fifty, 9), 'הנמל');
  const OWN120 = branded(cup('835811009016', 'כוסות קרטון הנמל 120 מ"ל 50 יח', fifty, 5), 'הנמל');
  const list = ask(SHOPPER, [[C295, 9], [OWN236, 9], [OWN120, 5]], 'yochananof', 12.9);
  assert.equal(list[0], OWN236.id, 'the shopper\'s brand at 236 ml (ratio 0.79, inside ±25%) before the other brand at 295 ml');
  assert.ok(list.indexOf(C295.id) > 0);
  assert.equal(list.at(-1), OWN120.id, 'the 120 ml cup of the shopper\'s brand, outside the tolerance, last');
});
