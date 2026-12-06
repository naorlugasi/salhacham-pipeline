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

// Backend 6.12.2026: "תרסיס מסיר אבנית 750" (7290001246108) against two chains' fields of 75 - centilitres - read 75 ml and
// lost its same-size offers. A promotion of the barcode that states the name's total with a unit keeps the name.
test('a contradiction yields to the barcode\'s own promotion text stating the name\'s total', () => {
  const names = ['תרסיס מסיר אבנית 750'];
  assert.equal(reconcileWithChainFields({ value: 750, unit: 'ml', count: 1 }, fields(75, 2, 'ml'), { names, promos: ['תרסיס לניקוי טאץ 750מ"ל ב11.90ש'] }), null);
  assert.equal(reconcileWithChainFields({ value: 750, unit: 'ml', count: 1 }, fields(75, 2, 'ml'), { names }).kind, 'contradicted', 'no promotion: as before');
  // a promotion stating another figure confirms nothing (the protein yogurt keeps its cup)
  assert.equal(reconcileWithChainFields({ value: 20, unit: 'g', count: 1 }, fields(200), { names: ['יוגורט GO 20 גרם חלבון'], promos: ['יוגורט GO 200 גרם'] }).kind, 'contradicted');
});

// Backend 6.12.2026: a duvet's cut dimensions were read as packs (priced as 440 duvets), an 18-pack of 200 ml cartons as
// one carton. Measured over every chain name: these two classes change 3 + 2 names and nothing else.
test('a textile\'s bare "N*M" is its sides; a volume after a count is one unit\'s', async () => {
  const { parseSize } = await import('../src/catalog/size.js');
  assert.equal(parseSize('שמיכת פוך זוגי 220*2', { unitHint: 'unit' }), null);
  assert.deepEqual(parseSize('מגבוני בייביסיטר מבושמים 60*8', { unitHint: 'unit' }), { value: 1, unit: 'unit', count: 8, perPack: 60 }, 'wipes stay packs');
  assert.deepEqual(parseSize('משקה קל בטעם ענבים קש 18 יח\' 200 מ"ל', { unitHint: 'ml' }), { value: 200, unit: 'ml', count: 18 });
  assert.deepEqual(parseSize('מים מינרלים טבעיים 12 יח 500 מ"ל', { unitHint: 'ml' }), { value: 500, unit: 'ml', count: 12 });
  assert.deepEqual(parseSize('פיתות 10 יח\' 800 גרם', { unitHint: 'g' })?.count ?? 1, 1, 'a weight after a count stays the total');
});
