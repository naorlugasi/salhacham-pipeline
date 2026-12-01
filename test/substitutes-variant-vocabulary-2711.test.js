import test from 'node:test';
import assert from 'node:assert/strict';
import { compatible, compileRules, variantSignature, rules } from '../src/pricing/substituteRules.js';

/**
 * 27.11.2026 - receipt audit, phase 2, round 5 (step r5-en-variant-vocabulary): the variant vocabulary under ruling 5
 * (Naor 22.11.2026, "כן, כולן": the last-resort softening is for a flavour, never a kind) and the asymmetric unknown
 * rule (unknown passes on the shopper's side only).
 *
 *  1. Ready popcorn (findings 261-265, 270, 508-510): "מלוח" is what ready popcorn is, as for pretzels
 *     (variant.exempt). The pairs that exemption frees and that differ in kind stay apart: the tastes become the
 *     concept's kind-words (salted caramel, sweet-salty, caramel, toffee, butter, cheese, chocolate, sweet - offered
 *     from the same brand only, as 'other-flavour', variant.kindwordIsFlavour), and a bag of 400 g or more is
 *     the 'bulk' kind (variant.sizeKinds: kernels, or microwave bags that do not say so).
 *  2. Olives (finding 138): a cracked olive is another kind than a whole one - the `cut` axis of olives, read from
 *     the explicit cracked words only (review: "סורי" alone is no cut, QUESTIONS-FOR-NAOR P4 q4 stays open).
 *  3. Olive oil (finding 1182): a name that states no grade is an unknown one (variant.kindUnstated), let through on
 *     the shopper's side only.
 *  Review of 27.11.2026: the Hanukkah lighting oil is a kind of oil-olive of its own (the cups and kits named no
 *  grade and took every cooking oil as `assumed`), "למיקרו" is the microwave kind, and popcorn's "גבינת" is its
 *  "גבינה" (variant.conceptFold, popcorn only).
 * Every name below is a real chain or catalogue name from the 19.11 files.
 */
const r = rules();
const sig = (name, conceptId, strip) => variantSignature(name, r, conceptId, strip);
const g = (value, count = 1) => ({ value, unit: 'g', count });
const ml = (value, count = 1) => ({ value, unit: 'ml', count });
const pack = (conceptId, category, name, size, more = {}) => ({ name, conceptId, category, isWeighted: false, size, ...more });
const judge = (purpose) => (product, candidate, more = {}) => compatible({ product, candidate, requireSize: true, purpose, ...more }, more.rules ?? r);
const missing = judge('missing');
const cheaper = judge('cheaper');
const SNACKS = 'חטיפים וממתקים';
const PANTRY = 'שימורים';
const popcorn = (name, size, more = {}) => pack('popcorn', SNACKS, name, size, more);

// --- 1. ready popcorn ----------------------------------------------------------------------------------------------

test('popcorn: salted is ready popcorn itself; the ready bags it refused are offered (R3 line 67)', () => {
  const salted = popcorn('פופקורן מלוח מוכן', null, { brand: null, basePrice: 9.9 });
  assert.deepEqual(sig('פופקורן מלוח מוכן', 'popcorn'), []);
  // victory's cinema popcorn and the Elite 60 g bag, refused on `variant` until now
  assert.deepEqual(missing(salted, popcorn('פופקורן קולנוע 200 גר`', g(200)), { referencePrice: 9.9, candidatePrice: 11.9 }), { ok: true, caveats: ['size-unconfirmed'] });
  assert.deepEqual(missing(salted, popcorn('חטיף פופקורן עלית בטעם טבעי', g(60), { brand: 'שטראוס פריטו ליי (מלוחים)' }), { referencePrice: 9.9, candidatePrice: 6 }), { ok: true, caveats: ['size-unconfirmed'] });
  // 3.90 is less than half of 9.90 (X139 / X140): refused until owner ruling 15 (27.11.2026), now a 'much-cheaper' offer
  assert.deepEqual(missing(salted, popcorn('חטיף פופקורן עלית בטעם טבעי', g(60)), { referencePrice: 9.9, candidatePrice: 3.9 }), { ok: true, caveats: ['size-unconfirmed'], confirmOnly: true, muchCheaper: true });
  // a cheaper offer is never "the same for less" on an unknown size (unchanged)
  assert.notDeepEqual(cheaper(salted, popcorn('פופקורן קולנוע 200 גר`', g(200)), { referencePrice: 9.9, candidatePrice: 8 }), { ok: true });
});

test('popcorn: the tastes are kind-words - salted caramel is not caramel, butter is not natural', () => {
  assert.deepEqual(sig('וורטר פופקורן קרמל מלוח 140גרם (ב 14)', 'popcorn'), ['קרמל מלוח']);
  assert.deepEqual(sig('חטיף פופקורן בציפוי קרמל וורטרס', 'popcorn'), ['קרמל'], 'caramel popcorn is coated by nature: the coating is no word');
  assert.deepEqual(sig('פופקורן קרמל 180 גר', 'popcorn'), ['קרמל']);
  assert.deepEqual(sig('פופקורן בטעם מתוק מלוח', 'popcorn'), ['מתוק מלוח']);
  assert.deepEqual(sig('פופקורן צבעוני מתוק', 'popcorn'), ['מתוק']);
  assert.deepEqual(sig('פופקורן למיקרוגל חמאה', 'popcorn'), ['kind:to-prepare', 'חמאה']);
  assert.deepEqual(sig('פופקורן למיקרוגל חמא', 'popcorn'), ['kind:to-prepare', 'חמאה'], 'the till cut "חמאה": the same butter');
  assert.deepEqual(sig('הוט פופ פופקורן במיקרוגל טעם חמאה', 'popcorn', ['הוט פופ']), ['kind:to-prepare', 'חמאה'], 'no marker needed');
  assert.deepEqual(sig('קרטורס פופקורן גבינה 184 גרם', 'popcorn'), ['גבינה']);
  // the same caramel, another maker: still the same product
  assert.deepEqual(missing(popcorn('פופקורן קרמל 180 גר', g(180)), popcorn('חטיף פופקורן בציפוי קרמל וורטרס', g(140), { brand: "Werther's Original" })), { ok: true });
  // Werther's salted caramel for Werther's caramel: before 27.11 both read "קרמל" once "מלוח" was exempt
  const salty = popcorn('וורטר פופקורן קרמל מלוח 140גרם (ב 14)', g(140), { brand: 'וורטרס' });
  assert.equal(missing(salty, popcorn('פופקורן קרמל 180 גר', g(180), { brand: null })).reason, 'variant');
  // of the same brand the last resort offers it with the caveat (variant.kindwordIsFlavour: popcorn's kind-words are tastes)
  assert.deepEqual(missing(salty, popcorn('חטיף פופקורן בציפוי קרמל וורטרס', g(140), { brand: 'וורטרס' })), { ok: true, caveats: ['other-flavour'] });
  assert.equal(cheaper(salty, popcorn('חטיף פופקורן בציפוי קרמל וורטרס', g(140), { brand: 'וורטרס' })).reason, 'variant');
  // a cheese popcorn is not the plain ready one, from another brand
  assert.equal(missing(popcorn('פופקורן מלוח מוכן', null, { brand: null }), popcorn('קרטורס פופקורן גבינה 184 גרם', g(184), { brand: 'קרטורס' })).reason, 'variant');
});

test('popcorn: a bag of 400 g or more is the bulk kind - kernels, never the ready snack (variant.sizeKinds)', () => {
  const salted = popcorn('פופקורן מלוח מוכן', null, { brand: null });
  for (const [name, size] of [['פופקורן מיה 500 גרם', g(500)], ['פופקורן 1 ק"ג סלקטד', g(1000)], ['פופקורן אינדירה 1.4', g(1400)], ['פופקורן טבעי 5 * 100 גרם', g(100, 5)]]) {
    assert.equal(missing(salted, popcorn(name, size, { brand: 'מיה' })).reason, 'variant', name);
  }
  // (inside the size span, where the size alone would not refuse them)
  assert.equal(missing(popcorn('פופקורן קולנוע 200 גר`', g(200)), popcorn('פופקורן מיה 500 גרם', g(500), { brand: 'מיה' })).reason, 'variant');
  assert.equal(missing(popcorn('פופקורן קולנוע 200 גר`', g(200)), popcorn('פופקורן 500ג רמילוי', g(500), { brand: 'סוגת' })).reason, 'variant');
  // a bag under the line is the snack (Cheetos 60 g, a 227 g caramel tub); no size is no kind - never guessed
  assert.deepEqual(missing(popcorn('פופקורן קולנוע 200 גר`', g(200)), popcorn('פופקורן', g(200))), { ok: true });
  assert.deepEqual(missing(salted, popcorn('פופקורן', null)), { ok: true, caveats: ['size-unconfirmed'] });
  // two kilos of kernels are one product; a named microwave pack keeps its own kind (the name speaks first)
  assert.deepEqual(missing(popcorn('פופקורן 1 ק\'ג', g(1000), { brand: 'מיה' }), popcorn('פופקורן מיה 500 גרם', g(500), { brand: 'מיה' })), { ok: true, caveats: ['other-size'] });
  assert.equal(missing(popcorn('פופקורן 1 ק\'ג', g(1000), { brand: 'מיה' }), popcorn('פופקורן להכנה במיקרוגל בטעם טבעי 6 שקיות', g(600), { brand: 'הוט פופ' })).reason, 'variant');
  assert.deepEqual(sig('פופקורן להכנה במיקרוגל בטעם טבעי 6 שקיות', 'popcorn'), ['kind:to-prepare']);
});

test('variant.sizeKinds: the mechanics', () => {
  const small = compileRules({ variant: { groups: { snack: { named: ['מיקרוגל'] } }, sizeKinds: { snack: { bulk: { atLeastGrams: 400 }, _doc: 'x' } } } });
  assert.deepEqual(small.sizeKinds.get('snack'), [{ kind: 'kind:bulk', atLeastGrams: 400 }]);
  const item = (name, size) => ({ name, conceptId: 'snack', category: 'x', isWeighted: false, size });
  const run = (a, b) => compatible({ product: a, candidate: b, requireSize: false, purpose: 'missing' }, small);
  assert.equal(run(item('חטיף', g(100)), item('חטיף', g(400))).reason, 'variant', 'the line is inclusive');
  assert.deepEqual(run(item('חטיף', g(100)), item('חטיף', g(399))), { ok: true });
  assert.equal(run(item('חטיף', g(100, 3)), item('חטיף', g(100, 4))).reason, 'variant', 'value x count: 300 g against 400 g');
  assert.deepEqual(run(item('חטיף', g(100, 4)), item('חטיף', g(100, 5))), { ok: true }, 'two bulk packs');
  assert.deepEqual(run(item('חטיף', g(100)), item('חטיף', ml(500))), { ok: true }, 'grams only');
  assert.equal(run(item('חטיף מיקרוגל', g(500)), item('חטיף', g(500))).reason, 'variant', 'a named kind wins over the size');
  assert.throws(() => compileRules({ variant: { sizeKinds: { snack: { bulk: { atLeastGrams: 0 } } } } }), /atLeastGrams/);
  // an engine without the key reads as before
  assert.equal(compileRules({ variant: {} }).sizeKinds.size, 0);
});

test('popcorn: "למיקרו" is the microwave kind; the construct "גבינת" is popcorn\'s cheese (review of 27.11.2026)', () => {
  const pop = (taste) => popcorn(`פוף פופקורן בטעם ${taste} למיקרו 360 גרם`, g(360), { brand: 'פוף' });
  assert.deepEqual(sig('פוף פופקורן בטעם טבעי למיקרו 360 גרם', 'popcorn', ['פוף']), ['kind:to-prepare']);
  assert.deepEqual(sig('פוף פופקורן בטעם חמאה למיקרו 360 גרם', 'popcorn', ['פוף']), ['kind:to-prepare', 'חמאה']);
  assert.deepEqual(sig('פופקורן מיקרוגל 3 שקיות', 'popcorn'), ['kind:to-prepare'], 'with no prefix letter');
  assert.deepEqual(sig('פופקורן מיקרוסופט', 'popcorn'), [], 'a whole word only');
  // microwave kernels are no stand-in for the ready bag, and the same microwave butter is
  assert.equal(missing(popcorn('פופקורן מלוח מוכן', null, { brand: null }), pop('טבעי')).reason, 'variant');
  assert.deepEqual(missing(popcorn('פופקורן למיקרוגל חמאה', null, { brand: null }), pop('חמאה')), { ok: true, caveats: ['size-unconfirmed'] });
  assert.equal(missing(popcorn('פופקורן קולנוע 200 גר`', g(200)), pop('טבעי')).reason, 'variant');
  // cheese against cheese of another brand (Straz's cheddar, Cartor's cheese), still not the plain ready bag
  const straz = popcorn('פופקורן סטראז חטיף תירס גבינת צדר 142 ג', g(142), { brand: 'סטראז' });
  const cartor = popcorn('קרטורס פופקורן גבינה 184 גרם', g(184), { brand: 'קרטורס' });
  assert.deepEqual(sig(straz.name, 'popcorn', ['סטראז']), ['גבינה']);
  assert.deepEqual(sig('פופקורן בטעם גבינת צ', 'popcorn'), ['גבינה'], 'the till cut of the same name');
  assert.deepEqual(missing(cartor, straz), { ok: true });
  assert.deepEqual(missing(straz, cartor), { ok: true, caveats: ['other-size'] });
  assert.equal(missing(popcorn('פופקורן מלוח מוכן', null, { brand: null }), straz).reason, 'variant');
  // the fold is popcorn's only: elsewhere a cheddar taste stays "גבינת" (a cheddar vegan slice is no mozzarella-style one)
  assert.deepEqual(sig("פרוסות צהובה טבעונית בטעם גבינת צ'דר", 'vegan-cheese'), ['גבינת']);
});

test('variant.conceptFold: the mechanics', () => {
  const small = compileRules({ variant: { concepts: { snack: ['גבינה', 'גבינת'], other: ['גבינה', 'גבינת'] }, conceptFold: { _doc: 'x', snack: { 'גבינה': ['גבינת'] } } } });
  const item = (conceptId, name) => ({ name, conceptId, category: 'x', isWeighted: false, size: null });
  const run = (a, b) => compatible({ product: a, candidate: b, requireSize: false, purpose: 'missing' }, small);
  assert.deepEqual(variantSignature('חטיף גבינת צדר', small, 'snack'), ['גבינה']);
  assert.deepEqual(variantSignature('חטיף גבינת צדר', small, 'other'), ['גבינת']);
  assert.deepEqual(run(item('snack', 'חטיף גבינה'), item('snack', 'חטיף גבינת צדר')), { ok: true });
  assert.equal(run(item('other', 'חטיף גבינה'), item('other', 'חטיף גבינת צדר')).reason, 'variant');
  assert.throws(() => compileRules({ variant: { conceptFold: { snack: { 'גבינה': [] } } } }), /needs a list/);
  assert.throws(() => compileRules({ variant: { conceptFold: { snack: { 'גבינה': ['גבינת'], 'גבינת': ['גבינות'] } } } }), /both a flavour and a spelling/);
  assert.equal(compileRules({ variant: {} }).variantConceptFold.size, 0);
});

// --- 2. olives: cracked against whole ------------------------------------------------------------------------------

test('olives: a cracked Syrian olive does not take the whole Moroccan one; the Syrian/Moroccan item stays for both (R3 lines 5, 8)', () => {
  const weighed = (name, brand = null) => ({ name, brand, conceptId: 'olives', category: PANTRY, isWeighted: true, size: null });
  const syrian = weighed('זית סורי שבור');
  // finding 138: shufersal's whole Moroccan olives and hazihinam's Moroccan-style were offered with no caveat
  assert.equal(missing(syrian, weighed('זית מרוקאי שחור במשקל')).reason, 'variant');
  assert.equal(missing(syrian, weighed('זית בסגנון מרוקאי')).reason, 'variant');
  assert.equal(missing(syrian, { ...weighed('זיתים'), name: 'זיתים' }, { candidateName: 'זית מרוקאי' }).reason, 'variant', 'the c-olives card at victory');
  // the Syrian olive of shufersal's card, a large Syrian, and refuted X52's Syrian/Moroccan item: the same kind, and
  // no cut stated - since 28.11.2026 (ruling 12 follow-through, `_asKind.unknownCut`, finding 138) they may be whole,
  // so for this cracked line they are the last resort 'other-kind', offered for the shopper to confirm
  const lastResort = { ok: true, caveats: ['other-kind'], assumed: true, confirmOnly: true };
  assert.deepEqual(missing(syrian, weighed('זיתים'), { candidateName: 'זית סורי במשקל' }), lastResort);
  assert.deepEqual(missing(syrian, weighed('זית סורי/מרוקאי במשק')), lastResort);
  assert.deepEqual(missing(syrian, weighed('זיתים'), { candidateName: 'זית סורי גדול במשקל' }), lastResort);
  // the Moroccan line (confirmed 134 / 147 / 379) keeps the Syrian/Moroccan item, and refuses a cracked Syrian
  const moroccan = weighed('זית בסגנון מרוקאי');
  assert.deepEqual(missing(moroccan, weighed('זית סורי/מרוקאי במשק')), { ok: true });
  assert.deepEqual(missing(moroccan, weighed('זית מרוקאי')), { ok: true });
  assert.equal(missing(moroccan, weighed('זית סורי שבור')).reason, 'variant');
  // a jar that states no cut is judged on its kind alone, as before
  const jar = (name, grams) => pack('olives', PANTRY, name, g(grams));
  assert.deepEqual(missing(jar('זיתים סורי שבור 215 גרם', 215), jar('סבא חביב זית סורי מבוקע 215גר', 215)), { ok: true });
  assert.equal(missing(jar('זיתים סורי שבור 215 גרם', 215), jar('סבא חביב זית שחור מרוקאי, 215 גרם', 215)).reason, 'variant');

  // review of 27.11.2026: only the explicit words state the cut - "סורי" alone does not, so a Syrian and a Moroccan
  // olive that state no cut are still judged on their kind group alone (QUESTIONS-FOR-NAOR P4 q4 stays open)
  assert.deepEqual(missing(weighed('זית סורי'), weighed('זית מרוקאי')), { ok: true });
  assert.deepEqual(missing(weighed('זית מרוקאי שחור במשקל'), weighed('זית סורי שחור')), { ok: true }, 'a black Syrian olive is not read as cracked');
  assert.deepEqual(missing(moroccan, weighed('זיתים סורי שחור')), { ok: true });
  assert.equal(missing(moroccan, weighed('זית סורי מבוקע')).reason, 'variant');
  assert.equal(missing(weighed('זית מבוקע ירוק'), weighed('זית מרוקאי')).reason, 'variant');
});

// --- 3. olive oil: the unknown grade -------------------------------------------------------------------------------

test('oil-olive: a bottle that names no grade takes an extra virgin or a refined one, on the shopper\'s side only (R5 line 29)', () => {
  const OIL = 'שמנים';
  const oil = (name, size, brand = null) => pack('oil-olive', OIL, name, size, { brand });
  const classic = oil('שמן זית קלאסי בקבוק לחיץ 280 מ"ל', ml(280), 'עץ הזית');
  const evoo = oil('שמן זית כתית מעולה 2 קלאסי 750 יד מרדכי', ml(750), 'יד מרדכי');
  assert.deepEqual(sig(classic.name, 'oil-olive'), []);
  // osherad (finding 1182): every oil names a grade, and the unknown one refused them all
  assert.deepEqual(missing(classic, evoo), { ok: true, caveats: ['other-size'], assumed: true });
  assert.deepEqual(missing(classic, oil('שמן זית מזוכך 750 מ"ל', ml(750))), { ok: true, caveats: ['other-size'], assumed: true });
  assert.deepEqual(missing(oil('שמן זית 750 מ"ל', ml(750)), oil('שמן זית כתית מעולה 750 מ"ל', ml(750))), { ok: true, assumed: true });
  // never "the same for less", never the spray, never with a second difference
  assert.equal(cheaper(oil('שמן זית 750 מ"ל', ml(750)), oil('שמן זית כתית מעולה 750 מ"ל', ml(750))).reason, 'variant');
  assert.equal(missing(classic, oil('ספריי שמן זית 200 מ"ל', ml(200))).reason, 'variant');
  assert.equal(missing(oil('שמן זית 750 מ"ל', ml(750), 'יד מרדכי'), oil('שמן זית כתית מעולה בטעם לימון 750 מל', ml(750), 'יד מרדכי')).reason, 'variant');
  // one way only: a shopper's extra virgin oil still refuses a bottle that names no grade, and the refined one
  assert.equal(missing(evoo, oil('שמן זית 750 מ"ל', ml(750))).reason, 'variant');
  assert.equal(missing(evoo, oil('שמן זית מזוכך 750 מ"ל', ml(750))).reason, 'variant');
  // the shopper is unknown only when none of its names states a grade
  assert.equal(missing({ ...oil('שמן זית 750 מ"ל', ml(750)), names: ['שמן זית מזוכך 750'] }, oil('שמן זית כתית מעולה 750 מ"ל', ml(750))).reason, 'variant');

  // review of 27.11.2026: the Hanukkah lighting oil is a kind of its own (variant.groups.oil-olive.lighting) - its
  // cups and kits name no grade, and as an unknown grade they took 49 cooking oils as `assumed`; nor is the
  // lighting kind one an unknown grade accepts (kindUnstated lists extra virgin and refined only)
  const cups = oil('כוסיות שמן זית מוצק בד"ץ', null);
  const kit = oil('ערכת חנוכה שמן זית', null);
  assert.deepEqual(sig(cups.name, 'oil-olive'), ['kind:lighting']);
  assert.deepEqual(sig(kit.name, 'oil-olive'), ['kind:lighting']);
  assert.equal(missing(cups, evoo).reason, 'variant');
  assert.equal(missing(kit, oil('שמן זית 750 מ"ל', ml(750))).reason, 'variant');
  assert.equal(missing(kit, oil('שמן זית מזוכך 750 מ"ל', ml(750))).reason, 'variant');
  assert.equal(missing(classic, { ...kit, size: ml(280) }).reason, 'variant', 'a kit of the shopper\'s size is still no cooking oil');
  assert.equal(missing(evoo, { ...cups, size: ml(750) }).reason, 'variant');
  assert.deepEqual(missing(kit, oil('ערכת חנוכה שמן זית נ', null)), { ok: true, caveats: ['size-unconfirmed'] });
});

test('variant.kindUnstated: the mechanics, and everywhere else no kind is still the plain product', () => {
  const small = compileRules({ variant: { groups: { thing: { big: ['גדול'], small: ['קטנ'], odd: ['מוזר'] } }, kindUnstated: { thing: ['big', 'small'] } } });
  const item = (name, brand = 'א') => ({ name, brand, conceptId: 'thing', category: 'x', isWeighted: false, size: null });
  const run = (a, b, purpose = 'missing') => compatible({ product: a, candidate: b, requireSize: false, purpose }, small);
  assert.deepEqual(run(item('דבר'), item('דבר גדול')), { ok: true, assumed: true });
  assert.equal(run(item('דבר'), item('דבר מוזר')).reason, 'variant', 'a kind the list leaves out');
  assert.equal(run(item('דבר'), item('דבר גדול'), 'cheaper').reason, 'variant');
  assert.equal(run(item('דבר גדול'), item('דבר')).reason, 'variant', 'the reverse');
  assert.throws(() => compileRules({ variant: { groups: { thing: { big: ['גדול'] } }, kindUnstated: { thing: ['huge'] } } }), /not a group/);
  assert.throws(() => compileRules({ variant: { kindUnstated: { thing: [] } } }), /needs a list/);
  // the real rules: plain olives do not take stuffed ones, nor plain pretzels coated ones
  assert.equal(missing(pack('olives', PANTRY, 'זיתים 560 גרם', g(560)), pack('olives', PANTRY, 'זיתים ממולאים בפלפל 560 גרם', g(560))).reason, 'variant');
  assert.equal(missing(pack('pretzels', SNACKS, 'בייגלה 400 גרם', g(400)), pack('pretzels', SNACKS, 'בייגלה מצופה שוקולד 400 גרם', g(400))).reason, 'variant');
  // 1.12.2026: a bare nut name may be roasted or raw - the nut concepts joined (concepts-fallback-membership-0112-nuts.test.js)
  assert.deepEqual([...r.kindUnstated.keys()], ['oil-olive', 'almonds-snack', 'cashews', 'pecans', 'hazelnuts', 'chestnuts']);
});
