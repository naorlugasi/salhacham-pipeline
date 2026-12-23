// 23.12.2026, second round on the review queue's typed-majority-lost items (main session, 20.12: settle them as
// classes through the concept rules, never by pins). Each test is one general rule; the names are real catalogue rows.
// No dated fixtures here: nothing in this file depends on the clock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { concepts, assignConcept } from '../src/catalog/concepts.js';

const list = concepts();
const c = (name) => assignConcept(name, list);

test('a liqueur is a liqueur, whatever food its name mentions', () => {
  // "הרינג" here is the Heering distillery, not the fish
  assert.equal(c('ליקר שרי הרינג 700 מ"ל'), 'liqueur');
  assert.equal(c('הרינג ליקר שרי 1 ליט'), 'liqueur');
  assert.equal(c("ג'ים בים דבש ליקר על בסיס וויסקי ברבן"), 'liqueur');
  assert.equal(c('ליקר טנסי קינמון על'), 'liqueur');
  assert.equal(c('ליקר לביא שוקולד מריר 500מ"ל'), 'liqueur');
  // the fish, the honey and the chocolate with liqueur inside stay where they were
  assert.equal(c('פילה הרינג כבוש'), 'herring');
  assert.equal(c('דבש טהור 500 גרם'), 'honey');
  assert.equal(c('בונבוניירה ממתקי שוקולד מריר עם ליקר רום SHOOTERS RUM'), 'chocolate-gift-box');
});

test('a flavoured whisky is neither honey nor cinnamon', () => {
  assert.notEqual(c("וויסקי ג'ק דניאלס דבש"), 'honey');
  assert.notEqual(c('ברבן אולד וירג\'יניה דבש 700 מ"ל'), 'honey');
  assert.notEqual(c("וויסקי ג'ק דניאלס קינמון"), 'spice-cinnamon');
  assert.equal(c('קינמון טחון 100 גרם'), 'spice-cinnamon');
});

test('khinkali is spelled both ways and is the pelmeni concept, not kreplach', () => {
  assert.equal(c('חינקאלי כיסוני בקר וכבש 800 גרם'), 'pelmeni');
  assert.equal(c('חינקלי בשר 800 גרם'), 'pelmeni');
  assert.equal(c('קרפלך במילוי בשר בקר'), 'kreplach');
});

test('Danone PRO in Latin letters is the protein yogurt', () => {
  assert.equal(c('יוגורט דנונה PRO עם שכבה בטעם פירות יער 0% שומן'), 'yogurt-protein');
  assert.equal(c('יוגורט דנונה PRO ZERO בטעם פיסטוק 0% שומן'), 'yogurt-protein');
  assert.equal(c('דנונה PRO יוגורט בטעם וניל עוגיות 0% שומן'), 'yogurt-protein');
  assert.equal(c('דנונה פרו 20 שכבות פירות יער לל"ס'), 'yogurt-protein');
  assert.equal(c('משקה יוגורט פרו חלבון תות ללס 265 מל'), 'yogurt-drink');
});

test('cut names: a mac and cheese pasta is not plain pasta, jam butter cookies are not plain butter cookies', () => {
  assert.notEqual(c("פסטה בטעם מק אנד צ'י"), 'pasta-other');
  assert.equal(c('קנור פסטה טעם מק אנד ציז 150 גר{רבנות}'), 'instant-mac-cheese');
  assert.notEqual(c('עוגיות בטעם חמאה ריב'), 'cookies-butter');
  assert.equal(c('עוגיות חמאה 400 גרם'), 'cookies-butter');
});

// 23.12.2026, after the pipeline's settled-twin report left five concept-null products in the queue.
test('ground fish is not the fillet or the whole fish it is made of', () => {
  for (const [name, wrong] of [['נילוס טחון 1 ק"ג קפוא רוזנרס', 'nile-perch-frozen'], ['נילוס טחון 500 גרם', 'nile-perch'],
    ['סלמון טחון 500 גרם ש', 'salmon'], ['טונה אלבקור טחון 500 גרם קפוא רוזנרס', 'tuna-fish-frozen'],
    ['קרפיון טחון 500 גרם', 'carp'], ['בקלה טחון 500 גרם', 'cod']]) assert.notEqual(c(name), wrong, name);
  assert.equal(c('פילה נסיכת הנילוס טרי'), 'nile-perch');
  assert.equal(c('פילה סלמון טרי'), 'salmon');
});

test('a schnitzel in animal shapes is the shaped-nuggets concept, not a plain schnitzel', () => {
  assert.equal(c("שניצל ג'ונגל - חזה עוף בצורת חיות בציפוי פירורי לחם מעודנים"), 'chicken-nugget-shapes');
  assert.equal(c('שניצל גונגל 700 גר מאמא עוף'), 'chicken-nugget-shapes');
  assert.equal(c('שניצל בצורת חיות 700 גרם'), 'chicken-nugget-shapes');
  assert.equal(c('שניצל עוף טרי'), 'schnitzel-chicken');
  assert.notEqual(c('פסטה בצורת חיות'), 'chicken-nugget-shapes');
});
