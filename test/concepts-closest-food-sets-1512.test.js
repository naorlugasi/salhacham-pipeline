// 15.12.2026 (QA): closestFamilyAlso.foodSets - food concepts of one use the closest list may cross on an empty line.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { concepts } from '../src/catalog/concepts.js';
import { RULES_FILE } from '../src/pricing/substituteRules.js';

const raw = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
const sets = raw.closestFamilyAlso.foodSets;
const byId = new Map(concepts().map((c) => [c.id, c]));

test('closest food sets: every id is a live concept and sits in one set only', () => {
  const seen = new Set();
  for (const set of sets) {
    assert.ok(Array.isArray(set) && set.length >= 2, JSON.stringify(set));
    for (const id of set) {
      assert.ok(byId.has(id), `unknown concept ${id}`);
      assert.ok(!seen.has(id), `${id} sits in two sets`);
      seen.add(id);
    }
  }
});

test('closest food sets: the two QA lines have a neighbour to list', () => {
  const setOf = (id) => sets.find((s) => s.includes(id)) ?? [];
  assert.ok(setOf('xanthan-gum').includes('corn-starch'));
  assert.ok(setOf('filling-for-baking').includes('jam'));
});

test('closest food sets: the non-food sets stay non-food', () => {
  const FOOD = new Set(['ירקות ופירות', 'חלב וביצים', 'בשר ועוף', 'מעדנייה', 'מאפים ולחם', 'שימורים', 'חטיפים וממתקים', 'משקאות', 'טבעוני', 'פיצוחים ופירות יבשים']);
  for (const set of raw.closestFamilyAlso.sets) for (const id of set) assert.ok(!FOOD.has(byId.get(id)?.category), `${id} is food; it belongs in foodSets`);
});
