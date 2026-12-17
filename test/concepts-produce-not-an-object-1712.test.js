// 17.12.2026 (QA on build 47cd8b9): a non-food object or a prepared product named after a fruit or a vegetable is not
// the fresh produce - the backend offered an apricot ice pop for apricots and loose mango for a lip tint.
import test from 'node:test';
import assert from 'node:assert/strict';
import { assignConcept, concepts } from '../src/catalog/concepts.js';

const list = concepts();
const of = (name) => assignConcept(name, list);
const PRODUCE = new Set(list.filter((c) => c.category === 'ירקות ופירות').map((c) => c.id));

test('an object named after a fruit is in no produce concept', () => {
  for (const n of ['טינט בגוון מנגו', 'טינט שפתיים ולחיים אפרסק', 'מעבה שפתיים דובדבן', 'קישוט לתלייה - אפרסק', 'קישוט תליה רימון', 'קולפן קישואון מעוצב',
    'דלי מטליות לנ.וחיטוי בנ.מלון בוטיק טאצ', 'ת.פנים אשכולית ורודה150מ', 'חמאת גוף-רימון 200']) assert.ok(!PRODUCE.has(of(n)), `${n} -> ${of(n)}`);
});

test('a prepared product or a drink named after produce is in no produce concept', () => {
  for (const n of ['קרח משמש', 'קרח אננס', 'קיש אישי כרובית 250', 'כרוב מותסס מאמוצקה 1', 'גזר בסגנון קוריאני 250 גרם', 'שום קונפי מרינה', 'שייק פרי מנגו',
    'אריזונה אוכמניות 1 ל', 'תפוזים אנדרוז 1.5 ל', 'מוגו מוגו מלון עם חתיכות גלי קוקוס 320 מ', 'מקלוני ירקות כרובית500', 'כהיל דובדבנים קירש ב']) assert.ok(!PRODUCE.has(of(n)), `${n} -> ${of(n)}`);
});

test('the produce itself stays', () => {
  for (const [n, id] of [['מנגו', 'mango-fresh'], ['אפרסק', 'peach'], ['משמש', 'apricot'], ['כרובית ארוזה יחידה', 'cauliflower'], ['שום יבש ארוז', 'garlic'],
    ['גזר ארוז', 'carrot'], ['מלון גולדן', 'melon'], ['אבטיח שלם', 'watermelon'], ['מארז לימון אורגני', 'lemon-fresh']]) assert.equal(of(n), id, n);
});

// QA 17.12: 7290011142001 is "לחם שיפון 550 גר" at two chains and "לחם אוקראינסקי 550 ג" at a third, and the third
// name voted it into bread-other. A Ukrainian loaf is a rye bread by name; Borodinsky keeps its own concept.
test('a Ukrainian loaf is a rye bread', () => {
  assert.equal(of('לחם אוקראינסקי 550 ג'), 'bread-rye');
  assert.equal(of('לחם בורודינסקי 750 ג'), 'bread-borodinsky');
  assert.notEqual(of('פלמני אוקראינסקי 600 גרם'), 'bread-rye');
});

// 17.12.2026 (products' own findings in the variety measure, main: "go ahead as general rules").
test('cassava, fakus and the Jerusalem artichoke are their own vegetables', () => {
  assert.equal(of('בטטה קסביה'), 'cassava');
  assert.equal(of('בטטה קוסביה'), 'cassava');
  assert.equal(of('מלפפון פקוס'), 'fakus');
  assert.equal(of('פקוס ערוגות המושב'), 'fakus');
  assert.equal(of('בטטה ירושלמית'), 'jerusalem-artichoke');
  assert.equal(of('בטטה'), 'sweet-potato');
  assert.equal(of('מלפפון בייבי'), 'cucumber');
});

test('a frozen line ("שדה בשקית", "פרוסטי") is not the fresh vegetable', () => {
  for (const n of ['במיה מיני שדה בשקית', 'במיה כפתורים שדה בשק', 'מיני כרובית שדה בשקי', 'מיני ברוקולי שדה בשק', 'מדליוני תרד שדה בשקי', 'במיה מיני פרוסטי 400']) assert.ok(!PRODUCE.has(of(n)), `${n} -> ${of(n)}`);
});

test('a ready pancake is a product of its own; a mix, a syrup and a pan are not', () => {
  for (const n of ['זוג פנקייק חלבון תוספת סירופ בטעם שוקולד', 'פנקייק אמריקאי מוכן מצונן שימרית', 'מיני פנקייק מצונן 300 גר', 'פנקייק חלבון בטעם טבעי 2*25 גרם']) assert.equal(of(n), 'pancake-ready', n);
  for (const n of ['תערובת להכנת פנקייק', 'סירופ פנקייק בוסקו 709 מ"ל', 'מחבת פנקייק סמיילי', 'מכשיר קרפ/פנקייק חשמלי BOSS Y8906 1200', 'קמח לפנקייק כרגיל 400 גרם', 'א.לפנקייק וואפל באטרמילק 907 ג הנגרי גיק']) assert.notEqual(of(n), 'pancake-ready', n);
});

// 17.12.2026 (QA): beef fat is not a cut of beef - a concept of its own, as lamb fat is; it left Shufersal's beef cuts with an empty line.
test('beef fat is its own concept, fresh and frozen; a fat percentage and rendered fat are not', () => {
  assert.equal(of('שומן בקר'), 'beef-fat');
  assert.equal(of('שומן בקר טרי ישראלי'), 'beef-fat');
  assert.equal(of('שומן בקר פרוס קפוא ל'), 'beef-fat-frozen');
  assert.equal(of('שומן כבש 200 גרם חלק בלדי'), 'lamb-fat');
  for (const n of ['שומן בקר מזוקק 180 גרם', 'בשר עגל טחון דל שומן', 'טחון בקר עם שומן כבש 500 גרם']) assert.ok(!['beef-fat', 'beef-fat-frozen'].includes(of(n)), `${n} -> ${of(n)}`);
});

// 17.12.2026 (QA R45: Tivall's breaded vegetable sticks offered for a cauliflower line): a prepared dish is not the vegetable.
test('a prepared dish with a vegetable word is in no fresh produce concept; fresh meat keeps its words', () => {
  for (const n of ['מקלוני ירקות כרובית500', 'מדליוני תרד 800 גר', 'תרד מדליונים', 'פשטידת ברוקולי 600 ג', 'פשטידת תרד 600 גר', 'קליפות תפוזים בציפוי', 'שניצל כרובית', 'לביבות קישואים', 'קציצות ברוקולי']) assert.ok(!PRODUCE.has(of(n)), `${n} -> ${of(n)}`);
  assert.equal(of('קציצות אנטריקוט'), 'beef-meatballs');
  assert.equal(of('מדליוני פילה בקר טרי איש הבשר'), 'beef-fillet');
  assert.equal(of('תרד'), 'spinach');
  assert.equal(of('כרובית'), 'cauliflower');
});
