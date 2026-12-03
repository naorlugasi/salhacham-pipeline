/**
 * Size tiers of the product build, receipt audit 20.11.2026: what the build knows about a product's concept decides
 * how a number with no unit is read, a concept counted in pieces takes a count over what one piece measures, one
 * chain's unit slip does not publish a 0.5 ml bottle, and a web-tier size its price contradicts is reported.
 * Real chain names of the 19.11 catalogs; made-up barcodes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProducts, sizeHint, implausibleWebSizes, resetReviewedSizes, packsOfPieces } from '../scripts/build-products.mjs';

const item = (gtin, name, price, extra = {}) => ({ storeItemId: gtin, code: gtin, gtin, name, brand: 'X', price, isWeighted: false, unit: "יח'", inStock: true, promotions: [], ...extra });
/** One product from the names three unrelated chains give one barcode. */
const productOf = (gtin, names, price = 10) => {
  const chains = ['shufersal', 'ramilevy', 'victory', 'osherad', 'hazihinam'];
  const data = Object.fromEntries(names.map((name, i) => [chains[i], { catalog: { chainId: chains[i], storeId: '1', items: [item(gtin, name, price)] }, online: null }]));
  return buildProducts(data, { minChains: 1, max: 10 }).find((p) => p.gtin === gtin);
};

test('sizeHint: the concept\'s sizeUnit; a bare number is pieces only outside the food departments', () => {
  // (countFirst, 3.12.2026: a non-food concept counted in pieces reads a stated count before a litre or gram figure)
  assert.deepEqual(sizeHint('facial-tissue', 'ניקיון וטואלטיקה'), { unitHint: 'unit', bareUnit: 'unit', cuts: true, countFirst: true });
  assert.deepEqual(sizeHint('tuna-canned', 'שימורים'), { unitHint: 'g', bareUnit: 'g', cuts: false });
  assert.deepEqual(sizeHint('bread-rolls', 'מאפים ולחם'), { unitHint: 'unit', bareUnit: 'g', cuts: true }, 'rolls are counted, "2*80" on them is grams');
  assert.deepEqual(sizeHint(null, 'משקאות'), { unitHint: null, bareUnit: 'ml', cuts: true });
  assert.deepEqual(sizeHint(null, 'ניקיון וטואלטיקה'), { unitHint: null, bareUnit: null, cuts: true }, 'no concept, not food: no invented unit');
  assert.deepEqual(sizeHint('lip-stick', 'טיפוח ויופי'), { unitHint: null, bareUnit: null, cuts: false }, 'make-up names end in shade numbers');
});

test('a pack of tissues written "5*100" is 5 packs of 100 pieces, not 5 x 100 g; "חמישייה" backs it', () => {
  const p = productOf('7290000009001', ['ממחטות אף פרחים 5*100', 'ממחטות אף חמישייה', 'ממחטות אף 5*100יח']);
  assert.equal(p.conceptId, 'facial-tissue');
  assert.deepEqual(p.size, { value: 1, unit: 'unit', count: 5, perPack: 100 });
  assert.equal(p.sizeSource, 'name');
});

test('the same total keeps the pack structure: "2*150 יחידות" over "300 יח"', () => {
  const p = productOf('7290000009002', ['סנדוויצ\'ון שקיות אוכל 300 יח', 'זוג שקיות אוכל סנדביצ\'ון 2*150 יחידות']);
  assert.equal(p.conceptId, 'food-storage-bags');
  assert.deepEqual(p.size, { value: 1, unit: 'unit', count: 2, perPack: 150 });
});

test('an ice-cream multipack "4*100מ" stays a four-pack of 100 ml: the cut is מ"ל on food, and "4 יח" backs the pack spelling', () => {
  // Three chains' names of one barcode, 19.11: a bare "מ" was read as metres (the concept counts pieces), the name
  // became a bare 4, and the single "400מ"ל" won - the multipack count was lost.
  const p = productOf('7290000009010', ['מאגדת קוקי מיקס 4*100מ', 'מאגדת גלידת בן& ג\'ריס קוקי מיקס 400מ"ל', 'מאגדת קוקי מיקס 4 יח']);
  assert.equal(p.conceptId, 'icecream-multipack');
  assert.deepEqual(p.size, { value: 100, unit: 'ml', count: 4 });
  // A weighed concept keeps the total on the same tie: its neighbours are sized by one weight.
  const bar = productOf('7290000009011', ['שוקולד מריר 60% 2*100 גרם', 'שוקולד פרה מריר 60% 200 גרם מארז זוגי', 'שוקולד מריר זוג']);
  assert.equal(bar.conceptId, 'chocolate-bar-dark');
  assert.deepEqual(bar.size, { value: 200, unit: 'g', count: 1 });
});

test('tuna "4*140" is still four 140 g cans (11.10), through the concept\'s unit', () => {
  const p = productOf('7290000009003', ['טונה במים טעמן 4*140', 'טונה במים 4*140', 'טונה במים טעמן']);
  assert.equal(p.conceptId, 'tuna-canned');
  assert.deepEqual(p.size, { value: 140, unit: 'g', count: 4 });
});

// A cup's volume is part of what it is (a 4 oz cup is no stand-in for an 8 oz one), and the published size of such a
// product has been its volume when a name states it: the count does not replace it (rulings X537, C891 pin this).
test('a measure a name states still wins over a bare count, also in a concept counted in pieces', () => {
  const p = productOf('7290000009004', ['כוסות נייר 300 מ"ל', 'כוסות קרטון 50יח 10OZ', 'כוסות קרטון 50 יח OZ']);
  assert.equal(p.conceptId, 'disposable-cups');
  assert.deepEqual(p.size, { value: 300, unit: 'ml', count: 1 });
});

test('one chain\'s unit slip: "0.5 מ"ל" beside "0.5 ליטר" is the half-litre bottle', () => {
  const p = productOf('7290000009006', ['שוופס סודה מעושרת שישייה בטעם לימון 0.5 מ"ל', 'שוופס סודה מעושרת במינרלים 0.5 ליטר', 'שישיית שוופס סודה']);
  assert.equal(p.size.unit, 'ml');
  assert.equal(p.size.value, 500);
  assert.equal(p.size.count, 6);
  // Alone, the small reading stays what the name says: nothing is invented.
  const q = productOf('7290000009007', ['טיפות עיניים 0.5 מ"ל']);
  assert.deepEqual(q.size, { value: 0.5, unit: 'ml', count: 1 });
});

test('"יחידה" / "בודד" is one piece only in a concept of single pieces, and only as the last resort', () => {
  const sponge = productOf('7290000009008', ['ספוג רחצה מתמתח יחידה']);
  assert.equal(sponge.conceptId, 'sponge');
  assert.deepEqual(sponge.size, { value: 1, unit: 'unit', count: 1 });
  assert.equal(sponge.sizeSource, 'name');
  // Baby wipes count what a pack holds: "בודד" is one pack of an unknown number of wipes - no size.
  const wipes = productOf('7290000009009', ['מגבונים לחים לתינוק בודד']);
  assert.equal(wipes.conceptId, 'baby-wipes');
  assert.equal(wipes.size, null);
  // A reviewed size comes first.
  resetReviewedSizes(new Map([['7290000009010', { value: 1, unit: 'unit', count: 3 }]]));
  try {
    assert.deepEqual(productOf('7290000009010', ['ספוג רחצה פרח יחידה']).size, { value: 1, unit: 'unit', count: 3 });
  } finally { resetReviewedSizes(null); }
});

test('implausibleWebSizes: a web-tier size far from its concept\'s price per measure is reported, nothing else', () => {
  const p = (id, sizeSource, grams, basePrice, conceptId = 'garlic-powder') => ({ id, name: id, conceptId, isWeighted: false, sizeSource, size: { value: grams, unit: 'g', count: 1 }, basePrice });
  const peers = [50, 60, 80, 80, 100].map((g, i) => p(`peer${i}`, 'name', g, 5 + i));
  const odd = implausibleWebSizes([...peers, p('bag', 'web', 1000, 4.9), p('fine', 'web', 80, 6), p('other', 'web', 1000, 4.9, 'lonely-concept')]);
  assert.deepEqual(odd.map((r) => r.id), ['bag'], 'a 1 kg bag at the price of 80 g; a concept with no peers is not judged');
  assert.ok(odd[0].timesTheConcept < 0.2);
  assert.deepEqual(implausibleWebSizes(peers), [], 'name and chain sizes are never reported');
});

test('a reviewed web size "3 packs of 50 pieces" is published in the names\' shape: value 1, count 3, perPack 50', () => {
  assert.deepEqual(packsOfPieces({ value: 50, unit: 'unit', count: 3 }), { value: 1, unit: 'unit', count: 3, perPack: 50 });
  assert.deepEqual(packsOfPieces({ value: 72, unit: 'unit', count: 1 }), { value: 1, unit: 'unit', count: 72 });
  assert.deepEqual(packsOfPieces({ value: 72, unit: 'unit' }), { value: 1, unit: 'unit', count: 72 });
  for (const same of [{ value: 1, unit: 'unit', count: 4 }, { value: 250, unit: 'g', count: 4 }, { value: 0.5, unit: 'unit', count: 2 }, { value: 1, unit: 'unit', count: 5, perPack: 100 }, null]) assert.deepEqual(packsOfPieces(same), same);
  // through the build: a product no name or chain field sizes takes the reviewed size, in that shape
  resetReviewedSizes(new Map([['7290000009031', { size: { value: 50, unit: 'unit', count: 3 } }]]));
  try {
    const p = productOf('7290000009031', ['מגבונים לחים לתינוק', 'מגבוני תינוק לחים']);
    assert.deepEqual(p.size, { value: 1, unit: 'unit', count: 3, perPack: 50 });
    assert.equal(p.sizeSource, 'web');
  } finally { resetReviewedSizes(null); }
});

// Receipt audit last round (29.11.2026): hazihinam's own gram field, a cup's count, a web size its price contradicts.
test('hazihinam UnitQty גרם + Quantity is the package weight when no name states one (Tutti pasta 500 g, popcorn 240 g)', () => {
  const hz = (gtin, name, price, qty, uq) => buildProducts({ hazihinam: { catalog: { chainId: 'hazihinam', storeId: '103', items: [item(gtin, name, price, { quantity: qty, unitQty: uq, unitOfMeasure: '' })] }, online: null } }, { minChains: 1, max: 10 }).find((p) => p.gtin === gtin);
  const pasta = hz('7290109064192', 'פסטה פרפלה טוטי', 4.9, 500, 'גרם');
  assert.deepEqual(pasta.size, { value: 500, unit: 'g', count: 1 });
  assert.equal(pasta.sizeSource, 'chain');
  // A name that states a size still wins over the field.
  assert.equal(hz('7290109064193', 'פסטה פרפלה טוטי 400 גרם', 4.9, 500, 'גרם').sizeSource, 'name');
  // A weighed row never takes it.
  const w = buildProducts({ hazihinam: { catalog: { chainId: 'hazihinam', storeId: '103', items: [item('7290109064194', 'פסטה טוטי', 4.9, { quantity: 500, unitQty: 'גרם', unitOfMeasure: '', isWeighted: true })] }, online: null } }, { minChains: 1, max: 10 }).find((p) => p.gtin === '7290109064194');
  assert.equal(w.size, null);
});

test('a cup whose name states only its volume takes the pack COUNT the chain fields state (audit 897)', () => {
  const p = buildProducts({ hazihinam: { catalog: { chainId: 'hazihinam', storeId: '103', items: [item('7290013310576', 'כוסות נייר 240 מ"ל', 7, { quantity: 50, unitQty: 'יחידות', unitOfMeasure: '' })] }, online: null } }, { minChains: 1, max: 10 }).find((p) => p.gtin === '7290013310576');
  assert.equal(p.conceptId, 'disposable-cups');
  assert.deepEqual(p.size, { value: 1, unit: 'unit', count: 50 });
  assert.equal(p.sizeSource, 'chain');
  // No chain count: the name's volume stays (ruling X537 test above).
});

test('buildProducts drops a web size its own price contradicts and reports it', () => {
  const peers = Array.from({ length: 6 }, (_, i) => item(`72900000091${i}0`, 'שום גבישי בשקית 80 גרם', 8));
  const chains = { shufersal: { catalog: { chainId: 'shufersal', storeId: '1', items: [...peers, item('7290000009199', 'שום גבישי בשקית', 4.9)] }, online: null } };
  resetReviewedSizes(new Map([['7290000009199', { value: 1000, unit: 'g', count: 1 }]]));
  try {
    const report = {};
    const out = buildProducts(chains, { minChains: 1, max: 20, report });
    const bag = out.find((p) => p.gtin === '7290000009199');
    assert.equal(bag.conceptId, 'garlic-powder');
    assert.equal(report.oddWebSizes.length, 1);
    assert.equal(bag.size, null);
    assert.equal(bag.sizeSource, null);
  } finally { resetReviewedSizes(null); }
});
