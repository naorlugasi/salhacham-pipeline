import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts, assignConcept, matchingConcepts } from '../src/catalog/concepts.js';

/**
 * 3.12.2026 - instant cups ("מנה חמה" / "תבשיל"): the dish in the cup names the concept, never the sauce or the
 * dry staple it is made of. Every name is a real chain name of the 2.12 publish, with the near-miss that must stay.
 */
const concepts = loadConcepts();
const is = (name, id) => assert.equal(assignConcept(name, concepts), id, `${name} -> ${id}`);
const isNot = (name, id) => assert.ok(!matchingConcepts(name, concepts).some((c) => c.id === id), `${name} is not ${id}`);

test('instant-pasta: a pasta cup is not the sauce it is flavoured with, nor a frozen pizza', () => {
  for (const name of ['מנה חמה פסטה ברוטב פיצה 61 גרם', 'פסטה ברוטב פיצה 61 גר מנה חמה אסם', 'מנה חמה פסטה פיצה בדצ', 'מנה חמה פסטה ברוטב עגבניות אסם 62 גרם',
    'מנה חמה פסטה עגב. בדצ', 'מנה חמה פסטה מוקרמת בטעם עוף אסם 55 גרם', 'פסטה מוקרמת מנה חמה אסם', 'אסם תבשיל פסטה ברוטב פטריות מוקרם']) is(name, 'instant-pasta');
  is('רוטב פיצה 300 גרם', 'pizza-sauce');
  is('רוטב עגבניות לפסטה 350 מל', 'pasta-sauce-tomato');
  is('רוטב פטריות 250 גר', 'mushroom-sauce');
  isNot('פסטה פנה 500 גרם', 'instant-pasta');
});

test('instant-couscous: a couscous dish is not dry couscous; quick-cooking dry couscous stays', () => {
  for (const name of ['מנה חמה קוסקוס עם ירקות אסם 84 גרם', 'מנה חמה קוסוקס וירקות אסם 84 גרם', 'מנה חמה קוסקוס+ירקות 84ג', 'תבשיל קוסקוס עם ירקות 146 גרם אסם', 'מנת הבית תבשיל קוסקוס']) is(name, 'instant-couscous');
  for (const name of ['קוסקוס דק להכנה מהירה תומר 350 גרם', 'קוסקוס 500 גרם']) is(name, 'couscous');
});

test('instant-rice reads "מנה חמה" as well as "תבשיל"; a seasoning mix is not a rice dish', () => {
  for (const name of ['מנה חמה אורז יסמין בסגנון תאילנדי', 'מנה חמה ווק אורז בסגנון סצ\'ואן', 'תבשיל אורז בסגנון מקסיקני']) is(name, 'instant-rice');
  isNot('דורות תערובת תיבול - לקציצות, אורז ותבשילים', 'instant-rice');
  isNot('אורז יסמין 1 ק"ג', 'instant-rice');
});

test('instant-mac-cheese: "מק&ציז" and a cheese-based macaroni meal; the spaghetti bolognese cup with the word "רוטב" stays a noodle cup', () => {
  for (const name of ['מנה חמה מק&ציז 58 גרם', 'מנה חמה מק&צ\'יז', 'תבשיל ארוחת מקרוני עם רוטב על בסיס גבינה']) is(name, 'instant-mac-cheese');
  for (const name of ['מנה חמה ספגטי ברוטב בולונז אסם 65 גרם', 'מנה חמה ספגטי בולונז 65 גרם']) is(name, 'instant-noodles');
  isNot('רוטב מק אנד צ\'יז 250 גר', 'instant-mac-cheese');
});
