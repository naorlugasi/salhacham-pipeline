import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compatible, compileRules, formSignature, rules, RULES_FILE } from '../src/pricing/substituteRules.js';

/**
 * 22.11.2026 - receipt audit, phase 2 (step r1-en-form-signature). The form check read name words only, and its
 * words misfired:
 *
 *  1. The brand and the manufacturer leave a name before its form is read ("גוש חלב" is Tnuva's brand, not a
 *     block of cheese).
 *  2. A concept whose id says frozen is frozen by definition wherever the word sits in the id (frozen-vegetables,
 *     herbs-frozen-basil), and `form._notAForm` names the words that are no second form inside a concept
 *     ("מבושלת" on frozen white beans, "ביסקוויט" in the biscuit concepts).
 *  3. The catalogue's `attrs.state` / `attrs.form` are read: the candidate is what every chain's name of its
 *     barcode says, the shopper's attribute only ever agrees with a candidate (it never refuses a silent one).
 *  4. Unknown passes on the shopper's side only, and only for the groups `form._unstated` lists for the
 *     department or the concept; such a candidate is `assumed` (it never leads).
 * Every name below is a real chain or catalogue name.
 */
const r = rules();
const raw = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
const g = (value, count = 1) => ({ value, unit: 'g', count });
const pack = (conceptId, category, name, size, more = {}) => ({ name, conceptId, category, isWeighted: false, size, ...more });
const missing = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: true, purpose: 'missing', ...more });
const cheaper = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: true, purpose: 'cheaper', ...more });

test('rules.json form: the axes hold only form groups, each on one axis, and equal the lists attrs.js reuses', () => {
  const attributes = JSON.parse(readFileSync(new URL('../config/attributes.json', import.meta.url), 'utf8'));
  assert.deepEqual(raw.form._axes.state, attributes.state.reuseForm);
  assert.deepEqual(raw.form._axes.shape, attributes.form.reuseForm);
  assert.throws(() => compileRules({ form: { sliced: ['פרוס'], _axes: { shape: ['sliced', 'grated'] } } }), /not a form group/);
  assert.throws(() => compileRules({ form: { sliced: ['פרוס'], _axes: { shape: ['sliced'], state: ['sliced'] } } }), /two axes/);
  assert.throws(() => compileRules({ form: { sliced: ['פרוס'], _unstated: { 'מאפים ולחם': ['slised'] } } }), /not a form group/);
  assert.throws(() => compileRules({ form: { sliced: ['פרוס'], _notAForm: { x: ['cooked'] } } }), /not a form group/);
  // a rule set without the new keys reads names only, each group on its own - the engine before 22.11
  const bare = compileRules({ form: { sliced: ['פרוס'] } });
  assert.equal(bare.formAttrAxes.length, 0);
  assert.equal(bare.formUnstated.size, 0);
});

// --- 1. the brand is never a form word -------------------------------------------------------------------------

test('formSignature: the brand and the manufacturer are stripped, whole phrase only', () => {
  const name = 'גוש חלב גבינה צהובה פרוסה 28% תנובה 200 גרם';
  assert.deepEqual(formSignature(name), ['block', 'sliced']);
  assert.deepEqual(formSignature(name, r, ['גוש חלב', 'תנובה']), ['sliced']);
  // a real block keeps its word when the brand is another one
  assert.deepEqual(formSignature('גבינת צדר בלוק במשקל', r, ['גד']), ['block']);
  // a brand that is one word and itself a form word cannot be told from the form: it stays
  assert.deepEqual(formSignature('טרי עוף שלם', r, ['טרי']), ['fresh', 'whole']);
  // a filler brand strips nothing
  assert.deepEqual(formSignature('גבינה מגורדת כללי', r, ['כללי']), ['grated']);
});

test('sliced yellow cheese 28% 200 g finds the sliced 28% pack of another brand (R1 #25, osherad)', () => {
  const cheese = (name, brand, more = {}) => pack('yellow-cheese-block', 'חלב וביצים', name, g(200), { brand, ...more });
  const gush = cheese('גוש חלב גבינה צהובה פרוסה 28% תנובה 200 גרם', 'גוש חלב', { manufacturer: 'תנובה' });
  const noam = cheese('נעם גבינה צהובה פרוסה 28% טרה 200 גרם', 'נעם', { manufacturer: 'טרה', attrs: { form: 'sliced' } });
  assert.deepEqual(missing(gush, noam, { candidateName: 'פרוסות גבינה נעם קלא' }), { ok: true });
  assert.deepEqual(cheaper(gush, noam), { ok: true });
  // ... and still not a block of the same cheese, nor a grated bag
  assert.equal(missing(gush, cheese('גבינה צהובה עמק 28% גוש 200 גרם', 'עמק')).reason, 'form');
  assert.equal(missing(gush, cheese('גבינה צהובה מגורדת 28% 200 גרם', 'עמק')).reason, 'form');
  // the catalogue's own attribute is not believed when the brand is what spells it (attrs.js does not strip it)
  const plain = cheese('גוש חלב גבינה צהובה 28% 200 גרם', 'גוש חלב', { attrs: { form: 'block' } });
  assert.deepEqual(missing(cheese('גבינה צהובה עמק 28% 200 גרם', 'עמק'), plain), { ok: true });
});

// --- 2. frozen by definition, and words that are no second form -------------------------------------------------

test('frozen-vegetables is frozen by definition: fine peas find the frozen peas whose name omits the word (R3 #111)', () => {
  const veg = (name, grams, brand, more = {}) => pack('frozen-vegetables', 'מעדנייה', name, g(grams), { brand, ...more });
  const peas = veg('אפונה עדינה מוקפאת', 600, 'שדה בשקית', { attrs: { state: 'frozen' } });
  assert.deepEqual(missing(peas, veg('אפונה עדינה סנפרוסט 600 גרם', 600, 'סנפרוסט'), { candidateName: 'אפונה עדינה סנפרוסט' }), { ok: true });
  assert.deepEqual(cheaper(veg('אפונה עדינה סנפרוסט 600 גרם', 600, 'סנפרוסט'), peas), { ok: true });
  // "מבושלת" on a frozen legume is not a second form (R5 #72): the 800 g pack is another size, nothing else
  const beans = veg('שעועית לבנה קפואה 600 גרם יכין מהדרין', 600, 'יכין', { attrs: { state: 'frozen' } });
  const cooked = veg('שעועית לבנה מבושלת סנפרוסט 800 גרם', 800, 'סנפרוסט', { attrs: { state: 'cooked' } });
  assert.deepEqual(missing(beans, cooked, { candidateName: 'שעועית לבנה מבושלת 800 גר סנפרוסט' }), { ok: true, caveats: ['other-size'] });
  // the kind still decides: peas are not white beans, with or without the form check
  assert.equal(missing(beans, peas).reason, 'variant');
  // every id that says frozen counts, wherever the word sits
  const herb = (name, more = {}) => pack('herbs-frozen-basil', 'מעדנייה', name, g(80), more);
  assert.deepEqual(missing(herb('בזיליקום קפוא קוביות דורות 80 גרם'), herb('בזיליקום קוביות 80 גרם')), { ok: true });
  // outside such a concept "מבושל" is still a form, and so is the frozen word
  const beet = (name) => pack('beet', 'ירקות ופירות', name, g(500));
  assert.equal(missing(beet('סלק 500 גרם'), beet('סלק מבושל 500 גרם')).reason, 'form');
  assert.equal(missing(beet('סלק 500 גרם'), beet('סלק קפוא 500 גרם')).reason, 'form');
});

test('across a family a frozen-by-definition concept never meets a concept that is not', () => {
  const product = pack('frozen-vegetables', 'מעדנייה', 'אפונה עדינה מוקפאת', g(600));
  const fresh = pack('peas-fresh', 'מעדנייה', 'אפונה טרייה 600 גרם', g(600));
  assert.equal(missing(product, fresh).reason, 'form');
  assert.equal(missing(fresh, product).reason, 'form');
});

test('a truncated "קפו" at the end of a chain name is the frozen word', () => {
  assert.deepEqual(formSignature('בשר מס 2 אונטריפ קפו'), ['frozen']);
  assert.deepEqual(formSignature('קפוצינו 200 גרם'), []);
});

test('"ביסקוויט" is the product itself in the biscuit concepts, and still a form everywhere else', () => {
  const biscuit = (name) => pack('biscuit-petit-beurre', 'חטיפים וממתקים', name, g(500));
  assert.deepEqual(formSignature('ביסקוויט פתי בר 500 גר'), ['wafer']);
  assert.deepEqual(missing(biscuit('ביסקוויט פתי בר 500 גר'), biscuit('פתי בר 500 גרם')), { ok: true });
  assert.deepEqual(cheaper(biscuit('פתי בר 500 גרם'), biscuit('ביסקוויט פתי בר 500 גר')), { ok: true });
  // Ruling 5 (Naor 22.11.2026) replaces ruling X513 (R5 #21): in a chocolate snack 'ביסקוויט' is the filling of
  // the Click bag, a flavour (rules.json form._notAForm, variant.concepts) - the same brand's other filling is the
  // last-resort other-flavour offer, never the same product.
  assert.deepEqual(formSignature('קליק ביסקוויט 65 גרם', undefined, ['קליק']), ['wafer'], 'still the wafer word everywhere else');
  const click = (name) => pack('chocolate-filled-snack', 'חטיפים וממתקים', name, g(65), { brand: 'קליק' });
  assert.deepEqual(missing(click('קליק ביסקוויט 65 גרם'), click('קליק עוגי 65 גרם')), { ok: true, caveats: ['other-flavour'] });
  assert.equal(cheaper(click('קליק ביסקוויט 65 גרם'), click('קליק עוגי 65 גרם')).reason, 'variant');
});

// --- 3. the catalogue's attributes ------------------------------------------------------------------------------

test('a candidate is what the catalogue says of its barcode: sliced gouda with no slice word is not a wedge (R3 #127)', () => {
  const gouda = (name, grams, brand, more = {}) => pack('gouda-cheese', 'חלב וביצים', name, g(grams), { brand, ...more });
  const wedge = gouda('משולש גאודה בקר 200 גר', 200, 'גד');
  const resealable = gouda('נעם גאודה פתיחה חוזרת 200 גרם', 200, 'נעם', { attrs: { form: 'sliced' } });
  assert.equal(missing(wedge, resealable, { candidateName: 'גאודה נעם פתיחה חוזר' }).reason, 'form');
  assert.equal(cheaper(wedge, resealable).reason, 'form');
  // a gouda nobody calls sliced is still the stand-in
  assert.deepEqual(missing(wedge, gouda('גבינת גאודה 200 גרם.', 200, 'הנרי ויליך')), { ok: true });
  // a shopper's pack that says sliced finds a pack the catalogue knows is sliced, whatever this chain calls it
  // (in a concept with no kind of its own for slices: gouda's `sliced` kind is still read from the names)
  const hearts = (name, more = {}) => pack('hearts-of-palm', 'שימורים', name, g(400), more);
  const sliced = hearts('לבבות דקל פרוסות 400 גרם');
  assert.equal(missing(sliced, hearts('לבבות דקל 400 גרם')).reason, 'form');
  assert.deepEqual(missing(sliced, hearts('לבבות דקל 400 גרם', { attrs: { form: 'sliced' } })), { ok: true });
  // one chain's "חתוך" against the catalogue's sliced: the attribute wins on its axis
  assert.equal(missing(sliced, hearts('לבבות דקל 400 גרם'), { candidateName: 'לבבות דקל חתוך' }).reason, 'form');
  assert.deepEqual(missing(sliced, hearts('לבבות דקל 400 גרם', { attrs: { form: 'sliced' } }), { candidateName: 'לבבות דקל חתוך' }), { ok: true });
  // a value rules.json has no group for is not read (fillet, strips, pickled, thawed)
  assert.deepEqual(missing(wedge, gouda('גבינת גאודה 200 גרם.', 200, 'הנרי ויליך', { attrs: { form: 'strips', state: 'pickled' } })), { ok: true });
});

test('the shopper\'s attribute agrees with a candidate that states it, and never refuses one that is silent', () => {
  const milk = (name, more = {}) => pack('milk-3', 'חלב וביצים', name, { value: 1, unit: 'l', count: 1 }, more);
  const bag = milk('חלב 3% שומן שקית 1 ליטר', { attrs: { state: 'fresh' } });
  const carton = milk('חלב 3% קרטון 1 ליטר');
  assert.deepEqual(cheaper(bag, carton), { ok: true });
  assert.deepEqual(cheaper(bag, milk('חלב טרי 3% 1 ליטר')), { ok: true });
  // a shopper's NAME that states it is as strict as before: an unmarked candidate is unknown (X105, X177)
  assert.equal(missing(milk('חלב טרי 3% 1 ליטר'), carton).reason, 'form');
  const fish = (name, more = {}) => ({ name, conceptId: 'salmon', category: 'בשר ועוף', isWeighted: true, size: null, ...more });
  const fresh = fish('פילה סלמון טרי אושר', { attrs: { state: 'fresh', form: 'fillet' } });
  assert.equal(missing(fresh, fish('פילה סלמון נורבגי')).reason, 'form');
  assert.equal(missing(fresh, fish('פילה סלמון קפוא')).reason, 'form');
  // ... but the catalogue may know what this chain's name omits
  assert.deepEqual(missing(fresh, fish('פילה סלמון נורבגי', { attrs: { state: 'fresh' } })), { ok: true });
});

test('a product the catalogue knows is frozen never gets a candidate that states fresh, whatever its department leaves out', () => {
  // The chain's short name hides the state; the barcode's other names say frozen (attrs.state). `_unstated` lets a
  // meat name leave "fresh" out, but that is for a product nobody knows the state of.
  const meat = (conceptId, name, more = {}) => ({ name, conceptId, category: 'בשר ועוף', isWeighted: true, size: null, ...more });
  const drumsticks = meat('chicken-drumsticks', 'שוקיים עוף מחיר לקילו', { attrs: { state: 'frozen' } });
  assert.equal(missing(drumsticks, meat('chicken-drumsticks', 'שוקיים עוף טרי')).reason, 'form');
  assert.equal(cheaper(drumsticks, meat('chicken-drumsticks', 'שוקיים עוף טרי')).reason, 'form');
  const shank = meat('beef-shank', 'שריר בקר מספר 8', { attrs: { state: 'frozen' } });
  assert.equal(missing(shank, meat('beef-shank', 'שריר בקר טרי מספר 8')).reason, 'form');
  // the candidate's own attribute counts as its statement
  assert.equal(missing(shank, meat('beef-shank', 'שריר בקר מספר 8', { attrs: { state: 'fresh' } })).reason, 'form');
  // a candidate that states the same, or nothing, still passes
  assert.deepEqual(missing(drumsticks, meat('chicken-drumsticks', 'שוקיים עוף קפוא')), { ok: true });
  assert.deepEqual(missing(drumsticks, meat('chicken-drumsticks', 'שוקיים עוף')), { ok: true });
  // with no attribute the name is unknown and the department's unstated word is assumed, as before
  assert.deepEqual(missing(meat('chicken-drumsticks', 'שוקיים עוף מחיר לקילו'), meat('chicken-drumsticks', 'שוקיים עוף טרי')), { ok: true, assumed: true });
  // the mirror: known fresh against a stated frozen
  assert.equal(missing(meat('chicken-drumsticks', 'שוקיים עוף', { attrs: { state: 'fresh' } }), meat('chicken-drumsticks', 'שוקיים עוף קפוא')).reason, 'form');
  // the same on the shape axis: a cheese the catalogue knows is sliced against one that states grated
  const cheese = (name, more = {}) => pack('yellow-cheese', 'חלב וביצים', name, g(200), more);
  assert.equal(missing(cheese('גבינה צהובה 28% 200 גרם', { attrs: { form: 'sliced' } }), cheese('גבינה צהובה 28% מגורדת 200 גרם')).reason, 'form');
});

// --- 4. unknown passes on the shopper's side only ---------------------------------------------------------------

test('a shopper\'s name that states nothing accepts a word its department may leave out - missing line only, assumed', () => {
  const milk = (name, more = {}) => pack('milk-3', 'חלב וביצים', name, { value: 1, unit: 'l', count: 1 }, more);
  assert.deepEqual(missing(milk('חלב 3% קרטון 1 ליטר'), milk('חלב טרי 3% 1 ליטר')), { ok: true, assumed: true });
  assert.equal(cheaper(milk('חלב 3% קרטון 1 ליטר'), milk('חלב טרי 3% 1 ליטר')).reason, 'form');
  const fish = (name, more = {}) => ({ name, conceptId: 'salmon', category: 'בשר ועוף', isWeighted: true, size: null, ...more });
  // R3 #116: the fresh fillet against the chains' "whole fresh fillet" rows
  assert.deepEqual(missing(fish('פילה סלמון טרי אושר'), fish('פילה סלמון שלם טרי')), { ok: true, assumed: true });
  assert.deepEqual(missing(fish('פילה סלמון טרי אושר'), fish('פילה סלמון טרי  פרימ')), { ok: true });
  // sliced is not a word a fish name leaves out, and frozen is never one
  assert.equal(missing(fish('פילה סלמון טרי אושר'), fish('פילה סלמון פרוס טרי')).reason, 'form');
  assert.equal(missing(fish('פילה סלמון'), fish('פילה סלמון קפוא')).reason, 'form');
  // a loaf against a sliced loaf; a cheese against slices is refused (X355: a wedge is not grated either)
  const bread = (name) => pack('bread-rye', 'מאפים ולחם', name, g(750));
  assert.deepEqual(missing(bread('לחם שיפון 100% 750 גרם'), bread('לחם שיפון 100% פרוס 750 גרם')), { ok: true, assumed: true });
  assert.equal(missing(bread('לחם שיפון 100% פרוס 750 גרם'), bread('לחם שיפון 100% 750 גרם')).reason, 'form');
  const parmesan = (name) => ({ name, conceptId: 'parmesan-cheese', category: 'חלב וביצים', isWeighted: true, size: null });
  assert.equal(missing(parmesan('קולאג 23% פרמזן חריץ תנובה'), parmesan('גבינת פרמזן מגורדת')).reason, 'form');
  // a word listed for one concept only: Turkish coffee is ground, instant coffee is not
  const coffee = (conceptId, name) => pack(conceptId, 'משקאות', name, g(200));
  assert.deepEqual(missing(coffee('coffee-turkish', 'קפה טורקי עלית 200 גרם'), coffee('coffee-turkish', 'קפה טורקי טחון 200 גרם')), { ok: true, assumed: true });
  assert.equal(missing(coffee('coffee-instant', 'קפה נמס 200 גרם'), coffee('coffee-instant', 'קפה טחון 200 גרם')).reason, 'form');
  // organic is on no axis and always written (X376)
  const tomato = (name) => pack('tomato-cherry', 'ירקות ופירות', name, g(250));
  assert.equal(missing(tomato('עגבניות שרי 250 גרם'), tomato('עגבניות שרי אורגני 250 גרם')).reason, 'form');
  // across a family nothing is assumed
  const other = { ...milk('חלב טרי 3% 1 ליטר'), conceptId: 'milk-1' };
  assert.equal(missing(milk('חלב 3% קרטון 1 ליטר'), other).reason, 'form');
});

test('"sliced" is a word a cold-cut name leaves out, not a word of the whole deli department', () => {
  const deli = (conceptId, name, grams) => pack(conceptId, 'מעדנייה', name, g(grams));
  assert.deepEqual(missing(deli('pastrami-other', 'פסטרמה הודו בדבש 300 גרם', 300), deli('pastrami-other', 'פסטרמה הודו בדבש פרוסה 300 גרם', 300)), { ok: true, assumed: true });
  assert.equal(cheaper(deli('pastrami-other', 'פסטרמה הודו בדבש 300 גרם', 300), deli('pastrami-other', 'פסטרמה הודו בדבש פרוסה 300 גרם', 300)).reason, 'form');
  // the department holds the freezer too: fries are not offered a "slices" cut on a guess
  assert.equal(missing(deli('fries-frozen', 'ציפס לתנור 1 קג', 1000), deli('fries-frozen', 'ציפס פרוסות זיגזג 1 קג', 1000)).reason, 'form');
});

test('every department or concept of form._unstated and form._notAForm is one the catalogue has', async () => {
  const { loadConcepts } = await import('../src/catalog/concepts.js');
  const concepts = loadConcepts();
  const known = new Set([...concepts.map((c) => c.id), ...concepts.map((c) => c.category)]);
  for (const key of [...Object.keys(raw.form._unstated), ...Object.keys(raw.form._notAForm)]) {
    if (!key.startsWith('_')) assert.ok(known.has(key), `rules.json form: "${key}" is neither a department nor a concept`);
  }
});
