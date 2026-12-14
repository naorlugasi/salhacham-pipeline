// 1.12.2026 nuts fallback (ruling 16 amended): membership of the nut / seed / dried-fruit concepts and the kinds that
// keep one state of a nut from standing in for another (raw / roasted, candied, coated, peeled, dried apricot sugared,
// reduced-sugar cranberries). Names are the chains' own. Behaviour, not config.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts, assignConcept } from '../src/catalog/concepts.js';
import { loadRules, compatible, variantSignature } from '../src/pricing/substituteRules.js';

const list = loadConcepts();
const r = loadRules();

const CONCEPT_CASES = [
  // M: not the nut at all
  ['שיוגורט מעדן שקדים פלנטי 160 גרם', null],
  ['שמן שקדים 100 מל - עומר הגליל', null],
  ['נעלי בית גברים דגם שקד (41-46) - שחור-אפור', null],
  ['מרציפן 100 גרם*12', 'marzipan'],
  ['שוקולד מריר עם שקדים ומלח 180 גרם', 'chocolate-bar-dark'],
  ['תער.אורז2שקדים+חמוציות', null], // a rice topping, not a snack mix,
  ['תער.אורז3 שקד.צימוק.צנוב', null], // a rice topping, not a snack mix,
  ['תערובת שקדים חמוציות ושמיר', null], // a rice topping, not a snack mix,
  ['חמוציות קפוא 1 ק"ג', null],
  ['חמוצית גן קפואות 400 גרם', null],
  ['מורס חמוציות 1 ל', null],
  ['רוטב בוטנים מאסטר שף 427 גרם', null],
  ['גלטו פיסטוק+ק.פיסטוק473', null],
  ['ש.חלב עם פיסטוק קלוי100ג', null], // a chocolate bar: not pistachios (the barcode's other names read chocolate-bar-milk)
  ['עפרון פלמפינג פקאן', null],
  // still the nut
  ['שקד טבעי 200 גר', 'almonds-snack'],
  ['שקדים בציפוי שוקולד מריר 180 גרם', 'chocolate-coated-nuts'],
  ['שקד מצופה שוקו.מריר100ג', 'chocolate-coated-nuts'],
  ['פיסטוק קלוי 150 גרם', 'pistachios'],
  ['ממרח פיסטוק 200 גרם', 'pistachios'],
  ['חמוציות מסוכרות 250 גרם', 'cranberries-dried'],
  ['חמוציות אושן ספריי 170 גר', 'cranberries-dried'],
  ['בוטנים אמריקאיים מצופים 200ג שקית', 'peanuts-roasted'],
];
for (const [name, expected] of CONCEPT_CASES) {
  test(`concept: ${name}`, () => assert.equal(assignConcept(name, list), expected, name));
}

const kind = (name, conceptId) => variantSignature(name, r, conceptId).find((w) => w.startsWith('kind:'))?.slice(5) ?? null;
const KIND_CASES = [
  ['almonds-snack', 'שקד מקורמל', 'candied'], ['almonds-snack', 'שקד טבעי במשקל', 'raw'], ['almonds-snack', 'שקד * קלוי 200 גר בשקית', 'roasted'],
  ['almonds-snack', 'שקד * טבעי 280 גר בקופסא', 'raw'], ['almonds-snack', 'שקדים קלופים 170 גר', 'peeled'], ['almonds-snack', 'שקד מצופה שוקו.מריר100ג', 'chocolate'],
  ['almonds-snack', 'שקדים 200 גרם - קרפו', null], ['almonds-snack', 'שקד רכיבים טבעיים גרוס מיימונס 100 גרם', 'ground'],
  ['cashews', 'קשיו מסוכר', 'candied'], ['cashews', 'קשיו מקורמל', 'candied'], ['cashews', 'קשיו טבעי במשקל', 'raw'], ['cashews', 'קשיו *קלוי 200גר בשקית', 'roasted'],
  ['pecans', 'פקאן מקורמל בטעמים', 'candied'], ['pecans', 'פקאן סיני מסוכר', 'candied'], ['pecans', 'פקאן מצופה בטעמים', 'coated'], ['pecans', 'פקאן * קלוי 150גר בשקית', 'roasted'],
  ['hazelnuts', 'אגוזי לוז לא קלויים', 'raw'], ['hazelnuts', 'אגוזי לוז מסוכרים מיימונס 100 גרם', 'candied'],
  ['walnuts', 'אגוזי מלך מסוכרים', 'candied'], ['walnuts', 'אגוזי מלך קלופים 500 גר', null],
  ['peanuts-roasted', 'בוטן מקורמל', 'candied'], ['peanuts-roasted', 'בוטנים לא קלויים- סוגים שונים', 'raw'],
  // "בוטן אמריקאי" IS the coated (kabukim) peanut in Israel: the rule already says so
  ['peanuts-roasted', 'בוטן אמריקאי', 'coated'], ['peanuts-roasted', 'בוטנים אמריקאיים מצופים 200ג שקית', 'coated'], ['peanuts-roasted', 'בוטנים קלויים 400 גרם', null],
  ['pistachios', 'פיסטוק מקולף', 'shelled'], ['pistachios', 'פיסטוק קלוי', null],
  ['dried-apricot', 'משמש מיובש ומסוכר 300 גר` בשקית ששון הקו', 'candied'], ['dried-apricot', 'משמש מיובש', null],
  ['dried-pineapple', 'אננס מיובש מסוכר', 'candied'], ['chestnuts', 'ערמונים קלויים וקלופים', 'ready'],
];
for (const [conceptId, name, expected] of KIND_CASES) {
  test(`kind ${conceptId}: ${name}`, () => assert.equal(kind(name, conceptId), expected, name));
}

// a weighed shopper line against a packed bag (ruling 16 amended): the kinds decide
const g = (value) => ({ value, unit: 'g', count: 1 });
const NUTS = 'פיצוחים ופירות יבשים';
const prod = (id, name, conceptId, isWeighted, size = null) => ({ id, gtin: id, name, conceptId, category: NUTS, size, unit: isWeighted ? 'ק"ג' : "יח'", isWeighted, aliases: [], privateLabelOf: null, brand: null, basePrice: 50 });
const stands = (shopper, bag, conceptId) => compatible({ product: prod('s', shopper, conceptId, true), candidate: prod('c', bag, conceptId, false, g(200)), requireSize: true, sizeUnit: 'g', purpose: 'missing', qty: 1, referencePrice: 50, candidatePrice: 12, candidateName: bag }, r);
const PAIR_CASES = [
  // [concept, shopper, bag, ok]
  ['almonds-snack', 'שקד מקורמל', 'שקד * טבעי 280 גר בקופסא', false],
  ['almonds-snack', 'שקדים קלויים תפזורת', 'שקד * טבעי 280 גר בקופסא', false],
  ['almonds-snack', 'שקד טבעי במשקל', 'שקד * טבעי 280 גר בקופסא', true],
  ['almonds-snack', 'שקד קלוי', 'שקד * קלוי 200 גר בשקית', true],
  ['cashews', 'קשיו מסוכר', 'קשיו *קלוי 200גר בשקית', false],
  ['cashews', 'קשיו מקורמל', 'קשיו *קלוי 200גר בשקית', false],
  ['cashews', 'קשיו טבעי במשקל', 'קשיו *קלוי 200גר בשקית', false],
  ['cashews', 'קשיו קלוי במשקל', 'קשיו *קלוי 200גר בשקית', true],
  ['pecans', 'פקאן מקורמל בטעמים', 'פקאן * קלוי 150גר בשקית', false],
  ['pecans', 'פקאן מסוכר', 'פקאן *מסוכר 150 גר בשקית', true],
  ['walnuts', 'אגוזי מלך מסוכרים', 'אגוזי מלך קלופים 500 גר', false],
  ['hazelnuts', 'אגוזי לוז לא קלויים', 'אגוזי לוז מסוכרים מיימונס 100 גרם', false],
  ['peanuts-roasted', 'בוטן מקורמל', 'בוטנים קלויים 400 גרם', false],
  ['peanuts-roasted', 'בוטנים לא קלויים- סוגים שונים', 'בוטנים קלויים 400 גרם', false],
  ['peanuts-roasted', 'בוטן אמריקאי', 'בוטנים אמריקאיים מצופים 200ג שקית', true],
  ['peanuts-roasted', 'בוטנים קלויים', 'בוטנים קלויים 400 גרם', true],
  ['dried-apricot', 'משמש מיובש תפזורת', 'משמש מיובש ומסוכר 300 גר` בשקית ששון הקו', false],
  ['dried-apricot', 'משמש מיובש תפזורת', 'משמש מיובש 250 גרם', true],
  ['cranberries-dried', 'חמוציות מופחת סוכר', 'חמוציות מסוכרות 250 גרם ששון הקולה', false],
  ['cranberries-dried', 'חמוציות מיובש מסוכר שקיל', 'חמוציות מסוכרות 250 גרם ששון הקולה', true],
  ['dried-mango', 'מנגו מיובש דל סוכר ב', 'מנגו *מיובש במרקם רך 160 גר בקופסא', false],
];
for (const [conceptId, shopper, bag, ok] of PAIR_CASES) {
  test(`bag stands in ${ok ? 'yes' : 'no'}: ${shopper} -> ${bag}`, () => assert.equal(stands(shopper, bag, conceptId).ok, ok, JSON.stringify(stands(shopper, bag, conceptId))));
}
// reviewer additions: the other direction, kindUnstated, walnuts ground, honey peanuts, membership
const REV = [
  ['cashews', 'קשיו קלוי במשקל', 'קשיו מקורמל', false],
  ['almonds-snack', 'שקד טבעי במשקל', 'שקד קלוי 150 גרם', false],
  ['dried-apricot', 'משמש מיובש ומסוכר', 'משמש מיובש 250 גרם', false],
  ['cranberries-dried', 'חמוציות מסוכרות', 'חמוציות דל סוכר 250 גרם', false],
  ['almonds-snack', 'שקדים 200 גרם - קרפו', 'שקד * קלוי 200 גר בשקית', true],
  ['cashews', 'קשיו קלוי במשקל', 'אגוז *קשיו קלוף 250גר בקופסא', false],
  ['walnuts', 'אגוז מלך במשקל', 'אגוז מלך טחון 100 גר', false],
  ['walnuts', 'אגוז מלך טחון', 'אגוזי מלך טחונים מיה 100 גרם', true],
  ['peanuts-roasted', 'בוטנים קלויים', 'בוטנים בדבש ומלח 210 גרם', false],
  ['cashews', 'קשיו קלוי במשקל', 'קשיו על גחלים 200 גרם', true],
  ['dates', 'תמר צהוב', 'תמר דרהי הדקלאים 1 ק"ג', false],
];
for (const [c, s, b, ok] of REV) test(`rev ${ok}: ${s} -> ${b}`, () => assert.equal(stands(s, b, c).ok, ok, JSON.stringify(stands(s, b, c))));
for (const [n, e] of [['שקד לבן 300 גרם', null], ['תערובת פיסטוק בצל ושקדים', null], ['חט.תמר חמאת בוטנים150ג', null], ['אגוזי 45 גרם', null], ['פמינה שטיפה אינטימית חמוציות 220 מל', null], ['אם אנד אם 150גר בוטנים', null], ['ריטר מריר תפוז שקד 12 יח\'', null], ['עוג.שקד.וקינמון ללתס200', null], ['ג.פיסטוק+ריבת ח.+ש.לבן', null], ['תערובת סלט חמוציות וקשיו', 'deli-salad-other'], ['תמר קפוא 500 גרם', null]]) test(`rev concept ${n}`, () => assert.equal(assignConcept(n, list), e));
