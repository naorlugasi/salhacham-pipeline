import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts, assignConcept, matchingConcepts } from '../src/catalog/concepts.js';
import { conceptVote, yieldToStatedKind } from '../scripts/build-products.mjs';
import { conceptAssignment } from '../src/catalog/conceptAssignments.js';
import { verifiedRecord } from '../src/catalog/verified.js';

/**
 * 27.11.2026 - receipt audit round 5, step r5-tr-food-membership (findings 48, 99, 266, 516, 617, 713, 799, 245, 1133, 917).
 * Every name is a real chain name of the 19.11 publish; each fix carries the capture and the near-miss that must stay.
 */
const concepts = loadConcepts();
const is = (name, id) => assert.equal(assignConcept(name, concepts), id, `${name} -> ${id}`);
const isNot = (name, id) => assert.ok(!matchingConcepts(name, concepts).some((c) => c.id === id), `${name} is not ${id}`);
const vote = (...names) => {
  const v = conceptVote(names.map((name) => ({ name, brand: null })), concepts);
  return v.winner ? yieldToStatedKind(v.winner, v.stated, concepts, v.against) : null;
};

test('walnuts: oil, nut-party spread, Amicelli, nut mixes, hair dye, tiger nuts, brie with walnuts and chocolate are not walnuts; ground walnuts stay', () => {
  for (const name of ['שמן אגוזי מלך מיה 1', 'שמן אגוזים מיה 1 ליט', 'מסיבת אגוזים 300גרם', "אמיצ'לי אגוז187 גרם", 'מיקס אגוזים קלויים ו', 'צבע קולסטון קיט אגוז',
    'אגוזי נמר קלופים לל"ג300', 'ברי אגוזים במשקל', 'לינדט קרימי שוק אגוז80', 'פאי אגוזים', 'אקלר עם אגוזים 60 גר', 'קראנץ אגוזים']) isNot(name, 'walnuts');
  for (const name of ['אגוזי מלך קלופים 170 גרם', 'אגוז מלך טחון 100 גר', 'אגוזי מלך גרוסים 100', 'אגוזים קלופים 250 גרם ששון הקולה', 'אגוז מלך טבעי 150ג.']) is(name, 'walnuts');
});

test('popcorn: a bulk pack of 400 g or more with no word of readiness is kernels; ready, flavoured and microwave popcorn stay', () => {
  for (const name of ["פופקורן 1 ק'ג", 'פופקורן מיה 500 גרם', 'פופקורן רמי לוי 1 ק"ג', 'פופקורן 1קג רמילוי', 'פופקורן הנמל 1.2 ק"ג', 'פופקורן אינדירה 1.4']) is(name, 'seeds-popcorn-kernels');
  for (const name of ['פופקורן קולנוע 200 גר', 'פופקורן מלוח מוכן']) is(name, 'popcorn');
  // 3.12.2026 (popcorn split): microwave popcorn is its own concept (popcorn-microwave) - the word, a multipack of bags, or a flavoured pack of 300 g and up
  for (const name of ['פופקורן בטעם קרמל 600 גרם', 'פופקורן להכנה במיקרוגל בטעם חמאה 6 שקיות']) is(name, 'popcorn-microwave');
  // the two verified pins that said popcorn for sealed kernel bags now say kernels
  for (const g of ['g7290001990421', 'g7290003643776']) assert.equal(verifiedRecord(g)?.conceptId, 'seeds-popcorn-kernels', g);
});

test('frozen-vegetables: delicate peas of 600 g with the digits fused to the name, a spelling "ירוק עדינ", and the 1 kg pack with no word at all', () => {
  for (const name of ['אפונה ירוק עדינ600ירוקים', 'אפונה עדינה 600 גרם', 'אפונה עדינה 1 קילו']) is(name, 'frozen-vegetables');
  is('אפונה עדינה 400 גרם שימורים', 'peas-canned');
  isNot('אפונה עדינה 6000', 'frozen-vegetables');
  // 'אפונה עדינה אינדירה' carries no word of state or size: a reviewed assignment (concept-assignments.json)
  assert.equal(conceptAssignment('g7290017616513'), 'frozen-vegetables');
});

test('chickpeas: a barcode that most chains call "חומוס בשקית" but one calls frozen cooked chickpeas is the frozen chickpeas', () => {
  const names = ['חומוס בשקית גולד שדה', 'חומוס שדה בשקית 800גר', 'גרגירי חומוס מושרים ומבושלים מוקפאים', 'חומוס גרגירים שדה בש'];
  // the dry reading ("גרגירים") is refused by the frozen name; on equal votes the kind fewer names refused wins, not the alphabet
  assert.equal(vote(...names), 'chickpeas-frozen');
  // ready hummus named by every chain stays hummus
  assert.equal(vote('חומוס אחלה 400 גרם', 'חומוס אחלה 400 גר'), 'hummus-prepared');
});

test('rusks: Fitness Tostiz (both flavours) and crisp toasts are rusks, not a breakfast cereal or olive oil', () => {
  for (const name of ['פיטנס טוסטיז סלק 100 גר', 'פיטנס טוסטיז שמן זית 100 גרם', 'טוסטים פריכים 100גר']) is(name, 'rusks');
  is('פיטנס דגני בוקר 500 גרם', 'cereal-fitness');
  // olive oil does not claim baked goods that say "שמן זית"
  for (const [name, id] of [['קרקר שמן זית 200 גרם', 'crackers'], ['בייגלה שמן זית', 'pretzels'], ['צנימים שמן זית', 'rusks'], ['עוגיות שמן זית', 'cookies']]) is(name, id);
  is('שמן זית כתית מעולה 750 מל', 'oil-olive');
});

test('sausage-tea: "נקניק תה" and "סלמי תה" are one concept; other salami stay salami', () => {
  for (const name of ['סלמי תה מעושן זוגלוב', 'נקניק סלמי תה', 'נקניק תה מעושן רחב במשקל', 'נקניק תה טירת צבי במשקל', 'סלמי תה מפולפל']) is(name, 'sausage-tea');
  for (const name of ['סלמי פפרוני', 'סלמי הודו מעושן', 'סלמי תה עוף']) is(name, 'salami');
  assert.equal(vote('סלמי תה מעושן זוגלוב', 'נקניק תה מעושן רחב במשקל', 'סלמי תה מעושן רחב'), 'sausage-tea');
});
