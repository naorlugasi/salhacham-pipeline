// 3.12.2026 (products survey, then main: general fixes for three classes of wrong sizes). Every name below is a real chain name.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSize } from '../src/catalog/size.js';
import { reconcileWithChainFields } from '../scripts/build-products.mjs';

test('a weight of protein is no pack size; a tub of protein powder keeps its weight', () => {
  assert.equal(parseSize('משקה GO בטעם קפה 25 גרם חלבון ללא תוספת סוכר', { unitHint: 'ml' }), null);
  assert.equal(parseSize('יוגורט GO חלבון 20 גרם', { unitHint: 'g' }), null);
  assert.deepEqual(parseSize('GO משקה חלב עם קפה 27 גרם חלבון תנובה 340 מ"ל', { unitHint: 'ml' }), { value: 340, unit: 'ml', count: 1 });
  assert.deepEqual(parseSize('יוגורט פרו 20 גרם חלבון עם פתיתים בציפוי שוקולד מריר דנונה 178 גרם', { unitHint: 'g' }), { value: 178, unit: 'g', count: 1 });
  assert.deepEqual(parseSize('אבקת חלבון 900 גרם', { unitHint: 'g' }), { value: 900, unit: 'g', count: 1 });
});

test('a plural pack word counts beside a measure only, and the figure-eight pretzel is no 8-pack', () => {
  assert.deepEqual(parseSize('מארז פחיות ספרייט ליים רביעיות 250 מ"ל', { unitHint: 'ml' }), { value: 250, unit: 'ml', count: 4 });
  assert.deepEqual(parseSize('ריו מרה טונה בשמן זית שישיות 80 גרם', { unitHint: 'g' }), { value: 80, unit: 'g', count: 6 });
  assert.equal(parseSize('אפלסנקס שישיות רסק תפוחי עץ ללא ת.סוכר', { unitHint: 'g' }), null);
  assert.deepEqual(parseSize('בייגלה שמיניות עם מלח 200 גרם', { unitHint: 'g' }), { value: 200, unit: 'g', count: 1 });
});

const fields = (value, families = 2, unit = 'g') => ({ size: { value, unit, count: 1 }, families });

test('the names against the total two or more chain families state', () => {
  // a pack word multiplied a figure that was already the whole pack
  assert.deepEqual(reconcileWithChainFields({ value: 150, unit: 'g', count: 4 }, fields(150), { names: ['סוכריות לעיסה מנטוס מנטה רביעיה 150 גרם'] }),
    { kind: 'total-as-each', size: { value: 37.5, unit: 'g', count: 4 } });
  // one portion and a count the name states
  assert.deepEqual(reconcileWithChainFields({ value: 100, unit: 'g', count: 1 }, fields(1500), { names: ['מארז משפחתי המבורגר 100גר 15 יח בלדי'] }),
    { kind: 'missing-count', size: { value: 100, unit: 'g', count: 15 } });
  assert.deepEqual(reconcileWithChainFields({ value: 500, unit: 'ml', count: 1 }, fields(6000, 2, 'ml'), { names: ['מים מינרלים קורל 500מ"ל מארז12יח'] }).size, { value: 500, unit: 'ml', count: 12 });
  // a count no name states is no count: a protein yogurt's 20 g against its 200 g cup
  assert.deepEqual(reconcileWithChainFields({ value: 20, unit: 'g', count: 1 }, fields(200), { names: ['יוגורט GO בטעם תות 20 גרם חלבון בגביע'] }),
    { kind: 'contradicted', size: { value: 200, unit: 'g', count: 1 } });
  assert.deepEqual(reconcileWithChainFields({ value: 2.5, unit: 'g', count: 1 }, fields(800), { names: ['פריניר עגב קוביות A2.5 גר'] }).kind, 'contradicted');
  // agreeing, too few families, another measure, or apart but under three times: untouched
  assert.equal(reconcileWithChainFields({ value: 178, unit: 'g', count: 1 }, fields(175)), null);
  assert.equal(reconcileWithChainFields({ value: 20, unit: 'g', count: 1 }, fields(200, 1)), null);
  assert.equal(reconcileWithChainFields({ value: 1, unit: 'unit', count: 6 }, fields(678)), null);
  assert.equal(reconcileWithChainFields({ value: 275, unit: 'g', count: 1 }, fields(550), { names: ['זית חרוזית שחור יבנה 275 גרם'] }), null);
});
