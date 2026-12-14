// Concept-less sweep, batch 1 (14.12.2026): drinks, pets, snacks, deli and vegan products that 3+ chains sell
// and no concept read. One general rule per class; see docs/CONCEPTS.md section 34.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { concepts, assignConcept } from '../src/catalog/concepts.js';

const list = concepts();
const is = (name, id) => assert.equal(assignConcept(name, list), id, name);
const not = (name, id) => assert.notEqual(assignConcept(name, list), id, name);

test('vegan products have their own concepts and never an animal one', () => {
  is('נקניקיות מן הצומח זוגלובק 1 ק"ג', 'sausage-vegan');
  is('קבב פטריות טבעוני קפוא קמעונאי 360 גר', 'kebab-vegan');
  is('טחון וונדרס 0% בשר , טבעוני', 'ground-vegan');
  is('שווארמה טבעונית 400 גרם', 'shawarma-vegan');
  is('פסטרמה פרוסות טבעוני ויגארדן 160 גרם', 'deli-slices-vegan');
  is('בורגר פטריות טבעוני עתיד ירוק 375 גרם', 'burger-veggie');
  is('שוקולד פנדה קרם אגוזים טבעוני 100 גרם', 'vegan-chocolate-bar');
  // "100% בשר" is not "0% בשר"
  is('טחון בקר 100% בשר 1 קג', 'beef-ground');
  not('המבורגר 100% בשר 400 גרם', 'burger-veggie');
});

test('plain tofu is not smoked tofu', () => {
  is('טופו טבעי 2*500 גרם', 'tofu');
  is('טופו מעושן 300 גרם', 'tofu-smoked');
  is('טופו בטעם מעושן', 'tofu-smoked');
});

test('new kinds: kubbeh, nori, carpaccio, marzipan, coated nuts, concentrates, sahlab, micellar water', () => {
  is('קובה חמוסטה יסמין 1 ק"ג', 'kubbeh');
  is('אצות נורי לסושי 41 ג', 'nori');
  is('קרפצ\'יו בקר אורגני קפוא', 'beef-carpaccio');
  is('מרציפן מצופה שוקולד', 'marzipan');
  is('אגוזי לוז בציפוי שוקולד חלב 180 גרם', 'chocolate-coated-nuts');
  is('צימוקים בציפוי שוקולד מריר 180 גרם', 'chocolate-coated-nuts');
  is('אוכמניות כחולות קפואות בציפוי שוקולד חלב 140 גרם', 'chocolate-coated-frozen-fruit');
  is('במבה ביסלי גריל מיקס 150 גרם', 'bamba-bissli-mix');
  is('תרכיז תפוחים סחוט טעמי הגליל 500 מ"ל', 'juice-concentrate');
  is('תומר - רכז רימונים 100% טבעי', 'juice-concentrate');
  is('תערובת להכנת סחלב קנור 112 גרם', 'sahlab-mix');
  is('משקה כוסמין 1 ליטר אלטרנטיב', 'spelt-milk-drink');
  is('גרנייה מים מיסלריים לכל סוגי העור', 'micellar-water');
  is('לביבות ברוקולי 490 גרם', 'veg-fritters-frozen');
});

test('a scent, a filling or a look-alike word does not pull a product in', () => {
  not('דאודורנט ליידי ספיד סטיק בניחוח סחלב', 'sahlab-mix');
  not('פוליויקס נוזל רצפות בניחוח סחלבים סנו 2 ליטר', 'sahlab-mix');
  not('צ`וקטה מטבעות אפיה שוקולד מריר 250גר', 'chocolate-coins');
  is('מטבעות שוקולד ברשת 30 גרם', 'chocolate-coins');
  not('גבינה מותכת קרמי 18.3% פרזידנט 150 גרם', 'vegan-cheese');
  is('חומץ אורז מתאים לסושי', 'vinegar');
  is('רוטב סויה תמרי אורגני ללא גלוטן', 'soy-sauce');
  is('תרד מדליונים סנפרוסט 800 גרם', 'frozen-vegetables');
});

test('wines and pets', () => {
  is('יין הר חרמון מוסקטו', 'wine-white');
  not('יין מוסקטו אדום 750 מל', 'wine-white');
  is('שלוקים בטעם סלמון לחתול פליקס JOYABLES', 'cat-treats');
  is('פורינה ONE חתול בוגר בקר 2.8 קג', 'cat-food-dry');
  is('חול חתולים גריי 10 קג', 'cat-litter');
});
