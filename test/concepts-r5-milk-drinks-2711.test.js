import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts, assignConcept, matchingConcepts, conceptById } from '../src/catalog/concepts.js';

/**
 * 27.11.2026 - receipt audit round 5, step r5-tr-milk-drinks (findings 643, 650, 952, 1117, 953, 1099, 1255).
 * Every name is a real chain name of the 19.11 publish.
 */
const concepts = loadConcepts();
const is = (name, id) => assert.equal(assignConcept(name, concepts), id, `${name} -> ${id}`);
const isNot = (name, id) => assert.ok(!matchingConcepts(name, concepts).some((c) => c.id === id), `${name} is not ${id}`);

test('animal-free milk is a product of its own: Remilk plain, barista and vanilla, and the Yotvata animal-free drink', () => {
  for (const name of [
    'החלב החדש מושלם לקפה', 'החלב החדש מושלם לקפה 750 מל', 'החלב החדש וניל פלוס', 'החלב החדש וניל750 רימילק', 'החלב החדש 3% 750מ רימילק',
    'החלב החדש רימילק גד', 'החלב החדש 3% - משקה המכיל חלבון חלב שאינו מן החי', 'החלב החדש 3% בטעם וניל מועשר פלוס',
    'יטבתה משקה על בסיס חלבון BLG שאינו מן החי 3% שומן', 'משקה COW FREE יטבתה 1 ליטר', 'משקה קאופריי 3% יטבת',
  ]) is(name, 'animal-free-milk');
  assert.equal(conceptById('animal-free-milk', concepts).family.id, 'animal-free-milk');
});

test('animal-free milk is never cow milk, never coffee, never a protein or flavoured milk drink (the vegan rule)', () => {
  for (const name of ['החלב החדש 3% - משקה המכיל חלבון חלב שאינו מן החי', 'משקה חלב 3% שאינו מן החי 1 ליטר', 'חלב 3% רימילק 750 מל', 'החלב החדש מושלם לקפה']) {
    for (const id of ['milk-3', 'milk-1', 'milk-uht', 'milk-lactose-free', 'milk-drink-flavored', 'protein-milk-drink', 'coffee-roasted-other']) isNot(name, id);
  }
  // cow milk and the plant drinks keep their own concepts
  is('חלב טרי 3% תנובה 1 ליטר', 'milk-3');
  is('משקה שיבולת שועל טבעוני 1 ליטר', 'oat-milk-drink');
  is('משקה סויה 1 ליטר', 'soy-milk-drink');
});

test('"לקפה" still keeps ground coffee out of a milk drink', () => {
  isNot('החלב החדש מושלם לקפה', 'coffee-roasted-other');
});

test('milk-drink-flavored: a milk name with a stated flavour is a flavoured milk drink without the word "משקה"; a flavour is not the product', () => {
  is('חלב וניל 1 ליטר', 'milk-drink-flavored');
  is('חלב בטעם בננה 1 ליטר', 'milk-drink-flavored');
  is('משקה חלב בטעם בננה 1 ליטר', 'milk-drink-flavored');
  // "חלב" as a flavour or an ingredient of something else
  for (const name of ['וופל בטעם חלב 216 גר ROSHEN', 'סוכריות ללא תוספת סוכר בטעם ריבת חלב מיה 80 גרם', 'סירופ בטעם ריבת חלב מרדל 550 גרם', 'עוגת טורט פרווה בטעם ריבת חלב - בקירור', 'יוגורט חלב בטעם וניל', 'הפסקת אוכל דגני עוגי ומשקה חלב עמיד בטעם וניל', 'חלב מלא בטעם של פעם']) isNot(name, 'milk-drink-flavored');
  // plain milk, chocolate milk and the coffee drinks keep theirs
  is('חלב טרי 3% תנובה 1 ליטר', 'milk-3');
  isNot('משקה חלב בטעם שוקו בבקבוק אישי', 'milk-drink-flavored');
});

test('chocolate-milk-drink: a chocolate-flavoured drinking product (Danny) is a chocolate milk drink; chocolate bars, puddings and powders are not', () => {
  for (const name of ['מארז 4 יחידות דני לשתייה בטעם שוקולד + קשים', 'דני שלוק שוקולד רביע', 'דני שוקולד לשתייה מא', 'דני שלוק שוקולד 4*125גרם', 'דני בטעם שוקולד לשתייה 4*125 מ"ל']) is(name, 'chocolate-milk-drink');
  for (const name of ['שוקולד חלב תנובה', 'שוקולד מריר 70% 100 גרם', 'אבקת שוקולד לשתייה', 'ממרח שוקולד 400 גרם', 'עוגיות שוקולד צ\'יפס', 'גלידת שוקולד 1 ליטר', 'מעדן שוקולד דני 4*100']) isNot(name, 'chocolate-milk-drink');
  // the existing members stay
  for (const name of ['שוקו טרה מועשר בבקבוק 250 מ"ל', 'שקית שוקו מוקה יטבתה 225 מ"ל.', 'ריוויון תנובה 1 ליטר', 'משקה שוקו בטעם מקופלת יטבתה']) is(name, 'chocolate-milk-drink');
});

test('review 27.11: flavoured milk without "משקה" needs milk as the head of the name; plant drinks, goat, condensed, body care, sweets and lactose-free keep their own place', () => {
  for (const name of ['חלב קוקוס בטעם וניל', 'חלב אורז וניל', 'כדורי חלב בטעם וניל', 'חטיף חלב וניל']) isNot(name, 'milk-drink-flavored');
  is('חלב עיזים וניל', 'milk-goat');
  is('חלב מרוכז ממותק וניל', 'condensed-milk');
  is('תחליב רחצה חלב וניל', 'body-wash');
  is('שייק חלב וניל', 'milkshake-fruit');
  is('חלב נטול לקטוז וניל2% 1ל', 'milk-lactose-free');
  is('חלב וניל 1 ליטר', 'milk-drink-flavored');
});

test('review 27.11: chocolate-milk-drink does not admit hot chocolate, cocoa or dark chocolate sold by the gram', () => {
  for (const name of ['שוקולד חם לשתייה 300 גרם', 'קקאו שוקולד לשתייה 500 גר', 'שוקולד מריר לשתייה']) isNot(name, 'chocolate-milk-drink');
  is('שוקולד מריר לשתייה', 'chocolate-bar-dark');
  is('דני שלוק שוקולד 4*125גרם', 'chocolate-milk-drink');
});
