// 17.12.2026 (main session): closestHardKinds.lastResort - rules.json closestHardKinds._doc_lastResort.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileRules } from '../src/pricing/substituteRules.js';

const raw = JSON.parse(readFileSync(new URL('../config/substitutes/rules.json', import.meta.url)));

test('lastResort is the agreed list, every id a hard-kind concept, and the rules still compile', () => {
  const h = raw.closestHardKinds;
  assert.deepEqual(h.lastResort, ['toothbrush', 'toothbrush-electric', 'toothbrush-head', 'mouthwash', 'razor-blades', 'shampoo', 'hair-removal-cream']);
  for (const id of h.lastResort) assert.ok(Array.isArray(h.concepts[id]) && h.concepts[id].length, id);
  for (const id of ['sunscreen', 'diapers', 'vitamin-multi', 'perfume', 'boxer-shorts']) assert.ok(!h.lastResort.includes(id), id);
  assert.doesNotThrow(() => compileRules(raw));
});
