// Concept-less sweep, batch 2 (14.12.2026): pantry. See docs/CONCEPTS.md section 35.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { concepts, assignConcept } from '../src/catalog/concepts.js';

const list = concepts();
const is = (name, id) => assert.equal(assignConcept(name, list), id, name);
const not = (name, id) => assert.notEqual(assignConcept(name, list), id, name);

test('pantry kinds that had no concept', () => {
  is('צלפים במי מלח וילי פוד 230 גרם', 'capers');
  is('תורמוס במים ומלח יכין 2 * 200 גרם', 'lupini-beans');
  is('מיה שעועית מש 500 גרם', 'beans-mung');
  is('דוחן אורגני הרדוף 500גרם', 'millet');
  is('פריקה חיטה ירוקה קלויה 500 גר סוגת', 'freekeh');
  is('קמח אורז מלא 500 גרם דגש', 'flour-rice');
  is('מלח לימון 500 גרם', 'spice-lemon-salt');
  is('עלי דפנה צנצנת 10 גר', 'spice-bay-leaf');
  is('הל טחון 35 גרם', 'spice-cardamom');
  is('זיתא רוטב שקשוקה חריף 420 מ"ל', 'shakshuka-sauce');
  is('מטבל סלסה בחריפות עדינה', 'salsa-dip');
  is('רוטב פאד תאי 250 מ\'ל - מקסצ\'אפ', 'stir-fry-sauce');
  is('רוטב חמוץ מתוק 700 מ\'ל - מקסצ\'אפ', 'sweet-sour-sauce');
  is('דובשניות בטעם דבש 400 גרם', 'honey-cakes-small');
  is('קוביות קרח 2 ק"ג', 'ice-cubes');
  is('ריו מרה אינסלטיסמה קוסקוס עם טונה 160 גרם', 'tuna-meal-ready');
});

test('a shared word does not make the product', () => {
  not('בירה פאולנר מינכן הל 500 מ"ל בקבוק', 'spice-cardamom');
  not('קפסולות טורקי עם הל למכונות נספרסו 55 ג', 'spice-cardamom');
  not('עוגת סלסה 22 ס"מ', 'salsa-dip');
  not('קרח לימון', 'ice-cubes');
  not('גל רחצה מי ורדים 887מל', 'rose-water');
  not('פתיתים פוזילי על בסיס קמח תירס ואורז ללא גלוטן', 'flour-rice');
  is('מאסטר שף אסייאתי רוטב צ\'ילי מתוק 700 מל', 'chili-sauce');
  not('ספגטי עדשים אדומות ללא גלוטן אורגני 250', 'lentils');
});

test('bread flour is white flour with a stated purpose', () => {
  is('קמח לחם 1 ק"ג סוגת', 'flour-white');
  not('לחם קמח מלא פרוס 750 גרם', 'flour-white');
});
