// 14.12.2026 (QA): a processed product sat in a fresh-produce concept - "מלית אוכמניות" was offered for fresh
// blueberries. docs/CONCEPTS.md section 41.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { concepts, assignConcept } from '../src/catalog/concepts.js';

const list = concepts();
const is = (name, id) => assert.equal(assignConcept(name, list), id, name);
const not = (name, id) => assert.notEqual(assignConcept(name, list), id, name);

test('a filling is never the fresh fruit', () => {
  is('מלית אוכמניות 400 גרם', 'filling-for-baking');
  is('BB מלית דובדבן 595 גרם', 'filling-for-baking');
  is('מלית פרג פוליבה 400 גרם', 'filling-for-baking');
  is('מלית חלבה 400 גרם', 'filling-for-baking');
  not('פריאניק ADUGS מילוי דובדבן 250 גרם', 'cherry-fresh');
  is('פומלית', 'pomelit');
  is('פטריות פורטובלו למילוי XL', 'mushroom-portobello');
});
