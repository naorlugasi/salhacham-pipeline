import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadConcepts } from '../src/catalog/concepts.js';
import { compatible, compileRules, variantSignature, dietSignature, rules, RULES_FILE } from '../src/pricing/substituteRules.js';

/**
 * 20.11.2026 - receipt audit, phase 2 (step r1-en-kind-groups). Three things, all from real receipt lines:
 *
 *  1. Another kind of the concept is never softened into 'other-flavour'. Kinds are exclusive (11.10), yet a
 *     same-brand candidate of another kind was offered as "another flavour": frozen peas for frozen white beans,
 *     cauliflower for peas. The flavour softening itself (same kind, same brand, another flavour) is unchanged.
 *  2. `variant.axes`: an attribute most names are silent about - a tray's lid, the age band of a kids' toothbrush,
 *     the log shape of a goat cheese, long or short pasta, a packed fresh herb. Unknown passes on the shopper's
 *     side only; an axis marked `_unknown: pass` refuses only a stated conflict.
 *  3. The kinds and diet spellings the open findings named: baked jachnun, flat cut scouring pads, baby corn and
 *     popcorn kernels in corn-canned (where "מתוק" is the corn itself), gluten-free spellings, sugar-free
 *     abbreviations, keto rolls.
 * Every name below is a real chain or catalogue name.
 */
const r = rules();
const raw = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
const kind = (name, conceptId) => variantSignature(name, r, conceptId).find((w) => w.startsWith('kind:'))?.slice(5) ?? null;
const pack = (conceptId, category, name, size, more = {}) => ({ name, conceptId, category, isWeighted: false, size, ...more });
const g = (value, count = 1) => ({ value, unit: 'g', count });
const units = (count) => ({ value: 1, unit: 'unit', count });
const missing = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: true, purpose: 'missing', ...more });
const cheaper = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: true, purpose: 'cheaper', ...more });

test('rules.json: every concept with an axis exists in the concept tree, and an axis holds at least one value', () => {
  const ids = new Set(loadConcepts().map((c) => c.id));
  for (const [id, axes] of Object.entries(raw.variant.axes)) {
    if (id.startsWith('_')) continue;
    assert.ok(ids.has(id), `variant.axes.${id} is not a concept`);
    for (const [axisId, values] of Object.entries(axes)) {
      if (axisId.startsWith('_')) continue;
      // (an axis over the kind groups, `_fromGroups`, 3.12.2026, holds its values there)
      assert.ok(Object.keys(values).some((v) => !v.startsWith('_')) || Object.keys(values._fromGroups ?? {}).length, `variant.axes.${id}.${axisId} has no value`);
    }
  }
});

test('compileRules: an axis with an unknown `_unknown` mode or a final-form letter is rejected; no axes compiles to none', () => {
  assert.throws(() => compileRules({ variant: { axes: { x: { a: { _unknown: 'maybe', v: ['א'] } } } } }), /_unknown/);
  assert.throws(() => compileRules({ variant: { axes: { x: { a: { v: ['מכסים'] } } } } }), /final-form/);
  assert.equal(compileRules({}).variantAxesByConcept.size, 0);
});

// --- 1. softening never crosses a kind --------------------------------------------------------------------------

test('another kind of the concept is refused on variant, same brand or not: peas are not "another flavour" of white beans', () => {
  const frozen = (name, grams, brand) => pack('frozen-vegetables', 'קפואים', name, g(grams), { brand });
  const beans = frozen('שעועית לבנה קפואה 600 גרם יכין מהדרין', 600, 'יכין');
  // the audit's line (R5 #72, carrefour): offered with the caveat other-flavour
  assert.deepEqual(missing(beans, frozen('אפונה קפואה 700 גרם יכין', 700, 'יכין'), { candidateName: 'אפונת גינה מוקפאת יכ' }), { ok: false, reason: 'variant' });
  // R3 #111, yochananof: cauliflower of the same brand for peas
  const peas = frozen('אפונה עדינה מוקפאת', 600, 'שדה בשקית');
  assert.equal(missing(peas, frozen('פרחי כרובית מוקפאים', 700, 'שדה בשקית')).reason, 'variant');
  assert.equal(missing(peas, frozen('פרחי ברוקולי מוקפאים', 700, 'שדה בשקית')).reason, 'variant');
  // the same kind of another brand is still the stand-in
  assert.deepEqual(missing(peas, frozen('אפונה קפואה 700 גרם יכין', 700, 'יכין')), { ok: true });
  // a product that names no kind against one that does is a kind mismatch too (the plain product is a kind)
  const tray = (name, n, brand) => pack('disposable-aluminum-trays', 'בית וכלים', name, units(n), { brand });
  assert.equal(missing(tray('תבניות אלומיניום גדולות ניקול 5 יחידות', 5, 'ניקול'), tray('תבניות אלומניום חזקות עגולות 4יח ניקול', 4, 'ניקול')).reason, 'variant');
});

test('the flavour softening itself is unchanged: same kind, same brand, another flavour is still offered as other-flavour', () => {
  const tea = (name) => pack('tea-black', 'משקאות', name, g(1.5, 25), { brand: 'ויסוצקי' });
  // Ruling 5 (Naor 22.11.2026) replaces rulings X270 / X281: no Earl Grey for mint tea - in tea the flavour is the
  // kind (rules.json variant.flavourIsKind), refused from the same brand too
  assert.equal(missing(tea('תה נענע ויסוצקי 25 יחידות'), tea('תה ארל גריי ויסוצקי 25 יחידות')).reason, 'variant');
  const wash = (name) => pack('body-wash', 'ניקיון וטואלטיקה', name, { value: 750, unit: 'ml', count: 1 }, { brand: 'פלמוליב' });
  // ruling X547; since 6.12.2026 body wash is in rules.json otherLine (Naor: another line or brand, "לאישור בלבד"):
  // another scent of the same kind is 'other-line', confirm-only, from the same brand and another, on both routes
  assert.deepEqual(missing(wash('סבון גוף פלמוליב לומינוס פלומריה וקוקוס 750 מל'), wash('פלמוליב סבון גוף לומינוס בניחוח קרמל פיסטוק')), { ok: true, caveats: ['other-line'], confirmOnly: true });
  assert.deepEqual(missing(wash('סבון גוף פלמוליב לומינוס פלומריה וקוקוס 750 מל'), { ...wash('קיף סבון גוף קוקוס וניל'), brand: 'קיף' }), { ok: true, caveats: ['other-line'], confirmOnly: true });
  assert.deepEqual(cheaper(wash('סבון גוף פלמוליב לומינוס פלומריה וקוקוס 750 מל'), { ...wash('קיף סבון גוף קוקוס וניל'), brand: 'קיף' }), { ok: true, caveats: ['other-line'], confirmOnly: true });
});

test('kindIsFlavour: where the kinds are tastes a kind mismatch stays a flavour mismatch (ruling 5, 22.11.2026)', () => {
  // review 22.11: Jump mango-passionfruit lost the same brand's other fruits when the kind refusal came in
  const soda = (name, brand = "ג'אמפ") => pack('soda-fruit-flavored', 'משקאות', name, { value: 1500, unit: 'ml', count: 1 }, { brand });
  const mango = soda("ג'אמפ משקה קל מנגו פסיפלורה 1.5 ליטר");
  assert.equal(kind(mango.name, 'soda-fruit-flavored'), 'mango');
  for (const other of ["ג'אמפ משקה קל תות בננה 1.5 ליטר", 'גאמפ ענבים 1.5 ליטר', "ג'אמפ EXTRA FRUIT טעם תפוזים 1.5 ליטר"]) {
    assert.deepEqual(missing(mango, soda(other)), { ok: true, caveats: ['other-flavour'] }, other);
    // never "the same for less"; from another brand the last-resort offer too (rulings 5 and 6, 22.11.2026)
    assert.equal(cheaper(mango, soda(other)).reason, 'variant', other);
    // (14.12.2026, Naor "Yes, as recommended": another brand of a sweet soft drink is also 'other-line', confirm-only)
    assert.deepEqual(missing(mango, soda(other, 'פריגת')), { ok: true, caveats: ['other-flavour', 'other-line'], confirmOnly: true }, other);
  }
  // a taste against a name that states none is a flavour mismatch as well (constructed name)
  assert.deepEqual(missing(mango, soda("ג'אמפ משקה קל 1.5 ליטר")), { ok: true, caveats: ['other-flavour'] });
  // a group left off the list stays a kind: the alcoholic soda is not another flavour (constructed name)
  assert.ok(!raw.variant.kindIsFlavour['soda-fruit-flavored'].includes('alcoholic'));
  assert.equal(missing(mango, soda("ג'אמפ מנגו עם אלכוהול 1.5 ליטר")).reason, 'variant');
  // gyoza: the fillings are tastes, the egg roll is another product
  const gyoza = (name) => pack('gyoza-dimsum', 'מעדנייה', name, g(270), { brand: 'דים סאם' });
  const chicken = gyoza('גיוזה כיסון ממולא עוף וירקות דים סאם 270');
  assert.deepEqual(missing(chicken, gyoza('גיוזה כיסון ממולא בטטה דים סאם 270 גר קפ')), { ok: true, caveats: ['other-flavour'] });
  assert.equal(missing(chicken, gyoza('אגרול ירקות אסיייתי דים סאם להבות 400 גר')).reason, 'variant');
  // and a concept that is not listed is untouched: peas for white beans stay refused (the test above)
  assert.equal(r.kindIsFlavour.has('frozen-vegetables'), false);
});

test('kindIsFlavour: every listed concept has kind groups and names only its own groups', () => {
  for (const [id, value] of Object.entries(raw.variant.kindIsFlavour)) {
    if (id.startsWith('_')) continue;
    assert.ok(raw.variant.groups[id], `variant.kindIsFlavour.${id} has no kind groups`);
    if (value !== true) for (const groupId of value) assert.ok(raw.variant.groups[id][groupId], `variant.kindIsFlavour.${id}: ${groupId}`);
  }
  assert.throws(() => compileRules({ variant: { groups: { x: { a: ['א'] } }, kindIsFlavour: { x: ['b'] } } }), /not a group/);
  assert.throws(() => compileRules({ variant: { groups: { x: { a: ['א'] } }, kindIsFlavour: { x: 'yes' } } }), /true or a list/);
  assert.equal(compileRules({}).kindIsFlavour.size, 0);
});

test('kind vocabulary read from the refused same-brand pairs (review 22.11): a spelling the list missed is not a lost offer', () => {
  // Oral-B 3D White: one chain says "להלבנה", the catalogue names of the line say it in Latin only
  const paste = (name) => pack('toothpaste', 'ניקיון וטואלטיקה', name, { value: 75, unit: 'ml', count: 1 }, { brand: 'אורל בי' });
  for (const name of ['משחת שיניים אורל בי 3D-WHITE מנטה עדינה', '3D WHITEמשחת שיניים אורל בי לובן מהודר', 'משחת שיניים קולגייט מקס וויט יהלומים', 'משחת שיניים אופטיק וייט ספרקלינג 75 מל כשל"פ']) assert.equal(kind(name, 'toothpaste'), 'whitening', name);
  assert.equal(kind('ויטמין משחת שיניים 75 מל', 'toothpaste'), null); // constructed: "וויט" must not be read inside a longer word
  // (the chain's name is constructed from the review's description: it says "להלבנה")
  const shopper = { ...paste('3D WHITEמשחת שיניים אורל בי לובן מהודר'), names: ['משחת שיניים אורל בי להלבנה 75 מל'] };
  for (const name of ['משחת שיניים אורל בי 3D-WHITE מנטה עדינה', 'משחת שיניים אורל בי 3D-WHITE רעננות ארקטית']) assert.equal(missing(shopper, paste(name)).ok, true, name);
  for (const name of ['משחת שיניים ברבי בטעם פירות מרענן לגיל 2-6', 'משחת שיניים טפטפים קידס מרשמלו']) assert.equal(kind(name, 'toothpaste'), 'kids', name);
  assert.equal(kind('מברשת שיניים לגיל 7+', 'toothbrush'), 'kids');
  // a lip balm the name calls only "שפתון"
  assert.equal(kind('שפתון דיסני בל קאפקייק', 'lip-stick'), 'balm');
  assert.equal(kind('ליפסטיק קרמי - 901', 'lip-stick'), null);
  assert.equal(kind('פרל שמפו לשיער מוחלק500מ', 'shampoo'), 'straightened');
  assert.equal(kind('שמפו לשורשים וקרקפת שמנים היידרה פיור אלביב 500 מ"ל', 'shampoo'), 'oily');
  assert.equal(kind('דאמפלינג סופ דים סאם', 'gyoza-dimsum'), 'soup-dumpling');
  // frozen vegetables that had no kind stood in for one another
  for (const [name, k] of [['תחתיות ארטישוק מוקפאות', 'artichoke'], ['גרעיני תירס מוקפאים 800 גר\' רמילוי', 'corn'], ['כרישה חתוכה מוקפאת', 'leek'], ['עדשים ירוקות מבושלות סנפרוסט 800 גרם', 'lentil'], ['אפונה וגזר מוקפאים', 'mix']]) assert.equal(kind(name, 'frozen-vegetables'), k, name);
  const frozen = (name) => pack('frozen-vegetables', 'קפואים', name, g(800));
  assert.equal(missing(frozen('גרעיני תירס ויליפוד 800 גרם'), frozen('טבעפרוסט כרישה קצוצה 800 גרם')).reason, 'variant');
  assert.deepEqual(missing(frozen('גרעיני תירס ויליפוד 800 גרם'), frozen('גרעיני תירס מוקפא800ארבל')), { ok: true });
});

// --- 2. axes --------------------------------------------------------------------------------------------------------

test('disposable-aluminum-trays: a tray sold with lids accepts only a tray that states a lid; a tray that states none accepts both', () => {
  const tray = (name, n, more) => pack('disposable-aluminum-trays', 'בית וכלים', name, units(n), more);
  const lidded = tray('תבנית אלומיניום מלבנית עמוקה 19*31 ס"מ +מכסים', 9);
  // R3 #20: the generic 10-pack and the thick 4-pack were offered for the lidded tray
  assert.equal(missing(lidded, tray('מארז תבניות אלומיניו', 10)).reason, 'variant');
  assert.equal(missing(lidded, tray('תבנית אלומיניום עבה דגם', 9)).reason, 'variant');
  assert.deepEqual(missing(lidded, tray('מגש הכסף תבנית אלומ` גדולה + מכסה 8 יח`', 8)), { ok: true });
  // the lid may be stated only by the chain's own name
  assert.deepEqual(missing(lidded, tray('תבנית אלומיניום בינונית', 9), { candidateName: 'תבנית אלומיניום בינונית עם מכסה' }), { ok: true });
  // unknown passes on the shopper's side: rulings X64 / X332 / X432 keep the 16x27 10-pack for a tray that states no lid
  const plain = tray('מארז תבניות אלומיניו', 7);
  assert.deepEqual(missing(plain, tray('תבניות אלומיניום קטנות עם מכסה ניקול 4 יחידות', 7)), { ok: true });
  assert.deepEqual(missing(plain, tray('תבניות אלומיניום רב שימושיות 16*27 ס"מ - 10 במארז', 7), { candidateName: 'סושי 10 תבניות אלומיניום מדיום' }), { ok: true });
  // never softened: the same brand's lid-less tray is not "another flavour"
  assert.equal(missing({ ...lidded, brand: 'הנמל' }, tray('מגש הכסף תבנית אלומ` ענק 5 יח` הנמל', 9, { brand: 'הנמל' })).reason, 'variant');
});

test('an axis reads the shopper\'s product from its catalogue name, then from the chains\' names when they agree - for a missing line only', () => {
  const tray = (name, n, more) => pack('disposable-aluminum-trays', 'בית וכלים', name, units(n), more);
  const generic = tray('מארז תבניות אלומיניו', 10);
  const silent = tray('תבנית אלומיניום מלבנית', 9, { names: ['מגש הכסף תבנית מלבןעמוק + מכסה 9 יח` הנמ', 'תבנית מלבנית עמוקה ע'] });
  assert.equal(missing(silent, generic).reason, 'variant');
  // a cheaper offer is judged on the catalogue name alone, as before (20.11: X403, X502)
  assert.deepEqual(cheaper(silent, generic), { ok: true });
});

test('toothbrush: the age band of a kids\' brush - a stated other band is refused, a brush that states none passes', () => {
  const brush = (name, more) => pack('toothbrush', 'ניקיון וטואלטיקה', name, units(1), more);
  const six = brush('מברשת שיניים ילדים מיניונים עם מעמד ואקום לגילאי 6');
  // R3 #34, carrefour: the 2-5 Barbie brush led for a 6+ brush
  assert.equal(missing(six, brush('מברשת שיניים ילדים בארבי לגילאי 2-5'), { candidateName: 'קולגייט מברשת שיניים' }).reason, 'variant');
  assert.deepEqual(missing(six, brush('קולגייט מברשת ילדים הארי פוטר 6+'), { candidateName: 'מברשת שיניים לילדים' }), { ok: true });
  assert.deepEqual(missing(six, brush('מברשת שיניים לילדים מגיל 6-9 סופט')), { ok: true });
  assert.equal(missing(six, brush('אורל בי מברשת שיניים לילדים 0-2')).reason, 'variant');
  // `_unknown: pass`: a kids' brush that states no band is not refused (P4 dropped a strict age kind for this)
  assert.deepEqual(missing(six, brush('מברשת שיניים קולגייט ילדים')), { ok: true });
  assert.deepEqual(missing(six, brush('מברשת שיניים לילדים עם שעון 4-8 אורביטול')), { ok: true });
  // and a brush that states none accepts every band
  assert.deepEqual(missing(brush('מברשת שיניים לילדים'), brush('מברשת שיניים ילדים בארבי לגילאי 2-5')), { ok: true });
  // a pack count is not an age: "6 יח" after "ילדים" states nothing
  assert.deepEqual(missing(brush('אורל בי מברשת שיניים לילדים 3-5'), brush('מברשות שיניים לילדים 6 יח')), { ok: true });
});

test('goat-cheese-other: a log accepts only a log, read from the chain\'s name when the catalogue name omits it', () => {
  const cheese = (name, grams, more) => pack('goat-cheese-other', 'חלב וביצים', name, g(grams), more);
  const log = cheese('גליל גבינת עיזים מה עז משק צוריאל 180 גרם', 180);
  // R3 #126, shufersal: the 5% tub led for the log
  assert.equal(missing(log, cheese('גבינת עז מה 5% יעקבס 250 גרם', 180), { candidateName: 'גבינת עז מה 250 גרם' }).reason, 'variant');
  assert.deepEqual(missing(log, cheese('גבינת פרומעז עיזים 22% גד 180 גרם', 180), { candidateName: 'גליל גבינת עיזים16% 180ג' }), { ok: true, caveats: ['percent-unconfirmed'], confirmOnly: true }); // (6.12.2026, Naor ruling 4: a fat percent stated on one side only is percent-unconfirmed, confirm-only)
  assert.deepEqual(missing(log, cheese('גבינת עיזים מיני בושה סואניון 125 גרם', 180)), { ok: true });
  // a tub accepts a log (unknown on the shopper's side); the spread / semi-hard kinds still apply - but a 5% tub does
  // not accept a log whose names state no fat (ruling 10, 22.11.2026: an unknown percent never qualifies)
  assert.equal(missing(cheese('גבינת עז מה 5% יעקבס 250 גרם', 250), cheese('גליל גבינת עיזים מה עז משק צוריאל 180 גרם', 250)).caveats?.[0], 'percent-unconfirmed'); // (6.12.2026, Naor ruling 4: a fat percent stated on one side only is percent-unconfirmed, confirm-only)
  assert.deepEqual(missing(cheese('גבינת עז מה 250 גרם', 250), cheese('גליל גבינת עיזים מה עז משק צוריאל 180 גרם', 250)), { ok: true });
});

test('pasta-other: long strands and nests against short shapes; a shape nobody listed passes', () => {
  const pasta = (name, more) => pack('pasta-other', 'שימורים', name, g(500), more);
  const girandole = pasta('ברילה גירנדולה 500גרם');
  // R5 #23, osherad: Bavette nests for girandole
  assert.equal(missing(girandole, pasta('ברילה בבטה מס13 500 גרם'), { candidateName: 'פסטה ברילה בבטה מס 1' }).reason, 'variant');
  assert.deepEqual(missing(girandole, pasta('פסטה תלתלים אסם 500 גרם')), { ok: true });
  assert.deepEqual(missing(girandole, pasta('פסטה אליציה מס.56 500 גר Agnesi')), { ok: true });
  assert.equal(missing(pasta('פסטה קן לציפור דק 50'), pasta('פסטה רגיה 19 תלתל תומר 500 גרם')).reason, 'variant');
  // the grain kinds of 3.11 are untouched
  assert.equal(kind('סקיני פסטה פנה 270 גרם', 'pasta-other'), 'konjac');
});

test('thyme: a packed fresh herb accepts only a fresh pack; a bare "טימין" still accepts the jar (ruling 2.10)', () => {
  const thyme = (name, size = null) => pack('thyme', 'ירקות ופירות', name, size);
  const packed = thyme('טימין ארוז');
  const soft = (product, candidate) => compatible({ product, candidate, requireSize: true, purpose: 'missing' });
  // R4 #2, shufersal: the 20 g spice jar was offered for the fresh pack
  assert.equal(soft(packed, thyme('טימין 20 גרם', g(20))).reason, 'variant');
  assert.equal(soft(packed, thyme('טימין יחידה')).ok, true);
  assert.equal(soft(thyme('טימין'), thyme('טימין 30 גרם', g(30))).ok, true);
});

// --- 3. kinds and diet spellings -----------------------------------------------------------------------------------

test('jachnun: baked is a kind; the raw roll, however the chain writes it, is the plain product', () => {
  for (const [name, k] of [['גחנון אפוי רמי לוי 600 גרם', 'baked'], ["ג'חנון אפוי למיקרוגל שלושת האופים 650 גרם", 'baked'], ["מיני ג'חנון אפוי 650 גרם", 'baked'],
    ["ג'חנון לאפיה בתנור מעדנות 700 גרם", null], ['גחנון לאפייה650ג Bakery', null], ['גחנון רמי לוי 750 גרם', null], ['גחנון בצק לאפיה 700גרם', null]]) assert.equal(kind(name, 'jachnun'), k, name);
  const roll = (name, grams) => pack('jachnun', 'קפואים', name, g(grams));
  const raw700 = roll("ג'חנון לאפיה בתנור מעדנות 700 גרם", 700);
  // R3 #112, ramilevy: the baked own-label roll was the "cheaper" offer for dough to bake
  assert.equal(cheaper(raw700, roll('גחנון אפוי רמי לוי 600 גרם', 600)).reason, 'variant');
  assert.deepEqual(cheaper(raw700, roll('גחנון רמי לוי 750 גרם', 750)), { ok: true });
});

test('scouring-pad: flat cut pads are a kind apart from the sponge pad', () => {
  for (const [name, k] of [['כריות קרצוף חתוכות 12 יחידות', 'cut'], ['סרטי קרצוף', 'cut'], ['כריות יפניות 6יח XPO', null], ["כריות קרצוף לכלים 6 יח' TNX", null],
    ['כריות קרצוף לשבת 2י XPO', null], ['כריות קרצוף נירוסטה 2 יח TNX', 'steel-wool']]) assert.equal(kind(name, 'scouring-pad'), k, name);
  const pad = (name, n) => pack('scouring-pad', 'ניקיון וטואלטיקה', name, units(n));
  // R3 #21, shufersal: the 12 cut pads led for a 6-pack of sponge pads
  const sponge = pad('כריות הפלא לניקוי כלים עם פס הקרצוף הירוק, 6 יח', 6);
  assert.equal(missing(sponge, pad('כריות קרצוף חתוכות 12 יחידות', 12)).reason, 'variant');
  assert.deepEqual(missing(sponge, pad('שישיית כרית יפנית ניקול 6 יחידות', 6)), { ok: true });
});

test('corn-canned: "מתוק" is the corn itself; baby corn, popcorn kernels, roasted and light corn are kinds', () => {
  for (const [name, k] of [['תירס גמדי שלם 410 גרם', 'baby'], ['ויליפוד תירס גמדי שלם במי מלח 410 גרם', 'baby'], ['גרעיני תירס להכנת פו', 'popcorn'],
    ['תירס קלוי בקופסא 200 גרם', 'roasted'], ['גרעיני תירס קל 400 גרם', 'light'], ['יכין גרעיני תירס מתוק 335 גרם', null], ['גרעיני תירס 800 ג', null]]) assert.equal(kind(name, 'corn-canned'), k, name);
  assert.deepEqual(variantSignature('יכין גרעיני תירס מתוק 335 גרם', r, 'corn-canned'), []);
  const corn = (name, grams) => pack('corn-canned', 'שימורים', name, g(grams));
  // R3 #16, osherad: the sugar-free corn of another maker was refused on variant ("מתוק" on one side only)
  const sugat = corn('סוגת גרעיני תירס מתוק ללא תוספת סוכר 340 גרם', 340);
  assert.deepEqual(missing(sugat, corn('תירס מהשדה בלי תוספת סוכר יכין 550 גרם', 550), { candidateName: 'תירס גרעינים מהשדה ל' }), { ok: true, caveats: ['other-size'] });
  assert.equal(missing(sugat, corn('יכין גרעיני תירס מתוק 335 גרם', 335)).reason, 'diet');
  const plain = corn('יכין גרעיני תירס מתוק 335 גרם', 335);
  assert.deepEqual(missing(plain, corn('גרעיני תירס 340 גרם', 340)), { ok: true });
  assert.equal(missing(plain, corn('תירס גמדי 400 גרם', 400)).reason, 'variant');
  assert.equal(missing(plain, corn('גרעיני תירס להכנת פו', 340)).reason, 'variant');
  // sweet stays a stated taste everywhere else (ruling 2.10)
  assert.ok(variantSignature('חמוצים מתוקים 500 גרם', r, 'pickles').includes('מתוק'));
  assert.ok(variantSignature('רוטב צ\'ילי מתוק', r, null).includes('מתוק'));
});

test('diet: gluten-free and sugar-free as the chains abbreviate them, and keto as a diet of its own', () => {
  const diet = (name) => dietSignature(name, r);
  for (const name of ['לחמניות מיני ללא גלו', 'לחמניות מיני לא גלוטן420', 'פסטה קפליני ללא גלוטן 250 גרם']) assert.ok(diet(name).includes('gluten-free'), name);
  // The abbreviation לל"ג is read like the words (23.11: 149 names write it, and a gluten-free wafer was getting
  // ordinary ones). On a chocolate bar it is a line on the wrapper and no variant (diet._notADiet): reading it there
  // left the Elite cornflakes bar with no stand-in (audit finding 225).
  assert.deepEqual(diet('וופל ציפוי שוקולד ופיצפוצי אורז לל"ג'), ['gluten-free']);
  assert.deepEqual(diet('שוקולד פרה חלב קורנפלקס לל"ג 100 גרם'), ['gluten-free']);
  assert.deepEqual(dietSignature('שוקולד פרה חלב קורנפלקס לל"ג 100 גרם', r, 'chocolate-bar-milk'), []);
  for (const name of ['ביסקוויט ללת"ס גולון גלטה מריה 400 גר', 'וופל בלגי שוקו לל"ס רמי לוי 200 גרם', 'טוסו עוגיות אגוזי לוז 200 גר לל"ת', 'טוסו שוקולד מריר ללתס 100 גר`'])
    assert.ok(diet(name).includes('sugar-free'), name);
  assert.deepEqual(diet('לחמניות לס קיטו 390 גרם'), ['low-carb']);
  // לל"ת before מלח is "no added salt" - the regular butter, not a sugar-free one (the bare לל"ת is read only when
  // no salt follows it; the chains cut the word to "מל")
  for (const name of ['חמאה לל"ת מלח 200 גרם', 'חמאה בלגית לל"ת מלח 200ג', 'מרגרינה לל"ת מלח לאפיה ובישול', 'תערובת תיבול לל"ת מל']) assert.ok(!diet(name).includes('sugar-free'), name);
  const butter = (name) => pack('butter', 'חלב וביצים', name, g(200));
  assert.equal(cheaper(butter('חמאה 200 גרם'), butter('חמאה לל"ת מלח 200 גרם')).ok, true);
  // near-misses
  for (const name of ['לחמניות רגילות 75גר 10 יח', 'מארז 3 מברשות שיניים הלו קיטי - רמי לוי', 'מרק ללא גלוטמט 400 גרם', 'ללא גלידה']) assert.deepEqual(diet(name), [], name);
  // R5 #85, shufersal: gluten-free and keto rolls were listed for a plain sandwich roll
  const roll = (name, grams) => pack('bread-rolls', 'מאפים ולחם', name, g(grams));
  const sandwich = roll('מארז רביעיית סנדוויץ פרנה רוסטיק', 400);
  assert.equal(missing(sandwich, roll('לחמניות מיני ללא גלו', 420), { candidateName: 'לחמניות מיני לא גלוטן420' }).reason, 'diet');
  assert.equal(missing(sandwich, roll('לחמניות לס קיטו 390 גרם', 390)).reason, 'diet');
});

// --- 28.11.2026: `_candidateUnknown: assumed` (receipt audit 101, review of owner ruling 15) ----------------------

test('compileRules: `_candidateUnknown` takes only "assumed", and only on an `_unknown: pass` axis with no _more, _mismatch or _asKind', () => {
  const axis = (values) => ({ variant: { axes: { x: { a: values } } } });
  assert.throws(() => compileRules(axis({ _unknown: 'pass', _candidateUnknown: 'maybe', v: ['אאא'] })), /_candidateUnknown = "maybe"/);
  assert.throws(() => compileRules(axis({ _candidateUnknown: 'assumed', v: ['אאא'] })), /_candidateUnknown needs _unknown: pass/);
  assert.throws(() => compileRules(axis({ _unknown: 'pass', _candidateUnknown: 'assumed', _mismatch: 'other-flavour', v: ['אאא'] })), /_candidateUnknown needs|_mismatch/);
  const [compiled] = compileRules(axis({ _unknown: 'pass', _candidateUnknown: 'assumed', v: ['אאא'] })).variantAxesByConcept.get('x');
  assert.deepEqual([compiled.unknownPasses, compiled.unknownAssumed], [true, true]);
});

test("a Japanese scouring pad is a cleaning pad like any other (Naor 1.12.2026, reversing receipt audit 101)", () => {
  // Naor: "היפני זה סתם חרטוט אין טעם לשום היגיון ליפני זה כרית ניקוי נקודה" - the japanese axis was removed
  // R1 #18 (receipt audit 101): ramilevy sells 'כריות יפניות' and plain 'כריות קרצוף' side by side - the 10 plain pads
  // at 5.20 led the exact Japanese 4-pack once the price band's lower side stopped refusing them (owner ruling 15)
  const pad = (name, n) => pack('scouring-pad', 'בית וכלים', name, units(n), { brand: 'רמי לוי' });
  const japanese = pad('כריות יפניות רמי לוי 4 יח', 4);
  const plain = pad('כריות קרצוף רמי לוי 10 יח', 10);
  const verdict = missing(japanese, plain);
  assert.equal(verdict.ok, true);
  assert.equal(verdict.assumed, undefined, 'the same product');
  assert.deepEqual(cheaper(japanese, pad('כריות קרצוף 4 יח', 4)), { ok: true }, 'a cheaper offer too');
  // another Japanese pack is the same product; a line that does not say Japanese takes either (unknown on its side)
  assert.equal(missing(japanese, pad('כריות יפניות רמי לוי 9 יח', 9)).assumed, undefined);
  assert.equal(missing(plain, pad('כריות יפניות רמי לוי 9 יח', 9)).assumed, undefined);
  assert.deepEqual(cheaper(plain, pad('כריות יפניות 10 יח', 10)), { ok: true });
});
