// Owner ruling, Naor 2.12.2026 (to the main session: "ראש בודד ארוז (חסה או ברוקולי בשקית) נחשב אותו מוצר כמו
// בתפזורת, בלי הערה?" - "כן, אותו מוצר"; rules.json formOfSale.singlePiece). QA R1 rerun: Rami Levy's Hasalat bag
// 7290003996018 offered for the shopper's loose 7290015979559 "חסה ערבית" said "sold in another form". Names and sizes
// are the chains' own, from the 2.12 catalogue.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compatible, rules } from '../src/pricing/substituteRules.js';

const PRODUCE = 'ירקות ופירות';
const unit = { value: 1, unit: 'unit', count: 1 };
const piece = (conceptId, name, more = {}) => ({ name, conceptId, category: PRODUCE, isWeighted: false, size: null, brand: null, ...more });
const missing = (product, candidate) => compatible({ product, candidate, requireSize: false, purpose: 'missing', qty: 1, referencePrice: 6.9, candidatePrice: 5.9 });
const caveats = (v) => { assert.equal(v.ok, true); return v.caveats ?? []; };

test('one packed head against the loose head: same product, no caveat, either way round', () => {
  const pairs = [
    [piece('lettuce', 'חסה ערבית'), piece('lettuce', 'חסה ערבית (שקית ) חסלט', { size: unit })],
    [piece('broccoli', 'ברוקולי'), piece('broccoli', 'ברוקולי ארוז גן ירוק', { size: unit })],
    [piece('cauliflower', 'כרובית'), piece('cauliflower', 'כרובית ארוזה יחידה', { size: unit })],
  ];
  for (const [loose, bag] of pairs) {
    assert.deepEqual(caveats(missing(loose, bag)), [], `${loose.name} <- ${bag.name}`);
    assert.deepEqual(caveats(missing(bag, loose)), [], `${bag.name} <- ${loose.name}`);
  }
});

test('not one head, or not a listed concept: the caveat stays', () => {
  const loose = piece('broccoli', 'ברוקולי');
  assert.ok(caveats(missing(loose, piece('broccoli', 'ברוקולי ארוז -גן הירק', { size: { value: 1000, unit: 'g', count: 1 } }))).includes('other-form-of-sale'), 'a stated weight');
  assert.ok(caveats(missing(piece('lettuce', 'חסה ערבית'), piece('lettuce', 'חסה ערבית ארוזה', { size: { value: 1, unit: 'unit', count: 2 } }))).includes('other-form-of-sale'), 'two in the pack');
  assert.ok(caveats(missing(piece('lettuce', 'חסה ערבית'), piece('lettuce', 'צמד חסה ארוז'))).includes('other-form-of-sale'), 'a pair by name');
  assert.ok(caveats(missing(piece('lettuce', 'חסה ערבית'), piece('lettuce', 'חסה ערבית ארוזה', { size: { value: 1, unit: 'unit', count: 1, perPack: 3 } }))).includes('other-form-of-sale'), 'a bag of 3 heads (perPack, backend review)');
  assert.ok(caveats(missing(piece('lettuce', 'לבבות חסה'), piece('lettuce', 'לבבות חסה בשקית'))).includes('other-form-of-sale'), 'hearts come several to a bag');
  assert.ok(caveats(missing(piece('green-onion', 'בצל ירוק'), piece('green-onion', 'בצל ירוק בשקית חסלט כפרי', { size: unit }))).includes('other-form-of-sale'), 'a bunch against a bag was not ruled');
  assert.ok(!rules().singlePiece.concepts.has('herb-parsley') && !rules().singlePiece.concepts.has('celery'));
});

// Naor refined the ruling the same day (to the main session): "כן ארוז ושקית אותו מוצר / אבל יש הבדל בין סוגי החסה
// ופה צריך הערה" - rules.json variant.groups.lettuce._otherKindNote. Plain lettuce (a name with no kind: Arab lettuce)
// and gambit, silk, Georgia, 'refined' stand in for each other with the caveat 'other-kind' - a cheaper offer too,
// offered only (main session 2.12.2026: a note, not a refusal).
test('another lettuce kind carries other-kind, either way round; as a cheaper offer it is offered only, confirmed', () => {
  const cheaper = (product, candidate) => compatible({ product, candidate, requireSize: false, purpose: 'cheaper', referencePrice: 6.9, candidatePrice: 5.9 });
  const arabBag = piece('lettuce', 'חסה ערבית (שקית ) חסלט', { size: unit });
  const pairs = [
    [piece('lettuce', 'חסה גמביט'), arabBag],
    [piece('lettuce', 'חסה ערבית'), piece('lettuce', 'חסה גמביט')],
    [piece('lettuce', 'חסה משי'), piece('lettuce', "חסה ג'ורג'יה")],
    [piece('lettuce', 'חסה מהדרין'), piece('lettuce', 'חסה מעודנת הידרופוני (ק)')],
  ];
  for (const [shopper, candidate] of pairs) {
    const v = missing(shopper, candidate);
    assert.deepEqual([v.ok, v.caveats, v.confirmOnly], [true, ['other-kind'], true], `${shopper.name} <- ${candidate.name}`);
    const c = cheaper(shopper, candidate);
    assert.deepEqual([c.ok, c.caveats, c.offerOnly, c.confirmOnly], [true, ['other-kind'], true, true], `${shopper.name} <- ${candidate.name} as a cheaper offer: offered with its note`);
  }
  // the same kind, packed or loose: no note (the first ruling); plain is plain
  assert.deepEqual(caveats(missing(piece('lettuce', 'חסה ערבית'), arabBag)), []);
  assert.deepEqual(caveats(missing(piece('lettuce', 'חסה מהדרין'), arabBag)), []);
  assert.deepEqual(caveats(missing(piece('lettuce', 'חסה גמביט'), piece('lettuce', 'חסה גמביט קראנצית כרמלים יחידה'))), []);
  // the older kinds keep the strict rule
  assert.equal(missing(piece('lettuce', 'חסה ערבית'), piece('lettuce', 'חסה אייסברג')).ok, false);
  assert.equal(missing(piece('lettuce', 'חסה גמביט'), piece('lettuce', 'חסה לאליק')).ok, false);
});

test('another lettuce kind is the one difference: a pair for one head is refused (backend review of bb92e8d)', () => {
  const gambit = piece('lettuce', 'חסה גמביט קראנצית כרמלים יחידה');
  assert.deepEqual(missing(gambit, piece('lettuce', 'צמד חסה מהדרין יבולי הכפר', { size: { value: 1, unit: 'unit', count: 2 } })), { ok: false, reason: 'variant' });
  assert.deepEqual(missing(piece('lettuce', 'חסה גמביט'), piece('lettuce', 'חסה זוגות מהדרין ערו')), { ok: false, reason: 'variant' });
  // the same kind is no kind difference: a gambit pair stays what it was
  assert.equal(missing(piece('lettuce', 'חסה גביטה'), gambit).ok, true, 'גביטה is a gambit word');
});
