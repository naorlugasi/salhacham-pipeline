// 6.12.2026: the backend's same-data check and the measurement of ruling 8's fill-only form.
// A garment is in no food department (waffle-knit pyjamas sat in the wafers concept and the snacks aisle); a single-fruit
// juice's own fruit is the product, not a flavour, and its colour is stated or not; a deodorant is men's or women's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readConcepts } from '../src/catalog/concepts.js';
import { categorize } from '../src/catalog/categorize.js';
import { compatible } from '../src/pricing/substituteRules.js';

test('a garment matches no food concept and lands in no food department', () => {
  for (const name of ['סט פיגמה פייר קרדין וופל', 'חולצת וופל ארוכה', 'אוברול וופל דובון', 'מכנסים כותנה ליקרה 5 כיסים CD13 חאקי 42']) {
    const { hits } = readConcepts(name);
    assert.deepEqual(hits.map((c) => c.id), [], name);
    assert.ok(!['חטיפים וממתקים', 'משקאות'].includes(categorize(name, null)), name);
  }
  // the waffle itself, diaper pants, T-shirt trash bags and a pigment eye shadow are untouched
  assert.deepEqual(readConcepts('וופל במילוי קרם וניל 200 גרם').hits.map((c) => c.id), ['wafers']);
  assert.equal(categorize('מכנסונים בייבי דריי פמפרס מידה 4', null), 'תינוקות');
  assert.deepEqual(readConcepts('צללית פיגמנט בתפזורת 119').hits.map((c) => c.id), ['eye-shadow']);
});

const drink = (name, conceptId, ml = 1000) => ({ name, conceptId, category: 'משקאות', isWeighted: false, size: { value: ml, unit: 'ml', count: 1 } });
const run = (a, b, purpose = 'cheaper') => compatible({ product: a, candidate: b, requireSize: true, sizeUnit: 'ml', purpose, qty: 1 });

test('grape juice: its own grapes are no flavour; its colour is an axis; other juices keep their fruit', () => {
  assert.equal(run(drink('מיץ ענבים אדום 1 ליטר', 'juice-grape'), drink('תירוש אדום 1 ליטר', 'juice-grape')).ok, true);
  assert.equal(run(drink('תירוש 1 ל לבן 100%', 'juice-grape'), drink('תירוש מיץ ענבים אדום', 'juice-grape')).reason, 'variant');
  assert.equal(run(drink('מיץ ענבים 1 ליטר', 'juice-grape'), drink('מיץ ענבים אדום 1 ליטר', 'juice-grape')).ok, true, 'unstated passes');
  assert.equal(run(drink('מיץ תפוזים 1 ליטר', 'juice-orange'), drink('מיץ תפוזים מנגו 1 ליטר', 'juice-orange')).reason, 'variant');
  assert.equal(run(drink('מיץ תפוזים 100% 1 ליטר', 'juice-orange'), drink('מיץ תפוגזר 1 ליטר פריניב', 'juice-orange')).ok, false, 'orange-carrot is not plain orange');
});

test('a deodorant is men\'s or women\'s when its name says so', () => {
  const d = (name) => ({ name, conceptId: 'deodorant', category: 'טיפוח ויופי', isWeighted: false, size: { value: 150, unit: 'ml', count: 1 } });
  assert.equal(run(d('ספריי אקס לגבר בלאק 150 מל'), d('דאודורנט ספריי לאישה 150 מל')).reason, 'variant');
  assert.equal(run(d('ספריי אקס לגבר 150 מל'), d('דאודורנט ספריי 150 מל')).ok, true, 'unstated passes');
});
