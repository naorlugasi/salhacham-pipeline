import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { findSubstitute, findSubstitutes, _setConceptLookup } from '../src/pricing/substitutes.js';
import { compatible, compileRules, countOnlyMeasure, rules, RULES_FILE } from '../src/pricing/substituteRules.js';
import { readFileSync } from 'node:fs';

/**
 * 28.11.2026, receipt audit round 9 (receipt-audit-2026-11-20/phase2, step r9-en-stated-unknown): a property the
 * SHOPPER's product states and the candidate does not state (or states otherwise) never passes silently - by the
 * asymmetric rule of 20.11, unknown passes on the shopper's side only.
 *   - finding 224: the cocoa share of a dark bar (rules.json `percent.unconfirmed`) - a candidate whose names state no
 *     percent is 'percent-unconfirmed', confirmOnly, after every candidate that states it; never a cheaper offer;
 *   - finding 422: the scent of a baby wipe is read from the candidate's names AND its catalogue attribute
 *     (rules.json variant.groups.baby-wipes._attr) - a stated other scent refuses;
 *   - finding 127: a bare count ("2 יח'") for a pack of a measure ("2 × 7.5 מטר") is 'size-unconfirmed', after every
 *     measured candidate; and a roll's width (rules.json variant.axes.<foil|wrap|baking paper>.width) refuses a stated
 *     other width only when the shopper's names state one.
 * Names are the chains' own, from the 19.11 catalogs of the receipts. The concepts' size units are pinned here (the
 * concept config belongs to another track); the rules are the live rules.json.
 */
const CONCEPTS = {
  'chocolate-bar-dark': { id: 'chocolate-bar-dark', sizeUnit: 'g' },
  'aluminum-foil': { id: 'aluminum-foil', sizeUnit: 'm' },
  'baby-wipes': { id: 'baby-wipes', sizeUnit: 'unit' },
};
_setConceptLookup((id) => CONCEPTS[id] ?? null);
test.after(() => _setConceptLookup(null));

const r = rules();
const g = (value, count = 1) => ({ value, unit: 'g', count });
const ml = (value, count = 1) => ({ value, unit: 'ml', count });
const m = (value, count = 1) => ({ value, unit: 'm', count });
const units = (count) => ({ value: 1, unit: 'unit', count });
const packsOf = (count, perPack) => ({ value: 1, unit: 'unit', count, perPack });
const product = (id, name, conceptId, category, size, more = {}) => ({ id, gtin: id, name, conceptId, category, size, unit: "יח'", isWeighted: false, aliases: [], privateLabelOf: null, brand: null, ...more });
const row = (p, price, name = p.name) => ({ storeItemId: `S_${p.id}`, gtin: p.gtin, code: p.gtin, name, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [] });
const listAt = (products, items, shopper, qty = 1) => {
  const mapping = new MappingEngine({ products, catalogs: { chain: { items } }, strictGtin: true });
  const args = { product: shopper, qty, chainId: 'chain', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: shopper.basePrice ?? null };
  const list = findSubstitutes(args);
  assert.equal(list[0]?.product.id, findSubstitute(args)?.product.id, 'the head of the list is the single offer');
  return list;
};
const ids = (list) => list.map((e) => e.product.id);
const judge = (p, c, more = {}, rs = r) => compatible({ product: p, candidate: c, requireSize: true, sizeUnit: CONCEPTS[p.conceptId]?.sizeUnit ?? null, purpose: 'missing', ...more }, rs);
const SNACKS = 'חטיפים וממתקים';
const HOME = 'ניקיון וטואלטיקה';
const BABY = 'תינוקות';

// --- 224: a stated percent ---------------------------------------------------------------------------------------

const pere = product('7290100854266', 'שוקולד פרה מריר 60% מוצקי קקאו - פרווה', 'chocolate-bar-dark', SNACKS, g(100), { brand: 'פרה', manufacturer: 'שטראוס גרופ', basePrice: 12.9 });
const elite = product('7290000170077', 'שוקולד פרה מריר 100 גרם בד"צ לל"ג', 'chocolate-bar-dark', SNACKS, g(100), { brand: 'עלית', manufacturer: 'שטראוס גרופ' });
const unconfirmed = { ok: true, caveats: ['percent-unconfirmed'], confirmOnly: true };

test('percent.unconfirmed is read from rules.json: the cocoa concepts, nothing in the fat departments', () => {
  for (const id of ['chocolate-bar-dark', 'chocolate-bar-milk', 'chocolate-chips-baking']) assert.ok(r.percentUnconfirmed.has(id), id);
  assert.equal(r.percentUnconfirmed.has('cottage-5'), false);
  // an engine config without the block compiles to nothing: an unknown percent passes, as before
  const raw = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
  delete raw.percent.unconfirmed;
  assert.deepEqual(judge(pere, elite, {}, compileRules(raw)), { ok: true });
});

test('224: a dark bar whose names state no cocoa share is offered percent-unconfirmed, confirmOnly - since 6.12.2026 as a cheaper offer too', () => {
  assert.deepEqual(judge(pere, elite, { candidateName: 'שוקולד פרה מריר', referencePrice: 12.9, candidatePrice: 9.9 }), unconfirmed);
  // a cheaper offer too since 6.12.2026 (Naor, QA's stand-in audit: "לאישור בלבד"), confirm-only with the caveat
  assert.deepEqual(judge(pere, elite, { purpose: 'cheaper', referencePrice: 12.9, candidatePrice: 9.9 }), { ok: true, caveats: ['percent-unconfirmed'], confirmOnly: true });
  // the same share stated in the chain's name is the same product
  assert.deepEqual(judge(pere, elite, { candidateName: 'שוקולד מריר 60% 100ג' }), { ok: true });
  // another stated share is refused, as everywhere outside the fat departments
  assert.equal(judge(pere, { ...elite, name: 'שוקולד מריר 70% 100 גרם' }).reason, 'percent');
  // since 6.12.2026 in either direction: a bar that states no share takes a 60% one only confirm-only
  assert.deepEqual(judge({ ...elite, brand: 'פרה' }, { ...pere, id: 'x' }), { ok: true, caveats: ['percent-unconfirmed'], confirmOnly: true });
  // never across a family, and no other softening with it: another flavour that the names state is refused
  assert.equal(judge(pere, { ...elite, conceptId: 'chocolate-bar-milk' }, { sameSizeUnit: true }).reason, 'percent');
  assert.equal(judge(pere, { ...elite, brand: 'פרה', name: 'שוקולד מריר בטעם תפוז 100 גרם' }).reason, 'variant');
});

test('224: outside percent.unconfirmed an unknown percent still passes, and the fat departments keep ruling 10', () => {
  const beer = product('1', 'בירה גולדסטאר 4.9% 330 מ"ל', 'beer', 'משקאות', ml(330), { brand: 'גולדסטאר' });
  assert.deepEqual(compatible({ product: beer, candidate: product('2', 'בירה מכבי 330 מ"ל', 'beer', 'משקאות', ml(330)), requireSize: true, sizeUnit: 'ml', purpose: 'missing' }), { ok: true });
  const cottage = product('3', 'קוטג\' 5% 250 גרם', 'cottage-5', 'חלב וביצים', g(250), { brand: 'תנובה' });
  // a concept split by fat states its percent: another dairy concept's percent is the nearest-percent rule (ruling 10)
  assert.equal(compatible({ product: cottage, candidate: product('4', 'גבינה לבנה 250 גרם', 'cottage-5', 'חלב וביצים', g(250), { brand: 'תנובה' }), requireSize: true, sizeUnit: 'g', purpose: 'missing' }).ok, true, 'cottage-5 states 5% by its concept');
  assert.equal(compatible({ product: { ...cottage, conceptId: 'cottage-other' }, candidate: product('4', 'קוטג\' 250 גרם', 'cottage-other', 'חלב וביצים', g(250)), requireSize: true, sizeUnit: 'g', purpose: 'missing' }).caveats?.[0], 'percent-unconfirmed', 'a dairy candidate stating no fat is still refused'); // (6.12.2026, Naor ruling 4: a fat percent stated on one side only is percent-unconfirmed, confirm-only)
});

test('224: the list puts every bar that states the shopper\'s share before one that does not, whatever the price', () => {
  const stated = product('7296073747758', 'שוקולד מריר60% 100ג פפה', 'chocolate-bar-dark', SNACKS, g(100), { brand: 'פפה' });
  const list = listAt([pere, elite, stated], [row(elite, 9.9, 'שוקולד פרה מריר'), row(stated, 10.9)], pere);
  assert.deepEqual(ids(list), [stated.id, elite.id]);
  assert.equal(list[0].caveats, undefined);
  assert.deepEqual(list[1].caveats, ['percent-unconfirmed']);
  assert.equal(list[1].confirmOnly, true);
  // alone at the chain it is still offered - for the shopper to confirm
  const only = listAt([pere, elite], [row(elite, 9.9, 'שוקולד פרה מריר')], pere);
  assert.deepEqual(ids(only), [elite.id]);
  assert.equal(only[0].confirmOnly, true);
});

// --- 422: a stated scent ------------------------------------------------------------------------------------------

const sitter = product('7290111097041', 'מגבוני בייביסיטר מבושמים 60*8', 'baby-wipes', BABY, packsOf(8, 60), { brand: 'בייביסיטר', attrs: { scent: 'scented' } });
const huggies = product('7290000195773', 'רביעיית מגבון אלוורה ושקד האגיס 56 יחידות', 'baby-wipes', BABY, packsOf(4, 56), { brand: 'האגיס', attrs: { scent: 'unscented', flavour: ['אלוורה', 'שקד'] } });

test('422: rules.json names the attribute of the wipes\' kinds', () => {
  assert.equal(r.variantGroupAttr.get('baby-wipes'), 'scent');
  const raw = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
  raw.variant.groups['baby-wipes']._attr = 3;
  assert.throws(() => compileRules(raw), /_attr needs an attribute key/);
});

test('422: a candidate whose names say aloe but whose barcode another chain calls "ללא בישום" is not a scented wipe', () => {
  assert.equal(judge(sitter, huggies, { candidateName: 'מגבוני האגיס אלוורה 4*56', qty: 2 }).reason, 'variant');
  // nor an unscented one: the readings disagree, so it is no shopper's stated kind
  assert.equal(judge({ ...sitter, name: 'מגבוני בייביסיטר ללא בישום 60*8', attrs: { scent: 'unscented' } }, huggies, { candidateName: 'מגבוני האגיס אלוורה 4*56' }).reason, 'variant');
  // the attribute alone states the kind of a candidate whose names state none
  const plain = product('5', 'מגבוני האגיס 4*56', 'baby-wipes', BABY, packsOf(4, 56), { brand: 'האגיס' });
  assert.equal(judge(sitter, { ...plain, attrs: { scent: 'unscented' } }).reason, 'variant');
  assert.deepEqual(judge(sitter, { ...plain, name: 'מגבוני האגיס מבושמים 4*56', attrs: { scent: 'scented' } }), { ok: true, caveats: ['other-size'] });
  // a candidate whose names and attribute state nothing is judged as before (no kind against a stated kind)
  assert.equal(judge(sitter, plain).reason, judge(sitter, { ...plain, attrs: {} }).reason);
  // the shopper's side is not read from the attribute: a shopper whose names state no scent is judged as before
  const silent = { ...sitter, name: 'מגבוני בייביסיטר 60*8', attrs: { scent: 'scented' } };
  assert.deepEqual(judge(silent, { ...plain, attrs: { scent: 'unscented' } }), judge(silent, plain));
});

// --- 127: a stated measure, a stated width --------------------------------------------------------------------------

const xpo = product('7290019860440', '2 XPO רדיד אלומיניום 7.5מ', 'aluminum-foil', HOME, m(7.5, 2), { brand: 'אופל', basePrice: 14.9 });
const nicole = product('7290000197326', 'זוג רדיד אלומיניום קצר', 'aluminum-foil', HOME, units(2), { brand: 'ניקול' });
const ramiPair = product('7290108274356', 'נייר אלומניום 7.5 מטר זוגי', 'aluminum-foil', HOME, m(7.5, 2), { brand: 'רמי לוי' });

test('countOnlyMeasure: a bare count against a pack of a measure the counts compare', () => {
  assert.equal(countOnlyMeasure(m(7.5, 2), units(2)), true);
  assert.equal(countOnlyMeasure(g(150, 2), units(2)), true);
  assert.equal(countOnlyMeasure(m(7.5, 2), m(7.5, 2)), false);
  assert.equal(countOnlyMeasure(units(2), m(7.5, 2)), false, 'the shopper\'s count is the unknown side: not this rule');
  assert.equal(countOnlyMeasure(m(7.5), units(1)), false, 'no counts to compare: refused by the size rule itself');
  assert.equal(countOnlyMeasure(m(7.5, 2), packsOf(2, 10)), false, 'pieces per pack are no bare count');
  assert.equal(countOnlyMeasure(null, units(2)), false);
});

test('127: two rolls of unstated length for "2 × 7.5 מטר" are size-unconfirmed - never a cheaper offer, never a family stand-in', () => {
  assert.deepEqual(judge(xpo, nicole, { candidateName: 'ניקול רדיד אלומיניום' }), { ok: true, caveats: ['size-unconfirmed'] });
  assert.equal(judge(xpo, nicole, { purpose: 'cheaper' }).reason, 'size');
  assert.equal(judge(xpo, { ...nicole, conceptId: 'plastic-wrap' }, { sameSizeUnit: true }).ok, false);
  assert.deepEqual(judge(xpo, ramiPair), { ok: true }, 'a stated length is compared as before');
  // in a concept measured in grams or millilitres alike
  const twin = (name, size) => product('9', name, 'tuna-canned', 'שימורים', size, { brand: 'סטרקיסט' });
  assert.deepEqual(compatible({ product: twin('טונה 2*150 גרם', g(150, 2)), candidate: twin('טונה זוג', units(2)), requireSize: true, sizeUnit: 'g', purpose: 'missing' }), { ok: true, caveats: ['size-unconfirmed'] });
  // in a concept counted in pieces the count IS the measure: unchanged
  assert.deepEqual(compatible({ product: xpo, candidate: nicole, requireSize: true, sizeUnit: 'unit', purpose: 'missing' }), { ok: true });
  // the mirror - the shopper's bare count against a stated length - is unknown on the shopper's side: as before
  const g2 = (name, size) => product('8', name, 'tuna-canned', 'שימורים', size, { brand: 'סטרקיסט' });
  assert.deepEqual(compatible({ product: g2('טונה זוג', units(2)), candidate: g2('טונה 2*150 גרם', g(150, 2)), requireSize: true, sizeUnit: 'g', purpose: 'missing' }), { ok: true });
});

test('127: the list ranks every measured foil before a bare count, whatever the price', () => {
  const sano = product('7290000295558', 'רדיד אלומיניום רוחב 30 ס"מ, 14 מיקרון - מארז זוג', 'aluminum-foil', HOME, m(7.5, 2), { brand: 'סנו' });
  const list = listAt([xpo, nicole, sano], [row(nicole, 9.9, 'ניקול רדיד אלומיניום'), row(sano, 11, 'צמד רדיד אלומיניום ק')], xpo);
  assert.deepEqual(ids(list), [sano.id, nicole.id]);
  assert.deepEqual(list[1].caveats, ['size-unconfirmed']);
});

test('127: a roll\'s width refuses a stated other width only when the shopper\'s names state one', () => {
  const wide = product('7290109060538', 'זוג רדיד אלומיניום רוחב 45 ס"מ', 'aluminum-foil', HOME, m(7.5, 2), { brand: 'ניקול' });
  const narrow = product('7290011877088', 'צמד רדידי אלומיניום 18 מיקרון, 0.30*7.5 מטר', 'aluminum-foil', HOME, m(7.5, 2), { brand: 'סנו' });
  // the receipt's foil states no width: unknown on the shopper's side, every width passes (so width moves nothing on 127)
  assert.deepEqual(judge(xpo, wide), { ok: true });
  assert.deepEqual(judge(xpo, narrow), { ok: true });
  // a shopper's 30 cm roll: a 45 cm one is refused, a 0.30*7.5 one is the same width, one that states none is assumed
  const xpo30 = { ...xpo, name: '2 XPOרדיד אלומי30סמ*7.5מ' };
  assert.equal(judge(xpo30, wide).reason, 'variant');
  assert.deepEqual(judge(xpo30, narrow), { ok: true });
  assert.deepEqual(judge(xpo30, ramiPair), { ok: true, assumed: true });
  assert.equal(judge(xpo30, ramiPair, { purpose: 'cheaper' }).reason, 'variant', 'never the same for less');
  // a sheet's two dimensions and a length in metres are no width
  assert.deepEqual(judge({ ...xpo, name: 'רדיד אלומיניום עלמה 30*30 ס"מ' }, wide), { ok: true });
  assert.deepEqual(judge({ ...xpo, name: 'רדיד אלומניום רחב 30 מטר' }, wide), { ok: true });
});
