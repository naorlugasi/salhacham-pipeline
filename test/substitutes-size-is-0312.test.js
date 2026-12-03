// 3.12.2026 (main session, with the pipeline session's read in compatible()): rules.json `sizeIs` names the concepts whose
// size is a capacity or a dimension of the object, not an amount of product. The size band (another size by total amount)
// never applies there: a 3 L kettle is not two 1.8 L kettles.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadConcepts } from '../src/catalog/concepts.js';
import { compatible, rules, RULES_FILE } from '../src/pricing/substituteRules.js';

const raw = JSON.parse(readFileSync(RULES_FILE, 'utf8')).sizeIs;
const concepts = loadConcepts();
const byId = new Map(concepts.map((c) => [c.id, c]));
const marked = Object.keys(raw).filter((id) => !id.startsWith('_'));

test('sizeIs: every id is a real concept and says capacity or dimension', () => {
  assert.ok(marked.length >= 60);
  for (const id of marked) {
    assert.ok(byId.has(id), `${id} is a concept`);
    assert.ok(['capacity', 'dimension'].includes(raw[id]), `${id}: ${raw[id]}`);
  }
});

test('sizeIs: every concept of the home department is marked - a new one must say what its size is', () => {
  for (const c of concepts) if (c.category === 'בית וכלים') assert.ok(raw[c.id], `${c.id} (${c.name}) is in rules.json sizeIs`);
});

test('sizeIs: no concept sized by weight or volume of product is marked, and the counted consumables stay amounts', () => {
  // a marked concept is an object: its own unit of measure is the piece
  for (const id of marked) assert.ok(['unit', null, undefined, 'ml'].includes(byId.get(id).sizeUnit) && (byId.get(id).sizeUnit !== 'ml' || ['feeding-bottle', 'feeding-training-cup'].includes(id)), `${id}: ${byId.get(id).sizeUnit}`);
  for (const id of ['trash-bags', 'disposable-cups', 'disposable-bowls', 'food-storage-bags', 'diapers', 'battery-aa', 'aluminum-foil', 'baking-paper', 'toilet-paper', 'candle-tealight', 'cat-litter']) assert.ok(!raw[id], `${id} is an amount`);
});

test('sizeIs: the engine reads the map - two 1.8 L buckets are no offer for a 3 L bucket, two bleach bottles still are', () => {
  assert.equal(rules().sizeIs.get('kettle-electric'), 'capacity');
  assert.equal(rules().sizeIs.get('pan-stainless'), 'dimension');
  // the bucket sits in a department the band serves (ניקיון וטואלטיקה), so only the map stops it
  const item = (conceptId, ml) => ({ name: `${conceptId} ${ml}`, conceptId, category: 'ניקיון וטואלטיקה', isWeighted: false, size: { value: ml, unit: 'ml', count: 1 } });
  const judge = (id) => compatible({ product: item(id, 3000), candidate: item(id, 1800), requireSize: true, sizeUnit: 'ml', purpose: 'cheaper', qty: 1 });
  assert.equal(judge('bucket').reason, 'size');
  assert.equal(judge('bleach').sizeBand, true);
});
