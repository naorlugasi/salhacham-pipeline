/**
 * Sizes read from what the chains write about one barcode, receipt audit 22.11.2026: the pack structure the names give
 * between them ("חמישייה" + "100 יח' במארז" + "500 ממחטות" is 5 x 100), the promotion line of the same barcode as
 * the last tier before a reviewed web size, and the names that state another size than the chosen one, which are
 * reported and never overwritten. Real chain names of the 19.11 catalogs; made-up barcodes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProducts, reconcilePackCounts, promoSizeTexts, promoUnitSize, sizeConflictsOf, resetReviewedSizes } from '../scripts/build-products.mjs';
import { parseSize } from '../src/catalog/size.js';

const item = (gtin, name, price, extra = {}) => ({ storeItemId: gtin, code: gtin, gtin, name, brand: 'X', price, isWeighted: false, unit: "יח'", inStock: true, promotions: [], ...extra });
const promo = (promotionId, description) => ({ type: 'unit', minQty: 1, unitPrice: 9.9, club: false, validTo: '2026-12-31', promotionId, description });
const CHAINS = ['shufersal', 'ramilevy', 'victory', 'osherad', 'hazihinam', 'carrefour'];
/** One product from the (name, extra) pairs six unrelated chains give one barcode. */
const productOf = (gtin, rows, report = null) => {
  const data = Object.fromEntries(rows.map(([name, extra], i) => [CHAINS[i], { catalog: { chainId: CHAINS[i], storeId: '1', items: [item(gtin, name, 10, extra)] }, online: null }]));
  return buildProducts(data, { minChains: 1, max: 10, report }).find((p) => p.gtin === gtin);
};

test('a pack count in a word, what one pack holds and the written total are one pack of packs: 5 x 100', () => {
  const p = productOf('7290000010001', [
    ['ממחטות אף נשלפות 2 שכבות - מארז חמישייה'], ['מארז נייר ממחטות אף חמישייה'], ['ממחטות אף דו שכבתיות נשלפות אחת אחת, 100 יח\' במארז'], ['סנו סופט 500 ממחטות'], ['טישו סופט חמישייה'],
  ]);
  assert.equal(p.conceptId, 'facial-tissue');
  assert.deepEqual(p.size, { value: 1, unit: 'unit', count: 5, perPack: 100 });
  assert.equal(p.sizeSource, 'name');
});

test('no written total, no structure: "חמישייה" beside "100 יח\'" stays what each name says', () => {
  const p = productOf('7290000010002', [['ממחטות אף נשלפות מארז חמישייה'], ['מארז נייר ממחטות אף חמישייה'], ['ממחטות אף דו שכבתיות נשלפות, 100 יח\' במארז']]);
  assert.deepEqual(p.size, { value: 1, unit: 'unit', count: 5 });
});

test('reconcilePackCounts: a structure written once reads the matching bare numbers; two different structures read nothing', () => {
  const read = (names) => names.map((n) => ({ n, size: parseSize(n, { unitHint: 'unit', bareUnit: 'unit', cuts: true }) })).filter((x) => x.size);
  const a = read(['טישו חמישייה', 'טישו 100 יח\'', 'טישו 5*100 יח']);
  reconcilePackCounts(a);
  assert.deepEqual(a.map((x) => x.size), Array(3).fill({ value: 1, unit: 'unit', count: 5, perPack: 100 }));
  const two = read(['טישו חמישייה', 'טישו 100 יח\'', 'טישו 500 ממחטות', 'טישו שלישייה', 'טישו 3*40 יח']);
  const before = JSON.stringify(two.map((x) => x.size));
  reconcilePackCounts(two);
  assert.equal(JSON.stringify(two.map((x) => x.size)), before, 'a 5x100 and a 3x40 in one barcode agree on nothing');
  // a promotion line of the barcode is evidence only
  const names = read(['מארז שישייה מגבונים']);
  reconcilePackCounts(names, read(['מגבונים מארז שישייה 56 יח 6*56 יח']));
  assert.deepEqual(names[0].size, { value: 1, unit: 'unit', count: 6, perPack: 56 });
});

test('a promotion line that states the count is the size of a piece-counted barcode whose names state none', () => {
  const p = productOf('7290000010003', [['נרות חימום להביונים', { promotions: [promo('265615', '19.90נרות חימום להבונים 100 יח הניצוץ')] }], ['נרות חימום להביונים']]);
  assert.equal(p.conceptId, 'candle-tealight');
  assert.deepEqual(p.size, { value: 1, unit: 'unit', count: 100 });
  assert.equal(p.sizeSource, 'promo', 'its own source (28.11.2026): the size goes when the promotion ends, so it is never read as a name size');
});

test('a promotion line is not read when it is a deal, a variety promotion, a measured size or says nothing', () => {
  const dealt = productOf('7290000010004', [['נרות חימום להביונים', { promotions: [promo('1', 'נרות חימום 50% הנחה עד 6 יח')] }], ['נרות חימום להביונים']]);
  assert.equal(dealt.size, null, 'a limit of the deal is not a pack size');
  const deal2 = productOf('7290000010005', [['נרות חימום להביונים', { promotions: [promo('2', 'נרות חימום 2 יח\' ב-12 ש"ח')] }], ['נרות חימום להביונים']]);
  assert.equal(deal2.size, null);
  // the same promotion on two barcodes of one chain: one text for a range
  const data = { shufersal: { catalog: { chainId: 'shufersal', storeId: '1', items: [item('7290000010006', 'נרות חימום להביונים', 10, { promotions: [promo('9', 'נרות חימום 100 יח')] }), item('7290000010007', 'נרות חימום קטנים', 10, { promotions: [promo('9', 'נרות חימום 100 יח')] })] }, online: null } };
  const [a, b] = ['7290000010006', '7290000010007'].map((g) => buildProducts(data, { minChains: 1, max: 10 }).find((p) => p.gtin === g));
  assert.equal(a.size, null); assert.equal(b.size, null);
  // measured sizes of a promotion line are left to the chain fields and the names
  assert.equal(promoUnitSize(['שמן זית 750 מל'], { unitHint: 'ml' }), null);
  assert.equal(promoUnitSize(['נרות חימום 50 יח', 'נרות חימום 100 יח'], { unitHint: 'unit' }), null, 'two totals are no agreement');
  assert.deepEqual(promoUnitSize(['נרות חימום 100 יח'], { unitHint: 'unit' }), { value: 1, unit: 'unit', count: 100 });
  assert.equal(promoUnitSize(['הום קלין מארז זוג שקיות אוכל נשלפות'], { unitHint: 'unit' }), null, 'a pack word says how many packs, not how much one holds');
  assert.deepEqual(promoSizeTexts(['19.90נרות חימום 100 יח', '9.90 נרות 3 ב 20', '2ב130 ויסקי 700 מל', '']), ['נרות חימום 100 יח']);
  // chain truncations (22.11 review): a limit "מוג 3" with a mid-text price is a deal; a pocket pack counts packs
  assert.deepEqual(promoSizeTexts(['נייר טואלט מולט 40 גלילים 26.5 מוג 3', 'טישו 4 שכבות פוקט 15 יחידות', 'נרות חימום 100 יח']), ['נרות חימום 100 יח']);
});

test('a name never loses a size it states to a promotion line: the vote keeps its answer and the conflict is reported', () => {
  const report = {};
  const p = productOf('7290000010008', [['שוקולד מריר 100 גרם', { promotions: [promo('3', 'שוקולד מריר 250 גרם')] }], ['שוקולד מריר 100 גרם'], ['שוקולד מריר 100 גרם']], report);
  assert.deepEqual(p.size, { value: 100, unit: 'g', count: 1 });
  assert.equal(report.sizeConflicts.length, 1);
  assert.equal(report.sizeConflicts[0].id, p.id);
  assert.deepEqual(report.sizeConflicts[0].conflicts[0].size, { value: 250, unit: 'g', count: 1 });
});

test('sizeConflictsOf: a pack count or the pieces of one pack is no conflict; another total or unit is', () => {
  const size = { value: 1, unit: 'unit', count: 5, perPack: 100 };
  const hint = { unitHint: 'unit', bareUnit: 'unit', cuts: true };
  assert.deepEqual(sizeConflictsOf(['טישו חמישייה', 'טישו 100 יח', 'טישו 500 ממחטות', 'טישו'], size, hint), []);
  assert.equal(sizeConflictsOf(['טישו 3*90 יח'], size, hint).length, 1);
  assert.deepEqual(sizeConflictsOf(['שמן 1 ליטר'], null, {}), []);
  assert.equal(sizeConflictsOf(['שמן 500 גרם'], { value: 1000, unit: 'ml', count: 1 }, {}).length, 1, 'a weight against a volume');
});

test('parseSize: "500 ממחטות" is a count of 500 pieces, "5 חבילות ממחטות" is still not one', () => {
  assert.deepEqual(parseSize('סנו סופט 500 ממחטות'), { value: 1, unit: 'unit', count: 500 });
  assert.equal(parseSize('מארז 5 חבילות ממחטות אף')?.count ?? null, null);
});

test('a reviewed web size comes before the promotion line', () => {
  resetReviewedSizes(new Map([['7290000010009', { value: 1, unit: 'unit', count: 30 }]]));
  try {
    const p = productOf('7290000010009', [['נייר טואלט עבה', { promotions: [promo('4', 'נייר טואלט עבה 6 יח')] }], ['נייר טואלט עבה']]);
    assert.deepEqual(p.size, { value: 1, unit: 'unit', count: 30 });
    assert.equal(p.sizeSource, 'web');
  } finally { resetReviewedSizes(null); }
});

test('parseSize 27.11: a count before the noun "פיתות" is the pack count; a weight beside it still wins; tray names with a glued count', () => {
  assert.deepEqual(parseSize('מארז 10 פיתות תימניות עבודת יד'), { value: 1, unit: 'unit', count: 10 });
  assert.deepEqual(parseSize('פיתות המכבים 13 יח\''), { value: 1, unit: 'unit', count: 13 });
  assert.deepEqual(parseSize('פיתות אסלי 400 גרם'), { value: 400, unit: 'g', count: 1 });
  assert.equal(parseSize('פיתות תימניות עבודת יד')?.count ?? null, null, 'no number, no size');
  const hint = { unitHint: 'unit', bareUnit: 'unit', cuts: true };
  assert.equal(parseSize('7תבנית אלומיניום גדולXPO', hint).count, 7);
  assert.equal(parseSize('18ת.אלומיניום אינגלישXPO', hint).count, 18);
});

test('a count before "פיתות" only in the name sizes the product', () => {
  const p = productOf('7290000010011', [['מארז 10 פיתות תימניות עבודת יד'], ['מארז 10 פיתות תימניות עבודת יד']]);
  assert.deepEqual(p.size, { value: 1, unit: 'unit', count: 10 });
  assert.equal(p.sizeSource, 'name');
});

test('parseSize 27.11: a count before "לחמניות" / "טורטיות" / "לאפות" is the pack count; a weight or no number is not', () => {
  assert.deepEqual(parseSize('6 לחמניות רכות אנגל'), { value: 1, unit: 'unit', count: 6 });
  assert.deepEqual(parseSize('אנג\'ל מארז 6 לחמניות המבורגר'), { value: 1, unit: 'unit', count: 6 });
  assert.deepEqual(parseSize('8 טורטיות חיטה מלאה'), { value: 1, unit: 'unit', count: 8 });
  assert.deepEqual(parseSize('מארז 4 לאפות במלאכת יד'), { value: 1, unit: 'unit', count: 4 });
  assert.deepEqual(parseSize('לחמניות אצבע עם קמח טף 330 גרם'), { value: 330, unit: 'g', count: 1 });
  assert.equal(parseSize('לחמניות המבורגר בריוש')?.count ?? null, null, 'no number, no size');
});

test('parseSize 27.11: "25ש*2ג" is 25 bags of 2 g in a concept counted in pieces; in a weight-sold concept or with one bag it is not a count', () => {
  const unit = { unitHint: 'unit', bareUnit: 'unit', cuts: true };
  assert.deepEqual(parseSize('חליטת מנטה גן קסום25ש*2ג', unit), { value: 2, unit: 'g', count: 25 });
  assert.deepEqual(parseSize('חליטה גלילית 25ש*2גרם', unit), { value: 2, unit: 'g', count: 25 });
  assert.deepEqual(parseSize('חליטת תה קמומיל 20ש*2.5ג', unit), { value: 2.5, unit: 'g', count: 20 });
  assert.deepEqual(parseSize('תה צמחים מנטה 20שק*2.25ג', unit), { value: 2.25, unit: 'g', count: 20 }, 'the full noun was already read');
  assert.deepEqual(parseSize('נס קפה 25ש*2ג', { unitHint: 'g', bareUnit: 'g', cuts: false }), { value: 2, unit: 'g', count: 1 }, 'a weight-sold concept keeps its reading');
  assert.deepEqual(parseSize('חליטה 1ש*2ג', unit), { value: 2, unit: 'g', count: 1 }, 'one bag is no count');
});

test('a count stated in any name beats a per-piece weight in a concept counted in bags (receipt audit #843)', () => {
  // the three real chains' names of the 25-bag mint infusion: one chain writes the bag's weight, two the count
  const mint = productOf('7290000346212', [['הגן הקסום תה מנטה ויסוצקי 25 יחידות'], ['חליטת מנטה גן קסום25ש*2ג'], ['תה מנטה 25 שקיקים']]);
  assert.equal(mint.conceptId, 'tea-herbal');
  assert.deepEqual(mint.size, { value: 2, unit: 'g', count: 25 });
  // a name that writes only the weight of one bag ("2ג") beside names that count 25: the count wins, the weight stays the piece measure
  const lone = productOf('7290000346213', [['הגן הקסום תה מנטה ויסוצקי 25 יחידות'], ['הגן הקסום תה מנטה ויסוצקי 2ג'], ['תה מנטה הגן הקסום 25 שקיקים']]);
  assert.deepEqual(lone.size, { value: 2, unit: 'g', count: 25 });
  // names that state no count keep the weight they state; two different counts agree on nothing
  const none = productOf('7290000346214', [['הגן הקסום תה מנטה ויסוצקי 2ג'], ['תה מנטה הגן הקסום 2ג']]);
  assert.deepEqual(none.size, { value: 2, unit: 'g', count: 1 });
  const split = productOf('7290000346215', [['הגן הקסום תה מנטה ויסוצקי 25 יחידות'], ['הגן הקסום תה מנטה ויסוצקי 2ג'], ['תה מנטה הגן הקסום 20 שקיקים']]);
  assert.equal(split.size.count, 1, 'two different stated counts: the weight is not given either');
  // a pack weight above one bag's (40 g) is not a per-piece weight
  const pack = productOf('7290000346216', [['תה מנטה ביפיקס 40 גרם'], ['תה מנטה ביפיקס 25 יחידות']]);
  assert.equal(pack.size.value === 40 && pack.size.count === 25, false, 'a 40 g pack is not re-read as 25 bags of 40 g');
});
