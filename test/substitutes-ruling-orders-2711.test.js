import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { findSubstitute, findSubstitutes, _setConceptLookup } from '../src/pricing/substitutes.js';
import { compatible, compileRules, orderAxisMatch, variantSignature, rules, RULES_FILE } from '../src/pricing/substituteRules.js';
import { readFileSync } from 'node:fs';

/**
 * 27.11.2026, receipt audit round 5 (receipt-audit-2026-11-20/phase2, step r5-en-ruling-orders): what was left of
 * rulings 2, 3 and 6 (Naor, 22.11.2026, "כן, כולן").
 *   - ruling 6, the brand alone never refuses: both products' brands leave both sides' names (Elite's
 *     "שוקולד פרה מריר" for "פרה"'s own dark bar, finding 232), and chocolate-bar-dark's own words are no flavour;
 *   - ruling 3, a double roll of paper towel is more paper at the shopper's count - another size, ranked in the
 *     shopper's size class (refuted X41), never a regular roll for a double one (confirmed 683, 685, 691);
 *   - ruling 3, a smaller exact size cheaper at the till holds back a bigger pack that costs more than the shopper's
 *     own size would in it (finding 158);
 *   - rulings 2 and 3, a tray stating the shopper's footprint goes ahead in its size class (finding 192);
 *   - ruling 2, a twin pack of the shopper's own tube is the exact size for two (finding 559).
 * Names and prices are the chains' own, from the 19.11 catalogs of the receipts. The concepts' size units are pinned
 * here (the concept config belongs to another track); the rules are the live rules.json.
 */
const CONCEPTS = {
  'chocolate-bar-dark': { id: 'chocolate-bar-dark', sizeUnit: 'g' },
  'paper-towel': { id: 'paper-towel', sizeUnit: 'unit' },
  'tuna-canned': { id: 'tuna-canned', sizeUnit: 'g' },
  'spice-turmeric': { id: 'spice-turmeric', sizeUnit: 'g' },
  'disposable-aluminum-trays': { id: 'disposable-aluminum-trays', sizeUnit: 'unit' },
  'toothpaste': { id: 'toothpaste', sizeUnit: 'ml' },
};
_setConceptLookup((id) => CONCEPTS[id] ?? null);
test.after(() => _setConceptLookup(null));

const r = rules();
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
const ids = (list) => list.map((e) => e.product.id);
const missing = (p, c, more = {}) => compatible({ product: p, candidate: c, requireSize: true, sizeUnit: CONCEPTS[p.conceptId]?.sizeUnit ?? null, purpose: 'missing', ...more });
const SNACKS = 'חטיפים וממתקים';
const HOME = 'ניקיון וטואלטיקה';

// --- ruling 6: the brand alone never refuses -----------------------------------------------------------------

test('ruling 6: a brand written inside the other maker\'s name leaves both names (R3 line 43, Elite "שוקולד פרה מריר" at victory)', () => {
  const shopper = product('7290100854266', 'שוקולד פרה מריר 60% מוצקי קקאו - פרווה', 'chocolate-bar-dark', SNACKS, g(100), { brand: 'פרה', manufacturer: 'שטראוס גרופ', basePrice: 12.9 });
  const elite = product('7290000170077', 'שוקולד פרה מריר 100 גרם בד"צ לל"ג', 'chocolate-bar-dark', SNACKS, g(100), { brand: 'עלית', manufacturer: 'שטראוס גרופ' });
  // "פרה" split "שוקולד ... מריר" in Elite's name only: plain chocolate against dark, refused for the brand alone.
  // 28.11.2026 (receipt audit 224, r9-en-stated-unknown): no longer refused on the brand - but Elite's names state no
  // cocoa share against the shopper's 60%, so it is offered 'percent-unconfirmed' and confirmed by the shopper.
  const unconfirmed = { ok: true, caveats: ['percent-unconfirmed'], confirmOnly: true };
  assert.deepEqual(missing(shopper, elite, { referencePrice: 12.9, candidatePrice: 9.9 }), unconfirmed);
  assert.deepEqual(missing(shopper, { ...elite, brand: 'פרה' }, { referencePrice: 12.9, candidatePrice: 9.9 }), unconfirmed);
  // the chains' names of the shopper's bar ("שוקולד פרה 60% קקאו", "פרה שוק.מריר60% 100") add no flavour either: the
  // concept's own words are not read in chocolate-bar-dark
  const named = { ...shopper, names: ['פרה שוק.מריר60% 100', 'שוקולד פרה 60% קקאו', 'שוקולד פרה שוקולד מריר 60% 100 גרם', 'שוקולד מריר מעולה 60'] };
  assert.deepEqual(missing(named, elite, { candidateName: 'שוקולד פרה מריר', referencePrice: 12.9, candidatePrice: 9.9 }), unconfirmed);
  const list = listAt([shopper, elite], [row(elite, 9.9, 'שוקולד פרה מריר')], shopper);
  assert.deepEqual(ids(list), [elite.id]);
});

test('ruling 6: the exemption keeps every kind-word of a dark bar - sea salt, peel, nuts are not the plain bar', () => {
  assert.ok(r.variantExempt.get('chocolate-bar-dark').has('שוקולד'));
  const plain = product('1', 'שוקולד מריר 100 גרם', 'chocolate-bar-dark', SNACKS, g(100), { brand: 'עלית' });
  for (const name of ['שוקולד מריר עם מלח ים 100 גרם', 'שוקולד מריר קליפות תפוז 100 גרם', 'שוקולד מריר פקאן 100 גרם']) {
    // the same brand's is the other-flavour last resort (a filling of a bar is a taste, variant.kindwordIsFlavour),
    // never the same product; another brand's is refused (ruling 5: a kind-word never softens across brands)
    assert.deepEqual(missing(plain, product('2', name, 'chocolate-bar-dark', SNACKS, g(100), { brand: 'עלית' })), { ok: true, caveats: ['other-flavour'] }, name);
    assert.equal(missing(plain, product('2', name, 'chocolate-bar-dark', SNACKS, g(100), { brand: 'ריטר ספורט' })).reason, 'variant', name);
  }
  // and another flavour of the vocabulary still reads (orange is not the plain dark bar)
  assert.deepEqual(variantSignature('שוקולד מריר בטעם תפוז', r, 'chocolate-bar-dark'), ['שוקולד מריר', 'תפוז']);
});

test('ruling 6, narrowed after review (27.11.2026): only the bare "שוקולד" leaves a dark bar\'s reading - a bar that states nothing is not the dark bar', () => {
  // The exemption is the bare word only: "קקאו" folds to it, so "שוקולד מריר 60% קקאו" read a plain chocolate beside
  // the dark one. "שוקולד מריר" stays read; exempting it too let every bar whose name the vocabulary cannot read
  // (orange, gin or mousse filled, nougat) pass as the plain dark bar of another brand: 3,496 -> 6,611 accepted
  // pairs over the 221 dark bars of the 19.11 catalogue; now 3,496 -> 4,359 (961 opened, plain dark bars that
  // also write "קקאו"; 98 closed, each with an orange, gin, mousse or flakes bar on one side).
  assert.ok(!r.variantExempt.get('chocolate-bar-dark').has('שוקולד מריר'));
  const gonz = product('8', 'גונץ שוקולד מריר 100 גרם כשל"פ', 'chocolate-bar-dark', SNACKS, g(100), { brand: 'גונץ' });
  assert.deepEqual(variantSignature('שוקולד מריר 60% קקאו', r, 'chocolate-bar-dark'), ['שוקולד מריר']);
  // (6.12.2026, Naor: a percent stated on one side only is confirm-only, in either direction)
  assert.deepEqual(missing(gonz, product('9', 'שוקולד מריר 60% קקאו', 'chocolate-bar-dark', SNACKS, g(100), { brand: 'עלית' })), { ok: true, caveats: ['percent-unconfirmed'], confirmOnly: true });
  for (const [name, brand] of [['לינדט שוקולד אקסלנס אורנגי 100 גרם', 'לינדט'], ['שוקולד קמיל בלוך גין מריר 100 גר', 'קמיל בלוך'], ['שוקולד קמיל בלוך מוס מריר 100 גר', 'קמיל בלוך'], ['המלט- שוקוליס דפדפי שוקולד 57% 125 גר', 'המלט']]) {
    assert.equal(missing(gonz, product('10', name, 'chocolate-bar-dark', SNACKS, g(100), { brand })).reason, 'variant', name);
  }
  // a brand that splits the two words is taken out first, and the dark bar is read whole
  assert.deepEqual(missing(gonz, product('11', 'טבלת שוקולד טורינו מריר 100 גר', 'chocolate-bar-dark', SNACKS, g(100), { brand: 'טורינו' })), { ok: true });
});

test('ruling 6: another maker\'s brand leaves a name only when none of its words is a product word ("קפה עלית" keeps the coffee of "אלדין קפה")', () => {
  const raw = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
  const own = compileRules(raw);
  const aladin = product('3', 'אלדין קפה טורקי קלוי וטחון באריזת ואקום', 'coffee-turkish', 'קפה ותה', g(200), { brand: 'קפה עלית', manufacturer: 'שטראוס קפה' });
  const elite = product('4', 'קפה עלית טורקי וואקום', 'coffee-turkish', 'קפה ותה', g(200), { brand: 'עלית', manufacturer: 'שטראוס גרופ' });
  // the shopper's own brand still leaves its own name; taken out of Elite's name too it would cut "קפה" from one side
  assert.equal(compatible({ product: aladin, candidate: elite, requireSize: false, purpose: 'missing' }, own).ok, true);
  assert.equal(compatible({ product: elite, candidate: aladin, requireSize: false, purpose: 'missing' }, own).ok, true);
});

test('ruling 6 sweep: a men\'s hair-removal cream is its own kind, not only by accident of the brand standing in front', () => {
  const men = product('5', 'ויט קרם לגבר 200 מ"ל', 'hair-removal-cream', HOME, ml(200), { brand: 'רקיט בנקיזר', manufacturer: 'רקיט בנקיזר' });
  const women = product('6', 'ויט קרם להסרת שיער לעור רגיש 100 מ"ל', 'hair-removal-cream', HOME, ml(100), { brand: 'ויט', manufacturer: 'רקיט בנקיזר' });
  assert.ok(variantSignature(men.name, r, 'hair-removal-cream').includes('kind:men'));
  assert.equal(compatible({ product: men, candidate: women, requireSize: false, purpose: 'missing' }).reason, 'variant');
  assert.equal(compatible({ product: women, candidate: men, requireSize: false, purpose: 'missing' }).reason, 'variant');
});

// --- ruling 3: a double roll is more of the product -----------------------------------------------------------

const XPO = product('7290103706234', 'מגבות נייר 6 גלילים XPO', 'paper-towel', HOME, units(6), { brand: 'שניב תעשיות נייר', privateLabelOf: 'shufersal', basePrice: 12.9 });
const SANO = product('7290108352900', 'מגבות הפלא בגליל כפול, 6 גלילים במארז', 'paper-towel', HOME, units(6), { brand: 'סנו סושי', manufacturer: 'סנו מפעלי ברונוס' });
const KESHET16 = product('7290103704216', 'מגבות נייר קשת 16 יח', 'paper-towel', HOME, units(16), { brand: 'שניב תעשיות נייר' });

test('ruling 3: a double roll for a regular one is another size of the same product, offered for a missing line only (refuted X41)', () => {
  assert.deepEqual(missing(XPO, SANO, { qty: 1 }), { ok: true, caveats: ['other-size'], packs: 1, moreOf: true });
  // never "the same for less" on a line the chain sells
  assert.equal(compatible({ product: XPO, candidate: SANO, requireSize: true, sizeUnit: 'unit', purpose: 'cheaper' }).reason, 'variant');
  // a double-roll shopper takes only double rolls: six regular rolls are half the paper (confirmed 683, 685, 691)
  assert.equal(missing(SANO, XPO).reason, 'variant');
  const double = product('7290103702533', 'מגבות נייר כפול 6 יח רמילוי', 'paper-towel', HOME, units(6));
  assert.deepEqual(missing(SANO, double), { ok: true });
  // a long roll stays a kind of its own
  assert.equal(missing(XPO, product('7290108359190', 'מגבות הפלא בגליל ארוך פי 3, 4 גלילים במארז', 'paper-towel', HOME, units(4))).reason, 'variant');
});

test('ruling 3: the double 6-roll is the shopper\'s size class - cheaper at the till than the 16-roll, it is shown and the 16-roll listed (R1 line 26, osherad)', () => {
  const list = listAt([XPO, SANO, KESHET16], [row(SANO, 22.9, 'מגבות נייר סנו סושי'), row(KESHET16, 23.9)], XPO);
  assert.deepEqual(ids(list), [SANO.id, KESHET16.id]);
  assert.deepEqual(list[0].caveats, ['other-size']);
  // dearer at the till than the 16-roll, the 16-roll (cheaper per roll too) stays the default
  assert.deepEqual(ids(listAt([XPO, SANO, KESHET16], [row(SANO, 24.9), row(KESHET16, 23.9)], XPO)), [KESHET16.id, SANO.id]);
});

// --- ruling 3: a smaller exact size cheaper at the till ---------------------------------------------------------

test('ruling 3: three tins cheaper at the till than the shopper\'s four would cost in them hold the bigger pack back (R3 line 13, victory)', () => {
  const P = 'שימורים';
  const shopper = product('8004030103399', 'ריו מרה טונה בשמן זית רביעיות 80*4 גרם', 'tuna-canned', P, g(80, 4), { basePrice: 35.2, brand: 'ריו מרה' });
  const three = product('8004030344938', 'ריו מארה טונה בשמן זית שלישיות 80 גרם', 'tuna-canned', P, g(80, 3), { brand: 'ריו מרה' });
  const own = product('793150011391', 'טונה בשמן זית 80*3 ויקטורי', 'tuna-canned', P, g(80, 3), { brand: 'ויקטורי' });
  const big = product('7290117267394', 'רביעית טונה בשמן זית 140 גרם בקרטונית פתח-קל', 'tuna-canned', P, g(140, 4), { brand: 'ויליפוד' });
  const all = [shopper, three, own, big];
  // 14.90 for 240 g is 19.87 for the shopper's 320 g: the 4 x 140 g at 24.90 costs more than that, so it no longer
  // passes the own-label tins; the shopper's brand leads its size class (ruling 6), the bigger pack is listed
  assert.deepEqual(ids(listAt(all, [row(three, 30.9), row(own, 14.9), row(big, 24.9)], shopper)), [three.id, own.id, big.id]);
  // at 19.90 (26.53 for 320 g) the own-label tins are cheaper at the till only because they are fewer: the bigger pack,
  // cheaper at the till than the Rio Mare tins and per gram than both, is the default again (the reading of 26.11)
  assert.deepEqual(ids(listAt(all, [row(three, 30.9), row(own, 19.9), row(big, 24.9)], shopper)), [big.id, three.id, own.id]);
});

test('ruling 3: the 26.11 reading stays where the smaller exact size is no cheaper than the shopper\'s own size would be (turmeric, 120 g)', () => {
  const P = 'תבלינים';
  const shopper = product('100', 'כורכום טחון 120 גרם', 'spice-turmeric', P, g(120), { basePrice: 8.9, brand: 'פרג' });
  const mine = product('103', 'כורכום טחון 120 גרם פרג', 'spice-turmeric', P, g(120), { brand: 'פרג' });
  const small = product('101', 'כורכום טחון 100 גרם', 'spice-turmeric', P, g(100), { brand: 'מילוטל' });
  const big = product('102', 'כורכום טחון 200 גרם', 'spice-turmeric', P, g(200), { brand: 'מילוטל' });
  // 7.80 for 100 g is 9.36 for 120 g, and the 200 g at 7.90 costs less than that: it passes the 100 g and leads
  assert.deepEqual(ids(listAt([shopper, mine, small, big], [row(mine, 9.9), row(small, 7.8), row(big, 7.9)], shopper)), [big.id, mine.id, small.id]);
});

// --- rulings 2 and 3: a tray stating the shopper's footprint ----------------------------------------------------

test('rulings 2 and 3: the tray stating the shopper\'s 26x32 footprint goes ahead of the other sizes (R3 line 22, victory, two 4-packs)', () => {
  const shopper = product('7290015641487', 'תבניות אלומיניום 5*26*32 ס"מ - 4 במארז', 'disposable-aluminum-trays', HOME, units(4), { basePrice: 9.9 });
  const large = product('835811001676', 'תבנית אלומיניום גדולה 32*26 ס"מ - 9 יח', 'disposable-aluminum-trays', HOME, units(9));
  const deep = product('835811006435', 'תבנית אלומיניום מלבנית עמוקה 19*31 ס"מ +מכסים', 'disposable-aluminum-trays', HOME, units(9), { brand: 'הנמל' });
  const medium = product('7290104859816', 'תבנית אלומניום בינונית R2 7 יח פאלאס', 'disposable-aluminum-trays', HOME, units(7));
  assert.equal(orderAxisMatch(shopper, large), true);
  assert.equal(orderAxisMatch(shopper, deep), false);
  assert.equal(orderAxisMatch(shopper, medium), false);
  // the 7-pack is cheapest per tray (two at 8.00 = 16.00 for 14), the 26x32 9-pack covers the eight in one pack at 10.90
  const list = listAt([shopper, large, deep, medium], [row(large, 10.9), row(deep, 10.9), row(medium, 8)], shopper, 2);
  assert.deepEqual(ids(list), [large.id, medium.id, deep.id]);
  // ordering only: a tray that states another footprint, or none, is still offered
  assert.equal(list.length, 3);
});

// --- ruling 2: a twin pack of the shopper's own tube ------------------------------------------------------------

test('ruling 2: a twin pack of the shopper\'s 125 ml tube is the exact size for two tubes (R3 line 90, osherad)', () => {
  const shopper = product('8718951626164', 'משחת שיניים קולגייט מקס פרש 125 מ"ל', 'toothpaste', HOME, ml(125), { brand: 'קולגייט', basePrice: 18.9 });
  const twin = product('7290111936647', 'מארז זוג משחת שיניים קולגייט מקס פרש נשימה רעננה', 'toothpaste', HOME, ml(125, 2), { brand: 'קולגייט' });
  const gel = product('7290002730811', 'משחת שיניים ג\'ל פסים מרעננים קולגייט 100 מ"ל', 'toothpaste', HOME, ml(100), { brand: 'קולגייט' });
  assert.deepEqual(missing(shopper, twin, { qty: 2 }), { ok: true, packs: 1, exactPieces: true });
  // one tube against a twin pack: since 3.12.2026 (main, sizeBand: a multipack against singles on a missing line, compared
  // on the amounts inside the ×3 span) another size, never applied on its own - the pack rule refused it before
  assert.deepEqual(missing(shopper, twin, { qty: 1 }), { ok: true, caveats: ['other-size'], packs: 1 });
  // the mirror: a twin-pack line of one, two single tubes
  assert.deepEqual(missing(twin, shopper, { qty: 1 }), { ok: true, packs: 2, exactPieces: true });
  // another measure per piece is no twin of the shopper's: 2 x 100 ml for 125 ml stays refused
  assert.deepEqual(missing(shopper, { ...twin, size: ml(100, 2) }, { qty: 2 }).caveats, ['other-size'], 'another size now (main 3.12.2026), not the twin');
  const list = listAt([shopper, twin, gel], [row(twin, 19.9), row(gel, 11.9)], shopper, 2);
  assert.deepEqual(ids(list), [twin.id, gel.id]);
  assert.equal(list[0].lineTotal, 19.9);
  assert.equal(list[0].packs, 1);
  assert.deepEqual(list[0].caveats ?? [], []);
});
