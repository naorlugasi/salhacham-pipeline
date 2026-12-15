// 15.12.2026 (QA): an added vegetable fat is not a flavour of a condensed milk.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rules, variantSignature } from '../src/pricing/substituteRules.js';

test('condensed milk: "בתוספת שמן / שומן צמחי" reads no flavour; a real flavour still reads', () => {
  const sig = (n) => variantSignature(n, rules(), 'condensed-milk');
  assert.deepEqual(sig('חלב כחוש מרוכז וממותק בתוספת שמן צמחי ויליפוד 397 גרם'), []);
  assert.deepEqual(sig('חלב מרוכז ממותק בתוספת שומן צמחי 1 ליטר'), []);
  assert.deepEqual(sig('חלב מרוכז ממותק בטעם קקאו'), ['שוקולד']);
});
