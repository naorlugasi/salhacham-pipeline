/**
 * Product categories for the UI (15 fixed categories, docs/PIPELINE-CONTRACT.md §2.1: the ten of 20.9 plus
 * תינוקות, בעלי חיים and בית וכלים opened 23.9 morning because every chain shelves those groups in departments
 * of their own, plus טיפוח ויופי and פארם ותוספים opened 23.9 later the same day out of the כללי cluster
 * analysis - see docs/CATEGORIES.md).
 *
 * The price files carry NO category at all, so this is ours. Three signals, in order:
 *   1. the product's own reviewed label (config/categories/labels.json, docs/CATEGORIES.md);
 *   2. the product's concept (config/concepts/*.json) - every concept declares its category;
 *   3. keyword rules on the name (first matching rule wins, produce last: fruit words are also flavours).
 * 2 and 3 only ever decide for a product that appeared after the review - a GTIN new to today's price files.
 */
import { conceptById, typeWords } from './concepts.js';
import { normalizeText } from './matching.js';
import { categoryLabel } from './categoryLabels.js';
import { readFileSync as readGuardsFile } from 'node:fs';
import { compileDepartmentGuards } from './productChecks.js';

/** The words that contradict a department (config/categories/department-guards.json, 29.9): one vocabulary, read
 * both here - a keyword rule whose department the name contradicts is skipped, so the next rule gets its say - and
 * by productChecks' department-contradiction check, which catches whatever still gets through. A false positive
 * is fixed in the JSON, not here. */
const DEPARTMENT_GUARDS = compileDepartmentGuards(JSON.parse(readGuardsFile(new URL('../../config/categories/department-guards.json', import.meta.url), 'utf8')));

/** Category rules: first matching keyword wins (order matters). Produce is last on purpose: fruit and vegetable
 * words are also flavours ("יוגורט תות", "אקונומיקה בריח לימון"), so a product-type word must get the first say. */
// 23.9 (later same day): two more departments opened for the catch-all cluster analysis - טיפוח ויופי
// (what a person puts on themselves to look a certain way: perfume, makeup, nail products, hair colour and
// styling, face/body skincare, contact lenses) and פארם ותוספים (vitamins, supplements, OTC remedies,
// plasters/bandages, home medical devices, reading glasses). Shampoo/soap/toothpaste/deodorant/razors/
// diapers/feminine hygiene/detergents/disposables stay in ניקיון וטואלטיקה on purpose - a shopper buying
// shampoo is restocking, not treating themselves. CATEGORIES is now 15.
export const CATEGORIES = ['ירקות ופירות', 'בשר ועוף', 'חלב וביצים', 'מאפים ולחם', 'חטיפים וממתקים', 'משקאות', 'שימורים', 'ניקיון וטואלטיקה', 'מעדנייה', 'תינוקות', 'בעלי חיים', 'בית וכלים', 'טיפוח ויופי', 'פארם ותוספים', 'פיצוחים ופירות יבשים', 'טבעוני', 'כללי'];

/** Departments whose products are literally something a person eats or drinks - the food/non-food guard
 * (scripts/build-products.mjs conceptForCategory, docs/CONCEPTS.md §12): a concept whose OWN category is
 * food must not stay on a product shelved in a non-food department, and a concept whose own category is
 * non-food must not stay on a food product. This is what catches a hair-dye shade named "דבש" (honey) or
 * "קינמון" (cinnamon), or a hand cream named "שמן זית" (olive oil) - the concept is real, the product just
 * isn't that food.
 *
 * NOT תינוקות: baby FORMULA is food, but the תינוקות department is diapers, wipes, bottles and formula
 * together, and this guard only has one department-wide answer per department - there is no per-product
 * split here. Marking the whole department "food" would let a food concept survive on a diaper or a wipe
 * (the actual bug this guard exists to catch, same shape as the cosmetics cases); marking it "non-food"
 * only costs the rarer case of formula itself carrying a food concept, which today has no shared concept
 * with the adult food lines this guard protects anyway. So תינוקות is treated as non-food.
 *
 * NOT בעלי חיים: pet food is not human food, and pet-food concepts (docs/CONCEPTS.md) are their own concepts,
 * never the human-food ones this guard is about. */
export const FOOD_CATEGORIES = new Set(['ירקות ופירות', 'בשר ועוף', 'חלב וביצים', 'מאפים ולחם', 'חטיפים וממתקים', 'משקאות', 'שימורים', 'מעדנייה', 'פיצוחים ופירות יבשים', 'טבעוני']);

/** Stable ascii slug per department, for filenames/URLs a consumer can rely on (data/products/<slug>.json,
 * docs/PIPELINE-CONTRACT.md §2.1.1). Written next to CATEGORIES on purpose - a 14th department added there
 * without an entry here would fall through to `OTHER_SLUG` instead of getting its own file, so a slug must
 * be assigned in the same edit that adds the department. Never transliterate a slug on the fly: it has to
 * stay the same string release over release, since a consumer may cache "data/products/<slug>.json" by name. */
// The ids are the cartBackend's CATEGORY_ORDER (src/catalog/categories.ts), not ours: they are public
// in its API and the frontend persists them in saved filters and URLs, so renaming one there would void
// a saved filter silently instead of failing. Aligned 23.9 while nothing read the shards yet.
export const DEPARTMENT_SLUGS = {
  'ירקות ופירות': 'produce',
  'בשר ועוף': 'meat',
  'חלב וביצים': 'dairy',
  'מאפים ולחם': 'bread',
  'חטיפים וממתקים': 'snacks',
  'משקאות': 'drinks',
  'שימורים': 'pantry',
  'ניקיון וטואלטיקה': 'household',
  'מעדנייה': 'deli',
  'תינוקות': 'baby',
  'בעלי חיים': 'pets',
  'בית וכלים': 'home',
  'טיפוח ויופי': 'beauty',
  'פארם ותוספים': 'pharmacy',
  'פיצוחים ופירות יבשים': 'nuts',
  'טבעוני': 'vegan',
  'כללי': 'general',
};
/** A product whose `category` is missing or not one of CATEGORIES (a data bug - categorize() itself always
 * returns one of the 15, falling back to 'כללי') lands in this shard instead of being dropped.
 * Note this id is OURS alone: the cartBackend has no 'other' and transliterates an unknown department
 * into `cat-<something>` instead, so the same product would shard here and surface there under a
 * different id. Harmless while every department we emit is in both maps; it is the one case the two
 * id systems are still not aligned on, and the reason a published `departmentId` is raised in §6. */
export const OTHER_DEPARTMENT_SLUG = 'other';
export const OTHER_DEPARTMENT_NAME = 'אחר';
/** The department slug for a product's category, `OTHER_DEPARTMENT_SLUG` for anything not in CATEGORIES. */
export const departmentSlug = (category) => DEPARTMENT_SLUGS[category] ?? OTHER_DEPARTMENT_SLUG;

// A keyword written bare matches as a *substring* of any other Hebrew word that starts the same way - and most
// of our keywords are deliberately truncated stems so they still match plurals/construct forms ("עגבני" must
// still catch "עגבניות", "נקניק" must still catch "נקניקיות"). So the one boundary that's always safe to require
// is at the START of the match: the character right before it must not be a Hebrew letter. That alone fixes every
// bug where a keyword sits *inside* another word - "יין" inside "אלקליין" (batteries), "טופי" inside "שטופים"
// (washed), "חלבה" inside "מחלבה" (creamery), "טישו" inside "ארטישוק" (artichoke) - without breaking the
// deliberate prefixes above (which have nothing before them to block).
// A handful of short/complete keywords are ALSO a prefix of an unrelated longer word ("דג" fish → "דגני" cereal,
// "בקר" cattle → "בקרדי" Bacardi, "קשיו" cashew → "קשיות" straws, "לק" nail polish → "לקט" mix, "גיל" the Tnuva
// yogurt brand → "גילוח" shaving). Those get an explicit end lookahead inline, same idea as the trailing space
// some of these keywords already used ("מרק ", "פול ", "נר ", "סלט ") - written as a lookahead instead of a
// literal space so it also matches at the end of a (possibly truncated) name.
const HEB = '\\u05d0-\\u05ea';
const NOT_HEB_AHEAD = `(?![${HEB}])`;
// Hebrew glues its one-letter prefixes onto the word (ל+מדיח = "למדיח", ב+חומץ = "בחומץ", ה+לחם = "הלחם"),
// so requiring "nothing but a non-letter before the keyword" loses every prefixed form. The boundary therefore
// accepts either the start of a word or exactly one prefix letter (בהוכלמש) that itself starts a word.
const START = `(?:(?<![${HEB}])|(?<=(?<![${HEB}])[\u05d1\u05d4\u05d5\u05db\u05dc\u05de\u05e9]))`;
function wordRule(category, source, exclude = null) {
  return [category, new RegExp(`${START}(?:${source})`), exclude];
}

// ---------------------------------------------------------------------------
// Cross-cutting signals. A Hebrew product name is a bag of words with no grammar - brand, flavour, size and
// packaging all sit side by side - so most mistakes come from a word that belongs to the *flavour* or the
// *ingredient* stealing the department. These four guards are what stops that, and they are applied both to
// the keyword rules below and to a concept that matched the same way.

// Toiletry/cleaning/laundry context that steals a food word used as an ingredient or a scent:
// "קרם ידיים מועשר בשמן" (hand cream, not oil), "אבקת טלק" (talc, not a food powder), "מרכך כביסה...תמצית
// שיבולת שועל" (oat-scented softener), "קרפור מלח למדיח כלים" (dishwasher salt). The Dove line is spelled out
// in full ("דאב סטיק", "דאו' ספריי") on purpose: bare "דאו"/"סטיק" also sit inside "דאווט" (a rice brand)
// and "סטיקס" (a snack), and a guard that fires on those throws real food out of its department.
const NON_FOOD_SIGNAL = /מדיח|כביסה|מייבש|מבשם|מרכך|דאודורנט|דאב סטיק|דאב ספריי|דאב רול|דאו'|רחצה|תחליב|גילוח|לשיער|שיער|לעור|קרם ידיים|קרם גוף|קרם פנים|קרם לחות|תמרוק|בושם|רול און|חוחובה|לפנים|איפור|טלק|ניקוי|מסכ(ה|ת)|הברקה|בניחוח/;

// A name that opens by declaring itself a snack beats a meat/dairy/bakery word inside it: "חטיפי עוף" is a
// chicken-*flavoured* puff, "חטיף חיטה בטעם שווארמה" is not lamb, "חטיפי פיצה גבינה" is not cheese.
// "צ'יפס"/"ציפס" joined 25.9 (ops/taxonomy/snacks.md, ~54 products): a potato-chip bag flavoured
// "סטייק"/"עוף"/"כנפיים" is a snack, not a meat cut - the same shape as חטיף above, just missing the word
// itself. "תפוצ'יפס" is already covered by the bare "צ'יפס" it ends in. Guarded with `(?<!שוקו)` because
// "שוקוציפס"/"שוקוצ'יפס" (choc-chips, an ingredient in a cake or cookie dough - "עוגה בטעם שוקולד עם
// שוקוצ'יפס", "בצק עוגיות שוקוציפס") ends in the same letters as the chip word: measured against the real
// catalog (25.9), the unguarded version pulled real bakery products out of מאפים ולחם.
const SNACK_SELF_DECLARE = /חטיפ|חטיף|צ'יטוס|ציטוס|דוריטוס|ביסלי|במבה|(?<!שוקו)צ'?יפס/;

// Disposables are named after the food they are meant to hold, and they are NOT that food: "קעריות מרק" are
// soup bowls, "לפתניה"/"ליפתניות" are compote cups, "גביע גלידה" can be an empty cone sleeve, "צלחות מנה
// עיקרית" are dinner plates (docs/CATEGORIES.md, "הכרעות שחוזרות").
const DISPOSABLE_SIGNAL = /חד ?פעמי|חד"פ|קעריות|צלחות|מזלגות|כפיות חד|כפות חד|סכו"?ם|קשיות|קשים|מפיות|ליפתני|לפתני|תבניות/;

// A dry mix is a pantry item, never the thing it makes: "אבקת פודינג"/"אבקה להכנת ג'לי" is not a dairy dessert,
// "תערובת לאפיית עוגה" is not a cake, "אבקת מרק" is not soup (docs/CATEGORIES.md).
const POWDER_MIX = /אבקה|אבקת|להכנת|תערובת|אינסטנ|מיידי|תמצית|שקיקי/;

// Baby-scented household products stay household: laundry, floor and air care, general-purpose and toilet
// wipes, make-up wipes, toothpaste; adult diapers are not the baby aisle either.
const BABY_NOT = /כביסה|כבי$|לבגדי|פרסיל|מקסימה|בדין|כביסכל|TNX|תינוקלין|רצפ|מבשם|כתמים|ניקוי|מדיח|מייבש|טואלט|איפור|שעווה|שיניים|סבון ידיים|בדים|משטחים|למבוגרים|מים חמים|פותחן|דאודורנט/;

const RAW_MEAT = /טרי|נא |קפוא|שלם|פרוס|נתח|טחון|שניצל|חזה|שוק|כרעיים|כנפיים|צלעות|אנטריקוט|סטייק|פילה/;

// A name that OPENS with the vessel or the small appliance is dishware/an appliance, not the drink it holds
// or brews - "גביע יין", "כוס בירה", "פותחן יין", "מכונת קפה/אספרסו/קוביות קרח" (25.9, ops/taxonomy/
// drinks.md: 66 glasses/bar-tools + 12 appliances measured in משקאות). Anchored to the start of the name (a
// leading count like "24גביעי..." still counts, word-start only) so a real drink sold "בכוס"/"במיץ" mid-name
// is untouched. Shared by rule 3/משקאות's own exclude below and by a drinks-category CONCEPT with no vessel
// guard of its own ("beer": `all: ["בירה"]`, no material/vessel `none` - "כוס בירה" is a beer glass, not
// beer).
const VESSEL_OPENER = /^\d*\s*(?:כוס|כוסות|כוסית|כוסיות|גביע|גביעי|דקנטר|פותחן|מכונת)/;

// "ברי" (rule 6, dairy) is also the standard Hebrew transliteration of the English loanword "berry", not
// only the cheese - measured against the real catalog (24.9): a berry-flavoured kids' mouthwash, a dish
// polish, a cigarette pack, goji berries, a berry fruit drink/candy, a scented mousse, and a bread merely
// styled "in a Brie manner" all carried no other dairy word and would otherwise land in חלב וביצים. None of
// them collide with a real Brie/Gouda name, so a short measured list is safer than widening the guard.
const BERRY_NOT_BRIE = /ליסטרין|משחת כלים|וינסטון|גוג.?י ?ברי|פרוט ?ברי|קצף ברי|וורי ברי|בסגנון ברי/;

export const CATEGORY_RULES = [
  // 0. The two aisles every chain keeps apart (23.9): pet food and the baby aisle. Before the toiletries rule,
  //    because "שמפו לתינוק" and "מגבונים לתינוק" carry toiletry words - but baby-scented laundry, floor and air
  //    products are still cleaning products, and cotton buds are only baby items when the name says so.
  wordRule('בעלי חיים',
    `לחתול|לחתולים|חתולים|לכלב|לכלבים|כלבים|פריסקיז|פנסי פיסט|פרמיו(?!ם)|דוגלי|בונזו|פדיגרי|וויסקס|רויאל קנין|פרו ?פלאן|לבעלי חיים|חול מתגבש|מזון יבש`,
    (name) => /המחייך|לשונות חתול/.test(name)),
  wordRule('תינוקות',
    `לתינוק|תינוקות|תינוק${NOT_HEB_AHEAD}|לפעוט|פעוטות|מטרנה|סימילאק|נוטרילון|תמ"ל|תרכובת מזון|גרבר|חטיפטף|פרינוק|פריפלצת|האגיס|פמפרס|בייביסיטר|במבינו|טיטולים|חיתול|החתלה|מוצץ|נשכנ|כוס הפלא|קערת האכלה|ג'ונסונס|קמיל בלו|טלק${NOT_HEB_AHEAD}|ניו ?בורן|בקבוק לתינוק|בקבוק לגדולים|כפי(?:ות|ת) ?(?:סיליקונ?|האכלה)|בייבי(?! בל)`,
    (name) => BABY_NOT.test(name)),
  // 1. טיפוח ויופי (23.9, second department opened the same day): what a person puts on themselves to look a
  //    certain way, not what cleans the house or the body. Before the toiletries rule on purpose - "עפרון גבות",
  //    "סרום", "גלוס", "טונר" etc. are also toiletry-adjacent words that rule 2 still lists (harmless overlap,
  //    first match wins so this rule claims them). Shampoo/soap/toothpaste/deodorant/razors/diapers/feminine
  //    hygiene/detergents/disposables are deliberately NOT here - "shampoo stays with soap" (decision 23.9):
  //    a shopper buying shampoo is restocking, not treating themselves.
  wordRule('טיפוח ויופי',
    `בושם|תמרוק|או דה פרפיו|או דה טואלט|או דה קלון|אדפ${NOT_HEB_AHEAD}|אדט${NOT_HEB_AHEAD}|` +
    // 3.10: the chains abbreviate eau de parfum/toilette with dots - "GUCCI GUILTY א.ד.פ 90 מ", "LEGEND א.ד.ט
    // לגבר100" - and the embedding review found 243 perfumes in כללי and ניקיון because no rule read that form.
    `א\\.?ד\\.?[פט]${NOT_HEB_AHEAD}|edp${NOT_HEB_AHEAD}|edt${NOT_HEB_AHEAD}|eau de|יוניסקס ?\\d|אציטון|` +
    `איפור|מייקאפ|מייק אפ|שפתון|ליפסטיק|גלוס${NOT_HEB_AHEAD}|מסקרה|קונסילר|פודרה|צללית|פלטת צלליות|` +
    `קונטור|ברונזר|היילייטר|פריימר|אייליינר|איילנר|איילינר|עפרון עיניים|עיפרון עיניים|עפרון גבות|עפרון שפתיים|` +
    `לק${NOT_HEB_AHEAD}|אצטון|` +
    `צבע שיער|צבע לשיער|מעצב גבות|עיצוב שיער|קרטין|החלקת שיער|גלייז|לתלתלים|לתלתול|` +
    `קרם פנים|קרם גוף|קרם ידיים|קרם יום|קרם לילה|קרם עיניים|קרם אנטי|קרם לחות|קרם הגנה|סרום|טונר${NOT_HEB_AHEAD}|מסכ(?:ה|ת)|תחליב|לשפתיים|` +
    `עדשות מגע|עדשות צבעוניות|עדשות${NOT_HEB_AHEAD}|` +
    // 25.9 (household-department round, ops/taxonomy/): a bare "ג'ל"/"סבון" is a ניקיון וטואלטיקה keyword
    // (rule 2, right below) and wins the race for a cosmetic gel/soap that carries no other beauty word -
    // "גל גבות" (brow gel), "ג'ל ניקוי פנים"/"גל ניקוי לעור" (a face wash, sharing the phrase "ג'ל ניקוי"
    // with a real toilet-bowl cleaner) and "סבון פנים" (facial soap). Narrow two/three-word phrases only,
    // measured against the real catalog (25.9) - a bare "ניקוי" or "לעור" alone also matches laundry/fabric-
    // softener names ("ג'ל כביסה לעור רגיש", "מרכך כביסה...לעור רגיש") and would wrongly pull those here.
    `ג'?ל גבות|ניקוי פנים|ניקוי לעור|סבון פנים|` +
    // Treatment/body oils named by what they ARE, not a cooking ingredient - "שמן ארגן"/"קוקוס"/"אבוקדו" as a
    // bare cooking-oil word is guarded by the shopper-restocking exclude below when it is really shampoo,
    // conditioner or a bath product mentioning the oil as an ingredient.
    // "ארגן" (argan) stays bare - unlike ארומטי/אתרי/טיפולי/עיסוי below, which also show up on laundry/
    // air-care products ("כביסכל...ארומטי", "מבשם בדים...ארומטי") and need the "שמן " prefix to stay
    // narrow, "ארגן" never collided with a cleaning product in the real catalog (25.9) - every hit is a
    // hair/skin item, so the bare word also catches "מועשר בארגן"/"קרם עיצוב ארגן" the "שמן ארגן" phrase
    // alone would miss.
    `ארגן${NOT_HEB_AHEAD}|שמן ארומטי|שמן אתרי|שמן טיפולי|שמן עיסוי|שמן לשיזוף|` +
    // כפפות אלוורה (aloe treatment gloves) vs bare "כפפות" (rule 2's cleaning/disposable-glove keyword) -
    // a skincare product, not cleaning equipment (ops/taxonomy/beauty.md, ops/taxonomy/household.md).
    `כפפות אלוורה|` +
    // "חלב גוף" (self-tanning body milk) and "מי פנים" (facial toner/micellar water, "חלב ומי פנים
    // בתכשיר") open with the same word as real dairy but are cosmetics - before rule 9/חלב וביצים on
    // purpose, the same reasoning as this rule's own placement ahead of rule 2 (25.9, ops/taxonomy/
    // dairy-eggs.md traps 1 & 2).
    `חלב גוף|מי פנים`,
    // "Shampoo stays with soap" (rule 1's own decision, above) - a name that is really a shampoo/conditioner/
    // bath-gel/floor-polish product mentioning one of this rule's new words as an ingredient must still lose
    // to ניקיון וטואלטיקה (or stay housewares for floor polish): "שמפו רימונים ושמן ארגן", "תחליב רחצה שמן
    // ארגן", "פוליויקס פרקט בתוספת שמן ארגן" (floor polish - beauty.md's own "not a misroute" example).
    (name) => /שמפו|מרכך|תחליב רחצה|ג'?ל רחצה|רחצה|פוליויקס|פרקט|מנקה/.test(name) ||
      // 27.11: a plate set called "גלוס" (glaze) is tableware, not make-up: the gloss word needs no help from a plate name.
      /צלחות|צלחת(?![א-ת])/.test(name)),
  // 2. Not food at all otherwise. First among the "not food" rules that are still toiletries, because a
  //    cleaning or cosmetic product carries food words freely ("סבון בניחוח לימון", "מרכך כביסה שיבולת
  //    שועל") while food never carries cleaning words.
  wordRule('ניקיון וטואלטיקה',
    `אקונומיקה|כלור|סנו${NOT_HEB_AHEAD}|סנובון|בדין|וניש|פרסיל|אריאל|אסטוניש|ברזלית|ג'?ל${NOT_HEB_AHEAD}|ג'ל |ג'ילט|אינטואישן|או דה קלון|אטמי אוזניים|מקלות אוזניים|צמרוני|פחמים|פחם${NOT_HEB_AHEAD}|שיפודי|מדליק פחמים|נוזל להדלקת|דלי${NOT_HEB_AHEAD}|דליים|יעה|מגב${NOT_HEB_AHEAD}|כף אשפה|פומפה|מקל מחוזק|מקל עץ|סטנסיל|תבנ|תב\\.|דאו(?!ו)|דאב${NOT_HEB_AHEAD}|וזלין|רצפה|רצפות|מסכ(?:ה|ת)|מיקרופייבר|מקרופיבר|קרצוף|ספוגית|מפות|מפת|מפה${NOT_HEB_AHEAD}|שקיות(?! ?(תה|קפה))|שקית(?! ?(תה|קפה))|3 ?ב ?1|לגבר${NOT_HEB_AHEAD}|אג'קס|ג'אוול|כביסה|מדיח|נוזל כלים|לכלים|ניקוי|מנקה|מטהר|קוטל|חרקים|ספוג|סקוטש|מטלית|מטליות|מגב${NOT_HEB_AHEAD}|מגבונ|נייר טואלט|טואלט|נייר סופג|מגבות נייר|טישו|ממחט|סבון|שמפו|ג'ל רחצה|רחצה|דאודורנט|גילוח|תער${NOT_HEB_AHEAD}|אפטר|משחת שיניים|מברשת שיניים|חוט דנטלי|מי פה|שפתון|לק${NOT_HEB_AHEAD}|אצטון|איפור|קרם ידיים|קרם גוף|קרם פנים|קרם לחות|קרם הגנה|אדפ${NOT_HEB_AHEAD}|אדט${NOT_HEB_AHEAD}|או דה פרפיו|או דה טואלט|טונר${NOT_HEB_AHEAD}|סרום|מסקרה|קונסילר|פודרה|מייקאפ|מייק אפ|גלוס${NOT_HEB_AHEAD}|צללית|לשיער|לשפתיים|שפתיים|גבות|צבע שיער|מעצב גבות|תחליב|בושם|תמרוק|חיתול|טמפון|תחבוש|מגן יומי|פד${NOT_HEB_AHEAD}|פדים|סולל|נר${NOT_HEB_AHEAD}|נרות|נרונים|גפרור|מצית|שקיות אשפה|שקית אשפה|נייר אפייה|נייר כסף|רדיד|ניילון נצמד|אלומיניום|כפפות|חד ?פעמי|חד"פ|קשיות|קשים לשתיה|מפיות|קעריות|צלחות|צלחת${NOT_HEB_AHEAD}|מזלגות|כפיות חד|סכו"?ם|ליפתני|לפתני`,
    (name) => {
      // Steel cutlery and a barbecue grill carry disposable-aisle words (מזלגות, פחמים) but are housewares (rule 9).
      if (/נירוסטה|^מנגל/.test(name)) return true;
      // A real reusable plate (singular צלחת or plural צלחות) names its material - "סט צלחות...זכוכית",
      // "צלחת מלמין..." - and belongs in בית וכלים (rule 9), same idea as the steel-cutlery exclude above.
      // Without this, the disposable-tableware word list below (added 25.9 for the singular form, see
      // ops/taxonomy/household.md #1) would pull a boxed glass or melamine plate set in here too.
      if (/צלח(?:ת|ות)/.test(name) && /זכוכית|פורצלן|פורצלין|קרמיקה|חרסינה|מלמין/.test(name)) return true;
      // A running/sports energy gel ("ג'ל אנרגיה", GU-style sachets) is not a cleaning gel - the bare ג'ל
      // keyword above would otherwise claim it (ops/taxonomy/household.md #3).
      if (/(?:ג['`]?ל|גל)\s?אנרגיה|אנרגיה\s?(?:ג['`]?ל|גל)/.test(name)) return true;
      // "300 גר בשקית"/"200ג בשקית" names how a snack itself is packaged (nuts, seeds, chips), not a
      // disposable-bag product - the bare שקית/שקיות keyword above only means the latter
      // (ops/taxonomy/snacks.md: "שקית is too broad").
      if (/\d\s*(?:גר|גרם|ג)\s*בשקית/.test(name)) return true;
      // "(שקית)" after a herb or a lettuce names its pack, not a bag product: "חסה ערבית (שקית) חסלט" (29.9).
      if (/\(\s*שקית\s*\)/.test(name)) return true;
      // A charcoal-ash rind cheese ("גבינת סנט מור פחם") carries the bare פחם (charcoal) keyword above but
      // is not a charcoal-briquette/cleaning product (25.9, ops/taxonomy/dairy-eggs.md: "פחם" collision).
      if (/פחם/.test(name) && /גבינ/.test(name)) return true;
      return false;
    }),
  // 3. פארם ותוספים (23.9, opened alongside טיפוח ויופי): vitamins, supplements, OTC remedies, plasters and
  //    bandages (moved out of the toiletries rule above - the boundary given for this department explicitly
  //    claims them), home medical devices, reading glasses. Still ahead of משקאות/מעדנייה/פרודוקטים -
  //    a supplement capsule brand must not be read as a drink or a dairy word.
  wordRule('פארם ותוספים',
    `ויטמין|תוסף תזונה|אומגה|מגנזיום|פרוביוטי|משקפי|מד חום|מד לחץ|אינהלציה|ממתיק|כמוסות|אבץ${NOT_HEB_AHEAD}|סולגאר|אלטמן|פלסטר|אגד${NOT_HEB_AHEAD}|תחבושת|בקבוק מים חמים|` +
    // A sports energy gel (25.9, ops/taxonomy/household.md #3) - reaches here only because rule 2's own
    // bare ג'ל is excluded for this exact phrase (see rule 2's exclude above); before rule 3/משקאות so it
    // doesn't fall to that rule's own bare "אנרגיה" keyword instead (an energy gel is not an energy drink).
    `(?:ג['\`]?ל|גל)\\s?אנרגיה|` +
    // Protein/sports-supplement powders (25.9, ops/taxonomy/pantry.md #7, ~30+11 products): "אבקת חלבון"
    // reads as a pantry mix to rule 10/שימורים' own bare "אבקת" keyword otherwise, and "גלוטמין"/"קריאטין"
    // (including as a mix-in drink, "משקה GO קריאטין") are the same supplements-aisle vocabulary.
    `אבקת חלבון|גלוטמין|קריאטין`),
  // 3. Drinks - anything you drink or dilute to drink, coffee and tea included. A milk-based drink is left to
  //    the dairy rule ("שוקו תנובה", "קפה קר בבקבוק"), which is where the shopper looks for it.
  wordRule('משקאות',
    `קולה|קוקה|פפסי|ספרייט|פאנטה|מים${NOT_HEB_AHEAD}|מים מינרל|סודה|מיץ|נקטר(?!ינ)|תרכיז|רכז${NOT_HEB_AHEAD}|סירופ|משקה|בירה|יין${NOT_HEB_AHEAD}|יינות|וודקה|ויסקי|עראק|ערק${NOT_HEB_AHEAD}|ליקר|טקילה|ג'ין${NOT_HEB_AHEAD}|שנדי|תה${NOT_HEB_AHEAD}|חליט|צאי|קפה|אספרסו|קפסול|לימונדה|פריגת|טמפו|יפאורה|נביעות|עין גדי|מי עדן|נסטי|פיוז|אנרגיה|מונסטר|רד בול|פרימור|תפוזינה|סיידר|קרליטו|מאלט|פחית|ספרינג|ווטר|וואטר|ויטמינצ|בריזר|סומרסבי|מוגז|סמוזי|שוופס|` +
    // Alcohol brands/styles not already covered by the words above (23.9, food-tail cleanup): cognac, vermouth,
    // sangria, kvass, aperitif, ouzo, Rioja/Bordeaux estate wines named by château instead of the bare word
    // "יין", and brandy. Kept narrow on purpose - "בורדו" and grape-varietal words (קברנה, מרלו) were tried and
    // rejected: "בורדו" is also a maroon colour name used on clothing/cosmetics, too ambiguous to add bare.
    `קוניאק|וורמוט|סנגריה|סנגרייה|קוואס|אפריטיף|אוזו|שאטו|ריוחה|ברנדי`,
    (name) => {
      if (NON_FOOD_SIGNAL.test(name)) return true;
      if (/מיץ לימון|לימון משומר/.test(name)) return true; // a cooking acid, shelved next to the vinegar
      // a milk drink is a dairy-aisle product (docs/CATEGORIES.md "הכרעות שחוזרות")
      if (/משקה חלב|שוקו|קפה קר|אייס קפה|מילקשייק|חלב(?!ה)|יוגורט|אקטימל|יופלה|מולר|דנונה|אירן|כפיר/.test(name) && !POWDER_MIX.test(name)) return true;
      if (VESSEL_OPENER.test(name)) return true;
      // "ששון הקולה" (sunflower/pumpkin-seed brand) carries "קולה" as a brand-name substring, not the drink -
      // the same class of collision docs/CONCEPTS.md already names for "קולה" inside "גוטוקולה"
      // (ops/taxonomy/snacks.md, 73 products across the brand's whole line).
      if (/ששון הקולה/.test(name)) return true;
      // Canned/preserved produce packed IN juice or syrup ("עגבניות...במיץ עגבניות", "פרוסות אננס בסירופ") is
      // pantry, not a drink - the same shape as TRAPS.md #1 one layer down (ops/taxonomy/drinks.md: 16
      // products). A genuine juice/syrup drink opens with the drink word itself ("מיץ תפוזים"), not the
      // produce noun, so anchoring to the name's own opening word keeps this narrow.
      if (/^(?:עגבני|פרוסות|אננס|משמש|שזיפ)/.test(name) && /מיץ|סירופ/.test(name)) return true;
      return false;
    }),
  // 3b. A meat substitute from plants goes to טבעוני (Naor, 2.10). The three storefronts checked all keep it on a
  //    plant-based shelf of its own and none of them next to the meat: Hazi Hinam in "הצמחוניה" (16 of 18), Rami
  //    Levy "קפוא ומצונן > תחליפי בשר" (15), Yochananof "קפואים > קפוא מן הצומח" (10). The three concepts carry
  //    the department; this rule catches the same shape on a name no concept reads yet - before the deli rule,
  //    which used to take it on מהצומח / צמחוני.
  wordRule('טבעוני',
    `(?:בורגר|המבורגר|שניצל|שניצלונ|נתח|נתחי|נתחונ|קציצ|כדורי בשר|נקניקי|בשר מפורק|בשר טחונ|פרגית)[^ ]* (?:[^ ]+ ){0,4}(?:מהצומח|מן הצומח|צמחוני|טבעוני)`,
    (name) => /לכלב|לחתול|תבלין|אבקת|מרק/.test(name)),
  // 4. The deli counter and the freezer, before raw meat: a sausage or a smoked fish is a deli product even
  //    though its name says meat or fish.
  wordRule('מעדנייה',
    `רביולי|טורטליני|ניוקי|פסטרמה|סלמי|קבנוס|נקניק|מעושן|מעושנת|מעושנים|מעושנות|בעישון|מהצומח|מן הצומח|צמחוני|הרינג|איקרה|קוויאר|טופו|טבעול|סייטן|פלאפל|מטבל|ממולא|מנה מוכנה|ארוחה מוכנה|גיוזה|סושי|קובה|כיסונ|בלינצ|קציצ|שווארמה|רוסטביף|סלט${NOT_HEB_AHEAD}|סלטי|סלטים|אחלה|צבר${NOT_HEB_AHEAD}|שמיר גורמה|מטבוח|במיונז|גוואקמול|סקורדיל|צבר${NOT_HEB_AHEAD}|על האש|פלפלים קלויים|טרי(?:ות|ים)|קפוא|קפואה|קפואים|מוקפא|מוקפאת|סנפרוסט|` +
    // 23.9 food-tail cleanup: another prepared-salad brand (חסלט, alongside צבר/אחלה above - "ברוקולי חסלט" is a
    // seasoned/dressed vegetable, not the plain vegetable), another frozen-vegetable brand ending in the same
    // "-פרוסט" pattern as סנפרוסט, and cooked/frozen shrimp (always sold prepared or frozen in this catalog,
    // never live).
    // 29.9: חסלט left this list - the chains shelve every one of its products as fresh produce (Yochananof "פירות
    // וירקות > ירקות > פטריות ירקות ולקטים בקירור", Hatzi Hinam "ירקות ארוזים ולקטים"), its cut coleslaw included.
    `טבעפרוסט|שרימפס`,
    (name) => {
      // 29.9: smoked fish in oil, a can or a jar is canned goods, not the deli counter ("שפרוטים מעושנים בשמן").
      if (/(מעושנ|בעישון)/.test(name) && /שימור|בשמן|בזכוכית|קופס|צנצנת/.test(name)) return true;
      // "בוטן רביולי" is a coated-peanut snack, not ravioli.
      if (/רביולי/.test(name) && /בוטן|בוטנים/.test(name)) return true; // raw name: the final letter is written
      if (DISPOSABLE_SIGNAL.test(name) || /רוטב|קרוטונ|תיבול|מיונז לסלט/.test(name)) return true;
      if (/בצק|בורקס|פיצה|מאפה|לחם|לחמני|קרואסון|עוג[הת]|מלאווח|ג'חנון/.test(name)) return true; // frozen dough is bakery
      if (/גלידה|שלגונ|ארטיק|קרמבו|קרחון/.test(name)) return true; // ice cream is a sweet
      // frozen *raw* meat or fish stays in its own department; only the fried/ready forms are deli
      if (/עוף|בשר|דג${NOT_HEB_AHEAD}|דגים|סלמון|שניצל|קבב|המבורגר|אנטריקוט|כרעיים|חזה/.test(name)
        && !/מטוגן|נאגטס|מוכן|קריספי|אצבעות/.test(name) && !/נקניק|פסטרמה|סלמי|קבנוס|מעושן/.test(name)) return true;
      return false;
    }),
  // 5. Raw meat, poultry and fish.
  wordRule('בשר ועוף',
    `עוף|הודו|בקר${NOT_HEB_AHEAD}|בשר|כבש|טלה|שניצל|קבב|המבורגר|סטייק|אנטריקוט|צלעות|כרעיים|שוקיים|כנפיים|פרגית|נתחי|כבד${NOT_HEB_AHEAD}|דג${NOT_HEB_AHEAD}|דגים|סלמון|אמנון|בורי|דניס|לברק|נסיכה|פילה|טחון`,
    (name) => {
      if (SNACK_SELF_DECLARE.test(name)) return true;
      if (/מרק|נודלס|איטריות|תיבול|תבול|דגש טעם|נמס בכוס|רוטב/.test(name)) return true; // the meat word is the flavour
      // 29.9 (meat sweep, 178 of 1,360 were not raw): a spice for it, a noodle flavoured like it, a broth, a coating, a dish
      if (/תבלין|אטריות|דושירק|ראמן|פאד תאי|פירה|ציר |ציפוי ל|בלינצ|כיסונ|פלמני|כבוש|טבעוני/.test(name)) return true;
      if (/טונה|סרדינ|שימור/.test(name)) return true; // canned fish is pantry
      // An explicit cheese name/brand beats a meat word riding along as a flavour mix-in - "גבינת פילדלפיה
      // 27%...עם סלמון" is a salmon-flavoured cream cheese, not a fish cut; "קממבר בקר", "גאודה...פטריות
      // כמהין" (unconditional, unlike the strongMeatWord-gated check below: "סלמון"/"בקר" themselves are
      // strong meat words here, so that check alone never fires for these names) (25.9, ops/taxonomy/
      // dairy-eggs.md).
      if (/גבינת|פילדלפיה|קממבר|גורגונזולה|גאודה/.test(name)) return true;
      const strongMeatWord = /עוף|בשר|שניצל|קבב|המבורגר|סטייק|אנטריקוט|צלעות|כרעיים|שוקיים|כנפיים|פרגית|נתחי|כבד|דג|סלמון|פילה/.test(name);
      if (!strongMeatWord && /גבינ|יוגורט|חלב(?!ה)|חלומי|קממבר/.test(name)) return true; // "מחלב בקר" is cheese
      if (!strongMeatWord && /טחון/.test(name) && !/בקר|כבש/.test(name)) return true; // ground spice/coffee
      if (/נאגטס|מטוגן|מוכן|ארוחה/.test(name) && !RAW_MEAT.test(name)) return true; // fried-and-frozen is deli
      return false;
    }),
  // 6. The dairy fridge, including plant milks and the ready-to-eat desserts - but never a dry mix.
  // 30.9 (Naor: "גבינה טבעונית לטבעוני"): a vegan cheese has its own department, as the chains shelve it - Hatzi
  // Hinam "הצמחוניה > תחליפי גבינה", Yochananof "אורגני ובריאות > טבעוני ואורגני". The vegan-cheese concept carries it
  // there; this rule is for a vegan cheese no concept claimed, ahead of the dairy rule that would read the cheese word.
  wordRule('טבעוני',
    `(?:גבינ|צהובה|מוצרלה|צ'?דר|פטה|קממבר|פרמז'?ן|גאודה|ריקוטה|לאבנה)[^ ]* (?:[^ ]+ ){0,3}טבעונ|טבעונית (?:בסגנון|בטעם)|ויולייף|ויולייפ|תחליף גבינה`),
  wordRule('חלב וביצים',
    `חלב(?!ה)|גבינ|קוטג|יוגורט|יוגרט|שמנת|חמאה|מרגרינה|ביצים|אשל|גיל${NOT_HEB_AHEAD}|מעדן|פודינג|מילקי|דנונה|יופלה|אקטימל|קפיר|מוצרלה|צהובה|עמק${NOT_HEB_AHEAD}|גלבוע|טל העמק|פטה${NOT_HEB_AHEAD}|בולגרית|צפתית|לאבנה|מסקרפונה|ריקוטה|שוקו|אלפרו|גמדים|סימפוניה|דניאלה|מולר|פרופ|נפוליאון|פרילי|יטבתה|קצפת|` +
    // 23.9 food-tail cleanup: cheese sold under its type name rather than the generic word "גבינה" - the
    // product IS the cheese, the name just never spells out "cheese". "צדר" (cheddar) was tried and rejected:
    // it also names a flavour on a snack cracker ("שברי פרצל בטעם...צדר"), too small a cluster (2 rows) to
    // justify a dedicated exclude guard.
    // 24.9 (mushroom family review): two more cheese type-names, found the same way ("ברי עם פטריות", "גאודה
    // הולנדית פטריות כמהין" carried the mushroom concept instead of falling here, because neither spells out
    // "גבינה" either). "ברי" needs its own hard word-start guard (`(?<![${HEB}])`, not the shared `wordRule`
    // START that also accepts one glued-on prefix letter) because "שברי" ("shards/crumbs of", e.g. "שברי
    // פרצל" pretzel crumbs above) reads its own "ש" as that legitimate glued prefix + "ברי" otherwise -
    // the exact trap this file already documents for other bare stems (§8 in docs/CONCEPTS.md). "גאודה" has
    // no such collision (not a prefix of any other real Hebrew word here) and stays bare like its siblings.
    `קממבר|גורגונזולה|פילדלפיה|גאודה|(?<![${HEB}])ברי${NOT_HEB_AHEAD}`,
    (name) => {
      // "חלב גוף" (self-tanning body milk) and "חלב ומי פנים" (a facial milk cleanser) open with the same
      // word as real dairy but are cosmetics (25.9, ops/taxonomy/dairy-eggs.md traps 1 & 2) - "מי פנים" alone
      // (no "חלב") is the same facial-toner product line, so it is guarded here too.
      if (/חלב גוף|מי פנים/.test(name)) return true;
      if (SNACK_SELF_DECLARE.test(name)) return true;
      if (POWDER_MIX.test(name)) return true; // "אסם פודינג אינסטנט", "אבקת מעדן" - a pantry mix
      if (BERRY_NOT_BRIE.test(name)) return true; // "ברי" the flavour, not the cheese (see BERRY_NOT_BRIE)
      // "שוקולד חלב", "בפלות...קרם חלבי", "עוגיות שוקוצ'יפס": the milk word is an ingredient of a sweet.
      // Only a word that names an actual dairy product keeps it here. "שוק דובאי" (25.9, ops/taxonomy/
      // dairy-eggs.md) is the same shape one truncation further - a chain writes "שוק" for "שוקולד" on
      // this brand's Dubai-chocolate bars ("שוק דובאי חלב במילוי...כנאפה"), which the bare "שוקולד" word
      // above never catches.
      if (/שוקולד|שוק דובאי|ופל|וופל|בפלות|אפיפיות|ביסקוויט|עוגי|בונבונ|חלווה|חלבה|בראוני|טופי|סוכריות|מסטיק|קרמבו|מרשמלו/.test(name)
        && !/גבינ|יוגורט|קוטג|שמנת|חמאה|מעדן|גביע|מילקי|דנונה|יופלה|אקטימל|לאבנה|קפיר|ביצים|מרגרינה|מוצרלה|צהובה|פטה|בולגרית|צפתית|קצפת/.test(name)) return true;
      if (/עוג[הת]|עוגות|עוגי /.test(name)) return true; // cheesecake is a cake
      if (/גלידה|שלגונ|ארטיק|קרמבו/.test(name)) return true; // ice cream is a sweet
      return false;
    }),
  // 7. Bread and pastry, fresh or frozen.
  wordRule('מאפים ולחם',
    `לחם|פיתה|פיתות|חלה${NOT_HEB_AHEAD}|לחמני|לחמית|בגט|טורטי|לאפה|קרואסון|עוגה|עוגת|עוגות|מאפה|מאפין|בורקס|ג'חנון|מלאווח|פיצה|בצק(?!ני)|טוסט|מצה${NOT_HEB_AHEAD}|מצות|קרקר|פריכיות|רוגלך|שטרודל|דונאט|סופגני|באגט`,
    (name) => SNACK_SELF_DECLARE.test(name) || /פירור/.test(name)), // "פירורי לחם" is a pantry item
  // 8. Snacks, sweets and ice cream.
  // 30.9 (Naor: "תפתח מחלקה לפיצוחים ופירות יבשים כמו ברשתות"): every chain keeps nuts, seeds and dried fruit in a
  // department of their own - Hatzi Hinam "פיצוחים, תבלינים ופירות יבשים", Rami Levy "פירות ירקות ופיצוחים > פיצוחים
  // ופירות יבשים", Yochananof "מכולת > ערמונים פיצוחים ופירות יבשים". A product with a concept follows its concept's
  // category; this rule is for the rest, before the snacks rule would claim them, and never for a sweet or a dish.
  wordRule('פיצוחים ופירות יבשים',
    `פיצוחים|תמר מג'?הול|תמרים (?:מג|יבשים|מגולענים|מיובשים)|גרעיני (?:חמני|חמניה|אבטיח|דלעת)|גרעין (?:לבן|שחור|אבטיח|דלעת)|בוטנים (?:קלויים|אמריקאים|בקליפה|טבעיים)|קשיו|פקאן|צימוק|פירות יבשים|משמש מיובש|שזיף מיובש|חמוציות מיובשות|מנגו מיובש|אננס מיובש|תאנים מיובשות|ערמונים|בונדוק|אגוז ברזיל`,
    (name) => /שוקולד|מצופ|חטיף|עוגי|עוגה|גליד|יוגורט|דגני|גרנולה|ממרח|קמח|שמן|חלב|משקה|במילוי|חלבה|ממתק|סוכרי|לחם|מאפה|רוטב|מחמצת|שבלול|מתכלה|מיזלי|מוזלי|לוקום|גבינ|טבעוני|באנצס|טילון/.test(name)),
  wordRule('חטיפים וממתקים',
    `במבה|ביסלי|אפרופו|תפוצ'יפס|צ'יפס|חטיף|שוקולד|ממתק|סוכרי|מסטיק|ופל|וופל|טופי|קליק|פסק זמן|כיף כף|מקופלת|עלית|תפוציפס|דוריטוס|צ'יטוס|נאצ'וס|פופקורן|בוטנים|פיצוח|אגוז|שקד|קשיו${NOT_HEB_AHEAD}|פיסטוק|גרעינ|תמר|צימוק|פירות יבש|חלבה|גלידה|שלגונ|ארטיק|קרמבו|נוגט|מרשמלו|ג'לי|לקריץ|ערגליות|נשנוש|בייגלה|לעיסה|בפלות|חטיפ|טוגנ|מצופ|תפוחוני|גודיז|כיפלי|פוף${NOT_HEB_AHEAD}|קראנצ|ציפס|בזוקה|עוגיות|עוגיה|ביסקוויט|מקרונ|בונבונ|חלווה|גומי|מנטוס|טיק טק|אם אנד אמס|טים טם|קרמוגית|בישקוטים|אפיפיות|בראוני|דרז'ה|מקלות מלוחים|חיספוסים|לחמית שוקולד|` +
    // 23.9 food-tail cleanup: roasted/candied chestnuts, sold in the nuts aisle alongside the other nuts above.
    `ערמונים|` +
    // "שוק דובאי" (25.9, ops/taxonomy/dairy-eggs.md): reaches here only because rule 9/חלב וביצים's own
    // exclude sends it past that rule first (see above) - the bare "שוקולד" keyword above never catches
    // this brand's own truncation of the word to "שוק".
    `שוק דובאי`,
    (name) => {
      if (/משקה/.test(name)) return true;
      if (NON_FOOD_SIGNAL.test(name)) return true;
      if (POWDER_MIX.test(name)) return true; // "אבקה להכנת ג'לי" is a pantry mix
      if (/מקלות אוזניים|מקלות ניקוי/.test(name)) return true;
      if (/גרנולה|דגני|קורנפלקס|מוזלי|פירורי|פירורית|מוסקט/.test(name)) return true; // cereal shelf / breadcrumbs / a spice
      if (/קפוא|מוקפא/.test(name) && !/גלידה|שלגונ|ארטיק/.test(name)) return true;
      return false;
    }),
  // 9. Fresh produce - last among the food rules, because every fruit and vegetable word is also a flavour.
  // Housewares, textile, furniture, tools, electronics: the home department (23.9; Shufersal "מטבח, אירוח",
  // "חדר שינה", "DIY", "אלקטרוניקה", Rami Levy "הכל לבית / מוצרי חשמל"). Cleaning tools stay in rule 1. Placed
  // after every food rule: a food name may carry a houseware word ("קציצות עוף בסיר 600 גרם", "עוגת שיש") while a
  // houseware name almost never carries a food-type word.
  wordRule('בית וכלים',
    `מזרון|מזרן|כרית|שמיכ|סדין|ציפה|ציפית|מיטה|מגבת${NOT_HEB_AHEAD}|מגבות(?! נייר)|גרבי|גרביונ|חולצ|תיק${NOT_HEB_AHEAD}|תיק קניות|שקית בד|עגלת|צידנית|מטען|סוללת מטען|כבל|אוזני|נורה|פנס|מברג|סולם|צעצוע|משחק|עציץ|סיר${NOT_HEB_AHEAD}|מחבת|מסחטה|קומקום|מיכלי אחסון|קופסאות אחסון|קופסת אחסון|כוורת|אטבי|שולחן|כיסא|כסא|מזלג${NOT_HEB_AHEAD}|מזלגות|כפיות|כפית${NOT_HEB_AHEAD}|כפות${NOT_HEB_AHEAD}|סכינים|סכין${NOT_HEB_AHEAD}|מלקחיים|פותחן|מחלק מנות|מייבש כלים|כירת גז|כיריים|מנגל|סוכה|פלנצ|טוסטר|מיקסר|בלנדר|סופר גלו|דבק|` +
    // 23.9 food-tail/כללי cleanup ("disposables and kitchenware" cluster, decision 23.9): reusable and festive
    // tableware (plates, cups, trays, cutlery sets) that the toiletries rule's disposable-aisle vocabulary above
    // never covers because it only lists plural/qualified forms ("צלחות", not the singular "צלחת" a boxed set is
    // named with; no "כוס"/"מגש" at all there). "סכו\"ם" duplicates rule 2's token on purpose - rule 2 explicitly
    // excludes a steel/nirosta set ("מתקן לסכו\"ם מנירוסטה") so it can land here instead; without this line that
    // excluded match had nowhere to go and fell to כללי. Stationery (pencils, markers, notebooks, erasers,
    // scissors, pens) also settled here 23.9 rather than staying in כללי.
    `כוס${NOT_HEB_AHEAD}|כוסות|כוסית${NOT_HEB_AHEAD}|כוסיות|צלחת${NOT_HEB_AHEAD}|צלחות|סכו"?ם|` +
    // Glassware/bar tools and small kitchen appliances (25.9, ops/taxonomy/drinks.md): a wine/beer/liqueur
    // glass, a decanter, a bottle opener and a coffee/espresso/ice-cube machine all carry a drinks word
    // (יין/בירה/קפה) that rule 3/משקאות claims first unless that rule's own exclude sends them here (see
    // above) - "פותחן" was already listed; גביע/גביעי/דקנטר/the three machine phrases were missing.
    `גביע${NOT_HEB_AHEAD}|גביעי|דקנטר|מכונת קפה|מכונת אספרסו|מכונת קוביות קרח|` +
    // Lamp/candle oil ("שמן זית למאור", "שמן פראפין למאור") - the oil word alone reads as cooking oil to
    // rule 10/שימורים; "למאור" (for lighting) is the unambiguous marker, so it needs to sit before that rule
    // the same way the vessel words above need to sit before rule 3 (25.9, ops/taxonomy/pantry.md #3).
    // 27.11 (r5-tr-nonfood-membership review): the Hanukkah oil kit (wick + olive oil) is a lighting kit, same marker family.
    `למאור|ערכת חנוכה|` +
    `עפרונ|עיפרונ|טוש(?:ים|י)?${NOT_HEB_AHEAD}|מחברת|מחברות|מחק${NOT_HEB_AHEAD}|מספריים|עטים${NOT_HEB_AHEAD}|` +
    // "מגש" and "כוס" are the two words here with real food false positives: a tray or a cup is often just how
    // a food product is packaged or served, not what the product IS ("וייסבראטן עגלה מרעה גולן במגש" is veal;
    // "מגי-דרגון בול נודלס בכוס" is an instant noodle cup; "קוקטייל פירות בכוסות" is a fruit cup dessert).
    // Guarded below instead of listed bare in the alternation.
    `מגש${NOT_HEB_AHEAD}|מגשים`,
    // Reject the tray/cup match when the rest of the name is plainly food that slipped past every earlier food
    // rule (measured against the real catalog, 23.9 - checked what MOVED OUT of the food departments, not just
    // what moved into this one): a raw cut sold "במגש" ("נתח קצבים דק עגלה טרי מגש", "צלי כתף עגלה טרי מגש"),
    // a prepared salad or bakery item on a tray ("טארטים במגש רוקה", "לקט עלים צעירים-במגש"), a frozen dumpling
    // brand ("פלמני מגשים יאמי יאמי 800 גרם"), instant noodles or a fruit-cocktail cup sold "בכוס"/"בכוסות".
    (name) => (/מגש/.test(name) && /עגלה|קצבים|צלי |לקט|עלים(?!ה)|טארט|פלמני/.test(name))
      || (/כוס/.test(name) && /נודלס|קוקטייל|מרק${NOT_HEB_AHEAD}|פודינג|דייסה/.test(name))
      // "כפית" (25.9, added beside the plural the rule already had) has one real false positive and it is
      // a whole product line: a tabletop sweetener is sold as "כפית לכפית" ("spoon for spoon", the sugar
      // equivalence), and the chains truncate that to "...כפית ל" mid-phrase, so a lookahead on the full
      // phrase misses five of them. The brand and the category word are what identify it, not the spoon.
      || (/כפית/.test(name) && /סוכרזית|ממתיק|סטיוויה|סוכרלוז/.test(name))),
  wordRule('ירקות ופירות',
    `עגבני|מלפפון|תפוח|בננ|אבוקדו|לימון|בצל|גזר|פלפל|תפו"?א|חסה|כרוב|אבטיח|(?<!בית )מלון|ענב|תות|אגס|אפרסק|שזיף|נקטרינ|קלמנטינ|תפוז|אשכולית|קישוא|חציל|בטטה|פטרוזיליה|כוסבר|שמיר|נענע|פטרי|תירס טרי|רימון|מנגו|קיווי|אננס|דלעת|סלרי|שום|ג'ינג'ר|צנון|סלק|שעועית ירוקה|במיה|ארטישוק|בזיליקום|תרד|רוקט|מיקס עלי|` +
    // 23.9 food-tail cleanup: fresh fruit/vegetable words missing from the list above entirely (blueberry,
    // apricot, sprouts, broccoli, asparagus, leek, cherry). "דובדבן" needed extra guarding - see the PROCESSED
    // additions below (מרציפן/נטורטינט/אסקימו/פרוטיבר/חמצוצ) for the candy/cosmetic/frozen-dessert uses of
    // the same word that must NOT read as fresh fruit.
    `אוכמני|משמש|נבט|ברוקולי|אספרגוס|כרישה|דובדבן`,
    // Measured against the real catalog (23.9, checked what moved OUT of every food department, not only what
    // moved into produce): a seed packet for planting/sprouting carries the exact vegetable word it grows into
    // ("זרעי ברוקולי לנבטים", "זרעי לוף/כרישה") without being that vegetable; a blush named after a cherry
    // shade ("סומק בלאש דובדבן גוון 01") is makeup, not fruit; a grain-flake cereal or a supplement extract
    // can carry the fruit word as a flavour/ingredient ("פתיתי 5 דגנים עם משמש", "תמצית אוכמניות").
    (name) => /זרעי|זרעים|לנבטים|בלאש|דגנים|פתית${NOT_HEB_AHEAD}/.test(name)),
  // 10. Everything else edible: the pantry.
  wordRule('שימורים',
    `שימור|ראמן|דושירק|פאד תאי|שבבי בצל|בצל (?:יבש )?שבבים|חצאים|חצאי (?:אפרסק|אגס)|טונה|סרדינ|רסק|טחינה|חומוס|פול${NOT_HEB_AHEAD}|אפונ|תירס|זיתים|מלפפון חמוץ|חמוצים|מוחמצ|במי מלח|רוטב|קטשופ|מיונז|חרדל|ריבה|דבש|סילאן|ממרח|חמאת בוטנים|נוטלה|קונפיטור|שקשוקה|לפתן|תמצית|אורז|פסטה|ספגטי|אטריות|פתיתים|קוסקוס|בורגול|קמח|סוכר|מלח|שמן|חומץ|תבלין|פלפל שחור|כמון|פפריקה|כורכום|אבקת|פירורי|קורנפלור|שמרים|סולת|עדשים|שעועית|גריסים|קינואה|צ'יה|שיבולת שועל|דגני|קורנפלקס|גרנולה|מוזלי|שקדי מרק|מרק${NOT_HEB_AHEAD}|קרוטונ|בחומץ|במלח|כתוש|מחית|בסירופ|כבוש|מרוסק|פולפה|חתוכ|קוביות|ריב[הת]|בחומץ|משומר|מיץ לימון|גריס|חיטה|גרישה|זרע|פשתן|שומשום|כוסמת|שיפון|סובין|דוחן|ברנפלקס|מוסקט|יבש|חזרת|תאנים|פרג${NOT_HEB_AHEAD}|טפיוק|מייפל|מטבוחה|איולי|יכין|וילי ?פוד|בית השיטה|דורות|רביולי|ניוקי|נודלס|תיבולית|קנור|צנצנת|קלוי|קקאו|שוקוצ'יפס|אפייה|להכנת|תערובת|אינסטנ|אורגנו|רוזמרין|טימין|זעתר|סומק|הל${NOT_HEB_AHEAD}|ציפורן|מיורן|טרגון|בזיליקום יבש|צ'ריוס|האני נאט|נסקוויק|ריזוטו|פריקה|פירה|מייפל|טפיוקה|ג'לטין|סודה לשתייה|אבקת אפי|` +
    // 23.9 food-tail cleanup: canned hearts of palm, two hot-sauce/condiment words (schug, salsa) not covered
    // by the generic "רוטב", and a crispy fried-onion topping (docs precedent: croutons/קרוטונ are pantry too).
    `לבבות דקל|סחוג|סלסה|בצל מטוגן|` +
    // "עגבני" (25.9, ops/taxonomy/drinks.md): canned/preserved tomatoes packed in juice ("עגבניות קלופות
    // במיץ עגבניות") reach here only because rule 3/משקאות's own exclude sends a name opening with the
    // produce noun past that rule first (see above). Fresh tomatoes never reach this rule at all - the
    // ירקות ופירות rule earlier in the loop already claims them, and its own PROCESSED guard (below,
    // in the final categorize() check) is what skips it for a processed/juice-packed name in the first
    // place, landing here instead.
    `עגבני`,
    (name) => NON_FOOD_SIGNAL.test(name) || DISPOSABLE_SIGNAL.test(name) ||
      // A seed packet for home planting is counted, not weighed - "20 זרעים", "10 יחידות", "לשתילה",
      // "לנבטים" (25.9, ops/taxonomy/pantry.md #1). A POSITIVE match on that planting-specific vocabulary,
      // not "no weight unit present": measured against the real catalog, the latter also caught real food
      // seeds whose weight is missing or truncated from the name ("זרעי צ'יה טיב הטבע", "מחית עם זרעי וניל
      // טהור...", "קריספיס זרעי צ'יה 230גר" - "230גר" itself didn't match the old weight-unit check
      // either). Narrower - it misses a garden listing with no count phrase at all - but a food seed is
      // never mistaken for one. No "garden" department exists among the 15 fixed categories
      // (docs/CATEGORIES.md) - excluding here only stops the false "pantry" claim; where these products
      // actually belong is an open question (docs/QUESTIONS-FOR-NAOR.md), so for now they fall to כללי.
      (/זרע/.test(name) && /\d+\s*זרעים|\d+\s*יחיד|לשתילה|לנבטים/.test(name))),
];

/** Anything with a processing/packaging word is not fresh produce, whatever fruit it names. Applied both to the
 * keyword rule above and (in categorize()) to a concept that resolves to ירקות ופירות: concepts like "tomato",
 * "lemon-fresh" or "mushroom" match canned/chopped/dried/flavoured/cooked forms of the same word too
 * ("שלישיית עגבניות קצוצ", "מנגו מיובש", "פסטו כוסברה", "תיבולית פטריות קנור", "גלידה...תות לימון",
 * "עוגת מאפין תפוז"). A bare percentage is included too: fresh produce is never sold "3%" - that is always a
 * fat-content dairy label riding along on a fruit/veg word ("מולר פרופ לימון 3%", "סימפוניה גבינה...בצל...5%"). */
// אסקימו/מרציפן/נטורטינט/פרוטיבר/חמצוצ (23.9, food-tail cleanup): a popsicle brand, chocolate-coated
// marzipan, a hair-dye shade name and a protein-bar/candy brand can all carry a fresh-fruit word as their
// flavour ("אסקימו דובדבן", "מרציפן משמש בברנדי", "נטורטינט שחור דובדבן" - hair dye, "פרוטיבר בטעם דובדבן",
// "חמצוצים בטעם דובדבן") the same way "בטעם" already guards everything else on this list.
// 29.9 (ירקות ופירות sweep, products-check session: 132 of 1,615 there were not fresh): a spice ("כוסברה טחונה",
// "אבקת בצל", "גבישי בצל", "פלפל שטה גרוס", "שום במטחנה"), a brine or a jar ("כרוב במלח", "ליפתן", "חצאי אפרסק",
// "רסק תפוחים") and a prepared dish ("פשטידת ברוקולי", "לביבות כרובית", "רביולי") are not the fresh vegetable; the
// non-food side is a pacifier, a candle, a teether or confetti shaped or coloured like the fruit.
/** Things shaped, scented or coloured like a fruit that are not food at all - kept to the produce check, because the
 * shared NON_FOOD_SIGNAL also steers the baby rule, and a pacifier IS a baby product (29.9: adding "מוצצ" there moved 65). */
const NOT_FRESH_PRODUCE_OBJECT = /מוצצ|(^| )נר( |$)|נשכן|מברשת|ראנר|קונפטי|ברכות/;
const PROCESSED = /אורז|ארוחת|מוחמצ|במי מלח|יבש|מתבל|חומץ|משומר|מיץ|נקטר(?!ינ)|בטעם|טעם |סירופ|מחית|קפוא|מוקפא|כבוש|בסירופ|ריב[הת]|חטיפ|טוגנ|מצופ|גומי|מ"ל|ליטר|בקבוק|פחית|קופס|קלוי|מטוגן|רצועות|שלישיית|רביעיית|מארז|רכז|תרכיז|צנצנת|שפופרת|במילוי|קצוצ|חתוכ|מיובש|ממתק|כיסונ|קוביות|ממרח|רוטב|פרוט ?(&|אנד) ?ווג|גלידה|סרבט|פסטה|פסטו|תיבולית|עוג[הת]|מאפין|מרק|נמס בכוס|מנה חמה|שימור|לפתן|פריפלצת|מיונז|סלט|ברוסקט|חטיף|קאיין|טחון|מעדן|לחם|בריזר|צ'?יפס|שמן|איולי|משקה|\d\s*%|אסקימו|מרציפן|נטורטינט|פרוטיבר|חמצוצ|תמצית|כמוסות|תבלין|טחונ|אבקת|גרוס|גבישי|במטחנה|שבבי בצל|שבבים|במלח|ליפתן|חצאי|(^| )רסק|פשטיד|לביבות|רביולי|ציפוי ל/;

/** 24.9 mushroom family review: a sliced or dried mushroom is still that mushroom, not a different product -
 * the same idea as בשר ועוף's MEAT_FORM_EXEMPT (src/catalog/concepts.js) for a sliced/frozen meat cut, and
 * the reason the mushroom concepts are `kind: "any"` (they carry their own `none`, which already blocks a
 * real dish - "רוטב פטריות", "מרק פטריות" - so this is never a blanket pass). PROCESSED itself stays as-is
 * (it also gates every OTHER ירקות ופירות concept and the bare keyword rule, and "חתוכ"/"מיובש" really are a
 * different product for most produce - frozen peas are frozen-vegetables, not peas). Scoped by concept id,
 * not by category, so a mushroom "steak" cut sold sliced ("פטריות חתוכות") or dried ("פטריות...מיובשות")
 * still reaches ירקות ופירות instead of pantry (שימורים, via the same "חתוכ" bare keyword there) or כללי. */
const MUSHROOM_CONCEPT_IDS = new Set(['mushroom-button', 'mushroom-portobello', 'mushroom-shiitake', 'mushroom-shimeji', 'mushroom-enoki', 'mushroom-mix', 'mushroom-oyster', 'mushroom-king-oyster']);
// "מארז" (a multi-item pack) and "יבש" (dry - PROCESSED's own list already carried "מיובש" as a separate
// alternative, so this needed removing too) joined the exempt set on top of "חתוכ"/"מיובש": a boxed/tray-packed mushroom
// pack ("מארז פטריות בייבי פורטבלה") is still just packaging, not a different product, and blocking it here
// let the תינוקות "בייבי" keyword rule (categorize.js rule 0, shared - not scoped the way this file is) win
// once the department fell through to the keyword loop. Filed as a finding, not fixed at the source: rule 0
// is shared file-wide and a bare "בייבי" guard is out of scope for a mushroom-only review (ops/taxonomy/).
const PROCESSED_MINUS_MUSHROOM_FORM = /מוחמצ|במי מלח|מתבל|חומץ|משומר|מיץ|נקטר(?!ינ)|בטעם|טעם |סירופ|מחית|קפוא|מוקפא|כבוש|בסירופ|ריב[הת]|חטיפ|טוגנ|מצופ|גומי|מ"ל|ליטר|בקבוק|פחית|קופס|קלוי|מטוגן|רצועות|שלישיית|רביעיית|רכז|תרכיז|צנצנת|שפופרת|במילוי|קצוצ|ממתק|כיסונ|קוביות|ממרח|רוטב|פרוט ?(&|אנד) ?ווג|גלידה|סרבט|פסטה|פסטו|תיבולית|עוג[הת]|מאפין|מרק|נמס בכוס|מנה חמה|שימור|לפתן|פריפלצת|מיונז|סלט|ברוסקט|חטיף|קאיין|טחון|מעדן|לחם|בריזר|צ'?יפס|שמן|איולי|משקה|\d\s*%|אסקימו|מרציפן|נטורטינט|פרוטיבר|חמצוצ|תמצית|כמוסות/;

// A concept can also mismatch onto a cosmetic/cleaning product riding the same word ("מסכת מלפפון ותה ירוק" is a
// face mask, not fresh cucumber; "אג'קס...בניחוח לימון" is a floor cleaner, not fresh lemon; "מלח למדיח" is
// dishwasher salt with a "salt" concept, not a pantry item) - so NON_FOOD_SIGNAL gates every *non-cleaning*
// concept category (a genuine ניקיון וטואלטיקה concept is expected to contain these very words). The same thing
// happens both directions between drinks and snacks: a "popcorn"-concept product can actually be a popcorn-
// *flavoured* milk drink ("טרה משקה חלב בטעם פופקורן"), and a "chocolate-milk-drink"-concept product can actually
// be a cereal bar ("חטיף דגנים שוגי שוקו") - so "משקה" and a snack self-declaration each gate every concept
// category that isn't already their own. PROCESSED (fresh-vs-processed) additionally gates ירקות ופירות.
//
// NON_FOOD_SIGNAL has no word-boundary protection at all (it is tested with a bare .test(name), never routed
// through wordRule's START), so its bare "טלק" (talc) alternative matches as a substring inside "איטלקי"
// (Italian) - the exact same class of trap docs/CONCEPTS.md §12 already names for "קולה" inside "גוטוקולה".
// It rejected every "...איטלקי" mushroom duet pack (מארז/דואט/צמד) the moment those packs started getting a
// concept at all. Scoped to the mushroom family for the same reason as PROCESSED_MINUS_MUSHROOM_FORM above -
// a general word-boundary fix for NON_FOOD_SIGNAL is a bigger, file-wide change out of scope for this review.
function nonFoodSignalRejects(name, conceptId) {
  // "איטלק" (not the full "איטלקי") also covers a chain's mid-word truncation ("פטריות צמד חמד איטלק").
  if (MUSHROOM_CONCEPT_IDS.has(conceptId) && /איטלק/.test(name) && !NON_FOOD_SIGNAL.test(name.replace(/איטלק/g, ''))) return false;
  return NON_FOOD_SIGNAL.test(name);
}

// general.json's `disposable-plates` concept (`all: ["צלחות"], any: [..., "סט", ...]`) matches bare "סט"
// ("set") with no reusable-material guard, so a real glass/porcelain/melamine plate set gets pulled into
// its category (ניקיון וטואלטיקה) via the concept-override path even though the words say otherwise
// (25.9, ops/taxonomy/household.md #2: "סט צלחות אופאל...זכוכית", "סט צלחות פורצלן..."). Concepts are out
// of scope for this categorize.js-only round (config/concepts/general.json belongs to a concept round), so
// - same shape as MUSHROOM_CONCEPT_IDS above - this rejects the concept by id for a name that names its
// material, and lets it fall through to CATEGORY_RULES, where rule 2's own material exclude (see above)
// now sends it to בית וכלים correctly.
const DISPOSABLE_PLATES_MATERIAL = /זכוכית|פורצלן|פורצלין|קרמיקה|חרסינה|מלמין/;

// 1.10: what the mushroom review above found for its own family holds for all produce. "מארז" is how a chain
// sells a tray or a net of the same vegetable ("מארז אוכמניות", "מארז בצל יבש אורגני"), and "יבש" after garlic,
// onion or shallot is the cured bulb every shop sells - "בצל יבש" is the plain onion. Both rejected the produce
// concept, so 64 vegetables and fruit fell to כללי or שימורים and lost their concept with it ("שום יבש יחידה"
// could never get a substitute). Stripped only on the concept path: a concept's own rules already refuse a jam
// or a juice, which PROCESSED's other words still catch. The bulb reading also applies to the keyword path.
const DRY_BULB = /(?<=(?:שום|בצל|שאלוט)(?: [^ ]+)? )יבש/g;
const PRODUCE_PACK = /מארז|במארז/g;
const freshProduceForm = (name) => name.replace(DRY_BULB, '');

/** True when every `all` pattern of the concept is satisfied by `word` alone: the word is what the concept is. */
function conceptNamesWord(conceptId, word) {
  const concept = conceptById(conceptId);
  const text = normalizeText(word);
  return Boolean(concept?._all?.length) && concept._all.every((re) => re.test(text));
}

function conceptRejected(name, conceptCategory, conceptId) {
  if (conceptId === 'disposable-plates' && DISPOSABLE_PLATES_MATERIAL.test(name)) return true;
  // A genuine טיפוח ויופי concept (hand cream, body lotion, a hair mask...) legitimately carries the same
  // cosmetic vocabulary NON_FOOD_SIGNAL exists to catch on a FOOD concept riding a cosmetic word the other
  // way (docs/CATEGORIES.md) - so it gets the same exemption ניקיון וטואלטיקה already has below, for the
  // same reason (25.9, ops/taxonomy/beauty.md, ops/taxonomy/pantry.md #2: "קרם ידיים" is a NON_FOOD_SIGNAL
  // word and was rejecting `skin-hand-cream` itself).
  if (conceptCategory !== 'ניקיון וטואלטיקה' && conceptCategory !== 'טיפוח ויופי' && nonFoodSignalRejects(name, conceptId)) return true;
  // "בירה": `all: ["בירה"]`, no vessel `none` - "כוס בירה"/"כוסות בירה" is a beer glass, not the drink
  // (25.9, ops/taxonomy/drinks.md; same VESSEL_OPENER used by rule 3/משקאות's own exclude above).
  if (conceptCategory === 'משקאות' && VESSEL_OPENER.test(name)) return true;
  // "משקה" on a name rejects a concept from any other department, so a popcorn concept cannot sit on a
  // popcorn-flavoured milk drink. חלב וביצים is the one exemption: a DAIRY concept on a name that says משקה
  // is a milk drink, and a milk drink is dairy - which is where the chains put it. Naor had the plant-milk
  // question settled against the storefronts on 27.9 (products session): none of the five files plant milks
  // under drinks, Rami Levy puts 26 of 27 under "חלב ביצים וסלטים > חלב", Shufersal in the dairy fridge.
  // Without this, almond-milk / soy-milk-drink / oat-milk-drink were thrown away on "משקה שקדים" and the
  // name then fell through to rule 3, whose own dairy exception knows "משקה חלב" and שוקו but not שקדים,
  // סויה or שיבולת שועל - so the product reached משקאות through both doors at once.
  if (conceptCategory !== 'משקאות' && conceptCategory !== 'חלב וביצים' && /משקה/.test(name)) return true;
  // The snack word throws out a concept from another department - unless that word is the concept's own
  // identity. fries-frozen is `all: ["צ.?יפס"]`: on "ציפס זיגזג אינדירה 2 ק"ג" the word צ'יפס is not a snack
  // riding a meat name, it is the frozen fries the concept is about, and the product sat in חטיפים וממתקים with a
  // מעדנייה concept, where no other frozen fries could stand in for it (receipt audit 20.11, finding 332).
  if (conceptCategory !== 'חטיפים וממתקים' && SNACK_SELF_DECLARE.test(name) && !conceptNamesWord(conceptId, name.match(SNACK_SELF_DECLARE)[0])) return true;
  if (conceptCategory === 'ירקות ופירות') {
    const processed = MUSHROOM_CONCEPT_IDS.has(conceptId) ? PROCESSED_MINUS_MUSHROOM_FORM : PROCESSED;
    if (processed.test(freshProduceForm(name).replace(PRODUCE_PACK, ''))) return true;
  }
  return false;
}

export function categorize(name, conceptId = null, id = null) {
  // 1. the reviewed label for this exact product, when it has one (docs/CATEGORIES.md): a decision taken
  //    while looking at the product always beats a guess from the words in its name.
  const labeled = categoryLabel(id);
  if (labeled && CATEGORIES.includes(labeled)) return labeled;
  const concept = conceptId ? conceptById(conceptId) : null;
  const conceptCategory = concept?.category && CATEGORIES.includes(concept.category) ? concept.category : null;
  if (conceptCategory && !conceptRejected(name, conceptCategory, conceptId)) {
    return conceptCategory;
  }
  // 2. a product FOR an animal, by the one vocabulary matchingConcepts also uses (config/concepts/type-words.json
  //    `pet`, 27.9). Before this, the concept side and this file each kept their own list, and a pet food whose
  //    human concept the guard had correctly removed fell through to the keyword rules and landed on its meat
  //    word: "לה קט פטה כבד עוף" went to בשר ועוף, "פרמיו כבש במרקם פטה" likewise. The pet rule below stays
  //    as a second net for names written in forms the vocabulary does not carry.
  const { _pet } = typeWords();
  if (_pet && _pet.test(normalizeText(name))) return 'בעלי חיים';
  // A garment is never in a food department (type-words.json `garment`, 6.12.2026: "פיגמה וופל" read as a wafer).
  const { _garment, _garmentScope } = typeWords();
  const garment = !!_garment && _garment.test(normalizeText(name));
  // 29.9: חסלט is a fresh-produce brand - washed, cut and bagged vegetables, herbs and lettuce - and the chains shelve
  // every one of its 38 products under fruit and vegetables, its cut coleslaw included. Its name defeats the keyword
  // rules twice over: it contains "סלט" (read as a prepared salad and as processed) and its packs say "חתוך" and
  // "(שקית)". A concept or a reviewed label above still wins.
  if (/חסלט/.test(name) && !/רוטב|שמן|מיונז|תיבול/.test(name)) return 'ירקות ופירות';
  for (const [category, re, exclude] of CATEGORY_RULES) {
    if (!re.test(name)) continue;
    if (exclude?.(name)) continue;
    if (category === 'ירקות ופירות' && (PROCESSED.test(freshProduceForm(name)) || NON_FOOD_SIGNAL.test(name) || NOT_FRESH_PRODUCE_OBJECT.test(name))) continue;
    if (DEPARTMENT_GUARDS.contradiction(name, category)) continue;
    if (garment && _garmentScope.has(category)) continue;
    return category;
  }
  return 'כללי';
}
export const ICONS = { 'ירקות ופירות': '🥬', 'בשר ועוף': '🍗', 'חלב וביצים': '🥛', 'מאפים ולחם': '🍞', 'חטיפים וממתקים': '🍫', 'משקאות': '🥤', 'שימורים': '🥫', 'ניקיון וטואלטיקה': '🧴', 'מעדנייה': '🧀', 'תינוקות': '🍼', 'בעלי חיים': '🐾', 'בית וכלים': '🏠', 'טיפוח ויופי': '💄', 'פארם ותוספים': '💊', 'פיצוחים ופירות יבשים': '🥜', 'טבעוני': '🌱', 'כללי': '🛒' };
