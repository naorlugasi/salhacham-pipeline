import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stalePins } from '../scripts/concept-stale-pins.mjs';
import { conceptVote, yieldToStatedKind } from '../scripts/build-products.mjs';
import { concepts } from '../src/catalog/concepts.js';

const named = (...names) => ({ named: names.map((name, i) => ({ chain: ['shufersal', 'ramilevy', 'victory', 'tivtaam'][i], name, brand: '' })) });

test('a pin on the parent concept is stale when the names read as its leaf', () => {
  const groups = new Map([['7290000000017', named('שמפו לילדים 500 מל', 'שמפו קידס 500 מל')]]);
  const got = stalePins({ g7290000000017: { conceptId: 'shampoo' } }, groups);
  assert.deepEqual(got.map((r) => [r.id, r.from, r.to]), [['g7290000000017', 'shampoo', 'shampoo-kids']]);
});

test('a pin the names agree with, or a pin on an unrelated concept, is left alone', () => {
  const groups = new Map([
    ['7290000000017', named('שמפו לשיער רגיל 700 מל')],
    ['7290000000024', named('שמפו לילדים 500 מל')],
    ['7290000000031', named('שמפו לילדים 500 מל')],
  ]);
  const records = { g7290000000017: { conceptId: 'shampoo' }, g7290000000024: { conceptId: 'shampoo-kids' }, g7290000000031: { conceptId: 'body-wash' }, g7290000000048: { conceptId: 'shampoo' }, g7290000000055: { category: 'תינוקות' } };
  assert.deepEqual(stalePins(records, groups), []);
});

test('regular shampoo yields to kids shampoo when one chain says it (Naor 9.12.2026: kids shampoo is not regular shampoo)', () => {
  const list = concepts();
  const vote = (...names) => { const v = conceptVote(named(...names).named, list, '7290000000017'); return v.winner ? yieldToStatedKind(v.winner, v.stated, list, v.against) : null; };
  assert.equal(vote('סרקל שמפו ליטר', 'סרקל שמפו 1 ליטר', 'סרקל שמפו לילדים 1 ל'), 'shampoo-kids');
  assert.equal(vote('שמפו לשיער יבש 700 מל', 'שמפו לשיער יבש'), 'shampoo', 'no chain says kids: it stays regular');
});
