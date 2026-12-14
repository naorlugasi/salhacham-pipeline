// Concept-less sweep, batch 4 (14.12.2026): bakery, dairy, produce and leftovers. docs/CONCEPTS.md section 38.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { concepts, assignConcept } from '../src/catalog/concepts.js';

const list = concepts();
const is = (name, id) => assert.equal(assignConcept(name, list), id, name);
const not = (name, id) => assert.notEqual(assignConcept(name, list), id, name);

test('bakery, dairy and produce kinds that had no concept', () => {
  is("ג'ינג'ר ארוז 250ג חוות תקוע", 'fresh-ginger');
  is('פסיפלורה ארוזה', 'passionfruit');
  is('גבינת כבשים עם זיתים שחורים', 'sheep-cheese-other');
  is('קרם פרש 40% שומן משק יעקבס', 'creme-fraiche');
  is('חלומי 24% 200 גר', 'halloumi-cheese');
  is('סלמון גרבלקס פרוס', 'gravlax');
  is('פחזניות וניל חלבי 280 גר קפולסקי אדל', 'profiteroles');
  is('ורניקי תפו"א 600 גר שלושת האופים', 'vareniki-frozen');
  is('בצק עוגיות שוקוציפס דאבל 680 ג', 'cookie-dough');
  is('חטיפי פיצה גבינה מעדנות 650 גרם', 'snack-pizza-frozen');
  is('רוסטיק מאפין חמישיות וניל שוקו צ`יפס', 'cake-muffin');
  is('חטיפי בורקיטס גבינות', 'bourekas-frozen');
  is('עוגת הבית בראוניס פאדג\'', 'cake-chocolate');
  is('מצת מהודר 1 יחידה', 'lighter');
  is('חול קריסטל מודיפיי 3.8 ליטר', 'cat-litter');
  is('טאצ אשפתון עבה 50 יחידות', 'trash-bags');
});

test('look-alike words stay out', () => {
  is('עוגת הבית דמקה שוקו וניל', 'cake-damka');
  not('קיט קט צאנקי בצק עוגיות 42 גרם', 'cookie-dough');
  not('מאפינס צבעוני מס\' 2 200 יח\'', 'cake-muffin');
  not('ריצפז סנו פרש הום מלון חלומי 2 ליטר', 'halloumi-cheese');
  not('מנגו פסיפלורה הגן הקסום', 'passionfruit');
  not('גבינת ברינזה כבשים 18% 250 גרם', 'sheep-cheese-other');
  not('מאפה בצק עלים למילוי', 'filled-puff-pastry');
});
