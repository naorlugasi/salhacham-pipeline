// 15.12.2026 (backend, from QA): "סילאן טבעי 100% תמרים" was published sugar-free from one chain's name, and
// the hard-diet rule then blocked every regular silan. config/substitutes/rules.json diet._notADiet.silan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rules, dietSignature } from '../src/pricing/substituteRules.js';

test('on silan a sugar label is no variant; on gum it still is', () => {
  const r = rules();
  const a = dietSignature('סילאן טבעי לחיץ 635 ג ללא סוכר', r, 'silan');
  const b = dietSignature('סילאן טבעי בבקבוק לחיץ 650 גרם', r, 'silan');
  assert.deepEqual([...a], [...b]);
  assert.ok([...dietSignature('מסטיק בזוקה ללא סוכר', r, 'gum')].includes('sugar-free'));
});
