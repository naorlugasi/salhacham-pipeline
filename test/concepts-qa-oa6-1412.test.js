// QA OA6-OA8 (Naor's Osher Ad receipts 6-8, 14.12.2026): products with no concept left an empty line, and a
// word shared with another product pulled in the wrong kind. Each case is a class, with siblings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { concepts, assignConcept } from '../src/catalog/concepts.js';

const list = concepts();
const is = (name, id) => assert.equal(assignConcept(name, list), id, name);
const not = (name, id) => assert.notEqual(assignConcept(name, list), id, name);

test('frozen green beans named without the frozen word', () => {
  is('שעועית ירוקה שלמה ער', 'frozen-vegetables');
  is('שעועית ירוקה חתוכה 800 גרם', 'frozen-vegetables');
  is('שעועית צהובה חתוכה 800ג רמילוי', 'frozen-vegetables');
  is('שעועית עדינה שלמה 600גרם', 'frozen-vegetables');
  not('שעועית ירוקה חתוכה 303 גרם יכין', 'frozen-vegetables'); // a tin
  not('שעועית ירוקה חתוכה במים ומלח', 'frozen-vegetables');
  not('שימורי שעועית ירוקה עדינה בונדואל 400 גר', 'frozen-vegetables');
  is('שעועית ירוקה שלמה טריה', 'beans-green');
});

test('jelly powder is named without the word powder', () => {
  for (const n of ["ג'לי בטעם תות 42% פחות סוכר", 'גלי תות שדה מופחת סו', "ג'לי מהיר הכנה בטעם אננס", 'גלי בטעם פטל פרווה א', "ג'לי משמש 85 גרם אסם", 'אבקה להכנת ג\'לי תות']) is(n, 'gelatin-dessert-powder');
  is("ג'לי תנובה בטעם אננס", 'dairy-jelly');
  not("ג'לי בינס קרנבל 100 גרם", 'gelatin-dessert-powder');
  not('גלי מצופה שוקולד תות', 'gelatin-dessert-powder');
});

test('baking improver has a concept; yeast with improver is yeast', () => {
  is('משפר אפייה ביתי 30 גרם', 'baking-improver');
  is('משפר אפיה שטיבל 30 ג', 'baking-improver');
  is('שמרית + משפר אפייה 100 גרם', 'yeast');
  is('שמרים טריים+ משפר', 'yeast');
  not('מרגרינה שמרית לאפיה', 'yeast'); // שמרית is a brand
});

test('flour with yeast is a flour of its own, never yeast and never plain flour', () => {
  for (const n of ['קמח שמרים מנופה 1 ק"ג', 'קמח שמרים פיצה 1 ק"ג', 'קמח קסם רב תכליתי 1 קג סוגת', 'קמח שמרים חלה 1ק סוגת']) is(n, 'flour-yeast');
  is('שמרים יבשים 500 גרם', 'yeast');
  not('קמח תמי למאפי שמרים ללא גלוטן 500 גר', 'yeast');
  const byId = new Map(list.map((c) => [c.id, c]));
  assert.equal(byId.get('flour-yeast').family.id, byId.get('flour-white').family.id, 'in the flour family, which never substitutes');
});

test('chocolate drops for baking are not jelly candy or potato chips', () => {
  for (const n of ['נטיפי ציפס בטעם שוקולד 500 ג אופנהיימר', 'נטיפים בטעם שוקולד 250גרם', 'שוקו ציפס לבן אופנהיימר 250 גרם', 'נטיפי שוקולד לבן 200 גר', 'נטיפים לאפייה 250 גרם']) is(n, 'chocolate-chips-baking');
  not('מאפין שוקולד ציפס אח', 'chocolate-chips-baking');
  not('מיני קוקיס שוקולד צ\'יפס חדש 600 גרם', 'chocolate-chips-baking');
  is("ג'לי שמחות סוכריות ג'לי עטופות", 'jelly-candy');
});

test('a plain cleaning spray is an all-purpose cleaner', () => {
  is('תרסיס ניקוי גאון בני', 'all-purpose-cleaner');
  is('תרסיס ניקוי עם אקונומיקה', 'bleach');
  is('תרסיס ניקוי שטיחים 600 מל טאצ`', 'carpet-cleaner');
  not('תרסיס ניקוי נירוסטה 500 מל', 'all-purpose-cleaner');
  not('תרסיס ניקוי סנו גאוו', 'all-purpose-cleaner');
});

test('wine vinegar is vinegar, not wine', () => {
  for (const n of ['חומץ יין לבן ליברס 5', 'חומץ יין אדום 6% 500 מל', 'חומץ בן יין לבן 500 מ"ל']) is(n, 'vinegar');
  is('יין אדום יבש קברנה סוביניון 750 מל', 'wine-red');
});

test('whole tomatoes in juice are tinned tomatoes, not a pasta sauce or paste', () => {
  is('רוטב עגבניות שלמות במיץ 800גר רמילוי', 'tomato-peeled');
  is('עגבניות שלמות 800 גר', 'tomato-peeled');
  is('רוטב עגבניות לפסטה 500 גרם', 'pasta-sauce-tomato');
  is('רסק עגבניות 22% 100 גרם', 'tomato-paste');
  not('שימורי עגבניות שרי כבושות שלמות 680 גר', 'tomato-peeled');
});
