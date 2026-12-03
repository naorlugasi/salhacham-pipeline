// 3.12.2026 (backend, from QA's R3 rerun): a coffee capsule states its strength in parentheses - mck's
// "ג'ייקובס קפסולות קפה, קלאסיקו (7), 10 יח'" - and attrs.code read only "עוצמה N" (config/attributes.json code._inConcept).
import test from 'node:test';
import assert from 'node:assert/strict';
import { extractAttrs } from '../src/catalog/attrs.js';

const code = (names, conceptId) => extractAttrs(names, { conceptId }).attrs.code;

test('a capsule states its strength in parentheses', () => {
  assert.deepEqual(code(["ג'ייקובס קפסולות קפה, קלאסיקו (7), 10 יח'", 'קפסולות קפה אספרסו קלאסיקו גייקובס 52 גר'], 'coffee-capsules'), [{ kind: 'strength', value: '7' }]);
  assert.deepEqual(code(['קפסולות אספרו ריסטרטו (08)10 יח לנדוור'], 'coffee-capsules'), [{ kind: 'strength', value: '8' }]);
  // the word wins on its own name, and both readings agree as one value
  assert.deepEqual(code(['קפסולות קפה עוצמה 9 (10)', 'קפסולות קפה (9)'], 'coffee-capsules'), [{ kind: 'strength', value: '9' }]);
});

test('elsewhere a parenthesised number is no strength', () => {
  assert.equal(code(['שמפו לשיער יבש (12)'], 'shampoo'), undefined);
  assert.equal(code(["ג'ייקובס קפסולות קפה, קלאסיקו (7), 10 יח'"], null), undefined);
});
