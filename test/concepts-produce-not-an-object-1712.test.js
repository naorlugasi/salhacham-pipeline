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
