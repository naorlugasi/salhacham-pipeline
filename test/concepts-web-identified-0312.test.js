import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts, assignConcept, matchingConcepts, loadGroups } from '../src/catalog/concepts.js';
import { verifiedRecord } from '../src/catalog/verified.js';

/**
 * 3.12.2026 - Naor: "גליל רוזה דלתון זה יין רוזה - לברר ברשת מה זה כל דבר ואז לסווג לקטגוריה הנכונה".
 * The products the rosé rule (1299497) left without a concept were read on the web once each and classified:
 * the mug and the blanket by two new general concepts, the wine and the perfume (no product word in the only
 * chain name) by a verified pin. Every name is a real chain name of the 2.12 publish.
 */
const concepts = loadConcepts();
const is = (name, id) => assert.equal(assignConcept(name, concepts), id, `${name} -> ${id}`);
const isNot = (name, id) => assert.ok(!matchingConcepts(name, concepts).some((c) => c.id === id), `${name} is not ${id}`);

test('mug: "מאג" with a sign of a cup is a mug; the instant coffee, the yogurt pack and Shufersal\'s "מאג." ice-cream packs are not', () => {
  for (const name of ['מאג רוזה', 'מאג יהלום', 'מאג קשת קרמיקה - 360 מ"ל - מיקס צבעים', 'מאג 250 מ"ל MILANO', 'מאג תרמי 450 מל צבעוני',
    'מאג שקוף ורסאי 250', 'מאג אפרופו 250', 'מאג צבע אדום קולורמה', 'מארז 3 מאג זכוכית לוני טונס 360 מ"ל מודפס']) is(name, 'mug');
  for (const [name, id] of [['נסקפה רד מאג 200 גרם', 'coffee-instant'], ['קפה נמס רד מאג 200 ג', 'coffee-instant'], ['מאג 8*150ג יופלה לבן', 'yogurt-plain'],
    ['מאג.גלידל תות לימון8*80ג', 'icecream-multipack'], ['מאג.שרבט בטעמי פירות380', 'sorbet'], ['מארז 4יח כוס מאג זכוכית פרמיום 340 מ"ל', 'cup-glass']]) is(name, id);
  for (const name of ['מאג.קורנטו וניל פרוה6*63', 'מאג.6גלידיאט שוקו+סירופ', 'מאג 8*150ג יופלה פרי']) isNot(name, 'mug');
});

test('blanket: "שמיכה" and "כירבולית" are a blanket; a doll that comes with a blanket is not', () => {
  for (const name of ['כירבולית רוזה', 'כירבולית פליז איימי', 'שמיכת פוך לבן יחיד 200*150 ס"מ', 'שמיכה מפנקת 200*150ס"מ', 'שמיכת קיץ יחיד 150*200 ס"מ', 'שמיכה כבדה 9 ק"ג']) is(name, 'blanket');
  for (const name of ['בובת אריה עם שמיכה', 'בובת ברבור עם שמיכה']) isNot(name, 'blanket');
  for (const name of ['מאג רוזה', 'כירבולית רוזה']) isNot(name, 'wine-rose');
});

test('both new concepts sit in a home group', () => {
  const groups = loadGroups();
  const of = (id) => Object.entries(groups).find(([, g]) => g.families.includes(id))?.[0];
  assert.equal(of('mug'), 'home-kitchenware');
  assert.equal(of('blanket'), 'home-textile');
});

test('verified pins: the Dalton Galil rosé is a rosé wine, 212 VIP Rosé Elixir is a perfume', () => {
  assert.equal(verifiedRecord('g7290016607772')?.conceptId, 'wine-rose');
  assert.equal(verifiedRecord('g8411061083482')?.conceptId, 'perfume');
});

// Naor 3.12 ("כן, להוסיף"): the 11 Keshet "מנה עסקית" barcodes are cooked meals (cheapersal: "מנה עסקית פילה מרלוזה בבלילה 500 גר").
test('ready-meal: a "מנה עסקית" is a ready meal whatever dish it holds; the plain dish keeps its concept', () => {
  for (const name of ['מנה עסקית גולש בקר 5', 'מנה עסקית לשון ברוטב', 'מנה עסקית פילה מרלוז', 'מנה עסקית קציצות דג', 'מנה עסקית קציצות עוף', 'מנה עסקית שניצלונים', 'מנה עסקית שוקי עוף ב']) is(name, 'ready-meal');
  for (const [name, id] of [['מנה עסקית קציצות עוף', 'chicken-meatballs'], ['מנה עסקית שניצלונים', 'chicken-nuggets'], ['מנה עסקית קציצות דג', 'fish-cakes']]) isNot(name, id);
  for (const name of ['מנה חמה נודלס בטעם עוף', 'מנה חמה פירה עם בצל 56 ג', 'טייסטרס צ\'ויס מנה אישית']) isNot(name, 'ready-meal');
  assert.ok(loadGroups()['deli-ready-meals'].families.includes('ready-meal'));
});
