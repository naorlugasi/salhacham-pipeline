import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MappingEngine } from '../src/catalog/mapping.js';
import { normalizeText } from '../src/catalog/matching.js';
import { compareCart, LINE_STATUS } from '../src/pricing/compare.js';
import { findSubstitute, findSubstitutes, _setConceptLookup, _setFamilyTree } from '../src/pricing/substitutes.js';
import { compatible, conceptPolicy, autoApplies, variantSignature, rules, RULES_FILE } from '../src/pricing/substituteRules.js';

/**
 * Owner ruling 11 of the receipt audit (Naor, 27.11.2026, said directly to the orchestrator; receipt-audit-2026-11-20/
 * phase2, step r7-en-ruling11-16-policies): panty liners and sanitary pads get the policy of wine and coffee capsules
 * (ruling 7). A stand-in is offered only of the exact same kind, the shopper confirms it, and it is never added to the
 * chain's total by itself. rules.json `confirmOnly` lists both concepts (the file keeps them at conceptPolicy 'none', so
 * an engine that predates the key still offers nothing). Tampons are not covered: the ruling names liners and pads.
 *
 * The kind: variant.groups (exclusive, first match wins). Liners: incontinence, teen, the shape (thong / long / large,
 * with the scent read inside it), then unscented / scented; pads: incontinence, postpartum, teen, night, long. A pad is
 * also read on three axes (variant.axes.sanitary-pads, 28.11.2026): absorbency, thickness and the size of a sized pad. The pack count is the size
 * class (rulings 2 and 3, already implemented). Names are the chains' own, from the 19.11 snapshot (R5 line 39/40,
 * 'מגן תחתון כותנה קוטקס 52 יח'); the rules are the live rules.json, the concepts' size unit is pinned here.
 */

const raw = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
const UNITS = { 'panty-liners': 'unit', 'sanitary-pads': 'unit', tampons: 'unit', 't-plain-wipes': 'unit' };
const TREE = ['panty-liners', 'sanitary-pads', 'tampons'].map((conceptId) => ({ conceptId, family: { id: 'feminine-care', name: 'היגיינה נשית' }, category: 'ניקיון וטואלטיקה' }));
_setConceptLookup((id) => (id in UNITS ? { id, sizeUnit: UNITS[id] } : null));
_setFamilyTree(TREE);
test.after(() => { _setConceptLookup(null); _setFamilyTree(null); });

const units = (count) => ({ value: 1, unit: 'unit', count });
const CARE = 'ניקיון וטואלטיקה';
const liner = (name, count, brand = null) => ({ name, brand, conceptId: 'panty-liners', category: CARE, isWeighted: false, size: units(count) });
const pad = (name, count, brand = null) => ({ name, brand, conceptId: 'sanitary-pads', category: CARE, isWeighted: false, size: units(count) });
const missing = (product, candidate) => compatible({ product, candidate, requireSize: true, sizeUnit: 'unit', purpose: 'missing', qty: 1 });
const kind = (name, conceptId) => variantSignature(name, rules(), conceptId).find((w) => w.startsWith('kind:'))?.slice(5) ?? null;

test('ruling 11: liners and pads are confirmOnly, kept at "none" in the file; tampons stay "none"', () => {
  const r = rules();
  for (const id of ['panty-liners', 'sanitary-pads']) {
    assert.equal(raw.confirmOnly[id], true, id);
    assert.equal(raw.conceptPolicy[id], 'none', `${id}: an older engine must offer nothing`);
    assert.equal(conceptPolicy(id, r), 'confirm', id);
    assert.equal(autoApplies(id, r), false, `${id}: never filled in on its own`);
  }
  assert.equal(conceptPolicy('tampons', r), 'none', 'tampons are not named by the ruling');
  // wine and capsules (ruling 7) are where they were
  for (const id of ['wine-red', 'wine-white', 'wine-rose', 'coffee-capsules']) assert.equal(conceptPolicy(id, r), 'confirm', id);
});

test('ruling 11: the kind of a liner - incontinence, the shape with its scent, then the scent', () => {
  for (const [name, k] of [
    ['מ. תחתון קוטקס כותנה 52 יחידות', null],
    ['קוטקס מגן תחתון 52 יח', null],
    ['מגן תחתון לבריחת שתן אורגניק 24 יחידות', 'incontinence'],
    ['מגן תחתון קרפרי רגיל טנגה לבן 56 יח', 'tanga'],
    ['מגן תחתון חוטיני אורגניק 24 יח', 'tanga'],
    ['קרפרי מגן תחתון כותון טנגה מבושם 56 יח', 'tanga-scented'],
    ['אולוויז מגן תחתון לונג 52 יחידות', 'long'],
    ['מגן תחתון אורגניק ארוך במיוחד 20 יח', 'long'],
    ['מגן תחתון קרפרי מקסי לונג רגיל 40 יח', 'long'],
    ['אולוויז מגן תחתון עם ניחוח מגה פק לונג פלוס', 'long-scented'],
    ['אולוויז מגני תחתון לונג 0% בישום 64יח', 'long-unscented'],
    ['קרפרי מגן תחתון עם תמצית כותנה ללא ריח S/M', 'unscented'],
    ['מגן תחתון כותון מבושם 56 יח', 'scented'],
  ]) assert.equal(kind(name, 'panty-liners'), k, `${name} -> ${k}`);
});

test('ruling 11: the kind of a pad - night before long, incontinence before both', () => {
  for (const [name, k] of [
    ['תחבושות אולוויז פלטינום דואו נורמל 24 יח', null],
    ['תחבושות אולוויז פלטינום לונג 20 יח', 'long'],
    ['טופ פד סופגנית מקסי לונג 20 יח', 'long'],
    ['תחבושות אולוויז פלטינום לילה 8 יח', 'night'],
    ['תחבושות היגייניות ללילה Maxi Comfort', 'night'],
    ['אולוויז דיסקריט סינגל תחבושות לונג 10 יח', 'incontinence'],
    ['וניה תחבושות לאחר לידה 10 יחידות', 'postpartum'],
  ]) assert.equal(kind(name, 'sanitary-pads'), k, `${name} -> ${k}`);
});

test('ruling 11, R5 line 39: the regular Kotex cotton liner is offered regular liners of another brand or count, never a long, thong or scented one', () => {
  const kotex = liner('מ. תחתון קוטקס כותנה 52 יחידות', 52, 'קוטקס');
  for (const ok of [liner('קוטקס מגיני יום אקסטרא 52 יח', 52, 'קוטקס'), liner('קוטקס מגן תחתון 52 יח', 52, 'קוטקס'), liner('קוטקס מגן תחתון 60 יח', 60, 'קוטקס'), liner('מגן תחתון לילי 50 יחידות', 50), liner('מגן תחתון נורמל קוטקס 60 יחידות', 60, 'קוטקס')]) {
    assert.equal(missing(kotex, ok).ok, true, ok.name);
  }
  for (const no of [liner('אולוויז מגן תחתון לונג 52 יחידות', 52, 'אולוויז'), liner('מגן תחתון קרפרי רגיל טנגה לבן 56 יח', 56), liner('מגן תחתון חוטיני אורגניק 24 יח', 24), liner('מגן תחתון כותון מבושם 56 יח', 56), liner('מגן תחתון לבריחת שתן אורגניק 24 יחידות', 24)]) {
    assert.equal(missing(kotex, no).reason, 'variant', no.name);
  }
  // and the other way: a long or thong shopper is never offered the regular one
  assert.equal(missing(liner('אולוויז מגן תחתון לונג 52 יחידות', 52, 'אולוויז'), kotex).reason, 'variant');
  assert.equal(missing(liner('מגן תחתון קרפרי רגיל טנגה לבן 56 יח', 56), kotex).reason, 'variant');
  // two long liners of the same scent stand in; a scented long is not an unscented long
  assert.equal(missing(liner('אולוויז מגן תחתון לונג 52 יחידות', 52), liner('מגן תחתון ארוך נטורל לילי 52 יחידות', 52)).ok, true);
  assert.equal(missing(liner('אולוויז מגני תחתון לונג 0% בישום 64יח', 64), liner('אולוויז מגן תחתון עם ניחוח מגה פק לונג פלוס', 58)).reason, 'variant');
});

test('ruling 11: a long pad is not a normal one, a night pad not a long one', () => {
  const long = pad('תחבושות אולוויז פלטינום לונג 20 יח', 20, 'אולוויז');
  assert.equal(missing(long, pad('תחבושות אולוויז קוואטרו פלטינום לונג 40 יח', 40, 'אולוויז')).ok, true);
  assert.equal(missing(long, pad('תחבושות אולוויז פלטינום דואו נורמל 24 יח', 24, 'אולוויז')).reason, 'variant');
  assert.equal(missing(pad('תחבושות אולוויז פלטינום דואו נורמל 24 יח', 24), long).reason, 'variant');
  assert.equal(missing(long, pad('תחבושות אולוויז פלטינום לילה 8 יח', 8, 'אולוויז')).reason, 'variant');
});

// 28.11.2026, review of step r7-en-ruling11-16-policies: "exact same kind" is also what a pad is sold by - its absorbency,
// its thickness, a teen pad, a large liner. A thick normal Always pad used to take ultra-thin, super, super plus, extra,
// mini and teen pads with no caveat; a normal liner took a large one.
// (the axis value a name states, read as compatible() reads it: from the normalized name, first value that matches)
const axis = (name, conceptId, id) => {
  const a = rules().variantAxesByConcept.get(conceptId)?.find((x) => x.id === id);
  const text = normalizeText(name);
  return a?.values.find((v) => v.res.some((re) => re.test(text)))?.id ?? null;
};

test('ruling 11 (28.11): a pad is read on absorbency, thickness and size; Maxi is thickness, not length', () => {
  for (const [name, absorbency, thickness] of [
    ['תחבושות אולוויז עבה נורמל 16 יחידות', 'normal', 'thick'],
    ['+אולטרא תחבושות', null, 'thin'],
    ['קוסמאה תחבושות סופר - 16 יח', 'super', null],
    ['תחבושות סופר פלוס עם כנפיים קוטקס 22יחידות', 'super-plus', null],
    ['תחבושות עם כנפיים נורמל פלוס קוטקס 28 יחידות', 'normal-plus', null],
    ['דיפנד תחבושות אקסטרה 10 יח', 'extra', null],
    ['תחבושות דיפנד מיני אקטיב לנשים 14 יח', 'mini', null],
    ['תחבושת אקסטרה סופר אורגני 10 יחידות', 'super', null],
    ['תחבושות דקות 02 לזרימה רגילה אורגניק', 'normal', 'thin'],
    ['תחבושות דקות 03 לזרימה מוגברת אורגניק', 'super', 'thin'],
    ['תחבושות היגייניות אולוויז מקסי עבה לילה', null, 'thick'],
    ['תחבושות אולוויז פלטינום דואו נורמל 24 יח', 'normal', null],
  ]) {
    assert.equal(axis(name, 'sanitary-pads', 'absorbency'), absorbency, `${name}: absorbency`);
    assert.equal(axis(name, 'sanitary-pads', 'thickness'), thickness, `${name}: thickness`);
  }
  assert.equal(axis('תחבושות כותנה עם אניון אקסטרה לארג', 'sanitary-pads', 'size'), 'extra-large');
  assert.equal(axis('תחבושות כותנה עם אניון אקסטרה לארג', 'sanitary-pads', 'absorbency'), null, 'extra large is a size, not the extra absorbency');
  assert.equal(axis('תחבושות כותנה עם אניון לארג', 'sanitary-pads', 'size'), 'large');
  // Maxi on a pad is thick: a "מקסי נורמל" pad is not a long one
  assert.equal(kind('תחבושות מקסי נורמל 16 יח', 'sanitary-pads'), null);
  assert.equal(kind('טופ פד סופגנית מקסי לונג 20 יח', 'sanitary-pads'), 'long');
  assert.equal(kind('קוטקס תחבושות יאנג 20 יח', 'sanitary-pads'), 'teen');
  assert.equal(kind('תחבושות לנערות אולטר', 'sanitary-pads'), 'teen');
});

test('ruling 11 (28.11): a thick normal pad takes only a thick normal pad; another absorbency or thickness is refused', () => {
  const thickNormal = pad('תחבושות אולוויז עבה נורמל 16 יחידות', 16, 'אולוויז');
  for (const no of [
    pad('+אולטרא תחבושות', 14), pad('קוסמאה תחבושות סופר - 16 יח', 16), pad('תחבושות סופר פלוס עם כנפיים קוטקס 22יחידות', 22),
    pad('תחבושות טופ פד אקסטרה', 20), pad('תחבושות דיפנד מיני אקטיב לנשים 14 יח', 14), pad('קוטקס תחבושות יאנג 20 יח', 20),
    pad('תחבושות נורמל', 16), // thickness unknown on the candidate's side
    pad('תחבושות קוטקס אולטרה נורמל 16 יח', 16),
  ]) assert.equal(missing(thickNormal, no).reason, 'variant', no.name);
  assert.equal(missing(thickNormal, pad('תחבושות קוטקס עבות נורמל 18 יח', 18)).ok, true, 'thick and normal: the same kind');
  // an extra pad takes an extra one, not normal, super or mini
  const extra = pad('דיפנד תחבושות אקסטרה 10 יח', 10, 'דיפנד');
  assert.equal(missing(extra, pad('תחבושות טופ פד אקסטרה', 10)).ok, true);
  for (const no of [pad('דיפנד תחבושות נורמל 12 יח', 12), pad('דיפנד תחבושות סופר 8 יח', 8), pad('תחבושות דיפנד מיני אקטיב לנשים 14 יח', 14)]) assert.equal(missing(extra, no).reason, 'variant', no.name);
  // two normal pads of another brand and count still stand in; normal is not normal plus (spelled out)
  const normal = pad('תחבושות קוטקס נורמל עם כנפיים 26 יחידות', 26, 'קוטקס');
  assert.equal(missing(normal, pad('קוטקס תחבושת נורמל 24 יח', 24)).ok, true);
  assert.equal(missing(normal, pad('תחבושות אולוויז פלטינום דואו נורמל 24 יח', 24)).ok, true);
  assert.equal(missing(normal, pad('תחבושות עם כנפיים נורמל פלוס קוטקס 28 יחידות', 28)).reason, 'variant');
  // a pad whose name states no absorbency is unknown, and unknown passes on the shopper's side only
  assert.equal(missing(pad('תחבושות טופ פד 18 יח', 18), normal).ok, true);
  assert.equal(missing(normal, pad('תחבושות טופ פד 18 יח', 18)).reason, 'variant');
});

test('ruling 11 (28.11): a large liner and a teen liner are kinds; English scent words are read', () => {
  for (const [name, k] of [
    ["מגן תחתון MP אולוויז פרו פרש לארג' 60 יח", 'large'],
    ['מגן תחתון אולוויז L 48', 'large'],
    ['אולוויז מגן תחתון עם ניחוח מגה פק לארג', 'large-scented'],
    ["קרפרי מגן תחתון פלוס לארג' ללא בישום", 'large-unscented'],
    ['מגן תחתון קוטקס יאנג', 'teen'],
    ['קוסמאה מגני תחתון נורמל נושמים fragrance free', 'unscented'],
    ['קוסמאה מגני תחתון נורמל fresh fragrance', 'scented'],
    ['קרפרי מגן תחתון עם תמצית כותנה ללא ריח S/M', 'unscented'],
    ['קוטקס מגיני יום אקסטרא 52 יח', null],
  ]) assert.equal(kind(name, 'panty-liners'), k, `${name} -> ${k}`);
  const normal = liner('מגן תחתון נורמל קוטקס 60 יחידות', 60, 'קוטקס');
  const large = liner("מגן תחתון MP אולוויז פרש לארג' 64 יח", 64, 'אולוויז');
  assert.equal(missing(normal, large).reason, 'variant');
  assert.equal(missing(large, normal).reason, 'variant');
  assert.equal(missing(large, liner("מגן תחתון MP אולוויז פרו פרש לארג' 60 יח", 60)).ok, true);
  assert.equal(missing(normal, liner('מגן תחתון קוטקס יאנג', 58)).reason, 'variant');
  assert.equal(missing(normal, liner('קוסמאה מגני תחתון נורמל fresh fragrance', 58)).reason, 'variant');
});

// --- the engine: offered for a missing line only, never applied, never a cheaper offer, never from the family ------

let gtin = 7100000011001;
const product = (o) => ({ unit: "יח'", isWeighted: false, aliases: [], privateLabelOf: null, basePrice: 20, brand: null, gtin: String(gtin++), category: CARE, ...o });
const row = (p, price) => ({ storeItemId: `S_${p.id}`, gtin: p.gtin, code: p.gtin, name: p.name, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [] });
const P = {
  kotex: product({ id: 'kotex-cotton-52', name: 'מ. תחתון קוטקס כותנה 52 יחידות', conceptId: 'panty-liners', brand: 'קוטקס', size: units(52) }),
  lilly: product({ id: 'lilly-50', name: 'מגן תחתון לילי 50 יחידות', conceptId: 'panty-liners', brand: 'לילי', size: units(50) }),
  long: product({ id: 'always-long-52', name: 'אולוויז מגן תחתון לונג 52 יחידות', conceptId: 'panty-liners', brand: 'אולוויז', size: units(52) }),
  pad: product({ id: 'pad-normal-24', name: 'תחבושות אולוויז פלטינום דואו נורמל 24 יח', conceptId: 'sanitary-pads', brand: 'אולוויז', size: units(24) }),
  pad2: product({ id: 'pad-normal-26', name: 'תחבושות קוטקס נורמל עם כנפיים 26 יחידות', conceptId: 'sanitary-pads', brand: 'קוטקס', size: units(26) }),
  tampon: product({ id: 'tampon-16', name: 'טמפונים נורמל 16 יח', conceptId: 'tampons', size: units(16) }),
  tampon2: product({ id: 'tampon-32', name: 'טמפונים נורמל 32 יח', conceptId: 'tampons', size: units(32) }),
  // a concept no rule names (policy 'full'): its offer carries no confirmOnly
  plain: product({ id: 'plain-20', name: 'מגבונים לבדיקה 20 יח', conceptId: 't-plain-wipes', size: units(20) }),
  plain2: product({ id: 'plain-20b', name: 'מגבונים לבדיקה אחרים 20 יח', conceptId: 't-plain-wipes', size: units(20) }),
};
const mappingOf = (items) => new MappingEngine({ products: Object.values(P), catalogs: { chainW: { items } }, strictGtin: true });
const chains = [{ id: 'chainW', name: 'W', branches: [{ id: 'w1', name: 'Branch', city: 'תל אביב' }] }];
const lineAt = (mapping, p, apply) => compareCart({ cart: { lines: [{ productId: p.id, qty: 1 }] }, chains, mapping, substitutes: { policy: 'cheapest', apply } }).rows.find((r) => r.chainId === 'chainW').lines[0];

test('ruling 11: a missing liner line is offered the same kind, and stays missing under apply "auto" as under "ask"', () => {
  const mapping = mappingOf([row(P.lilly, 10.9), row(P.long, 8.9), row(P.pad, 12.9)]);
  const args = { product: P.kotex, qty: 1, chainId: 'chainW', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: 16.9 };
  assert.deepEqual(findSubstitutes(args).map((e) => e.product.id), ['lilly-50'], 'the regular liner only - not the cheaper long one, not a pad');
  assert.equal(findSubstitute({ ...args, scope: 'family' }), null, 'nothing from the family');
  for (const apply of ['ask', 'auto']) {
    const line = lineAt(mapping, P.kotex, apply);
    assert.equal(line.status, LINE_STATUS.MISSING, `apply ${apply}: never filled in on its own`);
    assert.equal(line.lineTotal, 0, `apply ${apply}: never added to the chain total`);
    assert.equal(line.alternative?.productId, 'lilly-50', `apply ${apply}: offered for the shopper to confirm`);
    // the additive field that tells a client so (the take-all button leaves it out), on every entry
    assert.equal(line.alternative.confirmOnly, true);
    assert.ok(line.alternatives.length > 0 && line.alternatives.every((a) => a.confirmOnly === true));
  }
  // the shopper's own choice is what confirms it
  const chosen = compareCart({ cart: { lines: [{ productId: P.kotex.id, qty: 1, substituteProductId: P.lilly.id }] }, chains, mapping, substitutes: { policy: 'cheapest', apply: 'ask' } }).rows[0].lines[0];
  assert.equal(chosen.status, LINE_STATUS.SUBSTITUTED);
  assert.equal(chosen.lineTotal, 10.9);
});

test('ruling 11: a liner or pad the chain sells gets no cheaper offer of another one', () => {
  const mapping = mappingOf([row(P.kotex, 16.9), row(P.lilly, 10.9), row(P.pad, 19.9), row(P.pad2, 11.9)]);
  assert.equal(findSubstitute({ product: P.kotex, qty: 1, chainId: 'chainW', mapping, policy: 'cheapest', purpose: 'cheaper', referencePrice: 16.9 }), null);
  assert.equal(findSubstitute({ product: P.pad, qty: 1, chainId: 'chainW', mapping, policy: 'cheapest', purpose: 'cheaper', referencePrice: 19.9 }), null);
  const line = lineAt(mapping, P.kotex, 'auto');
  assert.equal(line.lineTotal, 16.9);
  assert.equal(line.alternative, null);
});

test('ruling 11: a missing pad is offered the same kind, never applied; tampons are still offered nothing', () => {
  const mapping = mappingOf([row(P.pad2, 13.9), row(P.tampon2, 19.9)]);
  const line = lineAt(mapping, P.pad, 'auto');
  assert.equal(line.status, LINE_STATUS.MISSING);
  assert.equal(line.alternative?.productId, 'pad-normal-26');
  assert.equal(line.alternative.confirmOnly, true);
  assert.deepEqual(findSubstitutes({ product: P.tampon, qty: 1, chainId: 'chainW', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: 15 }), []);
  assert.equal(lineAt(mapping, P.tampon, 'auto').alternative, null);
});

test('the confirmOnly field is on the offers of a confirmOnly concept only', () => {
  const mapping = mappingOf([row(P.plain2, 15.9)]);
  const line = lineAt(mapping, P.plain, 'ask');
  assert.equal(line.alternative?.productId, 'plain-20b');
  assert.equal('confirmOnly' in line.alternative, false);
  assert.equal(lineAt(mapping, P.plain, 'auto').status, LINE_STATUS.SUBSTITUTED, 'an ordinary same-kind stand-in is still applied under auto');
});
