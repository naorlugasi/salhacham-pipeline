import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts, assignConcept, matchingConcepts } from '../src/catalog/concepts.js';
import { categorize } from '../src/catalog/categorize.js';
import { conceptVote, yieldToStatedKind } from '../scripts/build-products.mjs';

/**
 * 22.11.2026 - receipt audit round 2, step r1-tr-concept-leftovers: what P1 / P2 / P3 / F4 left under "Not done"
 * and needs no ruling. Every name is a real chain name of the 19.11 publish; each fix carries the capture and the
 * near-miss that must stay. Measured on those catalogs re-projected: every barcode that changed concept is listed in
 * receipt-audit-2026-11-20/phase2/r1-tr-concept-leftovers.md.
 */
const concepts = loadConcepts();
const is = (name, id) => assert.equal(assignConcept(name, concepts), id, `${name} -> ${id}`);
const isNot = (name, id) => assert.ok(!matchingConcepts(name, concepts).some((c) => c.id === id), `${name} is not ${id}`);
// the barcode's concept as the build picks it: the vote, then the general winner yielding to a stated kind
const vote = (...names) => {
  const v = conceptVote(names.map((name) => ({ name, brand: null })), concepts);
  return v.winner ? yieldToStatedKind(v.winner, v.stated, concepts) : null;
};

// --- wafer rolls (findings 238, 239, 246, 485, 486, 495) -------------------------------------------------------------

test('wafers-rolls: a רבע לשבע roll sits with the other filled wafer rolls, not with Click and Bounty', () => {
  // Shufersal and Victory lack the 120 g white-Tortit roll; its mates were Click bags. The same-brand roll with
  // another filling (7290106520066, 7290106725423) and the Gilro / Hashachar rolls are the same kind of product.
  for (const name of ['רבע לשבע טורטית לבנה עלית 120 גרם', 'רבע לשבע במילוי קרם אגוזים ובציפוי שוקולד חלב', 'רבע לשבע גלילית אגוז160ג',
    'רבע לשבע חלבה 120 גר', 'אצבעות וופל חלבה 120 גר רבע לשבע', 'רבע לשבע טבעוני קלאסי 125 גר', 'עוגיות רבע לשבע']) is(name, 'wafers-rolls');
  // the one-vav spelling, and names that say only "גליליות" / "רולים" with the filling
  for (const name of ['גלילי ופל רבע לשבע ט', 'גלילי ופל שוקולד 100 גרם', 'השחר - גלילי ופל במילוי שוקולד 145 גר', 'רולים אגוזים 100 גר',
    'רולים שוקו 100 גר', 'גליליות אגוזים וקקאו 250', 'גליליות ממולאות קרם אגוזים 115 גר', 'גליליות רושן "קונאפטו" קקאו 140 גר', 'גלילי ופל בייגלה 145ג']) is(name, 'wafers-rolls');
  isNot('רבע לשבע טורטית לבנה עלית 120 גרם', 'chocolate-filled-snack');
  isNot('רולים אגוזים 100 גר', 'walnuts');
});

test('wafers-rolls near-miss: the chocolate bar "in the taste of" the roll, coconut rolls, yogurt and other rolls stay out', () => {
  is('שוקולד פרה בטעם רבע לשבע 100 גרם', 'chocolate-bar-milk');
  isNot('שוקולד חלב רבע לשבע במילוי קרם אגוזי לוז ושברי גלילי וופל', 'wafers-rolls');
  is('חטיף רולים קוקוס בטעם שוקולד אורגני ללא', 'coconut-roll-snack');
  for (const name of ['מולר מיקס יוגורט עם גליליות במילוי קרם', 'גליליות עור דג עטופות עוף 80 גרם צ\'אנקיז', 'בייק רולס בטעם שום 80 ג\' 7D',
    'קראנץ\' רולס נסטלה 410 גרם', 'פסטרמה גלילית על האש', 'חליטה גלילית 25 שקיק', 'גליליות קוקוס בטעם טבעי ויליפוד 140 גרם']) isNot(name, 'wafers-rolls');
  for (const name of ['קליק עוגי 65 גרם', 'באונטי חטיף שוקולד קוקוס 57 גר חטיפי מרס']) is(name, 'chocolate-filled-snack');
});

test('wafers: the one-vav spelling "ופל" is a wafer; a pepper sauce, a waffle mix and Baflot are not', () => {
  for (const name of ['ופל קלאסי עלמה 200 גרם', 'ופלים בטעם לימון 200 גרם', 'ופל לימון מן 500 גרם', 'עלית ופלים בטעם שמנת -חלבי']) is(name, 'wafers');
  is('ופל מצופה בריידמן 80', 'wafers-chocolate-coated');
  is('ופלים קואדרטיני קקאו250ג', 'wafers-cubes');
  for (const name of ['רוטב שקשוקה חריפה רוטב עגבניות ופלפלים 350 ג', 'ת.הכנת ופל/פנקייק907הנרי', 'מכשיר להכנת וופל בלגי']) isNot(name, 'wafers');
  is('בפלות ופלים ארוכים עם קרם בטעם קפוצ\'ינו', 'marshmallow'); // the "מרשמלו/בפלות" leaf keeps its own name
});

test('wafers yields to the shape a chain states: a coated or cubed wafer is not outvoted by the names that say only "וופל"', () => {
  // 8004800004017 Lago: two names say only wafer, one says coated
  assert.equal(vote('וופל לאגו במילוי קרם', 'לאגו-ופל א.לוז וש. חלב', 'וופל במילוי קרם אגוזי לוז בציפוי שוקולד חלב לאגו 190 גרם'), 'wafers-chocolate-coated');
  // 8000380004966 Loacker Quadratini
  assert.equal(vote('וופל במילוי קרם בטעם שוקולד', 'לואקר וופל במילוי קר', 'וופל קוביות קוארדטיני בטעם קקאו לואקר 250 גרם'), 'wafers-cubes');
  assert.equal(vote('וופל במילוי קרם בטעם שוקולד', 'לואקר וופל במילוי קר'), 'wafers', 'nobody stated a shape');
});

// --- onion rings and corn balls (finding 281) -------------------------------------------------------------------------

test('corn-snack-other: a ring or ball corn snack is a corn snack, not the cheese puff and not frozen onion rings', () => {
  for (const name of ['עלית חטיף תירס טבעות בטעם בצל', 'עלית חטיף תירס טבעות', 'חטיף טבעות בטעם בצל 45 ג', 'חטיף כדורי תירס מתוק 45', 'עלית חטיף תירס כדורי', 'גונץ חטיף טבעות בצל 125 גר']) is(name, 'corn-snack-other');
  isNot('עלית חטיף תירס טבעות בטעם בצל', 'corn-snack-cheese');
  isNot('גונץ חטיף טבעות בצל 125 גר', 'onion-rings-frozen');
});

test('corn-snack near-miss: frozen onion rings, the Apropo tubes, the cheese puff and cereal rings keep their concepts', () => {
  for (const name of ['טבעות בצל 700 גרם תפוגן', 'טבעות בצל קפוא 500 ג']) is(name, 'onion-rings-frozen');
  is('אפרופו טיובס טבעות בצל 50 גרם', 'corn-snack-rings');
  is('חטיף תירס בטעם גבינת צדר 85 גרם', 'corn-snack-cheese');
  for (const name of ['טבעונים חטיף טבעות דגנים מלאים', 'חטיף כדורים שוקולד חלב 65 גר קליק']) isNot(name, 'corn-snack-other');
});

// --- canned asparagus (F4 "Not done": 7290012019012, 7290004737719) ---------------------------------------------------

test('asparagus-canned: the jar of whole peeled white asparagus is its own concept and no longer votes fresh', () => {
  for (const name of ['אספרגוס לבן שלם 330', 'אספרגוס לבן 350 גר תומר', 'אספרגוס במי מלח', 'אספרגוס שלם מקולף 330 גרם צנצנת', 'אספרגוס לבן שלם קלוף']) is(name, 'asparagus-canned');
  // "שלם" alone is not jar evidence: the receipt line "אספרגוס ירוק שלם" is the fresh bundle (refuted R3-textonly #10)
  for (const name of ['אספרגוס ארוז', 'אספרגוס 300 גרם במגשית', 'אספרגוס חוות תקוע', 'אספרגוס רמי לוי', 'אספרגוס ירוק שלם']) is(name, 'asparagus');
  // 7290012019012: the terse name used to carry the jar to the fresh bundle
  assert.equal(vote('אספרגוס במי מלח', 'אספרגוס לבן שלם 330', 'אספרגוס לבן 350 גר תומר'), 'asparagus-canned');
  assert.equal(categorize('אספרגוס לבן שלם 330', 'asparagus-canned'), 'שימורים');
});

test('produce: the ml exclusion does not fire inside the grower name כרמל', () => {
  // "מ.?ל( |$)" (a millilitre size) matched the last two letters of "כרמל": hazihinam's two fresh asparagus packs
  // and a blueberry punnet had no concept (refuted R3-textonly #10 names the gap).
  is('אספרגוס - כרמל', 'asparagus');
  is('אוכמניות כרמל מרמת הגולן', 'blueberry');
  for (const name of ['מיץ אוכמניות 250 מל', 'אספרגוס 250 מ"ל']) isNot(name, name.includes('אספרגוס') ? 'asparagus' : 'blueberry');
});

// --- labaneh spelling (P1 "Not done") ---------------------------------------------------------------------------------

test('labaneh: the spelling "לבנה" at the head of the name is labaneh; a white cheese, a white roll and a vegan one are not', () => {
  for (const name of ['לבנה עם זעתר 250 גרם', 'לבנה אבו גוש 200 גרם', 'לבנה 11%שומן 250 גרם', 'לבנה בופאלו למריחה 250 גר', 'לבנה עיזים 5% 250 גרם', 'גבינת לבנה עיזים במשקל']) is(name, 'labaneh');
  for (const name of ['גבינה לבנה 5% שומן 500 גרם', 'גב.לבנה 5% שומן 500 גרם', 'רבע לשבע טורטית לבנה 120 גר', 'טורטית לבנה 40 גרם', 'צלחת מרק לבנה 25 יח` פאלאס',
    'גבינת לבנה בקר ק"ג', 'לבנה על בסיס קוקוס 9% שומן 200 גרם', 'כדורי לבנה בשמן זית360גר']) isNot(name, 'labaneh');
});

// --- popcorn kernels (P2 "Not done") ----------------------------------------------------------------------------------

test('seeds-popcorn-kernels: "תירס לפופקורן", "גרגירי תירס פופקורן" and a vacuum pack are kernels; ready and microwave popcorn stay', () => {
  for (const name of ['תירס לפופקורן 500ג סוגת', 'תירס פופקורן 500 גר', 'גרגירי תירס פופקורן אורגני 500 גרם', 'פופקורן סלקטד בוואקום', 'פופקורן אריזת ואקום', 'גרעיני תירס לפופקורן סוגת']) is(name, 'seeds-popcorn-kernels');
  for (const name of ['פופקורן מלוח מוכן', 'פופקורן קרמל 180 גר', 'פופקורן סטראז חטיף תירס גבינת צדר 142 ג']) is(name, 'popcorn');
  // 3.12.2026 (popcorn split): microwave popcorn is its own concept (popcorn-microwave) - the word, a multipack of bags, or a flavoured pack of 300 g and up
  is('פופקורן למיקרוגל חמאה', 'popcorn-microwave');
  // 27.11.2026 (r5-tr-food-membership, findings 266 and 516): 22.11 left 'פופקורן מיה 500 גרם' and 'סוגת פופקורן 1 ק"ג' in popcorn
  // ("no name word separates them"). The size IS in the name: a pack of 400 g or more (or a kilo) with no word of readiness
  // (flavour, microwave, bags, snack, caramel, cheese, salted, ready) is raw kernels. Ready and microwave popcorn keep every one of those words.
  for (const name of ['פופקורן מיה 500 גרם', 'סוגת פופקורן 1 ק"ג', "פופקורן 1 ק'ג", 'פופקורן רמי לוי 1 ק"ג', 'פופקורן 1קג רמילוי', 'פופקורן 500ג רמילוי',
    'פופקורן הנמל 1.2 ק"ג', 'פופקורן אינדירה 1.4', "פופקורן אורגני 500 גר'-הרדוף"]) is(name, 'seeds-popcorn-kernels');
  for (const name of ['פופקורן קולנוע 200 גר', 'קרטורס פופקורן גבינה 184 גרם']) is(name, 'popcorn');
  for (const name of ['פופקורן בטעם קרמל 600 גרם', 'פופקורן להכנה במיקרוגל בטעם חמאה 6 שקיות', 'פופקורן טבעי 5 * 100 גרם',
    'פוף פופקורן בטעם קרמל למיקרו 360 גרם']) is(name, 'popcorn-microwave');
});

// --- ready rice meals (P2 "Not done") ---------------------------------------------------------------------------------

test('rice: a ready pouch, a curry meal, a hot cup and rice dumplings are not a bag of rice, and no neighbour claims them', () => {
  for (const name of ['אנקל בנס- אורז ארוך מוכן 220 גרם', 'אנקל בנס- אורז מוכן עגבנייה ובזיל 220 גר', 'ארוחת קארי תפו"א אורז מאודה אורגני 300', 'בצקניות אורז להכנה מהירה טעם קארי 120 גר',
    'בצקניות אורז להכנה מהירה טעם רוזה 120 גר', 'לאנץ בוקס אורז וקינואה סטארקיסט 200 גר',
    'אנקל בנס- אורז בסמטי להכנה במיקרוגל 220', 'ארוחת קארי שעועית אדומה אורגני 300 גרם', 'ארוחת קארי עדשים כתומות אורגני 300 גרם']) is(name, null);
  // 3.12.2026 (Naor): the hot cup has a concept of its own - instant-rice reads "מנה חמה" (test/concepts-instant-cups-0312.test.js)
  for (const name of ['מנה חמה ווק אורז בסגנון סצ\'ואן', 'מנה חמה אורז יסמין בסגנון תאילנדי']) is(name, 'instant-rice');
  for (const [name, id] of [['אורז לבן קלאסי 1 ק"ג', 'rice-white'], ['אורז בסמטי 1 ק"ג', 'rice-basmati'], ['אורז יסמין 1 ק"ג', 'rice-jasmine'], ['עדשים כתומות 500 גרם', 'lentils']]) is(name, id);
  // ... and without the concept they still stand on the pantry shelf, not with the vegetables or the bread
  for (const name of ['אנקל בנס- אורז מוכן עגבנייה ובזיל 220 גר', 'ארוחת קארי תפו"א אורז מאודה אורגני 300', 'בצקניות אורז להכנה מהירה טעם קארי 120 גר']) assert.equal(categorize(name), 'שימורים', name);
  assert.equal(categorize('בצק עלים 800 גרם'), 'מאפים ולחם');
});

// --- ice-cream multipacks (finding 967) --------------------------------------------------------------------------------

test('icecream-multipack: "מאגדת ... עם סירופ", the abbreviation "מאג." and a stated pack count are a multipack', () => {
  for (const name of ['מאגדת גלידל שוקולד עם סירופ 6 יחדות', 'מאג.גלידל תות לימון8*80ג', 'מאג.6גלידל דואט שוקולד', 'גלידל וניל שמיניה', 'גלידל וניל 8 יחידות',
    'גלידת טילון אקסטרים וניל 6 יח', 'שלגוני סולרו מיני בטעם וניל ותות שדה - 5 יח', 'גלידל מיני קסטה שוקו וניל עשירייה']) is(name, 'icecream-multipack');
  assert.equal(vote('מאגדת גלידל פופסיקל', 'מאג.גלידל תות לימון8*80ג', 'גלידל תות לימון', 'הגלידות של פלדמן'), 'icecream-multipack');
});

test('icecream near-miss: a tub, one stick, a syrup, cones, a scoop, lollipops and a mug stay out of the multipack', () => {
  is('גלידל שוקו פקאן 900', 'icecream-tub');
  is('גלידת וניל 1.4 ליטר', 'icecream-tub');
  for (const name of ['סירופ שוקולד לגלידה 8 יח', 'גביעי גלידה 12 יח', 'כף גלידה 6 יח', 'לקקן יוגטה טעם גלידה בשקית 12 יח 204 גר', 'מארז 4 מאג ג\'מבו זכוכית 420 מ"ל',
    'מאגדת גלידת שמנת וניל בשוקולד שקדים 275']) isNot(name, 'icecream-tub');
  for (const name of ['סירופ שוקולד לגלידה 8 יח', 'גביעי גלידה 12 יח', 'כף גלידה 6 יח', 'לקקן יוגטה טעם גלידה בשקית 12 יח 204 גר', 'מארז 4 מאג ג\'מבו זכוכית 420 מ"ל']) isNot(name, 'icecream-multipack');
  isNot('מאגדת גלידת שמנת וניל בשוקולד שקדים 275', 'almonds-snack');
  is('מאגדת גלידת שמנת וניל בשוקולד שקדים 275', 'icecream-multipack');
});

// --- pear / Kinder (P2 "Not done") ------------------------------------------------------------------------------------

test('pear: "קינדר מיני אגס" is Kinder mini eggs, not a pear and not walnuts', () => {
  is('קינדר מיני אגס אגוזי', null);
  is('אגס ספדונה', 'pear');
});
