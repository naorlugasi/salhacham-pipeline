// 15.12.2026 (QA, after vegan became a hard diet): "בשמן צמחי" / "שומן צמחי" name an ingredient, and "צמחי"
// on a shampoo or a toothpaste is herbal - neither is a vegan product. config/substitutes/rules.json diet.vegan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rules, dietSignature } from '../src/pricing/substituteRules.js';

const r = rules();
const vegan = (name) => [...dietSignature(name, r)].includes('vegan');

test('an ingredient or a herbal toiletry is not a vegan product', () => {
  for (const n of ['טונה בהירה בשמן צמחי ומלח', 'סרדינים בשמן צמחי פוסידון', 'חלב מרוכז ממותק ושומן צמחי',
    'חלב כחוש מרוכז וממותק בתוספת שמן צמחי 397 גרם', 'ג\'ל כביסה עם רכיבים ממקור צמחי', 'שמפו צמחי הדרים',
    'משחת שיניים צמחית 75 מ"ל', 'משחת החתלה צמחי מרפא', 'משחה פרודונטקס ט.צמחי75מ']) assert.equal(vegan(n), false, n);
});

test('the product\'s own word still reads vegan', () => {
  for (const n of ['קצפת צמחית 24% שומן 500 מ"ל', 'שניצל צמחי דק 700 גרם', 'מטרנה צמחי 700 גרם', 'בסיס להכנת קצפת על בסיס צמחי',
    'מיונז טבעוני', 'ממרח שוקולד נוטלה צמחי 350 גרם', 'שמנת צמחית לבישול']) assert.equal(vegan(n), true, n);
});
