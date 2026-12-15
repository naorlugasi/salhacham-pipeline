// 15.12.2026 (QA): the loaves of bread-other state what they are; a stated kind is another kind than a plain loaf.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rules, variantSignature } from '../src/pricing/substituteRules.js';

const kind = (name) => variantSignature(name, rules(), 'bread-other').filter((w) => w.startsWith('kind:'));

test('bread-other: an onion, a whole, a protein and a ciabatta loaf each state a kind', () => {
  assert.deepEqual(kind('לחם בצל'), ['kind:onion']);
  assert.deepEqual(kind("אנג'ל לחם פרו מלא פרוס 500 גרם"), ['kind:whole']);
  assert.deepEqual(kind('ברמן לעניין לחם פרוס מקמח מלא עם חיטה טרום נבוטה'), ['kind:whole']);
  assert.deepEqual(kind('לחם פרו 500 גר'), ['kind:protein']);
  assert.deepEqual(kind('לחם PRO דל פחממות 400 גר'), ['kind:lowcarb']);
  assert.deepEqual(kind("לחם ג'בטה  א"), ['kind:ciabatta']);
  assert.deepEqual(kind('לחם אוקראינסקי 550 ג'), ['kind:dark']);
});

test('bread-other: a plain loaf states none, and an oil is not an addition', () => {
  for (const n of ['לחם מרובע רמי לוי', 'לחם של פעם', 'לחם עם שמן חמניות', 'לחם ברמן לעניין 750']) assert.deepEqual(kind(n), [], n);
  assert.deepEqual(kind('לחם חמניות 500 גר'), ['kind:sunflower']);
  assert.deepEqual(kind('לחם שאור זיתים'), ['kind:olives']);
});
