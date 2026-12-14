// QA OA5 via the backend (14.12.2026): a packed produce pack sat outside its produce concept, so a unit line had
// no packed stand-in. Rule: "מוכן לאכילה", "ארוז", "מארז", "מגש" never refuse a produce name, with or without grams.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { concepts, assignConcept } from '../src/catalog/concepts.js';

const list = concepts();
const is = (name, id) => assert.equal(assignConcept(name, list), id, name);

test('a packed or ready-to-eat produce pack is in its produce concept', () => {
  is('אבוקדו מוכן לאכילה רמי לוי 400 גרם', 'avocado');
  is('אבוקדו בשל מוכן לאכילה מרינה 500 גרם', 'avocado');
  is('אבוקדו בשל ארוז מוכן לאכילה', 'avocado');
  is('מנגו מוכן מארז זוג', 'mango-fresh');
  is('ליים ארוז 400 גרם', 'lime-fresh');
  is('צנונית ארוזה 400 גרם', 'radish');
});

test('the size words still refuse a processed product that is not a pack of the fresh one', () => {
  for (const [name, id] of [['אננס חתוך מוכן לאכילה', 'pineapple-fresh'], ['חצילים מוטולה 560 גר', 'eggplant-fresh'], ['אנקל בנס- אורז מוכן עגבנייה ובזיל 220 גר', 'tomato'], ['עגבניות לחות במגשית 200 גר', 'tomato'], ['פומלה מקולפת 200 גר`', 'pomelo']]) assert.notEqual(assignConcept(name, list), id, name);
});

test('every produce concept that refuses "מוכנ" lets "מוכן לאכילה" through', () => {
  for (const c of list) if (c.category === 'ירקות ופירות') for (const w of c.match?.none ?? []) assert.ok(!['מוכנ', 'גרמ', 'גר( |$)'].includes(w), `${c.id}: bare "${w}" refuses packed produce`);
});
