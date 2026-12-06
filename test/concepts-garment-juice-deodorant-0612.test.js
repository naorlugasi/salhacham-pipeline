// 6.12.2026: the backend's same-data check and the measurement of ruling 8's fill-only form.
// A garment is in no food department (waffle-knit pyjamas sat in the wafers concept and the snacks aisle); a single-fruit
// juice's own fruit is the product, not a flavour, and its colour is stated or not; a deodorant is men's or women's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readConcepts } from '../src/catalog/concepts.js';
import { categorize } from '../src/catalog/categorize.js';
import { compatible, variantSignature, rules } from '../src/pricing/substituteRules.js';

test('a garment matches no food concept and lands in no food department', () => {
  for (const name of ['סט פיגמה פייר קרדין וופל', 'חולצת וופל ארוכה', 'אוברול וופל דובון', 'מכנסים כותנה ליקרה 5 כיסים CD13 חאקי 42']) {
    const { hits } = readConcepts(name);
    assert.deepEqual(hits.map((c) => c.id), [], name);
    assert.ok(!['חטיפים וממתקים', 'משקאות'].includes(categorize(name, null)), name);
  }
  // the waffle itself, diaper pants, T-shirt trash bags and a pigment eye shadow are untouched
  assert.deepEqual(readConcepts('וופל במילוי קרם וניל 200 גרם').hits.map((c) => c.id), ['wafers']);
  assert.equal(categorize('מכנסונים בייבי דריי פמפרס מידה 4', null), 'תינוקות');
  assert.deepEqual(readConcepts('צללית פיגמנט בתפזורת 119').hits.map((c) => c.id), ['eye-shadow']);
});

const drink = (name, conceptId, ml = 1000) => ({ name, conceptId, category: 'משקאות', isWeighted: false, size: { value: ml, unit: 'ml', count: 1 } });
const run = (a, b, purpose = 'cheaper') => compatible({ product: a, candidate: b, requireSize: true, sizeUnit: 'ml', purpose, qty: 1 });

test('grape juice: its own grapes are no flavour; its colour is an axis; other juices keep their fruit', () => {
  assert.equal(run(drink('מיץ ענבים אדום 1 ליטר', 'juice-grape'), drink('תירוש אדום 1 ליטר', 'juice-grape')).ok, true);
  assert.equal(run(drink('תירוש 1 ל לבן 100%', 'juice-grape'), drink('תירוש מיץ ענבים אדום', 'juice-grape')).reason, 'variant');
  assert.equal(run(drink('מיץ ענבים 1 ליטר', 'juice-grape'), drink('מיץ ענבים אדום 1 ליטר', 'juice-grape')).ok, true, 'unstated passes');
  assert.equal(run(drink('מיץ תפוזים 1 ליטר', 'juice-orange'), drink('מיץ תפוזים מנגו 1 ליטר', 'juice-orange')).reason, 'variant');
  assert.equal(run(drink('מיץ תפוזים 100% 1 ליטר', 'juice-orange'), drink('מיץ תפוגזר 1 ליטר פריניב', 'juice-orange')).ok, false, 'orange-carrot is not plain orange');
});

test('a deodorant is men\'s or women\'s when its name says so', () => {
  const d = (name) => ({ name, conceptId: 'deodorant', category: 'טיפוח ויופי', isWeighted: false, size: { value: 150, unit: 'ml', count: 1 } });
  assert.equal(run(d('ספריי אקס לגבר בלאק 150 מל'), d('דאודורנט ספריי לאישה 150 מל')).reason, 'variant');
  assert.equal(run(d('ספריי אקס לגבר 150 מל'), d('דאודורנט ספריי 150 מל')).ok, false, 'a stated gender refuses a silent candidate as a cheaper offer (main session 6.12.2026)');
  assert.equal(run(d('דאודורנט ספריי 150 מל'), d('ספריי אקס לגבר 150 מל')).ok, true, 'a line stating none takes any');
});

// Main session 6.12.2026, the gap classes ruling 8's measurement showed - every one of them live on the missing route,
// which already reads the chains' names.
const item = (name, conceptId, size, category = 'x') => ({ name, conceptId, category, isWeighted: false, size });
const g = (v) => ({ value: v, unit: 'g', count: 1 }); const ml = (v) => ({ value: v, unit: 'ml', count: 1 });
const both = (a, b, unit) => ['missing', 'cheaper'].map((purpose) => compatible({ product: a, candidate: b, requireSize: true, sizeUnit: unit, purpose, qty: 1 }));

test('carob is a taste of its own; an assortment answers an assortment; a blended juice is not the plain one', () => {
  for (const v of both(item('ממרח שוקולד השחר 500 גרם', 'chocolate-spread', g(500)), item('ממרח חרובים ט.שוקולד 500 גרם', 'chocolate-spread', g(500)), 'g')) assert.equal(v.ok, false);
  for (const v of both(item('מיקס חטיפי מיני מארז 400 גר', 'chocolate-bar-snack', g(400)), item('חטיף שוקולד חלב 400 גר', 'chocolate-bar-snack', g(400)), 'g')) assert.equal(v.ok, false);
  assert.equal(both(item('בונבוניירת מרסי מבחר טעמים 250 גרם', 'chocolate-gift-box', g(250)), item('בונבוניירה אסורטי 250 גרם', 'chocolate-gift-box', g(250)), 'g')[1].ok, true, 'מבחר and אסורטי are one word');
  assert.equal(both(item('מגבת מטבח מיקס צבעים', 'towel-kitchen', { value: 1, unit: 'unit', count: 1 }), item('מגבת מטבח', 'towel-kitchen', { value: 1, unit: 'unit', count: 1 }), 'unit')[1].ok, true, 'outside food a colour assortment is no variant');
  for (const v of both(item('מיץ תפוז גזר 1 ליטר', 'juice-orange', ml(1000)), item('מיץ תפוזים סחוט 1 ליטר', 'juice-orange', ml(1000)), 'ml')) assert.equal(v.ok, false);
  for (const v of both(item('מיץ תפוגזר 1 ליטר', 'juice-orange', ml(1000)), item('מיץ תפוזים סחוט 1 ליטר', 'juice-orange', ml(1000)), 'ml')) assert.equal(v.ok, false);
});

test('salt: what it is is the kind, the grain an axis', () => {
  const s = (n) => item(n, 'salt', g(1000));
  for (const v of both(s('מלח ים יבש 1 ק"ג'), s('מלח שולחן 1 ק"ג'), 'g')) assert.equal(v.ok, false);
  assert.equal(both(s('מלח הימלאיה גס 1 ק"ג'), s('מלח הימלאיה דק 1 ק"ג'), 'g')[1].reason, 'variant');
  assert.equal(both(s('מלח הימלאיה 1 ק"ג'), s('מלח הימלאיה דק 1 ק"ג'), 'g')[1].ok, true, 'an unstated grain passes');
  assert.equal(both(s('מלח גורמה טוסקנה 1 ק"ג'), s('מלח דק 1 ק"ג'), 'g')[0].ok, false, 'seasoned');
  assert.equal(both(s('מלח הארץ מופחת נתרן 1 ק"ג'), s('מלח שולחן 1 ק"ג'), 'g')[0].ok, false, 'low-sodium');
  assert.equal(both(s('מלח הימלאיה דק תבליני מיימון 1 ק"ג'), s('מלח הימלאיה דק 1 ק"ג'), 'g')[1].ok, true, 'a maker is no seasoning');
});

test('spirits: an age statement; deodorant: a stated gender takes a silent candidate only as assumed on a missing line', () => {
  const w = (n) => item(n, 'whiskey', ml(700));
  for (const v of both(w('וויסקי סקוטי 12 שנה'), w('וויסקי סקוטי'), 'ml')) assert.equal(v.ok, false);
  assert.equal(both(w('וויסקי סקוטי 12 שנה'), w('וויסקי סקוטי 18 שנה'), 'ml')[1].reason, 'variant');
  assert.equal(both(w('וויסקי סקוטי'), w('וויסקי סקוטי 12 שנה'), 'ml')[1].ok, true, 'a line stating no age takes any');
  const d = (n) => item(n, 'deodorant', ml(150), 'טיפוח ויופי');
  const [missing, cheaper] = both(d('דאו ספריי לאישה 150 מל'), d('דאו ספריי apollo 150 מל'), 'ml');
  assert.deepEqual([missing.ok, missing.assumed, cheaper.ok], [true, true, false]);
});

test('the coined coconut ice-cream names read as coconut (backend, ruling 8\'s narrow measurement)', () => {
  const ic = (n) => item(n, 'icecream-tub', ml(1400));
  for (const v of both(ic("גלידה ל'קרמריה קוקילידה 1.4 ליטר"), ic('בליסימו וניל צרפתי 1.4 ליטר'), 'ml')) assert.equal(v.ok, false);
  assert.equal(both(ic('גלידה קוקולידה 1.4 ליטר'), ic('גלידה בטעם קוקוס 1.4 ליטר'), 'ml')[1].ok, true);
});

// Main session 6.12.2026, the last round before the final ruling-8 sample - live-route fixes in their own right.
test('kubbeh is not a dumpling; plural and singular flavour forms read alike', () => {
  const m = (n) => item(n, 'meat-filled-pastry', g(1000));
  for (const v of both(m('כיסונים במילוי בשר 1 ק"ג'), m('קובה למרק במילוי בשר 1 ק"ג'), 'g')) assert.equal(v.ok, false);
  assert.equal(both(m('קובה מרק במילוי בשר 1 ק"ג'), m('קובה חמוסטה מילוי בשר 1 ק"ג'), 'g')[1].ok, true);
  for (const [a, b] of [['מיץ רימונים', 'מיץ רימון'], ['ריבת שזיפים', 'ריבת שזיף'], ['שוקולד חלב צימוק', 'שוקולד חלב צימוקים']]) assert.deepEqual(variantSignature(a, rules(), 'x'), variantSignature(b, rules(), 'x'), a);
});

test('coffee: latte, protein and cold instant are kinds of iced coffee; granulated is not freeze-dried', () => {
  const ic = (n) => item(n, 'iced-coffee-drink', ml(240));
  for (const v of both(ic('מאסטר קפה לאטה 240 מ"ל'), ic('משקה קפה קר 240 מ"ל'), 'ml')) assert.equal(v.ok, false);
  for (const v of both(ic('משקה חלבון GO אייס קפה 240 מ"ל'), ic('משקה קפה קר 240 מ"ל'), 'ml')) assert.equal(v.ok, false);
  const ci = (n) => item(n, 'coffee-instant', g(100));
  for (const v of both(ci('קפה נמס מיובש בהקפאה 100 גרם'), ci('קפה נמס מגורען 100 גרם'), 'g')) assert.equal(v.ok, false);
});

test('chocolate format and toilet soap balls are kinds', () => {
  const ch = (n) => item(n, 'chocolate-bar-milk', g(150));
  for (const v of both(ch('פרליני שוקולד חלב 150 גר'), ch('שוקולד חלב 150 גרם'), 'g')) assert.equal(v.ok, false);
  for (const v of both(ch('מטבעות שוקולד חלב 150 גרם'), ch('שוקולד חלב 150 גרם'), 'g')) assert.equal(v.ok, false);
  const tb = (n) => item(n, 'toilet-cleaner-block', { value: 3, unit: 'unit', count: 1 });
  for (const v of both(tb('סבון אסלה מוצק כחול 3 יח'), tb('כדוריות סבון אסלה 3 יח'), 'unit')) assert.equal(v.ok, false);
});
