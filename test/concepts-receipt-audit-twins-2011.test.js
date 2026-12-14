import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConcepts, assignConcept, conceptById } from '../src/catalog/concepts.js';
import { buildProducts, yieldToStatedKind } from '../scripts/build-products.mjs';

/**
 * 20.11.2026, receipt audit round 2 - one kind split over two concepts (cause same-kind-split-across-concepts).
 *
 * The engine looks for a stand-in inside the shopper's concept, so two concepts for one kind mean "missing" at a
 * chain that sells the very thing. Seven twins, each decided from the chains' own names:
 *
 *  - cream: cream-sweet (one product) is whipping cream. Merged, id retired (test/concepts-tree-1110-dairy).
 *  - tahini: a ready tahini is tahini-salad whichever word the chain chose (ירוקה, ביתית, בלאדי חריף, a cup), and a
 *    barcode that one chain calls "סלט טחינה" is a salad at the chains that wrote only "טחינה 400 גרם".
 *  - plates: the catch-all disposable-plates took every name that said פלסטיק / חד פעמי / קריסטל, whatever its
 *    size. A name that states a size class (a word, or the diameter in inches) is that class now.
 *  - wipes: "מגבונים לניקוי כללי" and "מטליות לחות לניקוי כללי" are one product under two words (Quik prints both).
 *  - syrup: Vitaminchik is a syrup line, never a ready juice (test/concepts-tree-1110-drinks).
 *  - body wash: a liquid soap of no stated use is a body wash when another chain says so.
 *  - protein crisps: the spellings the chains print (פרכית / פריכת). No bridge: the Energy 60 g line stays where the
 *    weighted vote of its names puts it until the audit's confirmed and refuted verdicts on it are adjudicated.
 *
 * Every name is a real chain name of the 19.11 publish. Measured on those catalogs re-projected: see
 * receipt-audit-2026-11-20/phase2/r1-tr-twin-concepts.md.
 */
const concepts = loadConcepts();
const is = (name, id) => assert.equal(assignConcept(name, concepts), id, `${name} -> ${id}`);
const isNot = (name, id) => assert.notEqual(assignConcept(name, concepts), id, `${name} must not be ${id}`);

const unit = (gtin, name, price, brand = 'לא ידוע') => ({ storeItemId: gtin, code: gtin, gtin, name, brand, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [] });
const chain = (chainId, items) => ({ catalog: { chainId, storeId: '1', items }, online: null });
/** One barcode as the chains name it: `{ chainId: name }` -> the built product. */
const productOf = (gtin, names, price = 10) => {
  const chains = Object.fromEntries(Object.entries(names).map(([chainId, name]) => [chainId, chain(chainId, [unit(gtin, name, price)])]));
  return buildProducts(chains, { minChains: 1, concepts }).find((p) => p.gtin === gtin);
};

// --- the mechanism: a generic concept yields to the kind a chain did state --------------------------------------

test('yieldsTo: every id a concept yields to exists, is another concept, and does not yield back', () => {
  const declaring = concepts.filter((c) => c.yieldsTo !== undefined);
  assert.ok(declaring.length >= 2, 'tahini-raw and soap-liquid declare it');
  for (const c of declaring) {
    assert.ok(Array.isArray(c.yieldsTo) && c.yieldsTo.length, `${c.id}: yieldsTo is a non-empty list`);
    for (const id of c.yieldsTo) {
      const target = conceptById(id, concepts);
      assert.ok(target, `${c.id} yields to ${id}, which is not a concept`);
      assert.notEqual(id, c.id);
      assert.ok(!(target.yieldsTo ?? []).includes(c.id), `${c.id} and ${id} yield to each other`);
    }
  }
});

test('yieldToStatedKind: the generic winner gives way only to a kind that was voted, the most voted of them', () => {
  const votes = (o) => new Map(Object.entries(o));
  assert.equal(yieldToStatedKind('tahini-raw', votes({ 'tahini-raw': 7, 'tahini-salad': 5 }), concepts), 'tahini-salad');
  assert.equal(yieldToStatedKind('tahini-raw', votes({ 'tahini-raw': 7 }), concepts), 'tahini-raw', 'nobody said salad');
  assert.equal(yieldToStatedKind('tahini-raw', votes({ 'tahini-raw': 7, 'hummus-prepared': 1 }), concepts), 'tahini-raw', 'another concept is not a kind it yields to');
  assert.equal(yieldToStatedKind('soap-liquid', votes({ 'soap-liquid': 3, 'hand-soap': 1, 'body-wash': 2 }), concepts), 'body-wash');
  assert.equal(yieldToStatedKind('soap-liquid', votes({ 'soap-liquid': 3, 'hand-soap': 1, 'body-wash': 1 }), concepts), 'body-wash', 'a tie goes by id, like the vote');
  // One way: the stated kind never yields back to the generic reading.
  assert.equal(yieldToStatedKind('tahini-salad', votes({ 'tahini-salad': 5, 'tahini-raw': 5 }), concepts), 'tahini-salad');
  assert.equal(yieldToStatedKind('milk-3', votes({ 'milk-3': 2 }), concepts), 'milk-3', 'a concept that declares nothing is untouched');
  // The threshold is one name, on purpose: the generic reading is the SILENT one, so ten chains that wrote only
  // "טחינה 400 גרם" say nothing against the one that wrote "סלט טחינה". This holds only for a concept that declares
  // yieldsTo, which is why the declaration is kept to pairs where the generic name carries no kind word of its own.
  assert.equal(yieldToStatedKind('tahini-raw', votes({ 'tahini-raw': 10, 'tahini-salad': 1 }), concepts), 'tahini-salad', 'one stated name against ten silent ones');
  assert.equal(yieldToStatedKind('soap-liquid', votes({ 'soap-liquid': 10, 'shampoo': 4, 'body-wash': 1 }), concepts), 'body-wash', 'a louder concept it does not yield to changes nothing');
  // Only these declare it. A plain crispbread does NOT yield to the protein one: there the flavour-name
  // weight of the vote decides, and a bridge would override it. The two general pet foods joined on 22.11 (review of
  // the concept vote): "מזון לחתול" names no format, and the wet / dry concepts refuse the word מזון. The general
  // wafer joined the same day (concept leftovers): "וופל לואקר" names no shape, and a barcode one chain calls
  // "וופל מצופה" or "קוביות וופל" is that kind (the six shape leaves; never the cone or KitKat).
  // Regular shampoo joined on 9.12.2026 (Naor: kids shampoo is not regular shampoo): "סרקל שמפו ליטר" names no age.
  // 14.12.2026 (Naor, "כן, להוסיף"): conditioner, the 2-in-1 and body wash yield to their kids leaf the same way.
  assert.deepEqual(concepts.filter((c) => c.yieldsTo !== undefined).map((c) => c.id).sort(), ['body-wash', 'conditioner-hair', 'hummus-prepared', 'pet-food-cat', 'pet-food-dog', 'popcorn', 'potato-white', 'shampoo', 'shampoo-conditioner-2in1', 'soap-liquid', 'tahini-raw', 'wafers']);
  // 27.11.2026 (r5-tr-food-membership): ready hummus yields to the chickpeas a chain states ("חומוס בשקית" names read as hummus); on equal votes the kind fewer names refused wins
  assert.equal(yieldToStatedKind('hummus-prepared', votes({ 'hummus-prepared': 2, 'chickpeas-frozen': 1, 'chickpeas-canned': 1 }), concepts, new Map([['chickpeas-canned', 1]])), 'chickpeas-frozen');
  // only the kinds that carry a state word (frozen, canned): one name that reads as dry chickpeas does not turn a ready-hummus barcode into legumes
  assert.equal(yieldToStatedKind('hummus-prepared', votes({ 'hummus-prepared': 3, 'chickpeas-dry': 1 }), concepts), 'hummus-prepared');
  // 27.11.2026 (receipt audit r5): a colourless potato name is the white default; a chain that says אדום makes the barcode red.
  assert.equal(yieldToStatedKind('potato-white', votes({ 'potato-white': 6, 'potato-red': 1 }), concepts), 'potato-red');
  assert.equal(yieldToStatedKind('potato-white', votes({ 'potato-white': 6 }), concepts), 'potato-white');
});

// --- tahini ------------------------------------------------------------------------------------------------------

test('tahini-salad: the ready tahinis the chains name without the word סלט', () => {
  for (const name of ['סלט טחינה צבר 400 ג', 'טחינה אמיתית 225 גרם', 'טחינה מיוחדת 200גר', 'טחינה ירוקה 250 מונט', 'טחינה אמיתית ירוקה מונטה קרלו 250 גרם',
    'טחינה ירוקה 300 גרם', 'טחינה בלאדי עם פלפלים חריפים', 'טחינה חריפה250ג המסעדה', 'טחינה ביתית "מהמטבח של אמא"', 'גביע טחינה קלאס פוד 250 גרם']) is(name, 'tahini-salad');
});

test('tahini-raw: a name that only says טחינה, or says what the paste is made of, still reads raw', () => {
  for (const name of ['טחינה אסלי 400 גרם', 'טחינה גולמית 500 גרם רמי לוי', 'טחינה אורגנית גרין 500 ג', 'טחינה משומשום מלא אורגני', 'טחינה ירושלים 1 ק"ג',
    'טחינה אתיופית לבנה 380 גרם', 'טחינה הר ברכה 1 ק"ג']) is(name, 'tahini-raw');
});

test('tahini near-misses: a spice mix for tahini and meat strips "for tahini" are neither', () => {
  for (const name of ['דורות תיבול לטחינה ביתית 70ג', 'דורות תבל.לטחינה בית', 'רצועות לטחינה חלק קפוא ש']) { isNot(name, 'tahini-raw'); isNot(name, 'tahini-salad'); }
  isNot('סלט חצילים בטחינה 250 גרם', 'tahini-salad');
});

test('a barcode one chain calls סלט טחינה is a tahini salad at every chain (Shamir Asli 400 g, Achla 125 g)', () => {
  // 7290004944049: four chains print "טחינה אסלי 400 גרם", Machsanei Hashuk prints "סלט טחינה".
  const asli = productOf('7290004944049', { carrefour: 'טחינה אסלי 400 גרם', mck: 'סלט טחינה', osherad: 'טחינה אסלי 400 גרם', quik: 'טחינה אסלי 400 גרם', ramilevy: 'טחינה אסלי 400 גרם' });
  assert.equal(asli.conceptId, 'tahini-salad');
  assert.equal(asli.category, 'מעדנייה', 'the department follows the concept: the salads fridge, not the tins shelf');
  const achla = productOf('7290005174575', { carrefour: 'אחלה טחינה 125גר', hazihinam: 'סלט טחינה אחלה', ramilevy: 'סלט טחינה אחלה 125 גרם', shukcity: 'טחינה יום יום אחלה 125 גרם', yochananof: 'טחינה 125 משובחת' });
  assert.equal(achla.conceptId, 'tahini-salad');
  // Control: a raw tahini nobody calls a salad stays raw.
  const raw = productOf('7290010328253', { carrefour: 'טחינה גולמית אחוה 50', hazihinam: 'טחינה גולמית 100% טבעי', mck: 'אחוה טחינה גולמית' });
  assert.equal(raw.conceptId, 'tahini-raw');
});

test('the reviewed ready tahinis are pinned to tahini-salad, not to the catch-all salad or to no concept', () => {
  const records = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'config', 'products', 'verified.json'), 'utf8')).records;
  // Tzabar 400 g, Tzabar baladi 400 g, Achla 500 g, Shamir "מהמטבח של אמא" 600 g, Achla white 400 g
  for (const id of ['g7290106577282', 'g7290011800840', 'g7290104066566', 'g7290004150860', 'g7290105366047']) assert.equal(records[id].conceptId, 'tahini-salad', id);
  // deli-salad-other, where two of them sat, refuses tahini by its own rule.
  isNot('סלט טחינה צבר 400 ג', 'deli-salad-other');
  // The Yochananof own-label 400 g carries Naor's approval (27.9) and is left as he approved it.
  assert.equal(records.g7290121132510.verifiedBy, 'naor');
  assert.equal(records.g7290121132510.conceptId, null);
});

// --- disposable plates: the size class is the kind -----------------------------------------------------------------

test('a plate that states its size class is that class, whatever material word the name also carries', () => {
  for (const name of ['צלחות פלסטיק ענקיות', 'צלחות פלסטיק ענקיות שקוף', 'צלחות אמריקאיות ענק 100 יח\'', "צלחות קריסטל שקוף ענקיות 10' 75 יח' בסט וליו", 'צלחות ענקיות קריסטל - אר\' 20']) is(name, 'plate-disposable-xl');
  for (const name of ['צלחות פלסטיק גדולות', 'צלחות אמריקאיות גדול 9" 100 יח', "צלחות קריסטל שקוף גדולות 9' (100 יח') - בסט וליו", 'צלחות חד פעמיות גדולות', 'צלחות גדולה 25 יחידות טופ סטאר',
    'צלחות פלסטיק גדולות ועבות במיוחד']) is(name, 'plate-disposable-large');
  for (const name of ['צלחות מהודרות ספיר פנינה קטנות', 'צלחות קטנה 25 יח טופ סטאר', 'צלחות קטנות קריסטל - אר\' 20']) is(name, 'plate-disposable-small');
  is('צלחות לפתן 25  יח`טופ סטאר', 'plate-disposable-dessert');
});

test('a plate named by its diameter alone: 7 is small, 8 and 9 are large, 10 is giant', () => {
  for (const name of ["צלחת 7' אמריקאי פרימיום - לבן (100יח)", "טוסקנה צלחת 7' לבן 10יח", "צלחות בלה 7.5' (10 יח') לבן זהב", 'צלחות נייר 7" טיק טוק 10 יח', 'כסף צלחת 7 (25 יחידות )']) is(name, 'plate-disposable-small');
  for (const name of ["צלחת 9' אמריקאי פרימיום - לבן (100יח)", 'צלחת (9) ציבעוני 20י', 'צלחת 9 אינץ כלנית קרם', 'צלחת 9 אינץ כלנית לבן', 'צלחת 9" 1 ק 66 יחידו']) is(name, 'plate-disposable-large');
  for (const name of ["צלחת 10' אמריקאי פרימיום - לבן (100יח)", "טוסקנה צלחת 10' 10יח", "צלחות בלה 10.4' (10 יח') לבן זהב", 'צלחת 10 אינץ אינץ כלנית ורוד', 'צלחת פרח 10.25 קרם ע']) is(name, 'plate-disposable-xl');
  // The chains agree on the classes: these names carry both the word and the number.
  is('100צלחות גדולות BASIC 8"', 'plate-disposable-large');
  is('100צלחות קטנות BASIC 7"', 'plate-disposable-small');
  is("צלחות ענק 10' 20 יח", 'plate-disposable-xl');
});

test('a number that is a count, a length or part of another number is not a diameter', () => {
  isNot('צלחות דגם פנינים 10יח', 'plate-disposable-xl');
  isNot('צלחות ונציה קרם 10 יח`הנמל', 'plate-disposable-xl');
  isNot('סט צלחות ספיר 8 יח`', 'plate-disposable-large');
  is('צלחות לפתן נעימות 10', 'plate-disposable-dessert'); // a stated class is never re-read by a number
  is('צלחות פלסטיק 22 ס"מ-', 'disposable-plates');
  is('צלחות חד פעמי 100 יחידות', 'disposable-plates');
  is('צלחות פלסטיק עבות כ-17 ס"מ בצבע לבן', 'disposable-plates');
  is('צלחות קטנות 25 יח` מעורב הנמל', 'plate-disposable-small');
  // Known gap, not a wrong class: the colour "קרם" in the middle of a name is read as a filling and takes the two
  // words behind it (withoutFlavourPhrases), so what is left is "צלחות 9 יחידות" and the 9 reads as a count.
  assert.equal(assignConcept('צלחות 9 קרם ארוז 100 יחידות', concepts), null);
});

test('what the catch-all keeps: a disposable plate of no stated class; the mixed sets leave it (27.11.2026 r5-tr-nonfood-membership: a set states no disposability, they were disposable-plates)', () => {
  for (const name of ['צלחות פלסטיק 100 יחי', 'צלחות חד פעמי 100 יחידות', 'צלחות קרטון חג דגם ח', 'סט צלחות מקרטון', 'WIZ סט צלחות מהודרות']) is(name, 'disposable-plates'); // 27.11 review: a fancy (מהודרות) set is a disposable one
  for (const name of ['סט 16צלחות פלטינה זהב', 'סט16צלחות נוגה8+10 בראבו', 'סט צלחות ספירלה שקוף']) assert.equal(assignConcept(name, concepts), null, name);
  // A two-size set is no single class, and a set is never read as one by a word either.
  for (const name of ["מארז צלחות איילה 6+6יח' 7'+10' לבן", 'סט16צלחות לורן9+10 בראבו']) for (const id of ['plate-disposable-small', 'plate-disposable-large', 'plate-disposable-xl']) isNot(name, id);
  // Material still wins over size, and a character party plate is not sized from its name.
  is('צלחות ענקיות מקנה סוכר', 'plate-disposable-eco');
  for (const name of ["אקולוגית צלחת 9' (25 יח') בסט וליו", "אקולוגית צלחת 10' (25 יח') בסט וליו", '25צלחת מתכלה17ס קנה סוכר', '10צלחות גדולות מעלי דקל']) is(name, 'plate-disposable-eco');
  isNot('צלחת 10 פלסטיק - דרדסים #', 'plate-disposable-xl');
  isNot('סט צלחות פורצלן ענקיות+בינוניות שווה', 'plate-disposable-xl');
});

test('the giant American plate of the receipts and its clear twin are plate-disposable-xl; the 9-inch pack is large', () => {
  const giant = productOf('835811008729', { osherad: 'צלחות אמריקאיות ענק', victory: 'צלחות פלסטיק ענקיות' });
  const clear = productOf('7290120320345', { hazihinam: "צלחות אמריקאיות ענק 100 יח'", osherad: 'צלחות אמריקאיות ענק', victory: 'צלחות פלסטיק ענקיות שקוף' });
  const nine = productOf('7290120320338', { hazihinam: 'צלחות אמריקאיות גדול 9" 100 יח', osherad: 'צלחות אמריקאיות גדול', victory: 'צלחות פלסטיק גדולות', yochananof: 'צלחות אמריקאיות שקופ' });
  assert.equal(giant.conceptId, 'plate-disposable-xl');
  assert.equal(clear.conceptId, 'plate-disposable-xl');
  assert.equal(nine.conceptId, 'plate-disposable-large');
});

// --- wipes -------------------------------------------------------------------------------------------------------

test('cleaning wipes are one concept under both words', () => {
  for (const name of ['מטליות לחות לניקוי כללי', 'מטליות לחות לניקוי כללי ניקול 50 יחידות', 'קוויק מגבונים לניקוי כללי 50 יח בריח אושן', 'קוויק מטליות לחות לניקוי כללי בניחוח מרכך כביסה',
    'מגבונים לניקוי כללי רמי לוי 400 יחידות', 'מטליות לחות לרצפה 10 יח בריח לימון ניקול', 'מגבוני רצפה סנט מורי', 'מ.לחות לרצפה ספא10 XPO', 'מטליות לחות אנטיבקטריאלי לניקוי וחיטוי משטחים בניחוח לימון, 50 יחידות',
    'מגבוני אלכוגל ד"ר פישר לניקוי משטחים 60']) is(name, 'cleaning-wipes');
});

test('wipes near-misses: baby, face and hand wipes, and the dry cloths, are other concepts', () => {
  for (const name of ['מגבונים לחים לתינוק האגיס', 'מטליות לחות לתינוק', 'מגבוני פנים להסרת איפור', 'מגבונים לניקוי ידיים']) isNot(name, 'cleaning-wipes');
  is('מטליות רב שימושיות', 'cloth-general');
  is('מטליות רצפה', 'cloth-floor');
});

test('wet-wipes-surface is retired: the entry that keeps the id alive for rules.json takes no name', () => {
  const shell = conceptById('wet-wipes-surface', concepts);
  if (!shell) return; // deleted together with the rules.json group that names it: nothing left to hold
  assert.equal(shell.retired, 'cleaning-wipes');
  assert.ok(conceptById(shell.retired, concepts));
  assert.deepEqual(shell.match, { all: ['(?!)'] }, 'a rule that can match no name');
  assert.deepEqual(shell.synonyms, [], 'no synonym: search must not lead to an empty concept');
  for (const name of ['מטליות לחות', 'מטליות לחות לניקוי כללי', 'מ.לחות לרצפה ספא10 XPO', 'מטליות לחות לטיפול במוצרי עור']) isNot(name, 'wet-wipes-surface');
});

// --- body wash ---------------------------------------------------------------------------------------------------

test('a bare "תחליב <brand>" is a body wash; a lotion, a sunscreen or a cheese substitute says what it is', () => {
  for (const name of ['תחליב פלמוליב לומינו', 'תחליב פלמוליב אקטיב', 'תחליב נובו דבש 700 מ', 'תחליב דאב להזנה עמוק', 'תחליב פינוק קלאסי700מ']) is(name, 'body-wash');
  for (const name of ['תחליב לחות טיפול.אקנה50מ', 'תחליב גוף לעור יבש 400 מל', 'תחליב לתינוק ד"ר פישר 500 מ"ל', 'תחליב גונסונס בייבי', 'תחליב דוחה יתושים רו', 'תחליב UV ניאצינאמיד 40מל',
    'תחליב שומן צמחי מגורד בטעם מוצרלה גוש ויולייף', 'תחליב לניקוי ולטיפול במוצרי עור', 'תחליב טיפולי100מ"ל', 'תחליב עיסוי לסימני מתיחה']) isNot(name, 'body-wash');
});

test('the Luminous 750 ml pump: two chains write סבון נוזלי, one writes תחליב, and the barcode is a body wash', () => {
  const pump = productOf('8850006943595', { carrefour: 'פלמוליב סבון לומינוס', hazihinam: 'פלמוליב סבון נוזלי לומינוס מקדמיה', mck: 'פלמוליב סבון לומינוס מקדמיה 750 מל', osherad: 'תחליב פלמוליב לומינו',
    tivtaam: 'סבון נוזלי פלמוליב לומינוס מקדמיה 750 מל', shufersal: 'פלמוליב לומינוס מקדמי750' }, 21.9);
  assert.equal(pump.conceptId, 'body-wash');
  // Control: a liquid soap no chain gives a use stays a liquid soap, and one a chain calls a hand soap is a hand soap.
  assert.equal(productOf('7290016601749', { hazihinam: 'סבון נוזלי בניחוח ורדים' }).conceptId, 'soap-liquid');
  assert.equal(productOf('7290000000022', { hazihinam: 'סבון נוזלי אקווריום 500 מל', ramilevy: 'סבון ידיים אקווריום 500 מל' }).conceptId, 'hand-soap');
});

// --- protein crisps ----------------------------------------------------------------------------------------------

test('crispbread-protein: the spellings the chains print', () => {
  for (const name of ['פריכיות חלבון בטטה סגולה ובצל 60 ג', 'פריכת חלבון בטטה סגולה ואפונה 60 ג', 'פרכית חלבון בטטה סגו', 'פרו פריכיות חלבון ברביקיו 55 גרם']) is(name, 'crispbread-protein');
  isNot('חטיף חלבון עוגיות פריכות ושוק. טבעוני 60', 'crispbread-protein'); // crisp cookies, not a crispbread
});

test('the Energy 60 g crisps: the spelling fix does not move them, and no bridge overrides the weighted vote', () => {
  // Three audit verdicts (refuted 284, 497, 498) rule that the Energy crisps (chickpea, lentil, pea) are legume crisps
  // and that the flavoured Pro protein crisps are another kind; confirmed 855 / 996 say the opposite for 553029.
  // Until that is adjudicated neither barcode joins crispbread-protein. For 553036 the flavoured hazihinam name
  // carries the flavour-name weight, the vote ties with the four "חלבון" names and the tie goes by id, as before.
  const sweetPotato = productOf('7290110553036', { carrefour: 'פרכית חלבון בטטה סגו', hazihinam: 'פריכיות עם אפונה ובטטה סגולה בטעם בצל מקורמל', mck: 'פריכיות בטטה עם בצל מקורמל',
    ramilevy: 'פריכיות חלבון בטטה סגולה ובצל 60 ג', shukcity: "פריכיות חלבון בטטה סגולה ואפונה אנרג'י 60 גרם", tivtaam: 'פריכת חלבון בטטה סגולה ואפונה 60 ג' });
  assert.equal(sweetPotato.conceptId, 'crispbread-mixed-grain');
  const kale = productOf('7290110553029', { hazihinam: "אנרג'י קריספס-פריכיות חומוס, עדשים ואפונה עם קייל וסלק", ramilevy: 'פריכיות חלבון קייל חומוס ומלח 60גרם', tivtaam: 'פריכיות חלבון קייל חומוס ומלח 60 ג',
    yochananof: '*מבצע* פריכיות חלבון' });
  assert.equal(kale.conceptId, 'crackers-legume');
});

test('review 22.11: a raw tahini that also says ביתית / ירוקה stays raw; the כחול Vitaminchik spelling is a syrup', () => {
  // The ready-tahini words (ירוקה, ביתית, גביע, חריף) send a name to tahini-salad, but גולמית is the stronger word.
  for (const name of ['טחינה גולמית ביתית', 'טחינה גולמית ירוקה 500 גרם', 'טחינה גולמית 500 גרם']) is(name, 'tahini-raw');
  for (const name of ['טחינה ביתית 500', 'טחינה ירוקה', 'טחינה בלאדי חריף']) is(name, 'tahini-salad');
  // flavored-syrup refuses "חול"; the colour "כחול" is not that word (כ reads as a prefix letter at a word start).
  is("ויטמינצ'ק בטעם סודי - כחול", 'flavored-syrup');
  isNot('סירופ אגבה כחולה 660 מ"ל', 'flavored-syrup');
});

// --- cream and syrup, at the product ----------------------------------------------------------------------------

test('Tara 32% sweet cream shares a concept with the other 32% creams; a Vitaminchik bottle is a syrup at every chain', () => {
  const tara = productOf('7290114311038', { mck: 'שמנת מתוקה 32%', osherad: 'שמנת מתוקה 32% בבקבו', ramilevy: 'שמנת מתוקה טרה 250 מ"ל', yochananof: 'שמנת מתוקה להקצפה 32' });
  const tnuva = productOf('7290004125738', { carrefour: 'שמנת להקצפה 32% שף ל', hazihinam: 'שמנת עמידה מתוקה להקצפה 32%', victory: 'שמנת מתוקה להקצפה' });
  assert.equal(tara.conceptId, 'whipping-cream');
  assert.equal(tnuva.conceptId, 'whipping-cream');
  const tropi = productOf('7290118428336', { carrefour: "ויטמינצ'יק טרופי 1 ל", hazihinam: "ויטמינצ'יק טרופי בטעם מנגו, אפרסק ואננס", keshet: 'ויטמינציק טרופי 1 ל', osherad: "סירופ ויטמינצ'יק  בט" }, 13.9);
  const secret = productOf('7290122783544', { carrefour: "ויטמינצי'ק בטעם סודי", hazihinam: "ויטמינצ'ק בטעם סודי - כחול", keshet: 'ויטמינציק טעם סודי ב' }, 13.9);
  assert.equal(tropi.conceptId, 'flavored-syrup');
  assert.equal(secret.conceptId, 'flavored-syrup');
});
