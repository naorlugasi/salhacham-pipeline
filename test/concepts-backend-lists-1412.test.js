// Strays read off the backend's 198 much-dearer lists (14.12.2026): a product filed in the concept of a word it
// only carries as a filling, a flavour or a brand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { concepts, assignConcept } from '../src/catalog/concepts.js';

const list = concepts();
const is = (name, id) => assert.equal(assignConcept(name, list), id, name);
const not = (name, id) => assert.notEqual(assignConcept(name, list), id, name);

test('a doughnut is a doughnut, not the jam inside it; an absorbent pad is not a doughnut', () => {
  for (const n of ['סופגנייה מיני עם ריבה', 'סופגנייה גדולה ללא ריבה', 'מארז 4 סופגניות עם ריבה לל"ג קפוא', 'סופגניות לל"ג מילוי ריבת חלב כ240 גרם', 'מארז 3 סופגניות']) is(n, 'sufganiya');
  not('טופ פד סופגנית מקסי לונג 20 יח', 'sufganiya');
  is('ריבת תות 340 גרם', 'jam');
});

test('a filling, a flavour or a pet line is not the product', () => {
  not('אנטון ברג-מרציפן פטל בליקר תפוז 220 גר', 'liqueur');
  not('אנטון ברג בקבוק שוק מילוי ליקר 62 גרם', 'liqueur');
  is('ליקר שזיפים שיכר', 'liqueur');
  not('סופרים פלואוריד+קלציום גזע קטן 300 ג', 'calcium');
  is('קלציום 600 סופהרב', 'calcium');
  not('זפיר קפה אקסטרה 280 גרם', 'coffee-roasted-other');
  not('קלוגס חטיף דגני אורז רייס קריספיס 360 גר', 'rice-chip-snack');
});

test('a treat for a kitten is a cat treat, not kitten food', () => {
  is('פרמיו סטיק עוף לחתלתול 30 גר', 'cat-treats');
  is('פרמיו חטיף לחתלתול במרקם קרם נוזלי טונה - 4 יחידות', 'cat-treats');
  is('לה קט חתלתולים 2.85 ק"ג', 'cat-food-kitten');
});
