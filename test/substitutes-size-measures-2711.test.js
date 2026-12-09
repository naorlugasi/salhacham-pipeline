import test from 'node:test';
import assert from 'node:assert/strict';
import { compatible, sizeRatio, sizeWithin, packRatio, ownMeasurePrices, wholePacks } from '../src/pricing/substituteRules.js';

/**
 * 27.11.2026 - size across measure kinds, and length (receipt audit, phase 2 step r5-en-size-measures;
 * receipt-audit-2026-11-20/phase2/r5-en-size-measures.md).
 *   (1) Finding 424 (R3 line 24, victory): the shopper's "מגבוני בייביסיטר מבושמים 60*8" is a pack of packs counted in
 *       pieces ({unit, count 8, perPack 60}) and victory's scented 4-pack carries a web size of 4 × 250 g. sizeRatio
 *       divided 4 packs by 480 wipes (0.0083) and the 4-pack was refused as far off. Across measure kinds there is
 *       no ratio: the candidate is 'size-unconfirmed', ranked by line price, never refused as far off nor credited a size.
 *   (2) Findings 127/129/173: foil, cling wrap and baking paper state a length ('7.5מ', '30סמ*60מ', '2 × 30 מטר').
 *       The tree publishes it as size.unit 'm'; every size helper reads metres like grams or millilitres.
 * Sizes are synthetic (the tree's 'm' sizes are not in a snapshot yet); names are the chains' own.
 */
const g = (value, count = 1) => ({ value, unit: 'g', count });
const ml = (value, count = 1) => ({ value, unit: 'ml', count });
const m = (value, count = 1) => ({ value, unit: 'm', count });
const units = (count) => ({ value: 1, unit: 'unit', count });
const packs = (count, perPack) => ({ value: 1, unit: 'unit', count, perPack });
const near = (actual, expected, message) => assert.ok(Math.abs(actual - expected) < 1e-9, `${message ?? ''} expected ${expected}, got ${actual}`);

// --- (1) two measure kinds ------------------------------------------------------------------------------------

test('sizeRatio: a pack of packs counted in pieces against a measured pack has no ratio (424)', () => {
  assert.equal(sizeRatio(packs(8, 60), g(250, 4)), null, '8 × 60 wipes against 4 × 250 g');
  assert.equal(sizeRatio(g(250, 4), packs(8, 60)), null, 'and the other way round');
  assert.equal(sizeRatio(packs(3, 100), ml(100, 3)), null);
  assert.equal(sizeRatio(packs(2, 30), m(30, 2)), null, 'a length is a measure too');
  assert.equal(packRatio(packs(8, 60), g(250, 4)), null, 'no measure to rank by: line price');
  assert.equal(sizeWithin(packs(8, 60), g(250, 4), 0.25), false);
  assert.equal(ownMeasurePrices([{ size: packs(8, 60), total: 45.8 }, { size: g(250, 4), total: 29.8 }]), null);
});

test('sizeRatio: what Naor ruled on 2.10 is unchanged - a bare count against a measured pack compares the counts', () => {
  near(sizeRatio(units(50), g(1.5, 25)), 0.5);
  near(sizeRatio(units(8), g(250, 4)), 0.5);
  near(sizeRatio(units(2), m(30, 2)), 1, 'two rolls against "2 × 30 מטר"');
  assert.equal(sizeRatio(units(1), g(250)), null);
  near(sizeRatio(packs(8, 60), packs(4, 72)), 0.6, 'two packs of packs still compare their pieces');
  near(sizeRatio(units(8), packs(8, 60)), 1);
});

const wipes = (name, size, brand = 'בייביסיטר') => ({ name, conceptId: 'baby-wipes', category: 'פארם ותינוקות', isWeighted: false, size, brand });
const judge = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: true, sizeUnit: 'unit', purpose: 'missing', ...more });

test('compatible: wipes counted in pieces against a 4-pack sized by weight are size-unconfirmed, not refused (424)', () => {
  const shopper = wipes('מגבוני בייביסיטר מבושמים 60*8', packs(8, 60));
  const victory = wipes('רביעיות מגבונים לתינוק פרימיום מבושם ויק', g(250, 4), 'ויקטורי');
  assert.deepEqual(judge(shopper, victory, { candidateName: 'רביעיות מגבונים לתינוק פרימיום מבושם', qty: 2 }), { ok: true, caveats: ['size-unconfirmed'], packs: 2 },
    'the shopper\'s quantity in packs, no size credit');
  assert.deepEqual(judge(victory, shopper), { ok: true, caveats: ['size-unconfirmed'] }, 'the mirror: the shopper\'s count is unknown');
  // a cheaper offer is never built on an unconfirmed size
  assert.equal(judge(shopper, victory, { purpose: 'cheaper' }).reason, 'size');
  // a single measured pack against a known count stays refused: its count is unknown on the candidate's side (22.11)
  assert.equal(judge(shopper, wipes('מגבונים לתינוק 250 גרם', g(250))).reason, 'size');
  // the band is the pack price's (no ratio to read per measure); its lower side is a 'much-cheaper' offer (owner ruling 15)
  assert.equal(judge(shopper, victory, { referencePrice: 22.9, candidatePrice: 4.9 }).muchCheaper, true);
  assert.deepEqual(judge(shopper, victory, { referencePrice: 22.9, candidatePrice: 14.9 }), { ok: true, caveats: ['size-unconfirmed'] });
  // two packs of pieces compare as before: 4 × 72 against 8 × 60 is another size
  assert.deepEqual(judge(shopper, wipes('מגבונים מבושם תולי 4*72 יחידות', packs(4, 72))), { ok: true, caveats: ['other-size'] });
});

// --- (2) length --------------------------------------------------------------------------------------------------

const foil = (name, size, brand = 'XPO') => ({ name, conceptId: 'aluminum-foil', category: 'חד פעמי', isWeighted: false, size, brand });
const byLength = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: true, sizeUnit: 'm', purpose: 'missing', ...more });

test('sizeRatio, sizeWithin, packRatio and wholePacks read metres like grams', () => {
  near(sizeRatio(m(7.5), m(60)), 8, '7.5 m against 60 m is eight rolls, not the same roll');
  near(sizeRatio(m(30, 2), m(60)), 1, '2 × 30 m against one 60 m roll');
  assert.equal(sizeWithin(m(7.5), m(8), 0.25), true);
  assert.equal(sizeWithin(m(7.5), m(30), 0.25), false);
  assert.equal(sizeRatio(m(30), g(300)), null, 'never a metre against a gram');
  assert.equal(sizeRatio(m(30), ml(300)), null);
  near(packRatio(m(7.5, 2), m(10)), 10 / 15);
  assert.equal(wholePacks(sizeRatio(m(7.5, 2), m(10)), 1), 2, 'two 10 m rolls cover 15 m');
  const prices = ownMeasurePrices([{ size: m(7.5), total: 9.9 }, { size: m(10), total: 11.9 }]);
  near(prices[0], 9.9); near(prices[1], 11.9 / (10 / 7.5));
});

test('compatible in a concept measured in metres: tolerance, other size, span, and unknown on the shopper\'s side only', () => {
  const shopper = foil('2 XPO רדיד אלומיניום 7.5מ', m(7.5, 2));
  assert.deepEqual(byLength(shopper, foil('נייר אלומיניום 2*8 מטר', m(8, 2), 'סנו')), { ok: true }, '16 m against 15 m: the same size');
  assert.deepEqual(byLength(shopper, foil('נייר אלומיניום 2 × 15 מטר', m(15, 2)), { qty: 1 }), { ok: true, caveats: ['other-size'], packs: 1 }, 'twice the length: another size');
  assert.equal(byLength(shopper, foil('נייר אלומיניום 2 × 60 מטר', m(60, 2))).confirmOnly, true, 'eight times the length is refused'); // (6.12.2026, Naor ruling 2: beyond the span a missing line takes it, confirm-only)
  assert.equal(byLength(foil('נייר אלומיניום 7.5 מטר', m(7.5)), foil('נייר אלומיניום 2 × 5 מטר', m(5, 2))).reason, 'pack', 'a single roll against a pack of two');
  // two rolls of unstated length for the shopper's two rolls: the counts compare (Naor 2.10) - and from 28.11.2026
  // (receipt audit 127, r9-en-stated-unknown) the length is unknown on the candidate's side: unconfirmed
  assert.deepEqual(byLength(shopper, foil('נייר אלומיניום זוג', units(2))), { ok: true, caveats: ['size-unconfirmed'] });
  // a shopper's roll that states no length is unknown on the shopper's side: any length passes, unconfirmed
  assert.deepEqual(byLength(foil('נייר אלומיניום', units(1)), foil('נייר אלומיניום 7.5 מטר', m(7.5))), { ok: true, caveats: ['size-unconfirmed'] });
  assert.deepEqual(byLength(foil('נייר אלומיניום', null), foil('נייר אלומיניום 7.5 מטר', m(7.5))), { ok: true, caveats: ['size-unconfirmed'] });
  // the mirror is unknown on the candidate's side: a candidate that states only a count against a known length is the
  // shopper's pick (8.12.2026, QA R4 issue 5; Naor 2.12 size-unknown) - never applied, never priced into a total
  assert.deepEqual(byLength(foil('נייר אלומיניום 7.5 מטר', m(7.5)), foil('נייר אלומיניום', units(1))), { ok: true, caveats: ['size-unknown'], confirmOnly: true, countUnknown: true });
  assert.equal(byLength(foil('נייר אלומיניום 7.5 מטר', m(7.5)), foil('נייר אלומיניום', units(1)), { purpose: 'cheaper' }).reason, 'size', 'never a cheaper offer');
  // a candidate with no size at all stays refused here (the backend's size-unknown list takes it)
  assert.equal(byLength(foil('נייר אלומיניום 7.5 מטר', m(7.5)), foil('נייר אלומיניום', null)).reason, 'size');
  // the price band reads the price per metre (ruling 4): a 15 m roll at 2.4 times a 7.5 m roll's price
  assert.deepEqual(byLength(foil('נייר אלומיניום 7.5 מטר', m(7.5)), foil('נייר אלומיניום 15 מטר', m(15)), { referencePrice: 5, candidatePrice: 12 }), { ok: true, caveats: ['other-size'] });
});

test('compatible in a concept counted in pieces: a stated length is the measure of one roll, the rolls are compared', () => {
  const rolls = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: true, sizeUnit: 'unit', purpose: 'missing', ...more });
  // before the tree read lengths such a roll had no size, and a shopper's single roll took it as unconfirmed
  assert.deepEqual(rolls(foil('נייר אלומיניום', units(1)), foil('נייר אלומיניום 7.5 מטר', m(7.5))), { ok: true });
  assert.deepEqual(rolls(foil('נייר אלומיניום זוג', units(2)), foil('נייר אלומיניום 2 × 30 מטר', m(30, 2))), { ok: true });
  assert.equal(rolls(foil('נייר אלומיניום', units(1)), foil('נייר אלומיניום 2 × 30 מטר', m(30, 2))).reason, 'pack', 'one roll against a pack of two');
  // a shopper's single roll accepts an unsized candidate as unconfirmed, as any single piece does (22.11); two rolls do not
  assert.deepEqual(rolls(foil('נייר אלומיניום 7.5 מטר', m(7.5)), foil('נייר אלומיניום', null)), { ok: true, caveats: ['size-unconfirmed'] });
  assert.equal(rolls(foil('נייר אלומיניום 2 × 30 מטר', m(30, 2)), foil('נייר אלומיניום', null)).reason, 'size');
});

test('compatible in a concept counted in pieces: two stated lengths are compared as lengths, as in a concept measured in metres (review 27.11)', () => {
  const rolls = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: true, sizeUnit: 'unit', purpose: 'missing', ...more });
  const short = foil('נייר אלומיניום 7.5 מטר', m(7.5));
  const long = foil('נייר אלומיניום 60 מטר', m(60));
  // a 7.5 m roll is never "the same size" as a 60 m one, nor eight times the length "another size"
  assert.equal(rolls(short, long).confirmOnly, true); // (6.12.2026, Naor ruling 2: beyond the span a missing line takes it, confirm-only)
  assert.equal(rolls(long, short).confirmOnly, true); // (6.12.2026, Naor ruling 2: beyond the span a missing line takes it, confirm-only)
  // a shorter roll is never a same-size cheaper offer (before the fix: ok with no caveat); in a department of rules.json
  // sizeBand six 10 m rolls covering the 60 m line are an offer of another size, elsewhere still refused
  assert.equal(rolls(long, foil('נייר אלומיניום 10 מטר', m(10)), { purpose: 'cheaper', referencePrice: 20, candidatePrice: 14 }).reason, 'size');
  const inBand = (f) => ({ ...f, category: 'ניקיון וטואלטיקה' });
  // (a 10 m roll at 3 is under the 60 m roll's price per metre; at 14 it is far dearer per metre and refused on price-band)
  const shorter = rolls(inBand(long), inBand(foil('נייר אלומיניום 10 מטר', m(10))), { purpose: 'cheaper', referencePrice: 20, candidatePrice: 3 });
  assert.deepEqual([shorter.caveats, shorter.sizeBand, shorter.confirmOnly], [['other-size'], true, true]);
  // inside the size tolerance the same size; twice the length another size, in whole rolls
  assert.deepEqual(rolls(short, foil('נייר אלומיניום 8 מטר', m(8))), { ok: true });
  assert.deepEqual(rolls(short, foil('נייר אלומיניום 15 מטר', m(15)), { qty: 1 }), { ok: true, caveats: ['other-size'], packs: 1 });
  // a single roll against a pack of two rolls stays refused on 'pack', as in a concept measured in metres
  assert.equal(rolls(short, foil('נייר אלומיניום 2 × 7.5 מטר', m(7.5, 2))).reason, 'pack');
  // every one of these is the verdict the same pair gets in a concept measured in metres
  for (const [a, b, more] of [[short, long], [long, short], [short, foil('נייר אלומיניום 8 מטר', m(8))], [short, foil('נייר אלומיניום 15 מטר', m(15)), { qty: 1 }]]) {
    assert.deepEqual(rolls(a, b, more), byLength(a, b, more), `${a.name} / ${b.name}`);
  }
  // and the ranking agrees with the verdict: the per-metre price divides by the metre ratio
  near(packRatio(m(7.5), m(15)), 2);
});

test('a pack that states only a count against a measured line is the shopper\'s pick (8.12.2026, QA R4 issue 5)', () => {
  const frena = { gtin: '7290011142315', name: 'לחם מרוקאי מסורתי 550 גר', conceptId: 'bread-frena', size: { value: 550, unit: 'g', count: 1 } };
  const rolls = { gtin: '7290105547378', name: 'מארז לחמניות פרנה 4 יח', conceptId: 'bread-frena', size: { value: 1, unit: 'unit', count: 4 } };
  const args = { product: frena, candidate: rolls, requireSize: true, sizeUnit: 'g', sameSizeUnit: true, qty: 3 };
  const v = compatible({ ...args, purpose: 'missing' });
  assert.equal(v.ok, true);
  assert.deepEqual(v.caveats, ['size-unknown', 'rolls-for-loaf'], 'the pack rule does not refuse it: its count is all it states (and rolls for a loaf say so, 9.12)');
  assert.equal(v.confirmOnly, true);
  assert.equal(v.countUnknown, true);
  assert.equal(compatible({ ...args, purpose: 'cheaper' }).reason, 'size', 'never a cheaper offer');
  assert.equal(compatible({ ...args, candidate: { ...rolls, conceptId: 'bread-rolls' }, purpose: 'missing' }).ok, false, 'never a family stand-in');
  // a count beside a measure is a measure: 4 × 125 g is compared as before
  const measured = compatible({ ...args, candidate: { ...rolls, size: { value: 125, unit: 'g', count: 4 } }, purpose: 'missing' });
  assert.equal(measured.caveats?.includes('size-unknown') ?? false, false);
});

test('rolls and a loaf of one bread concept stand in for each other only with the shopper\'s approval, both ways (Naor 9.12.2026)', () => {
  const loaf = { gtin: '7290011142315', name: 'לחם מרוקאי מסורתי 550 גר', conceptId: 'bread-frena', category: 'מאפים ולחם', size: { value: 550, unit: 'g', count: 1 } };
  const rolls = { gtin: '7290016302042', name: 'פרנה בייקרי- אובלי125*4ג', conceptId: 'bread-frena', category: 'מאפים ולחם', size: { value: 125, unit: 'g', count: 4 } };
  const base = { requireSize: true, sizeUnit: 'g', sameSizeUnit: true, qty: 1 };
  for (const purpose of ['missing', 'cheaper']) {
    const a = compatible({ ...base, product: rolls, candidate: loaf, purpose });
    assert.equal(a.ok, true); assert.equal(a.confirmOnly, true, `${purpose}: a loaf for rolls is confirm-only`);
    assert.ok(a.caveats.includes('loaf-for-rolls'));
    const b = compatible({ ...base, product: loaf, candidate: rolls, purpose });
    assert.equal(b.ok, true); assert.equal(b.confirmOnly, true, `${purpose}: rolls for a loaf are confirm-only`);
    assert.ok(b.caveats.includes('rolls-for-loaf'));
  }
  // two loaves, or two packs of rolls, are one form: no such caveat
  const other = compatible({ ...base, product: loaf, candidate: { ...loaf, gtin: 'x', name: 'לחם פרנה 500 ג', size: { value: 500, unit: 'g', count: 1 } }, purpose: 'missing' });
  assert.equal((other.caveats ?? []).some((c) => c.endsWith('-for-rolls') || c.endsWith('-for-loaf')), false);
});
