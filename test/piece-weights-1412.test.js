// 14.12.2026: average piece weights for produce (config/products/piece-weights.json -> data/piece-weights.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readPieceWeights, publishedPieceWeights } from '../scripts/build-products.mjs';

test('every configured piece weight is sourced and sane', () => {
  const raw = readPieceWeights();
  const entries = Object.entries(raw.concepts);
  assert.ok(entries.length >= 40);
  for (const [id, e] of entries) {
    assert.ok(e.grams > 0 && e.grams < 10000, id);
    assert.ok(['piece', 'head', 'bunch'].includes(e.unit), id);
    assert.ok(e.source && /^https:\/\//.test(e.url), id);
  }
  // spot checks against the national database (Tzameret, medium unit as sold)
  assert.equal(raw.concepts.avocado.grams, 318);
  assert.equal(raw.concepts.cucumber.grams, 82);
  assert.equal(raw.concepts['lemon-fresh'].grams, 71);
});

test('publishedPieceWeights drops unsourced, unknown-unit and unused entries', () => {
  const raw = { concepts: {
    a: { grams: 100, source: 's', url: 'https://x' },
    b: { grams: 100, source: 's' },
    c: { grams: 0, source: 's', url: 'https://x' },
    d: { grams: 50, unit: 'crate', source: 's', url: 'https://x' },
    e: { grams: 500, unit: 'head', source: 's', url: 'https://x', note: 'n' },
  } };
  assert.deepEqual(publishedPieceWeights(raw).concepts, {
    a: { grams: 100, unit: 'piece', source: 's', url: 'https://x' },
    e: { grams: 500, unit: 'head', source: 's', url: 'https://x', note: 'n' },
  });
  assert.deepEqual(Object.keys(publishedPieceWeights(raw, new Set(['e'])).concepts), ['e']);
});
