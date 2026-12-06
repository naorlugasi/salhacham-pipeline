import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts, assignConcept, matchingConcepts, conceptById } from '../src/catalog/concepts.js';

/**
 * 22.11.2026 - receipt audit round 2, step r2-tr-concept-membership: the chain's same-kind product sat in no concept
 * (or in the wrong one), so the engine never saw it. Every name is a real chain name of the 19.11 publish; each fix
 * carries its near-miss. The list of every barcode that changed concept is in
 * receipt-audit-2026-11-20/phase2/r2-tr-concept-membership.md.
 */
const concepts = loadConcepts();
const is = (name, id) => assert.equal(assignConcept(name, concepts), id, `${name} -> ${id}`);
const isNot = (name, id) => assert.ok(!matchingConcepts(name, concepts).some((c) => c.id === id), `${name} is not ${id}`);

test('spice-mix: a named blend sold as "תבלין <blend>" is the same kind as "תערובת תיבול <blend>"', () => {
  for (const name of ['תבלין טוסקנה פרג 160', 'תבלין תערובת טוסקנה', 'תבלין פילדלפיה 100 גרם מימון', 'תערובת תיבול טוסקנה', 'תערובת פילדלפיה במשקל']) is(name, 'spice-mix');
  // a single spice, a flavour of something else and the other-kind seasonings stay where they were
  for (const name of ['תבלין בזיליקום 30גרם', 'תבלין אוניברסלי 30 ג', 'תיבול פילדלפיה', 'רוטב טוסקנה לפסטה 350 גרם']) isNot(name, 'spice-mix');
});

test('seasoning-mix-*: "תיבול (ל)גריל <kind>" is the seasoning of that kind, in the pantry and not in cleaning', () => {
  for (const name of ['תיבול גריל עוף בשקית', 'תיבול לגריל עוף רמי לוי 100 גרם', 'תיבול לעוף מחנה יהודה 70גר.']) is(name, 'seasoning-mix-chicken');
  is('תיבול גריל בשר בשקית', 'seasoning-mix-beef');
  for (const name of ['תיבול גריל דג בשקית', 'תבלין גריל דג', 'תערובת תיבול גריל דג100ג', 'תבלין דגים 120 גר']) is(name, 'seasoning-mix-fish');
  // one name, one concept: the general blend does not also claim a fish or beef grill seasoning
  for (const name of ['תערובת תיבול גריל דג', 'תערובת לתיבול דגים ו']) isNot(name, 'spice-mix');
  // the concept carries the pantry department; the name alone read "גריל" as a cleaning product
  for (const name of ['תיבול גריל עוף בשקית', 'תיבול גריל בשר בשקית', 'תיבול גריל דג בשקית']) assert.equal(conceptById(assignConcept(name, concepts), concepts).category, 'שימורים', name);
  // near-miss: a sauce or a soup "for chicken", a pet food, a cereal word
  for (const name of ['רוטב תיבול לעוף 250 מל', 'מרק תיבול עוף 400 גרם']) isNot(name, 'seasoning-mix-chicken');
  isNot('תבלין דגנים 100 גרם', 'seasoning-mix-fish');
});

test('frozen-vegetables: fine peas at 600 g or one kilo and the "ערוגות <grams>" line are frozen, not tins and not fresh', () => {
  for (const name of ['אפונה עדינה ערוגות 6', 'אפונת גינה ערוגות 80', 'אפונה עדינה 1 קילו', 'אפונה עדינה 600ג רמילוי']) is(name, 'frozen-vegetables');
  for (const name of ['גזר גמדי ערוגות 800', 'במיה ערוגות 800 גרם', 'גרעיני תירס ערוגות 8', 'פול גינה ערוגות 800', 'במיה קפואה 600 גרם', 'פול קפוא 800 גרם קטיף הטבע']) is(name, 'frozen-vegetables');
  for (const [name, id] of [['גזר גמדי ערוגות 800', 'carrot'], ['במיה ערוגות 800 גרם', 'okra'], ['גרעיני תירס ערוגות 8', 'corn-canned'], ['פול גינה ערוגות 800', 'fava-beans-canned'], ['שעועית לבנה ערוגות 8', 'beans-white']]) isNot(name, id);
  // white beans on that line: the name and the manufacturer (not the line's) do not say frozen, so they stay unplaced (X447 protection restored 26.11)
  isNot('שעועית לבנה ערוגות 8', 'frozen-vegetables');
  // near-miss: the same line name without a size is the fresh packed greens; a can of fine peas; a chilled mix
  is('חסה אייסברג ערוגות ג', 'lettuce');
  is('שימורי אפונה עדינה מאוד בונדואל 400 גר', 'peas-canned');
  isNot('לקט ערוגות 450 גר ירקות טעם הטבע', 'frozen-vegetables');
  is('לקט ערוגות 450 גר ירקות טעם הטבע', 'salad-mix');
  // the chilled Strauss mix as Yochananof names it (no brand words): still fresh
  isNot('לקט ערוגות 450 גרם', 'frozen-vegetables');
  is('לקט ערוגות 450 גרם', 'salad-mix');
  is('פול 400 גרם', 'fava-beans-canned');
});

test('chicken-nuggets: the names chains publish for the Panko sticks are nuggets only, not schnitzel and not breadcrumbs', () => {
  for (const name of ['שניצל קריספי סטיקס פנקו עוף טוב', 'שניצל קריספי סטיקס600ג', 'קריספי סטיקס פנקו']) {
    is(name, 'chicken-nuggets');
    isNot(name, 'schnitzel-chicken');
    isNot(name, 'breadcrumbs');
  }
  is('פנקו פירורי לחם יפניים 200 גרם', 'breadcrumbs');
});

test('chicken-nuggets: "קריספי סטיקס" (breaded chicken sticks) sit with the schnitzelonim; corn nuggets and snacks do not', () => {
  for (const name of ['קריספי סטיקס שומשום', 'קריספי סטיקס פנקו עוף טוב', 'שניצלונים שומשום עוף טוב 600 גרם']) is(name, 'chicken-nuggets');
  for (const name of ['נגיסי תירס רמי לוי 750 גרם', 'שניצלוני תירס צמחוני 650', 'קבנוס סטיקס זוגלובק', 'עוגיות סטיקס שוקו מן', 'טבעול קראנץ\' סטיקס לבנים']) isNot(name, 'chicken-nuggets');
  // 6.12.2026 (Naor: "תירס זה לא תחליף"): corn sticks with no word of chicken are the vegetarian nuggets
  is('קריספי סטיקס תירס', 'veggie-nuggets');
});
