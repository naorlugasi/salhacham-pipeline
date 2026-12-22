// 15.12.2026: three foods sat in non-food departments because no concept claimed them (pipeline 642a887 left them to products).
import test from 'node:test';
import assert from 'node:assert/strict';
import { concepts, assignConcept } from '../src/catalog/concepts.js';
import { categorize } from '../src/catalog/categorize.js';

const list = concepts();
const concept = (name) => assignConcept(name, list);
const dept = (name) => categorize(name, concept(name));

test('shrimp: the plain and the coated are two concepts in the meat and fish department', () => {
  for (const n of ['שרימפס מקולף 500 גר קפוא L', 'שרימפס מבושל 31-40 1', 'בייבי שרימפס 500 גר', 'שרימפס בייבי 500 גרם קפוא']) assert.equal(concept(n), 'shrimp', n);
  for (const n of ['שרימפס טמפורה 300 גר', 'שרימפס מצופה פנקו 300 גרם', 'פופקורן שרימפס 500 ג', 'קריספי שרימפס (ללא זנב ) 180 גרם']) assert.equal(concept(n), 'shrimp-coated', n);
  assert.equal(dept('שרימפס בייבי 500 גרם קפוא'), 'בשר ועוף');
  assert.equal(dept('שרימפס טמפורה 300 גר'), 'בשר ועוף');
});

test('shrimp: a filling, a pet food and a surimi are not shrimp', () => {
  for (const n of ['גיוזה שרימפס 240 גרם', 'הקאו שרימפס 240 גר', 'פנסי פיסט דג קוד ושרימפס', 'סורימי שרימפס 200 גר', 'זיתים ירוקים ממולאים בשרימפס 300 גר ITLV']) {
    assert.ok(!['shrimp', 'shrimp-coated'].includes(concept(n)), n);
  }
  assert.equal(concept('פירורי לחם פנקו 200 גרם'), 'breadcrumbs');
});

test('seitan: its own concept in the vegan department; a chocolate that only contains the letters is not', () => {
  for (const n of ['סייטן קפוא ביתי 500 גרם טבע דלי', 'סייטן טבעי טבע דלי 350 גר', 'סייטן מקורי 350גרם ט']) assert.equal(concept(n), 'seitan', n);
  assert.equal(dept('סייטן קפוא ביתי 500 גרם טבע דלי'), 'טבעוני');
  assert.notEqual(concept('סנסייטן 156 גר מילקה'), 'seitan');
});

test('skewers: a meat skewer is meat, a bamboo skewer stays a kitchen item', () => {
  for (const n of ['שיפודי אנטריקוט טרי', 'קוביות שייטל לשיפודי']) assert.equal(concept(n), 'meat-skewers', n);
  assert.equal(dept('שיפודי אנטריקוט טרי'), 'בשר ועוף');
  assert.equal(concept('שיפודי אנטריקוט קפוא'), 'meat-skewers-frozen'); // 22.12.2026: skewers got their frozen twin
  assert.equal(concept('שיפודי במבוק 100 יח'), 'bamboo-skewers');
  assert.equal(concept('שיפודי פרגית'), 'chicken-thigh-fillet');
  assert.notEqual(concept('שיפוד גומיבורגר 20 י'), 'bamboo-skewers');
});
