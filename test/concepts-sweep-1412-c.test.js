// Concept-less sweep, batch 3 (14.12.2026): cleaning, beauty, baby, fresh herbs, wine. docs/CONCEPTS.md section 36.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { concepts, assignConcept } from '../src/catalog/concepts.js';

const list = concepts();
const is = (name, id) => assert.equal(assignConcept(name, list), id, name);
const not = (name, id) => assert.notEqual(assignConcept(name, list), id, name);

test('cleaning and care kinds that had no concept', () => {
  is('בושם מרוכז לכביסה FOREVER ורוד', 'laundry-perfume-concentrate');
  is('כדוריות בושם לכביסה fresh botanica', 'laundry-scent-beads');
  is('סיף קרם ניקוי בניחוח פרחים 500מ"ל', 'cream-cleanser');
  is('KH7 לניקוי כיריים אינדוקציה 750 מ"ל', 'hob-cleaner');
  is('וויט ברייט מלבין לכביסה לבנה 790 גר\' יעקבי', 'laundry-whitener');
  is('טורבול סופג לחות לבית יעקבי', 'moisture-absorber');
  is('קיווי משחת נעליים בצבע שחור', 'polish-shoes');
  is('מנקה ומבשם רצפות מרוכז כביסכל בייבי', 'floor-cleaner');
  is('מסיכה לשיער ארגן 500 מ"ל', 'hair-mask');
  is('מסכת קרטין לאחר החלקה ועיצוב בחום', 'hair-mask');
  is('מגבוני הסרת איפור לעור רגיש 3*30יח', 'makeup-remover-wipes');
  is('סרקל ספריי מתיר קשרים לשיער מתולתל 340 מ"ל', 'hair-detangler');
  is('וזלין ג\'ל פטרוליום בתוספת אלוורה', 'petroleum-jelly');
  is('בלונס רפידות הנקה חד פעמיות גודל L', 'nursing-pads');
  is('חטיפי אורז אפויים לתינוקות בטעם בננה +6', 'baby-rice-snack');
});

test('fresh herbs and leaves, and wine named by its grape', () => {
  is('עירית טרי מהשורש', 'herb-chives');
  is('מרווה ארוז', 'herb-sage');
  is('אנדיב לבן ארוז חוות', 'endive');
  is('עלי סיגר מרוקאים לפסטיליה 500 גרם', 'cigar-pastry-leaves');
  is('רקנאטי סירה 2022 750 מ"ל', 'wine-red');
  is('דון חוליו מלבק', 'wine-red');
});

test('look-alike words stay out', () => {
  not('סנסודיין הלבנה עדינה 100 מ"ל', 'laundry-whitener');
  not('ג\'ל מבושם לכביסה צבעונית ולבנה בניחוח קטיפתי', 'laundry-perfume-concentrate');
  not('עולש נמס עם ורד בר', 'endive');
  not('קטורת מרווה לבנה 12 יחידות', 'herb-sage');
  not('מגש סירה 5 יחידות', 'wine-red');
  not('מברשת שיער להתרת קשרים', 'hair-detangler');
  not('ספוג מבריק לנעליים שקוף', 'polish-shoes');
  not('נקה 7 מרכך לחות מוגברת פרוטאין אורז וביוטין', 'rice-white');
});
