// 14.12.2026: one chain's short name read as another department's product (the pipeline session's
// barcode-collision measurement). docs/CONCEPTS.md section 40.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { concepts, assignConcept } from '../src/catalog/concepts.js';

const list = concepts();
const not = (name, id) => assert.notEqual(assignConcept(name, list), id, name);
const is = (name, id) => assert.equal(assignConcept(name, list), id, name);

test('a flavour or an ingredient in a short name is not the product', () => {
  not('מון בלאן זיתים 7% 12', 'olives');
  not('כפלי קטשופ 50 גרם בד"צ', 'ketchup');
  not('פופסטאר חמאה 500 גרם מארז 5 יחידות', 'butter');
  not('מאפה שמרים בטעם שוקולד', 'yeast');
  not('A2 בסיס עגבניות לשקש', 'tomato');
  not('מאצ\'ה שיבולת שועל 1ל', 'oats-rolled');
  not('הגן הקסום שומר 25 שק', 'fennel');
  is('קוטג זיתים ירוקים 5% תנובה 250 גרם', 'cottage-5');
  is('פרחי כרובית ארוז', 'cauliflower');
});
