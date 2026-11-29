import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { findSubstitute, findSubstitutes } from '../src/pricing/substitutes.js';
import { compileRules, statedMeasure, measureGap, compareMeasureGap, pieceMeasureRatio, pieceOutside, rules } from '../src/pricing/substituteRules.js';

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
  near('50כוסות 12OZפס', 354.84); // 26.11: a Hebrew word run on after the Latin unit (review of r2-en-standin-order)
  near('כוסות שתיה חמה 2.5 OZ שמאי 50 יח', 73.925);
  near('כוסות איכותיות לשתיה חמה 236 סמ"ק', 236);
  near('כוסות פלסטיק 180 מ"ל 100', 180);
  for (const name of ["כוסות נייר 50 יח' 31", 'כוסות שתיה חמה 40 יחידות', 'כוסות חד פעמי לשתיה חמה', 'כוסות מנייר במבוק  8']) assert.equal(ml(name), null, name);
  assert.equal(statedMeasure('חלב 3% 1 ליטר 200 מל', 'milk', r), null, 'a concept without a nearest rule states no measure');
});

test('nearest: an ounce reading above the entry\'s max is a count run on into it, not a cup (review 27.11)', () => {
  // "50" pieces of "6 OZ" written together: no 14,962 ml cup, and pieceMeasureRatio no longer ranks it last
  assert.equal(ml('כוסות קרטון 506 OZ יח`הנמל'), null);
  assert.ok(Math.abs(ml('כוס קרטון 32 OZ') - 946.24) < 0.01, 'the largest cup is still read');
  assert.equal(ml('כוסות OZ 120'), null);
  assert.throws(() => compileRules({ nearest: { 'disposable-cups': [{ pattern: '(\\d+) ?oz', factor: 29.57, max: 0 }] } }), /max must be > 0/);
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

// 29.11.2026 (receipt audit 733/891/892/897, once the chains' quantity fields gave the cups their counts and most came
// level on the count; refuted 539 / X539: "the 9 oz cup is closer to 10 oz than the 8 oz one, the 25% volume tolerance is
// not an engine rule"): the volume is no longer only a tie-break. A cup no bigger than the shopper's is cheaper because it
// holds less - the nearest leads (substitutes.js cupOrder); a bigger cup leads only when it is cheaper at the till.
test('ruling 539: a smaller cup does not lead over a nearer one because it is cheaper; a bigger cup leads when cheaper at the till', () => {
  const list = findSubstitutes(ask(mappingOf(item(NINE, 9.9), item(EIGHT, 8.9))));
  assert.deepEqual(list.map((e) => e.product.id), [NINE.id, EIGHT.id], 'the 9 oz cup before the cheaper 8 oz one');
  const bigger = findSubstitutes(ask(mappingOf(item(NINE, 9.9), item(EIGHT, 8.9), item(TWELVE, 8.5))));
  assert.deepEqual(bigger.map((e) => e.product.id), [TWELVE.id, NINE.id, EIGHT.id], 'the 12 oz cup cheaper at the till than both');
  const dearer = findSubstitutes(ask(mappingOf(item(NINE, 9.9), item(EIGHT, 8.9), item(TWELVE, 10.5))));
  assert.deepEqual(dearer.map((e) => e.product.id), [NINE.id, EIGHT.id, TWELVE.id], 'dearer at the till than every smaller cup: after them');
});

/**
 * 27.11.2026 - receipt audit 1051 (step r2-en-kind-leftovers). Hazihinam on 19.11, R5 line 49 (text path): for a
 * 10 oz carton cup the offer was a 118 ml cup at 5.00, before the 236 ml and 295 ml cups at 8.00 and 9.00. Price
 * came first and the volume only broke ties. A cup outside the size tolerance (±25%) of the shopper's cup is
 * another cup, not a cheaper one: it now ranks after every cup inside it. Inside it the order is price, and the
 * nearest volume stays the tie-break (ruling 539, above).
 */
test('pieceMeasureRatio: the candidate cup over the shopper\'s, from the names or a millilitre size; pieceOutside is ±25%', () => {
  const ratio = (shopper, names, size = null) => pieceMeasureRatio(shopper, names, size, 'disposable-cups', r);
  assert.ok(Math.abs(ratio({ name: TEN.name, size: TEN.size }, ['כוסות לשתיה חמה 118 סמ"ק']) - 118 / 295.7) < 1e-6);
  // the shopper's millilitre size is the volume of one cup when its name states none ("10O" is no unit)
  assert.ok(Math.abs(ratio({ name: 'כוסות קרטון 50 10O', size: { value: 300, unit: 'ml', count: 1 } }, ['50כוסות נייר בינוני 240מ']) - 0.8) < 1e-6);
  assert.ok(Math.abs(ratio({ name: TEN.name }, ['כוסות 8BOZ לשתייה חמ'], { value: 240, unit: 'ml', count: 1 }) - 240 / 295.7) < 1e-6, "the candidate's millilitre size when its names are silent");
  assert.equal(ratio({ name: 'כוסות חד פעמי לשתיה חמה', size: { value: 1, unit: 'unit', count: 50 } }, ['כוסות 9oz לשתיה חמה']), null, 'a shopper cup that states no volume');
  assert.equal(ratio({ name: TEN.name }, ['כוסות שתיה חמה 40 יחידות']), null);
  assert.equal(pieceMeasureRatio({ name: 'חלב 1 ליטר' }, ['חלב 200 מל'], null, 'milk', r), null, 'a concept without a nearest rule');
  assert.equal(pieceOutside(0.8), false);
  assert.equal(pieceOutside(0.75), false, 'the tolerance itself is inside');
  assert.equal(pieceOutside(1.25), false);
  assert.equal(pieceOutside(0.4), true);
  assert.equal(pieceOutside(1.6), true);
  assert.equal(pieceOutside(null), false);
});

const HOT = (id, name, basePrice) => ({ ...cup(id, name, basePrice) });
const C118 = HOT('7290109061146', 'כוסות לשתיה חמה 118 סמ"ק', 5);
const C236 = HOT('7290109061153', 'כוסות איכותיות לשתיה חמה 236 סמ"ק', 8);
const C295 = HOT('7290109061160', 'כוסות איכותיות לשתיה חמה 295 סמ"ק', 9);
const C354 = HOT('7290109061177', 'כוסות גדולות לשתיה חמה 354 סמ"ק', 9.5);
const C473 = HOT('7290104858772', 'כוסות נייר oz16 פאלאס( 40יח)', 4);

test('finding 1051: a cup outside ±25% of the shopper\'s volume ranks after every cup inside it, whatever its price', () => {
  const mapping = new MappingEngine({ products: [TEN, C118, C236, C295, C354, C473], catalogs: { hazihinam: { items: [item(C118, 5), item(C236, 8), item(C295, 9), item(C354, 9.5), item(C473, 4)] } }, strictGtin: true });
  const args = { product: TEN, qty: 1, chainId: 'hazihinam', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: 9.9 };
  const list = findSubstitutes(args).map((e) => e.product.id);
  // inside the tolerance (29.11.2026, cupOrder): the 295 ml cup nearest the 10 oz one, then the smaller 236 ml one; the
  // bigger 354 ml cup is dearer at the till than both and follows
  assert.deepEqual(list.slice(0, 3), [C295.id, C236.id, C354.id], 'inside the tolerance, nearest first');
  assert.ok(list.indexOf(C118.id) > 2, 'the 118 ml cup is listed, after them');
  assert.ok(list.indexOf(C473.id) > 2, 'and the 473 ml one at 4.00, whatever its price');
  assert.equal(findSubstitute(args).product.id, C295.id);
});
