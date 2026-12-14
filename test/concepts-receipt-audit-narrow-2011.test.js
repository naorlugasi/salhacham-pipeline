import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts, assignConcept, stripManufacturer } from '../src/catalog/concepts.js';
import { conceptForCategory } from '../scripts/build-products.mjs';
import { verifiedRecord } from '../src/catalog/verified.js';

/**
 * 20.11.2026 - receipt audit (receipt-audit-2026-11-20/PLAN.md), three causes: "a concept's match rule is too
 * narrow, so the product gets no concept" (45 findings), "conceptForCategory's guard or a verified.json pin nulls a
 * valid concept" (13) and "stripManufacturer removes a brand that carries the exclusion word" (12). Every name below
 * is a real chain name; each widening carries the capture and the near-miss that must stay out.
 * Measured over 115,941 chain and product names (scripts/concept-round.mjs --raw) and 50,241 barcodes projected in
 * memory: every product that gained or changed a concept is listed in receipt-audit-2026-11-20/phase01/P3-narrow-rules.md.
 */
const concepts = loadConcepts();
const is = (name, id) => assert.equal(assignConcept(name, concepts), id, `${name} -> ${id}`);
const isNot = (name, id) => assert.notEqual(assignConcept(name, concepts), id, `${name} must not be ${id}`);

// --- disposables ----------------------------------------------------------------------------------------------

test('aluminum-foil: "נייר אלומיניום" in every spelling the chains use is foil', () => {
  // 7290108274356, Rami Levy's 2 x 7.5 m foil, had no concept and was never offered for a missing foil pair.
  for (const name of ['נייר אלומניום 7.5 מטר זוגי', 'נייר אלומיניום עבה 3', 'נייר אלומינים ריינול', 'נייר אלומיניום נשלף']) is(name, 'aluminum-foil');
  is('זוג רדיד אלומיניום קצר', 'aluminum-foil');
});

test('near-miss: paper muffin cups and a deodorant "0% אלומיניום" are not foil', () => {
  isNot('מאפינס נייר אלומיניום קטנים 12יח', 'aluminum-foil');
  isNot('דאודורנט רול און 0% מלחי אלומיניום אוריגינל', 'aluminum-foil');
});

test('disposable-aluminum-trays: the abbreviated and the cut-off spellings are trays too', () => {
  // Shufersal's "9תב.אלומי" / "ת.אלומיניום", Yochananof's cut "מארז תבניות אלומיניו", and the אלומינום/אלומינים typos.
  for (const name of ['9תב.אלומי מלבניות שופרסל', 'ת.אלומיניום מלבניות9יXPO', '10ת.אלומיניום בינוני XPO', 'מארז תבניות אלומיניו',
    'תבנית אלומינום רוסטר בינוני', 'תבנית אלומינים A-14', 'מגש הכסף תבנית אלומ`ענק 5 יח`הנמל']) is(name, 'disposable-aluminum-trays');
});

test('near-miss: a glass, silicone or paper baking tin stays out, and a tray-with-paper set keeps its old vote', () => {
  for (const name of ['תבנית זכוכית אובלית', 'תבנית סיליקון למאפינס', 'תבניות נייר עגולות בינוניות 3יח שווה', 'תבנית קפיץ 26 ס"מ', 'תבניות ח"פ עמוקות קש']) is(name, null);
  is('תב.אלומיניום עם נייר אפייה גדול קוקי 3 י', 'baking-paper');
});

test('food-storage-bags: a "סנדוויצ\'ון" is a sandwich bag with or without the word שקיות', () => {
  // 7290000197432 under six of its eleven chain names.
  for (const name of ["ניקול סנדוויצ'ון זוג", "זוג שקיות סנדביצ'ון ניקול 150 יחידות", 'זוג סנדביצון ענק 2*150 יחידות', 'סנדויצון זוג', "שקיות סנדויצ'ון עם ידיות קשירה 26.5x35 ס\"מ"]) is(name, 'food-storage-bags');
});

test('near-miss: sandwich cookies, sandwich paper and a sandwich toaster are not bags', () => {
  for (const name of ['עוגיות סנדוויץ לוטוס במילוי בטעם וניל', 'נייר סנדויץ 25*35 רמי לוי 100 יח', "מאגדת קסטה סנדויץ בראוניס 400 גר"]) isNot(name, 'food-storage-bags');
});

// --- pantry ---------------------------------------------------------------------------------------------------

test('pasta-fusilli: Osem\'s "מסולסלים" is the fusilli shape', () => {
  // 7290000060781 sat in pasta-other, so Victory's 500 g pack was never a mate of a missing fusilli.
  for (const name of ['פסטה מסולסלים אסם 500 גרם', 'פסטה מסולסלת אסם 500', 'פסטה פרימיום מסולסלת', 'פסטה מסולסלים 400גר בייסיק']) is(name, 'pasta-fusilli');
});

test('near-miss: curly noodles, cellentani, a cheese-pasta meal and curly lettuce are not fusilli', () => {
  for (const name of ['נודלס אטריות מסולסלות אסם 200 גרם', 'ארוחת פסטה עם רוטב גבינה מסולסלים דודלס 156 גרם', 'חסה מסולסלת', 'חלבה מסולסלת 450 גרם']) isNot(name, 'pasta-fusilli');
  is('פסטה צילנטני מסולסל 500 גר Agnesi', 'pasta-other');
});

// --- beauty ---------------------------------------------------------------------------------------------------

test('lip-balm: Vaseline for the lips sits with the Vaseline care stick (27.11.2026 r5-tr-nonfood-membership: was lip-stick, both are lip balms)', () => {
  // 305210256712 / 305210437371 had no concept; 7290116532776 "שפתון לחות וזלין" is their mate.
  for (const name of ['וזלין מיני לשפתיים אורגינל', 'וזלין אוריגינל לשפתיים7ג', 'וזלין מיני לשפתיים ורוד עדין', 'שפתון לחות וזלין אורגינל']) is(name, 'lip-balm');
});

test('near-miss: lip oil, lip liner and a body Vaseline are not a lip stick', () => {
  for (const name of ['שמן שפתיים פינק האני', 'תוחם שפתיים קרמי 61', 'וזלין קרם גוף אלוורה 400 מ"ל']) isNot(name, 'lip-stick');
});

// --- frozen and deli ------------------------------------------------------------------------------------------

test('frozen-vegetables: fine peas in a 600 g bag and the Teva-Frost line are frozen without saying so', () => {
  // The receipt's "אפונה עדינה 600 ג": Yochananof and Rami Levy publish their own-label frozen bag with no frozen word.
  for (const name of ['אפונה עדינה 600 גרם', 'אפונה עדינה 600ג רמילוי', 'אפונה ירוקה עדינה טבעפרוסט 800 גר', 'טבע פרוסט אפונה וגזר 800 גרם', 'ברוקולי טבעפרוסט 800 גר']) is(name, 'frozen-vegetables');
  is('אפונה עדינה קפואה 600 גרם יכין', 'frozen-vegetables');
  // 22.11 (r2-tr-concept-membership): a kilo of fine peas is a freezer bag, no tin or dry bag is sold as "עדינה" at that weight
  is('אפונה עדינה 1 קילו', 'frozen-vegetables');
});

test('near-miss: a can, a dry bag and a bare "אפונה עדינה" with another weight stay out of the frozen concept', () => {
  for (const name of ['אפונת גינה 325 גר רמי לוי', 'אפונה 1 ק"ג סוגת', 'אפונה עדינה אינדירה', 'אפונה ירוקה שופרסל500גרם']) isNot(name, 'frozen-vegetables');
  is('אפונה גזר יכין 550 ג', 'peas-carrots-canned'); // its own product since 14.12.2026 (QA OA9)
});

test('deli-salad-other: a prepared carrot salad is a deli salad, with or without the word סלט', () => {
  // 7290006666468 voted fresh carrot by "גזר בלימון 300 גרם" and was then pinned to no concept.
  for (const name of ['סלט גזר חריף במיץ לימון', 'סלט גזר בלימון 300 גרם', 'גזר בלימון 300 גרם', 'גזר מרוקאי ברוטב פיקנטי 200 גר', 'סלט גזר מרוקאי 400 גרם']) is(name, 'deli-salad-other');
});

test('near-miss: the vegetable stays the vegetable', () => {
  for (const name of ['גזר', 'גזר ארוז', 'גזר ארוז 1 ק"ג']) is(name, 'carrot');
  isNot('גזר גמדי סנפרוסט 800 גרם', 'deli-salad-other');
});

// --- nuts and seeds -------------------------------------------------------------------------------------------

test('nuts-mix: "תערובת פיצוחים" is the nut mix (7290015652247 carries both names)', () => {
  for (const name of ['תערובת פיצוחים', 'תערובת פיצוחים במשקל', 'תערובת פיצוחים קלויים', 'תערובת פיצוחים 250 גרם', 'מיקס פיצוחים קלויים קליית השקמה 200 גרם', 'תערובת אגוזים קלויים']) is(name, 'nuts-mix');
});

test('near-miss: cookies, a serving tray and a Bissli party mix are not a nut mix', () => {
  for (const name of ['עוגיות מיקס פיצוחים חלבי 200גר', 'מגש אירוח פיצוחים קלויים וחטיפים (מונדיאל) wb', 'מיקס ביסלי מסיבה- ביסלי, אפרופו ופיצוחים מתובלים', 'מטבעות פיצוחים']) isNot(name, 'nuts-mix');
});

test('seeds: "גרעינים שחורים" are sunflower seeds and "גרעינים לבנים" are pumpkin seeds', () => {
  // 7290015652254 is "גרעיני חמניה קלויים" and "גרעין שחור 350 גרם"; 7290006342072 is "גרעין דלעת קלוי" and "גרעין לבן 170 גרם".
  for (const name of ['גרעינים שחורים קלויים', 'גרעין שחור קלוי במשק', 'גרעינים שחורים 170 ג']) is(name, 'seeds-sunflower');
  for (const name of ['גרעינים לבנים קלויים', 'גרעין לבן 170 גרם', 'גרעין לבן קלוי במשקל']) is(name, 'seeds-pumpkin');
});

test('near-miss: white sunflower seeds stay sunflower, bare "גרעינים" stays out', () => {
  is('גרעיני חמניות לבנים עם מלח מרטין 150 גרם', 'seeds-sunflower');
  is('גרעינים 230 גר "VOLK*', null);
  is('גרעיני אבטיח קלויים', 'seeds-watermelon');
});

// --- bakery ---------------------------------------------------------------------------------------------------

test('rusks: טוסטעים and פת קלויה are rusks, with sesame too', () => {
  // 7290000080765 was sesame seeds by "טוסטעים עם שומשום" and then pinned to no concept; its plain sibling was a rusk.
  for (const name of ['טוסטעים פת קלויה עם שומשום אסם 100 גרם', 'טוסטעים עם שומשום', 'טוסטעים צנימים עם שומשום', 'פת קלויה עם שומשום אסם 100 גר טוסטעים אס', 'טוסטעים פת קלויה אסם 100 גרם', 'מלבה טוסט 100 גר']) is(name, 'rusks');
  assert.equal(Object.hasOwn(verifiedRecord('g7290000080765'), 'conceptId'), false, 'the stale "no concept" pin is gone');
});

test('near-miss: sesame seeds stay sesame seeds', () => {
  for (const name of ['שומשום', 'שומשום מלא 200 גרם', 'שומשום קלוי']) is(name, 'sesame-seeds');
});

test('bread-frena: the Moroccan loaf has a concept; frena rolls are frena (8.12.2026: the shape is a size, QA round 4)', () => {
  // 7290011142315 "לחם מרוקאי מסורתי 550 גר" had no concept, so six chains offered nothing.
  for (const name of ['פרנה 550 גר', 'לחם מרוקאי מסורתי(פרנה)', 'לחם מרוקאי מסורתי 550 גר קונדיטוריה דואט', 'פרנות 4 בשקית', 'לחם פרנה 400 גרם', 'פרנה מרוקאית 4 יח 50']) is(name, 'bread-frena');
  for (const name of ['לחמניה פרנה 4 יחידות', 'מארז 4לחמניות פרנה', 'מארז לחמניות פרנה ביס 10 יח\'']) is(name, 'bread-frena');
});

test('near-miss: Fahrenheit perfume and the frena sandwich pack are not the loaf', () => {
  for (const name of ['פרנהייט א.ד.ט לגבר 100מל', 'סנדוויץ פרנה 4 יח', 'עוגיות מיני מרוקאיות']) isNot(name, 'bread-frena');
});

// --- the department guard -------------------------------------------------------------------------------------

test('conceptForCategory: a processed meat concept survives on a product the label put in another food department', () => {
  // 7290008409315 "מיני שניצלונים בציפוי פריך מאמא עוף" is verified מעדנייה (Naor, 27.9) and lost chicken-nuggets to the
  // fresh-cut guard. chicken-nuggets is kind "processed": it is not a cut, so the exact-department rule does not apply.
  assert.equal(conceptForCategory('chicken-nuggets', 'מעדנייה', concepts), 'chicken-nuggets');
  assert.equal(conceptForCategory('mackerel-smoked', 'מעדנייה', concepts), 'mackerel-smoked');
  // The food / non-food boundary still holds for it, and a fresh cut is still dropped outside its department.
  assert.equal(conceptForCategory('chicken-nuggets', 'טיפוח ויופי', concepts), null);
  assert.equal(conceptForCategory('schnitzel-chicken', 'מעדנייה', concepts), null);
  assert.equal(conceptForCategory('herb-parsley', 'שימורים', concepts), null);
});

// --- the manufacturer strip -----------------------------------------------------------------------------------

test('the brand strip does not turn Remilk into coffee or a Golan pudding into a chocolate bar', () => {
  // Remilk "החלב החדש מושלם לקפה": without the reviewed brand the name is "מושלם לקפה", and "for coffee" is not coffee.
  // 27.11.2026 (r5-tr-milk-drinks): "החלב החדש" is now the trigger of animal-free-milk, so the strip keeps it (a
  // candidate that is a concept's own name is never removed) and the product is that milk: null -> 'animal-free-milk'.
  const remilk = 'החלב החדש מושלם לקפה 750 מל';
  assert.equal(assignConcept(stripManufacturer(remilk, ['לא ידוע', 'החלב החדש'], concepts), concepts), 'animal-free-milk');
  for (const name of ['מושלם לקפה 750 מל', 'ציקורי תחליף לקפה 150גר', "חוויג' לקפה"]) isNot(name, 'coffee-roasted-other');
  is('קפה שחור עלית 200 גרם', 'coffee-roasted-other');
  // "מעדן הגולן שוקולד מריר" is chocolate pudding as written; stripped of the brand it was a dark chocolate bar,
  // whose `none` reads מעדנ. The whole name already has a concept, so it is kept whole.
  const maadan = 'מעדן הגולן שוקולד מריר 125 גרם';
  assert.equal(stripManufacturer(maadan, ['לא ידוע', 'מעדן הגולן'], concepts), 'מעדנ הגולנ שוקולד מריר 125 גרמ');
  assert.equal(assignConcept(stripManufacturer(maadan, ['לא ידוע', 'מעדן הגולן'], concepts), concepts), 'pudding-chocolate');
  // The animal-free milk drink is not a high-protein drink either.
  isNot('החלב החדש 3% - משקה המכיל חלבון חלב שאינו מן החי', 'protein-milk-drink');
});

test('near-miss: a manufacturer that only gets in the way is still stripped', () => {
  // Naor 11.10: the mill's name must not turn semolina into flour.
  assert.equal(assignConcept(stripManufacturer('סולת בשקית טחנת קמח דגן', 'טחנת קמח דגן', concepts), concepts), 'semolina');
  // A whole name with no concept is still stripped: the maker's עוף must not block the beef (tree round 11.10).
  assert.equal(assignConcept(stripManufacturer('בשר בקר טחון עוף טוב', 'עוף טוב', concepts), concepts), 'beef-ground');
  // The עוף in the brand "עוף טוב" is not the meat of the pastrami, stripped or not.
  is('פסטרמה דק דק מהמעשנה עוף טוב', 'pastrami-other');
  assert.equal(assignConcept(stripManufacturer('פסטרמה דק דק מהמעשנה עוף טוב', 'עוף טוב', concepts), concepts), 'pastrami-other');
  is('פסטרמה עוף בדבש 300 גרם', 'pastrami-chicken');
});
