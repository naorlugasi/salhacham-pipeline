// 14.12.2026 (QA recheck): a fresh potato sold "for chips" had no concept, so its line was empty at every
// chain without the barcode. docs/CONCEPTS.md section 39.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { concepts, assignConcept } from '../src/catalog/concepts.js';

const list = concepts();
const is = (name, id) => assert.equal(assignConcept(name, list), id, name);

test('a fresh potato named for its use is still a potato', () => {
  is('תפוא גורמה צ`יפס הולנדי דוד משה', 'potato-white');
  is('תפוח אדמה גורמה ציפס', 'potato-white');
  is('תפוח אדמה לאפיה לבישול ומיקרוגל 500 ג', 'potato-white');
  is('תפוא אדום גורמה עוגן', 'potato-red');
  is('תפוח אדמה ירושלמי', 'jerusalem-artichoke');
  is('ארטישוק ירושלמי 400 ג', 'jerusalem-artichoke');
});

test('fries and crisps stay where they were', () => {
  is('תפוחי אדמה לציפס סנפרוסט 1.2ק"ג', 'fries-frozen');
  is("תפוגן צ'יפס אמריקאי דק - טוגני תפוח אדמה דקים מוקפאים", 'fries-frozen');
  assert.notEqual(assignConcept('ציפס תפוחי אדמה במלח 50 גרם', list), 'potato-white');
});
