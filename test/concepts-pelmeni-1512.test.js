// 15.12.2026 (backend, from QA's rechecks): "פלמיני בשר" was published as potato-white and offered for an
// organic potato. docs/CONCEPTS.md section 42.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { concepts, assignConcept } from '../src/catalog/concepts.js';

const list = concepts();
const is = (name, id) => assert.equal(assignConcept(name, list), id, name);

test('pelmeni, khinkali and manti are meat dumplings of their own', () => {
  is('פלמיני בשר 600 גרם שלושת האופים', 'pelmeni');
  is('פלמיני תפוא ש. האופי', 'pelmeni');
  is('פלמני כיסוני בשר 600 גר רמי לוי', 'pelmeni');
  is('חינקלי בשר בקר וכבש 800 גרם', 'pelmeni');
  assert.notEqual(assignConcept('לבבות פלמניגו', list), 'pelmeni'); // lettuce hearts, a variety name
  is('תפוח אדמה לבן אורגני', 'potato-white');
});
