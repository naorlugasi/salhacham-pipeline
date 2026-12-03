import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts, assignConcept } from '../src/catalog/concepts.js';
import { conceptVote } from '../scripts/build-products.mjs';

/**
 * 3.12.2026 - QA on the closest list: processed toast slices ("טוסטי") sat in the named hard cheeses (edam, emmental, cheddar,
 * yellow block), so a weighed Edam card led with processed slices. The word is the product: every cheese concept refuses it and
 * processed-cheese takes it. And "גבינה קשה למחצה" is a yellow cheese by another name: one family with yellow-cheese (which does
 * not substitute between its leaves), so a chain with no product under that exact name still has close choices.
 * Every name is a real chain name.
 */
const concepts = loadConcepts();
const byId = new Map(concepts.map((c) => [c.id, c]));
const is = (name, id) => assert.equal(assignConcept(name, concepts), id, `${name} -> ${id}`);

test('toast slices are processed cheese whatever cheese the name borrows', () => {
  for (const name of ['טוסטי גבינה בסגנון אמריקאי אדם 23%', 'טוסטי טעם אדם 22% 20', 'גבינת טוסטי אדם 200', 'ת.גבינה טוסטי אמנטלר', 'ת.גבינה טוסטי צדר 32',
    'טוסטי עמק אמריקאי אדם 200 גרם', 'טוסטי גבינה 23% 200 גרם', 'גבינה מותכת טוסטי 23% שומן 200 ג\'']) is(name, 'processed-cheese');
  assert.equal(conceptVote(['טוסטי גבינה בסגנון אמריקאי אדם 23%', 'טוסטי עמק אמריקאי אד', 'גבינה מותכת טוסטי 23% שומן 200 ג\''].map((name) => ({ name, brand: null })), concepts).winner, 'processed-cheese');
});

test('near misses stay: toast bread, Fitness Tostiz, slices "for toasts"', () => {
  is('פיטנס טוסטיז סלק 100 גר', 'rusks');
  for (const name of ['לחם טוסטים 700 גרם ללא תוספת סוכר.', 'פרוסות גבינה בטעם גאודה לכריכים וטוסטים']) assert.notEqual(assignConcept(name, concepts), 'processed-cheese', name);
});

test('semi-hard cheese shares the yellow-cheese family', () => {
  is('גבינה קשה למחצה הולנד פרזידנט 24.5% 160 גרם', 'semi-hard-cheese');
  assert.equal(byId.get('semi-hard-cheese').family.id, 'yellow-cheese');
  assert.equal(byId.get('yellow-cheese-block').family.id, 'yellow-cheese');
});
