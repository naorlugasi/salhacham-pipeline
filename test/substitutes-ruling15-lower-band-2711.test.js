import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { compareCart } from '../src/pricing/compare.js';
import { findSubstitute, findSubstitutes, _setConceptLookup, _setFamilyTree } from '../src/pricing/substitutes.js';
import { compatible, rules } from '../src/pricing/substituteRules.js';

/**
 * Owner ruling 15 (Naor 27.11.2026, decided; receipt-audit-2026-11-20/phase2 step r7-en-ruling15-lower-band): the
 * lower side of the price band - a stand-in costing less than half the reference - is no longer a refusal. The
 * candidate is offered with the visible caveat 'much-cheaper' ("much cheaper - check it is the same product") and
 * `confirmOnly: true`: it enters a total only when the shopper confirms it, never under `apply: 'auto'` and never in
 * a take-all. Kind, flavour and size rules refuse first; the upper side of the band is unchanged. The candidate is
 * ranked in the normal stand-in order (the shopper's brand first, ruling 6; then per unit of measure) - the caveat is
 * added to what is emitted, not counted when ranking. The produce-piece `offerOnly` path is untouched here.
 * The concept is pinned here (the concept config belongs to another track); the rules are the live rules.json.
 */
const DAIRY = 'חלב וביצים';
const CONCEPTS = { 'cottage-5': { id: 'cottage-5', sizeUnit: 'g', category: DAIRY } };
_setConceptLookup((id) => CONCEPTS[id] ?? null);
test.after(() => { _setConceptLookup(null); _setFamilyTree(null); });

const r = rules();
const g = (value) => ({ value, unit: 'g', count: 1 });
const product = (id, name, more = {}) => ({ id, gtin: id, name, conceptId: 'cottage-5', category: DAIRY, size: g(250), unit: "יח'", isWeighted: false, aliases: [], privateLabelOf: null, brand: 'תנובה', ...more });
const row = (q, price, more = {}) => ({ storeItemId: `S_${q.id}`, gtin: q.gtin, code: q.gtin, name: q.name, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [], ...more });
const judge = (p, c, more = {}) => compatible({ product: p, candidate: c, requireSize: true, sizeUnit: 'g', purpose: 'missing', ...more }, r);

const shopper = product('7290000000101', 'קוטג 5% 250 גרם', { basePrice: 9.9 });
const ownBrand = product('7290000000102', 'קוטג 5% 250 גרם בגביע', { basePrice: 7.9 });
const other = product('7290000000103', 'קוטג 5% 250 גרם', { brand: 'טרה' });
const otherDear = product('7290000000104', 'קוטג 5% 250 גרם', { brand: 'יטבתה' });
const label = product('7290000000105', 'קוטג 5% 250 גרם', { brand: 'רמי לוי', privateLabelOf: 'ramilevy' });
const small = product('7290000000106', 'קוטג 5% 100 גרם', { brand: 'טרה', size: g(100) });
const lactoseFree = product('7290000000107', 'קוטג 5% ללא לקטוז 250 גרם', { brand: 'טרה' });
const chains = [{ id: 'ramilevy', name: 'רמי לוי', branches: [{ id: 'b1', name: 'רמי לוי', deliveryFee: 0, deliveryCities: ['*'] }] }];

test('compatible(): under the lower side is an offer with muchCheaper + confirmOnly, the upper side still refuses', () => {
  // 3.90 for 9.90 (under half, on the pack and per gram): ok, flagged - not in caveats (the callers add it)
  assert.deepEqual(judge(shopper, other, { referencePrice: 9.9, candidatePrice: 3.9 }), { ok: true, confirmOnly: true, muchCheaper: true });
  assert.deepEqual(judge(shopper, other, { referencePrice: 9.9, candidatePrice: 3.9, purpose: 'cheaper' }), { ok: true, confirmOnly: true, muchCheaper: true }, 'a cheaper offer too');
  // inside the band: nothing changes
  assert.deepEqual(judge(shopper, other, { referencePrice: 9.9, candidatePrice: 4.95 }), { ok: true });
  // the upper side is unchanged: more than twice the reference is refused
  assert.equal(judge(shopper, otherDear, { referencePrice: 9.9, candidatePrice: 19.9 }).reason, 'price-band');
  // ruling 4 still reads the price per unit of measure: 100 g at 2.50 is 6.25 per 250 g - inside the band, no flag
  assert.deepEqual(judge(shopper, small, { referencePrice: 9.9, candidatePrice: 2.5, qty: 1 }), { ok: true, caveats: ['other-size'], packs: 3 });
  // ... and at 1.50 (3.75 per 250 g) under it on both: the other size keeps its caveat, the flag goes with it
  assert.deepEqual(judge(shopper, small, { referencePrice: 9.9, candidatePrice: 1.5, qty: 1 }), { ok: true, caveats: ['other-size'], confirmOnly: true, muchCheaper: true, packs: 3 });
  // kind, diet and size rules refuse first, whatever the price
  assert.equal(judge(shopper, lactoseFree, { referencePrice: 9.9, candidatePrice: 3.9 }).reason, 'diet');
  // (3.12.2026, rules.json sizeBand: three 100 g packs cover a 250 g line - a cheaper offer of another size now, with the flag)
  assert.deepEqual(judge(shopper, small, { referencePrice: 9.9, candidatePrice: 1.5, purpose: 'cheaper' }), { ok: true, caveats: ['other-size'], offerOnly: true, confirmOnly: true, muchCheaper: true, sizeBand: true, lineAmountRatio: 1.2 });
  // no reference price, no band
  assert.deepEqual(judge(shopper, other, { candidatePrice: 3.9 }), { ok: true });
});

test("a missing line: the much-cheaper stand-in keeps its place in the order, emitted with 'much-cheaper' and confirmOnly", () => {
  const args = (m) => ({ product: shopper, qty: 1, chainId: 'ramilevy', mapping: m, policy: 'cheapest', purpose: 'missing', referencePrice: shopper.basePrice });
  // another brand at 3.90 and another at 6.90: the cheaper per gram leads (not pushed down by the caveat)
  const m = new MappingEngine({ products: [shopper, other, otherDear], catalogs: { ramilevy: { items: [row(other, 3.9), row(otherDear, 6.9)] } }, strictGtin: true });
  const list = findSubstitutes(args(m));
  assert.deepEqual(list.map((s) => [s.product.id, s.caveats ?? [], s.confirmOnly === true]), [[other.id, ['much-cheaper'], true], [otherDear.id, [], false]]);
  assert.equal(findSubstitute({ ...args(m), scope: 'concept' }).product.id, other.id);
  // the shopper's own brand in the band leads it (ruling 6), the much-cheaper one is listed after
  const m2 = new MappingEngine({ products: [shopper, ownBrand, other], catalogs: { ramilevy: { items: [row(ownBrand, 7.9), row(other, 3.9)] } }, strictGtin: true });
  assert.deepEqual(findSubstitutes(args(m2)).map((s) => s.product.id), [ownBrand.id, other.id]);
  // another size under the band: both caveats, 'much-cheaper' last
  const m3 = new MappingEngine({ products: [shopper, small], catalogs: { ramilevy: { items: [row(small, 1.5)] } }, strictGtin: true });
  assert.deepEqual(findSubstitutes(args(m3)).map((s) => [s.caveats, s.confirmOnly, s.packs]), [[['other-size', 'much-cheaper'], true, 3]]);

  // through compareCart: the much-cheaper stand-in is never applied, not even under apply 'auto'; the offer says what it is
  const cart = { lines: [{ productId: shopper.id, qty: 1 }] };
  const [asked] = compareCart({ cart, chains, mapping: m, substitutes: { policy: 'privateLabel', apply: 'ask' } }).rows[0].lines;
  assert.equal(asked.status, 'missing', 'ask: the line stays missing');
  assert.equal(asked.lineTotal, 0);
  assert.deepEqual([asked.alternative.productId, asked.alternative.caveats, asked.alternative.confirmOnly], [other.id, ['much-cheaper'], true]);
  assert.deepEqual(asked.alternatives.map((a) => [a.productId, a.confirmOnly === true]), [[other.id, true], [otherDear.id, false]], 'the in-band stand-in is still listed, take-all-able');
  // review 28.11.2026: under 'auto' the in-band caveat-free stand-in behind the much-cheaper leader is applied, as
  // before ruling 15, and the much-cheaper one stays the line's offer (confirmOnly, its saving measured from it)
  const [auto] = compareCart({ cart, chains, mapping: m, substitutes: { policy: 'privateLabel', apply: 'auto' } }).rows[0].lines;
  assert.deepEqual([auto.status, auto.usedProductId, auto.lineTotal, auto.substituteReason], ['substituted', otherDear.id, 6.9, 'missing']);
  assert.deepEqual([auto.alternative.productId, auto.alternative.reason, auto.alternative.savings, auto.alternative.caveats, auto.alternative.confirmOnly], [other.id, 'cheaper', 3, ['much-cheaper'], true]);
  // a much-cheaper leader with nothing in the band behind it: missing under 'auto' too
  const m4 = new MappingEngine({ products: [shopper, other], catalogs: { ramilevy: { items: [row(other, 3.9)] } }, strictGtin: true });
  const [alone] = compareCart({ cart, chains, mapping: m4, substitutes: { policy: 'privateLabel', apply: 'auto' } }).rows[0].lines;
  assert.deepEqual([alone.status, alone.lineTotal, alone.alternative.productId, alone.alternative.confirmOnly], ['missing', 0, other.id, true]);
});

test('review 28.11.2026: a much-cheaper cheaper offer never hides the in-band one behind it', () => {
  const labelB = product('7290000000108', 'קוטג 5% 250 גרם גביע', { brand: 'רמי לוי', privateLabelOf: 'ramilevy' });
  const m = new MappingEngine({ products: [shopper, label, labelB], catalogs: { ramilevy: { items: [row(shopper, 9.9), row(label, 3.9), row(labelB, 5.9)] } }, strictGtin: true });
  const line = (apply) => compareCart({ cart: { lines: [{ productId: shopper.id, qty: 1 }] }, chains, mapping: m, substitutes: { policy: 'privateLabel', apply } }).rows[0].lines[0];
  // ask: the much-cheaper label is shown first (confirmOnly); the in-band label follows it in `alternatives`, take-all-able
  const asked = line('ask');
  assert.deepEqual([asked.status, asked.lineTotal], ['ok', 9.9]);
  assert.deepEqual([asked.alternative.productId, asked.alternative.confirmOnly, asked.alternative.caveats], [label.id, true, ['much-cheaper']]);
  assert.deepEqual(asked.alternatives.map((a) => [a.productId, a.savings, a.confirmOnly === true, 'caveats' in a]), [[label.id, 6, true, true], [labelB.id, 4, false, false]]);
  // auto: the in-band label is applied, as before ruling 15; the much-cheaper one is still offered on top, confirmOnly
  const auto = line('auto');
  assert.deepEqual([auto.status, auto.usedProductId, auto.lineTotal, auto.substituteReason], ['substituted', labelB.id, 5.9, 'cheaper']);
  assert.deepEqual([auto.alternative.productId, auto.alternative.savings, auto.alternative.confirmOnly], [label.id, 2, true]);
  // with no in-band candidate there is no second entry: `alternatives` stays [] as on every other cheaper offer
  const m2 = new MappingEngine({ products: [shopper, label], catalogs: { ramilevy: { items: [row(shopper, 9.9), row(label, 3.9)] } }, strictGtin: true });
  const lone = compareCart({ cart: { lines: [{ productId: shopper.id, qty: 1 }] }, chains, mapping: m2, substitutes: { policy: 'privateLabel', apply: 'auto' } }).rows[0].lines[0];
  assert.deepEqual([lone.status, lone.alternative.productId, lone.alternatives], ['ok', label.id, []]);
});

test("a cheaper offer on a line the chain sells: offered with 'much-cheaper' and confirmOnly, never applied; the in-band offer is still applied under 'auto'", () => {
  const price = (labelPrice, apply) => {
    const m = new MappingEngine({ products: [shopper, label], catalogs: { ramilevy: { items: [row(shopper, 9.9), row(label, labelPrice)] } }, strictGtin: true });
    return compareCart({ cart: { lines: [{ productId: shopper.id, qty: 1 }] }, chains, mapping: m, substitutes: { policy: 'privateLabel', apply } }).rows[0].lines[0];
  };
  for (const apply of ['ask', 'auto']) {
    const line = price(3.9, apply);
    assert.deepEqual([line.status, line.productId, line.lineTotal], ['ok', shopper.id, 9.9], `${apply}: the shopper's own product stays priced`);
    assert.deepEqual([line.alternative.productId, line.alternative.reason, line.alternative.caveats, line.alternative.confirmOnly], [label.id, 'cheaper', ['much-cheaper'], true]);
  }
  // inside the band nothing changed: offered under 'ask' with no caveat field, applied under 'auto'
  const asked = price(5.9, 'ask');
  assert.equal(asked.alternative.productId, label.id);
  assert.equal('caveats' in asked.alternative || 'confirmOnly' in asked.alternative, false);
  assert.equal(price(5.9, 'auto').status, 'substituted');
  // the default policy still limits cheaper offers to the chain's own brand: another brand far under is not offered
  const m = new MappingEngine({ products: [shopper, other], catalogs: { ramilevy: { items: [row(shopper, 9.9), row(other, 3.9)] } }, strictGtin: true });
  assert.equal(compareCart({ cart: { lines: [{ productId: shopper.id, qty: 1 }] }, chains, mapping: m, substitutes: { policy: 'privateLabel', apply: 'ask' } }).rows[0].lines[0].alternative, null);
});
