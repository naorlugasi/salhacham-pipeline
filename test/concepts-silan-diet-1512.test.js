// 15.12.2026: on gum the sugar label is a product of its own. (Silan's own rule moved to diet._confirmOnlyIn,
// see test/concepts-relaxed-diet-1512.test.js.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rules, dietSignature } from '../src/pricing/substituteRules.js';

test('a sugar-free gum reads sugar-free', () => {
  assert.ok([...dietSignature('מסטיק בזוקה ללא סוכר', rules(), 'gum')].includes('sugar-free'));
});
