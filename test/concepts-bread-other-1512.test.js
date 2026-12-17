// 15.12.2026: "לחם אחר" - a bread whose name carries no kind word (approved by Naor through the main
// session, 14.12.2026). docs/CONCEPTS.md section 43.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { concepts, assignConcept } from '../src/catalog/concepts.js';

const list = concepts();
const is = (name, id) => assert.equal(assignConcept(name, list), id, name);

test('a bread with no kind word is bread-other; a named kind keeps its concept', () => {
  is('לחם 650 גר', 'bread-other');
  is('לחם אוקראינסקי 550 ג', 'bread-rye'); // 17.12 (QA): two chains name the same barcode "לחם שיפון"
  is('לחם בסגנון אמריקה 500 גרם', 'bread-other');
  for (const n of ['לחם מלא 750 גרם', 'לחם שיפון 500 גרם', 'פירורי לחם 200 גרם', 'לחמ.בורגר אמריקה6*85אנגל', 'קמח לחם 1 קג'])
    assert.notEqual(assignConcept(n, list), 'bread-other', n);
});
