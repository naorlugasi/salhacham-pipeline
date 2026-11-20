import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { findSubstitute, findSubstitutes } from '../src/pricing/substitutes.js';
import { compileRules, statedMeasure, measureGap, compareMeasureGap, rules } from '../src/pricing/substituteRules.js';

/**
 * 20.11.2026 - receipt audit, repair after phase 1 (receipt-audit-2026-11-20/phase01/V2-repair-pipeline.md).
 * P4 taught disposable-cups that a paper cup is a hot cup, so Carrefour's 8 oz bamboo paper cup became a valid
 * stand-in for the shopper's 10 oz hot cup - at 9.90 for 50, exactly the price of the 9 oz cup that was the only
 * offer before. Both are sized "50 יח'", nothing read the volume, and the 8 oz cup came out first by catalogue
 * order. Audit ruling 539: the 9 oz cup is the offer for a 10 oz line. rules.json `nearest` reads the volume a
 * cup's name states; it only orders candidates that are level on everything else. Real chain names throughout.
 */
const r = rules();
const ml = (name) => statedMeasure(name, 'disposable-cups', r);

test('nearest: a cup name states its volume in oz, אוז, אונז, מ"ל or סמ"ק; a count is not a volume', () => {
  const near = (name, expected) => assert.ok(Math.abs(ml(name) - expected) < 0.01, `${name} -> ${expected} ml, got ${ml(name)}`);
  near('כוסות שתיה חמה 10 OZ שמאי 50 יח', 295.7);
  near('כוסות 9oz לשתיה חמה', 266.13);
  near('8OZ כוסות מנייר במבוק 50 יחידות', 236.56);
  near('כוסות קרטון 10 אונז', 295.7);
  near("כוס חם 12 אוז 40 יח' בסט וליו", 354.84);
  near('כוסות נייר oz16 פאלאס( 40יח)', 473.12);
  near('כוסות קרטון 50 12OZ', 354.84);
  near('כוסות שתיה חמה 2.5 OZ שמאי 50 יח', 73.925);
  near('כוסות איכותיות לשתיה חמה 236 סמ"ק', 236);
  near('כוסות פלסטיק 180 מ"ל 100', 180);
  for (const name of ["כוסות נייר 50 יח' 31", 'כוסות שתיה חמה 40 יחידות', 'כוסות חד פעמי לשתיה חמה', 'כוסות מנייר במבוק  8']) assert.equal(ml(name), null, name);
  assert.equal(statedMeasure('חלב 3% 1 ליטר 200 מל', 'milk', r), null, 'a concept without a nearest rule states no measure');
});

test('nearest: the gap is |ln ratio| from the shopper\'s measure, read from the first candidate name that states one', () => {
  const mine = 'כוסות שתיה חמה 10 OZ שמאי 50 יח';
  const gap = (...names) => measureGap(mine, names, 'disposable-cups', r);
  assert.ok(gap('כוסות 9oz לשתיה חמה') < gap('8OZ כוסות מנייר במבוק 50 יחידות'), '9 oz is nearer 10 oz than 8 oz is');
  assert.ok(gap('כוסות קרטון 10 אונז') < 1e-9, 'the same volume is no gap');
  assert.ok(Math.abs(gap('כוסות מנייר במבוק  8', 'כוסות מנייר במבוק 8oz') - gap('8OZ כוסות מנייר במבוק 50 יחידות')) < 1e-9, "the chain's own name answers when the catalogue name is silent");
  assert.equal(gap("כוסות נייר 50 יח' 31"), null);
  assert.equal(measureGap('כוסות חד פעמי לשתיה חמה', ['כוסות 9oz לשתיה חמה'], 'disposable-cups', r), null, 'a shopper name without a volume ranks nothing');
  assert.ok(compareMeasureGap(0.1, 0.2) < 0 && compareMeasureGap(0.2, 0.1) > 0);
  assert.equal(compareMeasureGap(0.1, 0.1), 0);
  assert.equal(compareMeasureGap(null, null), 0);
  assert.ok(compareMeasureGap(0.9, null) < 0 && compareMeasureGap(null, 0.9) > 0, 'a stated measure before none');
});

test('nearest: a rules file without the block compiles and states nothing; a bad entry fails loudly', () => {
  const none = compileRules({});
  assert.equal(statedMeasure('כוסות 9oz לשתיה חמה', 'disposable-cups', none), null);
  assert.equal(measureGap('כוסות 10 oz', ['כוסות 9oz'], 'disposable-cups', none), null);
  assert.throws(() => compileRules({ nearest: { 'disposable-cups': [{ pattern: '(\\d+) oz' }] } }), /factor/);
  assert.throws(() => compileRules({ nearest: { 'disposable-cups': [{ pattern: '(\\d+) ?אונץ', factor: 1 }] } }), /final-form/);
});

// Carrefour on 19.11, R5 line 49: the 8 oz bamboo cup is listed before the 9 oz cup, both 50 cups at 9.90.
const cup = (id, name, basePrice = 9.9) => ({ id, gtin: id, name, brand: null, conceptId: 'disposable-cups', category: 'ניקיון וטואלטיקה', isWeighted: false, size: { value: 1, unit: 'unit', count: 50 }, basePrice, aliases: [] });
const TEN = cup('7290011431020', 'כוסות שתיה חמה 10 OZ שמאי 50 יח');
const EIGHT = cup('7290120320369', '8OZ כוסות מנייר במבוק 50 יחידות');
const NINE = cup('7290000540757', 'כוסות 9oz לשתיה חמה');
const TWELVE = cup('835811008989', 'כוסות קרטון 50 12OZ', 13.9);
const item = (p, price, name = p.name) => ({ storeItemId: `C_${p.id}`, gtin: p.gtin, code: p.gtin, name, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [] });
const mappingOf = (...items) => new MappingEngine({ products: [TEN, EIGHT, NINE, TWELVE], catalogs: { carrefour: { items } }, strictGtin: true });
const ask = (mapping) => ({ product: TEN, qty: 1, chainId: 'carrefour', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: 9.9 });

test('ruling 539: for a 10 oz hot cup, the 9 oz cup is offered before the 8 oz one at the same price, whatever the catalogue order', () => {
  for (const items of [[item(EIGHT, 9.9, 'כוסות מנייר במבוק  8'), item(NINE, 9.9), item(TWELVE, 13.9)], [item(NINE, 9.9), item(EIGHT, 9.9, 'כוסות מנייר במבוק  8'), item(TWELVE, 13.9)]]) {
    const args = ask(mappingOf(...items));
    const list = findSubstitutes(args);
    assert.deepEqual(list.map((e) => e.product.id), [NINE.id, EIGHT.id, TWELVE.id]);
    assert.equal(findSubstitute(args).product.id, NINE.id);
    assert.ok(list.every((e) => !e.caveats), 'the paper cup stays a valid hot cup (P4): it is ordered, not refused');
  }
});

test('ruling 539: the volume is only a tie-break - a cheaper 8 oz cup still comes first', () => {
  const list = findSubstitutes(ask(mappingOf(item(NINE, 9.9), item(EIGHT, 8.9))));
  assert.deepEqual(list.map((e) => e.product.id), [EIGHT.id, NINE.id]);
});
