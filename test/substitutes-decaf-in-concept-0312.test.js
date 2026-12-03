// 3.12.2026 (backend, from QA's closest-list run): yochananof's "קפסולות אספרסו נטול" was read with no diet, and a
// "10קפסולות קפה נטול קפאין" line dropped it on 'diet'. On coffee a bare "נטול" is decaf (rules.json diet._inConcept);
// elsewhere it says nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { dietSignature, compileRules } from '../src/pricing/substituteRules.js';
import { extractAttrs } from '../src/catalog/attrs.js';

test('a bare נטול is decaf on coffee only, and never when another diet word follows it', () => {
  for (const c of ['coffee-capsules', 'coffee-instant', 'coffee-ground', 'coffee-beans', 'coffee-turkish']) {
    assert.deepEqual(dietSignature('קפסולות אספרסו נטול', undefined, c), ['decaf'], c);
  }
  assert.deepEqual(dietSignature('10קפסולות קפה נטול קפאין', undefined, 'coffee-capsules'), ['decaf']);
  assert.deepEqual(dietSignature('נסקפה טייסטרס צויס 100 ג.נטול', undefined, 'coffee-instant'), ['decaf']);
  assert.deepEqual(dietSignature('קפה נמס נטול סוכר', undefined, 'coffee-instant'), ['sugar-free']);
  assert.deepEqual(dietSignature('קפסולות אספרסו נטול'), [], 'no concept: the global groups only');
  assert.deepEqual(dietSignature('יוגורט נטול', undefined, 'yogurt-plain'), []);
});

test('the catalogue attribute reads it too, so both sides agree', () => {
  const { attrs } = extractAttrs(['קפסולות אספרסו נטול'], { conceptId: 'coffee-capsules' });
  assert.deepEqual(attrs.diet, ['decaf']);
});

test('diet._inConcept names only diet groups', () => {
  assert.throws(() => compileRules({ diet: { decaf: ['נטול קפאינ'], _inConcept: { x: { decafe: ['נטול'] } } } }), /not a diet group/);
});
