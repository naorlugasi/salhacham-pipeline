import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MappingEngine } from '../src/catalog/mapping.js';
import { compareCart } from '../src/pricing/compare.js';
import { findSubstitute, findSubstitutes, _setConceptLookup } from '../src/pricing/substitutes.js';
import { compatible, compileRules, rules, RULES_FILE } from '../src/pricing/substituteRules.js';

/**
 * 29.11.2026, receipt audit (receipt-audit-2026-11-20/phase2, step last-en-cheaper-offers):
 *   - finding 403 (rulings 3 and 6, Naor 22.11.2026): on a line the chain sells, a BIGGER pack of the same kind that is
 *     cheaper at the till AND per unit of measure is the cheaper offer's alternative - with 'other-size', offer only,
 *     confirmOnly, after every candidate inside the size tolerance. A smaller pack and a multipack against a single
 *     are still refused as cheaper offers.
 *   - finding 404: the cheaper-offer check prices a candidate as the basket prices a line - its promotion, the
 *     promotion's limit and the quantity (pinned here; the engine already did, the cell's cause was elsewhere).
 *   - finding 422 (the asymmetric rule of 20.11): rules.json variant.groups.baby-wipes._candidateUnknown - a pack whose
 *     names and attribute state no scent, against a shopper stating one, is `assumed` + confirmOnly for a missing line,
 *     never a cheaper offer, never across a family.
 * Names are the chains' own, from the 19.11 catalogs of the receipts; the concepts' size units are pinned here.
 */
const CONCEPTS = {
  'plastic-wrap': { id: 'plastic-wrap', sizeUnit: 'm' },
  'disposable-aluminum-trays': { id: 'disposable-aluminum-trays', sizeUnit: 'unit' },
  'baby-wipes': { id: 'baby-wipes', sizeUnit: 'unit' },
};
_setConceptLookup((id) => CONCEPTS[id] ?? null);
test.after(() => _setConceptLookup(null));

const r = rules();
const m = (value, count = 1) => ({ value, unit: 'm', count });
const units = (count) => ({ value: 1, unit: 'unit', count });
const packsOf = (count, perPack) => ({ value: 1, unit: 'unit', count, perPack });
const product = (id, name, conceptId, category, size, more = {}) => ({ id, gtin: id, name, conceptId, category, size, unit: "יח'", isWeighted: false, aliases: [], privateLabelOf: null, brand: null, ...more });
const row = (p, price, name = p.name, promotions = []) => ({ storeItemId: `S_${p.id}`, gtin: p.gtin, code: p.gtin, name, price, isWeighted: false, unit: "יח'", inStock: true, promotions });
const judge = (p, c, more = {}) => compatible({ product: p, candidate: c, requireSize: true, sizeUnit: CONCEPTS[p.conceptId]?.sizeUnit ?? null, purpose: 'cheaper', ...more }, r);
const HOME = 'ניקיון וטואלטיקה';
const BABY = 'תינוקות';

// --- 403: a bigger pack, cheaper at the till and per metre ----------------------------------------------------------

const sano = product('7290000286761', 'צמד ניילון נצמד+ 30 מטר *2 במארז', 'plastic-wrap', HOME, m(30, 2), { brand: 'סנו' });
const quick = product('8431876253894', 'ניילון נצמד 60 מ X 2', 'plastic-wrap', HOME, m(60, 2), { brand: 'קוויקפאק' });
const nicole = product('7290000197753', 'ניקול זוג ניילון נצמד 30 מטר', 'plastic-wrap', HOME, m(30, 2), { brand: 'ניקול' });
const single = product('7290000000001', 'ניילון נצמד 60 מטר', 'plastic-wrap', HOME, m(60, 1), { brand: 'ניקול' });
const short = product('7290000000002', 'ניילון נצמד 15 מטר זוג', 'plastic-wrap', HOME, m(15, 2), { brand: 'ניקול' });
// (6.12.2026: a size-band offer is judged per unit of measure, and 120 m at 8.90 for 60 m at 11.20 is under half the price per
// metre - ruling 15's much-cheaper, confirm-only)
const bigger = { ok: true, caveats: ['other-size'], offerOnly: true, confirmOnly: true, muchCheaper: true, sizeBand: true, lineAmountRatio: 2, packs: 1 };

test('403: compatible() accepts a bigger pack as a cheaper offer - other-size, offer only, confirmed; never a smaller one', () => {
  assert.deepEqual(judge(sano, quick, { candidateName: 'ניילון נצמד 60 מ X 2', referencePrice: 11.2, candidatePrice: 8.9, qty: 1 }), bigger);
  // two of the shopper's packs are one bigger pack: whole packs for the quantity (ruling 2)
  assert.equal(judge(sano, quick, { referencePrice: 11.2, candidatePrice: 8.9, qty: 2 }).packs, 1);
  assert.equal(judge(sano, quick, { referencePrice: 11.2, candidatePrice: 8.9, qty: 3 }).packs, 2);
  // From 3.12.2026 (rules.json sizeBand, Naor: "כן לשניהם"): smaller packs covering the line, and a single against a
  // twin pack, are offers of another size inside half to twice the line's amount (the callers keep them 10% cheaper per metre)
  const band = (lineAmountRatio) => ({ ok: true, caveats: ['other-size'], offerOnly: true, confirmOnly: true, sizeBand: true, lineAmountRatio });
  assert.deepEqual(judge(sano, short, { referencePrice: 11.2, candidatePrice: 5 }), band(1));
  assert.deepEqual(judge(sano, single, { referencePrice: 11.2, candidatePrice: 8 }), band(1));
  assert.deepEqual(judge(sano, { ...single, size: m(120, 1) }, { referencePrice: 11.2, candidatePrice: 8 }), { ...band(2), muchCheaper: true }, '120 m at 8 is under half the price per metre');
  // beyond the band (200 m for 60), and across a family, as before
  assert.equal(judge(sano, { ...quick, size: m(100, 2) }, { referencePrice: 11.2, candidatePrice: 8.9 }).reason, 'size');
  assert.equal(judge(sano, { ...quick, conceptId: 'aluminum-foil' }, { referencePrice: 11.2, candidatePrice: 8.9, sameSizeUnit: true }).reason, 'size');
  // the same size is the plain cheaper offer it was
  assert.deepEqual(judge(sano, nicole, { referencePrice: 11.2, candidatePrice: 9.9, qty: 1 }), { ok: true, packs: 1 });
  // a missing line is unchanged: other-size, no confirmOnly of its own
  assert.deepEqual(judge(sano, quick, { purpose: 'missing', qty: 1 }), { ok: true, caveats: ['other-size'], packs: 1 });
});

const at = (products, items) => new MappingEngine({ products, catalogs: { chain: { items } }, strictGtin: true });
const cheaper = (mapping, shopper, referenceLine, qty = 1) => findSubstitute({ product: shopper, qty, chainId: 'chain', mapping, policy: 'cheapest', purpose: 'cheaper', referencePrice: referenceLine / qty, referenceLine });

test('403: findSubstitute offers the bigger pack only when it is cheaper at the till AND per unit, after every same-size one', () => {
  const all = [sano, quick, nicole];
  const offer = cheaper(at(all, [row(sano, 11.2, 'סנו סושי פלסטיק נצמד'), row(quick, 8.9)]), sano, 11.2);
  assert.equal(offer?.product.id, quick.id);
  assert.deepEqual([offer.caveats, offer.confirmOnly, offer.offerOnly, offer.lineTotal], [['other-size', 'much-cheaper'], true, true, 8.9]);
  // dearer at the till but half the price per metre: offered since 3.12.2026 (sizeBand - judged per unit of measure,
  // at least 10% cheaper); at 21 (12.5% cheaper per metre than 120 m at 22.4) too, at 21.5 (4% cheaper) not
  assert.equal(cheaper(at(all, [row(sano, 11.2), row(quick, 11.9)]), sano, 11.2)?.product.id, quick.id);
  assert.equal(cheaper(at(all, [row(sano, 11.2), row(quick, 19.6)]), sano, 11.2)?.product.id, quick.id);
  assert.equal(cheaper(at(all, [row(sano, 11.2), row(quick, 21.5)]), sano, 11.2), null);
  // a same-size pack that is cheaper leads, even when the bigger pack is cheaper still
  assert.equal(cheaper(at(all, [row(sano, 11.2), row(quick, 8.9), row(nicole, 10.5)]), sano, 11.2)?.product.id, nicole.id);
});

test('403: compareCart shows the bigger pack as the cheaper offer, confirmOnly with its packs - never applied, also under auto', () => {
  const products = [sano, quick];
  const mapping = at(products, [row(sano, 11.2, 'סנו סושי פלסטיק נצמד'), row(quick, 8.9)]);
  const chains = [{ id: 'chain', name: 'Chain', branches: [{ id: 'chain-b1', name: 'Branch', city: 'תל אביב' }] }];
  for (const apply of ['ask', 'auto']) {
    const result = compareCart({ cart: { lines: [{ productId: sano.id, qty: 2 }] }, chains, mapping, substitutes: { policy: 'cheapest', apply } });
    const line = result.rows[0].lines[0];
    assert.equal(line.status, 'ok', apply);
    assert.equal(line.usedProductId ?? line.productId, sano.id, apply);
    assert.deepEqual({ id: line.alternative?.productId, caveats: line.alternative?.caveats, confirmOnly: line.alternative?.confirmOnly, packs: line.alternative?.packs, total: line.alternative?.lineTotal }, { id: quick.id, caveats: ['other-size', 'much-cheaper'], confirmOnly: true, packs: 1, total: 8.9 }, apply);
  }
  // owner ruling 22 (Naor 30.11.2026): the default policy offers every brand - another brand's bigger pack is the offer
  // there too, confirmOnly, never applied; an explicit 'privateLabel' still offers the chain's own brand only
  const deflt = compareCart({ cart: { lines: [{ productId: sano.id, qty: 1 }] }, chains, mapping }).rows[0].lines[0];
  assert.deepEqual([deflt.status, deflt.alternative?.productId, deflt.alternative?.confirmOnly], ['ok', quick.id, true]);
  const own = compareCart({ cart: { lines: [{ productId: sano.id, qty: 1 }] }, chains, mapping, substitutes: { policy: 'privateLabel', apply: 'ask' } });
  assert.equal(own.rows[0].lines[0].alternative, null);
});

// --- 404: the candidate is priced at its promotion, its limit and the quantity --------------------------------------

const english = product('7290107280082', 'תבניות אלומיניום אינגליש 7 יחידות', 'disposable-aluminum-trays', HOME, units(7));
const perfect = product('7290015641517', 'תבניות אלומיניום 7 יחידות פרפקט', 'disposable-aluminum-trays', HOME, units(7));
const plain = product('7290000000003', 'תבניות אלומיניום 7 יחידות', 'disposable-aluminum-trays', HOME, units(7));
const promo = (unitPrice, maxQty) => [{ type: 'unit', minQty: 1, unitPrice, maxQty, club: false, validTo: '2099-01-01', promotionId: 'p1', description: 'מבצע' }];

test('404: a same-kind same-size candidate is priced as the basket prices a line - its promotion, the limit, the quantity', () => {
  const mapping = at([plain, perfect], [row(plain, 8), row(perfect, 9.9, perfect.name, promo(4.9, 4))]);
  const offer = cheaper(mapping, plain, 24, 3);
  assert.deepEqual([offer?.product.id, offer?.lineTotal], [perfect.id, 14.7]);
  // past the promotion's limit the rest is at the shelf price: 4 x 4.9 + 2 x 9.9 = 39.4, under 6 x 8 = 48
  assert.equal(cheaper(mapping, plain, 48, 6)?.lineTotal, 39.4);
  // and at the shelf price alone (no promotion) it is no cheaper offer
  assert.equal(cheaper(at([plain, perfect], [row(plain, 8), row(perfect, 9.9)]), plain, 24, 3), null);
  // a shopper's tray that states a kind (an English-cake loaf) is not offered a tray whose names state none:
  // unknown passes on the shopper's side only (the cause of the text-mode cell, R3-text #19)
  assert.equal(judge(english, perfect, { referencePrice: 8, candidatePrice: 9.9 }).reason, 'variant');
});

// --- 422: a scent the candidate does not state -----------------------------------------------------------------------

const sitter = product('7290111097041', 'מגבוני בייביסיטר מבושמים 60*8', 'baby-wipes', BABY, packsOf(8, 60), { brand: 'בייביסיטר', attrs: { scent: 'scented' } });
const nubella = product('7296073724971', 'מגבונים לחים לתינוק72*6י', 'baby-wipes', BABY, packsOf(6, 72), { brand: 'NUBELLA', attrs: { brand: 'NUBELLA' } });
const dynamic = product('7296073277255', 'מארז מגבונים לחים 6*72י', 'baby-wipes', BABY, packsOf(6, 72), { brand: 'דינמיק' });
const scented = product('7290000000004', 'מגבונים לחים מבושמים 6*72', 'baby-wipes', BABY, packsOf(6, 72), { brand: 'דינמיק' });
const unscented = product('7290000000005', 'מגבונים לחים ללא בישום 6*72', 'baby-wipes', BABY, packsOf(6, 72), { brand: 'דינמיק' });

test('422: rules.json marks the wipes\' groups _candidateUnknown: assumed; any other value is an error, absent refuses', () => {
  assert.ok(r.variantGroupCandidateUnknown.has('baby-wipes'));
  const raw = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
  raw.variant.groups['baby-wipes']._candidateUnknown = 'pass';
  assert.throws(() => compileRules(raw), /_candidateUnknown/);
  delete raw.variant.groups['baby-wipes']._candidateUnknown;
  assert.equal(compatible({ product: sitter, candidate: nubella, requireSize: true, sizeUnit: 'unit', purpose: 'missing' }, compileRules(raw)).reason, 'variant');
});

test('422: a pack whose names and attribute state no scent is assumed + confirmOnly for a missing line; never a cheaper offer', () => {
  assert.deepEqual(judge(sitter, nubella, { purpose: 'missing', candidateName: 'מגבונים לחים לתינוק72*6י' }), { ok: true, confirmOnly: true, assumed: true });
  assert.equal(judge(sitter, nubella, { referencePrice: 23.2, candidatePrice: 23.9 }).reason, 'variant');
  assert.equal(judge(sitter, { ...nubella, conceptId: 'baby-wipes-sensitive' }, { purpose: 'missing', sameSizeUnit: true }).reason, 'variant', 'never across a family');
  // a stated other scent, by name or by attribute, is refused as before; the same stated scent is the same product
  assert.equal(judge(sitter, unscented, { purpose: 'missing' }).reason, 'variant');
  assert.equal(judge(sitter, { ...dynamic, attrs: { scent: 'unscented' } }, { purpose: 'missing' }).reason, 'variant');
  assert.deepEqual(judge(sitter, scented, { purpose: 'missing' }), { ok: true });
  // the shopper's side is untouched: a shopper stating no scent takes any, as before
  assert.deepEqual(judge({ ...sitter, name: 'מגבוני בייביסיטר 60*8', attrs: {} }, nubella, { purpose: 'missing' }), { ok: true });
});

test('422: the assumed packs are listed after a pack stating the shopper\'s scent, and never lead while one exists', () => {
  const products = [sitter, nubella, dynamic, scented];
  const mapping = at(products, [row(nubella, 23.9), row(dynamic, 21.9), row(scented, 25.9)]);
  const args = { product: sitter, qty: 1, chainId: 'chain', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: 23.2 };
  const list = findSubstitutes(args);
  assert.equal(list[0]?.product.id, scented.id, 'the stated scent leads, though dearer');
  assert.deepEqual(new Set(list.map((e) => e.product.id)), new Set([scented.id, nubella.id, dynamic.id]));
  assert.ok(list.filter((e) => e.product.id !== scented.id).every((e) => e.confirmOnly === true));
  assert.equal(findSubstitute(args)?.product.id, scented.id);
});
