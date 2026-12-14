// 14.12.2026 (products session's size-conflict note, 9.12): a geresh or a period after the unit, before a
// multiplication - Carrefour "מארז פרנה 150גר'*4 י" - still reads the count after it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSize } from '../src/catalog/size.js';

test("150גר'*4: the count after a geresh-ended unit is read", () => {
  assert.deepEqual(parseSize("מארז פרנה 150גר'*4 י"), { value: 150, unit: 'g', count: 4 });
  assert.deepEqual(parseSize("יוגורט 150 גר' * 4 יח"), { value: 150, unit: 'g', count: 4 });
  assert.deepEqual(parseSize('מארז 150 גר.*4'), { value: 150, unit: 'g', count: 4 });
  // unchanged: no geresh, and a plain weight
  assert.deepEqual(parseSize('מארז 150גר*4'), { value: 150, unit: 'g', count: 4 });
  assert.deepEqual(parseSize("שוקולד 100 גר'"), { value: 100, unit: 'g', count: 1 });
});
