import test from 'node:test';
import assert from 'node:assert/strict';
import { compatible, compileRules, variantSignature, rules } from '../src/pricing/substituteRules.js';

/**
 * 20.11.2026 - the flavour signature, from the receipt audit (five real receipts through the engine,
 * receipt-audit-2026-11-20/PLAN.md, round 1 step r1-en-variant-signature; 56 findings, three causes).
 *
 *   1. variantSignature added every word the flavour-phrase stripper removed: the brand, the line and a
 *      cut-off tail became flavours, and the same flavour of another brand was refused on `variant`.
 *      Now: a word of the vocabulary, or the ONE word right after a marker; brand and manufacturer stripped.
 *   2. Global words fired on a concept's own base, on a phrase that is not a flavour, and on two
 *      spellings of one flavour. Now: variant.exempt / variant.neutral / variant.fold in rules.json.
 *   3. The shopper's product was read from its catalogue name only, and unknown was a mismatch. Now: for
 *      a missing line the chains' names are read too, and an unstated scent passes on the shopper's side
 *      in the departments of variant.unstated - never a kind, never a taste of variant.stated.
 *
 * Every name below is a real chain or catalogue name from the 19.11 files. The first block runs on the real
 * rules.json, so an edit there that brings a finding back fails here; the mechanics run on a small rule set.
 */
const r = rules();
const sig = (name, conceptId, strip) => variantSignature(name, r, conceptId, strip);
const g = (value, count = 1) => ({ value, unit: 'g', count });
const ml = (value, count = 1) => ({ value, unit: 'ml', count });
const pack = (conceptId, category, name, size, more = {}) => ({ name, conceptId, category, isWeighted: false, size, ...more });
const judge = (purpose) => (product, candidate, more = {}) => compatible({ product, candidate, requireSize: true, purpose, ...more }, more.rules ?? r);
const missing = judge('missing');
const cheaper = judge('cheaper');
// Rulings 5 and 6 (Naor 22.11.2026): for a line the chain cannot fill, another brand's other flavour is the
// last-resort stand-in as the one difference (no other softening with it, never a kind-word, never a cut flavour of
// the candidate) - offered with the caveat, never a cheaper offer. Until 22.11.2026 it was refused on `variant`.
const OTHER_FLAVOUR = { ok: true, caveats: ['other-flavour'] };
const SNACKS = 'חטיפים וממתקים';
const PANTRY = 'שימורים';
const DRINKS = 'משקאות';
const CLEANING = 'ניקיון וטואלטיקה';

// --- 1. only the vocabulary and the word after the marker ---------------------------------------------------------

test('the brand, the line and the words after the flavour are not flavours', () => {
  // R1 row 4: Vitaminchik grape against Yachin grape, 1 litre each.
  assert.deepEqual(sig("ויטמינצ'יק ענבים 1 ליטר אסם", 'flavored-syrup'), ['ענבימ']);
  assert.deepEqual(sig('סירופ בטעם ענבים יכין 1 ליטר', 'flavored-syrup'), ['ענבימ']);
  // R3 row 49: the line name "Danish Delights" follows the flavour and no number stops the phrase.
  assert.deepEqual(sig('עוגיות בטעם חמאה Danish Delights', 'cookies-butter'), ['kind:butter-flavoured', 'חמאה']);
  assert.deepEqual(sig('עוגיות בטעם חמאה 300ג', 'cookies-butter'), ['kind:butter-flavoured', 'חמאה']);
  // R3 row 47: "פתי בר האופה מיניונים" after "בטעם שוקו".
  assert.deepEqual(sig('ביסקוויט בטעם שוקו - פתי בר האופה מיניונים', 'biscuit-petit-beurre'), ['שוקולד']);
  // R3 row 66: the Latin form word after the flavour.
  assert.deepEqual(sig("צ'יטוס בטעם גבינה PUFFS 55 גרם", 'corn-snack-other'), ['גבינה']);
  // Still read up to the first number only: the size and the pack are not flavours (1.10, 11.10).
  assert.deepEqual(sig('במבה במילוי קרם נוגט מארז 5*30', 'bamba'), ['ממולא', 'נוגט']);
  assert.deepEqual(sig('תמצית וניל טהורה'), ['וניל']);
});

test('"בטעם טבעי" and "בטעם קלאסי" name no flavour, and what follows them is not one either', () => {
  assert.deepEqual(sig('חטיף פופקורן עלית בטעם טבעי', 'popcorn'), []);
  assert.deepEqual(sig('פופקורן בטעם טבעי על', 'popcorn'), [], 'the cut-off "עלית" is not a flavour');
  assert.deepEqual(sig('מיונז חלומי בטעם קלאסי', 'mayonnaise'), []);
});

test('the word after a marker is the flavour even when the name carries it twice', () => {
  assert.deepEqual(sig('חטיף סלמון ציפס בטעם סלמון ווסאבי 70 ג', 'potato-chip-seasoned'), ['סלמונ']);
  // "קרם" that is the product opens no flavour; the scent after its own marker is still read.
  assert.deepEqual(sig('קרם ידיים בניחוח לבנדר'), ['לבנדר']);
});

test('a word the till cut is the flavour that starts with it', () => {
  assert.deepEqual(sig('סירופ יכין בטעם ענבי', 'flavored-syrup'), ['ענבימ']);
  assert.deepEqual(sig('ממרח קקאו בטעם שוקול', 'chocolate-spread'), ['שוקולד']);
  assert.deepEqual(sig("צ'יטוס פאפס בטעם גבי", 'corn-snack-other'), ['גבינה']);
  // One letter says nothing; two that fit no single flavour wait for the fuller name of the same product.
  assert.deepEqual(sig('ציטוס פופקורן בטעם ט', 'popcorn'), []);
  assert.deepEqual(sig('עוגיות דניות בטעם חמ', 'cookies-butter'), ['חמ']);
  const gouri = pack('cookies-butter', SNACKS, 'עוגיות בטעם חמאה Danish Delights', g(340), { brand: 'גורי' });
  const haifa = pack('cookies-butter', SNACKS, 'עוגיות דניות בטעם חמאה 300 גרם', g(300), { brand: 'חיפה' });
  assert.deepEqual(missing(gouri, haifa, { candidateName: 'עוגיות דניות בטעם חמ' }), { ok: true });
  // ... also when the cut name is all there is: it is matched against the shopper's own flavour.
  const grape = pack('flavored-syrup', DRINKS, 'סירופ בטעם ענבים 1 ליטר', ml(1000));
  assert.deepEqual(missing(grape, pack('flavored-syrup', DRINKS, 'סירופ פריגת בטעם ענ', ml(1000))), { ok: true });
  assert.equal(cheaper(grape, pack('flavored-syrup', DRINKS, 'סירופ פריגת בטעם פט', ml(1000))).reason, 'variant');
  assert.deepEqual(missing(grape, pack('flavored-syrup', DRINKS, 'סירופ פריגת בטעם פט', ml(1000))), OTHER_FLAVOUR, 'raspberry, read off the cut word, is another flavour');
});

test('brand and manufacturer leave the name before the flavours are read; a kind-word and a one-word flavour stay', () => {
  assert.deepEqual(sig('סירופ מייפל טהור 250 מל שקד תבור אלמנדו', 'syrup-maple'), ['מייפל', 'שקד']);
  assert.deepEqual(sig('סירופ מייפל טהור 250 מל שקד תבור אלמנדו', 'syrup-maple', ['שקד תבור']), ['מייפל']);
  assert.deepEqual(sig('מתוק וקל זהב ממתיק על בסיס אספרטיים 100 שקיות', null, ['מתוק וקל']), []);
  // The species of a sausage is "עוף" also when the brand is "עוף טוב" (kind-words read the whole name).
  assert.deepEqual(sig('נקניקיות עוף טוב עטר', 'chicken-sausage', ['עוף טוב']), ['עופ']);
  // A brand field that is itself a flavour word cannot be told from the flavour: it stays.
  assert.deepEqual(sig('תה ירוק יסמין', 'tea-green', ['יסמין']), ['יסמינ']);
  // A filler is no brand.
  assert.deepEqual(sig('יוגורט תות', null, ['כללי', 'ת']), ['תות']);
});

test('R1 row 4 / R3 rows 47, 49, 66: the same flavour of another brand is a stand-in', () => {
  const vita = pack('flavored-syrup', DRINKS, "ויטמינצ'יק ענבים 1 ליטר אסם", ml(1000), { brand: "ויטמינצ'יק" });
  const yachin = pack('flavored-syrup', DRINKS, 'סירופ בטעם ענבים יכין 1 ליטר', ml(1000), { brand: 'יכין' });
  assert.deepEqual(missing(vita, yachin, { candidateName: 'סירופ יכין בטעם ענבי' }), { ok: true });
  assert.deepEqual(cheaper(vita, yachin, { candidateName: 'סירופ יכין בטעם ענבי' }), { ok: true });
  // Another flavour of another brand: refused until 22.11.2026; rulings 5 and 6 make it the last-resort offer.
  const peach = pack('flavored-syrup', DRINKS, 'סירופ בטעם אפרסק יכין 1 ליטר', ml(1000), { brand: 'יכין' });
  assert.deepEqual(missing(vita, peach), OTHER_FLAVOUR);
  assert.equal(cheaper(vita, peach).reason, 'variant');

  const cheetos = pack('corn-snack-other', SNACKS, "צ'יטוס קראנצ' גבינה 70 גר", g(70), { brand: "צ'יטוס" });
  const puffs = pack('corn-snack-other', SNACKS, "צ'יטוס בטעם גבינה PUFFS 55 גרם", g(70), { brand: "צ'יטוס" });
  // The same flavour: PUFFS is not read as a flavour and the cut "גבי" is the full "גבינה" - no other-flavour caveat.
  for (const name of [puffs.name, "צ'יטוס פאפס בטעם גבי"]) assert.deepEqual(variantSignature(name, rules(), 'corn-snack-other').filter((w) => !w.startsWith('kind:')), ['גבינה'], name);
  // 27.11.2026 (finding 260, r2-en-kind-leftovers): Puffs against Crunch is another form, read on the
  // corn-snack-other `form` axis - refused on 'variant', never softened (test/substitutes-receipt-audit-kind-leftovers-2711.test.js).
  // Was: ok with no caveat.
  assert.deepEqual(missing(cheetos, puffs, { candidateName: "צ'יטוס פאפס בטעם גבי" }), { ok: false, reason: 'variant' });
});

// --- 2. base words, phrases, spellings ------------------------------------------------------------------------------

test('variant.fold: שוקו / שוקולד / קקאו are one flavour, and so are the singular and plural of a fruit', () => {
  for (const name of ['גטניו - פתיבר שוקו 4', 'פתי בר בטעם שוקולד 470גר', 'ביסקוויט YARYCH פתי בר קקאו 500 גר', 'אסם פתיבר שוקו']) {
    assert.deepEqual(sig(name, 'biscuit-petit-beurre'), ['שוקולד'], name);
  }
  assert.deepEqual(sig('יוגורט תותים'), sig('יוגורט תות'));
  assert.deepEqual(sig('במילוי קרם וניל עוגיות'), sig('עוגיות ממולאות וניל'), '"במילוי" and "ממולאות" are the same statement');
  // The two-word chocolates stay flavours of their own.
  assert.deepEqual(sig('חטיף חלבון GO בטעם קרמל ושוקולד לבן', 'protein-bar'), ['קרמל', 'שוקולד לבנ']);
  assert.deepEqual(sig('חטיף חלבון GO בטעם קרמל ושוקולד חלב', 'protein-bar'), ['קרמל', 'שוקולד']);

  const getanio = pack('biscuit-petit-beurre', SNACKS, 'גטניו - פתיבר שוקו 4', g(470), { brand: 'אחים גטניו' });
  const emHahita = pack('biscuit-petit-beurre', SNACKS, 'פתי בר בטעם שוקולד 470גר', g(470), { brand: 'אם החיטה' });
  assert.deepEqual(missing(getanio, emHahita), { ok: true });
  const vanilla = pack('biscuit-petit-beurre', SNACKS, 'המיניונים פתי בר האופה בטעם וניל 400 גר', g(400), { brand: 'האופה' });
  // review 27.11.2026 (rulings 5 and 6): another brand's other flavour is offered only in a variant.crossBrandFlavour concept
  assert.equal(missing(getanio, vanilla).reason, 'variant', 'vanilla is another flavour than chocolate (rulings 5 and 6: offered, labelled)');
  assert.equal(cheaper(getanio, vanilla).reason, 'variant');
});

test('variant.neutral: a phrase that holds a flavour word and is not a flavour', () => {
  assert.deepEqual(sig('שוקולד מריר 60% מוצקי קקאו עם תפוז', 'chocolate-spread'), ['שוקולד מריר', 'תפוז']);
  assert.deepEqual(sig('אגוז מוסקט טחון 20 ג', 'spice-nutmeg'), []);
});

test('a potato is never an apple: "תפוח אדמה" is read whole, is the base of the potato concepts and a kind elsewhere', () => {
  // R3 row 107: the thin fries whose name spells the potato out, against the ones that do not.
  assert.deepEqual(sig("תפוגן צ'יפס אמריקאי דק - טוגני תפוח אדמה דקים מוקפאים", 'fries-frozen'), []);
  const mama = pack('fries-frozen', 'מעדנייה', "מאמא צ'יפס דק קפוא", g(1500), { brand: 'מאמא' });
  const thin = pack('fries-frozen', 'מעדנייה', "תפוגן צ'יפס אמריקאי דק - טוגני תפוח אדמה דקים מוקפאים", g(1500), { brand: 'תפוגן' });
  assert.deepEqual(missing(mama, thin), { ok: true });
  // Where potato is one filling or one kind among others it still tells products apart, under one spelling.
  assert.deepEqual(sig('בורקס תפוח אדמה', 'bourekas-frozen'), ['תפוח אדמה']);
  assert.deepEqual(sig('בורקס תפו"א', 'bourekas-frozen'), ['תפוח אדמה']);
  assert.deepEqual(sig('סלט תפוחי אדמה במיונז', 'deli-salad-other'), ['תפוח אדמה']);
  assert.deepEqual(sig('מאסטר שף מיני ניוקי תפוח אדמה 500 גרם', 'gnocchi'), ['תפוח אדמה']);
  assert.deepEqual(sig('לה פסטה ניוקי דלעת 500 גרם', 'gnocchi'), []);
  assert.deepEqual(sig('מיץ תפוח'), ['תפוח']);
});

test("variant.exempt: a concept's own base or default taste is not a flavour inside it", () => {
  const table = [
    ['walnuts', 'אגוזים קלופים', 'אגוז מלך רבעים שקיל'],
    ['silan', 'סילאן תמרים 100% טבעי בקבוק לחיץ 350 גרם', "סילאן טבעי 100% תמר מג'הול"],
    ['bamba', 'במבה חטיף בוטנים אסם 10*25 גרם', 'מארז במבה 15*25 גרם'],
    ['seasoning-mix-chicken', 'תבלין בשקית גריל עוף 80 גרם', 'תערובת תיבול עוף T-BUL'],
    ['wafers', 'וופל במילוי קרם', 'וופל'],
  ];
  for (const [conceptId, a, b] of table) {
    assert.deepEqual(sig(a, conceptId), [], `${conceptId}: ${a}`);
    assert.deepEqual(sig(b, conceptId), [], `${conceptId}: ${b}`);
  }
  assert.deepEqual(sig('בייגלה שטוחים מלוח מ', 'pretzels'), ['kind:flat'], 'salted is what a pretzel is; its shape is still its kind');
  // Outside its concept the word is a flavour as before, and a real flavour inside it still is.
  assert.deepEqual(sig('עוגת אגוזים', 'cake-krantz'), ['אגוז']);
  assert.deepEqual(sig('וופל במילוי קרם בטעם שוקולד ללא תוספת סוכר', 'wafers'), ['שוקולד']);
  assert.deepEqual(sig('וופלים טראפלס 210 גר', 'wafers'), ['טראפלס'], 'a flavour the vocabulary lacked is a kind-word of the concept');
  assert.deepEqual(sig('במבה נוגט', 'bamba'), ['נוגט']);
  // 27.11.2026 (receipt audit 261-265, 270, 508-510; r5-en-variant-vocabulary): salted is what ready popcorn is, as for
  // pretzels - popcorn is exempt now. X139 / X140 rested on the price band as well, and that half still holds them.
  assert.deepEqual(sig('פופקורן מלוח מוכן', 'popcorn'), []);
  // Ruling X128: nor is mint in dental-picks - the mint floss pick stays ahead of an unflavoured one.
  assert.deepEqual(sig('אורביטול חוט דנטלי משולב עם קיסם בטעם מנטה', 'dental-picks'), ['kind:floss', 'מנטה']);
});

test('R1 row 17, R3 rows 62, 81, R4 row 36: the stand-ins the base word used to refuse', () => {
  const NUTS = 'פיצוחים ופירות יבשים';
  const nuts = { name: 'אגוזים קלופים', conceptId: 'walnuts', category: NUTS, isWeighted: true, size: null, brand: 'דין שיווק' };
  const shelled = { name: 'אגוזי מלך ללא קליפה', conceptId: 'walnuts', category: NUTS, isWeighted: true, size: null, brand: null };
  assert.deepEqual(missing(nuts, shelled), { ok: true });

  const silan = pack('silan', PANTRY, 'סילאן תמרים 100% טבעי בקבוק לחיץ 350 גרם', g(350));
  assert.deepEqual(missing(silan, pack('silan', PANTRY, 'סילאן בקבוק לחיץ 385 גרם', g(385))), { ok: true });
  assert.deepEqual(missing(silan, pack('silan', PANTRY, 'סילאן בקבוק לחיץ תמר 400 גרם', g(400))), { ok: true });

  const bamba = pack('bamba', SNACKS, 'במבה חטיף בוטנים אסם 10*25 גרם', g(25, 10), { brand: 'אסם' });
  assert.deepEqual(missing(bamba, pack('bamba', SNACKS, 'מארז במבה 15*25 גרם', g(25, 15), { brand: 'במבה' })), { ok: true, caveats: ['other-size'] });
  assert.equal(missing(bamba, pack('bamba', SNACKS, 'מארז במבה נוגט 15*25 גרם', g(25, 15), { brand: 'במבה' })).reason, 'variant');

  const tbul = pack('seasoning-mix-chicken', PANTRY, 'תערובת תיבול עוף T-BUL', g(120), { brand: 'טעם וריח' });
  assert.deepEqual(missing(tbul, pack('seasoning-mix-chicken', PANTRY, 'תיבול לגריל עוף תבליני מימון 100 גרם', g(100))), { ok: true });
});

test('rulings that stay: hot against not hot, salted popcorn; the sweet-and-sour jalapeno is now an offer', () => {
  // X58 / X116 / X172: plain-vinegar jalapeno slices against the sweet-and-sour ones of another brand - refused
  // until 22.11.2026; under rulings 5 and 6 (receipt audit 166 / 415) the last-resort offer, with the caveat.
  const tomer = pack('pickled-peppers', PANTRY, 'פרוסות פלפל חלפיניו בצנצנת 190גר', g(190), { brand: 'תומר' });
  const sweet = pack('pickled-peppers', PANTRY, 'פרוסות פלפל חלפיניו חריף בחומץ בטעם חמוץ מתוק', g(190), { brand: 'שקדיה' });
  assert.deepEqual(missing(tomer, sweet, { candidateName: 'פרוסות פלפל חלפיניו' }), OTHER_FLAVOUR);
  assert.equal(cheaper(tomer, sweet, { candidateName: 'פרוסות פלפל חלפיניו' }).reason, 'variant');
  // X228 (2.10): a hot salad is not offered for one that is not (deli-salad-other: rules.json variant.flavourIsKind).
  const carrot = pack('deli-salad-other', 'מעדנייה', 'סלט גזר בלימון 250 גרם', g(250));
  assert.equal(missing(carrot, pack('deli-salad-other', 'מעדנייה', 'סלט גזר חריף בלימון 300 גרם', g(300))).reason, 'variant');
  // X139 / X140, read again 27.11.2026 (r5-en-variant-vocabulary): salted ready popcorn and the natural Elite bag are one
  // taste - offered with the unconfirmed size only. The price band, the other half of X139 / X140, refused the 60 g bag
  // where it costs less than half the unsized 9.90 line (3.20 at ramilevy, 3.90 at yochananof) until owner ruling 15
  // (27.11.2026, findings 262 264 265 270 510): now offered as 'much-cheaper', confirmed by the shopper.
  const popcorn = pack('popcorn', SNACKS, 'פופקורן מלוח מוכן', null, { brand: '', basePrice: 9.9 });
  const elite = pack('popcorn', SNACKS, 'חטיף פופקורן עלית בטעם טבעי', g(60));
  assert.deepEqual(missing(popcorn, elite), { ok: true, caveats: ['size-unconfirmed'] });
  assert.deepEqual(missing(popcorn, elite, { referencePrice: 9.9, candidatePrice: 5.2 }), { ok: true, caveats: ['size-unconfirmed'] });
  assert.deepEqual(missing(popcorn, elite, { referencePrice: 9.9, candidatePrice: 3.2 }), { ok: true, caveats: ['size-unconfirmed'], confirmOnly: true, muchCheaper: true });
  // ... and of another brand, an unconfirmed size with another flavour is still two differences: no 360 g microwave
  // butter popcorn for it (the microwave is its kind, butter its kind-word).
  assert.equal(missing(popcorn, pack('popcorn', SNACKS, 'פוף פופקורן בטעם חמאה למיקרו 360 גרם', g(360), { brand: 'פוף' })).reason, 'variant');
});

// --- 3. the shopper's side: chain names, unknown scent ---------------------------------------------------------------

test('for a missing line the shopper is read from the chains\' names too (R3 rows 41, 130; R5 row 14)', () => {
  const hashachar = pack('chocolate-spread', PANTRY, 'ממרח השחר 500 גרם', g(500), { brand: 'השחר', manufacturer: 'השחר העולה' });
  const para = pack('chocolate-spread', PANTRY, 'ממרח בטעם שוקולד פרה', g(500), { brand: 'פרה' });
  // review 27.11.2026 (rulings 5 and 6): another brand's other flavour is offered only in a variant.crossBrandFlavour concept
  assert.equal(missing(hashachar, para).reason, 'variant', 'the catalogue name alone names no flavour (food: plain is not chocolate): another flavour');
  const named = { ...hashachar, names: ['השחר ממרח שוקולד חלבי 500 גר', 'ממרח השחר העולה  500גר'] };
  assert.deepEqual(missing(named, para), { ok: true });
  assert.deepEqual(missing(named, pack('chocolate-spread', PANTRY, 'ממרח קקאו בטעם שוקול', g(400), { brand: 'מיטב' })), { ok: true });
  // review 27.11.2026 (rulings 5 and 6): another brand's other flavour is offered only in a variant.crossBrandFlavour concept
  assert.equal(missing(named, pack('chocolate-spread', PANTRY, 'ממרח אגוזי לוז וקקאו', g(500))).reason, 'variant', 'hazelnut is another flavour: offered, never the same');
  assert.equal(cheaper(named, pack('chocolate-spread', PANTRY, 'ממרח אגוזי לוז וקקאו', g(500))).reason, 'variant');

  // The kind: read off the chains' names only when the catalogue name states none, and only when they agree.
  const naama = pack('processed-cheese', 'חלב וביצים', 'נעמה גבינה מותכת 25% שומן - 16 יחידות', g(240), { brand: 'נעמה' });
  // (the candidate states its fat: since ruling 10, 22.11.2026, a dairy candidate of unknown percent is refused
  // on 'percent' for a shopper's product that states one - the real Euro pack names none, receipt audit C367)
  const euro = pack('processed-cheese', 'חלב וביצים', 'גבינה מותכת משולשים 25%', g(200), { brand: 'יורו' });
  assert.equal(missing(naama, euro).reason, 'variant');
  assert.deepEqual(missing({ ...naama, names: ['נעמה חורש משולשים 240 גרם 25%'] }, euro), { ok: true });
  assert.equal(missing({ ...naama, names: ['נעמה חורש משולשים 240 גרם 25%'] }, { ...euro, name: 'גבינה מותכת משולשים' }).caveats?.[0], 'percent-unconfirmed'); // (6.12.2026, Naor ruling 4: a fat percent stated on one side only is percent-unconfirmed, confirm-only)
});

test('a cheaper offer is judged from the catalogue name as before: the chains\' names are not read (rulings X403, X502)', () => {
  const milka = pack('cookies-sandwich-filled', SNACKS, 'עוגיות מילקה סנסיישן', g(156), { brand: 'מילקה', names: ["עוגיות שוקוצ'יפס במילוי שוקולד סנסיישן"] });
  const own = pack('cookies-sandwich-filled', SNACKS, "צ'וקולטה עוגיות סנדביץ 176גר רמי לוי", g(176), { brand: 'רמי לוי' });
  assert.deepEqual(cheaper(milka, own), { ok: true });
  // review 27.11.2026 (rulings 5 and 6): another brand's other flavour is offered only in a variant.crossBrandFlavour concept
  assert.equal(missing(milka, own).reason, 'variant', 'the chains\' names say chocolate chips: another flavour, offered as such');
  const osem = pack('cookies-sandwich-filled', SNACKS, "עוגיות שוקולד צ'יפס במילוי קרם בטעם שוקולד", g(180), { brand: 'אסם' });
  assert.deepEqual(missing(milka, osem), { ok: true }, 'R5 row 14 at osherad');
});

test('a flavour that only follows a marker is carried by a name that writes the word without one', () => {
  const knorr = pack('bouillon-stock', PANTRY, 'מרק 400 טעם עוף 100% רכיבים טבעיים קנור', g(400), { brand: 'קנור', names: ['מרק בטעם עוף קנור 400ג'] });
  assert.deepEqual(missing(knorr, pack('bouillon-stock', PANTRY, 'מרק עוף רכיבים טבעיים 400 גרם', g(400))), { ok: true });
  assert.equal(missing(knorr, pack('bouillon-stock', PANTRY, 'מרק בטעם בצל 400 גרם', g(400))).reason, 'variant');
});

test('unknown passes on the shopper\'s side only: an unstated scent, outside food, for a missing line (R5 row 37)', () => {
  const soap = pack('liquid-hand-soap-general', CLEANING, 'אל סבון משאבה יוחננוף 1 ליטר', ml(1000), { brand: 'יוחננוף' });
  const lavender = pack('liquid-hand-soap-general', CLEANING, 'אל סבון בניחוח לבנדר 1 ליטר הפי דייז רמי לוי', ml(1000), { brand: 'רמי לוי' });
  const plain = pack('liquid-hand-soap-general', CLEANING, 'אל סבון 1 ליטר', ml(1000));
  assert.deepEqual(missing(soap, lavender), { ok: true, assumed: true }, 'offered, and marked so the callers rank a real match ahead');
  assert.deepEqual(missing(soap, plain), { ok: true });
  // Never the other way round, never for a cheaper offer, never a kind.
  // (a candidate that states less than the shopper is not the same product: of another brand, rulings 5 and 6
  // offer it as another flavour; a cheaper offer never)
  // review 27.11.2026 (rulings 5 and 6): another brand's other flavour is offered only in a variant.crossBrandFlavour concept
  assert.equal(missing(lavender, soap).reason, 'variant', 'a candidate that states less than the shopper is another flavour, never the same');
  assert.equal(cheaper(lavender, soap).reason, 'variant');
  // review 27.11.2026 (rulings 5 and 6): another brand's other flavour is offered only in a variant.crossBrandFlavour concept
  assert.equal(missing(lavender, pack('liquid-hand-soap-general', CLEANING, 'אל סבון בניחוח מאסק 1 ליטר', ml(1000))).reason, 'variant');
  assert.equal(cheaper(soap, lavender).reason, 'variant');
  assert.equal(missing(soap, pack('liquid-hand-soap-general', CLEANING, 'אל סבון לילדים בניחוח לבנדר 1 ליטר', ml(1000))).reason, 'variant');
  // The other softenings still apply on top.
  assert.deepEqual(missing(soap, { ...lavender, size: ml(2000) }), { ok: true, caveats: ['other-size'], assumed: true });
});

test('in food a name with no flavour word is the plain product (14.10), and a stated taste never passes', () => {
  const rice = pack('rice-basmati', PANTRY, 'אורז בסמטי 1 קג', g(1000), { brand: 'סוגת' });
  const berry = pack('rice-basmati', PANTRY, 'אורז בסמטי תות 1 קג', g(1000), { brand: 'סוגת' });
  assert.deepEqual(missing(rice, berry), { ok: true, caveats: ['other-flavour'] }, 'the same-brand last resort, as before');
  // review 27.11.2026 (rulings 5 and 6): another brand's other flavour is offered only in a variant.crossBrandFlavour concept
  assert.equal(missing(rice, { ...berry, brand: 'אחר' }).reason, 'variant', 'another brand: rice-basmati is no variant.crossBrandFlavour concept');
  assert.equal(missing(rice, { ...berry, brand: 'אחר', size: g(2000) }).reason, 'variant', 'another brand, another flavour and another size: two differences');

  // variant.stated on a small rule set: scent passes as unknown, "חריף" does not - it is another flavour (offered as
  // such since rulings 5 and 6, 22.11.2026), and so is lavender in a department where an unstated scent is plain.
  const small = compileRules({ variant: { words: ['לבנדר', 'חריפ'], stated: ['חריפ'], unstated: ['ניקיון'] } });
  // (one brand on both sides: another brand softens only in a variant.crossBrandFlavour concept, review 27.11.2026)
  const a = { name: 'תרסיס', conceptId: 'x', category: 'ניקיון', isWeighted: false, size: ml(500), brand: 'סנו' };
  assert.deepEqual(compatible({ product: a, candidate: { ...a, name: 'תרסיס לבנדר' }, requireSize: true, purpose: 'missing' }, small), { ok: true, assumed: true });
  assert.deepEqual(compatible({ product: a, candidate: { ...a, name: 'תרסיס חריף' }, requireSize: true, purpose: 'missing' }, small), OTHER_FLAVOUR);
  assert.deepEqual(compatible({ product: { ...a, category: 'מזון' }, candidate: { ...a, category: 'מזון', name: 'תרסיס לבנדר' }, requireSize: true, purpose: 'missing' }, small), OTHER_FLAVOUR);
  assert.equal(compatible({ product: a, candidate: { ...a, name: 'תרסיס חריף' }, requireSize: true, purpose: 'cheaper' }, small).reason, 'variant');
});

// --- review of 20.11: what the first cut let through -------------------------------------------------------------

test('an exemption is given only with the kind-words its newly compatible pairs showed', () => {
  // The base word used to refuse these by accident; without it they read as the plain product.
  // Not exempt until their kinds are written: a sea-salt or peel bar is not the plain dark one, date paste is
  // not whole dates, sugared hazelnuts are not natural ones.
  // (chocolate-bar-dark is exempt from 27.11.2026: its kind-words are written - a sea-salt, peel or nut bar still
  // reads its kind-word, test/substitutes-ruling-orders-2711.test.js)
  // (6.12.2026: a concept that is itself a mix exempts 'מיקס' alone - variant.fold._מיקס - which none of these kinds is about)
  for (const id of ['dates', 'chocolate-bar-white', 'chocolate-bar-milk', 'cashews', 'pecans', 'hazelnuts', 'nuts-mix']) assert.ok(![...(r.variantExempt.get(id) ?? [])].some((w) => w !== 'מיקס'), id);
  // ...and the kinds the folded spellings uncovered there (תמר / תמרים, שוקו / שוקולד / קקאו) are written.
  assert.deepEqual(sig('מחית תמרים 500 גר', 'dates'), ['מחית', 'תמר']);
  assert.deepEqual(sig('תמרים מרוסקים 500 גרם', 'dates'), ['מרוסק', 'תמר']);
  assert.deepEqual(sig("מארז תמר מג'הול 400 גרם", 'dates'), ['kind:medjool', 'תמר']);
  assert.deepEqual(sig('לינדט אקסלנס שבבי מלח', 'chocolate-bar-dark'), ['מלח']);
  // (27.11.2026, narrowed after review the same day: only the bare 'שוקולד' is exempt in chocolate-bar-dark - 'שוקולד מריר'
  // is still read, so a bar stating nothing is not the dark bar; the kind-words stay)
  assert.deepEqual(sig('קליפות הדר מצופות בשוקולד 200 גרם', 'chocolate-bar-dark'), ['קליפות']);
  assert.deepEqual(sig('שוקולד מריר אגוזי לו', 'chocolate-bar-dark'), ['אגוז', 'שוקולד מריר'], 'the construct plural is a spelling of the nut');
  assert.deepEqual(sig('WAWEL 43% שוקולד מריר', 'chocolate-bar-dark'), ['שוקולד מריר']);
  // The brand between the two words of the base does not split it (ruling X71: a white bar keeps its stand-ins).
  assert.deepEqual(sig('שוקולד פרה לבן 100 גרם', 'chocolate-bar-white', ['פרה']), sig('שוקולד לבן עם שבבי ק', 'chocolate-bar-white'));

  const of = (conceptId, category) => (name, more = {}) => ({ name, conceptId, category, isWeighted: false, size: null, ...more });
  // (an earlier check - form, percent - may be the one that answers; what matters here is the signatures differ)
  const refused = (a, b) => {
    assert.notDeepEqual(sig(a.name, a.conceptId), sig(b.name, b.conceptId), `${a.name} / ${b.name}`);
    assert.equal(missing(a, b, { requireSize: false }).ok, false, `${a.name} -> ${b.name}`);
    assert.equal(missing(b, a, { requireSize: false }).ok, false, `${b.name} -> ${a.name}`);
  };
  const walnut = of('walnuts', PANTRY);
  const whole = walnut('אגוזי מלך 150 גר');
  for (const other of ['שמן אגוזי מלך 1 ליטר', 'מיקס אגוזים מונדיאל', 'אגוזי נמר קלופים לל"ג300', 'אגוז מלך גרוס 100 גר', 'אגוזי מלך טחונים 100', 'פאי אגוזים', 'צבע קולסטון קיט אגוז']) refused(whole, walnut(other));
  assert.deepEqual(missing(whole, walnut('אגוז מלך 250 גר'), { requireSize: false }), { ok: true });
  assert.deepEqual(missing(walnut('אגוז מלך גרוס 100 גר'), walnut('אגוזי מלך גרוסים מיה 100 גרם'), { requireSize: false }), { ok: true }, 'ground for ground, either spelling');

  const silan = of('silan', PANTRY);
  refused(silan('סילאן טבעי לחיץ 400 גרם'), silan('ממרח שומשום עם סילאן'));
  // "סירופ סילאן" stays a silan (the audit's finding 501 names it as a valid stand-in).
  assert.deepEqual(missing(silan('סילאן טבעי לחיץ 400 גרם'), silan('סירופ סילאן לחיץ 360 גרם'), { requireSize: false }), { ok: true });

  const pretzel = of('pretzels', SNACKS);
  refused(pretzel('בייגלה מרוקאי מתוק'), pretzel('ממרח בייגלה מתוק מלוח פרווה 700 גר'));
  // "מקלות מתוקים" read no taste at all: the plural was not a spelling of מתוק, and מלוח no longer told them apart.
  assert.deepEqual(sig('חטיף בייגלה (סולומקה) מקלות מתוקים 300 ג', 'pretzels'), ['kind:sticks', 'מתוק']);
  // Sweet against salted sticks is a flavour of the vocabulary (variant.stated), not a kind-word: of another brand
  // the last-resort offer since rulings 5 and 6 (22.11.2026), never the same product.
  assert.notDeepEqual(sig('בייגלה מקלות מלוחים אסם 400 גרם', 'pretzels'), sig('חטיף בייגלה (סולומקה) מקלות מתוקים 300 ג', 'pretzels'));
  // review 27.11.2026 (rulings 5 and 6): another brand's other flavour is offered only in a variant.crossBrandFlavour concept
  assert.equal(missing(pretzel('בייגלה מקלות מלוחים אסם 400 גרם'), pretzel('חטיף בייגלה (סולומקה) מקלות מתוקים 300 ג'), { requireSize: false }).reason, 'variant');
  assert.equal(cheaper(pretzel('בייגלה מקלות מלוחים אסם 400 גרם'), pretzel('חטיף בייגלה (סולומקה) מקלות מתוקים 300 ג'), { requireSize: false }).reason, 'variant');
  // The kind-words stay apart from any other brand: walnut oil, mixed nuts, a walnut pie are never "another flavour".
  assert.equal(missing(whole, walnut('מיקס אגוזים מונדיאל'), { requireSize: false }).reason, 'variant');
  assert.deepEqual(sig('פופקורן שקיות מלוחות', 'popcorn'), [], 'salted is ready popcorn itself (exempt since 27.11.2026)');
  assert.deepEqual(sig('פופקורן שקיות מלוחות', 'pretzels'), [], 'the plural folds to the exempt word');
  assert.deepEqual(sig('פופקורן שקיות מלוחות', 'potato-chips'), ['מלוח'], 'outside the exempt concepts the plural is still מלוח');

  const mix = of('seasoning-mix-chicken', PANTRY);
  refused(mix('תערובת תיבול גריל עוף'), mix('תערובת תבליני לעוף טעם חרדל 500 גר מחייב'));
  refused(mix('תערובת תיבול גריל עוף'), mix('תערובת תיבול לעוף ולדג'));
  assert.deepEqual(sig('תערובת תיבול לעוף ודג 77 גר', 'seasoning-mix-chicken'), ['דג']);

  assert.deepEqual(sig('במבה בומבה 60 גר אסם', 'bamba'), ['בומבה']);
});

test('a flavour cut to one letter is unknown, not "no flavour": refused on the candidate\'s side', () => {
  const pretzel = (name, more = {}) => ({ name, conceptId: 'pretzels', category: SNACKS, isWeighted: false, size: g(300), brand: 'אסם', ...more });
  const salted = pretzel('בייגלה שטוחים עם מלח', { brand: 'מאיר בייגל' });
  const thai = pretzel('בייגלה שטוחים בטעם ת');
  // The signature itself carries no junk letter (attrs.flavour is built from it).
  assert.deepEqual(sig('בייגלה שטוחים בטעם ת', 'pretzels'), ['kind:flat']);
  // Candidate side: the name says there is a flavour and not which one - never the plain product.
  assert.equal(missing(salted, thai).reason, 'variant');
  assert.equal(cheaper(salted, thai).reason, 'variant');
  // ...also when the chain's own name spells the flavour out behind a bare "טעם".
  assert.deepEqual(missing({ ...salted, brand: 'אסם' }, thai, { candidateName: 'בייגלה שטוחים טעם תאילנדי 270 גרם' }), OTHER_FLAVOUR, 'settled: Thai is another flavour');
  // (of another brand refused: pretzels is no variant.crossBrandFlavour concept, review 27.11.2026)
  assert.equal(missing(salted, thai, { candidateName: 'בייגלה שטוחים טעם תאילנדי 270 גרם' }).reason, 'variant');
  // The chain's fuller name settles the letter, and then the same flavour is the same product.
  assert.deepEqual(missing(pretzel('בייגלה שטוחים תאילנדי 300 גרם', { brand: 'אחר' }), thai, { candidateName: 'בייגלה שטוחים טעם תאילנדי 270 גרם' }), { ok: true });
  // A vocabulary flavour in another name of the same product settles it too.
  const rugelach = (name, more = {}) => ({ name, conceptId: 'cookies-rugelach', category: SNACKS, isWeighted: false, size: g(400), ...more });
  assert.deepEqual(missing(rugelach('רוגלך שוקולד 400 גרם'), rugelach('רוגלך ירושלמי בטעם ש'), { candidateName: 'רוגלך ירושלמי שוקולד 400 גרם' }), { ok: true });
  assert.equal(missing(rugelach('רוגלך שוקולד 400 גרם'), rugelach('רוגלך ירושלמי בטעם ש')).reason, 'variant', 'the other product never settles a candidate\'s cut letter');
  // A pack word is no answer to the letter ("שקית" does not settle "בטעם ש").
  assert.equal(missing(rugelach('רוגלך 400 גרם'), rugelach('רוגלך ירושלמי בטעם ש'), { candidateName: 'רוגלך ירושלמי שקית 400 גרם' }).reason, 'variant');
});

test('"בניחוח ק" is the classic one when another name of the same product says so (rulings X82 / X148)', () => {
  const wash = (name, more = {}) => ({ name, conceptId: 'body-wash', category: CLEANING, isWeighted: false, size: ml(700), ...more });
  const dove = wash('דאב תחליב רחצה 700 מ"ל', { brand: 'דאב' });
  const pinuk = wash('תחליב רחצה פינוק קלאסי 700 מ"ל', { brand: 'פינוק' });
  assert.deepEqual(missing(dove, pinuk, { candidateName: 'תחליב פינוק בניחוח ק' }), { ok: true });
  // With nothing to settle it, the cut scent is at worst another line: body wash is in rules.json otherLine since
  // 6.12.2026, so it is 'other-line', confirm-only (refused before)
  assert.deepEqual(missing(dove, wash('תחליב פינוק בניחוח ק', { brand: 'פינוק' })), { ok: true, caveats: ['other-line'], confirmOnly: true });
  // The flavour that settles it may sit behind an attached letter ("יסמין ולבנדר" for "בניחוח ל").
  const soap = (name, more = {}) => ({ name, conceptId: 'liquid-hand-soap-general', category: CLEANING, isWeighted: false, size: ml(1000), ...more });
  assert.deepEqual(missing(soap('אל סבון 1 ליטר'), soap('אל סבון יסמין ולבנדר'), { candidateName: 'אל סבון כיף בניחוח ל' }), { ok: true, assumed: true });
  // "קרם ב" is a cream-coloured spoon whose name was cut, not a filling cut to one letter.
  const spoon = (name) => ({ name, conceptId: 'disposable-cutlery', category: CLEANING, isWeighted: false, size: null });
  assert.deepEqual(missing(spoon('כפיות 50 יח שקוף/קרם עבה במיוחד'), spoon('כפיות איכותיות קרם ב'), { requireSize: false }), { ok: true });
});

test('a taste a name denies is not that taste: "לא חריפים" is the not-hot jar, and the plural is a spelling of the taste', () => {
  assert.deepEqual(sig('פלפלים ירוקים כבושים לא חריפים סרה 600 גרם', 'pickled-peppers'), sig('פלפלים ירוקים כבושים סרה 600 גרם', 'pickled-peppers'));
  assert.ok(sig('פלפלים צהובים חריפים כבושים 180גר', 'pickled-peppers').includes('חריפ'));
  assert.ok(sig('נקניקיות מרגז חריפות 500 גר', 'sausage-merguez').includes('חריפ'));
  assert.ok(sig('מקלות תירס מתוקים', 'corn-snack-other').includes('מתוק'));
});

test('a cut flavour on the shopper\'s side is unknown: a missing line only, never a stated taste, never a cheaper claim', () => {
  // (one brand: another brand's other flavour is offered only in a variant.crossBrandFlavour concept, review 27.11.2026)
  const pretzel = (name, more = {}) => ({ name, conceptId: 'pretzels', category: SNACKS, isWeighted: false, size: g(300), brand: 'אסם', ...more });
  const thai = pretzel('בייגלה שטוחים בטעם ת');
  assert.deepEqual(missing(thai, pretzel('בייגלה שטוחים עם מלח')), { ok: true, assumed: true });
  assert.equal(cheaper(thai, pretzel('בייגלה שטוחים עם מלח')).reason, 'variant');
  assert.deepEqual(missing(thai, pretzel('בייגלה שטוחים בטעם וניל')), OTHER_FLAVOUR, 'a flavour that does not start with the letter is known to be another');
  assert.deepEqual(missing(thai, pretzel('בייגלה שטוחים חריף')), OTHER_FLAVOUR, 'variant.stated: known to be another');
  assert.equal(cheaper(thai, pretzel('בייגלה שטוחים חריף')).reason, 'variant');
  // Settled by the chains' names, it is known - and the plain one is then another flavour.
  const known = { ...thai, names: ['בייגלה שטוחים טעם תאילנדי 270 גרם'] };
  assert.deepEqual(missing(known, pretzel('בייגלה שטוחים עם מלח')), OTHER_FLAVOUR);
  assert.deepEqual(missing(known, pretzel('בייגלה שטוחים תאילנדי')), { ok: true });
});

test('variant.unstatedExcept: a shade is not an unstated scent (hair dye, lipstick, nail polish, perfume)', () => {
  const BEAUTY = 'טיפוח ויופי';
  const of = (conceptId) => (name) => ({ name, conceptId, category: BEAUTY, isWeighted: false, size: null });
  const verdict = (conceptId, a, b) => missing(of(conceptId)(a), of(conceptId)(b), { requireSize: false });
  assert.equal(verdict('hair-color', 'קולור נטורלס 1 שחור', 'קולסטון 306/7 חום שוקולד').reason, 'variant');
  assert.equal(verdict('hair-color-excellence', 'אקסלנס 1 שחור', 'אקסלנס 6.7 חום שוקולד').reason, 'variant', 'hair-color* covers the twin concepts');
  assert.equal(verdict('lip-stick', '200-LIP SHINE', 'שפתון חמוציות').reason, 'variant');
  assert.equal(verdict('nail-polish', 'לק 12', 'לק קרמל').reason, 'variant');
  assert.equal(verdict('perfume', 'א.ד.ט לאישה 100 מל', 'א.ד.ט לאישה וניל 100 מל').reason, 'variant');
  // The same department, a concept where the word is a scent: unknown still passes on the shopper's side.
  assert.deepEqual(verdict('skin-hand-cream', 'קרם ידיים 100 מל', 'קרם ידיים לבנדר 100 מל'), { ok: true, assumed: true });
  for (const id of ['hair-color', 'hair-color-spray', 'lip-stick-liquid', 'lip-gloss', 'nail-polish-gel', 'makeup-primer', 'foundation', 'perfume']) {
    const a = of(id)('מוצר'); const b = of(id)('מוצר דבש');
    assert.equal(missing(a, b, { requireSize: false }).reason, 'variant', id);
  }
  // On a small rule set: exact id, prefix, and a rule set without the key reads as before.
  const base = { words: ['לבנדר'], unstated: ['ניקיון'] };
  const p = (conceptId) => ({ name: 'תרסיס', conceptId, category: 'ניקיון', isWeighted: false, size: null });
  const run = (conceptId, variant) => compatible({ product: p(conceptId), candidate: { ...p(conceptId), name: 'תרסיס לבנדר' }, requireSize: false, purpose: 'missing' }, compileRules({ variant }));
  assert.deepEqual(run('dye', base), { ok: true, assumed: true });
  assert.equal(run('dye', { ...base, unstatedExcept: ['dye'] }).reason, 'variant');
  assert.equal(run('dye-spray', { ...base, unstatedExcept: ['dye*'] }).reason, 'variant');
  assert.deepEqual(run('soap', { ...base, unstatedExcept: ['dye*'] }), { ok: true, assumed: true });
});

// --- the rule file ------------------------------------------------------------------------------------------------

test('rules.json: the new vocabularies compile, and a rule set without them reads as before', () => {
  assert.ok(r.variantFold.get('שוקו') === 'שוקולד' && r.variantFold.get('קקאו') === 'שוקולד');
  assert.ok(r.variantExempt.get('silan').has('תמר'));
  // popcorn is exempt since 27.11.2026 (r5-en-variant-vocabulary); mint in dental-picks is not (X128)
  assert.ok(r.variantExempt.get('popcorn').has('מלוח') && ![...(r.variantExempt.get('dental-picks') ?? [])].some((w) => w !== 'מיקס')); // (6.12.2026: non-food concepts exempt 'מיקס' alone)
  assert.ok(r.variantStated.has('חריפ') && r.variantStated.has('מלוח'));
  assert.ok(!r.variantUnstated.has('שימורים') && !r.variantUnstated.has('חטיפים וממתקים'));

  const bare = compileRules({ variant: { words: ['שוקולד', 'שוקו', 'תמר'] } });
  assert.deepEqual(variantSignature('פתי בר שוקו', bare), ['שוקו']);
  assert.deepEqual(variantSignature('סילאן תמר', bare, 'silan'), ['תמר']);
  assert.throws(() => compileRules({ variant: { fold: { 'שוקולד': ['שוקו'], 'קקאו': ['שוקו'] } } }), /two flavours/);
  assert.throws(() => compileRules({ variant: { fold: { 'שוקולד': ['שוקו'], 'שוקו': ['קקאו'] } } }), /both a flavour and a spelling/);
});

test('body-wash: "שמן" (oil) is not read as "מן" (men) behind a prefix letter', () => {
  assert.deepEqual(sig('תחליב רחצה בתוספת שמן קוקוס פינוק 700 מ"ל', 'body-wash'), ['קוקוס', 'שמנ']);
  assert.deepEqual(sig("ג'ל רחצה לגבר במבוק קרמה מן 700 מ\"ל", 'body-wash'), ['kind:men']);
});
