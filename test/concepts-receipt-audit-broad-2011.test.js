import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts, assignConcept } from '../src/catalog/concepts.js';
import { compatible, variantSignature } from '../src/pricing/substituteRules.js';

/**
 * 20.11.2026 - receipt audit, cause "a concept's match rule lacks exclusions and admits another kind of product"
 * (47 findings, receipt-audit-2026-11-20/PLAN.md). One narrow exclusion per concept the findings name; every name
 * below is a real chain name. Each fix carries the capture and the near-miss that must stay.
 * Measured over 115,941 chain and product names (scripts/concept-round.mjs --raw) and 50,241 barcodes projected in
 * memory: the list of every product that left a concept is in receipt-audit-2026-11-20/phase01/P2-broad-rules.md.
 */
const concepts = loadConcepts();
const is = (name, id) => assert.equal(assignConcept(name, concepts), id, `${name} -> ${id}`);
const isNot = (name, id) => assert.notEqual(assignConcept(name, concepts), id, `${name} must not be ${id}`);

// --- drinks ---------------------------------------------------------------------------------------------------

test('water-soda: a SodaStream gas cylinder, the machine and soda candy are not soda water', () => {
  // The cylinder's "60 ליטר" capacity was read as a volume and it topped the concept per 100 ml.
  for (const name of ['בלון מילוי מיכל גז עד 60 ליטר CQC ורוד סודהסטרים', 'מילוי מיכל גז CQC עד 60 ליטר', 'מילוי גז וורוד 60 לי',
    'מכשיר סודהסטרים ™TERRA בצבע לבן', 'מארז לקקני סודה 40 יחידות 360 גרם', 'צמיד סודה 10 גרם 24 יח\' בצנצנת']) isNot(name, 'water-soda');
  is('סירופ פטל ללא סוכר 440 מ"ל סודהסטרים', 'flavored-syrup');
});

test('near-miss: מוגז is not גז, and soda water stays soda water', () => {
  for (const name of ['שישיית מי סודה מוגז רמילוי 250מל', 'שוופס סודה 1.5 ליטר', 'מי עדן סודה 0.5 ליטר', 'סודה טמפו 500 מ"ל שישייה']) is(name, 'water-soda');
});

test('tea: an infusion of mint, and the Magic Garden line, are herbal and not black tea', () => {
  // 7290000346212 "הגן הקסום תה מנטה" sat in tea-black, so its only mates were black teas.
  for (const name of ['הגן הקסום תה מנטה ויסוצקי 25 יחידות', 'תה מנטה 25 שקיקים', 'תה בטעם מנטה 25 שקיקים גן קסום',
    'הגן הקסום תה קינמון ויסוצקי 25 יחידות', 'הגן הקסום תה הילולי פירות ויסוצקי 25 יחידות', 'תה מנטה אורגני היט & היטר 20 שקיקים']) is(name, 'tea-herbal');
});

test('near-miss: black tea with mint stays black, green tea stays green', () => {
  is('ויסוצקי תה שחור עם נענע 25 שקיקים', 'tea-black');
  is('תה שחור מנטה 20 שקיקים', 'tea-black');
  is('תה ארל גריי ויסוצקי 25 יחידות', 'tea-black');
  isNot('תה ירוק מנטה', 'tea-herbal');
});

// --- produce --------------------------------------------------------------------------------------------------

test('pear: Kinder "mini eggs" (מיני אגס) with hazelnut is not the fruit', () => {
  isNot('קינדר מיני אגס אגוזי לוז', 'pear');
  for (const name of ['אגס', 'אגס ספדונה', 'אגס קוסטיה 50', 'אגס אנגו ארגנטינה*', 'אגס ארוז 8 יחידות']) is(name, 'pear');
});

test('orange-fresh: a juicer, squeezed juice, a kumquat and a brandy are not an orange', () => {
  for (const name of ['סוחט תפוזים ידני', 'סחוט תפוזים', 'תפוז סיני', 'גראנד ברנדי 555 תפוז']) isNot(name, 'orange-fresh');
  for (const name of ['תפוז', 'תפוז ארוז', 'תפוז ברשת', 'מארז תפוז אורגני', 'תפוזים ישראל']) is(name, 'orange-fresh');
});

test('lemon-fresh: arak, a wafer, ice pops, a juicer, dish soap and lemongrass are not a lemon', () => {
  for (const name of ['ארק בן חיים לימון 14', 'ארק שליט לימונים 700', 'ופל לימון 500ג', 'קרח לימון ללא גלוטן', 'שמיניית פופסיקל תות לימון',
    'שמיניית קרטיבים פופסיקל לימון.', 'סוחט לימונים ידני', 'סוחט לימון/הדרים ידני', 'פיירי לימון 1.24 ליט', 'פיור אויל לימון לבנד125מ', 'לימון גראס']) isNot(name, 'lemon-fresh');
  // 7290101114598, Glidel's 99-calorie lemon ice-cream bars, under two of its four chain names.
  for (const name of ['מאגדת 5יח 99 קלוריות לימון', "99 קל' וניל לימון"]) isNot(name, 'lemon-fresh');
  is('ערק עמיאל לימונים 70', 'arak');
  for (const name of ['לימון', 'לימון בלאדי', 'לימון ברשת', 'לימון טרי ארוז 10 יח', 'מארז לימון אורגני']) is(name, 'lemon-fresh');
});

test('eggplant-fresh: a hair colour, a mascara and a lipstick in the shade "חציל" are not the vegetable', () => {
  isNot('קולסטון אינטנס 305/66 חציל', 'eggplant-fresh');
  is('צבע לשיער קולסטון 4/6 חציל אינטנסיבי', 'hair-color');
  is('צבע לשיער פאלטה חציל', 'hair-color');
  is('מסקרה אופוריה חציל מאיה קיי', 'mascara');
  is('שפתון 27 חציל סגול לוונד', 'lip-stick');
  for (const name of ['חציל', 'חציל בלאדי', 'חצילים ישראל', 'חצילון מנומר מהדרין']) is(name, 'eggplant-fresh');
});

test('potato-white: varenyky, latkes, potato flakes and a potato seasoning are not a fresh potato', () => {
  for (const name of ['ורניקי תפוא ש. האופי', 'לטקס תפוא ארוז', 'שבבי תפוא דרומה 500', 'תיבול לתפוחי אדמה']) isNot(name, 'potato-white');
  // באטר and גורמה are varieties of the ordinary light potato and stay (refuted finding R4-textonly#31).
  for (const name of ['תפוח אדמה לבן', 'תפוח אדמה באטר בתפזורת', 'תפו"א לבן גורמה', 'תפוח אדמה למיקרו (ק)']) is(name, 'potato-white');
});

test('tomato-cherry: MUTTI is a can of cherry tomatoes; a bare "תמר" is no cherry (27.11.2026)', () => {
  isNot('MUTTI עגבניות שרי של', 'tomato-cherry');
  isNot('עגבניות שרי 400 גרם MUTTI', 'tomato-cherry');
  for (const name of ['עגבניות שרי', 'עגבניות שרי תמר', 'עגבניות שרי לובלו (ק)']) is(name, 'tomato-cherry');
  // 27.11.2026 (r5 tr-ruling10): the web (Time Out Tel Aviv: a flattened sauce tomato; "שרי תמר" is the cherry) says a bare "עגבניות תמר" is no cherry.
  for (const name of ['עגבניות תמר', 'עגבניה תמר']) { is(name, 'tomato-tamar'); isNot(name, 'tomato-cherry'); }
});

test('parsley root is another vegetable: its own concept, never a member of the leaf herb (ruling 10, 27.11.2026)', () => {
  // was: the root stayed in herb-parsley as a kind (variant.groups). Naor 22.11.2026 ruling 10: another vegetable is never offered.
  for (const name of ['שורש פטרוזיליה', 'שורש פטרוזיליה ארוז', 'שורש פטרוזיליה א. אדמה']) { is(name, 'parsley-root'); isNot(name, 'herb-parsley'); }
  for (const name of ['פטרוזיליה', 'פטרוזיליה מהבוסתן', 'פטרוזיליה טרייה ארוזה']) { is(name, 'herb-parsley'); isNot(name, 'parsley-root'); }
});

// --- meat -----------------------------------------------------------------------------------------------------

test('chicken-drumstick: "שוקינג" is not "שוקי", and a business meal is not a raw cut', () => {
  isNot('שטיפת פה שוקינג פרש', 'chicken-drumstick');
  is('משחת שיניים אורביטול שוקינג פרש', 'toothpaste');
  isNot('מנה עסקית שוקי עוף ב', 'chicken-drumstick');
  for (const name of ['שוקיים עוף טרי', 'שוקי עוף טרי ארוז עצמי', 'שוקיים פטם לולו טרי']) is(name, 'chicken-drumstick');
});

test('chicken-thigh-fillet: a bone-in thigh and a whole young chicken are not the fillet', () => {
  // The weighed card took osherad's and yochananof's "פרגית עם עצם לתנור" as the price of a boneless fillet.
  for (const name of ['פרגית לתנור עם עצם', 'פרגית עם עצם לתנור', 'פרגית עם עצם נתח קצבים', 'פרגית לתנור טרי עם ע', 'עוף פרגית שלם.']) isNot(name, 'chicken-thigh-fillet');
  // The stuffed quarters stay: test/concepts-tree-1110-produce.test.js pins them here (Opus review 11.10).
  is('רבעי פרגיות ממולאות', 'chicken-thigh-fillet');
  for (const name of ['פרגיות עוף טרי', 'סטייק פרגית טרי', 'פרגית עוף טרי ארוז', 'פרגיות עוף שלם טרי (לא ניתן לספק טחון)', 'סטייק פרגית ללא עור']) is(name, 'chicken-thigh-fillet');
});

// --- pantry ---------------------------------------------------------------------------------------------------

test('silan: a date syrup that states added sugar is not natural silan', () => {
  isNot('סירופ סילאן 900 גרם (60% תמרים) בתוספת סוכר רמי לוי', 'silan');
  for (const name of ['סילאן טבעי ללא תוספת סוכר בקבוק לחיץ', 'סילאן טבעי 100% תמרים', 'סילאן תמרים טבעי 400 גרם', 'סילאן לחיץ 360 גרם רמי לוי']) is(name, 'silan');
});

test('pasta-spaghetti: the instant cup is an instant meal, and a spaghetti-strap top is not food', () => {
  // "מנה חמה ספגטי בולונז" 65 g at 3.3 was the first offer for a 500 g pack of dry spaghetti.
  for (const name of ['מנה חמה ספגטי בולונז', 'מנה חמה ספגטי בסגנון בולונז', 'מנה חמה ספגטי בולונז 65 גרם', 'ספגטי בולונז 65 גר מנה חמה אסם']) is(name, 'instant-noodles');
  isNot('מנה חמה ספגטי ברוטב בולונז אסם 65 גרם', 'pasta-spaghetti');
  isNot('גופייה נשים - כתפייה ספגטי לבן P. JEANS מידהM-L', 'pasta-spaghetti');
  for (const name of ['ספגטי 500גר רמילוי', 'פסטה ספגטי 500 גר wb', 'ברילה ספגטי מס 5 500 ג', 'ספגטי טוטי']) is(name, 'pasta-spaghetti');
});

test('pasta-other: a liqueur that shares the word פרפקטו is not pasta', () => {
  for (const name of ['ליקר פרפקטו שוקולד', 'ליקר פרפקטו נוגט 700', 'ליקר פרפקטו טראפל אג']) isNot(name, 'pasta-other');
  for (const name of ['פרפקטו פסטה קסרצה 500 גרם', 'ברילה גירנדולה 500גרם']) is(name, 'pasta-other');
});

test('ras-el-hanout: the weighed meatball blend IS ras el hanout (owner ruling 14, Naor 27.11.2026)', () => {
  // Naor ruled that shufersal's weighed 'תער.לקציצות ראס אל חנות' (7290001970157, 74/kg) is regular ras el hanout by
  // weight: it stays in the concept and in the weighed card c-ras-el-hanout (three chains). There is no `לקציצות`
  // exclusion, and none may be added. A generic meatball blend that does not say ras el hanout is not the concept.
  is('תער.לקציצות ראס אל חנות', 'ras-el-hanout');
  for (const name of ['ראס אל חנות', 'תבלין ראס אל חנות', 'ראס אל חנות 140 גרם']) is(name, 'ras-el-hanout');
  for (const name of ['תערובת לקציצות', 'תיבול לקציצות', 'תבלין לקציצות בצנצנת 100 גרם', 'מיכל תערובת תיבול לקציצות, המבורגר וקבב 100גרם']) isNot(name, 'ras-el-hanout');
  // The exclusion from before the audit stays: a packed "תערובת" jar is not the loose spice's concept.
  isNot('תערובת ראס אל חנות100ג', 'ras-el-hanout');
});

test('ras-el-hanout: the three chains that sell it by the kilo build one weighed card (rulings 275, 276, 384, 494)', async () => {
  // The rows as the 19.11 price files have them. The card is what a loose 'ראס אל חנות במשקל' line resolves to;
  // hazihinam and yochananof price it from their own file at 80/kg.
  const { buildProducts } = await import('../scripts/build-products.mjs');
  const row = (code, name, price) => ({ storeItemId: code, code, gtin: code, name, brand: null, price, isWeighted: true, unit: 'ק"ג', inStock: true, promotions: [] });
  const chain = (chainId, item) => ({ catalog: { chainId, storeId: '1', items: [item] }, online: null });
  const card = buildProducts({
    shufersal: chain('shufersal', row('7290001970157', 'תער.לקציצות ראס אל חנות', 74)),
    hazihinam: chain('hazihinam', row('7290000979083', 'תבלין ראס אל חנות', 80)),
    yochananof: chain('yochananof', row('7290006214751', 'ראס אל חנות', 80)),
  }, { minChains: 3, max: 10, concepts }).find((p) => p.id === 'c-ras-el-hanout');
  assert.ok(card, 'c-ras-el-hanout is built from three chain families');
  assert.equal(card.conceptId, 'ras-el-hanout');
  assert.equal(card.chains, 3);
  assert.equal(card.basePrice, 80);
  assert.deepEqual(card.sources.filter((s) => s.price === 80).map((s) => s.chain), ['hazihinam', 'yochananof']);
});

test('rice-white: rice flour, rice chips, rice oil, a sauce or seasoning for rice and a rice meal are not rice', () => {
  // "קמח אורז ל.גלוטן רי" was the fifth offer for Persian rice at osherad.
  for (const name of ['קמח אורז ל.גלוטן רי', 'קמח אורז ללא גלוטן דוכן גן שמואל 500 גר', 'שבבי אורז 227 גרם', 'שמן אורז 1 ליטר',
    'רוטב בישול לאורז טילדה 375 גר KORMA', 'תיבול לאורז', 'ריו מרה ארוחת אורז עם טונה 160 ג\'', 'קובה אורז', 'קציצות עוף ואורז ארו',
    'שקית 3 בלונים אורז VFM - פרוזן', 'פילינג אמפולת אורז80מל', 'טופוקי ערכה להכנת אורז מק אנד ציז 120 ג']) isNot(name, 'rice-white');
  isNot('הלו קיטי דגני חיטה ואורז בטעם פירות', 'rice-white');
  is('ספגטי ללא גלוטן מקמח תירס ואורז', 'pasta-spaghetti');
  for (const name of ['אורז פרסי 1 ק"ג', 'אורז פרסי הנמל 1 ק"ג', 'אורז תאילנדי 1 ק"ג', 'אורז עגול', 'אורז לסושי 1 ק\'ג WOK']) is(name, 'rice-white');
});

test('oil-olive: lamp oil, wick cups and a lighting kit are not olive oil', () => {
  for (const name of ['שמן זית להדלקת נרות אופיר 1 ליטר', 'כוסיות שמן זית נוזלי 44י', 'כוסיות שמן זית מוצק', 'ערכת שמן זית']) isNot(name, 'oil-olive');
  for (const name of ['שמן זית כתית מעולה 750 מ"ל', 'שמן זית כתית 750 MATTEO', 'תרסיס שמן זית 170 מ"ל', 'שמן זית כתית מעולה ערכת מתנה']) is(name, 'oil-olive');
});

// --- household ------------------------------------------------------------------------------------------------

test('liquid-hand-soap-general: a solid "אל סבון" bar is not liquid soap', () => {
  // Dove's six bars, sized "6 x 540 g", topped the liquid concept per 100 at four chains.
  for (const name of ['דאב אל סבון מוצק בניחוח קלאסי - מארז שישייה', 'אל סבון מוצק קלאסי', 'אלסבון מוצק 3ב1 דאב6*90ג', 'דאב אל סבון מוצק מלפפונים 90 גרם *4']) isNot(name, 'liquid-hand-soap-general');
  is('סבון מוצק דאב קלאסי 90 גר`מארז 4 יח`', 'soap-bar');
  for (const name of ['אל סבון 1 ליטר', 'אל סבון נוזלי ורוד 1 ליטר פנינה רוזנבלום', 'קמיל בלו אל סבון 2 ליטר']) is(name, 'liquid-hand-soap-general');
});

test('sponge: a foam dart gun is not a bath sponge', () => {
  isNot('רובה חיצים ספוג', 'sponge');
  // A baby sponge and a massage sponge are bath sponges (refuted findings R3#104, R3-textonly#104).
  for (const name of ['ספוג רחצה', 'ספוג עדין לתינוק', 'ספוג עיסוי', 'ספוג ליפה טבעי']) is(name, 'sponge');
});

test('tablecloth-disposable: the food coating "פריך מפתי" is not a tablecloth', () => {
  isNot('ציפוי עדיף פריך מפתי', 'tablecloth-disposable');
  for (const name of ['מפת שולחן 6 יח עבה ניילון הנמל', 'מפות שולחן עבות 8-6 יח', 'מפת אלבד מוטבע גליל']) is(name, 'tablecloth-disposable');
});

// --- dairy and snacks -----------------------------------------------------------------------------------------

test('yogurt-plain: a yogurt sold with a crunch topping is not plain yogurt', () => {
  for (const name of ['דנונה יוגורט בר פצפוצים 173 גרם', 'יוגורט קראנצ\' פאפס דנונה 171 גרם', 'יוגורט עם תוספת פצפוצים', 'יוגורט בר דנונה פצפו']) isNot(name, 'yogurt-plain');
  for (const name of ['יוגורט תנובה כד 4% שומן 1.5 ליטר רבנות', 'יופלה לבן 1.5%', 'יוגורט 600 גר']) is(name, 'yogurt-plain');
});

test('popcorn: a machine, a bowl, a paper box, a prawn cracker, popcorn chicken and an ice cream are not popcorn', () => {
  for (const name of ['מכשיר פופקורן LA PREMIE', 'קערת פופקורן גדולה', 'קופסת פופקורן נייר כדורגל 10 יח', 'קופסאות פופקורן', 'פופקורן שרימפס 500 ג',
    'צונגו פופקורן מצופה 600 גר עוף טוב', 'צ\'ונגו פופקורן- מיני שניצל מצופה', 'צ\'ונגו פופקורן מצופה']) isNot(name, 'popcorn');
  is('גלידת שמנת משובחת שלגון עגול SVALYA פופקורן 58 גרם', 'icecream-stick');
  // 27.11.2026 (r5-tr-food-membership): 'פופקורן מיה 500 גרם' was listed here as popcorn; a bulk pack with no word of readiness is kernels (seeds-popcorn-kernels, leftovers test)
  for (const name of ['פופקורן מלוח מוכן', 'פופקורן קרמל 180 גר', 'חטיף פופקורן מקורמל']) is(name, 'popcorn');
  // 3.12.2026 (popcorn split): microwave popcorn is its own concept (popcorn-microwave) - the word, a multipack of bags, or a flavoured pack of 300 g and up
  is('פופקורן למיקרוגל חמאה', 'popcorn-microwave');
});

test('chocolate-filled-snack: a spread, cigarettes, a mop head, freeze pops and a hair balm are not the snack', () => {
  for (const name of ['ממרח תמרים טעמי הגלי', 'באונטי ממרח 350 גרם', 'אל אם קפסולה קליק פאקט', 'ראש מגב XL קליק סיסט',
    'חטיפי הקפאה קליקים 60*29 מ"ל טום וג\'רי wb', 'אוסיס באונטי באלם150מל', 'סיגריות ל.מ קליק קפס']) isNot(name, 'chocolate-filled-snack');
  // 22.11 (round 2): רבע לשבע is a wafer roll and moved to wafers-rolls (test/concepts-receipt-audit-leftovers-2211.test.js)
  is('רבע לשבע טורטית לבנה עלית 120 גרם', 'wafers-rolls');
  for (const name of ['קליק עוגי 65 גרם', 'טעמי בייגלה 42 גרם', 'באונטי חטיף שוקולד קוקוס 57 גר חטיפי מרס']) is(name, 'chocolate-filled-snack');
});

// --- kinds inside a concept (config/substitutes/rules.json variant.groups) --------------------------------------

const snack = (name, grams, brand = 'עלית') => ({ name, brand, category: 'חטיפים וממתקים', conceptId: 'chocolate-filled-snack', isWeighted: false, size: { value: grams, unit: 'g', count: 1 } });

test('chocolate-filled-snack: a Click bag is not offered for a רבע לשבע wafer roll, nor a טעמי bar for a Click bag', () => {
  // Shufersal and Victory lack 7290119383115 (120 g roll) and were offered "קליק עוגי 65 גרם" as other-size;
  // Hatzi Hinam lacks 7290112494283 (65 g Click) and was offered "טעמי בייגלה 42 גרם" ahead of its own Click bags.
  assert.deepEqual(variantSignature('רבע לשבע טורטית לבנה עלית 120 גרם', undefined, 'chocolate-filled-snack'), ['kind:wafer-roll']);
  // (22.11.2026, ruling 5: the filling of a Click bag is its flavour - variant.concepts)
  assert.deepEqual(variantSignature('קליק עוגי 65 גרם', undefined, 'chocolate-filled-snack'), ['kind:click', 'עוגי']);
  const roll = compatible({ product: snack('רבע לשבע טורטית לבנה עלית 120 גרם', 120), candidate: snack('קליק עוגי 65 גרם', 65), requireSize: true, referencePrice: 14.9, candidatePrice: 7.9, purpose: 'missing' });
  assert.deepEqual([roll.ok, roll.reason], [false, 'variant']);
  const click = compatible({ product: snack('קליק מעורב חום לבן 65 גרם', 65), candidate: snack('טעמי בייגלה 42 גרם', 42), requireSize: true, referencePrice: 8.9, candidatePrice: 4.6, purpose: 'missing' });
  assert.deepEqual([click.ok, click.reason], [false, 'variant']);
});

test('near-miss: one Click bag still stands in for another of the same size', () => {
  const r = compatible({ product: snack('קליק כריות 65 גרם', 65), candidate: snack('קליק כריות חדש 65 גרם', 65), requireSize: true, referencePrice: 8.9, candidatePrice: 8.9, purpose: 'missing' });
  assert.equal(r.ok, true);
});

const hair = (name) => ({ name, brand: null, category: 'ניקיון וטואלטיקה', conceptId: 'shampoo', isWeighted: false, size: { value: 700, unit: 'ml', count: 1 } });

test('shampoo: a 3-in-1 shampoo, body wash and face soap is its own kind', () => {
  // 7290112492630 was offered at shufersal and yochananof for a plain shampoo line.
  assert.deepEqual(variantSignature('שמפו ג\'ל רחצה וסבון פנים 3 ב-1 לגבר פינוק 700 מ"ל', undefined, 'shampoo'), ['kind:combo']);
  assert.deepEqual(variantSignature('פינוק MEN 3ב1 קמומיל', undefined, 'shampoo').filter((v) => v.startsWith('kind:')), ['kind:combo']);
  const r = compatible({ product: hair('שמפו לכל סוגי השיער 700 מ"ל'), candidate: hair('שמפו ג\'ל רחצה וסבון פנים 3 ב-1 לגבר פינוק 700 מ"ל'), requireSize: true, purpose: 'missing' });
  assert.deepEqual([r.ok, r.reason], [false, 'variant']);
  const same = compatible({ product: hair('שמפו כיף לגבר 3 ב 1 700 מ"ל'), candidate: hair('שמפו פינוק 3 ב-1 לגבר 700 מ"ל'), requireSize: true, purpose: 'missing' });
  assert.equal(same.ok, true);
  // An ordinary shampoo keeps its own kinds: the new group reads nothing in it.
  assert.deepEqual(variantSignature('שמפו לשיער צבוע 700 מ"ל', undefined, 'shampoo'), ['kind:colored']);
});
