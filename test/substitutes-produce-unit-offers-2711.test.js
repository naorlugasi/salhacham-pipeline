import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { compareCart } from '../src/pricing/compare.js';
import { findSubstitute, findSubstitutes, _setConceptLookup, _setFamilyTree } from '../src/pricing/substitutes.js';
import { compatible, rules, noConsumerBrand } from '../src/pricing/substituteRules.js';

/**
 * Ruling 8 follow-through, engine part (Naor, 22.11.2026, "כן, כולן"; receipt-audit-2026-11-20/phase2, step
 * r4-en-produce-unit-offers, 27.11.2026) - what the frontend needs before it lets a produce line take the widely sold
 * item (R1 line 13 Arab lettuce -> the Hasalat bag, R4 line 43 green onion -> the Hasalat bag):
 *  (a) a cheaper offer in produce (rules.json `unbranded`) may come from any same-concept candidate compatible()
 *      accepts, whatever the 'privateLabel' policy - a grower's name is no brand - and is never applied on its own;
 *  (b) 'טרי' is no form in a produce concept that is not frozen by definition (rules.json form._notAForm, a
 *      department key), so the bag "בצל ירוק בשקית חסלט כפרי טרי" is answered by a bunch "בצל ירוק יח". The word is
 *      dropped from the names only (review fix, 27.11.2026): a catalogue attribute (attrs.state dried / frozen) keeps
 *      its conflict, and a silent candidate there is the fresh one;
 *  (c) review fix, 27.11.2026: two rows sold by the piece where only one side's names state a packed word are the
 *      loose and the packed form - for a missing line a stand-in with the caveat 'other-form-of-sale' (never applied
 *      on its own); a cheaper offer on a sold line stays the same form of sale, no caveat.
 * Names, sizes and prices are the chains' own, from the 19.11 catalogs. The concepts are pinned here (the concept
 * config belongs to another track); the rules are the live rules.json.
 */
const PRODUCE = 'ירקות ופירות';
const CONCEPTS = {
  lettuce: { id: 'lettuce', sizeUnit: null, category: PRODUCE },
  'garlic-peeled': { id: 'garlic-peeled', sizeUnit: 'g', category: PRODUCE },
  'green-onion': { id: 'green-onion', sizeUnit: null, category: PRODUCE },
  'herbs-frozen-coriander': { id: 'herbs-frozen-coriander', sizeUnit: null, category: PRODUCE },
  'cottage-5': { id: 'cottage-5', sizeUnit: 'g', category: 'חלב וביצים' },
  'mushroom-shiitake': { id: 'mushroom-shiitake', sizeUnit: 'g', category: PRODUCE },
};
_setConceptLookup((id) => CONCEPTS[id] ?? null);
test.after(() => { _setConceptLookup(null); _setFamilyTree(null); });

const r = rules();
const unit = { value: 1, unit: 'unit', count: 1 };
const piece = (conceptId, name, more = {}) => ({ name, conceptId, category: PRODUCE, isWeighted: false, size: null, brand: null, ...more });
const missing = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: false, purpose: 'missing', ...more });
const cheaper = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: false, purpose: 'cheaper', ...more });

test('produce has no consumer brand; other departments keep the brand policy', () => {
  assert.equal(noConsumerBrand(PRODUCE, r), true);
  assert.equal(noConsumerBrand('חלב וביצים', r), false);
  assert.equal(noConsumerBrand(PRODUCE, null), false, 'no rules, no exemption');
  assert.equal(noConsumerBrand(null, r), false);
});

test("'טרי' is no form in a fresh produce concept: the Hasalat bag takes yochananof's bunch (R4 line 43, X220)", () => {
  const bag = piece('green-onion', 'בצל ירוק בשקית חסלט כפרי טרי', { size: unit, brand: 'חסלט' });
  // yochananof's three green onions refused the bag on 'form' for the word alone, its own Hasalat bag among them.
  // Only the bag's names say a packed word ('שקית'): the bunch is its loose form, a stand-in with the caveat (c)
  assert.deepEqual(missing(bag, piece('green-onion', 'בצל ירוק יח'), { qty: 1, referencePrice: 7.9, candidatePrice: 5.9 }), { ok: true, caveats: ['other-form-of-sale'], packs: 1 });
  assert.deepEqual(missing(bag, piece('green-onion', 'בצל ירוק חסלט', { brand: 'חסלט' }), { qty: 1, referencePrice: 7.9, candidatePrice: 7.9 }), { ok: true, caveats: ['other-form-of-sale'], packs: 1 });
  // two bags, or two bunches: no caveat
  assert.deepEqual(missing(bag, piece('green-onion', 'בצל ירוק ארוז'), { qty: 1, referencePrice: 7.9, candidatePrice: 6.9 }), { ok: true, packs: 1 });
  assert.deepEqual(missing(piece('green-onion', 'בצל ירוק טרי מהשורש'), piece('green-onion', 'בצל ירוק יח'), { qty: 1, referencePrice: 7.9, candidatePrice: 5.9 }), { ok: true, packs: 1 });
  // a cheaper offer on a sold line stays the same form of sale (both by the piece), no caveat
  assert.deepEqual(cheaper(bag, piece('green-onion', 'בצל ירוק יח'), { referencePrice: 7.9, candidatePrice: 5.9 }), { ok: true });
  // and the other way round: a bunch that says nothing takes a bag that says 'טרי'
  assert.deepEqual(cheaper(piece('green-onion', 'בצל ירוק יח'), bag, { referencePrice: 7.9, candidatePrice: 6.9 }), { ok: true });
});

test("fresh and frozen stay separate: only the word 'טרי' is dropped, in produce only", () => {
  const bag = piece('green-onion', 'בצל ירוק בשקית חסלט כפרי טרי', { size: unit, brand: 'חסלט' });
  assert.equal(missing(bag, piece('green-onion', 'בצל ירוק קפוא'), { qty: 1, referencePrice: 7.9, candidatePrice: 6.9 }).reason, 'form');
  assert.equal(missing(piece('green-onion', 'בצל ירוק קפוא'), bag, { qty: 1, referencePrice: 7.9, candidatePrice: 6.9 }).reason, 'form');
  // in a frozen-by-definition concept of the department the word still names the other twin (no cheaper offer of it)
  const cube = piece('herbs-frozen-coriander', 'כוסברה קפואה קוביות');
  assert.equal(cheaper(cube, piece('herbs-frozen-coriander', 'כוסברה טרייה'), { referencePrice: 9.9, candidatePrice: 8.9 }).reason, 'form');
  // outside produce 'טרי' is a form as before: an unmarked fillet is never offered for a fresh one (X105, X177)
  const fish = (name) => ({ name, conceptId: 'salmon-fillet', category: 'בשר ועוף', isWeighted: true, size: null, brand: null });
  assert.equal(missing(fish('פילה סלמון טרי'), fish('פילה סלמון'), { qty: 1, referencePrice: 119.9, candidatePrice: 99.9 }).reason, 'form');
});

// victory, R1 line 13: the Hasalat bag at 7.90 (the chain's 'חסה חסלט'), Marina's head at 5.90, and dairy for the control
const product = (id, name, conceptId, more = {}) => ({ id, gtin: id, name, conceptId, category: PRODUCE, size: null, unit: "יח'", isWeighted: false, aliases: [], privateLabelOf: null, brand: null, ...more });
const row = (q, price, more = {}) => ({ storeItemId: `S_${q.id}`, gtin: q.gtin, code: q.gtin, name: q.name, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [], ...more });
const lettuceBag = product('7290003996018', 'חסה ערבית (שקית ) חסלט', 'lettuce', { size: unit, brand: 'חסלט', basePrice: 7.9 });
const marina = product('7290016823462', 'חסה ערבית יח מרינה', 'lettuce', { brand: 'מרינה' });
const tkuma = product('7290016334494', 'חסה ערבית תקומה', 'lettuce', { brand: 'תקומה' });
const cottage = product('7290000000001', 'קוטג 5% 250 גרם', 'cottage-5', { category: 'חלב וביצים', size: { value: 250, unit: 'g', count: 1 }, brand: 'תנובה' });
const cottageOther = product('7290000000002', 'קוטג 5% 250 גרם', 'cottage-5', { category: 'חלב וביצים', size: { value: 250, unit: 'g', count: 1 }, brand: 'טרה' });
const mapping = new MappingEngine({
  products: [lettuceBag, marina, tkuma, cottage, cottageOther],
  catalogs: { victory: { items: [row(lettuceBag, 7.9, { name: 'חסה חסלט' }), row(marina, 5.9), row(cottage, 6.9), row(cottageOther, 4.9)] } },
  strictGtin: true,
});
const chains = [{ id: 'victory', name: 'ויקטורי', branches: [{ id: 'b1', name: 'ויקטורי', deliveryFee: 0, deliveryCities: ['*'] }] }];

test("a cheaper produce offer may be another label under the 'privateLabel' policy (R1 line 13, victory)", () => {
  const offer = findSubstitute({ product: lettuceBag, qty: 1, chainId: 'victory', mapping, policy: 'privateLabel', purpose: 'cheaper', referencePrice: 7.9, referenceLine: 7.9 });
  assert.equal(offer?.product.id, marina.id);
  assert.equal(offer.privateLabel, false);
  assert.equal(offer.lineTotal, 5.9);
  // outside produce the policy still holds: another brand's cottage is no cheaper offer under 'privateLabel'
  assert.equal(findSubstitute({ product: cottage, qty: 1, chainId: 'victory', mapping, policy: 'privateLabel', purpose: 'cheaper', referencePrice: 6.9, referenceLine: 6.9 }), null);
  // a missing line never read the policy, and still does not
  assert.deepEqual(findSubstitutes({ product: tkuma, qty: 1, chainId: 'victory', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: 5 }).map((s) => s.product.id), [marina.id, lettuceBag.id]);
});

test('the cheaper produce offer is offered, never applied on its own, and the normal rules still hold', () => {
  const cart = { lines: [{ productId: lettuceBag.id, qty: 1 }] };
  for (const apply of ['ask', 'auto']) {
    const [line] = compareCart({ cart, chains, mapping, substitutes: { policy: 'privateLabel', apply } }).rows[0].lines;
    assert.equal(line.status, 'ok', `apply ${apply}: the bag is priced`);
    assert.equal(line.lineTotal, 7.9);
    assert.equal(line.alternative?.productId, marina.id);
    assert.equal(line.alternative.reason, 'cheaper');
    assert.equal(line.alternative.savings, 2);
  }
  // under 'cheapest' it is what it always was: applied under 'auto'
  const [auto] = compareCart({ cart, chains, mapping, substitutes: { policy: 'cheapest', apply: 'auto' } }).rows[0].lines;
  assert.equal(auto.status, 'substituted');
  // (a head under half the bag's price is an offer since the round-4 repair - its own test below)
  // and the same form of sale: a weighed row is no cheaper offer of a head (ruling 8 is a missing line's)
  assert.equal(cheaper(lettuceBag, { ...marina, isWeighted: true }, { referencePrice: 7.9, candidatePrice: 5.9 }).reason, 'form-of-sale');
});

// Review fix (27.11.2026): the department's 'fresh' is dropped from the names only. The catalogue's attribute keeps
// its conflict - 'פטריות שטאקי מיובשות85גר' (attrs dried) took 'פטריות שיטאקי מארז' (attrs fresh) as a cheaper offer.
test("a known dried or frozen state is never offered a fresh one in produce, whatever the names leave out", () => {
  const shiitake = (name, state, more = {}) => piece('mushroom-shiitake', name, { attrs: state ? { state } : {}, ...more });
  const freshPack = shiitake('פטריות שיטאקי מארז', 'fresh');
  for (const state of ['dried', 'frozen']) {
    const shopper = shiitake('פטריות שטאקה 85 גר', state);
    assert.equal(cheaper(shopper, freshPack, { referencePrice: 24.9, candidatePrice: 13.9 }).reason, 'form', `${state}: cheaper, attrs fresh`);
    assert.equal(missing(shopper, freshPack, { qty: 1, referencePrice: 24.9, candidatePrice: 13.9 }).reason, 'form', `${state}: missing, attrs fresh`);
    // a candidate that states nothing at all is, in produce, the fresh one
    assert.equal(cheaper(shopper, shiitake('פטריות שיטאקי', null), { referencePrice: 24.9, candidatePrice: 14.9 }).reason, 'form', `${state}: cheaper, silent`);
    assert.equal(missing(shopper, shiitake('פטריות שיטאקי', null), { qty: 1, referencePrice: 24.9, candidatePrice: 14.9 }).reason, 'form', `${state}: missing, silent`);
    // the same known state still agrees
    assert.equal(cheaper(shopper, shiitake('פטריות שיטאקי 100 גר', state), { referencePrice: 24.9, candidatePrice: 17.3 }).ok, true, `${state}: same state`);
  }
  // a shopper's 'טרי' agrees with a candidate whose attribute is fresh, and a silent shopper with a silent candidate
  assert.deepEqual(cheaper(shiitake('פטריות שיטאקי טרי', 'fresh'), freshPack, { referencePrice: 16.9, candidatePrice: 13.9 }), { ok: true });
  assert.deepEqual(cheaper(shiitake('פטריות שיטאקי טרי', null), freshPack, { referencePrice: 16.9, candidatePrice: 13.9 }), { ok: true });
  assert.deepEqual(cheaper(shiitake('פטריות שיטאקי', null), shiitake('פטריות שיטאקי ארוז', null), { referencePrice: 16.9, candidatePrice: 13.9 }), { ok: true });
});

test("by the piece, the loose form of a bagged line is asked about, never applied on its own (ruling 8, review fix)", () => {
  const bag = product('7290003996087', 'בצל ירוק בשקית חסלט כפרי טרי', 'green-onion', { size: unit, brand: 'חסלט', basePrice: 7.9 });
  const bunch = product('7290000000466', 'בצל ירוק יח', 'green-onion');
  const m = new MappingEngine({ products: [bag, bunch], catalogs: { yochananof: { items: [row(bunch, 5.9)] } }, strictGtin: true });
  const yochananof = [{ id: 'yochananof', name: 'יוחננוף', branches: [{ id: 'b1', name: 'יוחננוף', deliveryFee: 0, deliveryCities: ['*'] }] }];
  const [s] = findSubstitutes({ product: bag, qty: 1, chainId: 'yochananof', mapping: m, policy: 'cheapest', purpose: 'missing', referencePrice: 7.9 });
  assert.equal(s?.product.id, bunch.id);
  assert.deepEqual(s.caveats, ['other-form-of-sale']);
  assert.equal(s.lineTotal, 5.9, 'priced per piece');
  const [line] = compareCart({ cart: { lines: [{ productId: bag.id, qty: 1 }] }, chains: yochananof, mapping: m, substitutes: { policy: 'cheapest', apply: 'auto' } }).rows[0].lines;
  assert.notEqual(line.status, 'substituted', 'never auto-filled');
  assert.equal(line.alternative?.productId, bunch.id);
  // the caveat says nothing of the size: a one-piece bunch keeps the bag's exact size class (ruling 3), ahead of the
  // shopper's brand in an unsized row (yochananof, X220: 'בצל ירוק יח' 5.90 before 'בצל ירוק חסלט' 7.90)
  const sizedBunch = { ...bunch, size: unit };
  const ownBag = product('7290015037525', 'בצל ירוק חסלט', 'green-onion', { brand: 'חסלט' });
  const m2 = new MappingEngine({ products: [bag, sizedBunch, ownBag], catalogs: { yochananof: { items: [row(sizedBunch, 5.9), row(ownBag, 7.9)] } }, strictGtin: true });
  const list = findSubstitutes({ product: bag, qty: 1, chainId: 'yochananof', mapping: m2, policy: 'cheapest', purpose: 'missing', referencePrice: 7.9 });
  assert.deepEqual(list.map((e) => [e.product.id, e.caveats ?? null]), [[bunch.id, ['other-form-of-sale']], [ownBag.id, ['other-form-of-sale']]]);
});

// Repair of round 4 (27.11.2026, receipt audit findings 22, 43, 76, 94): osherad prices the Hasalat bag at 7.90 and
// sells the Tkuma head at 3.90. The lower side of the price band (7.9 / 3.9 = 2.03 > 2) removed the head from the cell
// and left 'חסה ברכת קטיף מהדרין' 5.90 as the offer. Between two single pieces of one produce concept the price is the
// only difference, and it is the shopper's gain: offered, never applied (the asymmetric relaxation). Owner ruling 13
// (Naor 27.11.2026) then decided it is applied into the chain's total by itself (compare.js applyCheaperPiece).
test('a produce piece under half the price passes as `offerOnly`, and only that; ruling 13 applies it (R1 line 13, osherad)', () => {
  // (`cheaperPiece`: owner ruling 13's positive evidence of one piece of the same product, review fix 28.11.2026)
  assert.deepEqual(cheaper(lettuceBag, tkuma, { referencePrice: 7.9, candidatePrice: 3.9, candidateName: 'חסה ערבית תקומה' }), { ok: true, offerOnly: true, cheaperPiece: true });
  // within the band nothing changes: no flag
  assert.deepEqual(cheaper(lettuceBag, marina, { referencePrice: 7.9, candidatePrice: 5.9 }), { ok: true });
  // the upper side stays
  assert.equal(cheaper(tkuma, lettuceBag, { referencePrice: 3.9, candidatePrice: 7.9 }).reason, 'price-band');
  // Owner ruling 15 (27.11.2026): everywhere else the lower side is no longer a refusal either - not the produce-piece
  // `offerOnly` above but the 'much-cheaper' offer (`muchCheaper` + `confirmOnly`), never applied on its own:
  // a missing line's stand-in,
  assert.equal(missing(lettuceBag, tkuma, { qty: 1, referencePrice: 7.9, candidatePrice: 3.9 }).muchCheaper, true);
  // two pieces, or a weighed row, or a sized pack (no single piece, so no `offerOnly`),
  assert.equal(cheaper(lettuceBag, { ...tkuma, size: { value: 2, unit: 'unit', count: 1 } }, { referencePrice: 7.9, candidatePrice: 3.9 }).muchCheaper, true);
  assert.deepEqual(cheaper({ ...marina, isWeighted: true }, { ...tkuma, isWeighted: true }, { referencePrice: 9.9, candidatePrice: 3.9 }), { ok: true, confirmOnly: true, muchCheaper: true });
  assert.equal(cheaper(piece('mushroom-shiitake', 'פטריות שיטאקי 250 גר', { size: { value: 250, unit: 'g', count: 1 } }), piece('mushroom-shiitake', 'פטריות שיטאקי 250 גר', { size: { value: 250, unit: 'g', count: 1 } }), { requireSize: true, sizeUnit: 'g', referencePrice: 24.9, candidatePrice: 9.9 }).muchCheaper, true);
  // and outside produce (the lower side's refuted findings 7, 55, 161 and others are offers the shopper confirms now)
  assert.deepEqual(cheaper(cottage, { ...cottageOther, size: null }, { referencePrice: 9.9, candidatePrice: 3.9 }).muchCheaper, true);
  assert.deepEqual(cheaper({ ...cottage, size: null }, { ...cottageOther, size: null }, { referencePrice: 9.9, candidatePrice: 3.9 }).muchCheaper, true);

  // through compareCart: owner ruling 13 (Naor 27.11.2026) applies the 3.90 head into osherad's total by itself, under
  // every policy and apply mode - its own tests in substitutes-ruling13-cheaper-piece-2711.test.js
  const m = new MappingEngine({
    products: [lettuceBag, marina, tkuma],
    catalogs: { osherad: { items: [row(lettuceBag, 7.9), row(marina, 5.9), row(tkuma, 3.9)] } },
    strictGtin: true,
  });
  const osherad = [{ id: 'osherad', name: 'אושר עד', branches: [{ id: 'b1', name: 'אושר עד', deliveryFee: 0, deliveryCities: ['*'] }] }];
  for (const policy of ['privateLabel', 'cheapest']) {
    for (const apply of ['ask', 'auto']) {
      const [line] = compareCart({ cart: { lines: [{ productId: lettuceBag.id, qty: 1 }] }, chains: osherad, mapping: m, substitutes: { policy, apply } }).rows[0].lines;
      assert.equal(line.status, 'substituted', `${policy}/${apply}: the head is the priced line (ruling 13)`);
      assert.equal(line.usedProductId, tkuma.id);
      assert.equal(line.lineTotal, 3.9);
      assert.deepEqual(line.autoSwap, { reason: 'cheaper-piece', original: { productId: lettuceBag.id, unitPrice: 7.9, linePrice: 7.9 } });
    }
  }
});

test('two packs that both state a weight are one form whatever their names say (backend, QA R1 COMPARE-27 item 6, 1.12.2026)', () => {
  const g170 = { value: 170, unit: 'g', count: 1 };
  // Victory's peeled garlic took 'שום קלוף 170 גרם ארוז' with 'other-form-of-sale' for the word 'ארוז' alone
  const cloves = piece('garlic-peeled', 'שיני שום קלופות הקסם הירוק 170 גרם', { size: g170 });
  assert.deepEqual(missing(cloves, piece('garlic-peeled', 'שום קלוף 170 גרם ארוז', { size: g170 }), { qty: 1, referencePrice: 9.9, candidatePrice: 8.9 }), { ok: true, packs: 1 });
  // one side without a weight keeps the caveat: the green-onion bag against the bunch (a bag of one head of lettuce
  // against a loose head is the same product since Naor's 2.12.2026 ruling - formOfSale.singlePiece, its own test)
  const bag = piece('green-onion', 'בצל ירוק בשקית חסלט', { size: unit });
  assert.deepEqual(missing(bag, piece('green-onion', 'בצל ירוק יח'), { qty: 1, referencePrice: 7.9, candidatePrice: 5.9 }), { ok: true, caveats: ['other-form-of-sale'], packs: 1 });
  assert.deepEqual(missing(piece('lettuce', 'חסה ערבית (שקית ) חסלט', { size: unit }), piece('lettuce', 'חסה ברכת קטיף מהדרין'), { qty: 1, referencePrice: 6.9, candidatePrice: 5.9 }), { ok: true, packs: 1 });
});
