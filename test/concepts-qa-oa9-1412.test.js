// QA OA9 and receipt 1247 (14.12.2026): tinned and vacuum vegetables, ice pops and filet mignon had no concept
// or no stand-in. Each case is a class, with siblings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { concepts, assignConcept } from '../src/catalog/concepts.js';

const list = concepts();
const is = (name, id) => assert.equal(assignConcept(name, list), id, name);
const not = (name, id) => assert.notEqual(assignConcept(name, list), id, name);

test('filet mignon and beef fillet are one concept, fresh and frozen', () => {
  is('פילה מיניון טרי עטרה', 'beef-fillet');
  is('פילה בקר טרי', 'beef-fillet');
  is('פילה מיניון קפוא', 'beef-fillet-frozen');
  assert.ok(!list.some((c) => c.id.startsWith('filet-mignon')));
  not('קולגייט מי פה מיניון 250 מ"ל', 'beef-fillet');
});

test('ice pops have a concept and are not the fruit in their name', () => {
  for (const n of ['חטיפי קרח בטעמי פירות הפי סאמר דולפין 10 * 40 מ"ל', 'פולרטי חטיפי קרח קיץ שמח 400מל', 'מאגדת שמיניית קרחוני ענבים/אננס', 'קרחוני ריאו פרי מנגו', 'קרחוני אבטיח 6 יח', 'קרחון אננס כשר לפסח 80 ג']) is(n, 'ice-pops');
  is('חמישיית קרחוני שרבט אבטיח', 'sorbet');
  is('מארז ארטיק קרח דובדבן מלון', 'icecream-stick');
  not('תבנית סיליקון לקרחונים', 'ice-pops');
  not('קרחונית שקיות להכנת קרח הנמל 12 יחידות', 'ice-pops');
});

test('tinned garden peas, and peas with carrots as a product of its own', () => {
  for (const n of ['אפונת גינה 325 גרם', 'אפונת גינה 308 גרם A2 יכין', 'אפונת גינה קבוצת יבנה 550 גרם']) is(n, 'peas-canned');
  for (const n of ['אפונת גינה וגזר 325 גרם', 'אפונה וגזר יכין 550 גר', 'שימורי אפונה וגזר']) is(n, 'peas-carrots-canned');
  not('כוסמין עם שעועית אפונה וגזר 220 גר', 'peas-carrots-canned');
  not('אפונה וגזר מוקפא 800 גרם', 'peas-carrots-canned');
  const byId = new Map(list.map((c) => [c.id, c]));
  assert.notEqual(byId.get('peas-carrots-canned').family.id, byId.get('peas-canned').family.id);
  assert.equal(byId.get('peas-canned').family.id, 'peas-canned');
});

test('crunchy sweet corn in a tin is tinned corn; a corn snack is not', () => {
  is('תירס קראנצי מתוק שטראוס 380 גר', 'corn-canned');
  is("תירס קראנצ'י ללא סוכר", 'corn-canned');
  not('חטיף תירס קראנץ 50 גרם', 'corn-canned');
});

test('cooked beet in vacuum is not a fresh beet', () => {
  for (const n of ['סלק אדום מבושל באריזת וואקום 500 גרם', 'סלק בואקום 500 גר', 'סלק מבושל מהדרין (ק)', 'מעדן סלק בוואקום 500']) is(n, 'beet-cooked');
  is('סלק', 'beet');
  is('סלק אדום', 'beet');
});

test('roasted peppers in a jar have a concept', () => {
  for (const n of ['פלפלים אדומים קלויים על האש 650 גרם', 'פלפל אדום קלוי צנצנת 550 גרם', 'רצועות פלפלים קלויים 400 גר']) is(n, 'jarred-roasted-peppers');
  is('קרקר דק קרנצי פיקנטי עם פלפל קלוי וטימין', 'crackers');
  not('פלפל אדום', 'jarred-roasted-peppers');
});
