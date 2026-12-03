// 3.12.2026 (main, from the products session's list): disposables in a concept counted in pieces published one piece's
// litres or grams as the size. A count the name states is the size there; outside food a weight or a volume is no amount
// the size band compares.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSize } from '../src/catalog/size.js';
import { compatible } from '../src/pricing/substituteRules.js';

test('countFirst: the count wins over one piece\'s litres or grams; food keeps its weight', () => {
  const hint = { unitHint: 'unit', bareUnit: 'unit', cuts: true, countFirst: true };
  assert.deepEqual(parseSize('35 שקיות אשפה 5 ליטר', hint), { value: 1, unit: 'unit', count: 35 });
  assert.deepEqual(parseSize('כוסות שתיה קרה 200 מל 100 יח', hint), { value: 1, unit: 'unit', count: 100 });
  assert.deepEqual(parseSize('תחבושות היגיניות 12 יחידות 250 גרם', hint), { value: 1, unit: 'unit', count: 12 });
  assert.deepEqual(parseSize('קערות 500 מ"ל', hint), { value: 500, unit: 'ml', count: 1 }, 'no count stated: the measure stays');
  assert.deepEqual(parseSize('ממחטות 5*100 יח', hint).count, 5, 'a multiplication is read as before');
  assert.deepEqual(parseSize('פיתות 10 יח 800 גרם', { unitHint: 'unit', bareUnit: 'g', cuts: true }), { value: 800, unit: 'g', count: 1 }, 'food: the weight');
});

test('the size band compares two counts in a non-food piece concept, never one piece\'s volume', () => {
  const bowl = (name, size) => ({ name, conceptId: 'disposable-bowls', category: 'ניקיון וטואלטיקה', isWeighted: false, size });
  const ml = (v) => ({ value: v, unit: 'ml', count: 1 });
  const judge = (a, b) => compatible({ product: a, candidate: b, requireSize: true, sizeUnit: 'unit', purpose: 'cheaper', qty: 1 });
  assert.notEqual(judge(bowl('קערות 500 מ"ל', ml(500)), bowl('קערות 750 מ"ל', ml(750))).sizeBand, true);
  const units = (n) => ({ value: 1, unit: 'unit', count: n });
  assert.equal(judge(bowl('קערות 20 יח', units(20)), bowl('קערות 30 יח', units(30))).sizeBand, true, 'two counts');
});
