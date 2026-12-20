// 20.12.2026 (vote A/B, 7290018925768): "פרימור מיקס פירות ונגיעות גזר" read as the fresh carrot. A "hint of" word
// (נגיעות / נגיעת / בנגיעות) names an addition, so it is a processed type-word: no fresh-produce concept reads such a name.
// And a squeezed fruit mix is a mixed juice also when the name has no "מיץ".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { concepts, assignConcept } from '../src/catalog/concepts.js';

const list = concepts();
const is = (name, id) => assert.equal(assignConcept(name, list), id, name);

test('a hint of carrot or lemon is not the vegetable or the fruit', () => {
  assert.notEqual(assignConcept('פרימור מיקס פירות ונגיעות גזר 1לי', list), 'carrot');
  assert.notEqual(assignConcept('סודה בנגיעות לימון 1.5 ליטר', list), 'lemon-fresh');
  is('גזר ארוז 1 ק"ג', 'carrot');
});

test('a squeezed fruit mix, or a fruit-mix drink, is a mixed juice', () => {
  is('פרימור מיקס פירות ונגיעות גזר סחוט 1ליטר', 'juice-mixed');
  is('סחוט 1 ליטר מיקס פירות ונגיעת גזר פרימור', 'juice-mixed');
  is('משקה מיקס פירות ונגי', 'juice-mixed');
  assert.notEqual(assignConcept('מיקס פירות יער מוקפא 300 גר', list), 'juice-mixed');
  assert.notEqual(assignConcept('מיקס פירות יבשים 200 גרם', list), 'juice-mixed');
});
