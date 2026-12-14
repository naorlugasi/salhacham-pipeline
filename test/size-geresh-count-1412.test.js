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

test('"שום 4 ראשים": heads are a count of pieces (backend, QA OA8/OA10)', () => {
  assert.deepEqual(parseSize('שום 4 ראשים'), { value: 1, unit: 'unit', count: 4 });
  assert.deepEqual(parseSize('4 ראשים חשמלי סנסטיב'), { value: 1, unit: 'unit', count: 4 });
  // singular "ראש" is no count word ("עט 0.7 ראש סיכה")
  assert.equal(parseSize('עט ראש סיכה'), null);
  // "יחידה" alone stays no size: the same garlic barcode is "שום 4 ראשים" at one chain, "שום יבש יחידה" at two
  assert.equal(parseSize('שום יבש יחידה'), null);
});
