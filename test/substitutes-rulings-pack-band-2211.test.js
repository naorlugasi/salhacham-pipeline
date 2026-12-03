import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { findSubstitute, findSubstitutes, _setConceptLookup } from '../src/pricing/substitutes.js';
import { compareCart } from '../src/pricing/compare.js';
import { compatible, conceptPolicy, wholePacks, variantSignature, rules } from '../src/pricing/substituteRules.js';

/**
 * Rulings 2 and 4 of the receipt audit (Naor, 22.11.2026, "כן, כולן"; receipt-audit-2026-11-20/phase2,
 * step r2-en-pack-pricing-band):
 *   2. an other-size stand-in is priced as the whole packs that cover the shopper's quantity, never one bigger
 *      pack per pack of the shopper's and never a fraction of a pack; a cheaper offer is compared on what the
 *      shopper's quantity costs, so a pack cheaper only because it is smaller is no cheaper offer;
 *   4. the price band (priceBand 2) reads the price per unit of measure, so a pack up to 3x the size at the
 *      same price per gram is not refused on price.
 * Names and prices are the chains' own, from the 19.11 catalogs of the five receipts. The concepts' size units
 * are pinned here (the concept config belongs to another track); the rules are the live rules.json.
 */
const CONCEPTS = {
  'candle-tealight': { id: 'candle-tealight', sizeUnit: 'unit' },
  'egg-regular': { id: 'egg-regular', sizeUnit: 'unit' },
  'frozen-pizza-ready': { id: 'frozen-pizza-ready', sizeUnit: 'unit' },
  toothbrush: { id: 'toothbrush', sizeUnit: 'unit' },
  sponge: { id: 'sponge', sizeUnit: 'unit' },
  'disposable-cups': { id: 'disposable-cups', sizeUnit: 'unit' },
  'body-wash': { id: 'body-wash', sizeUnit: 'ml' },
  pretzels: { id: 'pretzels', sizeUnit: 'g' },
  'water-soda': { id: 'water-soda', sizeUnit: 'ml' },
  'salmon-portions-frozen': { id: 'salmon-portions-frozen', sizeUnit: 'g' },
  'cookies-sandwich-filled': { id: 'cookies-sandwich-filled', sizeUnit: 'g' },
  'tahini-salad': { id: 'tahini-salad', sizeUnit: 'g' },
};
_setConceptLookup((id) => CONCEPTS[id] ?? null);
test.after(() => _setConceptLookup(null));

const g = (value, count = 1) => ({ value, unit: 'g', count });
const ml = (value, count = 1) => ({ value, unit: 'ml', count });
const units = (count) => ({ value: 1, unit: 'unit', count });
const product = (id, name, conceptId, category, size, more = {}) => ({ id, gtin: id, name, conceptId, category, size, unit: "יח'", isWeighted: false, aliases: [], privateLabelOf: null, brand: null, ...more });
const row = (p, price, name = p.name, promotions = []) => ({ storeItemId: `S_${p.id}`, gtin: p.gtin, code: p.gtin, name, price, isWeighted: false, unit: "יח'", inStock: true, promotions });
const listAt = (products, items, shopper, qty = 1) => {
  const mapping = new MappingEngine({ products, catalogs: { chain: { items } }, strictGtin: true });
  const args = { product: shopper, qty, chainId: 'chain', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: shopper.basePrice ?? null };
  const list = findSubstitutes(args);
  assert.equal(list[0]?.product.id, findSubstitute(args)?.product.id, 'the head of the list is the single offer');
  return list;
};
const judge = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: true, sizeUnit: 'unit', purpose: 'missing', ...more });
const HOME = 'בית וכלים';
const PHARM = 'פארם ותינוקות';

// --- ruling 2: whole packs ------------------------------------------------------------------------------------

test('wholePacks: the smallest whole number of packs that covers the need (strict ceil), at least one, never a fraction', () => {
  assert.equal(wholePacks(0.5, 1), 2, '100 tealights: two 50-packs');
  assert.equal(wholePacks(0.4, 1), 3, '100 tealights in 40-packs: three (120), never two (80)');
  assert.equal(wholePacks(12 / 18, 2), 3, 'two 18-egg packs: three 12-packs (36 eggs)');
  assert.equal(wholePacks(960 / 510, 2), 2, 'two 510 g pizzas: two 960 g pizzas - one is 960 of 1,020 g');
  assert.equal(wholePacks(960 / 510, 1), 1, 'one 510 g pizza: one 960 g pizza');
  assert.equal(wholePacks(20 / 7, 3), 2, 'three 7-tray packs (21): two 20-packs, one would be 20 of 21');
  assert.equal(wholePacks(0.5, 2), 4, 'two 1 L shampoos in 500 ml bottles: four, not three (1.5 L)');
  assert.equal(wholePacks(1 / 3, 1), 3, 'float noise: three thirds are one');
  assert.equal(wholePacks(2, 1), 1, 'a double pack for one: one pack, never half of one');
  assert.equal(wholePacks(null, 2), 2, 'no ratio: the quantity as it is');
  assert.equal(wholePacks(0.5, null), null);
});

test('compatible: `packs` comes back only when the caller passes qty, and is the quantity unless the size differs', () => {
  const shopper = product('7296073691761', 'נרות חימום בשקית 100 יחי', 'candle-tealight', HOME, units(100));
  const fifty = product('7290005095269', "נרות חימום 50 יח' שק", 'candle-tealight', HOME, units(50));
  const ninety = product('7290000000090', 'נרות חימום 90 יח', 'candle-tealight', HOME, units(90));
  assert.deepEqual(judge(shopper, fifty), { ok: true, caveats: ['other-size'] }, 'no qty: the verdict as before');
  assert.deepEqual(judge(shopper, fifty, { qty: 1 }), { ok: true, caveats: ['other-size'], packs: 2 });
  assert.deepEqual(judge(shopper, ninety, { qty: 3 }), { ok: true, packs: 3 }, 'inside the tolerance: one for one');
});

test('receipt R1 line 8, Carrefour: two 50-packs for 100 tealights, the promotion counted for two', () => {
  const shopper = product('7296073691761', 'נרות חימום בשקית 100 יחי', 'candle-tealight', HOME, units(100), { basePrice: 22.5 });
  const fifty = product('7290005095269', "נרות חימום 50 יח' שק", 'candle-tealight', HOME, units(50));
  const promo = [{ type: 'unit', minQty: 1, unitPrice: 8.9 }];
  const [offer] = listAt([shopper, fifty], [row(fifty, 11, fifty.name, promo)], shopper);
  assert.equal(offer.product.id, fifty.id);
  assert.equal(offer.packs, 2);
  assert.equal(offer.lineTotal, 17.8, 'not 8.9: half the candles');
});

test('receipt R5 line 57, Carrefour: two 18-egg packs are answered by three 12-packs, level with two 18-packs', () => {
  const shopper = product('742259241932', 'ביצים 18יח גדול L', 'egg-regular', 'מוצרי חלב וביצים', units(18), { basePrice: 21.81 });
  const eighteen = product('7290001201602', 'ביצים 18 יח L פיקוח מ.לסר', 'egg-regular', 'מוצרי חלב וביצים', units(18));
  const twelve = product('7290001201589', 'ביצים 12 יח ארוזות L פיקוח מ.לסר', 'egg-regular', 'מוצרי חלב וביצים', units(12));
  const list = listAt([shopper, eighteen, twelve], [row(eighteen, 21.81), row(twelve, 14.54)], shopper, 2);
  assert.deepEqual(list.map((e) => [e.product.id, e.lineTotal, e.packs ?? 2]), [[eighteen.id, 43.62, 2], [twelve.id, 43.62, 3]],
    'per egg level: the shopper\'s own size first; the 12-pack is three packs, not two at 26.8 for 24 eggs');
});

test('receipt R3 line 108, Osher Ad: two 510 g pizzas take two 960 g pizzas - one would not cover 1,020 g', () => {
  const shopper = product('7290018091111', 'מאמאמיה פיצה עם זיתים 510 גרם', 'frozen-pizza-ready', 'קפואים', g(510), { basePrice: 23.9 });
  const big = product('7290117268872', 'פיצה מרגריטה זיתים איטלקית 960 גרם', 'frozen-pizza-ready', 'קפואים', g(960));
  const [offer] = listAt([shopper, big], [row(big, 24.9, 'פיצה מרגריטה זיתים א')], shopper, 2);
  assert.deepEqual([offer.product.id, offer.packs ?? 2, offer.lineTotal, offer.caveats], [big.id, 2, 49.8, ['other-size']]);
});

test('receipt R3 line 34, Osher Ad: a twin pack of toothbrushes stands in for two single ones - exactly two, one pack', () => {
  const shopper = product('8693495051002', 'מברשת שיניים ילדים מיניונים עם מעמד ואקום לגילאי 6', 'toothbrush', PHARM, units(1), { basePrice: 12.9 });
  const twin = product('8718951122857', 'מברשת שיניים ילדים לגילאי 6+ עם סיבים רכים ומנקה לשון', 'toothbrush', PHARM, units(2));
  assert.deepEqual(judge(shopper, twin, { qty: 2 }), { ok: true, caveats: ['other-size'], packs: 1 });
  assert.equal(judge(shopper, twin, { qty: 1 }).reason, 'pack', 'one brush against a twin pack: still refused');
  assert.equal(judge(shopper, twin).reason, 'pack', 'no quantity: refused as before');
  // a cheaper offer since 3.12.2026 (rules.json sizeBand: a multipack against singles, the line's amount), confirm-only
  assert.deepEqual(judge(shopper, twin, { qty: 2, purpose: 'cheaper' }), { ok: true, caveats: ['other-size'], offerOnly: true, confirmOnly: true, sizeBand: true, packs: 1 });
  // and the other way: a twin pack bought, two singles answer it exactly
  assert.deepEqual(judge(twin, shopper, { qty: 1 }), { ok: true, caveats: ['other-size'], packs: 2 });
  // one sponge against a pack of three stays refused unless the shopper buys three
  const sponge = product('7290001439433', 'ספוג רחצה', 'sponge', PHARM, units(1));
  const three = product('6952379521317', 'ספוג רחצה 3 יח', 'sponge', PHARM, units(3));
  assert.equal(judge(sponge, three, { qty: 1 }).reason, 'pack');
  assert.deepEqual(judge(sponge, three, { qty: 3 }), { ok: true, caveats: ['other-size'], packs: 1 });
  const [offer] = listAt([shopper, twin], [row(twin, 17.9)], shopper, 2);
  assert.deepEqual([offer.product.id, offer.packs, offer.lineTotal], [twin.id, 1, 17.9]);
});

test('a cup\'s volume is not a pack size: 210 ml cups are one pack of 50 against 300 ml ones (rules.json `nearest`)', () => {
  const shopper = product('835811008996', 'כוסות קרטון 50 10O', 'disposable-cups', HOME, ml(300));
  const small = product('7290001670255', 'כוסות קרטון הנמל 50 יח', 'disposable-cups', HOME, ml(210));
  // the size rule still calls 210 ml another size; the pack is not two packs' worth of 300 ml cups
  // (29.11.2026: the cup outside the tolerance is flagged for the ranking, `pieceOutside`; the counts compared go back)
  const fifty = { value: 1, unit: 'unit', count: 50 };
  assert.deepEqual(judge(shopper, small, { qty: 1, referencePrice: 9, candidatePrice: 4.9 }), { ok: true, caveats: ['other-size'], packs: 1, pieceOutside: true, pieceSizes: { shopper: fifty, candidate: fifty } });
  // and the band reads the pack prices: 4.4 x 2 < 9 is under it, whatever 4.4 per "210 ml" would make per 300 ml -
  // refused until owner ruling 15 (27.11.2026), now a 'much-cheaper' offer
  assert.equal(judge(shopper, small, { qty: 1, referencePrice: 9, candidatePrice: 4.4 }).muchCheaper, true);
});

// --- ruling 2: the cheaper offer is compared on what the quantity costs ----------------------------------------

test('receipt R5 line 14, Carrefour: two Bouvard 120 g at 23.80 are no cheaper offer for two Milka 156 g at 27', () => {
  const P = 'חטיפים וממתקים';
  const milka = product('7622201401900', 'עוגיות מילקה סנסיישן אוראו 156 גרם', 'cookies-sandwich-filled', P, g(156));
  const bouvard = product('3560071117085', "עוגיות סנדויץ' במילו", 'cookies-sandwich-filled', P, g(120), { privateLabelOf: 'chain' });
  const mapping = new MappingEngine({ products: [milka, bouvard], catalogs: { chain: { items: [row(milka, 13.9, milka.name, [{ type: 'multi', minQty: 2, totalPrice: 27 }]), { ...row(bouvard, 11.9), privateLabel: true }] } }, strictGtin: true });
  const args = { product: milka, qty: 2, chainId: 'chain', mapping, policy: 'cheapest', purpose: 'cheaper', referencePrice: 13.9 };
  // the line is cheaper (23.80 < 27), so without the shopper's line the old comparison still finds it
  assert.equal(findSubstitute(args)?.product.id, bouvard.id);
  // per gram it is dearer: 23.80 for 240 g is 30.95 for the 312 g the shopper buys
  assert.equal(findSubstitute({ ...args, referenceLine: 27 }), null);
  // at 10.5 a pack (27.30 for 312 g) it is still dearer per gram: not offered. Since 3.12.2026 120 g is another size for
  // 156 g (rules.json sizeBand.sameSize ±15%): three packs cover the line, and the offer must be 10% cheaper per gram -
  // at 9.9 (25.74 for 312 g, 4.7% under 27) it is not; at 8.5 (22.10, 18% under) it is, three packs for 25.50
  assert.equal(findSubstitute({ ...args, mapping: new MappingEngine({ products: [milka, bouvard], catalogs: { chain: { items: [row(milka, 13.9), row(bouvard, 10.5)] } }, strictGtin: true }), referenceLine: 27 }), null);
  const fair = new MappingEngine({ products: [milka, bouvard], catalogs: { chain: { items: [row(milka, 13.9), row(bouvard, 9.9)] } }, strictGtin: true });
  assert.equal(findSubstitute({ ...args, mapping: fair, referenceLine: 27 }), null);
  const cheap = new MappingEngine({ products: [milka, bouvard], catalogs: { chain: { items: [row(milka, 13.9), row(bouvard, 8.5)] } }, strictGtin: true });
  assert.equal(findSubstitute({ ...args, mapping: cheap, referenceLine: 27 })?.lineTotal, 25.5);
});

test('receipt R4 line 14, Shufersal: 250 g of tahini salad at 12.90 is no saving on 300 g at 14.90', () => {
  const P = 'סלטים';
  const shopper = product('7290006666314', 'סלט טחינה 300 גרם', 'tahini-salad', P, g(300));
  const smaller = product('7296073725435', 'סלט טחינה 250 גרם', 'tahini-salad', P, g(250), { privateLabelOf: 'shufersal' });
  const mapping = new MappingEngine({ products: [shopper, smaller], catalogs: { shufersal: { items: [row(shopper, 14.9), { ...row(smaller, 12.9), privateLabel: true }] } }, strictGtin: true });
  const chains = [{ id: 'shufersal', name: 'Shufersal', branches: [{ id: 's1', name: 'Branch', city: 'תל אביב' }] }];
  const result = compareCart({ cart: { lines: [{ productId: shopper.id, qty: 1 }] }, chains, mapping, substitutes: { policy: 'privateLabel', apply: 'ask' } });
  const line = result.rows.find((r) => r.chainId === 'shufersal').lines[0];
  assert.equal(line.lineTotal, 14.9);
  assert.equal(line.alternative, null, '5.16 per 100 g against 4.97: not cheaper for the quantity');
});

// --- ruling 4: the band per unit of measure -------------------------------------------------------------------

test('price band per unit of measure: a pack up to 3x the size at the same price per ml is not refused on price', () => {
  const P = 'פארם ותינוקות';
  const dove = product('8712561594240', 'דאב תחליב רחצה להזנה עמוקה 500 מ"ל', 'body-wash', P, ml(500));
  const kif = product('7290108356250', 'תחליב רחצה כיף משאבה 1.4 ליטר', 'body-wash', P, ml(1400));
  const args = { requireSize: true, sizeUnit: 'ml', purpose: 'missing', referencePrice: 6, candidatePrice: 17.9 };
  // 17.9 is 3x the pack price of 6 (refused before); per 500 ml it is 6.39, inside the band
  assert.deepEqual(compatible({ product: dove, candidate: kif, ...args }), { ok: true, caveats: ['other-size'] });
  // 3.5x the price per ml is still refused
  assert.equal(compatible({ product: dove, candidate: kif, ...args, referencePrice: 2.5 }).reason, 'price-band');
});

test('price band per unit of measure: a smaller pack is judged per gram (receipt R1 line 27, Osher Ad pretzels)', () => {
  const P = 'חטיפים וממתקים';
  const shopper = product('7290017928685', 'בייגלה שמיניות מלח 400 גר מאיר בייגל סוג', 'pretzels', P, g(400));
  const smaller = product('7290000312842', 'בייגלה שמיניות מלך ה 300 גרם', 'pretzels', P, g(300));
  const args = { requireSize: true, sizeUnit: 'g', purpose: 'missing', referencePrice: 11.9 };
  // 5.9 for 300 g is 7.87 for 400 g: inside the band of 11.9 (its pack price alone, 5.9 x 2 < 11.9, refused it)
  assert.deepEqual(compatible({ product: shopper, candidate: smaller, ...args, candidatePrice: 5.9 }), { ok: true });
  // 5.33 per 400 g: under the band on both - refused until owner ruling 15 (27.11.2026), now 'much-cheaper'
  assert.deepEqual(compatible({ product: shopper, candidate: smaller, ...args, candidatePrice: 4 }), { ok: true, confirmOnly: true, muchCheaper: true }, '5.33 per 400 g');
});

test('price band per unit of measure only ever lets more through: same size, unsized, and a bulk pack keep their verdicts', () => {
  const salmon = product('7296073755104', 'נתחי פילה סלמון ע.ע קפוא', 'salmon-portions-frozen', 'בשר ודגים', g(500));
  const best = product('7290019981206', 'מנות פילה סלמון בסט סקומפנייט', 'salmon-portions-frozen', 'בשר ודגים', g(500));
  // the same size at half the reference: per gram it is half too - the band's lower side: refused until owner ruling
  // 15 (27.11.2026, finding 24), now a 'much-cheaper' offer the shopper confirms
  assert.deepEqual(compatible({ product: salmon, candidate: best, requireSize: true, sizeUnit: 'g', purpose: 'missing', referencePrice: 59.9, candidatePrice: 29.9 }), { ok: true, confirmOnly: true, muchCheaper: true });
  // no size to measure by: the pack prices, as before
  const sponge = product('7290001439432', 'ספוג רחצה', 'sponge', PHARM, units(1));
  const unsized = product('5566774570842', 'ספוג רחצה עדין רמילוי', 'sponge', PHARM, null);
  assert.equal(judge(sponge, unsized, { referencePrice: 10, candidatePrice: 4.9 }).muchCheaper, true);
  // six 1.5 L sodas at 16.90 for six 500 ml at 15.90: per litre 5.63 against 15.90 is outside the band, its pack
  // price is not - not refused (ruling 3 wants such a pack shown as the alternative)
  const soda = product('7290016006346', 'שישיית שרינק 500 מל שוופס סודה', 'water-soda', 'משקאות', ml(500, 6));
  const bulk = product('7290019153504', 'שישיית מי עדן סודה 1.5 ליטר', 'water-soda', 'משקאות', ml(1500, 6));
  assert.deepEqual(compatible({ product: soda, candidate: bulk, requireSize: true, sizeUnit: 'ml', purpose: 'missing', referencePrice: 15.9, candidatePrice: 16.9 }), { ok: true, caveats: ['other-size'] });
});

// --- the price band no longer stands between a tube and a cup: the names do -------------------------------------

test('yogurt-fruit: tubes are their own kind - a 150 g cup does not stand in for a pack of tubes (receipt R5 line 69)', () => {
  const r = rules();
  assert.deepEqual(variantSignature('יופלה טיובים יוגורט עם תות - מארז 6 יחידות', r, 'yogurt-fruit'), ['טיוב', 'תות']);
  assert.deepEqual(variantSignature('יופלה טיוב יוגורט במרקם חלק תות', r, 'yogurt-fruit'), ['טיוב', 'תות']);
  const P = 'מוצרי חלב וביצים';
  const tubes = product('7290110324551', 'יופלה טיובים יוגורט עם תות - מארז 6 יחידות', 'yogurt-fruit', P, g(348));
  const cup = product('7290006664532', 'יוגורט דנונה תות 3% שומן 150 מ"ל', 'yogurt-fruit', P, g(150));
  const verdict = compatible({ product: tubes, candidate: cup, requireSize: true, sizeUnit: 'g', purpose: 'missing', referencePrice: 15, candidatePrice: 3.8, candidateName: 'דנונה פרי תות 150 גר' });
  assert.equal(verdict.reason, 'variant');
});

// --- 26.11.2026, review of the step: what the pack-price band used to refuse, the names now refuse -----------

test('ruling 4 sweep: a can of white beans is not a kilo of dry beans, though per gram they are in band', () => {
  const P = 'שימורים בישול ואפייה';
  const dry = product('7290000000101', 'שעועית לבנה 1 ק"ג', 'beans-white', P, g(1000), { basePrice: 14.7 });
  const brine = product('7290000000102', 'שעועית לבנה במי מלח 400 גרם', 'beans-white', P, g(400));
  const sauce = product('7290000000103', 'שעועית לבנה ברוטב עגבניות 420 גרם', 'beans-white', P, g(420));
  const can = product('7290000000104', 'שימורי שעועית לבנה 400 גרם', 'beans-white', P, g(400));
  const bag = product('7290000000105', 'שעועית לבנה 500 גרם', 'beans-white', P, g(500));
  const verdict = (a, b, price, reference = a.basePrice ?? price) => judge(a, b, { sizeUnit: 'g', qty: 1, referencePrice: reference, candidatePrice: price });
  assert.equal(verdict(dry, brine, 6.9).reason, 'variant');
  assert.equal(verdict(dry, sauce, 6.5).reason, 'variant');
  assert.equal(verdict(sauce, can, 6.9).reason, 'variant', 'beans in sauce are not plain canned beans');
  assert.equal(verdict(brine, can, 6.9).ok, true, 'two cans: one kind');
  assert.deepEqual(verdict(dry, bag, 6.9), { ok: true, caveats: ['other-size'], packs: 2 }, 'the dry bag of another size still stands in');
});

test('ruling 4 sweep: herbal infusions are kinds by their herb, sparkling water is not still water', () => {
  const H = 'קפה תה ומשקאות חמים';
  const bedouin = product('7290000000201', 'חליטה בדואית 20 שק', 'tea-herbal', H, units(20), { basePrice: 16.1 });
  const fennel = product('7290000000202', 'פומפדור חליטת צמחים שומר 20 שק', 'tea-herbal', H, units(20));
  const bedouin2 = product('7290000000203', 'חליטה בדואי 40 שקיקים', 'tea-herbal', H, units(40));
  assert.deepEqual(variantSignature(bedouin.name, rules(), 'tea-herbal'), variantSignature(bedouin2.name, rules(), 'tea-herbal'), 'בדואית / בדואי: one kind');
  assert.equal(judge(bedouin, fennel, { qty: 1, referencePrice: 16.1, candidatePrice: 16.1 }).ok, false);
  assert.deepEqual(variantSignature('חליטת קמומיל (בבונג) 25 שק', rules(), 'tea-herbal'), variantSignature('חליטת בבונג ביופיקס', rules(), 'tea-herbal'), 'בבונג is chamomile');
  const D = 'משקאות';
  const still = product('7290000000301', 'מים מינרליים טבעיים 1.5 ליטר', 'water-still', D, ml(1500), { basePrice: 3.9 });
  const fizzy = product('7290000000302', 'מים מינרלים מבעבעים 1.5 ליטר', 'water-still', D, ml(1500));
  const fizzy2 = product('7290000000303', 'מים מינרלים מוגזים 1 ליטר', 'water-still', D, ml(1000));
  assert.equal(judge(still, fizzy, { sizeUnit: 'ml', qty: 1, referencePrice: 3.9, candidatePrice: 4.9 }).reason, 'variant');
  assert.deepEqual(variantSignature(fizzy.name, rules(), 'water-still'), variantSignature(fizzy2.name, rules(), 'water-still'), 'מבעבעים / מוגזים: one kind');
});

test('ruling 4 sweep: colour cosmetics are never offered - the shade is the product', () => {
  for (const id of ['hair-color', 'hair-color-spray', 'foundation', 'concealer', 'lip-gloss', 'lip-pencil', 'eye-shadow']) assert.equal(conceptPolicy(id, rules()), 'none', id);
  // lip-stick also holds the lip balms (confirmed 299: classic Labello is the offer), nail-polish the base and top coats
  for (const id of ['lip-stick', 'nail-polish']) assert.notEqual(conceptPolicy(id, rules()), 'none', id);
  assert.notEqual(conceptPolicy('shampoo', rules()), 'none', 'hair care itself is still offered');
});
