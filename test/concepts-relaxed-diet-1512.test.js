// 15.12.2026 (main session under Naor's delegation): sugar-free is a relaxed diet on fruit and naturally
// sweet concepts - config/substitutes/rules.json diet._confirmOnlyIn. Plus two classification rules found
// while measuring it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { concepts, assignConcept } from '../src/catalog/concepts.js';
import { rules } from '../src/pricing/substituteRules.js';

const raw = JSON.parse(fs.readFileSync(new URL('../config/substitutes/rules.json', import.meta.url), 'utf8'));
const list = concepts();

test('diet._confirmOnlyIn names real concepts and real diet groups', () => {
  rules(); // the file still loads with the new key
  const ids = new Set(list.map((c) => c.id));
  const groups = new Set(Object.keys(raw.diet).filter((k) => !k.startsWith('_')));
  const entries = Object.entries(raw.diet._confirmOnlyIn).filter(([k]) => !k.startsWith('_'));
  assert.ok(entries.length > 50);
  for (const [c, gs] of entries) { assert.ok(ids.has(c), c); for (const g of gs) assert.ok(groups.has(g), `${c}: ${g}`); }
  for (const c of ['applesauce', 'jam', 'silan', 'granola', 'dried-mango']) assert.deepEqual(raw.diet._confirmOnlyIn[c], ['sugar-free']);
  for (const c of ['cookies', 'chocolate-bar-dark', 'wafers', 'almond-milk', 'ketchup', 'gum']) assert.equal(raw.diet._confirmOnlyIn[c], undefined, c);
  assert.equal(raw.diet._notADiet.silan, undefined);
});

test('a jam cookie written "עוג." and a fruit pastila are not jam or fresh cherry', () => {
  assert.notEqual(assignConcept('עוג.פרחי ריבה ללת"ס300גר', list), 'jam');
  assert.equal(assignConcept('עוגיות פרח ריבה 200 גרם', list), 'cookies-jam');
  assert.notEqual(assignConcept('פסטילה תפוח ודובדבן ללתס בלובסקי 180 גר', list), 'cherry-fresh');
  assert.equal(assignConcept('ריבת תות 340 גרם', list), 'jam');
});
