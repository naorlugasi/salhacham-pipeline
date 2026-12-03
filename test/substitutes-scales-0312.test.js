// 3.12.2026 (backend, from QA R1): Osher Ad's closest list for "יין סגל לבן רג.ח.יבש" led with a sweet Moscato - every
// option was another kind and price broke the tie. rules.json variant.scales orders by how far a level is; scaleLevels
// (src/pricing/substituteRules.js) reports the level, never a refusal.
import test from 'node:test';
import assert from 'node:assert/strict';
import { scaleLevels, compileRules } from '../src/pricing/substituteRules.js';

const level = (names, c = 'wine-white') => scaleLevels(Array.isArray(names) ? names : [names], c).sweetness;

test('sweetness: dry < semi-dry < semi-sweet < sweet, spelled the way the chains spell it', () => {
  assert.equal(level('יין לבן יבש'), 0);
  assert.equal(level('קאווה ברוט', 'wine-sparkling'), 0);
  assert.equal(level('יין סגל לבן רג.ח.יבש'), 1);
  assert.equal(level("ח'יבש לבן"), 1);
  assert.equal(level('יין חצי-יבש 750מ'), 1);
  assert.equal(level('יין לבן חצי מתוק'), 2, 'never also sweet');
  assert.equal(level('יין אדום מתוק קידוש', 'wine-red'), 3);
});

test('a Moscato is sweet unless its name says otherwise; none, two or disagreeing names say nothing', () => {
  assert.equal(level('ברקן מוסקטו לבן'), 3);
  assert.equal(level('מוסקטו חצי יבש'), 1);
  assert.equal(level('יין לבן'), null);
  assert.equal(level('יין יבש מתוק'), null);
  assert.equal(level(['וינו לבן חצי יבש 750 מ"ל', 'יין וינו לבן יבש']), null);
  assert.equal(level(['וינו לבן חצי יבש 750 מ"ל', 'יין וינו לבן']), 1);
  assert.deepEqual(scaleLevels(['יין לבן יבש'], 'beer'), {});
});

test('a scale must order every level once', () => {
  assert.throws(() => compileRules({ variant: { scales: { x: { s: { _order: ['a'], a: ['א'], b: ['ב'] } } } } }), /_order must list every level/);
  assert.throws(() => compileRules({ variant: { scales: { x: { s: { _order: ['a'], a: ['א'], _default: { c: ['ג'] } } } } } }), /not a level/);
});
