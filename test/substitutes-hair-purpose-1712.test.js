// 17.12.2026 (main session, QA R47): the hair purposes no group read - rules.json otherPurpose._doc_1712.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compatible } from '../src/pricing/substituteRules.js';

const item = (conceptId, name, brand = 'פנטן') => ({ name, conceptId, category: 'ניקיון וטואלטיקה', size: { amount: 400, unit: 'ml' }, brand });
const missing = (conceptId, a, b) => compatible({ product: item(conceptId, a), candidate: item(conceptId, b), requireSize: false, purpose: 'missing', qty: 1, referencePrice: 20, candidatePrice: 18 });

test('weak, long, shine, nourishing and deep-clean are stated purposes: other-purpose, confirm-only', () => {
  const pairs = [['shampoo', 'שמפו קרטין לשיער עדין או חלש', 'שמפו קרטין לשיער רגיל'], ['shampoo', 'שמפו לשיער רגיל', 'שמפו לחיזוק סיב השערה'], ['shampoo', 'שמפו לשיער ארוך', 'שמפו לשיער יבש'],
    ['shampoo', 'שמפו מעצים ברק', 'שמפו לשיער רגיל'], ['shampoo', 'שמפו לניקוי עמוק', 'שמפו לשיער רגיל'], ['conditioner-hair', 'מרכך קרטין לשיער עדין או חלש', 'מרכך קרטין לשיער רגיל'],
    ['conditioner-hair', 'מרכך לטיפול בקצוות מפוצלים', 'מרכך לשיער רגיל'], ['conditioner-hair', 'מרכך להזנה עמוקה', 'מרכך לשיער רגיל']];
  for (const [id, a, b] of pairs) {
    const v = missing(id, a, b);
    assert.deepEqual([v.ok, v.confirmOnly, (v.caveats ?? []).includes('other-purpose')], [true, true, true], `${a} <- ${b}: ${JSON.stringify(v)}`);
  }
});

test('the same purpose, a line name and an oil are no other purpose', () => {
  for (const [id, a, b] of [['shampoo', 'שמפו לחיזוק סיב השערה', 'שמפו מחזק 400 מל'], ['shampoo', 'שמפו לשיער רגיל', 'שמפו לשיער רגיל 400'], ['conditioner-hair', 'מרכך שיער ארוך', 'מרכך מתאים לשיער ארוך']]) {
    assert.ok(!(missing(id, a, b).caveats ?? []).includes('other-purpose'), `${a} <- ${b}`);
  }
});
