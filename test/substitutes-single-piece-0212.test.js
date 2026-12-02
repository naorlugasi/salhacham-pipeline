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
