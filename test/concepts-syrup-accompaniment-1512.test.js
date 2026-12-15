// 15.12.2026 (backend): a syrup that comes WITH the product is not the product.
import test from 'node:test';
import assert from 'node:assert/strict';
import { concepts, assignConcept } from '../src/catalog/concepts.js';

const list = concepts();
const SYRUPS = ['chocolate-syrup', 'syrup-maple', 'syrup-agave', 'flavored-syrup'];

test('a pancake pair or a milkshake with syrup is not a syrup', () => {
  for (const n of ['זוג פנקייק חלבון תוספת סירופ בטעם שוקולד', 'זוג פנקייק חלבון תוספת סירופ בטעם מייפל', 'פנקייק חלבון עם סירופ בטעם מייפל 2*25 גר', 'מילקשייק שוקו עם סירופ שוקולד יטבתה 300 מ"ל', 'פיאצילי קומפוט אפרסק וסירופ 560 גרם']) {
    assert.ok(!SYRUPS.includes(assignConcept(n, list)), n);
  }
});

test('a pancake syrup and a chocolate syrup are still syrups', () => {
  assert.equal(assignConcept('סירופ פנקייק בוסקו 709 מ"ל', list), 'flavored-syrup');
  assert.equal(assignConcept('סירופ שוקולד 650 גרם', list), 'chocolate-syrup');
  assert.equal(assignConcept('סירופ מייפל טהור 250 מל', list), 'syrup-maple');
});
