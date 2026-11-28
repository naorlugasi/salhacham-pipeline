import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MappingEngine } from '../src/catalog/mapping.js';
import { compareCart, LINE_STATUS } from '../src/pricing/compare.js';
import { findSubstitute, findSubstitutes } from '../src/pricing/substitutes.js';
import { compatible, compileRules, variantSignature, rules, RULES_FILE } from '../src/pricing/substituteRules.js';

/**
 * 27.11.2026 - owner ruling 12 (Naor approved; receipt audit 137, 148, 384, step r7-en-ruling12-olive-cut): cracked and
 * whole olives are DIFFERENT KINDS. Whole may stand in for cracked only as a last resort and with a visible other-kind
 * caveat; 'Moroccan style' is not offered for it. rules.json variant.axes.olives.cut `_asKind`: for a line whose names
 * state the cracked cut, the cut is the kind.
 *
 * R3 line 8 "זית סורי שבור" (weighed, hazihinam 70/kg) at victory, whose weighed olive rows are "זית שבור" 69,
 * "זיתים" 58, "זית מרוקאי" 58 and "זית יווני" 69: before this step all four were refused on `variant` (the Syrian
 * kind group shadowed the cut). Every name below is a real chain or catalogue name from the 19.11 files.
 */
const r = rules();
const raw = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
const PANTRY = 'שימורים';
const g = (value) => ({ value, unit: 'g', count: 1 });
const weighed = (name, brand = null) => ({ name, brand, conceptId: 'olives', category: PANTRY, isWeighted: true, size: null });
const jar = (name, grams, brand = null) => ({ name, brand, conceptId: 'olives', category: PANTRY, isWeighted: false, size: g(grams) });
const judge = (purpose) => (product, candidate, more = {}) => compatible({ product, candidate, requireSize: true, sizeUnit: 'g', purpose, qty: 1, ...more }, more.rules ?? r);
const missing = judge('missing');
const cheaper = judge('cheaper');
const card = weighed('זיתים');
const row = (name) => ({ candidate: card, more: { candidateName: name } });
const syrianCracked = weighed('זית סורי שבור');

test('ruling 12: the cut is read and compiled as the kind of a cracked line', () => {
  const asKind = r.variantAxesByConcept.get('olives').find((a) => a.id === 'cut').asKind;
  assert.equal(asKind.value, 'cracked');
  assert.deepEqual([...asKind.kinds].sort(), ['kind:cracked', 'kind:green-cracked', 'kind:syrian-moroccan']);
  assert.equal(asKind.unknownWeighedOnly, true);
  assert.deepEqual([...asKind.lastResort.kinds].sort(), ['kind:greek', 'kind:kalamata']);
  assert.equal(asKind.lastResort.form, 'whole');
  // the kind groups themselves are unchanged: the signature still reads the variety
  assert.deepEqual(variantSignature('זית סורי שבור', r, 'olives'), ['kind:syrian-moroccan']);
  assert.deepEqual(variantSignature('זית שבור', r, 'olives'), ['kind:cracked']);
  // a bad config is refused
  const bad = (edit) => { const copy = structuredClone(raw); edit(copy.variant.axes.olives.cut); return () => compileRules(copy); };
  assert.throws(bad((cut) => { cut._asKind.value = 'broken'; }), /is not a value of the axis/);
  assert.throws(bad((cut) => { cut._asKind.kinds = ['no-such-kind']; }), /is not a kind of the concept/);
  assert.throws(bad((cut) => { cut._unknown = 'refuse'; }), /needs _unknown: pass/);
  assert.throws(bad((cut) => { cut._asKind.unknownKind = 'packed'; }), /unknownKind/);
  assert.throws(bad((cut) => { cut._asKind.lastResort.form = 'no-such-form'; }), /is not a group of rules.json form/);
  // an engine without the key: the axis alone, as before (the cracked row refused on its kind)
  const before = structuredClone(raw);
  delete before.variant.axes.olives.cut._asKind;
  assert.equal(missing(syrianCracked, card, { candidateName: 'זית שבור', rules: compileRules(before) }).reason, 'variant');
});

test('ruling 12: victory\'s weighed olive rows for "זית סורי שבור" (R3 line 8, findings 137/148/384)', () => {
  const at = (name, purpose = missing) => purpose(syrianCracked, card, { candidateName: name });
  // the cracked row is the same kind - for a line the chain cannot fill and as a cheaper offer
  assert.deepEqual(at('זית שבור'), { ok: true, packs: 1 });
  assert.deepEqual(at('זית שבור', cheaper), { ok: true, packs: 1 });
  // the counter row that names no kind: since 28.11 (`unknownCut: other-kind`) it states no cut either, so it may be
  // whole - the last resort 'other-kind', confirmOnly, a missing line only
  assert.deepEqual(at('זיתים'), { ok: true, caveats: ['other-kind'], assumed: true, confirmOnly: true, packs: 1 });
  assert.equal(at('זיתים', cheaper).reason, 'variant');
  // the Greek olive: the last resort, other-kind, confirmOnly; never a cheaper offer
  assert.deepEqual(at('זית יווני'), { ok: true, caveats: ['other-kind'], assumed: true, confirmOnly: true, packs: 1 });
  assert.equal(at('זית יווני', cheaper).reason, 'variant');
  // the Moroccan whole olive (and Moroccan style) is never offered (finding 138, C137-not-moroccan)
  assert.equal(at('זית מרוקאי').reason, 'variant');
  assert.equal(missing(syrianCracked, weighed('זית בסגנון מרוקאי')).reason, 'variant');
  assert.equal(missing(syrianCracked, weighed('זית מרוקאי שחור במשקל')).reason, 'variant');
});

test('ruling 12: a candidate that states cracked is the same kind; one that states Syrian and no cut is the last resort (refuted X52)', () => {
  // yochananof: the Syrian/Moroccan item states no cut - since 28.11 (`unknownCut: other-kind`, unknown passes on the
  // shopper's side only) it may be whole: the last resort 'other-kind', still shown for the missing line (refuted X52);
  // the cracked tray states pitted beside the cut (`mixWords`) and is not the line's kind
  const lastResort = { ok: true, caveats: ['other-kind'], assumed: true, confirmOnly: true, packs: 1 };
  assert.deepEqual(missing(syrianCracked, weighed('זית סורי/מרוקאי במשקל')), lastResort);
  assert.equal(missing(syrianCracked, weighed('זית מבוקע/חרוזית/יוו')).reason, 'variant');
  assert.deepEqual(missing(syrianCracked, card, { candidateName: 'זית סורי במשקל' }), lastResort);
  // jars: a green cracked olive for a Syrian cracked one, and back
  const ramiLevy = jar('זיתים סורי שבור 215 גרם', 215);
  const neria = jar('זית ירוק מבוקע215ג נריה', 215);
  assert.deepEqual(missing(ramiLevy, neria), { ok: true, packs: 1 });
  assert.deepEqual(cheaper(neria, ramiLevy), { ok: true, packs: 1 });
  // a black cracked olive keeps its own kind (colour is not the cut)
  assert.equal(missing(syrianCracked, weighed('זית שחור שבור')).reason, 'variant');
  assert.equal(missing(weighed('זית שחור שבור'), weighed('זית שבור')).reason, 'variant');
  // stuffed, pitted, rings stay other kinds
  assert.equal(missing(syrianCracked, weighed('זיתים ממולאים')).reason, 'variant');
  assert.equal(missing(syrianCracked, weighed('זית ירוק')).reason, 'variant', 'a green olive that states no cut is not stated whole');
});

test('ruling 12: a whole olive stated as such is the last resort for a cracked one - the one difference', () => {
  const ramiLevy = jar('זיתים סורי שבור 215 גרם', 215);
  const whole = { ok: true, caveats: ['other-kind'], assumed: true, confirmOnly: true, packs: 1 };
  assert.deepEqual(missing(ramiLevy, jar('זיתי קלמטה 215 גרם', 215)), whole);
  assert.deepEqual(missing(ramiLevy, jar('זיתים שחורים מזן טאסוס', 215)), whole, 'Thassos is the Greek group');
  // whole green: "שלמים" is a whole form - waived for this last resort only
  assert.deepEqual(missing(ramiLevy, jar('זיתים ירוקים שלמים גדולים', 215)), whole);
  assert.equal(cheaper(ramiLevy, jar('זיתים ירוקים שלמים גדולים', 215)).reason, 'form');
  assert.equal(missing(ramiLevy, jar('זיתים שחורים שלמים', 215)).reason, 'variant', 'a black whole olive is not on the last-resort list');
  // not whole: pitted, halves
  assert.equal(missing(ramiLevy, jar('זית ירוק יווני מגולען190', 190)).reason, 'variant');
  assert.equal(missing(ramiLevy, jar('חצאי זיתים שחורים קלמטה', 215)).reason, 'variant');
  // one difference only: another flavour, another size
  assert.equal(missing(ramiLevy, jar('זיתים ירוקים שלמים גדולים מאוד בטעם שום', 215)).reason, 'variant');
  assert.equal(missing(ramiLevy, jar('זיתים ירוקים שלמים גדולים', 560)).reason, 'variant', 'another size with it');
  assert.equal(missing(ramiLevy, jar('זיתי קלמטה 560 גרם', 560)).reason, 'variant');
});

test('ruling 12: one way only - a whole line still refuses a cracked candidate; a line that states no cut is unchanged', () => {
  assert.equal(missing(weighed('זית מרוקאי'), weighed('זית שבור')).reason, 'variant');
  assert.equal(missing(weighed('זית יווני'), weighed('זית שבור')).reason, 'variant');
  assert.equal(missing(jar('זיתים ירוקים שלמים גדולים', 560), jar('זיתים ירוקים מבוקעים', 560)).reason, 'form');
  // a Syrian olive that states no cut: QUESTIONS-FOR-NAOR P4 q4 stays open for it
  assert.deepEqual(missing(weighed('זית סורי'), weighed('זית מרוקאי')), { ok: true, packs: 1 });
  assert.equal(missing(weighed('זית סורי'), weighed('זית שבור')).reason, 'variant');
  assert.equal(missing(weighed('זית סורי'), weighed('זית יווני')).reason, 'variant');
  // a packed product of the shelf that names no kind is not the counter's unknown olive
  assert.equal(missing(weighed('זית סורי שבור'), { ...weighed('זיתים'), isWeighted: false, size: g(150) }, { candidateName: 'קריספי טאפאס זיתים אסם 150 גרם' }).ok, false);
  assert.equal(missing(jar('זיתים סורי שבור 215 גרם', 215), jar('זיתים מעדן 215 גרם', 215)).reason, 'variant');
});

// --- the engine: the same kind leads; a whole olive is the last resort, offered and never applied ------------------

let code = 7100000012001;
const product = (o) => ({ unit: 'ק"ג', isWeighted: true, aliases: [], privateLabelOf: null, basePrice: 70, brand: null, gtin: String(code++), category: PANTRY, conceptId: 'olives', size: null, ...o });
const P = {
  syrian: product({ id: 'syrian-cracked', name: 'זית סורי שבור' }),
  cracked: product({ id: 'cracked', name: 'זית שבור' }),
  bare: product({ id: 'bare', name: 'זיתים' }),
  greek: product({ id: 'greek', name: 'זית יווני' }),
  moroccan: product({ id: 'moroccan', name: 'זית בסגנון מרוקאי' }),
};
const item = (p, price) => ({ storeItemId: `S_${p.id}`, gtin: p.gtin, code: p.gtin, name: p.name, price, isWeighted: true, unit: 'ק"ג', inStock: true, promotions: [], product: p });
// (the catalogue holds the shopper's product and the products the chain sells: a weighed product the chain does not
// sell would otherwise resolve to a chain row by its name)
const mappingOf = (items) => new MappingEngine({ products: [P.syrian, ...items.map((i) => i.product)], catalogs: { chainW: { items: items.map(({ product: _, ...i }) => i) } }, strictGtin: true });
const chains = [{ id: 'chainW', name: 'W', branches: [{ id: 'w1', name: 'Branch', city: 'תל אביב' }] }];
const lineAt = (mapping, apply) => compareCart({ cart: { lines: [{ productId: P.syrian.id, qty: 1 }] }, chains, mapping, substitutes: { policy: 'cheapest', apply } }).rows.find((x) => x.chainId === 'chainW').lines[0];
const args = (mapping) => ({ product: P.syrian, qty: 1, chainId: 'chainW', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: 70 });

test('ruling 12 engine: the cracked olive leads; the unknown, Greek and Moroccan ones are not on the list', () => {
  const mapping = mappingOf([item(P.cracked, 69), item(P.bare, 58), item(P.greek, 69), item(P.moroccan, 58)]);
  const list = findSubstitutes(args(mapping));
  // (since 28.11 the olive that states no kind and no cut is the last resort 'other-kind', never a list member)
  assert.deepEqual(list.map((e) => e.product.id), ['cracked'], 'the cheaper unknown olive never leads; Greek and Moroccan are not listed');
  assert.equal(list[0].caveats, undefined);
  assert.equal('confirmOnly' in list[0], false, 'the cracked olive is the same kind: no confirm step of its own');
  assert.equal(findSubstitute({ ...args(mapping), scope: 'concept' }).product.id, 'cracked', 'the stated cracked olive is the pick, before every last resort');
  // (compareCart: the mapping itself takes 'זית שבור' as the shopper's own weighed olive by its name)
});

test('ruling 12 engine: with no cracked olive the unknown one is offered for the shopper to confirm, never applied', () => {
  const mapping = mappingOf([item(P.bare, 58), item(P.greek, 69), item(P.moroccan, 58)]);
  const line = lineAt(mapping, 'auto');
  assert.equal(line.status, LINE_STATUS.MISSING);
  assert.equal(line.lineTotal, 0);
  assert.equal(line.alternative.productId, 'bare');
  assert.equal(line.alternative.confirmOnly, true);
});

test('ruling 12 engine: a whole olive alone is the last resort - other-kind, confirmOnly, never applied; Moroccan never', () => {
  const mapping = mappingOf([item(P.greek, 69), item(P.moroccan, 58)]);
  assert.deepEqual(findSubstitutes(args(mapping)), [], 'never a list member');
  const last = findSubstitute({ ...args(mapping), scope: 'concept' });
  assert.equal(last.product.id, 'greek');
  assert.deepEqual(last.caveats, ['other-kind']);
  assert.equal(last.confirmOnly, true);
  for (const apply of ['ask', 'auto']) {
    const line = lineAt(mapping, apply);
    assert.equal(line.status, LINE_STATUS.MISSING, apply);
    assert.equal(line.lineTotal, 0, apply);
    assert.equal(line.alternative.productId, 'greek', apply);
    assert.deepEqual(line.alternative.caveats, ['other-kind'], apply);
    assert.equal(line.alternative.confirmOnly, true, apply);
  }
  assert.equal(lineAt(mappingOf([item(P.moroccan, 58)]), 'ask').alternative, null, 'Moroccan style is never offered for a cracked olive');
});
