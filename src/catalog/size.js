/**
 * Size ("גודל"): parses the package size out of a Hebrew supermarket product name
 * (docs/CONCEPTS.md §2). `value` is always per single unit, normalized to grams or
 * millilitres; `count` is the pack size (default 1). Fat/alcohol percentages are
 * never a size. Returns null when the name has no discernible size (e.g. weighted
 * produce/meat sold loose).
 *
 * A count size ('unit') always has value 1: "12 יח'" is { value: 1, unit: 'unit', count: 12 }. A pack of packs that
 * states how many pieces each inner pack holds (20.11.2026) is counted in PACKS, the way "חמישייה" is, and carries
 * the pieces of one pack in the additive field `perPack`: "ממחטות אף 5*100 יח" is
 * { value: 1, unit: 'unit', count: 5, perPack: 100 }, described as "5 × 100 יח'". `value` stays 1 on purpose: the
 * substitute engine compares two 'unit' sizes by value * count and a count against a measured pack by the pack
 * counts (Naor, 2.10), so a five-pack of 100 stands beside a bare "חמישייה" as the same five packs; a value of
 * 100 made the two 100 times apart. Dimensions (ס"מ, אינץ', oz) are never a size. A LENGTH is a size only for a
 * product whose concept is measured in metres (`unitHint: 'm'`, 27.11.2026: foil, cling wrap, baking paper): "30סמ*7.5מ"
 * is { value: 7.5, unit: 'm', count: 1 } - the 30 cm is the width, the roll's length is the size - and "2 × 30 מטר" is
 * { value: 30, unit: 'm', count: 2 }. Elsewhere a length is dropped as before.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Scraped catalog data is inconsistent about how it types a Hebrew abbreviation mark:
// a real gershayim/geresh (״ ׳), a plain ASCII quote, curly quotes, or two single quotes
// typed in a row. One class covers every spot ("ק"ג", "ק״ג", "מ''ל", "מ'ל", "ל'", "יח'"...).
const QUOTE = '(?:\'\'|"|״|”|“|\'|׳)';

// Longest-first per unit family so the alternation doesn't stop at a shorter prefix
// (e.g. "גר" before "גרם" would greedily eat "גר" out of "גרם" and then fail the
// no-trailing-letter lookahead - listing "גרם" first avoids that entirely).
// "לי" covers names hard-truncated mid-word ("1.5 לי" for "1.5 ליטר") - very common upstream.
const UNIT_ALT = String.raw`קילו|ק${QUOTE}ג|קג|kg|גרם|גר|ג${QUOTE}|ג|g|ליטר|לי|ל${QUOTE}|ל|L|מ${QUOTE}ל|מל|ml`;
// Plural "count nouns" that stand in for a bare pack size: "60 טבליות", "20 שקיות", "9 גלילים".
// "יחיד" and "שק" are the chains' cuts of יחידות and שקיקים ("תה ירוק נענע 50 יחיד", "25 שק*1.5גר", 1.10).
const UNIT_COUNT_ALT = String.raw`יחידות|יחיד|יח${QUOTE}|יח|שקיות|שקיקים|שקיק|שק|גלילים|טבליות|קפסולות|כמוסות|מגבונים|מנות`
  // 20.11 (receipt audit): the things household packs are counted in - trays, cloths, pads, plates, candles
  // ("7תבניות אלומיניום", "9 מטליות", "44 נרות חנוכה"). Each is a thing a pack holds several of and never a property
  // of one item: "5 סכינים" (a razor's blades), "3 שכבות" and "6 שעות" are deliberately absent.
  + String.raw`|תבניות|תבנית|מטליות|כריות|צלחות|קערות|קעריות|לפתניות|מפיות|נרות|סוללות|אטבים|קשיות|בלונים|גפרורים|פדים`
  // 22.11: "סנו סופט 500 ממחטות" - the one name that writes the whole total of a 5x100 tissue pack.
  + String.raw`|ממחטות`
  // 27.11: "מארז 10 פיתות תימניות עבודת יד" - bread sold by the piece (pitas, rolls, tortillas, lafas) writes the count before the noun and no "יח" ("6 לחמניות רכות", "8 טורטיות חיטה מלאה").
  + String.raw`|פיתות|לחמניות|טורטיות|לאפות`
  // 14.12.2026 (backend, QA OA8/OA10): "שום 4 ראשים" - garlic, and brush heads ("4 ראשים חשמלי"), count heads. Plural only:
  // "עט 0.7 ראש סיכה" is a pen's tip.
  + String.raw`|ראשים`;
// A count only on a product counted in pieces (`unitHint: 'unit'`): "50כוסות נייר" - elsewhere "מיחם 40 כוסות" is
// an urn's capacity. "חבילות" is deliberately not a count noun at all: "מארז 5 חבילות ממחטות" counts packs, and a
// concept counted in pieces counts the tissues.
// 27.11: "גלי" is the till's cut of גלילים ("מגבות נייר קשת 8 גלי"), a roll count only on a product counted in pieces.
const HINTED_COUNT_ALT = String.raw`כוסות|כוס|גלי`;
// The chains' cuts of יחידות and the singular ("100 יחי", "4 יחידו", "8 יחידה", "24 י"). Read apart from the plain
// forms because a cut "יחי" is also the cut of a singular "יחידה" behind a shade number ("שפתון עמיד858 יחי",
// "אפר003 יחי", "פודרה 130 יחידה", "מטאטא דגם 6 יחידה"): never glued to a letter before it, never a number with a
// leading zero, a singular only behind the number 1, and not at all where the caller says so (`cuts: false` - by
// default a product that is weighed or poured; the build adds make-up, whose names end in shade numbers).
const CUT_COUNT_ALT = String.raw`יחידו|יחידה|יחי${QUOTE}|יחי`;

const KG_RE = new RegExp(`^(?:קילו|ק${QUOTE}ג|קג|kg)$`, 'i');
const GRAM_RE = new RegExp(`^(?:גרם|גר|ג${QUOTE}|ג|g)$`, 'i');
const LITER_RE = new RegExp(`^(?:ליטר|לי|ל${QUOTE}|ל|L)$`);
const ML_RE = new RegExp(`^(?:מ${QUOTE}ל|מל|ml)$`, 'i');

/** number, optionally a "150-200" range (only the first number is kept), then a size unit. The range's second
 * number is captured (group 2) because a dash is not always a range: "פולי אספרסו עוצמה 10- 450 גרם" is strength
 * 10 and 450 grams, and reading it as the range 10-450 made the product 10 g (28.9). See rangeValue. */
const SIZE_TOKEN_RE = new RegExp(String.raw`(\d+(?:[.,]\d+)?)(?:\s*-\s*(\d+(?:[.,]\d+)?))?\s*(${UNIT_ALT})(?![\p{L}])`, 'giu');
/** A real range spans a small ratio ("150-200 גרם", a baby's "5-9 ק"ג"); a second number more than three times the
 * first is the size itself, and the first belongs to something else on the label. */
const rangeValue = (m) => (m[2] && toNum(m[2]) > 3 * toNum(m[1]) ? toNum(m[2]) : toNum(m[1]));

/** "330 מ"ל x6" / "500 גרם *4" - unit sits right after the first (per-unit) number. */
// (14.12.2026: a geresh or a period after the unit - Carrefour "150גר'*4 י" - is still the per-unit number's unit)
const MULT_MID_RE = new RegExp(String.raw`(\d+(?:[.,]\d+)?)\s*(${UNIT_ALT})(?![\p{L}])['׳.]?\s*[*x×X]\s*(\d+)`, 'gu');

/** "6*330 מ"ל" / "108x4 גר" - unit sits after both numbers; magnitude decides which is the count. */
const MULT_END_RE = new RegExp(String.raw`(\d+(?:[.,]\d+)?)\s*[*x×X]\s*(\d+(?:[.,]\d+)?)\s*(${UNIT_ALT})(?![\p{L}])`, 'gu');

/** Bare unit count: "12 יח'", "40 יחידות" (also matches inside "מארז 4 יח"). Only a Hebrew letter continues the
 * word: the chains glue a Latin brand to it ("מטליות רב שימושיות9יחXPO", 20.11). */
const UNIT_COUNT_RE = new RegExp(String.raw`(?<!\d)(?<!\d[.,])(\d+)\s*(${UNIT_COUNT_ALT})(?![\u05d0-\u05ea])`, 'gu');

/** "25 שקיקים * 1.5 גרם" / "25 שק*1.5גר" / "25 שקיקים 1.5 גרם": a count of bags, then what ONE bag weighs. Read
 * this way only with an explicit "*", or when the weight is too small to be the whole box (3 g or less for ten
 * or more bags) - "20 שקיות 34 גר" is the box. Before 1.10 the bag weight was read as the product: a 25-bag box of
 * tea weighed 1.5 g. */
/** "4*140" with no unit on either side (2c in parseSize). Both sides integers, no unit letter after the second. */
// A textile or bedding piece measures its sides, so a bare "N*M" in its name is centimetres even when the till cut the
// unit and half the figure ("שמיכת פוך זוגי 220*2" is a 220 x 200 duvet, read as two packs of 220 and priced by the backend
// as 440 duvets, 6.12.2026).
const TEXTILE_RE = /(?<![א-ת])(?:ה|ו)?(?:שמיכ|פוכ(?![א-ת])|סדינ|ציפי|ציפה|מצעי|מגבת|מגבות(?! נייר)|שטיח|וילונ|מזרנ|כרית|כריות)/u;
const BARE_MULT_RE = /(?<![\d.,])(\d+)\s*[*x×X]\s*(\d+)(?![.,]?\d)(?!\s*%)/gu;
/** "5*100 יח" / "80X3 יחידות" / "3*40י": a pack of packs counted in pieces. The lone "י" is the chains' cut of יח,
 * read only glued to the number of a multiplication ("נייר טואלט לח 3*40י LU"). */
const COUNT_MULT_RE = new RegExp(String.raw`(?<![\d.,])(\d+)\s*[*x×X]\s*(\d+)\s*(?:(?:${UNIT_COUNT_ALT}|${CUT_COUNT_ALT}|${HINTED_COUNT_ALT})(?![\u05d0-\u05ea])|י(?![\p{L}'"״׳]))`, 'gu');
const CUT_COUNT_RE = new RegExp(String.raw`(?<![\p{L}\d.,*x×X])(\d+)\s*(?:(${CUT_COUNT_ALT})(?![\p{L}])|י(?![\p{L}'"״׳]))`, 'u');
const HINTED_COUNT_RE = new RegExp(String.raw`(?<!\d)(?<!\d[.,])(\d+)\s*(?:${HINTED_COUNT_ALT})(?![\p{L}])`, 'u');

// Lengths and dimensions are not a package size (20.11): "5*26*32 ס"מ" on a tray pack was read as five 26 g
// units, "ניילון נצמד 3*30 מטר" as three 30 g units. A dimension is removed before anything else is read; a
// multiplication by a length keeps its count ("3*30 מטר", "60 מ X 2" -> 3 and 2 rolls).
const DIM_UNIT = String.raw`(?:ס${QUOTE}מ|סמ|cm|מ${QUOTE}מ|ממ|mm|אינץ${QUOTE}?|אינצ${QUOTE}?|אינ${QUOTE}|inch)(?![\p{L}"״”“])`;
const NUM = String.raw`\d+(?:[.,]\d+)?`;
const DIMENSION_RE = new RegExp(String.raw`(?<![\d.,])${NUM}(?:\s*[*x×X/]\s*${NUM})*\s*${DIM_UNIT}(?:\s*[*x×X]\s*(?=\d))?`, 'giu');
/** Three or more numbers multiplied with no unit ("10*20*5", "38*7*52") are a box's sides. */
const SIDES_RE = new RegExp(String.raw`(?<![\d.,])${NUM}(?:\s*[*x×X]\s*${NUM}){2,}(?![.,]?\d)(?!\s*(?:${UNIT_ALT}|${UNIT_COUNT_ALT})(?![\p{L}]))`, 'giu');
// "מטר", "מ'" always; a bare "מ" is a metre only where the caller says a bare number on the product counts pieces
// (`bareUnit: 'unit'` - a piece-counted concept outside the food departments: foil, cling film, baking paper).
// Elsewhere it is the chains' cut of מ"ל ("בירה הייניקן פחיות500*4מ"), also on food its concept counts in pieces:
// "מאגדת קוקי מיקס 4*100מ" is four 100 ml ice creams, not four of a hundred metres.
const METRE_WORD = String.raw`(?:מטרים|מטר|מ['׳](?!['׳ל]))(?![\p{L}])`;
const METRE_BARE = String.raw`מ(?![\p{L}"״”“'׳])`;
const lengthRes = (metre) => ({
  countFirst: new RegExp(String.raw`(?<![\d.,])(\d+)\s*[*x×X]\s*(${NUM})\s*${metre}`, 'gu'),
  countLast: new RegExp(String.raw`(?<![\d.,])(${NUM})\s*${metre}\s*[*x×X]\s*(\d+)(?![.,]?\d)`, 'gu'),
  single: new RegExp(String.raw`(?<![\d.,])${NUM}\s*${metre}`, 'gu'),
});
const LENGTH_WORD_RES = lengthRes(METRE_WORD);
const LENGTH_ANY_RES = lengthRes(`(?:${METRE_WORD}|${METRE_BARE})`);
/** The chains' cut of מ"ל after a pack ("4*250מ", "6* 200 מ"): read as millilitres where the product is a liquid
 * (`unitHint: 'ml'`) or the number is too large to be anything else in a pack. */
const CUT_ML_RE = new RegExp(String.raw`(\d+\s*[*x×X]\s*\d+)\s*${METRE_BARE}`, 'gu');

/** A count the name states without a count noun (step 5 of parseSize): "4 במארז", "50 בשקית". */
const IN_PACK_RE = /(?<![\d.,*x×X])(\d{1,4})\s*(?:במארז|בחבילה|באריזה|בשקית|בקופסה|בקופסא)(?![\p{L}])/u;
const PAREN_COUNT_RE = /\(\s*(\d{2,4})\s*\)/u;
/** Read only for a product counted in pieces (`unitHint: 'unit'`): "מארז 4", "סט 6", a count glued to the head
 * of the name ("7תב.אלומיניום", "18ת.אלומיניום"), and a count of ten or more alone in brackets ("כוסות 10 OZ
 * פאלאס (50)"; "(9)" on a plate is inches, "(3)" on anything a case quantity or a model). */
const PACK_OF_RE = /(?<![\p{L}])(?:מארז|סט)\s+(\d{1,3})(?![\d.,]|\s*(?:[*x×X%+\-/]|ב\s*-?\s*\d|\p{L}))/u;
/** A name led by a plural noun that ends in a lone round number and has no other digit ("נרות חימום הנרות 100",
 * "צלחות ענק צבעוני 25"). Read last of all, and only a multiple of five from 20 up that no word before it claims:
 * "קפסולות קפה עוצמה 12", "נרות שבת מספר 20", "מפיות דגם 1454" and a 16 oz cup are not counts. */
const TRAILING_COUNT_RE = /^\s*[א-ת]+(?:ות|ים)\s(?:[^\d]*\s)?(?<!(?:עוצמה|חוזק|מספר|מס['׳]?|מ"ס|דגם|גודל|מידה|קוטר|[A-Za-z]+)\s)(\d{2,4})\s*$/u;
const trailingCount = (text) => { const m = TRAILING_COUNT_RE.exec(text); return m && Number(m[1]) >= 20 && Number(m[1]) <= 1000 && Number(m[1]) % 5 === 0 ? m : null; };
const LEADING_COUNT_RE = /^\s*(\d{1,3})(?=[\u05d0-\u05ea])(?!ב\s*-?\d|שכבות|שכבתי|שעות|ימים|דקות|חלקים|צבעים|מצבים|ב1)/u;
/** "יחידה" / "בודד" with no number anywhere in the name: one piece. Not a size parseSize returns - the build reads it
 * as its last resort, and only for a concept whose products are single pieces (scripts/build-products.mjs). */
const SINGLE_RE = /(?<![\p{L}])(?:יחידה|בודדת|בודד)(?![\p{L}])/u;
export const statesSinglePiece = (name) => { const t = String(name ?? ''); return SINGLE_RE.test(t) && !/\d/.test(t); };
// "25ש*2ג" (a chain's glued tea-bag form, 27.11.2026): the abbreviation ש for שקיק between the count and the weight of one
// bag. Read only where the concept counts pieces (unitHint 'unit'): in a weight-sold concept a lone ש is no count word.
const GLUED_BAG_EACH_RE = new RegExp(String.raw`(?<![\d.,])(\d+)\s*ש\s*[*x×X]\s*(\d+(?:[.,]\d+)?)\s*(${UNIT_ALT})(?![\p{L}])`, 'gu');
const COUNT_THEN_EACH_RE = new RegExp(String.raw`(?<!\d)(?<!\d[.,])(\d+)\s*(?:${UNIT_COUNT_ALT})(?![\p{L}])\s*([*x×X])?\s*(\d+(?:[.,]\d+)?)\s*(${UNIT_ALT})(?![\p{L}])`, 'gu');

/** Hebrew "N-pack" nouns. Construct-state forms ("שישיית") are included alongside the plain ones. */
const PACK_WORDS = {
  'זוג': 2,
  'שלישיה': 3, 'שלישייה': 3, 'שלישיית': 3,
  'רביעיה': 4, 'רביעייה': 4, 'רביעיית': 4,
  'חמישיה': 5, 'חמישייה': 5, 'חמישיית': 5,
  'שישיה': 6, 'שישייה': 6, 'שישיית': 6,
  'שביעיה': 7, 'שביעייה': 7, 'שביעיית': 7,
  'שמיניה': 8, 'שמינייה': 8, 'שמינייתה': 8,
  'תשיעיה': 9, 'תשיעייה': 9,
  'עשיריה': 10, 'עשירייה': 10, 'עשיריית': 10,
  // The chains' ~20-character cut lands inside the pack word often enough to matter: "מגבוני האגיס אקסטרה קר
  // ללא בישום רביעיי" (Naor's search, 3.10) read as 56 units off its "56 יח'" instead of a 4-pack.
  'שלישיי': 3, 'רביעיי': 4, 'חמישיי': 5, 'שישיי': 6, 'שמיניי': 8, 'עשיריי': 10,
  // The plural (3.12.2026, products survey): "מארז פחיות ספרייט ליים רביעיות 250 מ"ל" is a pack of four cans and was
  // read as one 250 ml can. Not "שמיניות": "בייגלה שמיניות" is the figure-eight pretzel.
  'שלישיות': 3, 'רביעיות': 4, 'חמישיות': 5, 'שישיות': 6, 'עשיריות': 10,
};
// A plural counts only beside a weight or a volume: alone ("רביעיות שוקולד מריר 4*10", "אפלסנקס שישיות") it would
// hide the weight the chains' own fields state.
const PLURAL_PACK_WORDS = new Set(['שלישיות', 'רביעיות', 'חמישיות', 'שישיות', 'עשיריות']);
/** The count a pack word in `text` states ("רביעיית", "שישיות"), or null. */
export function packWordCount(text) {
  const m = PACK_WORD_RE.exec(String(text ?? ''));
  return m ? PACK_WORDS[m[1]] : null;
}
// A weight of protein is no pack size (3.12.2026, products survey): "משקה GO בטעם קפה 25 גרם חלבון" is a 340 ml drink
// with 25 g of protein in it, and "יוגורט GO חלבון 20 גרם" a 200 g cup. A weight beside the word חלבון, either side, up to
// 60 g, is dropped before the name is read; a tub of protein powder ("אבקת חלבון 900 גרם") keeps its weight.
const PROTEIN_WEIGHT_RE = new RegExp(String.raw`(?<![\d.,])(\d{1,2}(?:[.,]\d+)?)\s*(?:גרם|גר${QUOTE}?|ג${QUOTE}?)(?![\p{L}])\s*(?:של\s*)?חלבון|חלבון\s*(\d{1,2}(?:[.,]\d+)?)\s*(?:גרם|גר${QUOTE}?|ג${QUOTE}?)(?![\p{L}])`, 'gu');
const dropProteinWeight = (text) => text.replace(PROTEIN_WEIGHT_RE, (all, a, b) => (toNum(a ?? b) <= 60 ? (a ? ' חלבון' : 'חלבון ') : all));
const PACK_WORD_RE = new RegExp(
  String.raw`(?<![\p{L}])(${Object.keys(PACK_WORDS).sort((a, b) => b.length - a.length).join('|')})(?![\p{L}])`,
  'u',
);

/** Baby diapers print the *baby's* weight ("5-7 קילו שלב 2", "עד 6 קילו", "5-9 ק"ג") right next
 * to the real pack size ("42 יחידות") - a kg/g figure there is never the product's own size. */
const DIAPER_RE = /חיתול/;

function toNum(token) {
  return parseFloat(String(token).replace(',', '.'));
}

function isIntToken(token) {
  return !/[.,]/.test(String(token));
}

// A capacity is not the content (27.11.2026, receipt audit #19): a soda-machine gas cylinder is sold as "מילוי גז עד 60 ליטר" -
// the 60 litres are what it carbonates, and the cylinder holds no volume at all. A litre or millilitre figure in a name that is a
// gas cylinder (a gas word - "גז", never "נטול גז" - beside a container or refill word: "מילוי מיכל גז", "בלון גז", "מכל"), or
// that says what it produces ("לייצור 60 ליטר"), or an "up to N litres" beside a container word, is a capacity and states no
// size. A weight beside it ("גז בישול 12 ק"ג") is still read. The chains' cut "בלון 60 באריזה" (the litre word cut off) names a
// cylinder and its capacity as well: a number straight after the singular "בלון" is never a count.
const GAS_WORD_RE = /(?<![\p{L}])(?<!נטול\s)גז(?![\p{L}])/u;
const PRODUCES_RE = /(?<![\p{L}])לי?יצור\s*(?:עד\s*)?\d/u;
const CONTAINER_WORD_RE = /(?<![\p{L}])(?:מכל|מיכל|בלון|סיליינדר|סילינדר|סיילינדר|מילוי)(?![\p{L}])/u;
const UP_TO_VOLUME_RE = new RegExp(String.raw`עד\s*\d+(?:[.,]\d+)?\s*(?:ליטר|לי|ל${QUOTE}|ל|L|מ${QUOTE}ל|מל|ml)(?![\p{L}])`, 'giu');
const CYLINDER_NUMBER_RE = /((?<![\p{L}])בלון\s+(?:[A-Za-z]{2,}\s+)?)\d+(?:[.,]\d+)?(?![\d.,]|\s*(?:%|גרם|ג'|מ"ל|מל|ק"ג))/u;
function dropCapacity(text) {
  let out = text;
  const container = CONTAINER_WORD_RE.test(out);
  if (container) out = out.replace(UP_TO_VOLUME_RE, ' ');
  if ((container && GAS_WORD_RE.test(out)) || PRODUCES_RE.test(out)) {
    out = out.replace(SIZE_TOKEN_RE, (all, n1, n2, unit) => (classifyUnit(unit)?.unit === 'ml' ? ' ' : all));
  }
  return out.replace(CYLINDER_NUMBER_RE, '$1');
}
// A digit fused to a size-class word is no weight: "מגבות נייר 3 שכבות ענק3ג" is a jumbo pack with a roll count in the till's cut
// ("3ג" = 3 גלילים), not 3 grams (27.11.2026, receipt audit #60). Only a small number (up to 24: a roll count) - "גדול70ג" is 70 g.
const SIZE_CLASS_FUSED_RE = new RegExp(String.raw`(ענקי|ענק|גדולה|גדול|קטנה|קטן|בינוני|מיני|מקסי|ג${QUOTE}מבו|XXL|XL)(?:[1-9]|1\d|2[0-4])(?![\d.,])\s*(?:גר|ג)(?![\p{L}])`, 'giu');

const EGGS_RE = /ביצים/;
const EGG_BARE_LITRE_RE = new RegExp(String.raw`\d+(?:[.,]\d+)?\s*(?:L|l|ל${QUOTE}?)(?![\p{L}])`, 'gu');
// A bare litre letter (English L, Hebrew ל / ל') set off from its number by whitespace is a litre only as a standalone
// token and for a small number: "12 ביצים חופש L" (egg size), "36-41 L.A.GEAR" (socks) were read as 12 L / 36 L
// (3.11.2026, QA). No supermarket product is over 10 L. "2.0L" glued to its number, "1 ליטר", "500 מל" are untouched.
const SPACED_BARE_LITRE_RE = new RegExp(String.raw`(\d+(?:[.,]\d+)?)(?:(\s*-\s*)(\d+(?:[.,]\d+)?))?(\s+)(L|l|ל${QUOTE}?)(?![\p{L}])`, 'gu');
const MAX_SPACED_LITRES = 10;
function narrowLitreReading(text) {
  return text.replace(SPACED_BARE_LITRE_RE, (all, n1, dash, n2, ws, unit, offset) => {
    const after = text.slice(offset + all.length);
    const standalone = !/^\.\p{L}/u.test(after);
    const biggest = Math.max(toNum(n1), n2 ? toNum(n2) : 0);
    return standalone && biggest <= MAX_SPACED_LITRES ? all : `${n1}${dash ?? ''}${n2 ?? ''}${ws}·`;
  });
}

/** g/1000 or ml/1000 factor for a matched unit token, or null if it isn't a recognized size unit. */
function classifyUnit(token) {
  if (KG_RE.test(token)) return { unit: 'g', factor: 1000 };
  if (GRAM_RE.test(token)) return { unit: 'g', factor: 1 };
  if (LITER_RE.test(token)) return { unit: 'ml', factor: 1000 };
  if (ML_RE.test(token)) return { unit: 'ml', factor: 1 };
  return null;
}

/** Removes what is a dimension or a length, keeping the count of a multiplication by a length as "N יח'". */
function dropDimensions(text, unitHint, bareUnit) {
  let out = text.replace(DIMENSION_RE, ' ').replace(SIDES_RE, ' ');
  const metres = bareUnit === 'unit' || bareUnit === 'm';
  if (!metres) {
    // The chains' cut of מ"ל behind a pack: millilitres for a liquid, or when no pack of anything else is that large.
    out = out.replace(CUT_ML_RE, (all, mult) => {
      const big = Math.max(...mult.split(/[*x×X]/).map((n) => toNum(n)));
      return unitHint === 'ml' || (unitHint !== 'g' && big >= 100) ? `${mult} מ"ל ` : all;
    });
  }
  const res = metres ? LENGTH_ANY_RES : LENGTH_WORD_RES;
  const asCount = (count) => (isIntToken(count) && toNum(count) >= 1 && toNum(count) <= 48 ? ` ${count} יח' ` : ' ');
  return out
    .replace(res.countFirst, (all, count) => asCount(count))
    .replace(res.countLast, (all, length, count) => asCount(count))
    .replace(res.single, ' ');
}

// A roll's length, for a concept measured in metres (`unitHint: 'm'`, 27.11.2026). The width ("30סמ*7.5מ", "30 ס"מ") is removed
// as a dimension first; what is left is the length, with its count: "2*30 מטר", "30 מ X 2", "3 גלילים 7.5 מ", "7.5מ".
// A count the name has no multiplication for is read from a count noun ("3 גלילים"), a pair word ("זוגי"), or a number
// stuck to the private-label brand at the head of the name ("2 XPOרדיד אלומיניום 7.5מ", "XPO 2ניילון נצמד30סמ*30מ"); else one roll.
const LENGTH_TOKEN = String.raw`(?:${METRE_WORD}|${METRE_BARE})`;
const LENGTH_COUNT_FIRST_RE = new RegExp(String.raw`(?<![\d.,])(\d+)\s*[*x×X]\s*(${NUM})\s*${LENGTH_TOKEN}`, 'u');
const LENGTH_COUNT_LAST_RE = new RegExp(String.raw`(?<![\d.,])(${NUM})\s*${LENGTH_TOKEN}\s*[*x×X]\s*(\d+)(?![.,]?\d)`, 'u');
const LENGTH_SIDES_RE = new RegExp(String.raw`(?<![\d.,])(${NUM})\s*[*x×X]\s*(${NUM})\s*${METRE_WORD}`, 'u');
const LENGTH_SINGLE_RE = new RegExp(String.raw`(?<![\d.,])(${NUM})\s*${LENGTH_TOKEN}`, 'u');
const BRAND_COUNT_RE = /^\s*(?:(\d{1,2})\s*[A-Za-z]{2,}|[A-Za-z]{2,}\s*(\d{1,2})(?=[\u05d0-\u05ea\s]))/u;
const PAIR_WORD_RE = /(?<![\p{L}])(?:זוגי|זוגות|זוג|צמד)(?![\p{L}])/u;
function readLength(text) {
  const t = text.replace(DIMENSION_RE, ' ').replace(SIDES_RE, ' ');
  const roll = (length, count) => {
    const value = toNum(length);
    return value > 0 && value <= 2000 && Number.isInteger(count) && count >= 1 && count <= 48 ? { value, unit: 'm', count } : null;
  };
  // "7.5*0.45 מטר" / "0.30*7.5 מטר": a width in metres beside the length - the longer side is the roll. "91 +30 מטר" is a sum that
  // no single figure states.
  if (/\d\s*\+\s*\d+(?:[.,]\d+)?\s*(?:מטר|מ(?![\p{L}]))/u.test(t)) return null;
  const sides = LENGTH_SIDES_RE.exec(t);
  if (sides && Math.min(toNum(sides[1]), toNum(sides[2])) < 1) {
    const rest = t.replace(LENGTH_SIDES_RE, ' ');
    const counted = UNIT_COUNT_RE.exec(rest);
    return roll(Math.max(toNum(sides[1]), toNum(sides[2])), counted ? Number(counted[1]) : PAIR_WORD_RE.test(rest) ? 2 : 1);
  }
  let m = LENGTH_COUNT_FIRST_RE.exec(t);
  if (m && roll(m[2], Number(m[1]))) return roll(m[2], Number(m[1]));
  m = LENGTH_COUNT_LAST_RE.exec(t);
  if (m && roll(m[1], Number(m[2]))) return roll(m[1], Number(m[2]));
  m = LENGTH_SINGLE_RE.exec(t);
  if (!m) return null;
  const rest = t.replace(LENGTH_SINGLE_RE, ' ');
  UNIT_COUNT_RE.lastIndex = 0;
  const counted = UNIT_COUNT_RE.exec(rest);
  const brand = BRAND_COUNT_RE.exec(rest);
  const count = counted ? Number(counted[1]) : PAIR_WORD_RE.test(rest) ? 2 : brand ? Number(brand[1] ?? brand[2]) : 1;
  return roll(m[1], count);
}

/** `count` packs of `perPack` pieces each. Counted in packs (value 1), like the bare "חמישייה" beside it - see the
 * file doc for why the pieces of one pack are not the `value`. */
const packOfPacks = (count, perPack) => ({ value: 1, unit: 'unit', count, perPack });

/**
 * `parseSize(name, { unitHint }) -> { value, unit, count, perPack? } | null`
 * `unit` is 'g' | 'ml' | 'unit'. `value` is per single unit (already ×1000 for kg/liter).
 * `count` is the pack size, 1 by default.
 *
 * `unitHint` (20.11.2026) is what the caller knows about how the product is measured - its concept's sizeUnit
 * ('g' | 'ml' | 'unit') - and is only ever used to read a number the name gives WITHOUT a unit: a bare "4*140"
 * is four 140 g cans of tuna, four 140 ml cans of a drink and four packs of 140 wipes. With no hint such a
 * multiplication is not a size at all (before 20.11 it was always grams, and a 5x100 pack of tissues was
 * published as "5 × 100 גרם"). `bareUnit` is the unit of that multiplication's portion when it differs from the
 * hint (a pack of rolls is counted in pieces and "2*80" on it is still grams). `cuts: false` stops the chains'
 * cut count words ("100 יחי", "24 י") from being read. A name that states its unit in full reads the same with
 * any option.
 */
// A double roll is two regular rolls, a triple three (Naor 6.12.2026, QA's stand-in audit: "גליל כפול = 2 רגילים"): the roll
// word beside "כפול" / "משולש" (never "עובי משולש", the ply), in the size and the price per roll. A name that states the
// regular count itself ("36=18 גלילים") gives it.
const ROLL_WORD = String.raw`(?:ב|ה)?(?:גליל|גלילימ|גלילי|רול|רולימ)`;
const DOUBLE_ROLL_RE = new RegExp(String.raw`(?<![א-ת])${ROLL_WORD} +(?:[^ ]+ +)?(?:כפול|כפולימ|דאבל)(?![א-ת])|(?<![א-ת])(?:כפול|כפולימ|דאבל) +${ROLL_WORD}(?![א-ת])|(?<![a-z])double roll`, 'u');
const TRIPLE_ROLL_RE = new RegExp(String.raw`(?<![א-ת])${ROLL_WORD} +(?:משולש|משולשימ|טריפל)(?![א-ת])|(?<![א-ת])(?<!עובי )(?:משולש|טריפל) +${ROLL_WORD}(?![א-ת])|(?<![a-z])triple roll`, 'u');
const FINALS = { 'ם': 'מ', 'ן': 'נ', 'ץ': 'צ', 'ף': 'פ', 'ך': 'כ' };
const normalizeName = (name) => String(name ?? '').toLowerCase().replace(/[םןץףך]/gu, (c) => FINALS[c]).replace(/["'`״׳.,()\-]/gu, ' ').replace(/\s+/gu, ' ').trim();
const ROLL_EQUALS_RE = /(?<![\d.,])(\d{1,3}) ?= ?(\d{1,3})(?![\d.,])/u;
export function regularRolls(name, size) {
  if (!size || size.unit !== 'unit' || size.perPack) return size;
  const text = normalizeName(name);
  const eq = ROLL_EQUALS_RE.exec(text);
  if (eq && new RegExp(ROLL_WORD).test(text)) {
    const [a, b] = [Number(eq[1]), Number(eq[2])];
    if ((size.count ?? 1) === Math.min(a, b)) return { ...size, count: Math.max(a, b) };
  }
  const factor = TRIPLE_ROLL_RE.test(text) ? 3 : DOUBLE_ROLL_RE.test(text) ? 2 : 1;
  return factor > 1 ? { ...size, count: (size.count ?? 1) * factor } : size;
}

export function parseSize(name, opts = {}) {
  return regularRolls(name, parseSizeOf(name, opts));
}

function parseSizeOf(name, { unitHint = null, bareUnit = unitHint, cuts = unitHint !== 'g' && unitHint !== 'ml', countFirst = false } = {}) {
  let text = narrowLitreReading(String(name ?? ''));
  if (!text.trim()) return null;
  // Eggs are never sold by volume: "12 ביצים חופש L" is egg size L, not 12 litres (3.11.2026).
  if (EGGS_RE.test(text)) text = text.replace(EGG_BARE_LITRE_RE, ' ');
  text = dropProteinWeight(dropCapacity(text).replace(SIZE_CLASS_FUSED_RE, '$1 '));
  // A product measured in metres (foil, cling wrap, baking paper) states its length: that is its size (27.11.2026).
  if (unitHint === 'm') {
    const length = readLength(text);
    if (length) return length;
  }
  text = dropDimensions(text, unitHint, bareUnit);

  const isDiaper = DIAPER_RE.test(text);
  const diaperGuarded = (cls) => isDiaper && cls.unit === 'g' && cls.factor === 1000;

  // 1. "330 מ"ל x6" style: the unit is unambiguous (bound to the first number).
  MULT_MID_RE.lastIndex = 0;
  for (let m; (m = MULT_MID_RE.exec(text)); ) {
    const cls = classifyUnit(m[2]);
    if (!cls || diaperGuarded(cls)) continue;
    const count = Math.max(1, Math.round(toNum(m[3])));
    return { value: toNum(m[1]) * cls.factor, unit: cls.unit, count };
  }

  // 2. "6*330 מ"ל" / "108x4 גר": unit trails both numbers - the smaller one is the count
  // (a count can't be fractional, so a decimal number is always the value).
  MULT_END_RE.lastIndex = 0;
  for (let m; (m = MULT_END_RE.exec(text)); ) {
    const cls = classifyUnit(m[3]);
    if (!cls || diaperGuarded(cls)) continue;
    const [raw1, raw2] = [m[1], m[2]];
    const [n1, n2] = [toNum(raw1), toNum(raw2)];
    const [int1, int2] = [isIntToken(raw1), isIntToken(raw2)];
    let count, value;
    if (int1 && !int2) [count, value] = [n1, n2];
    else if (!int1 && int2) [count, value] = [n2, n1];
    else [count, value] = n1 <= n2 ? [n1, n2] : [n2, n1];
    return { value: value * cls.factor, unit: cls.unit, count: Math.max(1, Math.round(count)) };
  }

  // 2b. "25 שקיקים * 1.5 גרם": a bag count, then the weight of one bag (COUNT_THEN_EACH_RE).
  COUNT_THEN_EACH_RE.lastIndex = 0;
  for (let m; (m = COUNT_THEN_EACH_RE.exec(text)); ) {
    const cls = classifyUnit(m[4]);
    if (!cls || diaperGuarded(cls)) continue;
    const count = Math.round(toNum(m[1]));
    const each = toNum(m[3]) * cls.factor;
    // (a volume after a count is one unit's, with or without the "*": "משקה קל קש 18 יח' 200 מ\"ל" is eighteen 200 ml
    // cartons - no chain writes a multipack's total in millilitres; a weight after a count is often the pack's total,
    // "פיתות 10 יח' 800 גרם" - backend, 6.12.2026)
    if (count > 1 && (m[2] || cls.unit === 'ml' || (cls.unit === 'g' && each <= 3 && count >= 10))) return { value: each, unit: cls.unit, count };
  }

  // 2b'. "25ש*2ג": the same bag count and bag weight with the bag noun abbreviated to ש; the count is the number, the weight
  // the measure of one piece. Only in a concept counted in pieces.
  if (unitHint === 'unit' || unitHint === 'm') {
    GLUED_BAG_EACH_RE.lastIndex = 0;
    for (let m; (m = GLUED_BAG_EACH_RE.exec(text)); ) {
      const cls = classifyUnit(m[3]);
      if (!cls || diaperGuarded(cls)) continue;
      const count = Math.round(toNum(m[1]));
      if (count > 1) return { value: toNum(m[2]) * cls.factor, unit: cls.unit, count };
    }
  }

  // 2c. "5*100 יח" / "80X3 יחידות": a pack of packs counted in pieces - the smaller number is the pack count, the
  // larger what one pack holds (20.11; read as "100 יח'" or as five 100 g units until then). See packOfPacks.
  COUNT_MULT_RE.lastIndex = 0;
  for (let m; (m = COUNT_MULT_RE.exec(text)); ) {
    const [a, b] = [toNum(m[1]), toNum(m[2])];
    const [small, big] = a <= b ? [a, b] : [b, a];
    if (small >= 1 && small <= 24) return small === 1 ? { value: 1, unit: 'unit', count: big } : packOfPacks(small, big);
  }

  // 2d. A unit-less "4*140" / "4x140" (11.10, Naor's receipt: nine tuna four-packs were stored as one 560 g can
  // because the chain's quantity field carries the pack TOTAL and the name's own "4*140" had no unit). A small
  // integer times a much larger one is a pack of that many portions. What a portion is measured in is not in
  // the name, so it is read only with the caller's `unitHint` (20.11): grams were assumed until then, which
  // published tissues, wipes and food bags by the gram. Dimensions ("37*42" baking paper) fail the small-side
  // bound; "10*25" fails the 5x spread.
  // A name that also counts its pieces outright ("נייר אפיה 50 יח 37*4") has said its size: the multiplication there
  // is the sheet's sides.
  UNIT_COUNT_RE.lastIndex = 0;
  const statesCount = (bareUnit === 'unit' || bareUnit === 'm') && UNIT_COUNT_RE.test(text);
  if ((bareUnit === 'g' || bareUnit === 'ml' || bareUnit === 'unit' || bareUnit === 'm') && !statesCount && !TEXTILE_RE.test(text)) {
    BARE_MULT_RE.lastIndex = 0;
    for (let m; (m = BARE_MULT_RE.exec(text)); ) {
      const [a, b] = [toNum(m[1]), toNum(m[2])];
      const [small, big] = a <= b ? [a, b] : [b, a];
      if (Number.isInteger(small) && small >= 2 && small <= 12 && big >= 20 && big <= 2000 && big >= 5 * small && Number.isInteger(big)) {
        return bareUnit === 'unit' ? packOfPacks(small, big) : { value: big, unit: bareUnit, count: small };
      }
    }
  }

  // 3. Word-form pack ("שישיית 330 מ"ל", "330 מ"ל שישייה", "זוג" on its own).
  const packMatch = PACK_WORD_RE.exec(text);
  if (packMatch) {
    const count = PACK_WORDS[packMatch[1]];
    SIZE_TOKEN_RE.lastIndex = 0;
    for (let m; (m = SIZE_TOKEN_RE.exec(text)); ) {
      const cls = classifyUnit(m[3]);
      if (!cls || diaperGuarded(cls)) continue;
      return { value: rangeValue(m) * cls.factor, unit: cls.unit, count };
    }
    if (!PLURAL_PACK_WORDS.has(packMatch[1])) return { value: 1, unit: 'unit', count };
  }

  // 4. A single plain size ("500 גרם", "1.5 ליטר", "150-200 גרם" -> first number). With `countFirst` (a non-food concept
  // counted in pieces, 3.12.2026) a count the name also states wins: the litres of "שקיות אשפה 50 ליטר 20 יח'" are one bag's.
  SIZE_TOKEN_RE.lastIndex = 0;
  for (let m; (m = SIZE_TOKEN_RE.exec(text)); ) {
    const cls = classifyUnit(m[3]);
    if (!cls || diaperGuarded(cls)) continue;
    if (countFirst) {
      UNIT_COUNT_RE.lastIndex = 0;
      const n = UNIT_COUNT_RE.exec(text);
      if (n && Math.round(toNum(n[1])) >= 2) return { value: 1, unit: 'unit', count: Math.round(toNum(n[1])) };
    }
    return { value: rangeValue(m) * cls.factor, unit: cls.unit, count: 1 };
  }

  // 5. A bare unit count with no weight/volume ("12 יח'", "מארז 4 יח", "42 יחידות"), then the weaker ways a name
  // counts its pieces, each read only where its doc comment above says it is safe.
  const counted = (raw) => { const n = Math.round(toNum(raw)); return n >= 1 ? { value: 1, unit: 'unit', count: n } : null; };
  UNIT_COUNT_RE.lastIndex = 0;
  const um = UNIT_COUNT_RE.exec(text);
  if (um) return { value: 1, unit: 'unit', count: Math.max(1, Math.round(toNum(um[1]))) };
  const pieces = unitHint === 'unit' || unitHint === 'm';
  if (cuts) {
    const cut = CUT_COUNT_RE.exec(text);
    if (cut && !/^0\d/.test(cut[1]) && !(cut[2] === 'יחידה' && toNum(cut[1]) !== 1) && counted(cut[1])) return counted(cut[1]);
  }
  const weaker = pieces ? [HINTED_COUNT_RE, IN_PACK_RE, PACK_OF_RE, LEADING_COUNT_RE, PAREN_COUNT_RE] : [IN_PACK_RE];
  for (const re of weaker) { const m = re.exec(text); if (m && counted(m[1])) return counted(m[1]); }
  const trailing = pieces ? trailingCount(text) : null;
  if (trailing) return counted(trailing[1]);

  return null;
}

/** Same unit required; compares total quantity (value×count) within ±pct. Either null -> false. */
export function sizeWithinTolerance(a, b, pct = 0.25) {
  if (!a || !b) return false;
  if (a.unit !== b.unit) return false;
  const totalA = a.value * a.count;
  const totalB = b.value * b.count;
  if (totalA === totalB) return true;
  const denom = Math.max(totalA, totalB);
  if (denom === 0) return false;
  return Math.abs(totalA - totalB) / denom <= pct;
}

function formatNum(n) {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

/** Hebrew display string: "1 ליטר", "500 גרם", "6 × 330 מ"ל", "1.5 ק"ג", "12 יח'". */
export function describeSize(size) {
  if (!size) return '';
  const { value, unit, count } = size;
  let num;
  let label;
  if (unit === 'unit') {
    // A pack of packs ("5*100 יח") shows both numbers; a plain count has no `perPack`.
    return size.perPack > 1 && count > 1 ? `${Math.round(count)} × ${formatNum(size.perPack)} יח'` : `${Math.round(count)} יח'`;
  } else if (unit === 'g') {
    if (value >= 1000) { num = value / 1000; label = 'ק"ג'; }
    else { num = value; label = 'גרם'; }
  } else if (unit === 'ml') {
    if (value >= 1000) { num = value / 1000; label = 'ליטר'; }
    else { num = value; label = 'מ"ל'; }
  } else if (unit === 'm') {
    num = value; label = 'מטר';
  } else {
    return '';
  }
  const text = `${formatNum(num)} ${label}`;
  return count > 1 ? `${count} × ${text}` : text;
}

/**
 * Package size from the chains' own price-file fields (Quantity/UnitOfMeasure/UnitQty, from
 * priceXml.js's normalizePriceItem), for the products whose name carries no size at all (half
 * the chains truncate names to ~20 characters). config/size-units.json (loaded below) is built
 * from data/local/size-unit-table.json + data/local/size-from-chain-fields-report.md
 * (10.10.2026): per chain, which UnitOfMeasure strings reliably mean what, validated against
 * parseSize(name) ground truth - NOT the UnitOfMeasurePrice field, which turned out not to need
 * checking (ramilevy's Quantity matches real package weights even though its
 * UnitOfMeasurePrice is simply ItemPrice/100 on every row, unrelated to Quantity).
 *
 * `sizeFromChainFields` handles ONE chain's ONE item; `resolveChainFieldSize` combines several
 * chains' candidates (scripts/build-products.mjs's pickSize-area fallback supplies one per chain
 * FAMILY, already deduped the way familyVotes dedupes names) into a single reliability-weighted
 * answer, or null when they disagree too evenly to trust.
 *
 * Both are called only when (a) no chain NAME yields a size (parseSize) and (b) the product's
 * FINAL isWeighted (the majority across chains, not any one chain's own flag) is false - a
 * weighed product never gets a size from these fields, an owner hard rule (10.10.2026): some
 * chains sell the very same barcode both loose-weighed and pre-packed per unit, and "isWeighted"
 * is the only source of truth for the price unit. The per-ITEM weighed flag is a second, narrower
 * guard inside `sizeFromChainFields` itself (a chain's own weighed row carries no package size
 * at all - every chain sets Quantity=1 and a fixed per-kg UnitOfMeasure on those rows regardless
 * of the real item, and a couple of chains (mck, shukcity) leak real-looking non-1 Quantities
 * into 5-33% of their weighed rows anyway) - callers must still never pass a weighed item's
 * fields in at all (scripts/build-products.mjs's groupItemsByGtin skips them at the source), the
 * `isWeighted` parameter here is a second, defensive gate, not the only one.
 */

/** Normalize a chain's `UnitOfMeasure`/`UnitQty` string before a config/size-units.json lookup:
 * strip bidi marks (mck embeds U+200E before "קילוגרם"), trim, and collapse internal whitespace
 * to one space. No Hebrew final-letter folding: every bucket string here already ends correctly
 * with its proper final letter (גרם, קילוגרם...) - folding it away would corrupt the very words
 * it is supposed to match, not normalize a real chain inconsistency. */
export function normalizeUnitOfMeasure(raw) {
  return String(raw ?? '')
    .replace(/[‎‏‪-‮]/g, '')
    .trim()
    .replace(/\s+/g, ' ');
}

const normalizeBucketKey = (key) => (key.startsWith('UQ:') ? `UQ:${normalizeUnitOfMeasure(key.slice(3))}` : normalizeUnitOfMeasure(key));

const DEFAULT_SIZE_UNITS_CONFIG = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'config', 'size-units.json');

/**
 * Loads config/size-units.json into `{ chains: Map<chainId, Map<bucketKey, entry>>, fallback:
 * Map<bucketKey, entry>, chainReliability: { [chainId]: number }, excludedChains: Set<chainId> }`.
 * `_`-prefixed keys (documentation) are skipped; every bucket key is run through
 * normalizeBucketKey so lookups never have to re-normalize the config itself.
 */
export function loadSizeUnitsConfig(file = DEFAULT_SIZE_UNITS_CONFIG) {
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  const normalizeBucket = (entries) => {
    const out = new Map();
    for (const [key, val] of Object.entries(entries ?? {})) {
      if (key.startsWith('_')) continue;
      out.set(normalizeBucketKey(key), val);
    }
    return out;
  };
  const chains = new Map();
  for (const [chainId, entries] of Object.entries(raw.chains ?? {})) {
    if (chainId.startsWith('_')) continue;
    chains.set(chainId, normalizeBucket(entries));
  }
  return {
    chains,
    fallback: normalizeBucket(raw.fallback),
    chainReliability: { ...(raw.chainReliability ?? {}) },
    excludedChains: new Set(raw.excludedChains ?? []),
  };
}

let cachedSizeUnitsConfig = null;
/** Cached default config/size-units.json, loaded once. `resetSizeUnitsConfig` (tests only) clears it. */
export function sizeUnitsConfig() { return (cachedSizeUnitsConfig ??= loadSizeUnitsConfig()); }
export function resetSizeUnitsConfig(cfg = null) { cachedSizeUnitsConfig = cfg; }

/**
 * `chainId`'s own bucket table, or the universal `fallback` table when `chainId` has no table of
 * its own (a chain not yet measured) - never a merge of the two, so a chain's deliberate omission
 * of a basis (the "יחידות" unit-count basis is trustworthy on only 3 of 14 chains; the rest simply
 * have no such bucket) is never silently restored by the fallback. `null` for a chain on
 * `excludedChains` (today: victory - its UnitOfMeasure text is corrupted on disk, literal '?'
 * bytes baked into the stored file).
 */
export function sizeUnitsTableForChain(chainId, config = sizeUnitsConfig()) {
  if (config.excludedChains.has(chainId)) return null;
  return config.chains.get(chainId) ?? config.fallback ?? null;
}

/**
 * Package size from one chain's raw price-file fields for one item. `table` is that chain's own
 * bucket map (sizeUnitsTableForChain) - a flat object also works for ad-hoc tests. `unitPrice`/
 * `price` are accepted for signature stability but unused: the per-bucket trust already lives in
 * config/size-units.json's `chainReliability`, validated offline against parseSize(name) ground
 * truth, not against UnitOfMeasurePrice (see the file doc above for why that field isn't it).
 *
 * Returns null for a weighed item, a non-positive/missing quantity, a missing table, or a bucket
 * the table doesn't define. Tries `UQ:<unitQty>` only when the `unitOfMeasure` lookup itself comes
 * up empty (hazihinam: UnitOfMeasure is blank on every row, but UnitQty still carries the family word).
 */
export function sizeFromChainFields({ quantity, unitOfMeasure, unitQty, unitPrice, price, isWeighted = false } = {}, table) {
  if (isWeighted) return null;
  if (!(Number(quantity) > 0)) return null;
  if (!table) return null;
  const get = (table instanceof Map) ? (k) => table.get(k) : (k) => table?.[k];
  const uomKey = normalizeUnitOfMeasure(unitOfMeasure);
  let entry = uomKey ? get(uomKey) : undefined;
  if (!entry && unitQty) entry = get(`UQ:${normalizeUnitOfMeasure(unitQty)}`);
  if (!entry) return null;
  const scale = entry.scale ?? 1;
  if (entry.quantityIs === 'count') {
    return { value: 1, unit: entry.unit ?? 'unit', count: Math.max(1, Math.round(quantity * scale)) };
  }
  const value = quantity * scale;
  if (!(value > 0)) return null;
  // No grocery package is over 20 kg / 20 L: a chain that writes Quantity 1320 on a "ליטר" basis (a 4x330 ml
  // beer pack, read as 1,320 L) is a data slip, and null is right - a size the customer would laugh at never
  // enters the catalog (local build 10.10: one product in 8,827).
  if (value > 20000) return null;
  return { value, unit: entry.unit, count: 1 };
}

/**
 * Reliability-weighted majority over several chains' `sizeFromChainFields` candidates.
 * `candidates`: `[{ size: {value, unit, count} | null, weight: number }]` - one entry per chain
 * FAMILY (the caller dedupes siblings before calling this, same as familyVotes dedupes names),
 * `weight` = that chain's config/size-units.json `chainReliability`.
 *
 * Candidates are grouped by unit and by total amount (value×count) within 5% of each other; the
 * group with the highest summed weight wins and its highest-weight member is returned. When the
 * runner-up group's weight is within 0.15 of the winner's AND the two groups' totals differ by
 * more than 5%, the result is null - too evenly contested to trust, rather than guessed (the
 * product is left for review, never blocking the build).
 */
export function resolveChainFieldSize(candidates) {
  const usable = (candidates ?? []).filter((c) => c?.size && c.weight > 0);
  if (!usable.length) return null;
  const groups = [];
  for (const { size, weight } of usable) {
    const total = size.value * (size.count || 1);
    const group = groups.find((g) => g.unit === size.unit && Math.abs(total - g.total) / Math.max(total, g.total) <= 0.05);
    if (group) {
      group.weight += weight;
      if (weight > group.bestWeight) { group.bestWeight = weight; group.bestSize = size; }
    } else {
      groups.push({ unit: size.unit, total, weight, bestWeight: weight, bestSize: size });
    }
  }
  groups.sort((a, b) => b.weight - a.weight);
  const [winner, runnerUp] = groups;
  if (runnerUp && Math.abs(winner.weight - runnerUp.weight) <= 0.15) {
    const diff = Math.abs(winner.total - runnerUp.total) / Math.max(winner.total, runnerUp.total);
    if (diff > 0.05) return null;
  }
  return winner.bestSize;
}
