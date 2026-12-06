import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadConcepts } from '../src/catalog/concepts.js';
import { compatible, variantSignature, dietSignature, rules, RULES_FILE } from '../src/pricing/substituteRules.js';

/**
 * 20.11.2026 - kind and variant words from the receipt audit (five real receipts through the engine,
 * receipt-audit-2026-11-20/PLAN.md stage 1, step P4). Data only: config/substitutes/rules.json. Four causes:
 * a concept with no kind for the attribute that tells its products apart (dijon against wholegrain mustard,
 * ptitim shapes, the model of a coin battery), olives without colour / origin / cut, disposable cups read only
 * from "שתיה חמה / קרה", and sugar-free names the diet patterns did not know. Every name below is a real chain
 * or catalogue name. A kind is exclusive inside its concept and the first group a name matches wins, so the
 * order of the groups in rules.json is part of the rule; a name no group matches is the concept's plain product.
 */
const r = rules();
const kind = (name, conceptId) => variantSignature(name, r, conceptId).find((w) => w.startsWith('kind:'))?.slice(5) ?? null;
const kinds = (conceptId, table) => { for (const [name, k] of table) assert.equal(kind(name, conceptId), k, `${conceptId}: ${name} -> ${k}`); };
const pack = (conceptId, category, name, size, more = {}) => ({ name, conceptId, category, isWeighted: false, size, ...more });
const g = (value, count = 1) => ({ value, unit: 'g', count });
const units = (count) => ({ value: 1, unit: 'unit', count });
const missing = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: true, purpose: 'missing', ...more });

test('rules.json: every concept that carries kinds or kind-words exists in the concept tree', () => {
  const raw = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
  const ids = new Set(loadConcepts().map((c) => c.id));
  for (const section of ['groups', 'concepts']) {
    for (const id of Object.keys(raw.variant[section])) if (!id.startsWith('_')) assert.ok(ids.has(id), `variant.${section}.${id} is not a concept`);
  }
});

// --- a concept had no kind for the attribute that tells its products apart ------------------------------------

test('mustard: dijon, wholegrain, Russian and English are kinds; plain yellow mustard carries none', () => {
  kinds('mustard', [
    ['חרדל דיזון אקסטרא פו', 'dijon'], ["חרדל דיז'ון חלק 370 גר", 'dijon'], ['חרדל צרפתי חלק אורגני 200 גרם', 'dijon'],
    ['חרדל גרגירים 350 גרם', 'wholegrain'], ["חרדל דיז'ון גרגירים", 'wholegrain'], ['חרדל דיגון גרעינים 350 גר ריין דיז`ון', 'wholegrain'],
    ['חרדל רוסקיה 140 גרם', 'russian'], ['חרדל אנגלי קולמנט 100 גרם', 'english'], ['רוטב חרדל עם דבש סקנדיה 215 גרם', 'sauce'],
    ['חרדל תלמה 250 גרם', null], ['חרדל היינץ לחיץ 255 גרם', null], ['חרדל צהוב קלאסי 226 גר Frenches', null],
  ]);
  // The audit's line: Carrefour's wholegrain jar was offered for Rhein Dijon extra forte.
  const dijon = pack('mustard', 'שימורים', 'חרדל דיזון אקסטרא פו', g(370));
  assert.equal(missing(dijon, pack('mustard', 'שימורים', 'חרדל גרגירים 350 גרם', g(350))).reason, 'variant');
  assert.deepEqual(missing(dijon, pack('mustard', 'שימורים', "חרדל דיז'ון צרפתי 370 גר", g(370))), { ok: true });
});

test('eggplant-salad: mayonnaise, roasted, liver-style and the regional styles are kinds', () => {
  kinds('eggplant-salad', [
    ['חציל במיונז 250 גרם', 'mayo'], ['סלט חצילים על האש במיונז מונטה קרלו 250', 'mayo'], ['חציל מיונז+שפקה250המסעדה', 'mayo'],
    ['צבר סלט חציל על האש היתר 360 גרם', 'roasted'], ['חציל אש 400 גרם רמי לוי', 'roasted'], ['חציל קלוי על האש 640 גרם MELIS', 'roasted'],
    ['סלט חציל בטעם כבד 250 גרם', 'liver-style'], ['חצילים ט.כבד250ג המסעדה', 'liver-style'], ['סלט חציל תאילנדי 250 גרם', 'thai'],
    ['מעדן חצילים 250 גרם', null],
  ]);
  const mayo = pack('eggplant-salad', 'מעדנייה', 'חציל במיונז 250 גרם', g(250));
  assert.equal(missing(mayo, pack('eggplant-salad', 'מעדנייה', 'חציל אש 400 גרם רמי לוי', g(400))).reason, 'variant');
});

test('ptitim: the shape is the kind, and onion is read as a flavour', () => {
  kinds('ptitim', [
    ['פתיתים אפויים כוכבים', 'stars'], ['פתיתים אפויים אורז 500 ג', 'rice'], ['פתיתים אפויים קוסקוס 500', 'couscous'],
    ['פתיתים אפויים טבעות אסם 500 גרם', 'rings'], ['פתיתים חישוקים 500 גר רמילוי', 'rings'], ['פתיתים אפויים קוסקוס 3 צבעים אסם 500 גרם', 'tricolor'],
    ['אסם פתיתים מהדורת אותיות 400 גרם', 'letters'], ['תבשיל פתיתים אפויים עם ירקות 130 גרם', 'ready-dish'],
    // rice FLOUR is not the rice shape
    ['פתיתים מקמח אורז', null], ['אסם פתיתים אפויים ללא גלוטן 350 גר', null],
  ]);
  assert.deepEqual(variantSignature('פתיתים אפויים קוסקוס עם בצל אסם 500 גרם', r, 'ptitim'), ['kind:couscous', 'בצל']);
  const stars = pack('ptitim', 'שימורים', 'פתיתים אפויים כוכבים', g(500));
  assert.equal(compatible({ product: stars, candidate: pack('ptitim', 'שימורים', 'פתיתים אורז רמי לוי 500 גרם', g(500)), requireSize: true }).reason, 'variant');
});

test('thyme: frozen cubes and a marked spice jar are kinds; a bare "טימין" stays plain (the 2.10 size-unconfirmed case)', () => {
  kinds('thyme', [
    ['יכין טימין בריאבוע 80 גרם-קוביות טימין מוקפא', 'frozen'], ['טימין בצנצנת 50 גרם', 'dried'], ['תבלין טימין הררי תבליני מימון 40', 'dried'],
    ['מיכל גדול טימין (קורנית)', 'dried'], ['טימין ארוז', null], ['טימין יח', null], ['טימין 30 גרם', null], ['טימין', null],
  ]);
});

test('tahini-salad, battery-lithium-coin, salt, rice-white: one kind per product', () => {
  kinds('tahini-salad', [['סלט טחינה ירוקה עם פטרוזיליה', 'green'], ['טחינה אמיתית ירוקה מונטה קרלו 250 גרם', 'green'], ['סלט טחינה 250 גרם', null], ['טחינה אמיתית 225 גרם', null]]);
  kinds('battery-lithium-coin', [['זוג סוללות ליתיום 2016 דורסל', 'cr2016'], ['סוללות אנרג"יזר 2032 זוג', 'cr2032'], ['סוללות DL/CR 2025', 'cr2025'], ['סוללת ליתיום GP C6 220mA 3V CR2032', 'cr2032']]);
  kinds('salt', [
    // (6.12.2026, main session: what the salt is is the kind - Himalayan, Atlantic/Celtic, sea, low-sodium, seasoned; the grain is
    // variant.axes.salt.grain, so plain coarse and table salt state no kind)
    ['מלח מטבח - מלח גס לבישול', null], ['מלח שולחן סלית 1 ק"ג', null], ['מלח עדין מלח הארץ 1 ק"ג', null], ['מלח דק 250 גרם- קרפו', null],
    ['מלח הימלאיה גס 1 ק"ג', 'himalaya'], ['מלח המליה דק צנצנת 1 קג', 'himalaya'], ['מלח הימלאיה נטורלה גבישי 1 ק"ג', 'himalaya'],
    ['מלח הימלאיה ס', 'himalaya'], ['מלח ים במטחנה 360 גרם', 'grinder'], ['מלח אטלנטי אפור גס 1', 'atlantic'], ['מלח ים יבש מלח הארץ 500 גר סוגת', 'sea'],
    ['מלח הארץ מופחת נתרן', 'low-sodium'], ['מלח גורמה טוסקנה 400', 'seasoned'],
  ]);
  kinds('rice-white', [
    ['אורז פרסי סוגת 1 ק"ג', 'persian'], ['אורז תאילנדי 1 ק"ג', 'thai'], ["אורז לבן ארוך אוצרות הודו בני ג'ורג' שוקחה 1 ק\"ג", 'long'],
    // one Sugat product is published as "אורז עגול" and as "אורז ריזוטו עגול": risotto stays with the round rice
    ['אורז עגול ריזוטו 1 ק"ג סוגת', 'round-sushi'], ['אורז ריזוטו ארבוריו', 'round-sushi'], ['אורז קלרוז מזרח ומערב 1 ק"ג', 'round-sushi'],
    ['אורז להכנת סטיקי רייס 1 ק"ג סוגת', 'sticky'], ['אנקל בנס- אורז ארוך מוכן 220 גרם', 'ready'],
  ]);
  const kg = g(1000);
  const persian = pack('rice-white', 'שימורים', 'אורז פרסי', kg);
  assert.equal(missing(persian, pack('rice-white', 'שימורים', 'אורז תאילנדי 1 ק"ג', kg)).reason, 'variant');
  assert.deepEqual(missing(persian, pack('rice-white', 'שימורים', 'אורז פרסי שקדיה 1 ק"ג', kg)), { ok: true });
  const cr2016 = pack('battery-lithium-coin', 'ניקיון וטואלטיקה', 'זוג סוללות ליתיום 2016 דורסל', units(2));
  assert.equal(missing(cr2016, pack('battery-lithium-coin', 'ניקיון וטואלטיקה', 'סוללות אנרג"יזר 2032 זוג', units(2))).reason, 'variant');
  const coarse = pack('salt', 'שימורים', 'מלח מטבח - מלח גס לבישול', kg);
  assert.equal(missing(coarse, pack('salt', 'שימורים', 'מלח שולחן סלית 1 ק"ג', kg)).reason, 'variant');
  assert.deepEqual(missing(coarse, pack('salt', 'שימורים', 'מלח גס בשקית 1 ק"ג רמי לוי', kg)), { ok: true });
});

test('pretzels: the shape is the kind and sesame a kind-word, on top of the coated / protein / spelt kinds', () => {
  kinds('pretzels', [
    ['בייגלה שמיניות מלח 400 גר מאיר בייגל סוג', 'eights'], ['בייגלה שמניות עם מלח200ג', 'eights'], ['מאיר בייגל שטוח מלח 330 גר', 'flat'],
    ['בייגלה שטוחלה שומשום 300 גר מאיר בייגל ס', 'flat'], ['בייגלה טבעות מלח 400 גר אסם', 'rings'], ['בייגלה אסם רשתות מלח 400 גרם', 'nets'],
    ['בייגלה מקלות מלוחים אסם 400 גרם', 'sticks'], ['שברי בייגלה בטעם פרמזן ושום', 'pieces'], ['רשתות בייגלה מצופות שוקולד חלב 120 גרם', 'coated'],
    ['בייגלה גדול עם מלח 200ג רמילוי', null],
  ]);
  assert.deepEqual(variantSignature('בייגלה טבעות שומשום אסם 300 גרם', r, 'pretzels'), ['kind:rings', 'שומשומ']);
  const eights = pack('pretzels', 'חטיפים וממתקים', 'בייגלה שמיניות עם מלח אסם 400 גרם', g(400), { brand: 'אסם' });
  assert.equal(missing(eights, pack('pretzels', 'חטיפים וממתקים', 'בייגלה שטוח עם מלח 300ג', g(330), { brand: 'מאיר בייגל' })).reason, 'variant');
  assert.equal(missing(eights, pack('pretzels', 'חטיפים וממתקים', 'בייגלה שמיניות+שומשום300', g(400), { brand: 'מאיר בייגל' })).reason, 'variant');
  assert.deepEqual(missing(eights, pack('pretzels', 'חטיפים וממתקים', 'בייגלה שמיניות מלח 400 גר מאיר בייגל סוג', g(400), { brand: 'מאיר בייגל' })), { ok: true });
});

test('spice-mix: the blend is the kind', () => {
  kinds('spice-mix', [
    ['תערובת תיבול טוסקנה', 'tuscany'], ['תערובת טוקסנה במשקל', 'tuscany'], ['תבלין תיבול על בייגל', 'bagel'], ['תערובת תבלינים לבייג', 'bagel'],
    ['תערובת לתיבול על האש 150גר בקופסא רמילוי', 'grill'], ['תערובת תיבול גריל דג', 'fish'], ['תערובת טיבול גריל עוף 150 גרם רמי', 'chicken'],
    ['תערובת לתיבול פרגיות', 'chicken'], ['תערובת תיבול לשווארמה 120 גרם', 'shawarma'], ['תערובת תיבול סטייק מונטריאול 140', 'steak-meat'],
    ['תערובת עשבי תיבול לתפוחי אדמה 120', 'potato'], ['תערובת תיבול לתפוא 4', 'potato'], ['נפטון מסלת דגים תערובת תיבול', 'masala-curry'],
    ['תערובת 5 פלפלים 40 ג', 'pepper-blend'], ['תערובת תבלינים ארומט', null],
  ]);
  const tuscany = pack('spice-mix', 'שימורים', 'תערובת תיבול טוסקנה', g(120));
  assert.equal(missing(tuscany, pack('spice-mix', 'שימורים', 'תבלין תיבול על בייגל', g(120))).reason, 'variant');
});

test('disposable-aluminum-trays: the shape is the kind; a rectangular tray of any size carries none', () => {
  kinds('disposable-aluminum-trays', [
    ["תבניות אלומיניום אינגליש קצרות (10 יח') רמי לוי", 'english-loaf'], ['תבנית אלומיניום אינג', 'english-loaf'], ['7תבניות אלומיניום עגולות', 'round'],
    ['תבניות אלומיניום לחלה 16*32 ס"מ', 'challah'], ['תבנית רוסטר מדורג 3 יחידות TNX', 'roaster'], ['תבניות אלומיניום לעו', 'roaster'],
    ['מכסים לתבניות אלומינ', 'lids-only'], ['תבנית מאפין אישית 7 ס"מ', 'muffin'], ['תבניות ארוז טוסטר אובן', 'toaster-oven'],
    ['תבנית אלומיניום מלבנית עמוקה 19*31 ס"מ +מכסים', null], ['תבניות אלומיניום 5*26*32 ס"מ - 4 במארז', null], ['מארז תבניות אלומיניו', null],
  ]);
});

test('lettuce, cleaning-wipes, scouring-pad, paper-towel, pita, lip-stick, cookies-savory: the new kinds', () => {
  // Arab lettuce is the plain lettuce (the audit: offer it Arab or plain, never lalik or washed leaves).
  kinds('lettuce', [['חסה ערבית', null], ['חסה', null], ['חסה לאליק יבולי הכפר', 'lalik'], ['חסה לליק', 'lalik'], ['חסה סלנובה', 'salanova'],
    ['עלי חסה ערבית שטופים (ק)', 'leaves'], ['חסה אייסברג קצוץ קטי', 'leaves'], ['חסה אייסברג', 'iceberg'], ['לבבות חסה שטופה', 'romaine']]);
  kinds('cleaning-wipes', [['מגבוני קוויק דוחה אבק ניחוח מרכך 50 יח', 'dust'], ['מגבוני חיטוי כלורקס', 'disinfect'], ['קוויק מגבונים לניקוי וחיטוי רצפה', 'floor'],
    ['אנטי קאלק מטליות לחות לניקוי כללי סנו 50 יחידות', null]]);
  kinds('scouring-pad', [['כריות ניקוי לשבת 4 יחידות, ללא חשש סחיטה', null], ['כריות קרצוף לשבת קודש 2 יח TNX', null],
    ['כרית קרצוף נירוסטה רמילוי', 'steel-wool'], ['כריות יפניות רמי לוי 4 יח', null]]);
  // (a double roll left the kinds on 27.11.2026 for the `_more` axis variant.axes.paper-towel.roll - more paper on one
  // core, another size; test/substitutes-ruling-orders-2711.test.js)
  kinds('paper-towel', [['מגבות הפלא בגליל כפול, 6 גלילים במארז', null], ['מגבות נייר כפול 6 יח רמילוי', null],
    ['מגבות הפלא בגליל ארוך פי 3, 4 גלילים במארז', 'long-roll'], ["גליל נייר מגבת ג'מבו XL דו שכבתי – חגיגית", 'industrial'], ['מגבות נייר XPO 8 גלילים', null],
    ["מגבות נייר דו שכבתיות טאצ' 6 גלילים", null]]);
  kinds('pita', [['מארז 11 פיתות ביס תימני', 'mini'], ['פיתות מיני עננים עשירייה 50גר יח', 'mini'], ['פיתה ביס כוסמין מלא 10יח', 'mini-spelt'],
    ['פיתה כוסמין 10 יח מכבים', 'spelt'], ['פיתה תימניתעגולה 10יח מגוון שיווק והפצת', null], ['פיתות אסליות 10*100 גרם', null]]);
  kinds('lip-stick', [['וזלין מיני לשפתיים אורגינל', 'balm'], ['שפתון ליובש אוכמניות לבלו 48 גרם', 'balm'], ['שפתון לבלו סקראב רוז פראי 48 גרם', 'scrub'],
    ['צאבי שפתון לחות בגוון', null], ['קליניק שפתון פופ מאט13', null]]);
  kinds('cookies-savory', [['עוגיות מזרחיות עם שומשום 400 גר עבאדי', 'sesame'], ['עוגיות מלוחות עם קצח 450ג פרווה', 'nigella'], ['עוגיות מזרחיות חמסה 400 גרם רמי לוי', null]]);
  const pads = (name, n) => pack('scouring-pad', 'ניקיון וטואלטיקה', name, units(n));
  // (Naor 1.12.2026, "כריות ניקוי לשבת הם לא מוצר אחר": the Shabbat pad is no kind of its own - test/substitutes-policy-pads-0112.test.js)
  assert.equal(missing(pads('כריות ניקוי לשבת 4 יחידות, ללא חשש סחיטה', 4), pads('כריות יפניות רמי לוי 4 יח', 4)).ok, true);
});

test('beer: a stout is dark, wheat / IPA / unfiltered are kinds; liquid-hand-soap-general: kids and baby soaps are one kind', () => {
  kinds('beer', [['בירה גינס פחית רביעייה *440 מל', 'dark'], ['בירה מלכה כהה 330 מ"ל', 'dark'], ['שישיית בירה קורונה אקסטרה 4.5% 355 מ"ל', null],
    ['בירה פאולנר, בירת חיטה מעוננת, בקבוק 500 מ"ל', 'wheat'], ['בירה I.P.A גמס 330 מ"ל', 'ipa'], ['שישיית בירה גולדסטאר לא מסונן', 'unfiltered']]);
  kinds('liquid-hand-soap-general', [['אל סבון לרחצה לילדים 700 מ"ל', 'baby'], ["ג'ונסון בייבי אל סבון לפני שינה 750 מ\"ל", 'baby'],
    ['אל סבון עדין לתינוק', 'baby'], ['אל סבון נוזלי בניחוח אצות ים כיף 1 ליטר', null]]);
});

test('eggs: the cut grade words "גד" / "בי" are the large and medium grades', () => {
  for (const id of ['egg-regular', 'egg-omega', 'egg-organic', 'egg-free-range']) {
    kinds(id, [["ביצי אומגה 30 יח' גד", 'size-l'], ["ביצי אומגה 30 יח' בי", 'size-m'], ['ביצים אומגה L 30 יחידות', 'size-l'], ['ביצים ארוזות 18יח', null]]);
  }
  const egg = (name) => pack('egg-omega', 'חלב וביצים', name, units(30));
  assert.deepEqual(missing(egg('ביצים אומגה L 30 יחידות'), egg("ביצי אומגה 30 יח' גד")), { ok: true });
  assert.equal(missing(egg('ביצים אומגה L 30 יחידות'), egg("ביצי אומגה 30 יח' בי")).reason, 'variant');
});

test('bamba and chocolate-bar-white: the kind-words that make another product', () => {
  assert.deepEqual(variantSignature('חטיף במבה ביסלי מיקס בצל', r, 'bamba'), ['ביסלי', 'מיקס']); // (6.12.2026: an assortment reads 'מיקס', variant.fold)
  assert.deepEqual(variantSignature('חטיף במבה קלאסית כלפ', r, 'bamba'), []);
  assert.deepEqual(variantSignature('במבה פרו 80 גרם', r, 'bamba'), ['פרו']);
  // (the base is read on both sides - whole, as "שוקולד לבן", since phase 2. The chocolate bars are not in
  // variant.exempt: without the base the sea-salt, peel and nut bars read as the plain one, and those kinds
  // are not written yet.)
  assert.deepEqual(variantSignature('שוקולד לבן עם פסטוקי', r, 'chocolate-bar-white'), ['פסטוקי', 'שוקולד לבנ']);
  assert.deepEqual(variantSignature('מילקה שוקולד לבן 100 גרם', r, 'chocolate-bar-white'), ['שוקולד לבנ']);
});

test('unchanged on purpose: the pasta leaves keep one shared kind list, and a pita style is not a kind', () => {
  // pasta-other is a shelf (missingOnly) whose kinds mirror every pasta leaf; the shape belongs to the tree.
  assert.equal(kind('ברילה בבטה מס13 500 גרם', 'pasta-other'), null);
  // Yemenite / Asli / home-style pita: whether the style is part of the product is Naor's call (QUESTIONS-FOR-NAOR).
  assert.equal(kind('מארז 10 פיתות תימניות עבודת יד', 'pita'), null);
});

// --- olives: colour, origin and cut -----------------------------------------------------------------------------

test('olives: one kind per colour / origin and cut, singular or plural', () => {
  kinds('olives', [
    ['זית ירוק במשקל', 'green'], ['זיתים ירוקים שלמים', 'green'], ['זיתים ירוקים מנזלינו גדול 340 גר רמי לוי', 'green'], ['זיתים מנזנילו 15-17', 'green'],
    ['זיתים ירוקים טבעות A2 בית השיטה 280 גרם', 'green-rings'], ['טבעות זיתים ירוקים 560 ג', 'green-rings'], ['פריניר זיתים חרוזית ירוק 560 גר', 'green-pitted'],
    ['זיתים ירוקים ללא גלעין', 'green-pitted'], ['זיתים ירוקים מבוקעים', 'green-cracked'], ['זית שחור ענק', 'black'], ['זיתים שחורים שלמים', 'black'],
    ['טבעות זיתים מושחרים', 'black-rings'], ['חרוזי זיתים מושחרים 560', 'black-pitted'], ['זית קלמטה במשקל', 'kalamata'], ['זיתים שחורים מזן קלמטה', 'kalamata'],
    ['זית קלמטה ללא גלעין', 'kalamata-pitted'], ['זית מרוקאי', 'syrian-moroccan'], ['זית סורי שבור', 'syrian-moroccan'], ['זית סורי/מרוקאי במשק', 'syrian-moroccan'],
    ['זיתים ממולאים בפלפל', 'stuffed'], ['קוקטיל זיתים 340 ג רמי לוי', 'cocktail'], ['זית יווני שחור ענק', 'greek'], ['זית מבוקע/חרוזית/יוו', 'cracked'],
    ['זיתים טבעות A2', 'rings'], ['זיתים תפזורת במשקל', null],
  ]);
  const jar = (name, grams) => pack('olives', 'שימורים', name, g(grams));
  // the audit's lines: black rings were offered whole green olives, green rings a whole Manzanillo
  const blackRings = jar('טבעות זיתים מושחרים', 560);
  assert.equal(missing(blackRings, jar('זית ירוק גדול בני דר', 560)).reason, 'variant');
  assert.equal(missing(blackRings, jar('חרוזי זיתים מושחרים 560', 560)).reason, 'variant');
  assert.deepEqual(missing(blackRings, jar('זית טבעות מושחרים בנ', 560)), { ok: true });
  assert.equal(compatible({ product: jar('זיתים ירוקים טבעות A2 בית השיטה 280 גרם', 280), candidate: jar('זיתים ירוקים מנזלינו גדול 340 גר רמי לוי', 340), requireSize: true }).reason, 'variant');
  // singular against plural used to be two different words
  assert.deepEqual(missing(jar('זיתים ירוקים גדולים560ג', 560), jar('זית ירוק ענק', 560)), { ok: true });
  // kept (a refuted finding): a Syrian olive and the chains' 'סורי/מרוקאי' item are one kind - for a cracked Syrian line
  // since 28.11.2026 (ruling 12 follow-through, `_asKind.unknownCut`) the last resort 'other-kind': it states no cut
  const weighed = (name) => ({ name, conceptId: 'olives', category: 'שימורים', isWeighted: true, size: null });
  assert.deepEqual(missing(weighed('זית סורי'), weighed('זית סורי/מרוקאי במשק')), { ok: true });
  assert.deepEqual(missing(weighed('זית סורי שבור'), weighed('זית סורי/מרוקאי במשק')), { ok: true, caveats: ['other-kind'], assumed: true, confirmOnly: true });
  assert.equal(missing(weighed('זית מרוקאי'), weighed('זית מבוקע/חרוזית/יוו')).reason, 'variant');
  assert.equal(missing(weighed('זית מרוקאי'), weighed('זית שחור ענק')).reason, 'variant');
});

// --- disposable cups: hot paper / carton, cold plastic, diamond, decorative, espresso ---------------------------

test('disposable-cups: carton and paper are the hot cup, plastic the cold one; espresso, diamond and decorative cups apart', () => {
  kinds('disposable-cups', [
    ['כוסות קרטון 50 10O', 'hot'], ['כוסות קרטון הנמל 50 יח', 'hot'], ['כוסות שתיה חמה 10 OZ שמאי 50 יח', 'hot'], ["כוס חם 12 אוז 40 יח' בסט וליו", 'hot'],
    ['כוסות נייר b8 פאלאס (50)', 'hot'], ['כוסות 8BOZ לשתייה חמ', 'hot'], ['כוסות חד פעמי לשתיה חמה', 'hot'], ['טאצ\' כוס כשל"פ קרטון 12 אוז', 'hot'],
    ['כוסות פלסטיק 180 מ"ל 100', 'cold'], ['כוס שתייה קרה (100 יח\')', 'cold'], ['150כוסות חד"פ 200מ', 'cold'], ['40כוסות שקופות 10OZפט', 'cold'],
    ['כוסות פלסטיק "יהלום" 250 מ"ל סימפלי אלגנט', 'diamond'], ['כוס יהלום 50 יחידות', 'diamond'], ['כוס אלגנט 12OZ שקוף10יח', 'elegant'],
    ['כוס קריסטל בלו שיין', 'elegant'], ['כוס שמפניה 5 אונז` 12 יח` הנמל', 'stemware'], ['כוסות יין על רגל ח"פ', 'stemware'],
    ['כוסות אספרסו 40 יח\' רמי לוי', 'espresso'], ['כוסות 4OZ לשתייה חמה', 'espresso'], ['כוסות שתיה חמה 2.5 OZ שמאי 50 יח', 'espresso'],
    ['כוסות נייר oz16 פאלאס( 40יח)', 'hot'], ['מעמד מתקן לכוסות ח"פ', 'not-cup'],
  ]);
  const cup = (name, n) => pack('disposable-cups', 'ניקיון וטואלטיקה', name, units(n));
  const carton = cup('כוסות קרטון הנמל 50 יח', 50);
  assert.equal(missing(carton, cup('כוס שתייה קרה (100 יח\')', 50)).reason, 'variant');
  assert.equal(missing(carton, cup('כוס יהלום 50 יחידות', 50)).reason, 'variant');
  assert.equal(missing(carton, cup('50כוסות נייר אספרסו 100מ', 50)).reason, 'variant');
  // before: an unmarked carton cup refused every cup that said "שתיה חמה"
  assert.deepEqual(missing(carton, cup('כוסות שתיה חמה 40 יח', 40)), { ok: true });
  assert.deepEqual(missing(carton, cup('כוסות נייר b8 פאלאס (50)', 50)), { ok: true });
});

// --- diet: sugar-free ----------------------------------------------------------------------------------------------

test('diet.sugar-free reads "בלי (תוספת) סוכר", "דל קלוריות" and Pepsi Max', () => {
  const sugarFree = (name) => dietSignature(name, r).includes('sugar-free');
  for (const name of ['תירס מהשדה בלי תוספת סוכר יכין 550 גרם', 'שימורי תירס מתוק בלי סוכר בונדואל 300 גר', 'ספרייט לימון- ליים דל קלוריות 1.5 ליטר',
    'פפסי מקס 1.5 ליטר', 'ספרייט זירו 1.5 ליטר', 'סוגת גרעיני תירס מתוק ללא תוספת סוכר 340 גרם']) assert.ok(sugarFree(name), name);
  // near-misses: "בלי סוכריות" is a candy name, and Max is a brand word elsewhere
  for (const name of ['גלי בלי סוכריות מיקס פירות 70 גרם', 'מקס ברנר טבלת שוקולד חלב ואגוזי לוז 90 ג', "תפוצ'יפס מקס בטעם מייפל חריף 160 גרם",
    'ספרייט 1.5 ליטר', 'קוקה קולה 1 ליטר', 'משחת שיניים משפחתי אלמקס 100 מ"ל']) assert.ok(!sugarFree(name), name);
  const litre = { value: 1500, unit: 'ml', count: 1 };
  const zero = pack('soda-lemon-lime', 'משקאות', 'ספרייט לימון- ליים דל קלוריות 1.5 ליטר', litre, { brand: 'ספרייט' });
  // the audit's line: sugared Sprite was offered for Sprite Zero as "another flavour of the same brand"
  assert.equal(missing(zero, pack('soda-lemon-lime', 'משקאות', 'ספרייט 1.5 ליטר', litre, { brand: 'ספרייט' })).reason, 'diet');
  const coke = pack('cola', 'משקאות', 'קוקה קולה 1.5 ליטר', litre);
  assert.equal(missing(coke, pack('cola', 'משקאות', 'פפסי מקס 1.5 ליטר', litre)).reason, 'diet');
  const corn = pack('corn-canned', 'שימורים', 'סוגת גרעיני תירס מתוק ללא תוספת סוכר 340 גרם', g(340));
  assert.notEqual(missing(corn, pack('corn-canned', 'שימורים', 'גרעיני תירס מתוק בלי תוספת סוכר', g(340))).reason, 'diet');
});
