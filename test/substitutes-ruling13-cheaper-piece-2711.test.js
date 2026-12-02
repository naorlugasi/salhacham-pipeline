import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { compareCart } from '../src/pricing/compare.js';
import { _setConceptLookup, _setFamilyTree } from '../src/pricing/substitutes.js';
import { compatible } from '../src/pricing/substituteRules.js';

/**
 * Owner ruling 13 (Naor 27.11.2026, decided; receipt-audit-2026-11-20/phase2, step r7-en-ruling13-piece-auto-apply):
 * a much cheaper single piece of the same produce - a lettuce head at 3.90 against the shopper's bag at 7.90, under
 * the price band's lower side - is APPLIED into the chain's total by itself, in the default request. The line is
 * priced at the piece (status 'substituted', substituteReason 'cheaper', caveat 'cheaper-piece') and carries the
 * additive `autoSwap` naming the shopper's own product and its price here; sending that product as the line's
 * substituteProductId switches back. Nothing else changes: an in-band piece stays an offer, and a much-cheaper
 * candidate that is not one piece against one piece (ruling 15), a weighed one, or one with any caveat is confirmed
 * by the shopper. Names and prices are osherad's and victory's own (19.11 catalogs, R1 line 13); the concepts are
 * pinned here (the concept config belongs to another track); the rules are the live rules.json.
 */
const PRODUCE = 'ירקות ופירות';
const CONCEPTS = {
  lettuce: { id: 'lettuce', sizeUnit: null, category: PRODUCE },
  'cottage-5': { id: 'cottage-5', sizeUnit: 'g', category: 'חלב וביצים' },
  'mushroom-button': { id: 'mushroom-button', sizeUnit: null, category: PRODUCE },
  'herb-cilantro': { id: 'herb-cilantro', sizeUnit: null, category: PRODUCE },
};
_setConceptLookup((id) => CONCEPTS[id] ?? null);
test.after(() => { _setConceptLookup(null); _setFamilyTree(null); });

const unit = { value: 1, unit: 'unit', count: 1 };
const product = (id, name, conceptId, more = {}) => ({ id, gtin: id, name, conceptId, category: PRODUCE, size: null, unit: "יח'", isWeighted: false, aliases: [], privateLabelOf: null, brand: null, ...more });
const row = (q, price, more = {}) => ({ storeItemId: `S_${q.id}`, gtin: q.gtin, code: q.gtin, name: q.name, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [], ...more });
const lettuceBag = product('7290003996018', 'חסה ערבית (שקית ) חסלט', 'lettuce', { size: unit, brand: 'חסלט', basePrice: 7.9 });
const marina = product('7290016823462', 'חסה ערבית יח מרינה', 'lettuce', { brand: 'מרינה' });
const tkuma = product('7290016334494', 'חסה ערבית תקומה', 'lettuce', { brand: 'תקומה' });
const chain = (id) => [{ id, name: id, branches: [{ id: 'b1', name: id, deliveryFee: 0, deliveryCities: ['*'] }] }];
const engine = (chainId, items, products = [lettuceBag, marina, tkuma]) => new MappingEngine({ products, catalogs: { [chainId]: { items } }, strictGtin: true });
const compare = (mapping, chainId, lines, substitutes) => compareCart({ cart: { lines }, chains: chain(chainId), mapping, ...(substitutes ? { substitutes } : {}) }).rows[0];

test('a single produce piece under half the price is applied into the chain total by default (R1 line 13, osherad)', () => {
  const m = engine('osherad', [row(lettuceBag, 7.9), row(marina, 5.9), row(tkuma, 3.9)]);
  const r = compare(m, 'osherad', [{ productId: lettuceBag.id, qty: 1 }]); // the default request: privateLabel / ask
  const [line] = r.lines;
  assert.equal(line.status, 'substituted');
  assert.equal(line.substituteReason, 'cheaper');
  assert.equal(line.productId, lettuceBag.id, 'the line is still the shopper\'s line');
  assert.equal(line.usedProductId, tkuma.id);
  assert.equal(line.storeItemName, tkuma.name);
  assert.equal(line.unitPrice, 3.9);
  assert.equal(line.lineTotal, 3.9);
  assert.deepEqual(line.caveats, ['cheaper-piece']);
  assert.deepEqual(line.autoSwap, { reason: 'cheaper-piece', original: { productId: lettuceBag.id, unitPrice: 7.9, linePrice: 7.9 } });
  assert.equal(line.alternative, null, 'the piece is the priced line, not an offer');
  assert.deepEqual(line.alternatives, []);
  assert.equal(r.subtotal, 3.9, 'and it is in the chain total');
});

test('the piece is applied for the shopper\'s quantity, piece for piece', () => {
  const m = engine('osherad', [row(lettuceBag, 7.9), row(tkuma, 3.9)]);
  const [line] = compare(m, 'osherad', [{ productId: lettuceBag.id, qty: 2 }]).lines;
  assert.equal(line.qty, 2);
  assert.equal(line.lineTotal, 7.8);
  assert.deepEqual(line.autoSwap.original, { productId: lettuceBag.id, unitPrice: 7.9, linePrice: 15.8 });
});

// Follow-through (28.11.2026, r8-en-ruling13-switch-back): the way back is the line's own product, so it is priced as
// the original - no swap of the bag for itself (was: status 'substituted', substituteReason 'customer') - and the
// engine swaps nothing in on that line, the piece staying its ordinary cheaper offer.
test('the shopper switches back by naming their own product: the bag is priced unswapped, the head stays its offer', () => {
  for (const apply of ['ask', 'auto']) {
    const m = engine('osherad', [row(lettuceBag, 7.9), row(tkuma, 3.9)]);
    const r = compare(m, 'osherad', [{ productId: lettuceBag.id, qty: 1, substituteProductId: lettuceBag.id }], { policy: 'privateLabel', apply });
    const [line] = r.lines;
    assert.equal(line.status, 'ok', apply);
    assert.equal(line.usedProductId, lettuceBag.id);
    assert.equal(line.substituteReason ?? null, null);
    assert.equal(line.substituteFor ?? null, null);
    assert.equal(line.substituteTried ?? null, null);
    assert.equal(line.lineTotal, 7.9);
    assert.equal(line.autoSwap, undefined);
    assert.equal(line.caveats, undefined);
    assert.equal(r.subtotal, 7.9);
    assert.equal(line.alternative.productId, tkuma.id);
    assert.equal(line.alternative.reason, 'cheaper');
    assert.equal(line.alternative.lineTotal, 3.9);
    assert.equal(line.alternative.savings, 4);
  }
});

test('a switched-back line takes no auto cheaper pick either: the in-band bag stays its offer', () => {
  const cheaperBag = product('7290016823479', 'חסה ערבית שקית מרינה', 'lettuce', { size: unit, brand: 'מרינה' });
  const products = [lettuceBag, cheaperBag];
  const m = engine('osherad', [row(lettuceBag, 7.9), row(cheaperBag, 5.9)], products);
  const auto = { policy: 'cheapest', apply: 'auto' };
  const [plain] = compare(m, 'osherad', [{ productId: lettuceBag.id, qty: 1 }], auto).lines;
  assert.deepEqual([plain.status, plain.substituteReason, plain.lineTotal], ['substituted', 'cheaper', 5.9]);
  const [kept] = compare(m, 'osherad', [{ productId: lettuceBag.id, qty: 1, substituteProductId: lettuceBag.id }], auto).lines;
  assert.deepEqual([kept.status, kept.substituteReason ?? null, kept.lineTotal, kept.autoSwap], ['ok', null, 7.9, undefined]);
  assert.deepEqual([kept.alternative?.productId, kept.alternative?.reason, kept.alternative?.savings], [cheaperBag.id, 'cheaper', 2]);
});

test('a switched-back line at a chain that lacks the product is missing, not substituted, under either apply', () => {
  // another bag of the same lettuce: a stand-in `auto` applies to a missing line with no caveat
  const otherBag = product('7290016823479', 'חסה ערבית שקית מרינה', 'lettuce', { size: unit, brand: 'מרינה' });
  const products = [lettuceBag, otherBag];
  for (const apply of ['ask', 'auto']) {
    const m = engine('osherad', [row(otherBag, 7.5)], products);
    const [line] = compare(m, 'osherad', [{ productId: lettuceBag.id, qty: 1, substituteProductId: lettuceBag.id }], { policy: 'cheapest', apply }).lines;
    assert.equal(line.status, 'missing', apply);
    assert.equal(line.lineTotal, 0);
    assert.equal(line.substituteTried, null);
    assert.equal(line.substituteReason ?? null, null);
    assert.equal(line.alternative?.productId, otherBag.id, 'the stand-in is offered, never applied on a kept line');
    assert.deepEqual(line.alternative?.caveats, []);
  }
  // without the switch-back the same auto request fills the line (the stand-in is applied), as before
  const m = engine('osherad', [row(otherBag, 7.5)], products);
  const [plain] = compare(m, 'osherad', [{ productId: lettuceBag.id, qty: 1 }], { policy: 'cheapest', apply: 'auto' }).lines;
  assert.equal(plain.status, 'substituted');
  assert.equal(plain.substituteReason, 'missing');
});

test('a substitute of a different product still reads substituted / customer', () => {
  const m = engine('osherad', [row(lettuceBag, 7.9), row(tkuma, 3.9), row(marina, 5.9)]);
  const [line] = compare(m, 'osherad', [{ productId: lettuceBag.id, qty: 1, substituteProductId: marina.id }]).lines;
  assert.equal(line.status, 'substituted');
  assert.equal(line.substituteReason, 'customer');
  assert.equal(line.usedProductId, marina.id);
  assert.equal(line.lineTotal, 5.9);
  assert.equal(line.autoSwap, undefined);
});

// Precommit review (28.11.2026): the shopper's chosen substitute is not sold at this chain, so the line falls back to
// the original - and the engine swaps nothing in on it by itself: the piece stays the line's offer.
test('a chosen substitute this chain does not sell: the bag is priced as the fallback, the piece stays its offer, under either apply', () => {
  const m = engine('osherad', [row(lettuceBag, 7.9), row(tkuma, 3.9)]);
  for (const apply of ['ask', 'auto']) {
    const r = compare(m, 'osherad', [{ productId: lettuceBag.id, qty: 1, substituteProductId: marina.id }], { policy: 'privateLabel', apply });
    const [line] = r.lines;
    assert.deepEqual([apply, line.status, line.usedProductId, line.substituteTried, line.lineTotal, line.autoSwap], [apply, 'ok', lettuceBag.id, marina.name, 7.9, undefined]);
    assert.equal(line.alternative?.productId, tkuma.id, 'the head stays the line\'s offer');
    assert.equal(r.subtotal, 7.9);
  }
  // without the chosen substitute the same line takes the piece by itself, as ruling 13 says
  const [plain] = compare(m, 'osherad', [{ productId: lettuceBag.id, qty: 1 }]).lines;
  assert.deepEqual([plain.status, plain.usedProductId, plain.autoSwap?.reason], ['substituted', tkuma.id, 'cheaper-piece']);
});

test('an in-band cheaper piece stays an offer (R1 line 13, victory: 5.90 head for the 7.90 bag)', () => {
  const m = engine('victory', [row(lettuceBag, 7.9, { name: 'חסה חסלט' }), row(marina, 5.9)]);
  const [line] = compare(m, 'victory', [{ productId: lettuceBag.id, qty: 1 }]).lines;
  assert.equal(line.status, 'ok');
  assert.equal(line.lineTotal, 7.9);
  assert.equal(line.alternative?.productId, marina.id);
  assert.equal(line.autoSwap, undefined);
});

test('nothing else is applied unasked: two pieces, a weighed row, another department, policy none', () => {
  // two heads in one pack under the band: not one piece against one piece - the 'much-cheaper' offer (ruling 15)
  const twin = product('7290000000003', 'חסה ערבית זוג', 'lettuce', { size: { value: 2, unit: 'unit', count: 1 } });
  const m2 = engine('osherad', [row(lettuceBag, 7.9), row(twin, 3.5)], [lettuceBag, twin]);
  const [pair] = compare(m2, 'osherad', [{ productId: lettuceBag.id, qty: 1 }]).lines;
  assert.equal(pair.status, 'ok');
  assert.equal(pair.alternative?.productId, twin.id);
  assert.equal(pair.alternative.confirmOnly, true);
  assert.deepEqual(pair.alternative.caveats, ['much-cheaper']);
  assert.equal(pair.autoSwap, undefined);

  // weighed against weighed under the band: the 'much-cheaper' offer, never applied
  const looseA = product('2000000000011', 'חסה ערבית במשקל', 'lettuce', { isWeighted: true, unit: 'ק"ג' });
  const looseB = product('2000000000012', 'חסה ערבית במשקל תקומה', 'lettuce', { isWeighted: true, unit: 'ק"ג' });
  const mw = engine('osherad', [row(looseA, 19.9, { isWeighted: true, unit: 'ק"ג' }), row(looseB, 6.9, { isWeighted: true, unit: 'ק"ג' })], [looseA, looseB]);
  const [weighed] = compare(mw, 'osherad', [{ productId: looseA.id, qty: 1 }]).lines;
  assert.equal(weighed.status, 'ok');
  assert.equal(weighed.alternative?.confirmOnly, true);
  assert.equal(weighed.autoSwap, undefined);

  // outside produce a much cheaper candidate is the confirmed offer of ruling 15 (cheapest policy, so the brand is no bar)
  const cottage = product('7290000000001', 'קוטג 5% 250 גרם', 'cottage-5', { category: 'חלב וביצים', size: { value: 250, unit: 'g', count: 1 }, brand: 'תנובה' });
  const cottageOther = product('7290000000002', 'קוטג 5% 250 גרם', 'cottage-5', { category: 'חלב וביצים', size: { value: 250, unit: 'g', count: 1 }, brand: 'טרה' });
  const mc = engine('osherad', [row(cottage, 9.9), row(cottageOther, 3.9)], [cottage, cottageOther]);
  for (const apply of ['ask', 'auto']) {
    const [dairy] = compare(mc, 'osherad', [{ productId: cottage.id, qty: 1 }], { policy: 'cheapest', apply }).lines;
    assert.equal(dairy.status, 'ok', apply);
    assert.equal(dairy.alternative?.confirmOnly, true, apply);
    assert.equal(dairy.autoSwap, undefined, apply);
  }

  // the shopper who asked for no substitutes gets none
  const m = engine('osherad', [row(lettuceBag, 7.9), row(tkuma, 3.9)]);
  const [none] = compare(m, 'osherad', [{ productId: lettuceBag.id, qty: 1 }], { policy: 'none', apply: 'ask' }).lines;
  assert.equal(none.status, 'ok');
  assert.equal(none.lineTotal, 7.9);
  assert.equal(none.autoSwap, undefined);
});

/**
 * Review fix (28.11.2026): the piece is applied by itself only on positive evidence that both sides are one piece of
 * the same product (rules.json `unbranded.pieces`, compatible() `cheaperPiece`). In the 19.11 catalogues the guess "no
 * size stated is one piece" put a pineapple ice pop for a pineapple, 4 heads of garlic for 12, a garlic braid, packs of
 * mushrooms of unknown weight and another lettuce variety into chain totals. Each such candidate stays the offer it was
 * before the ruling (`offerOnly`: shown, entered only when the shopper takes it). Names are made up in the shape of the
 * chains' own.
 */
const notApplied = (line, offeredId, msg) => {
  assert.equal(line.status, 'ok', msg);
  assert.equal(line.autoSwap, undefined, msg);
  assert.equal(line.caveats, undefined, msg);
  assert.equal(line.alternative?.productId, offeredId, `${msg}: still offered`);
};

test('compatible(): the piece carries cheaperPiece only with the evidence; offerOnly either way', () => {
  const base = { product: lettuceBag, candidate: tkuma, requireSize: false, referencePrice: 7.9, candidatePrice: 3.9, candidateName: tkuma.name, purpose: 'cheaper' };
  const head = compatible(base);
  assert.equal(head.ok, true);
  assert.equal(head.offerOnly, true);
  assert.equal(head.cheaperPiece, true);
  const george = product('679723285355', "חסה ג'ורג'יה", 'lettuce', { size: unit, basePrice: 9.9 });
  // another lettuce kind stays an offer, now with its note (Naor 2.12.2026: "יש הבדל בין סוגי החסה ופה צריך הערה",
  // rules.json variant.groups.lettuce._otherKindNote): 'other-kind', offered only and confirmed, never the cheaper piece
  const other = compatible({ ...base, product: george, referencePrice: 9.9 });
  assert.equal(other.ok, true);
  assert.deepEqual(other.caveats, ['other-kind']);
  assert.equal(other.offerOnly, true, 'another lettuce variety is still let through as an offer');
  assert.equal(other.confirmOnly, true);
  assert.equal(other.cheaperPiece, undefined, 'but its name word is not in the head\'s names');
});

test('a pack of unknown weight in a concept not sold by the piece stays an offer (mushrooms)', () => {
  const chosen = product('7290020560001', 'פטריות שמפניון מובחרות', 'mushroom-button', { size: unit, basePrice: 17.9 });
  const packed = product('7290112841858', 'פטריות שמפיניון ארוז', 'mushroom-button');
  const m = engine('hazihinam', [row(chosen, 17.9), row(packed, 8.9)], [chosen, packed]);
  const [line] = compare(m, 'hazihinam', [{ productId: chosen.id, qty: 1 }]).lines;
  notApplied(line, packed.id, 'mushroom pack');
  assert.equal(line.lineTotal, 17.9);
});

test('a count, a pack form or a size class in a name keeps the piece an offer', () => {
  const bigger = product('7290019693932', 'חסה ערבית אריזה מוגדלת', 'lettuce', { size: unit, basePrice: 7.9 });
  const m1 = engine('osherad', [row(bigger, 7.9), row(tkuma, 3.9)], [bigger, tkuma]);
  notApplied(compare(m1, 'osherad', [{ productId: bigger.id, qty: 1 }]).lines[0], tkuma.id, 'enlarged pack');

  const counted = product('7290000000282', 'חסה ערבית 2 ראשים', 'lettuce', { basePrice: 7.9 });
  const m2 = engine('osherad', [row(counted, 7.9), row(tkuma, 3.9)], [counted, tkuma]);
  const [line2] = compare(m2, 'osherad', [{ productId: counted.id, qty: 1 }]).lines;
  assert.equal(line2.status, 'ok', 'two heads');
  assert.equal(line2.autoSwap, undefined, 'two heads');
  assert.equal(line2.lineTotal, 7.9);

  const braid = product('789232117679', 'פרנה חסה', 'lettuce', { basePrice: 7.9 });
  const m3 = engine('osherad', [row(braid, 7.9), row(tkuma, 3.9)], [braid, tkuma]);
  const [line3] = compare(m3, 'osherad', [{ productId: braid.id, qty: 1 }]).lines;
  assert.equal(line3.autoSwap, undefined, 'a braid');
  assert.equal(line3.lineTotal, 7.9);
});

test('a piece more than maxRatio (3) times cheaper stays an offer; 3 times is applied', () => {
  const dear = product('7290000015248', 'חסה ערבית חסלט', 'lettuce', { size: unit, brand: 'חסלט', basePrice: 13.9 });
  const m1 = engine('osherad', [row(dear, 13.9), row(tkuma, 3.9)], [dear, tkuma]);
  notApplied(compare(m1, 'osherad', [{ productId: dear.id, qty: 1 }]).lines[0], tkuma.id, '13.90 against 3.90');

  const m2 = engine('osherad', [row(dear, 11.7), row(tkuma, 3.9)], [dear, tkuma]);
  const [line] = compare(m2, 'osherad', [{ productId: dear.id, qty: 1 }]).lines;
  assert.equal(line.status, 'substituted', '11.70 against 3.90 is exactly 3');
  assert.equal(line.usedProductId, tkuma.id);
  assert.equal(line.autoSwap?.reason, 'cheaper-piece');
});

test('another lettuce variety stays an offer, with the note other-kind (George for Arab lettuce; Naor 2.12.2026: "פה צריך הערה")', () => {
  const george = product('679723285355', "חסה ג'ורג'יה", 'lettuce', { size: unit, basePrice: 9.9 });
  const arab = product('7290016270013', 'חסה ערבית', 'lettuce', { size: unit });
  const m = engine('hazihinam', [row(george, 9.9), row(arab, 3.9)], [george, arab]);
  const [line] = compare(m, 'hazihinam', [{ productId: george.id, qty: 1 }]).lines;
  notApplied(line, arab.id, 'George');
  assert.ok(line.alternative.caveats?.includes('other-kind'), JSON.stringify(line));
  assert.equal(line.alternative.confirmOnly, true);
});

test('the shopper\'s bag, kashrut and grower words do not stand in the way (R4 cilantro, ramilevy)', () => {
  const bag = product('7290003996056', 'כוסברה חסלט - מהדרין (ק)', 'herb-cilantro', { size: unit, brand: 'חסלט', manufacturer: 'יעל ירק עלים', basePrice: 6.8 });
  const bunch = product('7290010051168', 'כוסברה א. אדמה', 'herb-cilantro', { brand: 'אדמה', manufacturer: 'אדמה' });
  const m = engine('ramilevy', [row(bag, 6.8, { name: 'כוסברה (שקית) חסלט' }), row(bunch, 3.2, { name: 'כוסברה א.אדמה' })], [bag, bunch]);
  const [line] = compare(m, 'ramilevy', [{ productId: bag.id, qty: 2 }]).lines;
  assert.equal(line.status, 'substituted');
  assert.equal(line.usedProductId, bunch.id);
  assert.equal(line.lineTotal, 6.4);
  assert.deepEqual(line.caveats, ['cheaper-piece']);
});
