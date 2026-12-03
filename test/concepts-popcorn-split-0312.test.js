import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadConcepts, assignConcept } from '../src/catalog/concepts.js';

/**
 * 3.12.2026 - popcorn split. One concept held kernels to pop, microwave bags and ready popped snack (0.68 to 18 NIS per 100 g),
 * so a size check against the concept median dropped correct sizes and the engine had to refuse microwave-for-ready by a kind rule.
 * Now three concepts: popcorn (ready snack), popcorn-microwave (bags to pop at home), seeds-popcorn-kernels (dry kernels, pantry shelf).
 * Every name is a real chain name.
 */
const concepts = loadConcepts();
const byId = new Map(concepts.map((c) => [c.id, c]));
const is = (name, id) => assert.equal(assignConcept(name, concepts), id, `${name} -> ${id}`);

test('popcorn-microwave: the word, a multipack of bags, a flavoured pack of 300 g and up', () => {
  for (const name of ['פופקורן למיקרוגל חמאה', 'פופ קורן חמאה למיקרוגל 5 יח', 'פופקורן להכנה במיקרוגל בטעם חמאה 5 שקיות', 'פוף פופקורן בטעם קרמל למיקרו 360 גרם',
    'פופקורן טבעי 5 * 100 גרם', 'פופקורן בטעם קרמל 600 גרם', 'גרעיני תירס להכנת פופקורן במיקרוגל']) is(name, 'popcorn-microwave');
});

test('popcorn: the ready popped snack stays', () => {
  for (const name of ['פופקורן מלוח מוכן', 'פופקורן קולנוע 200 גר', 'פופקורן קרמל 180 גר', 'חטיף פופקורן מקורמל', 'קרטורס פופקורן גבינה 184 גרם']) is(name, 'popcorn');
});

test('seeds-popcorn-kernels: a bulk pack with no word of readiness, with or without a unit', () => {
  for (const name of ['פופקורן 1 ק"ג שורש', 'פופקורן 500 גרם שורש', 'פופקורן אורג500', 'פופקורן מיה 500 גרם', 'גרעיני תירס לפופקורן 500 גרם']) is(name, 'seeds-popcorn-kernels');
});

test('shelves and family: kernels sit in the pantry, the two snack concepts are one family that does not borrow', () => {
  assert.equal(byId.get('seeds-popcorn-kernels').category, 'שימורים');
  assert.equal(byId.get('popcorn').category, 'חטיפים וממתקים');
  assert.equal(byId.get('popcorn-microwave').category, 'חטיפים וממתקים');
  assert.ok(byId.get('popcorn').yieldsTo.includes('popcorn-microwave'));
  const rules = JSON.parse(readFileSync(new URL('../config/substitutes/rules.json', import.meta.url), 'utf8'));
  assert.equal(rules.families.popcorn.substitutes, false);
});
