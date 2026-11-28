import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { findSubstitute, findSubstitutes, namesAMeasure, _setConceptLookup } from '../src/pricing/substitutes.js';
import { compatible } from '../src/pricing/substituteRules.js';

/**
 * 27.11.2026 - expected same-kind candidates that never reached a missing line's list, or were ranked below a worse
 * one (receipt audit, phase 2 step r3-en-missing-candidates; receipt-audit-2026-11-20/phase2/r3-en-missing-candidates.md).
 * One mechanism changed: among candidates of unconfirmed size (the shopper's own size is unknown) one whose pack
 * states a size or a count ranks before one that states none (finding 121). The other findings of the step were
 * refusals that are the rules working; they are pinned here so that a later change does not loosen them:
 *   - a tray's shape is a kind (20.11, P4): a tray that names none is the plain rectangular tray, so loaf pans and
 *     round pans are not its stand-ins, and a tray that names none is not a loaf shopper's (152, 405, 406, 420, 908);
 *   - the lower side of the price band (Naor 23.9, kept by ruling 4): 200 food bags at 2.80 for 2 × 150 at 14.90 (191);
 *   - a candidate that is accepted for a missing line is not a cheaper offer under the private-label policy (394, 403).
 * Every name and price below is a chain's own, from the 19.11 catalogs; the rules are the live rules.json.
 */
const CONCEPTS = {
  'aluminum-foil': { id: 'aluminum-foil', sizeUnit: 'unit' },
  'plastic-wrap': { id: 'plastic-wrap', sizeUnit: 'unit' },
  'food-storage-bags': { id: 'food-storage-bags', sizeUnit: 'unit' },
  'disposable-aluminum-trays': { id: 'disposable-aluminum-trays', sizeUnit: 'unit' },
  pickles: { id: 'pickles', sizeUnit: 'g' },
  'blender-immersion': { id: 'blender-immersion', sizeUnit: 'unit' },
};
_setConceptLookup((id) => CONCEPTS[id] ?? null);
test.after(() => _setConceptLookup(null));

const HOME = 'בית וכלים';
const units = (count) => ({ value: 1, unit: 'unit', count });
const packs = (count, perPack) => ({ value: 1, unit: 'unit', count, perPack });
const g = (value) => ({ value, unit: 'g', count: 1 });
const product = (id, name, conceptId, size, more = {}) => ({ id, gtin: id, name, conceptId, category: HOME, size, unit: "יח'", isWeighted: false, aliases: [], privateLabelOf: null, brand: null, ...more });
const row = (p, price, name = p.name, more = {}) => ({ storeItemId: `S_${p.id}`, gtin: p.gtin, code: p.gtin, name, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [], ...more });
const mappingOf = (products, items) => new MappingEngine({ products, catalogs: { chain: { items } }, strictGtin: true });
const listAt = (products, items, shopper, qty = 1) => {
  const args = { product: shopper, qty, chainId: 'chain', mapping: mappingOf(products, items), policy: 'cheapest', purpose: 'missing', referencePrice: shopper.basePrice ?? null };
  const list = findSubstitutes(args);
  assert.equal(list[0]?.product.id, findSubstitute(args)?.product.id, 'the head of the list is the single offer');
  return list;
};
const ids = (list) => list.map((e) => e.product.id);
const missing = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: true, sizeUnit: 'unit', purpose: 'missing', ...more });

test('receipt R2 line 2, Yochananof: a shopper of unknown size - packs that state a count before the own-label roll that states none', () => {
  const shopper = product('7290019860440', '2 XPOרדיד אלומיניום 7.5מ', 'aluminum-foil', null, { brand: 'אופל', basePrice: 14.9 });
  const own = product('7290117035085', 'רדיד אלומיניום צר יו', 'aluminum-foil', null);
  const pairA = product('7290000295558', 'רדיד אלומיניום רוחב 30 ס"מ, 14 מיקרון - מארז זוג', 'aluminum-foil', units(2), { brand: 'סנו' });
  const pairB = product('7290000197326', 'זוג רדיד אלומיניום קצר', 'aluminum-foil', units(2), { brand: 'ניקול' });
  const diamond = product('7290002259640', 'דיימונד רדיד אלומיניום צר 30 ס\'\'מ 7.5 מ\' בד"ץ', 'aluminum-foil', units(1), { brand: 'דיימונד' });
  const long = product('7290117035108', 'רדיד אלומיניום ארוך', 'aluminum-foil', null);
  const all = [shopper, own, pairA, pairB, diamond, long];
  const list = listAt(all, [row(own, 8.9), row(pairA, 9.9), row(pairB, 9.9), row(diamond, 12.9), row(long, 13.9)], shopper);
  // every candidate is size-unconfirmed (the shopper's size is unknown); by line price inside each half
  assert.ok(list.every((e) => e.caveats?.includes('size-unconfirmed')));
  assert.deepEqual(ids(list), [pairA.id, pairB.id, diamond.id, own.id, long.id]);
});

test('the stated-size-first order changes nothing where every candidate states a size, or none does', () => {
  const shopper = product('7290019860440', '2 XPOרדיד אלומיניום 7.5מ', 'aluminum-foil', null, { basePrice: 14.9 });
  const a = product('1000000000001', 'רדיד אלומיניום א', 'aluminum-foil', null);
  const b = product('1000000000002', 'רדיד אלומיניום ב', 'aluminum-foil', null);
  assert.deepEqual(ids(listAt([shopper, a, b], [row(a, 9.9), row(b, 8.9)], shopper)), [b.id, a.id], 'none states a size: by line price');
  const c = product('1000000000003', 'רדיד אלומיניום ג', 'aluminum-foil', units(2));
  const d = product('1000000000004', 'רדיד אלומיניום ד', 'aluminum-foil', units(3));
  // every candidate states one: the candidates' own price per roll (ownMeasurePrices, 22.11), as before
  assert.deepEqual(ids(listAt([shopper, c, d], [row(c, 9.9), row(d, 12)], shopper)), [d.id, c.id]);
});

test('the shopper\'s name states nothing: line price, as before (R3 line 104, rulings X98 / X99); a number in a candidate\'s name is a stated size', () => {
  const sponge = product('7290001439432', 'ספוג רחצה', 'aluminum-foil', null, { basePrice: 9.9 });
  const peeling = product('8431876272437', 'ספוגית רחצה לפילינג', 'aluminum-foil', null);
  const three = product('3270190194705', 'שלישיית ספוגים טבעיי', 'aluminum-foil', units(3));
  assert.deepEqual(ids(listAt([sponge, peeling, three], [row(peeling, 5.9), row(three, 7.9)], sponge)), [peeling.id, three.id]);
  // R2 line 2, Rami Levy (C120): the own-label pair names its metres, which no parser reads - it keeps its place by price
  const shopper = product('7290019860440', '2 XPOרדיד אלומיניום 7.5מ', 'aluminum-foil', null, { basePrice: 14.9 });
  const rl = product('7290108274356', 'נייר אלומניום 7.5 מטר זוגי', 'aluminum-foil', null);
  const pair = product('7290000197326', 'זוג רדיד אלומיניום קצר', 'aluminum-foil', units(2));
  const thick = product('7290108271607', 'רדיד אלומיניום עבה רמי לוי', 'aluminum-foil', null);
  assert.deepEqual(ids(listAt([shopper, rl, pair, thick], [row(rl, 7.9), row(pair, 9.9), row(thick, 8.5)], shopper)), [rl.id, pair.id, thick.id]);
});

test('a measure is a count, length, weight or volume word next to a number - never a bare digit (review 27.11)', () => {
  for (const n of ['2 XPOרדיד אלומיניום 7.5מ', 'נייר אלומניום 7.5 מטר זוגי', 'ניילון נצמד 60 מ X 2', 'רדיד מארז זוג', "10 יח'", '40מ.לחות ניקוי', 'שלישיית ספוגים טבעיי', '500 גרם']) assert.equal(namesAMeasure(n), true, n);
  // a wattage, a model code, a dimension, a number glued to a word, a model number before the singular "יחידה"
  for (const n of ['בלנדר ידני נטען לבן 100W מולר', 'בלנדר Take טאופ BH-9875', 'כרית נוצות 70*50', 'כרית שינה אלסקה 50/70 ס', 'גלילונית שקיות אשפה 90*75 עם ידית', '715 S 39מברשת שיניים רכה', 'מפיות דגם 1454', 'בלנדר מוט MQ500', 'מטאטא דגם 6 יחידה', 'קפסולות כביסה 5 ב1 מ', 'רדיד אלומיניום רוחב 30 ס"מ, 14 מיקרון']) assert.equal(namesAMeasure(n), false, n);
});

test('a wattage, model code or dimension in the shopper\'s name opens nothing, and in a candidate\'s name states no size: line price', () => {
  // the review's sweep (27.11): "בלנדר מוט MQ500" at 199 led "בלנדר מוט + כוס" at 119 for a 100W shopper
  const shopper = product('3000000000001', 'בלנדר ידני נטען לבן 100W מולר', 'blender-immersion', null, { basePrice: 149 });
  const model = product('3000000000002', 'בלנדר מוט MQ500', 'blender-immersion', null);
  const plain = product('3000000000003', 'בלנדר מוט + כוס', 'blender-immersion', null);
  assert.deepEqual(ids(listAt([shopper, model, plain], [row(model, 199), row(plain, 119)], shopper)), [plain.id, model.id]);
  // a foil shopper that states its metres: a dimension in a candidate's name is not a stated pack
  const foil = product('7290019860440', '2 XPOרדיד אלומיניום 7.5מ', 'aluminum-foil', null, { basePrice: 14.9 });
  const dims = product('3000000000004', 'רדיד אלומיניום 90*75', 'aluminum-foil', null);
  const bare = product('3000000000005', 'רדיד אלומיניום פשוט', 'aluminum-foil', null);
  assert.deepEqual(ids(listAt([foil, dims, bare], [row(dims, 12.9), row(bare, 9.9)], foil)), [bare.id, dims.id]);
});

test('a shopper of known size is untouched: an accepted single piece with no size still ranks one for one (22.11)', () => {
  const shopper = product('2000000000001', 'מברשת כלים', 'aluminum-foil', units(1), { basePrice: 9.9 });
  const unsized = product('2000000000002', 'מברשת כלים ירוקה', 'aluminum-foil', null);
  const sized = product('2000000000003', 'מברשת כלים כחולה', 'aluminum-foil', units(1));
  assert.deepEqual(ids(listAt([shopper, unsized, sized], [row(unsized, 5.9), row(sized, 7.9)], shopper)), [unsized.id, sized.id]);
});

test('receipt R3 line 19: a tray that names no shape is the plain rectangular tray - loaf pans are another kind (20.11, P4; X64)', () => {
  const tray = (name, n, more) => product(more?.id ?? `9${n}${name.length}`, name, 'disposable-aluminum-trays', units(n), more);
  const plain = tray('תבניות אלומיניום 7 יחידות פרפקט', 7, { id: '7290015641517', basePrice: 9.9 });
  // Sano's English 7-pack at 7.40 (finding 152) is a loaf pan: refused, from every brand, the same count too
  assert.equal(missing(plain, tray('תבניות אלומיניום אינגליש , 6.5*26.5 ס"מ, 7 יחידות', 7, { brand: 'סנו' }), { candidateName: 'סנו סושי תבנית אלומיניום אינגליש 7 יח' }).reason, 'variant');
  assert.equal(missing(plain, tray('7תבניות אלומיניום עגולות', 7)).reason, 'variant');
  assert.deepEqual(missing(plain, tray('תבניות אלומיניום רב שימושיות 16*27 ס"מ - 10 במארז', 10)), { ok: true, caveats: ['other-size'] });
});

test('receipt R3 line 19 (text), Shufersal and Osher Ad: a loaf-pan shopper takes a loaf pan only (405, 406, 420)', () => {
  const tray = (name, n) => product(`8${n}${name.length}`, name, 'disposable-aluminum-trays', units(n));
  const english = product('7290107280082', 'תבניות אלומיניום אינגליש , 6.5*26.5 ס"מ, 7 יחידות', 'disposable-aluminum-trays', units(7), { brand: 'סנו', basePrice: 8.9 });
  // a 7-pack that names no shape is the plain tray, a round 7-pack another shape: refused, never softened
  assert.equal(missing(english, tray('7תבנית אלומיניום גדולXPO', 7)).reason, 'variant');
  assert.equal(missing(english, tray('7תבניות אלומיניום עגולות', 7)).reason, 'variant');
  // Osher Ad's 20-pack names no shape on either name: unknown on the candidate's side, refused (the asymmetric rule)
  assert.equal(missing(english, tray('תבניות אלומניום לאפיה ולהגשה 20 יח', 20), { candidateName: 'תבניות ח"פ לאפיה איש' }).reason, 'variant');
  // the loaf 18-pack is the same kind, another size: offered, as whole packs of it (ruling 2)
  assert.deepEqual(missing(english, tray('18ת.אלומיניום אינגלישXPO', 18), { qty: 3 }), { ok: true, caveats: ['other-size'], packs: 2 });
});

test('receipt R3 line 23, Osher Ad: 200 food bags at 2.80 for 2 × 150 at 14.90 - the lower side of the price band (Naor 23.9, ruling 4)', () => {
  const shopper = product('7290000197432', "זוג שקיות סנדביצ'ון ניקול 150 יחידות", 'food-storage-bags', packs(2, 150), { brand: 'ניקול' });
  const bags = product('835811007678', 'שקיות מזון 200 יחידות', 'food-storage-bags', units(200), { brand: 'הנמל' });
  // under half the reference on the pack (2.80 against 14.90) and per bag (4.20 for 300 bags): refused until owner
  // ruling 15 (27.11.2026, finding 191) - now a 'much-cheaper' offer the shopper confirms (other-size stays its caveat)
  assert.deepEqual(missing(shopper, bags, { referencePrice: 14.9, candidatePrice: 2.8, qty: 1 }), { ok: true, caveats: ['other-size'], confirmOnly: true, muchCheaper: true, packs: 2 });
  // the band is not what refuses a bag of the same price per piece
  assert.equal(missing(shopper, bags, { referencePrice: 14.9, candidatePrice: 9.9, qty: 1 }).ok, true);
});

test('receipt R3 line 18 (text), Carrefour: QuickPak 2 × 60 m is the same pair of rolls - a stand-in, and a cheaper offer under the cheapest policy only', () => {
  const nicole = product('7290000197753', 'ניקול זוג ניילון נצמד', 'plastic-wrap', units(2), { brand: 'ניקול', basePrice: 12.9 });
  const quick = product('8431876253894', 'ניילון נצמד 60 מ X 2', 'plastic-wrap', units(2), { brand: 'קוויקפאק' });
  assert.deepEqual(missing(nicole, quick, { referencePrice: 12.9, candidatePrice: 8.9, qty: 1 }), { ok: true, packs: 1 });
  const mapping = mappingOf([nicole, quick], [row(nicole, 12.9), row(quick, 8.9)]);
  const offer = (policy) => findSubstitute({ product: nicole, qty: 1, chainId: 'chain', mapping, policy, purpose: 'cheaper', referencePrice: 12.9 });
  assert.equal(offer('cheapest')?.product.id, quick.id);
  assert.equal(offer('privateLabel'), null, 'the default policy offers only the chain\'s own label');
});

test('receipt R3 line 12 (text), Rami Levy: Pri-nir 10-12 in brine is the cheaper offer under the cheapest policy; the own label under the default', () => {
  const p = (id, name, size, more) => ({ ...product(id, name, 'pickles', size, more), category: 'שימורים' });
  const shopper = p('7290113192478', 'מלפפון במלח 10-12 בי', g(320), { brand: 'בית השיטה', basePrice: 9.9 });
  const prinir = p('7290013284143', 'מלפפון במלח 10-12 320 גר', g(320), { brand: 'פרי ניר' });
  const own = p('7290018554005', 'מלפפון במלח 7-9 רמי לוי 348 גרם', g(348), { brand: 'רמי לוי', privateLabelOf: 'chain' });
  const mapping = mappingOf([shopper, prinir, own], [row(shopper, 9.9), row(prinir, 5.4), row(own, 7.2, own.name, { privateLabel: true })]);
  const offer = (policy) => findSubstitute({ product: shopper, qty: 1, chainId: 'chain', mapping, policy, purpose: 'cheaper', referencePrice: 9.9 });
  assert.equal(offer('cheapest')?.product.id, prinir.id);
  assert.equal(offer('privateLabel')?.product.id, own.id);
});
