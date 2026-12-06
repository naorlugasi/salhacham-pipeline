import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { findSubstitute, findSubstitutes, _setConceptLookup } from '../src/pricing/substitutes.js';
import { compatible, sizeRatio, sizeWithin, packRatio, ownMeasurePrices, twinKey, variantSignature, rules } from '../src/pricing/substituteRules.js';

/**
 * 22.11.2026 - size in compatible() and in a missing line's ranking (receipt audit, phase 2 step
 * r1-en-size-ranking; receipt-audit-2026-11-20/phase2/r1-en-size-ranking.md). Five mechanisms, each from lines of
 * the five receipts:
 *   (a) a candidate with no size that the rules accepted was ranked after every sized one (a 3.90 head of lettuce
 *       behind a 7.90 one), and a list whose shopper's size is unknown was ordered by line price alone (400 g of
 *       pasta at 6.90 before 500 g at 6.90);
 *   (b) in a concept counted in pieces an unsized candidate was refused even for a shopper's single piece;
 *   (c) a pack of packs counted in pieces ("5 × 100 יח'", the `perPack` shape of src/catalog/size.js) was compared
 *       by its pack count alone, and a shopper's volume was compared with a candidate's count;
 *   (d) the multipack rule read the 20 bags of one tea box as a multipack;
 *   (e) twin barcodes of one bottle filled a list's five places and the shopper's own size was never shown.
 * Who LEADS between the shopper's own size and a pack that is cheaper per measure is not touched (Naor, 14.10).
 * Every name and price below is a chain's own, from the 19.11 catalogs. The concepts' size units are pinned here
 * (the concept config is edited by another track); the rules are the live config/substitutes/rules.json.
 */
const CONCEPTS = {
  lettuce: { id: 'lettuce', sizeUnit: null },
  'herb-cilantro': { id: 'herb-cilantro', sizeUnit: null },
  'pasta-farfalle': { id: 'pasta-farfalle', sizeUnit: 'g' },
  'soda-cola-diet': { id: 'soda-cola-diet', sizeUnit: 'ml' },
  'water-soda': { id: 'water-soda', sizeUnit: 'ml' },
  toothbrush: { id: 'toothbrush', sizeUnit: 'unit' },
};
_setConceptLookup((id) => CONCEPTS[id] ?? null);
test.after(() => _setConceptLookup(null));

const g = (value, count = 1) => ({ value, unit: 'g', count });
const ml = (value, count = 1) => ({ value, unit: 'ml', count });
const units = (count) => ({ value: 1, unit: 'unit', count });
const packs = (count, perPack) => ({ value: 1, unit: 'unit', count, perPack });
const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-9, `${message ?? ''} expected ${expected}, got ${actual}`);

// --- (c) sizeRatio --------------------------------------------------------------------------------------------

test('sizeRatio: two packs of packs compare their pieces', () => {
  near(sizeRatio(packs(5, 100), packs(5, 70)), 0.7, '5 × 100 against 5 × 70');
  near(sizeRatio(packs(8, 60), packs(4, 60)), 0.5, '8 × 60 against 4 × 60');
  assert.equal(sizeWithin(packs(5, 100), packs(5, 70), 0.25), false);
  assert.equal(sizeWithin(packs(5, 100), packs(4, 110), 0.25), true, '500 pieces against 440');
});

test('sizeRatio: a bare count against a pack of packs is read as packs or as pieces, whichever is nearer', () => {
  near(sizeRatio(units(5), packs(5, 100)), 1, 'חמישייה against 5 × 100: the same five packs');
  near(sizeRatio(packs(5, 100), units(5)), 1);
  near(sizeRatio(units(500), packs(5, 100)), 1, "500 יח' against 5 × 100: the same 500 pieces");
  near(sizeRatio(packs(5, 100), units(500)), 1);
  // Naor's 2.10 ruling (audit ruling 124): a bare eight-pack answers "8 × 60" wipes
  near(sizeRatio(packs(8, 60), units(8)), 1);
  near(sizeRatio(units(72), packs(4, 64)), 256 / 72, '72 wipes against 4 × 64 is 256 wipes, not 4 packs');
  near(sizeRatio(units(4), packs(3, 64)), 0.75, 'רביעייה against 3 × 64');
  near(sizeRatio(packs(3, 64), units(4)), 4 / 3);
});

test('sizeRatio: what it compared before is unchanged', () => {
  near(sizeRatio(g(500), g(400)), 0.8);
  near(sizeRatio(units(16), units(8)), 0.5);
  near(sizeRatio(units(50), g(1.5, 25)), 0.5, 'Naor 2.10: a bare count against a measured pack compares the counts');
  assert.equal(sizeRatio(units(1), g(250)), null, 'a single piece against a weight');
  assert.equal(sizeRatio(g(500), ml(500)), null);
  assert.equal(sizeRatio(null, g(500)), null);
  // 27.11.2026 (receipt audit 424, r5-en-size-measures): a measured pack against a pack of packs is two measure kinds -
  // the measured count may be pieces (20 bags) or packs (4 × 250 g wipes) - so no ratio (was 2, 20 bags against 40)
  assert.equal(sizeRatio(g(2.25, 20), packs(2, 20)), null, 'a measured pack against a pack of packs: no ratio');
});

// --- (b) (c) (d) compatible() ---------------------------------------------------------------------------------

const brush = (name, size, more = {}) => ({ name, conceptId: 'toothbrush', category: 'פארם ותינוקות', isWeighted: false, size, ...more });
const judge = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: true, sizeUnit: 'unit', purpose: 'missing', ...more });

test('a single piece in a concept counted in pieces: an unsized candidate is size-unconfirmed, not refused', () => {
  const single = brush('מברשת שיניים ילדים מיניונים עם מעמד ואקום לגילאי 6', units(1));
  const unsized = brush('מברשת שיניים לגיל 7+', null);
  assert.deepEqual(judge(single, unsized), { ok: true, caveats: ['size-unconfirmed'] });
  assert.deepEqual(judge(single, brush('מברשת שיניים לילדים', units(1))), { ok: true }, 'a stated single piece is confirmed');
  assert.equal(judge(single, unsized, { purpose: 'cheaper' }).reason, 'size', 'never a cheaper-offer claim');
  assert.equal(judge(single, unsized, { sizeUnit: 'g' }).reason, 'size', 'only where the concept counts pieces');
  assert.equal(judge(single, unsized, { sizeUnit: undefined }).reason, 'size', 'a caller that does not say the unit gets the old answer');
});

test('the 3.10 guard holds: an unsized candidate against any larger known count is refused', () => {
  const cloth = (name, size) => ({ name, conceptId: 'tablecloth', category: 'בית וכלים', isWeighted: false, size });
  // audit ruling 534: six tablecloths never get the unsized one
  assert.equal(judge(cloth("מפה שולחן 6 יח' עבה", units(6)), cloth('מפת שולחן לבנה', null)).reason, 'size');
  assert.equal(judge(brush('מברשות שיניים זוג', units(2)), brush('מברשת שיניים לגיל 7+', null)).reason, 'size');
  assert.equal(judge(brush('מברשות שיניים', packs(2, 3)), brush('מברשת שיניים לגיל 7+', null)).reason, 'size');
  const tub = (name, size) => ({ name, conceptId: 'icecream-tub', category: 'קפואים', isWeighted: false, size });
  assert.equal(compatible({ product: tub('גלידה וניל 2 ליטר', ml(2000)), candidate: tub('גלידה וניל', null), requireSize: true, sizeUnit: 'ml', purpose: 'missing' }).reason, 'size');
});

test('a single piece against a pack of two or three pieces is still "single against multipack" (audit ruling 161)', () => {
  const single = brush('מברשת שיניים ילדים מיניונים עם מעמד ואקום לגילאי 6', units(1));
  const pair = brush('מברשת קולגייט ילדים', units(2));
  assert.equal(judge(single, pair).reason, 'pack');
  assert.equal(judge(pair, single).reason, 'pack', 'and the other way round');
  assert.equal(judge(single, brush('מברשות שיניים שישייה', units(6))).reason, 'pack', 'six times the size is refused on size first'); // (6.12.2026: beyond the span is no longer a size refusal - the pack rule refuses it)
  // (a toothbrush's department is outside rules.json sizeBand.departments: the cheaper route is as before 3.12.2026)
  assert.equal(judge(single, pair, { purpose: 'cheaper' }).reason, 'size');
  assert.equal(judge(single, pair, { sizeUnit: undefined }).reason, 'pack', 'without the unit: the same answer');
  // a bath sponge against the chain's pack of three: refused, at the pack's price it is no offer for one sponge
  const sponge = (name, size) => ({ name, conceptId: 'sponge', category: 'בית וכלים', isWeighted: false, size });
  // since 3.12.2026 (main, rules.json sizeBand: a multipack against singles on a missing line, compared on the amounts
  // inside the ×3 span) another size, never applied on its own - refused on 'pack' before
  assert.deepEqual(judge(sponge('ספוג רחצה ענק', units(1)), sponge('ספוג רחצה שלישייה', units(3))), { ok: true, caveats: ['other-size'] });
  // two packs of pieces are two sizes, as before
  assert.deepEqual(judge(brush('מברשות שיניים זוג', units(2)), brush('מברשות שיניים רביעייה', units(4))), { ok: true, caveats: ['other-size'] });
});

const counted = (mine, theirs) => ({ shopper: { value: 1, unit: 'unit', count: mine }, candidate: { value: 1, unit: 'unit', count: theirs } });
test('a weight or a volume in a concept counted in pieces is no known count - on the shopper\'s side only', () => {
  const cups = (name, size, more = {}) => ({ name, conceptId: 'disposable-cups', category: 'בית וכלים', isWeighted: false, size, ...more });
  const byVolume = cups('כוסות קרטון הנמל 50 יח', ml(210));
  // 26.11.2026 (X537): the shopper's 210 ml is the volume of one cup, so a candidate must state its volume too -
  // these state 8 oz (236 ml); one that states none is unknown on the candidate's side (the test below)
  const byCount = cups("כוסות שתיה חמה 8 oz 40 יח'", units(40));
  // "50 יח" is in the shopper's own name: the count is known after all, and 40 against 50 is within the tolerance
  // (29.11.2026: counts read from a name with the cup inside the tolerance are the exact class, `exactPieces`)
  assert.deepEqual(judge(byVolume, byCount), { ok: true, exactPieces: true, pieceSizes: counted(50, 40) }, 'the count the name states is read first');
  assert.deepEqual(judge(byVolume, cups("כוסות שתיה חמה 8 oz 20 יח'", units(20))), { ok: true, caveats: ['other-size'], pieceSizes: counted(50, 20) }, '20 against the 50 the name states');
  assert.equal(judge(byVolume, cups("כוסות שתיה חמה 8 oz 10 יח'", units(10))).confirmOnly, true, 'a fifth of the stated count'); // (6.12.2026, Naor ruling 2: beyond the span a missing line takes it, confirm-only)
  assert.deepEqual(judge(cups('כוס שתיה חמה 400 מ"ל', ml(400), { names: ["כוס שתיה חמה 400 מ\"ל (36 יח')"] }), cups("כוסות שתיה חמה 400 מ\"ל 40 יח'", units(40))), { ok: true, exactPieces: true, pieceSizes: counted(36, 40) }, 'a chain\'s name for the shopper\'s product counts too');
  assert.equal(judge(cups('כוס זכוכית 400 מ"ל 1 יח', ml(400)), byCount).reason, 'pack', 'one stated piece is one piece'); // (6.12.2026: beyond the span is no size refusal any more - one piece against a pack is the pack rule's)
  // a count beside the weight is compared as counts (Naor 2.10), the name is not read over it
  assert.equal(judge(cups("זוג כוסות 150 יחידות", g(150, 2)), cups("כוסות 200 יח'", units(200))).reason, 'size');
  // no count anywhere on the shopper's side: unknown, and unconfirmed
  const noCount = cups('כוסות קרטון לשתיה חמה 210 מ"ל', ml(210));
  assert.deepEqual(judge(noCount, byCount), { ok: true, caveats: ['size-unconfirmed'] }, 'the shopper\'s count is unknown');
  // owner ruling 21 (Naor 30.11.2026, rules.json nearestUnknownCount: disposable-cups): a cup of unknown count whose volume
  // is inside the tolerance is offered, size-unconfirmed and confirmOnly, never as a known count (it was refused on 'size')
  assert.deepEqual(judge(byCount, noCount), { ok: true, caveats: ['size-unconfirmed'], confirmOnly: true, countUnknown: true }, 'a candidate with no count against a known count: offered unconfirmed, ruling 21');
  // 27.11.2026 (r3-en-cups-per-piece): in a piece-measured concept the candidate's names are read for its count too -
  // "50 יח" is fifty cups against forty; a candidate whose names state no count stays refused (the line above)
  assert.deepEqual(judge(cups("כוסות שתיה חמה 40 יח'", units(40)), byVolume), { ok: true, pieceSizes: counted(40, 50) }, 'the candidate\'s stated count is read');
  assert.deepEqual(judge(byVolume, cups('כוסות נייר 240 מ"ל', ml(240))), { ok: true }, 'two volumes compare as before');
  assert.equal(judge(byVolume, byCount, { purpose: 'cheaper' }).reason, 'size');
  // grams against millilitres in a poured concept: untouched
  const sauce = (name, size) => ({ name, conceptId: 'soy-sauce', category: 'שימורים', isWeighted: false, size });
  assert.equal(compatible({ product: sauce('רוטב סויה 500 מ"ל', ml(500)), candidate: sauce('רוטב סויה 500 גרם', g(500)), requireSize: true, sizeUnit: 'ml', purpose: 'missing' }).reason, 'size');
});

test('26.11.2026 (receipt R5 line 46, X537): a cup that states its volume accepts only a candidate that states one too', () => {
  const cups = (name, size, more = {}) => ({ name, conceptId: 'disposable-cups', category: 'בית וכלים', isWeighted: false, size, ...more });
  const carton = cups('כוסות קרטון הנמל 50 יח', ml(210), { names: ['כוסות קרטון 8B 50'] });
  // ramilevy's hot 40-packs that state no volume: unknown on the candidate's side, refused like an unsized candidate
  assert.equal(judge(carton, cups("כוסות שתיה חמה 40 יח'", units(40))).reason, 'size');
  assert.equal(judge(carton, cups('כוסות חד פעמי לשתייה חמה 40 יח', units(40)), { candidateName: "כוסות חד פעמי לשתייה חמה 40 יח'" }).reason, 'size');
  // the 8 oz 40-pack states 236 ml: within the count tolerance, and the volume is only an order (ruling 539)
  assert.deepEqual(judge(carton, cups("כוס חם 8OZ חברים (40 יח') רמי לוי", units(40))), { ok: true, exactPieces: true, pieceSizes: counted(50, 40) });
  // the chain's own name may state it
  assert.deepEqual(judge(carton, cups("כוסות שתיה חמה 40 יח'", units(40)), { candidateName: 'כוס חם 7 אונז 40 יח' }), { ok: true, exactPieces: true, pieceSizes: counted(50, 40) });
  // and so may another chain's name of the barcode (29.11.2026, receipt audit 891/897: carrefour's 'כוסות 8BOZ לשתייה חמ'
  // states none, hazihinam's 'כוסות נייר 240 מ"ל' does)
  assert.deepEqual(judge(carton, cups('כוסות 8BOZ לשתייה חמ', units(50), { names: ['כוסות נייר 240 מ"ל'] })), { ok: true, exactPieces: true, pieceSizes: counted(50, 50) });
  // a candidate sized by volume states it
  assert.deepEqual(judge(carton, cups('כוסות נייר', ml(240))), { ok: true });
  // unknown on the shopper's side passes: a cup with no volume anywhere accepts a candidate with none
  assert.deepEqual(judge(cups("כוסות קרטון 50 יח'", units(50)), cups("כוסות שתיה חמה 40 יח'", units(40))), { ok: true });
  // a concept with no measure rule is untouched
  const plates = (name, size) => ({ name, conceptId: 'disposable-plates', category: 'בית וכלים', isWeighted: false, size });
  assert.deepEqual(judge(plates("צלחות 50 יח' 22 ס\"מ", units(50)), plates("צלחות 40 יח'", units(40))), { ok: true });
});

test('the bags of one tea box are not a multipack; lunchbox bags against a family bag still are', () => {
  const tea = (name, size, brand) => ({ name, conceptId: 'tea-herbal', category: 'שימורים', isWeighted: false, size, brand });
  // receipt R5 line 1: Bifix mint infusion, sized "40 גרם" by the chain, against Pompadour "20שק*2.25ג"
  const bifix = tea('חליטת מנטה ביופיקס 2', g(40), 'bifix');
  const pompadour = tea('פומפדור חליטת צמחים מנטה', g(2.25, 20), 'פומפדור');
  assert.deepEqual(judge(bifix, pompadour, { candidateName: 'תה צמחים מנטה 20שק*2.25ג', referencePrice: 8.8, candidatePrice: 16.5 }), { ok: true });
  // without the unit the two read as a single against a multipack; since 3.12.2026 (main, sizeBand) a missing line takes it
  // on the amounts inside the ×3 span - another size, never applied on its own
  assert.deepEqual(judge(bifix, pompadour, { sizeUnit: undefined }), { ok: true, caveats: ['other-size'] }, 'without the unit');
  const snack = (name, size) => ({ name, conceptId: 'bamba', category: 'חטיפים ומתוקים', isWeighted: false, size });
  assert.equal(compatible({ product: snack('במבה 200 גרם', g(200)), candidate: snack('במבה מארז 10*25 גרם', g(25, 10)), requireSize: true, sizeUnit: 'g', purpose: 'missing' }).reason, 'pack');
  // in a piece-counted concept too: six 75 g rolls against one 450 g bag, and two measured multipacks
  const rolls = (name, size) => ({ name, conceptId: 'rolls', category: 'לחם ומאפים', isWeighted: false, size });
  assert.deepEqual(judge(rolls('לחמניות 450 גרם', g(450)), rolls('לחמניות 6*75 גרם', g(75, 6))), { ok: true });
  // one box against a pack of two boxes is a single against a multipack; a count of pieces against it is a size
  const tissues = (name, size) => ({ name, conceptId: 'tissues', category: 'בית וכלים', isWeighted: false, size });
  assert.deepEqual(judge(tissues('ממחטות קופסה', units(1)), tissues('ממחטות זוג 2*100', packs(2, 100))).caveats, ['other-size'], 'another size on the amounts since 3.12.2026');
  assert.deepEqual(judge(tissues("ממחטות 100 יח'", units(100)), tissues('ממחטות זוג 2*100', packs(2, 100))), { ok: true, caveats: ['other-size'] });
});

// --- (a) (e) the ranking helpers ------------------------------------------------------------------------------

test('packRatio: an unsized candidate is one pack for one; an unknown shopper size has no measure', () => {
  assert.equal(packRatio(units(1), null), 1);
  assert.equal(packRatio(g(100), null), 1);
  assert.equal(packRatio(null, g(500)), null);
  assert.equal(packRatio(null, null), null);
  near(packRatio(g(100), g(70)), 0.7);
  assert.equal(packRatio(units(1), g(250)), null, 'a head against a 250 g box is still not comparable');
});

test('ownMeasurePrices: each line per pack of the cheapest line; null when a size is missing or not comparable', () => {
  const prices = ownMeasurePrices([{ size: g(400), total: 6.9 }, { size: g(500), total: 7.9 }, { size: g(500), total: 6.9 }]);
  near(prices[0], 6.9); near(prices[1], 7.9 / 1.25); near(prices[2], 6.9 / 1.25);
  assert.equal(ownMeasurePrices([{ size: g(400), total: 6.9 }, { size: null, total: 5 }]), null);
  assert.equal(ownMeasurePrices([{ size: g(400), total: 6.9 }, { size: units(1), total: 5 }]), null);
  assert.equal(ownMeasurePrices([{ size: g(400), total: 6.9 }]), null, 'one candidate needs no ranking');
});

test('ownMeasurePrices: only within OTHER_SIZE_SPAN of the cheapest line; a pack further off has no measure', () => {
  // a 2.5 kg catering bag of chips beside a 700 g and a 1 kg bag: per gram it would lead (1.42 against 2.13 per 100 g)
  const prices = ownMeasurePrices([{ size: g(700), total: 14.9 }, { size: g(2500), total: 35.5 }, { size: g(1000), total: 19.9 }]);
  near(prices[0], 14.9); assert.equal(prices[1], null); near(prices[2], 19.9 * 0.7);
  // exactly three times is inside the span, on both sides
  near(ownMeasurePrices([{ size: g(300), total: 5 }, { size: g(900), total: 12 }])[1], 4);
  assert.equal(ownMeasurePrices([{ size: g(300), total: 5 }, { size: g(901), total: 12 }])[1], null);
  assert.equal(ownMeasurePrices([{ size: ml(16000), total: 20 }, { size: ml(750), total: 11.9 }])[0], null, 'the cheapest line is the reference, whatever its size');
});

test('twinKey: the chain\'s name, the size and the line price; no name, no key', () => {
  assert.equal(twinKey('קוקה קולה זירו 2 ליט', ml(2000), 27.6), twinKey('קוקה קולה  זירו 2 ליט', ml(2000), 27.6));
  assert.notEqual(twinKey('קוקה קולה זירו 2 ליט', ml(2000), 27.6), twinKey('קוקה קולה זירו 2 ליט', ml(1750), 27.6));
  assert.notEqual(twinKey('קוקה קולה זירו 2 ליט', ml(2000), 27.6), twinKey('קוקה קולה זירו 2 ליט', ml(2000), 24.6));
  assert.equal(twinKey('', ml(2000), 27.6), null);
  assert.equal(twinKey(null, null, 5), null);
});

// --- the lists, through findSubstitutes -----------------------------------------------------------------------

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

test('receipt R1 line 13, Osher Ad: the 3.90 head of lettuce is offered before the 7.90 one that states "1 יח\'"', () => {
  const P = 'ירקות ופירות';
  const shopper = product('7290016270013', 'חסה ערבית', 'lettuce', P, units(1), { basePrice: 4.9 });
  const sized = product('7290003996018', 'חסה ערבית (שקית ) חסלט', 'lettuce', P, units(1));
  const tkuma = product('7290016334494', 'חסה ערבית תקומה', 'lettuce', P, null);
  const katif = product('7290000000978', 'חסה ברכת קטיף מהדרין', 'lettuce', P, null);
  const list = listAt([shopper, sized, tkuma, katif], [row(sized, 7.9, 'חסה ערבית מהדרין חסל'), row(katif, 5.9), row(tkuma, 3.9)], shopper);
  assert.deepEqual(ids(list), [tkuma.id, katif.id, sized.id]);
  // a concept with no size unit: no size caveat, as before. The bag holds one head: the same product as the shopper's
  // loose head (Naor 2.12.2026, rules.json formOfSale.singlePiece), so no 'other-form-of-sale' either
  assert.deepEqual(list.map((e) => e.caveats ?? null), [null, null, null]);
});

test('receipt R4 line 4, Rami Levy: a 3.20 bunch of coriander before the 70 g tray at 8.00, for a 100 g shopper pack', () => {
  const P = 'ירקות ופירות';
  const shopper = product('7290010192021', 'כוסברה', 'herb-cilantro', P, g(100), { basePrice: 4.9 });
  const tray = product('7290010984909', 'כוסברה מגשית 70ג רמילוי', 'herb-cilantro', P, g(70));
  const bunch = product('7290010051168', 'כוסברה א. אדמה', 'herb-cilantro', P, null);
  const own = product('7290122182019', 'כוסברה רמי לוי', 'herb-cilantro', P, null);
  const big = product('7290000000001', 'כוסברה ארוזה 200 גרם', 'herb-cilantro', P, g(200));
  // 200 g at 6.00 is 3.00 per 100 g: measured candidates and one-for-one candidates rank together, by shekels per pack
  const list = listAt([shopper, tray, bunch, own, big], [row(tray, 8), row(bunch, 3.2, 'כוסברה א.אדמה'), row(own, 4.9), row(big, 6)], shopper, 2);
  assert.deepEqual(ids(list), [big.id, bunch.id, own.id, tray.id]);
});

test('receipt R3 line 51, Shufersal: the shopper\'s size unknown, every candidate\'s known - price per measure', () => {
  const P = 'שימורים';
  const shopper = product('7290109064192', 'פסטה פרפלה טוטי', 'pasta-farfalle', P, null, { basePrice: 4.9 });
  const poplino = product('7296073720690', 'פסטה פרפלה Poplino 400', 'pasta-farfalle', P, g(400));
  const brutto = product('7296073011248', 'פסטה פרפלה 500 גרם', 'pasta-farfalle', P, g(500));
  const barilla = product('8076809580144', 'פסטה פרפלה 500ג ברילה', 'pasta-farfalle', P, g(500));
  const molisana = product('8004690106600', 'פרפלה 500גר לה מוליזינה', 'pasta-farfalle', P, g(500));
  const all = [shopper, poplino, brutto, barilla, molisana];
  const list = listAt(all, [row(poplino, 6.9), row(brutto, 7.9), row(barilla, 7.9), row(molisana, 8.2)], shopper);
  // 1.58 per 100 g twice, 1.64, then 1.73
  assert.deepEqual(ids(list), [brutto.id, barilla.id, molisana.id, poplino.id]);
  assert.ok(list.every((e) => e.caveats?.includes('size-unconfirmed')));
  // at one price the bigger pack first (receipt R3 line 53: Mantini 500 g and Poplino 400 g, both 6.90)
  assert.deepEqual(ids(listAt(all, [row(poplino, 6.9), row(brutto, 6.9)], shopper)), [brutto.id, poplino.id]);
  // one candidate with no size: nothing to measure the list by - line price, as before (the shopper's name states no
  // number, so the 27.11.2026 stated-size-first order of receipt audit 121 does not apply)
  const unsized = product('7290000000002', 'פסטה פרפלה', 'pasta-farfalle', P, null);
  assert.deepEqual(ids(listAt([...all, unsized], [row(poplino, 6.9), row(brutto, 7.9), row(unsized, 7.5)], shopper)), [poplino.id, unsized.id, brutto.id]);
  // a catering pack more than three times the cheapest line's size is not ranked per gram: 1.5 kg at 9.50 is 0.63
  // per 100 g and would lead; it goes after the packs of the shelf, by its line price
  const catering = product('7290000000003', 'פסטה פרפלה 1.5 קילו', 'pasta-farfalle', P, g(1500));
  assert.deepEqual(ids(listAt([...all, catering], [row(poplino, 6.9), row(brutto, 7.9), row(catering, 9.5)], shopper)), [brutto.id, poplino.id, catering.id]);
});

test('receipt R1 line 5, Osher Ad: twin barcodes of one bottle take one place, and the 1-litre bottle is listed', () => {
  const P = 'משקאות';
  const cola = (id, name, size) => product(id, name, 'soda-cola-diet', P, size, { brand: 'קוקה קולה' });
  const shopper = { ...cola('7290013585387', 'קוקה קולה זירו 1 ליטר', ml(1000)), basePrice: 7.2 };
  const two = cola('7290110119515', 'קולה זירו 2 ליטר בודד', ml(2000));
  const twoTwin = cola('7290110119294', 'קוקה קולה זירו 2 ליטר בודד', ml(2000));
  const big = cola('7290110119270', 'קוקה קולה זירו 1.75 ליטר', ml(1750));
  const bigTwin = cola('7290110119539', 'קוקה קולה זירו 1.75 ל', ml(1750));
  const mid = cola('7290110115227', 'קוקה קולה זירו 1.5 ליטר', ml(1500));
  const one = cola('7290110115975', 'קוקה קולה זירו 1 לי', ml(1000));
  const items = [row(two, 9.2, 'קוקה קולה זירו 2 ליט'), row(twoTwin, 9.2, 'קוקה קולה זירו 2 ליט'), row(big, 8.2, 'קוקה קולה זירו 1.75'), row(bigTwin, 8.2, 'קוקה קולה זירו 1.75'), row(mid, 8.2, 'קוקה קולה זירו 1.5 ל'), row(one, 6.9, 'קוקה קולה זירו  1 לי')];
  const list = listAt([shopper, two, twoTwin, big, bigTwin, mid, one], items, shopper, 3);
  assert.deepEqual(ids(list), [two.id, big.id, mid.id, one.id]);
  assert.deepEqual(list.map((e) => e.caveats ?? []), [['other-size'], ['other-size'], ['other-size'], []]);
  // the same name at another price is another row
  const dearer = items.map((it) => (it.gtin === twoTwin.gtin ? { ...it, price: 9.9 } : it));
  assert.ok(ids(listAt([shopper, two, twoTwin, big, bigTwin, mid, one], dearer, shopper, 3)).includes(twoTwin.id));
});

test('receipt R1 line 1, Hatzi Hinam: five bigger packs do not push the shopper\'s own 6 x 500 ml out of the list', () => {
  const P = 'משקאות';
  const soda = (id, name, size) => product(id, name, 'water-soda', P, size);
  const shopper = { ...soda('7290016006346', 'שישיית שרינק 500 מל שוופס סודה', ml(500, 6)), basePrice: 15.9 };
  const C = [
    soda('7290019153504', 'שישיית מי עדן סודה 1.5 ליטר', ml(1500, 6)), soda('7290110115401', 'סודה קינלי מארז שישייה 1.5 ליטר', ml(1500, 6)),
    soda('7290000136790', 'שיישית מי סודה טמפו 1.5 ליטר', ml(1500, 6)), soda('7290019056164', 'מי סודה - רביעיה', ml(1500, 4)),
    soda('7290019153528', 'מי עדן סודה 1ליטר רביעייה', ml(1000, 4)), soda('7290000135335', 'סודה טמפו 500 מ"ל שישייה', ml(500, 6)),
    soda('7290019153511', 'מי עדן סודה - מארז שישייה 500 מ"ל', ml(500, 6)),
  ];
  const prices = [16.9, 18.7, 19.1, 13.2, 15.8, 16, 16.4];
  const list = listAt([shopper, ...C], C.map((p, i) => row(p, prices[i])), shopper);
  // ruling 3 (22.11.2026, r2-en-standin-order): the own size (Tempo 6 x 500 ml at 16.00, then Mei Eden's at 16.40)
  // moves ahead of every pack that is not cheaper at the till; the 4 x 1.5 L at 13.20 and the 4 x 1 L at 15.80 are
  // cheaper at the till AND per millilitre, so they stay ahead; the 6 x 1.5 L pack, cheapest per millilitre, keeps
  // the last place as the alternative
  assert.deepEqual(ids(list), [C[3].id, C[4].id, C[5].id, C[6].id, C[0].id]);
  assert.deepEqual(list[2].caveats ?? [], []);
  // without the two cheaper-at-the-till packs the own size leads
  const fewer = [0, 1, 2, 5, 6];
  assert.deepEqual(ids(listAt([shopper, ...C], fewer.map((i) => row(C[i], prices[i])), shopper)), [C[5].id, C[6].id, C[0].id, C[1].id, C[2].id]);
  // a shorter limit keeps the own size and the cheapest per millilitre; a limit of one is the single offer
  const mapping = new MappingEngine({ products: [shopper, ...C], catalogs: { chain: { items: C.map((p, i) => row(p, prices[i])) } }, strictGtin: true });
  const args = { product: shopper, qty: 1, chainId: 'chain', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: 15.9 };
  assert.deepEqual(ids(findSubstitutes(args, { limit: 3 })), [C[3].id, C[5].id, C[0].id]);
  assert.deepEqual(ids(findSubstitutes(args, { limit: 1 })), [C[3].id]);
});

test('receipt R3 line 34, Carrefour: the chain\'s unsized toothbrushes on promotion lead a single-piece line, unconfirmed', () => {
  const P = 'פארם ותינוקות';
  const shopper = product('8693495051002', 'מברשת שיניים ילדים מיניונים עם מעמד ואקום לגילאי 6', 'toothbrush', P, units(1), { basePrice: 9.9 });
  const own7 = product('3560071409791', 'מברשת שיניים לגיל 7+', 'toothbrush', P, null);
  const kids = product('8718951776418', 'מברשת שיניים לילדים', 'toothbrush', P, units(1));
  const promo = [{ type: 'unit', minQty: 1, unitPrice: 5 }];
  const list = listAt([shopper, own7, kids], [row(own7, 6.9, own7.name, promo), row(kids, 10.9)], shopper);
  assert.deepEqual(ids(list), [own7.id, kids.id]);
  assert.deepEqual(list.map((e) => e.caveats ?? []), [['size-unconfirmed'], []]);
});

// --- food bags: the kind, not the count (receipt R3 line 23) -------------------------------------------------

test('food-storage-bags: roasting, zipper, paper and vacuum bags are kinds; a sandwich or food bag carries none', () => {
  const r = rules();
  const kind = (name) => variantSignature(name, r, 'food-storage-bags').find((w) => w.startsWith('kind:'))?.slice(5) ?? null;
  for (const [name, expected] of [
    ["קוקי שקיות צלייה 30/50 ס\"מ + סוגרים - 5 יח' במארז", 'roasting'], ['רגיל שקיות צליה מהירה 10 יח קוקי', 'roasting'], ['שקיות לצלייה לתנור ולמיקרוגל ענק', 'roasting'],
    ['50 שקיות זיפר בגודל 19*20 ס"מ, M', 'zipper'], ['שקיות סליידר להקפאה גדולות 27.3*26.8', 'zipper'], ['שקיות זיפר פסגור 50', 'zipper'],
    ['סנו סושי - שקיות אוכל מנייר 70 יחידות', 'paper'], ['שקיות ואקום לאחסון XXL סנו סושי 2 יחידות', 'vacuum'], ['שקיות איחסון חלב אם 25 יחידות', 'breast-milk'],
    ["זוג שקיות סנדביצ'ון ניקול 150 יחידות", null], ['זיפלוק שקיות להקפאה גדולות 27.3*26.8', null], ['שקיות אוכל 2*150י LU', null], ['שקיות מזון 200 יחידות', null], ['שקיות הקפאה 200 יח', null],
  ]) assert.equal(kind(name), expected, name);
  // Five roasting bags read as "five packs" stood in, as another size, for a pair of 150 sandwich bags and led
  // the list at every chain: a bare count beside a pack of packs cannot say whether it counts packs or pieces.
  const bags = (name, size) => ({ name, conceptId: 'food-storage-bags', category: 'בית וכלים', isWeighted: false, size });
  const pair = bags("זוג שקיות סנדביצ'ון ניקול 150 יחידות", packs(2, 150));
  assert.equal(judge(pair, bags("קוקי שקיות צלייה 30/50 ס\"מ + סוגרים - 5 יח' במארז", units(5))).reason, 'variant');
  assert.deepEqual(judge(pair, bags('שקיות אוכל 2*150י LU', packs(2, 150))), { ok: true });
  assert.deepEqual(judge(pair, bags('שקיות מזון 200 יחידות', units(200))), { ok: true, caveats: ['other-size'] }, '200 pieces against 300');
});
