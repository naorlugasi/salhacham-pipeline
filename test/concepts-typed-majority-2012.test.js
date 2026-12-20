// Main session 20.12.2026, after the conceptVote A/B: the vote stays; the barcodes whose winner is rejected by typed
// names (review queue "typed-majority-lost") are settled through general concept rules, never pins. Round 1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { concepts, assignConcept } from '../src/catalog/concepts.js';

const list = concepts();
const is = (name, id) => assert.equal(assignConcept(name, list), id, name);
const not = (name, id) => assert.notEqual(assignConcept(name, list), id, name);

test('a protein line states the kind: Yoplait GO yogurts and PRO puddings, whatever the flavour', () => {
  for (const n of ['יוגורט יופלה GO עם שכבה בטעם פאי תפוחים בתחתית 1.5%', 'יוגורט גו אננס מקורמל', 'יוגורט GO אוורירי וניל', 'יוגורט גו טבעי יופלה', 'יוגורט גו 20 גר חלבון 177 גר']) is(n, 'yogurt-protein');
  for (const n of ['מעדן PRO ZERO בטעם שוקולד ללא תוספת סוכר לבן', 'מעדן חלב פרו בטעם שוקולד לל"ס', 'מעדן פרו בטעם וניל', 'מעדן חלבון לל"ס שוקולד']) is(n, 'pudding-protein');
  is('יוגורט תות 3% 150 גרם', 'yogurt-fruit');
  is('מעדן שוקולד 4*125', 'pudding-chocolate');
  not('משקה יוגורט GO תות 250 מל', 'yogurt-protein');
});

test('every Excellence hair dye is one concept, with or without the words "צבע שיער"', () => {
  for (const n of ['צבע שיער אקסלנס 7.1', 'צבע לשיער אקסלנס קרם', 'אקסלנס קרם 5 חום טבעי']) is(n, 'hair-color-excellence');
  is('צבע לשיער גרנייה 5.0', 'hair-color');
  not('לינדט אקסלנס 70% קקאו', 'hair-color-excellence');
});

test('water that bubbles is sparkling; a coated ice cream is not a tub', () => {
  is('מים מינרלים מבעבעים 1ל נבגלבי', 'water-sparkling');
  is('מים מינרלים מוגזים 1 ליטר', 'water-sparkling');
  not('יין מבעבע רוזה 750 מל', 'water-sparkling');
  not('גלידת שמנת משובחת YUKKI וניל מצופה על מק', 'icecream-tub');
});

test('a product that only names another one is not that one: olive mayonnaise, "תמר" biscotti', () => {
  not('מיונז מצטה חוזייקי זיתים רוטב לסלט 876 ג', 'olives');
  is('מיונז זיתים דיפ דיפ', 'mayonnaise');
  not('בישקוטים מצופים "תמר', 'dates');
  is('זיתים ירוקים מגולענים 560 גרם', 'olives');
});
