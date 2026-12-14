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

test('kids and baby leaves of conditioner, 2-in-1 and body wash (Naor 14.12.2026)', async () => {
  const { assignConcept } = await import('../src/catalog/concepts.js');
  const list = concepts();
  const cases = [
    ['סרקל מרכך שיער לילדים 1 ליטר', 'conditioner-hair-kids'],
    ['מרכך לסירוק קל KIDS 700', 'conditioner-hair-kids'],
    ['מרכך שיער לשיער יבש 700 מל', 'conditioner-hair'],
    ['שמפו ומרכך לילדים 2 ב-1 נועה 750 מל', 'shampoo-conditioner-2in1-kids'],
    ['פינוק בייבי 2 ב-1 אל סבון ושמפו לעור רגיש', 'shampoo-conditioner-2in1-kids'],
    ['שמפו ומרכך 2 ב 1 לשיער רגיל', 'shampoo-conditioner-2in1'],
    ['תחליב רחצה לילדים 750 מ"ל', 'body-wash-kids'],
    ["ג'ל רחצה לתינוק לגוף", 'body-wash-kids'],
    ['תחליב רחצה בייבי כיף 1 ליטר', 'body-wash-kids'],
    ['תחליב רחצה וניל 750 מל', 'body-wash'],
    ['שמפו לילדים 500 מל', 'shampoo-kids'],
  ];
  for (const [name, id] of cases) assert.equal(assignConcept(name, list), id, name);
  const vote = (...names) => { const v = conceptVote(named(...names).named, list, '7290000000017'); return v.winner ? yieldToStatedKind(v.winner, v.stated, list, v.against) : null; };
  assert.equal(vote('סרקל מרכך שיער ליטר', 'סרקל מרכך שיער 1 ליטר', 'סרקל מרכך שיער לילדים'), 'conditioner-hair-kids', 'one chain says kids');
  assert.equal(vote('תחליב רחצה לעור רגיש', 'תחליב רחצה בייבי כיף'), 'body-wash-kids');
});

test("the kids leaves carry their parents' substitute rules and stay out of the family stand-in", async () => {
  const { readFileSync } = await import('node:fs');
  const r = JSON.parse(readFileSync(new URL('../config/substitutes/rules.json', import.meta.url), 'utf8'));
  assert.ok(r.families.shampoo.without.includes('shampoo-conditioner-2in1-kids'));
  assert.deepEqual(r.families['conditioner-hair'].without, ['conditioner-hair-kids']);
  assert.deepEqual(r.families['body-wash'].without, ['body-wash-kids']);
  for (const [parent, leaf] of [['conditioner-hair', 'conditioner-hair-kids'], ['body-wash', 'body-wash-kids'], ['shampoo-conditioner-2in1', 'shampoo-conditioner-2in1-kids']]) {
    assert.equal(r.conceptPolicy[leaf], r.conceptPolicy[parent], leaf + ' policy');
    assert.ok(r.otherLine.concepts.includes(leaf), leaf + ' otherLine');
    assert.deepEqual(r.variant.exempt[leaf], r.variant.exempt[parent], leaf + ' exempt');
  }
  assert.deepEqual(r.otherPurpose['conditioner-hair-kids'], r.otherPurpose['conditioner-hair']);
  assert.deepEqual(r.variant.axes['body-wash-kids'], r.variant.axes['body-wash']);
});
