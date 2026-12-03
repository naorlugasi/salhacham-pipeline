import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts, assignConcept, conceptById } from '../src/catalog/concepts.js';
import { categorize } from '../src/catalog/categorize.js';
import { compatible } from '../src/pricing/substituteRules.js';

/**
 * 20.11.2026 - five named concept defects from the receipt audit (five real receipts run through the engine,
 * receipt-audit-2026-11-20/PLAN.md stage 1). Every name below is a real chain name from
 * data/prices/*\/catalog.full.json; each fix carries the capture and the near-miss that must not move.
 * Measured over 115,941 chain and product names (scripts/concept-round.mjs --raw): 261 names change concept,
 * 23 conflicts fewer, none introduced; 117 of 50,241 barcodes change concept.
 */
const concepts = loadConcepts();
const is = (name, id) => assert.equal(assignConcept(name, concepts), id, `${name} -> ${id}`);
const isNot = (name, id) => assert.notEqual(assignConcept(name, concepts), id, `${name} must not be ${id}`);

// --- za-atar: the spice, not a cheese or a spread flavoured with it ------------------------------------------

test('za-atar: a cream cheese, a labaneh, a processed cheese and a spread with za\'atar are not the spice', () => {
  // The audit's line: an 80 g spice bag was offered 'שמנת זעתר 225 גרם' because a cheese is cheaper per 100 g.
  for (const name of ['שמנת זעתר 225 גרם משק יעקבס', 'לבנה עם זעתר 250 גרם', 'מון בלאן זעתר', 'גבינת מון בלאן זעתר',
    'ממרח זעתר 190 גר', 'ממרח זעתר בתוספת שמן זית נפטון', 'נפטון תערובת עם זעתר ושומשום בשמן']) isNot(name, 'za-atar');
  is('גבינת שמנת זעתר 25% 225גר', 'cream-cheese');
  is('מון בלאן גבינה מותכת למריחה עם זעתר 6% לייט', 'processed-cheese');
  is('קרקר טופז עם זעתר', 'crackers');
});

test('near-miss: the spice bag, jar and loose za\'atar stay za-atar', () => {
  for (const name of ['זעתר בשקית 80 גרם', 'זעתר מעורב שקית 80', 'זעתר ושומשום שקית 80ג רמילוי', 'תיבול זעתר בשקית מיה',
    'זעתר עם שומשום בצנצנת 100 גרם', 'זעתר במשקל']) is(name, 'za-atar');
});

// --- garlic-peeled: a peeled-garlic pack states its grams -----------------------------------------------------

test('garlic-peeled: a pack that states its weight, and the מקולף spelling, are peeled garlic', () => {
  // The inherited fresh-produce guards "גר( |$)" / "גרמ" refused every 170 g and 500 g pack, the receipt's own
  // 7290017291949 among them, and "מקולפ" sat in the none-list of the concept it describes.
  for (const name of ['שיני שום קלופות 170גר', 'שום קלוף 170 גרם', 'שיני שום קלוף 170 גרם', 'שום קלוף 170 גרם ארוז',
    'שום קלוף 500 גרם', 'שיני שום מקולף 170 גר', 'שום מקולף ארוז', 'שום קלוף 1 ק"ג']) is(name, 'garlic-peeled');
});

test('near-miss: dried flakes in a jar, pickled, frozen and whole heads are not peeled garlic', () => {
  isNot('שום פלחים בצנצנת 90 גרם', 'garlic-peeled');
  isNot('שיני שום צנצנת 330 גרם', 'garlic-peeled');
  is('שיני שום כבושים בחומץ', 'garlic-pickled');
  is('שיני שום מקולפות ומוקפאות בשקית', 'herbs-frozen-garlic');
  is('שום יבש ארוז אורגני', 'garlic');
  is('שום קלוף בצנצנת 1 קג`', 'garlic-peeled');
});

test('near-miss: fried, confit and roasted garlic cloves are a cooked product, not the peeled pack', () => {
  // The gram words used to refuse these by accident; with them gone the cooking word has to do it.
  for (const name of ['שיני שום מטוגנים 100 גר', 'שיני שום קונפי 250 גרם', 'שיני שום קלויות 200 גרם']) isNot(name, 'garlic-peeled');
});

test('garlic-peeled measures in grams: a 500 g pack is another size for a 1 kg pack, never the same', () => {
  // The concept now holds 170 g, 500 g and 1 kg packs. With sizeUnit null no size check ran at all, and tivtaam's
  // 500 g 7290019693970 at 15.9 came back as a "cheaper" 1 kg 7290011488017 (29.9) - inside the price band.
  const requireSize = conceptById('garlic-peeled').sizeUnit !== null; // what evaluateSubstitutes derives
  assert.equal(conceptById('garlic-peeled').sizeUnit, 'g');
  const pack = (name, grams) => ({ name, category: 'ירקות ופירות', conceptId: 'garlic-peeled', isWeighted: false, size: { value: grams, unit: 'g', count: 1 } });
  const kilo = pack('שיני שום קלוף 1 ק"ג', 1000);
  // From 3.12.2026 (rules.json sizeBand, Naor): smaller packs whose whole packs cover the line are an offer of another
  // size - never the same size, offer-only and confirm-only; the callers keep it only 10% cheaper per gram.
  const half = compatible({ product: kilo, candidate: pack('שום קלוף - 500 גרם ארוז', 500), requireSize, referencePrice: 29.9, candidatePrice: 15.9, purpose: 'cheaper' });
  assert.deepEqual([half.ok, half.caveats, half.sizeBand, half.confirmOnly], [true, ['other-size'], true, true]);
  const small = compatible({ product: pack('שום קלוף 500 גרם', 500), candidate: pack('שום קלוף 170 גרם', 170), requireSize, referencePrice: 16.9, candidatePrice: 9.9, purpose: 'cheaper' });
  assert.deepEqual([small.ok, small.caveats, small.sizeBand], [true, ['other-size'], true]);
  // three times the line is outside the band, and stays the single bigger pack of 29.11.2026 (offer-only, no band flag);
  // four times is refused on size
  const third = compatible({ product: pack('שום קלוף 500 גרם', 500), candidate: pack('שום קלוף 1.5 ק"ג', 1500), requireSize, referencePrice: 16.9, candidatePrice: 39.9, purpose: 'cheaper', qty: 1 });
  assert.deepEqual([third.ok, third.offerOnly, third.sizeBand], [true, true, undefined]);
  assert.equal(compatible({ product: pack('שום קלוף 500 גרם', 500), candidate: pack('שום קלוף 2 ק"ג', 2000), requireSize, referencePrice: 16.9, candidatePrice: 49.9, purpose: 'cheaper', qty: 1 }).reason, 'size');
  // Another brand's kilo is still a cheaper offer for the kilo.
  const same = compatible({ product: kilo, candidate: pack('שום קלוף 1 ק"ג ערוגו', 1000), requireSize, referencePrice: 29.9, candidatePrice: 24.9, purpose: 'cheaper' });
  assert.equal(same.ok, true);
});

// --- disposable-cups: the "diamond" and "crystal" clear plastic cups ------------------------------------------

test('disposable-cups: יהלום / קריסטל name the clear plastic cup', () => {
  // "קריסטל" was refused here only to dodge the Crystal syrup concept, which stopped claiming dishware on 11.10.
  for (const name of ['כוסות יהלום 75 יח 22', 'כוס יהלום 40יח', 'כוסות יהלום שקוף 40', 'כוס יהלום פאלאס (40)',
    'כוס קריסטל יהלום 40', 'כוס קריסטל 10OZ 18יח', 'כוסות יהלום לשתיה קרה 40']) is(name, 'disposable-cups');
});

test('near-miss: a dessert cup, a fruit dessert in a cup, a candle glass, a tray and a syrup are not drinking cups', () => {
  for (const name of ['כוס קינוח קריסטל 60', 'קינוחית יהלום כוס +מכסה', 'חתיכות אננס קינוח בכוס פלסטיק 200 גרם',
    'זוג כוסיות קריסטל לנרונים 7*3 ס"מ שקוף - אורות', 'מגש יהלום בינוני', 'מאג יהלום', 'קריסטל תפוזים 2 ליטר']) isNot(name, 'disposable-cups');
});

// --- salmon: fresh says טרי, frozen says קפוא, and neither is a can, a cheese or cat food ---------------------

test('salmon: a whole fillet that says fresh is the fresh fish, never the frozen one', () => {
  for (const name of ['פילה סלמון שלם טרי', 'פילה סלמון טרי שלם', 'פילה סלמון שלם טרי.', 'פילה דג סלמון שלם טרי',
    'פילה סלמון שלם טרי בלי עור']) is(name, 'salmon');
  // A whole FISH is not the fillet (rules.json: the salmon family never swaps whole fish for cuts), and fresh is not frozen.
  for (const name of ['דג סלמון שלם טרי.', 'דג סלמון נורבגי טרי שלם']) { isNot(name, 'salmon'); isNot(name, 'salmon-frozen'); }
});

test('near-miss: frozen stays frozen - by the word, by the cut-off word, by the kilo grade - and an unstated whole fillet stays where it was', () => {
  for (const name of ['פילה סלמון קפוא', 'פילה סלמון נורווגי ק', 'פילה סלמון שלם עם עור קפוא בדץ',
    'פילה סלמון נורבגי פרימיום קפוא 1.4-1.8', "פילה סלמון אטלנטי 1.4-1.8 אקווה צ'ילה", 'פילה סלמון שלם לפי משקל']) is(name, 'salmon-frozen');
  for (const name of ['פילה סלמון טרי', 'פילה סלמון נורווגי', 'פילה סלמון טרי פרוס שקיל']) is(name, 'salmon');
});

test('salmon: canned, cured, cheese, seasoning, patties, a head and pet food are not the fresh fish', () => {
  for (const name of ['סלמון אטלנטי במים 120ג טעמן', 'סלמון אטלנטי במי מלח', 'גרבדלקס סלמון 100 גרם', 'סלמון גרבלקס מתובל',
    'מון בלאן סלמון 120 גר', 'גבינה נורווסקי סלמון 150 גר', 'מגיק לתיבול סלמון 198 גרם', 'קציצות דג סלמון 750 גרם דלידג',
    'ראש סלמון', 'נתח בסגנון דג סלמון', 'סטארקיסט מיקס סלמון', 'שזיר סטיקס שלוקים סלמון 15*6 גרם',
    'מיאו מיקס בקר וסלמון 1.3 ק"ג', 'ויסקאס כריות סלמון 6']) isNot(name, 'salmon');
  is('סלמון אטלנטי במים 120ג טעמן', 'salmon-canned');
  is('זיתים עם סלמון 300 ג', 'olives');
  // The two cat-food brands join the central pet vocabulary (type-words.json), so they hold no human concept at all.
  for (const name of ['מיאו מיקס בקר וסלמון 1.3 ק"ג', 'ויסקאס כריות עוף 60']) {
    assert.equal(assignConcept(name, concepts), null, name);
    assert.equal(categorize(name, null), 'בעלי חיים', name);
  }
});

// --- chickpeas: the can, the frozen bag, the dry bag and the dip are four products ----------------------------

test('chickpeas-canned: cooked chickpeas in a can, jar or carton', () => {
  for (const name of ['יכין גרגירי חומוס מושרים ומבושלים', 'חומוס שלם יכין 550 ג', 'חומוס יכין 550 גרם', 'חומוס ענק יכין 550 ג',
    'יכין חומוס ענק מושרה ומבושל', 'חומוס 281 גרם A2', 'שימורי גרגרי חומוס 400 גרם', 'גרגירי חומוס במי מלח',
    'גרגרי חומוס 380ג בקופסה', 'גרגירי חומוס טטרה פק380ג', 'סוגת גרגרי חומוס מבושלים ומוכנים לאכילה']) is(name, 'chickpeas-canned');
  const c = conceptById('chickpeas-canned', concepts);
  assert.equal(c.category, 'שימורים');
  assert.deepEqual(c.family, { id: 'chickpeas-canned', name: 'גרגירי חומוס בשימורים' });
  assert.equal(c.group?.id, 'pantry-canned'); // on the cans shelf, next to peas-canned and corn
});

test('chickpeas-dry: the dry bag - and it keeps its own family id now that it has a sibling prefix', () => {
  for (const name of ['חומוס גדול 500 גרם שורש', 'חומוס לבן ענק 500ג שורש', 'חומוס ענק 500 גרם סוגת', 'מיה חומוס לבן ענק 500 גרם',
    'גרגירי חומוס אורגני 500 גרם']) is(name, 'chickpeas-dry');
  // The audit's line: these two were offered as a cheaper swap for the Yachin can.
  isNot('יכין חומוס ענק מושרה ומבושל', 'chickpeas-dry');
  isNot('גרגירי חומוס במי מלח', 'chickpeas-dry');
  const c = conceptById('chickpeas-dry', concepts);
  assert.deepEqual(c.family, { id: 'chickpeas-dry', name: 'גרגירי חומוס' });
  assert.equal(c.group?.id, 'pantry-rice-legumes-grains');
});

test('chickpeas-frozen: frozen cooked chickpeas are neither the dry bag nor the dip', () => {
  for (const name of ['גרגירי חומוס מושרים ומבושלים מוקפאים', 'גרגירי חומוס קפואים 600 גרם יכין', 'גרגירי חומוס מבושלים סנפרוסט 800 גרם',
    'גרגרי חומוס טבעפרוסט 800 כר', 'חומוס קפוא סנפרוסט 800 גרם']) is(name, 'chickpeas-frozen');
  const c = conceptById('chickpeas-frozen', concepts);
  assert.equal(c.category, 'מעדנייה');
  assert.equal(c.family.id, 'frozen');
  assert.equal(c.group?.id, 'deli-frozen');
  isNot('כדורי פלאפל מטוגנים על בסיס חומוס מתובל - קפוא', 'chickpeas-frozen');
});

test('hummus-prepared: the dip - with whole chickpeas on top too - and none of the legumes or the canned dish', () => {
  for (const name of ['חומוס צבר גרגירים בתטבילה 400 גרם', 'חומוס גרגירים "מהמטבח של אמא"', 'חומוס אורגינל עם גרגרים',
    'חומוס גרגר+שפקה250המסעדה', 'חומוס זעתר 400 גרם', 'חומוס אבו גוש 400 גרם']) is(name, 'hummus-prepared');
  for (const name of ['חומוס קון קרנה יכין 400 גרם', 'חומוס קון רנה 400 גרם', 'חומוס שלם', 'חומוס ענק סוגת 500 גרם',
    'חומוס הבית להכנת חומ', 'שימורי חומוס 400ג סוגת', 'חומוס מוקפא 800 גרם', 'גרגירי חומוס מושרים ומבושלים']) isNot(name, 'hummus-prepared');
  // near-miss: a meal that merely contains chickpeas is none of the four
  for (const name of ['טונה עם גרגירי חומוס160ג', 'ארוחת קארי גרגירי חומוס אורגני 300 גרם']) {
    for (const id of ['chickpeas-canned', 'chickpeas-dry', 'chickpeas-frozen', 'hummus-prepared']) isNot(name, id);
  }
});

// Round 9 (tree, membership): the whole hummus-prepared concept swept for members that are not the dip.
test('hummus-prepared sweep: the big dry chickpea (Maya / Selected / Indira line), the arbes jar, the chickpea tortilla and the dishes that merely name hummus are not the dip', () => {
  // Maya "חומוס גדול" in a vacuum bag is the raw dry bean (soak overnight), not a cooked or deli product.
  for (const name of ['חומוס גדול באריזת וואקום Selected', 'חומוס גדול מיה 500 גרם', 'חומוס גדול סלקטד 900', 'חומוס גדול אינדירה 1']) {
    is(name, 'chickpeas-dry');
    isNot(name, 'hummus-prepared');
  }
  is('פרי מבורך ארבעס חומוס 281 גרם', 'chickpeas-canned');
  isNot('פרי מבורך ארבעס חומוס 281 גרם', 'hummus-prepared');
  for (const name of ['טורטיה מחומוס מונבט טבעוני 4 יח', 'טורטייה מחומוס מונבט185ג']) {
    is(name, 'tortilla-wrap');
    isNot(name, 'hummus-prepared');
  }
  for (const name of ['חריימה מקרל עם חומוס', 'תבשיל הודי צאנה מסאלה עם חומוס 300 גרם', 'מיקס שעועית וחומוס הילפילד 400 גרם', 'נבטוטי חומוס אורגני', 'זרעי חומוס'])
    isNot(name, 'hummus-prepared');
  // near-misses that stay the dip: a "big" hummus tub named by its maker is not the dry bean's phrase
  for (const name of ['חומוס אבו גוש 400 גרם', 'חומוס עם רוטב חריף מהמטבח של אמא 600 גרם', 'חומוס גרגירים "מהמטבח של אמא"']) is(name, 'hummus-prepared');
});
