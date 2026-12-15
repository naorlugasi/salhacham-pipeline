// 15.12.2026 (QA): "לייט" on a cheese is fat, not sugar. config/substitutes/rules.json diet._inConcept / _notADiet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rules, dietSignature } from '../src/pricing/substituteRules.js';

const r = rules();
const sf = (name, c) => [...dietSignature(name, r, c)].includes('sugar-free');

test('light is sugar-free only where the product is sweet', () => {
  assert.equal(sf('עמק לייט 9% 200 גרם', 'yellow-cheese-sliced'), false);
  assert.equal(sf('מיונז לייט 500 גרם', 'mayonnaise'), false);
  assert.equal(sf('מי פה זירו אלכוהול', 'mouthwash'), false);
  assert.equal(sf('ריבת תות לייט', 'jam'), true);
  assert.equal(sf('משקה מוגז בטעם לימון לייט', 'soda-lemon-lime'), true);
  assert.equal(sf('ביסקוויט לל"ס', 'biscuit-plain-tea'), true);
  assert.equal(sf('קולה זירו', 'soda-cola-diet'), true);
});
