// 22.12.2026, backend's meat-empty-cells work (through the main session): lines that came back empty because the
// product sat in a concept whose rows are a different thing. Three general rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { concepts, assignConcept } from '../src/catalog/concepts.js';

const list = concepts();
const is = (name, id) => assert.equal(assignConcept(name, list), id, name);

test('raw meat skewers come fresh and frozen, like every raw cut', () => {
  is('שיפודי אנטריקוט קפוא', 'meat-skewers-frozen');
  is('שיפודי אנטריקוט טרי', 'meat-skewers');
});

test('basa (pangasius) is its own fish, not bass', () => {
  is('פילה דג בסה 1 קג', 'basa');
  is('פילה דג בסה מעובד קפוא 1 ק"ג', 'basa-frozen');
  is('דג בסה קוביות 500 גר קפוא', 'basa-frozen');
  is('פילה בס טרי ארוז', 'bass-fillet');
  is('פילה באס טרי שופרסל', 'bass-fillet');
  is('פילה בס קפוא', 'bass-fillet-frozen');
});

test('a fish head is not the fish; a fish sold with its head still is', () => {
  assert.notEqual(assignConcept('ראש קרפיון', list), 'carp');
  assert.notEqual(assignConcept('ראשי סלמון קפוא', list), 'salmon-frozen');
  is('דג קרפיון שלם טרי קג', 'carp');
  is('דג דניס שלם עם ראש טרי', 'denis-whole');
});
