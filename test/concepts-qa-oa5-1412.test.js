// QA OA5 (Naor's Osher Ad receipt 5, 14.12.2026): a different product that shares the product word sat in the
// concept and was offered as a stand-in; a laundry sanitizer had no concept. Each case is a class, with a sibling.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { concepts, assignConcept } from '../src/catalog/concepts.js';

const list = concepts();
const is = (name, id) => assert.equal(assignConcept(name, list), id, name);

test('sesame seeds: the seed is the product only when the name opens with it', () => {
  is('שומשום 400 גרם', 'sesame-seeds');
  is('זרעי שומשום מלא אורגני 500 גרם', 'sesame-seeds');
  is('שומשום שחור קלוי 100 גרם', 'sesame-seeds');
  is('פרורי לחם שומשום 200גר רמי לוי', 'breadcrumbs');
  is('קריספ פירורי לחם עם שומשום ומלח ים 300 גרם מיימון', 'breadcrumbs');
  is('שמן שומשום 150 מ"ל', 'oil-sesame');
  is('תרסיס שמן שומשום קלוי כבישה קרה', 'oil-sesame');
  for (const other of ['אובלטים שומשום 300 גרם', 'פרצל קלאסי עם שומשום מארז שלישייה', 'שומשום בציפוי שוקולד מריר 180 גרם', 'ממרח שומשום שחור 170', 'לחמניות שומשום רכות', 'גריסיני שומשום 175 גרם']) {
    assert.notEqual(assignConcept(other, list), 'sesame-seeds', other);
  }
});

test('breadcrumbs: both spellings, challah crumbs, never a breaded product', () => {
  is('פרורי לחם מוזהבים רמי לוי 200 גרם', 'breadcrumbs');
  is('פירורי לחם מוזהבים 200 גרם', 'breadcrumbs');
  is('פירורי חלה מאסטר שף 230 גרם', 'breadcrumbs');
  is('תמי פרורי לחם ללא גלוטן 250ג`', 'breadcrumbs');
  assert.notEqual(assignConcept('דג בארבולי מטוגן בפרורי לחם 500 גרם', list), 'breadcrumbs');
  assert.notEqual(assignConcept('טבעול חטיפי ברוקולי מצופים בפירורי לחם', list), 'breadcrumbs');
});

test('coriander: the bunch is a herb, the seed is a spice', () => {
  is('כוסברה צרור', 'herb-cilantro');
  is('כוסברה ארוזה', 'herb-cilantro');
  is('כוסברה גרגירים במשקל', 'spice-coriander-seeds');
  is('זרעי כוסברה 20 גר', 'spice-coriander-seeds');
  is('כוסברה הודי שלם', 'spice-coriander-seeds');
  is('כוסברה שלם 50 גר', 'spice-coriander-seeds');
  is('כוסברה טחונה', 'spice-coriander-ground');
  is('זרעי כוסברה טחונה 80', 'spice-coriander-ground');
  assert.equal(assignConcept('זרעי כוסברה 100 זרעים', list), null, 'garden seeds are not a spice');
});

test('corn: cooked cobs in vacuum are not tinned kernels', () => {
  is('גרעיני תירס מתוק 340 גרם', 'corn-canned');
  is('גרעיני תירס מתוק בוואקום', 'corn-canned');
  is('תירס בואקום תומר 400 גרם', 'corn-canned');
  is('קלחי תירס מתוק מבושלים', 'corn-cobs-cooked');
  is('תירס בואקום - 2 יח )ק(', 'corn-cobs-cooked');
  is('תירס מתוק מבושל בוואקום 600 גרם לירון', 'corn-cobs-cooked');
  is('קלחי תירס בוואקום כ-', 'corn-cobs-cooked');
  const byId = new Map(list.map((c) => [c.id, c]));
  assert.notEqual(byId.get('corn-cobs-cooked').family.id, byId.get('corn-canned').family.id, 'cobs are not in the kernels family');
});

test('a face or hair mask is not the fruit in its name, in either spelling', () => {
  for (const [name, fruit] of [['מסיכת פנים אבוקדו', 'avocado'], ['מסכת פנים אבוקדו', 'avocado'], ['מסיכת פנים אבטיח', 'watermelon'], ['מסיכת פנים דובדבן', 'cherry-fresh'], ['מסיכת הזנה שיקום משמש500', 'apricot'], ['מסיכה לשיער לחות מוגברת כיף אפרסק וחמאת מורומורו', 'peach']]) {
    assert.notEqual(assignConcept(name, list), fruit, name);
  }
  is('אבוקדו האס בשל', 'avocado');
  // every none list that refuses the word refuses both spellings
  for (const c of list) assert.ok(!(c.match?.none ?? []).includes('מסכ'), `${c.id}: "מסכ" must be "מסי?כ"`);
});

test('laundry sanitizer has a concept (Dezitol 3045206360807 had none)', () => {
  for (const name of ['דזיטול נוזל מחטא בגדים בכביסה 1.5 ליטר', 'נוזל מחטא בגדים דזיט', 'דזיטול מחסל ריחות בכ', 'דזיטול מחטא  כביסה ו', 'תוסף לחיטוי כביסה סנו מקסימה']) is(name, 'laundry-sanitizer');
  is('דזיטול מנקה ומחטא מכונת כביסה 240 מ"ל', 'washing-machine-cleaner');
  assert.notEqual(assignConcept('נוזל כביסה מרוכז 3 ליטר', list), 'laundry-sanitizer');
});

test('sesame oil is a speciality oil: out of the frying-oil stand-ins', () => {
  const r = JSON.parse(readFileSync(new URL('../config/substitutes/rules.json', import.meta.url), 'utf8'));
  assert.ok(r.families.oil.without.includes('oil-sesame'));
});
