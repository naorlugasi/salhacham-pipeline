import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MappingEngine } from '../src/catalog/mapping.js';
import { compareCart, LINE_STATUS } from '../src/pricing/compare.js';
import { findSubstitute, findSubstitutes, _setConceptLookup, _setFamilyTree } from '../src/pricing/substitutes.js';
import { compatible, compileRules, conceptPolicy, autoApplies, variantSignature, rules, _setRules, RULES_FILE } from '../src/pricing/substituteRules.js';

/**
 * Ruling 7 of the receipt audit (Naor, 22.11.2026, "כן, כולן"; receipt-audit-2026-11-20/phase2, step
 * r2-en-policy-wine-capsules): wine and coffee capsules leave conceptPolicy 'none'. A stand-in must be the same
 * kind exactly - wine: colour (the concept), sweetness and type; capsules: machine system, and decaf against
 * regular - and it is always an offer the shopper confirms, never filled in on its own under any apply mode.
 *
 * rules.json `confirmOnly` compiles such a concept to the policy 'confirm' (the file keeps it at 'none', so an engine
 * that predates the key offers nothing). Names are the chains' and the catalogue's own, from the 19.11 snapshot; the
 * kind and compatibility tests read the live rules.json, the engine tests pin a small config through the seams.
 */

// --- the config ------------------------------------------------------------------------------------------------

const raw = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
const BASE = { families: {}, conceptPolicy: {}, form: {}, diet: {}, required: {}, variant: { words: ['וניל'] }, priceBand: 2, sizeTolerance: 0.25 };

test('confirmOnly compiles to the policy "confirm", only over a concept the file keeps at "none"', () => {
  const r = compileRules({ ...BASE, conceptPolicy: { 'wine-red': 'none', arak: 'none' }, confirmOnly: { _doc: 'x', 'wine-red': true } });
  assert.equal(conceptPolicy('wine-red', r), 'confirm');
  assert.equal(conceptPolicy('arak', r), 'none', 'a none concept not listed stays none');
  assert.equal(conceptPolicy('milk-3', r), 'full');
  // an engine that predates the key must offer nothing for it: a confirmOnly concept left at full or missingOnly is refused
  assert.throws(() => compileRules({ ...BASE, confirmOnly: { 'wine-red': true } }), /needs conceptPolicy "none"/);
  assert.throws(() => compileRules({ ...BASE, conceptPolicy: { 'wine-red': 'missingOnly' }, confirmOnly: { 'wine-red': true } }), /needs conceptPolicy "none"/);
  assert.throws(() => compileRules({ ...BASE, conceptPolicy: { 'wine-red': 'none' }, confirmOnly: { 'wine-red': 'yes' } }), /\(true\)/);
  // 'confirm' is not a value the file may write itself
  assert.throws(() => compileRules({ ...BASE, conceptPolicy: { 'wine-red': 'confirm' } }), /conceptPolicy\.wine-red/);
});

test('autoApplies: false for a confirmOnly concept only', () => {
  const r = compileRules({ ...BASE, conceptPolicy: { 'wine-red': 'none', 'coffee-capsules': 'none', cookies: 'missingOnly' }, confirmOnly: { 'wine-red': true, 'coffee-capsules': true } });
  assert.equal(autoApplies('wine-red', r), false);
  assert.equal(autoApplies('coffee-capsules', r), false);
  assert.equal(autoApplies('cookies', r), true);
  assert.equal(autoApplies('milk-3', r), true);
  assert.equal(autoApplies(null, r), true);
});

test('an axis may refuse an unknown shopper too (_shopperUnknown), never more loosely than its candidate side', () => {
  const axes = (system) => ({ ...BASE, variant: { words: [], axes: { caps: { system } } } });
  assert.throws(() => compileRules(axes({ _shopperUnknown: 'maybe', a: ['אאא'] })), /_shopperUnknown = "maybe"/);
  assert.throws(() => compileRules(axes({ _shopperUnknown: 'refuse', _unknown: 'pass', a: ['אאא'] })), /refuses an unknown shopper but lets an unknown candidate pass/);
  const r = compileRules(axes({ _shopperUnknown: 'refuse', a: ['אאא'], b: ['בבב'] }));
  const p = (name) => ({ name, conceptId: 'caps', category: 'משקאות', isWeighted: false, size: null });
  const judge = (a, b) => compatible({ product: p(a), candidate: p(b), requireSize: false, purpose: 'missing' }, r);
  assert.equal(judge('קפסולה אאא', 'קפסולה אאא').ok, true);
  assert.equal(judge('קפסולה אאא', 'קפסולה בבב').ok, false);
  assert.equal(judge('קפסולה אאא', 'קפסולה').ok, false, 'unknown on the candidate side: refused');
  assert.equal(judge('קפסולה', 'קפסולה אאא').ok, false, 'unknown on the shopper side: refused as well');
  assert.equal(judge('קפסולה', 'קפסולה').ok, false, 'two unknowns are no match');
});

test('rules.json: wine and capsules are confirmOnly and kept at "none" in the file; arak, cider and the rest of the personal-care list are untouched', () => {
  const r = rules();
  for (const id of ['wine-red', 'wine-white', 'wine-rose', 'coffee-capsules']) {
    assert.equal(raw.confirmOnly[id], true, id);
    assert.equal(raw.conceptPolicy[id], 'none', `${id}: an older engine must offer nothing`);
    assert.equal(conceptPolicy(id, r), 'confirm', id);
  }
  // (panty liners and sanitary pads joined confirmOnly on 27.11.2026, owner ruling 11: substitutes-ruling11-liners-pads-2711.test.js)
  for (const id of ['arak', 'cider', 'tampons', 'perfume']) assert.equal(conceptPolicy(id, r), 'none', id); // (baby-formula: none + confirmOnly since 6.12.2026, Naor ruling 7)
  // (diapers: none + confirmOnly since 6.12.2026, Naor - another line, confirm-only)
  assert.equal(conceptPolicy('diapers', r), 'confirm');
  assert.equal(raw.families.wine.substitutes, false, 'the wine family stays switched off');
});

// --- the kinds, on the live rules --------------------------------------------------------------------------------

const kind = (name, conceptId) => variantSignature(name, rules(), conceptId).find((w) => w.startsWith('kind:'))?.slice(5) ?? null;
const kinds = (conceptId, table) => { for (const [name, k] of table) assert.equal(kind(name, conceptId), k, `${conceptId}: ${name} -> ${k}`); };

test('wine: type and sweetness are kinds read before the grape; dry is the plain wine', () => {
  kinds('wine-white', [
    ['יין סגל לבן חצי יבש', 'semi-dry'],
    ['וינו לבן חצי יבש 750 מ"ל', 'semi-dry'],
    ['יין לבן יבש סגל', null],
    ['שבא גוורצטרמינר יין לבן חצי יבש בנימינה', 'semi-dry'],
    ['ארנסט לודוויג גוורצטרמינר 750 מל', 'gewurztraminer'],
    ['גאטו נגרו סובניון בלאן 750 מ"ל', 'sauvignon-blanc'],
    ['אלמנטס סוביניון בלאן 750 מ"ל', 'sauvignon-blanc'],
    ['יין לבן חצי מתוק אלז', 'semi-sweet'],
    ['גן עדן יין מתוק לבן 750 מל', 'sweet'],
    ['דלתון כנען מוסקאטו750מ"ל', 'dessert'],
    ['יין לבן מוסקטו מתוק 750 מל יקב טפרברג', 'dessert'],
    ['יין תבור מוסקטו לבן 750 מ"ל', 'dessert'],
    ['שבא גוורצטרמינר בציר מאוחר יין לבן מתוק בנימינה', 'dessert'],
    ['יין סנגריה לבן פניאס', 'cooler'],
    ['משקה מבוסס יין לבן מתוק מוגז', 'cooler'],
    ['יין פורטה 6 לבן 750 מ"ל', null],
  ]);
  kinds('wine-red', [
    ['יין אדום חצי יבש 750מ"ל', 'semi-dry'],
    ['יין IMPRES קברנה סוביניון חצי יבש 750 מל', 'semi-dry'],
    ['יין אדום חצי מתוק קי', 'semi-sweet'],
    ['יין אחשני אדום חצי מ', 'semi-sweet'],
    ['יין אסטייט קברנה סמי חצי מתוק אדום 750 מל', 'semi-sweet'],
    ['יין אדום סמי סוויט 750 מל', 'semi-sweet'],
    ['יין אדום מתוק לקידוש סגל 750 מ"ל', 'sweet'],
    ['יין אדום ממותק פומפדיתא', 'sweet'],
    ['יין אדום נינוה מוסקט המבורג יקבי אפרת 750 מ"ל', 'dessert'],
    ['פיצולטו מרלו יין אדום יבש אורגני 750 מ"ל', 'merlot'],
    ['היוצר וירטואוזו שירז', 'shiraz'],
    ['יין פורטה 6 אדום 750 מ"ל', null],
    ['יין קונטי זקה - טרה פורטה, פרימיטיבו 750', null],
  ]);
  kinds('wine-rose', [
    ['ארץ יין רוזה חצי מתו', 'semi-sweet'],
    ['מתיאוס רוזה חצי יבש 750 מ"ל', 'semi-dry'],
    ['יין תבור מוסקטו רוזה 750 מ"ל', 'dessert'],
    ['למברוסקו ספומנטה רוזה 750 מל CORONA', 'sparkling'],
    ['יין רוזה מתוק מייבאך פורטוגיזר 750 מ', 'sweet'],
  ]);
});

test('capsules: decaf, Turkish coffee and a milk drink are kinds; strength and the word "espresso" are not', () => {
  kinds('coffee-capsules', [
    ['קפסולות קפה עלית נטול קפאין דרגת חוזק 09', 'decaf'],
    ['קפסולות קפה נטול עוצ', 'decaf'],
    ['קפסולות טורקי נספרסו 50 גרם', 'turkish'],
    ["קפסולות קפה ארומה קפוצ'ינו - 10 יחידות", 'milk-drink'],
    ['קפסולות שיבולת שועל למכונת אספרסו', 'milk-drink'],
    ['קפסולות אספרסו 11 למכונות נספרסו 50 גר', null],
    ['קפסולות קפה עלית עדין וקטיפתי דרגת חוזק 07', null],
  ]);
  // "קפה" and "אספרסו" are the concept's own base, not flavours that keep two capsules apart
  assert.deepEqual(variantSignature('קפסולות אספרסו 11 למכונות נספרסו 50 גר', rules(), 'coffee-capsules'), []);
  assert.deepEqual(variantSignature("קפסולות קפה תואמות נספרסו אולטימו 13 ל'אור 10 יחידות", rules(), 'coffee-capsules'), []);
  assert.deepEqual(variantSignature('קפסולות אספרסו בטעם וניל עלית 50 גרם', rules(), 'coffee-capsules'), ['וניל']);
});

// --- compatibility, on the live rules ----------------------------------------------------------------------------

const ml = (value) => ({ value, unit: 'ml', count: 1 });
const units = (count) => ({ value: 1, unit: 'unit', count });
const wine = (conceptId, name, brand = null, size = ml(750)) => ({ name, brand, conceptId, category: 'משקאות', isWeighted: false, size });
const capsule = (name, brand = null) => ({ name, brand, conceptId: 'coffee-capsules', category: 'משקאות', isWeighted: false, size: units(10) });
const missing = (product, candidate, sizeUnit = 'ml') => compatible({ product, candidate, requireSize: true, sizeUnit, purpose: 'missing' });

test('receipt R1 line 7: a semi-dry white is offered a semi-dry white of another brand, never the same brand\'s dry white', () => {
  const segal = wine('wine-white', 'יין סגל לבן חצי יבש', 'סגל');
  assert.equal(missing(segal, wine('wine-white', 'וינו לבן חצי יבש 750 מ"ל', 'כרמל')).ok, true, 'Carmel Vino semi-dry 750 ml (ruling 6: another brand, same kind)');
  assert.equal(missing(segal, wine('wine-white', 'יין לבן יבש סגל', 'סגל')).reason, 'variant', 'Segal dry white: another sweetness');
  assert.equal(missing(segal, wine('wine-white', 'יין לבן חצי מתוק אלזני ואלי 750 מ"ל')).ok, false, 'semi-sweet is not semi-dry');
  assert.equal(missing(segal, wine('wine-white', 'יין לבן מוסקטו מתוק 750 מל יקב טפרברג')).ok, false, 'a moscato is not a semi-dry white');
});

test('receipt R5 line 83: a Moscato is offered a Moscato, whatever else its name says about sweetness', () => {
  const canaan = wine('wine-white', 'דלתון כנען מוסקאטו750מ"ל', 'דלתון');
  assert.equal(missing(canaan, wine('wine-white', 'יין לבן מוסקטו מתוק 750 מל יקב טפרברג', 'טפרברג')).ok, true);
  assert.equal(missing(canaan, wine('wine-white', 'יין תבור מוסקטו לבן 750 מ"ל', 'תבור')).ok, true);
  assert.equal(missing(canaan, wine('wine-white', 'יין סגל לבן חצי יבש')).ok, false);
  assert.equal(missing(canaan, wine('wine-white', 'גן עדן יין מתוק לבן 750 מל')).ok, false, 'a sweet still white is not a moscato-style wine');
  assert.equal(missing(canaan, wine('wine-white', 'משקה מבוסס יין לבן מתוק מוגז')).ok, false, 'a wine cooler is not wine');
});

test('wine: a wine that states its sweetness is offered only a wine that states the same one; unstated is unknown on the candidate side', () => {
  // review of 27.11.2026: 191 of the 243 plain wines of the 19.11 snapshot state no sweetness, and some of them
  // are sweet kiddush wines (Carmel's "ישן נושן"), so a silent candidate is not "the plain dry wine".
  const dry = wine('wine-red', 'אולד טביליסי מוקוזאני יין אדום יבש 750 מ');
  const silent = wine('wine-red', 'יין אדום גליל 750 מל');
  assert.equal(missing(dry, silent).reason, 'variant', 'a candidate that states no sweetness is refused for a dry shopper');
  assert.equal(missing(wine('wine-red', 'סגל אדום יבש 750 מ"ל 2013', 'סגל'), wine('wine-red', 'יין היובל ישן נושן 750 מל יקבי כרמל', 'כרמל')).ok, false, 'a silent sweet kiddush wine never stands in for a dry red');
  assert.equal(missing(dry, wine('wine-red', 'יין סגל אדום יבש 750 מל', 'סגל')).ok, true, 'both state dry');
  assert.equal(missing(dry, wine('wine-red', 'ברקן יין אדום ברוט 750 מל')).ok, true, 'brut states dry');
  assert.equal(missing(silent, dry).ok, true, 'a shopper that states nothing: unknown passes on the shopper side');
  assert.equal(missing(silent, wine('wine-red', 'יין אדום מתוק גליל 750 מ"ל')).ok, false, 'but never a wine that states sweet');
  assert.equal(missing(dry, wine('wine-red', 'יין אדום מתוק גליל 750 מ"ל')).ok, false);
  assert.equal(missing(wine('wine-red', 'יין אדום מתוק גליל 750 מ"ל'), dry).ok, false);
  assert.equal(missing(dry, wine('wine-red', 'יין אדום חצי יבש 750מ"ל')).ok, false);
  assert.equal(missing(wine('wine-red', 'יין אדום חצי יבש 750מ"ל'), wine('wine-red', 'יין אדום חצי יבש כרמל 750 מל')).ok, true, 'semi-dry is read before dry');
  // Concord is a grape, and the grape is sweet: it states sweet on both the kind and the sweetness axis
  const concord = wine('wine-red', 'יין קונקורד קינג דויד 187 מ"ל', null, ml(187));
  assert.equal(missing(wine('wine-red', 'יין אדום יבש 187 מל', null, ml(187)), concord).ok, false, 'Concord is not a dry red');
  assert.equal(missing(concord, wine('wine-red', 'יין אדום מתוק 187 מל', null, ml(187))).ok, true, 'Concord against a sweet red');
  // the grape stays a kind: a Merlot does not stand in for a Cabernet
  assert.equal(missing(wine('wine-red', 'ברקן קלאסיק קברנה סוביניון 750 מ"ל'), wine('wine-red', 'ברקן קלאסיק מרלו 750 מ"ל')).ok, false);
});

test('capsules: the machine system must be stated on both sides and be the same; decaf is never regular', () => {
  const eliteNespresso = capsule('קפסולות אספרסו 11 למכונות נספרסו 50 גר', 'עלית');
  assert.equal(missing(eliteNespresso, capsule("קפסולות קפה תואמות נספרסו אולטימו 13 ל'אור 10 יחידות", 'לור'), 'unit').ok, true, 'both state Nespresso: another brand and strength may stand in');
  assert.equal(missing(eliteNespresso, capsule('קפסולות קפה עלית עדין וקטיפתי דרגת חוזק 07', 'עלית'), 'unit').ok, false, 'a candidate that states no system is refused');
  assert.equal(missing(capsule('קפסולות קפה עלית עדין וקטיפתי דרגת חוזק 07', 'עלית'), eliteNespresso, 'unit').ok, false, 'a shopper\'s capsule that states no system is offered nothing');
  assert.equal(missing(eliteNespresso, capsule('קפסולות אספרסו דולצה גוסטו 10'), 'unit').ok, false, 'Dolce Gusto does not fit a Nespresso machine');
  assert.equal(missing(capsule('קפסולות קפה ורטואו נספרסו 10'), capsule('קפסולות קפה נספרסו 10'), 'unit').ok, false, 'Vertuo is not Original');
  assert.equal(missing(capsule('קפסולות קפה נטול קפאין למכונות נספרסו'), eliteNespresso, 'unit').ok, false, 'decaf is not regular');
  assert.equal(missing(eliteNespresso, capsule('קפסולות טורקי נספרסו 50 גרם', 'עלית'), 'unit').ok, false, 'Turkish coffee is not espresso');
});

// --- the engine: offered for a missing line only, never applied, never from the family -----------------------------

const RULES = {
  ...BASE,
  conceptPolicy: { 'wine-white': 'none', 'coffee-capsules': 'none' },
  confirmOnly: { 'wine-white': true, 'coffee-capsules': true },
  variant: { words: ['וניל'], groups: { 'wine-white': { 'semi-dry': ['חצי יב'], sweet: ['(?<![א-ת])מתוק'] } }, axes: { 'coffee-capsules': { system: { _shopperUnknown: 'refuse', nespresso: ['נספרסו'] } } } },
};
const TREE = [
  ...['wine-white', 'wine-sparkling'].map((conceptId) => ({ conceptId, family: { id: 'wine', name: 'יין' }, category: 'משקאות' })),
  ...['coffee-capsules', 'coffee-pods'].map((conceptId) => ({ conceptId, family: { id: 'coffee', name: 'קפה' }, category: 'משקאות' })),
];
const UNITS = { 'wine-white': 'ml', 'wine-sparkling': 'ml', 'coffee-capsules': 'unit', 'coffee-pods': 'unit' };
function setup() {
  _setRules(RULES);
  _setConceptLookup((id) => (id in UNITS ? { id, sizeUnit: UNITS[id] } : null));
  _setFamilyTree(TREE);
}
function teardown() { _setRules(null); _setConceptLookup(null); _setFamilyTree(null); }

let gtin = 7100000000001;
const product = (o) => ({ unit: "יח'", isWeighted: false, aliases: [], privateLabelOf: null, basePrice: 30, brand: null, gtin: String(gtin++), category: 'משקאות', ...o });
const row = (p, price) => ({ storeItemId: `S_${p.id}`, gtin: p.gtin, code: p.gtin, name: p.name, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [] });
const W = {
  segal: product({ id: 'segal', name: 'יין סגל לבן חצי יבש 750 מל', conceptId: 'wine-white', brand: 'סגל', size: ml(750) }),
  vino: product({ id: 'vino', name: 'וינו לבן חצי יבש 750 מל', conceptId: 'wine-white', brand: 'כרמל', size: ml(750) }),
  segalDry: product({ id: 'segal-dry', name: 'יין לבן יבש סגל 750 מל', conceptId: 'wine-white', brand: 'סגל', size: ml(750) }),
  sparkling: product({ id: 'sparkling', name: 'יין מבעבע לבן חצי יבש 750 מל', conceptId: 'wine-sparkling', size: ml(750) }),
  capA: product({ id: 'cap-a', name: 'קפסולות אספרסו למכונות נספרסו 10', conceptId: 'coffee-capsules', size: units(10) }),
  capB: product({ id: 'cap-b', name: 'קפסולות קפה תואמות נספרסו 10', conceptId: 'coffee-capsules', size: units(10) }),
  capPlain: product({ id: 'cap-plain', name: 'קפסולות קפה עוצמה 7 10', conceptId: 'coffee-capsules', size: units(10) }),
  pods: product({ id: 'pods', name: 'פודים קפה נספרסו 10', conceptId: 'coffee-pods', size: units(10) }),
};
const PRODUCTS = Object.values(W);
const mappingOf = (items) => new MappingEngine({ products: PRODUCTS, catalogs: { chainW: { items } }, strictGtin: true });
const chains = [{ id: 'chainW', name: 'W', branches: [{ id: 'w1', name: 'Branch', city: 'תל אביב' }] }];
const lineAt = (mapping, p, apply, policy = 'cheapest') => compareCart({ cart: { lines: [{ productId: p.id, qty: 1 }] }, chains, mapping, substitutes: { policy, apply } }).rows.find((r) => r.chainId === 'chainW').lines[0];

test('a missing wine line is offered the same kind of wine, and stays missing under apply "auto" as under "ask"', () => {
  setup();
  try {
    const mapping = mappingOf([row(W.vino, 21.9), row(W.segalDry, 19.9), row(W.sparkling, 25)]);
    const args = { product: W.segal, qty: 1, chainId: 'chainW', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: 30 };
    assert.deepEqual(findSubstitutes(args).map((e) => e.product.id), ['vino'], 'the semi-dry white only - not the dry one, not the sparkling sibling');
    assert.equal(findSubstitute({ ...args, scope: 'family' }), null, 'nothing from the family');
    for (const apply of ['ask', 'auto']) {
      const line = lineAt(mapping, W.segal, apply);
      assert.equal(line.status, LINE_STATUS.MISSING, `apply ${apply}: never filled in on its own`);
      assert.equal(line.lineTotal, 0);
      assert.equal(line.alternative?.productId, 'vino', `apply ${apply}: offered for the shopper to confirm`);
      assert.deepEqual(line.alternative.caveats, [], 'a confirmed same-kind stand-in, still only an offer');
      assert.equal(line.alternative.confirmOnly, true, 'and the client is told so (additive, 28.11.2026)');
    }
    // the shopper's own choice is what confirms it
    const chosen = compareCart({ cart: { lines: [{ productId: W.segal.id, qty: 1, substituteProductId: W.vino.id }] }, chains, mapping, substitutes: { policy: 'cheapest', apply: 'ask' } }).rows[0].lines[0];
    assert.equal(chosen.status, LINE_STATUS.SUBSTITUTED);
    assert.equal(chosen.lineTotal, 21.9);
  } finally { teardown(); }
});

test('a wine line the chain sells gets no cheaper offer of another wine, under either apply mode', () => {
  setup();
  try {
    const mapping = mappingOf([row(W.segal, 29.9), row(W.vino, 21.9)]);
    assert.equal(findSubstitute({ product: W.segal, qty: 1, chainId: 'chainW', mapping, policy: 'cheapest', purpose: 'cheaper', referencePrice: 29.9 }), null);
    for (const apply of ['ask', 'auto']) {
      const line = lineAt(mapping, W.segal, apply);
      assert.equal(line.productId, W.segal.id);
      assert.equal(line.lineTotal, 29.9, `apply ${apply}: the shopper's own wine is priced`);
      assert.equal(line.alternative, null);
    }
  } finally { teardown(); }
});

test('capsules: offered only within a stated system, never applied, never a sibling concept of the coffee family', () => {
  setup();
  try {
    const mapping = mappingOf([row(W.capB, 18.9), row(W.capPlain, 12.9), row(W.pods, 9.9)]);
    const args = { product: W.capA, qty: 1, chainId: 'chainW', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: 20 };
    assert.deepEqual(findSubstitutes(args).map((e) => e.product.id), ['cap-b'], 'the unstated-system capsule is refused, the cheaper one included');
    assert.equal(findSubstitute({ ...args, scope: 'family' }), null, 'no pods from the family');
    const auto = lineAt(mapping, W.capA, 'auto');
    assert.equal(auto.status, LINE_STATUS.MISSING);
    assert.equal(auto.alternative?.productId, 'cap-b');
    // a shopper's capsule that states no system is offered nothing at all
    assert.deepEqual(findSubstitutes({ ...args, product: W.capPlain, mapping: mappingOf([row(W.capA, 19.9), row(W.capB, 18.9)]) }), []);
  } finally { teardown(); }
});
