import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConcepts, assignConcept, readConcepts, matchingConcepts, conceptRefines } from '../src/catalog/concepts.js';
import { categorize } from '../src/catalog/categorize.js';
import { buildProducts, conceptVote, yieldToStatedKind, shelfWithoutConcept } from '../scripts/build-products.mjs';

/**
 * 22.11.2026, receipt audit round 2 - the concept vote of a barcode (causes pickconcept-vote-rules and
 * concept-nulled-by-category-guard-or-pin).
 *
 * A barcode is named by up to fourteen chains and each name is read on its own. Until now a name could only vote
 * FOR a concept: a name the concept's own exclusions rejected counted as silence, and a tie between two concepts
 * went to whichever id sorts first. So one terse name gave a jar of nut sauce the loose-walnut concept against two
 * names that say sauce, and sliced Gush Halav sat in yellow-cheese-block because "block" sorts before "sliced".
 *
 *  - readConcepts: `refused` = the concepts whose positive rules accept the name and whose exclusions reject it.
 *  - conceptVote: a concept more names refuse than vote for is out; a refusal by a rival reading on the same shelf
 *    (or by the vegan / pet scope) counts against the concept in the ranking; a tie is never the alphabet.
 *  - fresh and frozen twins are one candidate in the vote; the state word decides the side afterwards.
 *  - a few exclusion words that the refusals showed to be too wide.
 *  - frozen fries keep their concept's department (the snack word צ'יפס is the concept's own word).
 *
 * Every name is a real chain name of the 19.11 publish. Measured on those catalogs re-projected: see
 * receipt-audit-2026-11-20/phase2/r1-tr-concept-vote-pins.md.
 */
const concepts = loadConcepts();
const is = (name, id) => assert.equal(assignConcept(name, concepts), id, `${name} -> ${id}`);
const named = (...names) => names.map((name, i) => ({ chain: `c${i}`, name, brand: null }));
const vote = (...names) => conceptVote(named(...names), concepts, null);

const unit = (gtin, name, price, brand = 'לא ידוע') => ({ storeItemId: gtin, code: gtin, gtin, name, brand, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [] });
const chain = (chainId, items) => ({ catalog: { chainId, storeId: '1', items }, online: null });
const productOf = (gtin, names, price = 10, report = undefined) => {
  const chains = Object.fromEntries(Object.entries(names).map(([chainId, name]) => [chainId, chain(chainId, [unit(gtin, name, price)])]));
  return buildProducts(chains, { minChains: 1, concepts, report }).find((p) => p.gtin === gtin);
};

test('readConcepts: a name the exclusions reject is refused, not merely unmatched', () => {
  const sauce = readConcepts('רוטב אגוזי לוז עם קקאו 375 גר', concepts);
  assert.deepEqual(sauce.hits.map((c) => c.id), []);
  assert.ok(sauce.refused.some((c) => c.id === 'walnuts'), 'the nut concept would take it but for the word it rules out');
  assert.deepEqual(sauce.scoped, [], 'no product-wide scope is involved');
  // a name the concept's positive rules do not accept says nothing about it
  assert.ok(!readConcepts('חלב 3% 1 ליטר', concepts).refused.some((c) => c.id === 'walnuts'));
  // the vegan scope is a refusal too, and is reported as a scope
  const vegan = readConcepts('גבינה פרוסות בסגנון צדר טבעוני 200 ג', concepts);
  assert.ok(vegan.refused.some((c) => c.id === 'cheddar-cheese') && vegan.scoped.some((c) => c.id === 'cheddar-cheese'));
  // matchingConcepts and assignConcept read exactly as before
  assert.deepEqual(matchingConcepts('גבינה צהובה עמק 28% 200 גרם', concepts).map((c) => c.id), readConcepts('גבינה צהובה עמק 28% 200 גרם', concepts).hits.map((c) => c.id));
  assert.deepEqual(readConcepts('', concepts), { hits: [], refused: [], scoped: [] });
});

test('a concept more names refuse than vote for is out: one terse name does not carry the barcode', () => {
  // 7290106777460 (19.11): carrefour's name reads as walnuts, the two full names say it is a sauce
  const v = vote('רוטב בלגה BELGA אגוז', 'רוטב אגוזי לוז עם קקאו 375 גר', 'בלגה רוטב אגוזי לוז עם קקאו 375 גר');
  // 27.11.2026 (r5-tr-food-membership): walnuts' none now carries רוטב, so the terse name no longer votes for walnuts at all (was 1 vote against 2 refusals; now 0 against 3)
  assert.equal(v.counts.get('walnuts') ?? 0, 0);
  assert.equal(v.against.get('walnuts'), 3);
  assert.equal(v.winner, null);
  assert.deepEqual(v.tied, [], 'not a tie: the names rule the concept out');
  // the mechanism itself, one terse name voting against two refusals (27.11.2026: the sauce case above no longer reaches it)
  const shell = vote('אגוז שרייבר', 'אגוז בקליפה 1 קג', 'אגוזי מלך בקליפה');
  assert.equal(shell.counts.get('walnuts'), 1);
  assert.equal(shell.against.get('walnuts'), 2);
  assert.equal(shell.winner, null, 'two names that refuse beat the one terse name');
  // make-up remover wipes are not baby wipes because one chain cut the name short
  assert.equal(vote('קרליין מגבונים דו פא', 'מגבונים להסרת איפור דו פאזי - שלישיה', 'מגבונים לניקוי איפור פנים ועיניים קרליין 3 * 25 יחידות').winner, 'makeup-remover-wipes'); // 14.12.2026: they have their own concept now
  // a vegan steak is not a beef steak (vegan is its own product)
  assert.equal(vote('סטייק מן הצומח צ\'אנק', 'סטייק מן הצומח 170 גר', 'צאנק- סטייק מן המצומח ארוז 8/170').winner, 'veggie-meat-chunks'); // 14.12.2026: the vegan concept reads steak now
});

test('an even split leaves the concept in: one refusing name against one voting name is not proof', () => {
  // (the refusing name was "אספרגוס שימורים 330 גרם" until 22.11, when the jar got its own concept asparagus-canned)
  const v = vote('אספרגוס ירוק', 'אספרגוס מוחמץ');
  assert.equal(v.counts.get('asparagus'), 1);
  assert.equal(v.against.get('asparagus'), 1);
  assert.equal(v.winner, 'asparagus');
  assert.equal(vote('אספרגוס ירוק', 'אספרגוס מוחמץ', 'אספרגוס כבוש בחומץ').winner, null, 'two against one');
  // a jar is its own concept: the name that says so wins over the terse one it refuses
  assert.equal(vote('אספרגוס ירוק', 'אספרגוס שימורים 330 גרם').winner, 'asparagus-canned');
});

test('a kind some names state beats the general concept that refuses those names (finding 113)', () => {
  // 7290004122195: three chains leave "sliced" out, three say it; yellow-cheese-block's own `none` says פרוס
  const v = vote(
    'גבינה צהובה גוש חלב 28% שומן 200 גרם', 'גבינה צהובה גוש חלב 200 גרם', 'גבינה צהובה 28% שומן 200 גר גוש חלב',
    'גוש חלב פרוסות גבינה צהובה 28% שומן', 'גוש חלב גבינה צהובה פרוסה 28% תנובה 200 גרם', 'פרוסות גבינה חצי קשה, 28% שומן',
    'גוש חלב פרוס 28%  20', 'גוש חלב פרוס 200 %28',
  );
  assert.equal(v.counts.get('yellow-cheese-block'), 3);
  assert.equal(v.counts.get('yellow-cheese-sliced'), 3);
  assert.equal(v.winner, 'yellow-cheese-sliced');
  assert.equal(productOf('7290004122195', {
    ramilevy: 'גבינה צהובה גוש חלב 28% שומן 200 גרם', tivtaam: 'גבינה צהובה גוש חלב 200 גרם', victory: 'גבינה צהובה 28% שומן 200 גר גוש חלב',
    hazihinam: 'גוש חלב פרוסות גבינה צהובה 28% שומן', shukcity: 'גוש חלב גבינה צהובה פרוסה 28% תנובה 200 גרם', mck: 'פרוסות גבינה חצי קשה, 28% שומן',
  }).conceptId, 'yellow-cheese-sliced');
  // the vegan scope ranks the same way: two chains that cut the word off do not make it mozzarella
  assert.equal(vote('כמוצרלה קשיו 200 גרם', 'מוצרלה קשיו 200 גרם', 'כמוצרלה קשיו טבעונית פלנטי 200 גרם', 'טבעונית בסגנון מוצרלה קשיו פלנטי', 'מוצרלה קשיו טבעוני 200 גרם').winner, 'vegan-cheese');
});

test('a refusal from another department does not rank: a scent or an ingredient misread is not a second opinion', () => {
  // "נרות חימום שקד" reads as an almond snack and is refused by the tealight concept
  const v = vote('נרות חימום 50 יח\' שק', 'נרות חימום שקד 50 יח', 'נרות חימום 50 קוד');
  assert.equal(v.counts.get('candle-tealight'), 2);
  assert.equal(v.against.get('candle-tealight'), 1);
  assert.equal(v.winner, 'candle-tealight');
});

test('balanced evidence leaves the majority where it was', () => {
  // 7290001121238: four chains write קורנדביף, two "נקניק קורנדביף" (read as sausage-other, refused by corned-beef)
  const v = vote('קורנדביף 180 גר', 'קורנדביף יחיעם 180 ג', 'קורנדביף 4% יחיעם 180 גרם', 'קורנדביף 180גר\'', 'נקניק קורנדביף יחיעם 180 גרם', 'נקניק קורנדביף 180 ג');
  assert.equal(v.winner, 'corned-beef');
});

test('a tie is not settled by the alphabet: fewer refusals, then a provably narrower concept, else no concept and a warn line', () => {
  // 1:1, and the second name is refused by the fresh concept -> the tin
  assert.equal(vote('אננס שלם 850 גרם', 'פרוסות אננס בסירופ קל ויליפוד 490 גרם').winner, 'canned-pineapple');
  // 1:1 with nothing to tell them apart: an ice cream tub by one name, pistachios by the other
  // (until 1.12.2026 the first name was the chain's own 'שטראוס פיסטוק קרמל מוקה'; the nut concept now refuses 'מוקה')
  const v = vote('שטראוס פיסטוק קלוי', 'גלידה 5 טעמים שטראוס 2 ליטר');
  assert.equal(v.winner, null);
  assert.deepEqual([...v.tied].sort(), ['icecream-tub', 'pistachios']);
  // the build lists it and goes on
  const report = {};
  const product = productOf('7290010569052', { a: 'שטראוס פיסטוק קלוי', b: 'גלידה 5 טעמים שטראוס 2 ליטר' }, 10, report);
  assert.equal(product.conceptId, null);
  assert.deepEqual(report.conceptVoteTies.map((t) => [t.id, [...t.tied].sort()]), [['g7290010569052', ['icecream-tub', 'pistachios']]]);
  // conceptRefines is the proof matchingConcepts already uses inside one name
  assert.equal(conceptRefines('yellow-cheese-block', 'yellow-cheese-block', concepts), false);
  assert.equal(conceptRefines('no-such-concept', 'cola', concepts), false);
});

test('fresh and frozen twins are one candidate; the state word decides the side afterwards', () => {
  // the frozen name is not a refusal of the fresh twin, and the pair is not split into a 1:1 tie
  const v = vote('פילה סלמון נורווגי', 'פילה סלמון קפוא');
  assert.equal(v.against.get('salmon') ?? 0, 0);
  assert.deepEqual(v.tied, []);
  assert.equal(v.winner, 'salmon', 'level between the sides: the fresh one, where a silent barcode lands');
  assert.equal(vote('פילה סלמון קפוא', 'פילה סלמון מוקפא', 'פילה סלמון נורווגי').winner, 'salmon-frozen');
});

test('exclusion words the refusals showed to be too wide', () => {
  // חסלט is a grower's brand, not the word סלט (the processed vocabulary of the fresh guard)
  is('כרוב לבן שלם חסלט 1ק"ג', 'cabbage-white');
  is('חסה ערבית (שקית ) חסלט', 'lettuce');
  assert.notEqual(assignConcept('סלט כרוב לבן 250 גרם', concepts), 'cabbage-white', 'a cabbage salad is still not a cabbage');
  // "טעם הטבע" is a brand, not a flavour phrase
  is('לקט סלנובה 200 גרם טעם הטבע', 'salad-mix');
  // Pepsi Max and Pepsi Zero are the sugar-free cola
  is('פפסי זירו פחית 330 מל', 'soda-cola-diet');
  is('פפסי מקס 1.5 ליטר', 'soda-cola-diet');
  is('פחית פפסי 330 מ"ל', 'cola');
  // croutons FOR a salad are croutons; a salad with croutons is not
  is('קרוטונים אפויים לסלט 400 גר', 'croutons');
  assert.notEqual(assignConcept('סלט קיסר עם קרוטונים', concepts), 'croutons');
  // an unscented body cream is a body cream
  is('קרם גוף סנסיטיב לעור יבש ורגיש ללא בושם', 'body-lotion');
  // cookies MADE OF a flour are cookies; a flour for cookies is not
  assert.match(assignConcept('עוגיות מקמח כוסמין מלא ללא סוכר 200גר', concepts) ?? '', /^cookies/);
  assert.doesNotMatch(assignConcept('קמח לעוגיות 1 ק"ג', concepts) ?? '', /^cookies/);
  // a cake with cinnamon is not the spice, a chocolate named yogurt is not a yogurt, bedding is not fries
  assert.notEqual(assignConcept('עוגת קראנץ קינמון 500 גר', concepts), 'spice-cinnamon');
  assert.notEqual(assignConcept('שוקולד יוגורט מילקה 100 ג', concepts), 'yogurt-flavored-other');
  assert.notEqual(assignConcept('צ\'יפסי נסורת דחוסה מצע למכרסמים 1 ק"ג', concepts), 'fries-frozen');
  assert.notEqual(assignConcept('עוגיות טחינה קמח מלא 250', concepts), 'tahini-raw');
  assert.notEqual(assignConcept('עוגיות שוקולדצ\'יפס מקמח אורז וקמח שקדים מלא', concepts), 'flour-whole-wheat');
  // a pasta shape of rice flour is not rice, and "ספגטי" before another shape is the chain's word for pasta
  assert.notEqual(assignConcept('פליסיה פוליזיה אורז מלא אורגני 500 גר', concepts), 'rice-brown');
  assert.notEqual(assignConcept('ספגטי פוזילי כוסמת אורגני פליסיה', concepts), 'pasta-spaghetti');
});

test('frozen fries keep the department of their concept: the snack word is the concept\'s own word (finding 332)', () => {
  assert.equal(categorize('ציפס זיגזג אינדירה 2', 'fries-frozen', 'g-no-such-product'), 'מעדנייה');
  assert.equal(categorize('צ\'יפס קלאסי בלגי 1.5 ק"ג', 'fries-frozen', 'g-no-such-product'), 'מעדנייה');
  // the snack word still throws out a concept it is not the identity of
  assert.equal(categorize('צ\'יפס בטעם סטייק 50 גרם', 'beef-steak', 'g-no-such-product'), 'חטיפים וממתקים');
  assert.equal(categorize('חטיפי עוף קריספי', 'chicken-breast', 'g-no-such-product'), 'חטיפים וממתקים');
});

test('pins released on 22.11 carry no conceptId key, and Naor\'s own pins are untouched', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const { records } = JSON.parse(readFileSync(path.join(here, '..', 'config', 'products', 'verified.json'), 'utf8'));
  const released = Object.entries(records).filter(([, r]) => (r.evidence ?? []).some((e) => e.startsWith('receipt audit 22.11')));
  assert.ok(released.length > 0);
  for (const [id, r] of released) {
    assert.ok(!Object.prototype.hasOwnProperty.call(r, 'conceptId'), `${id} is released`);
    assert.notEqual(r.verifiedBy, 'naor', `${id}: a pin Naor approved is never released by a sweep`);
  }
  // the four schnitzelonim pins Naor approved stay decided (P3 question 6)
  for (const id of ['g7290015681100', 'g7296073730828', 'g7296073730835', 'g7296073751656']) {
    assert.equal(records[id].verifiedBy, 'naor');
    assert.equal(records[id].conceptId, null, id);
  }
});

// --- 22.11, after review: what a barcode without a concept keeps, and exclusion words that cost real products ---

test('a tie inside one department keeps the department: the keyword guess no longer overrides what every reading agrees on', () => {
  // 7290000002872 (19.11): tzfat / maasdam tie, both dairy; the keyword rules read "במים" and said משקאות
  const cheese = vote('גבינה צפתית במים 5%', 'גבינה מאסדם הולנדית');
  assert.equal(cheese.winner, null);
  assert.deepEqual([...cheese.tied].sort(), ['maasdam-cheese', 'tzfat-cheese']);
  assert.equal(categorize('גבינה צפתית במים 5%'), 'משקאות', 'the keyword guess this test is about');
  assert.equal(shelfWithoutConcept('גבינה צפתית במים 5%', cheese, 'משקאות', 'g-no-such-product'), 'חלב וביצים');
  // through the build: the product has no concept and sits with the cheeses
  const p = productOf('7290000002872', { a: 'גבינה צפתית במים 5%', b: 'גבינה מאסדם הולנדית' });
  assert.equal(p.conceptId, null);
  assert.equal(p.category, 'חלב וביצים');
});

test('a tie across departments: the keyword guess stands only when one of the readings agrees with it, otherwise כללי', () => {
  const tie = { tied: ['chocolate-bar-dark', 'almonds-snack'], out: [] };
  // the keyword department is one of the two readings: two sources agree
  assert.equal(shelfWithoutConcept('שוקולד מריר עם שקדים 100 גרם', tie, 'חטיפים וממתקים', 'g-no-such-product'), 'חטיפים וממתקים');
  // it is neither: nobody knows, and unknown is כללי, never a third department
  assert.equal(shelfWithoutConcept('שוקולד מריר עם שקדים 100 גרם', tie, 'ניקיון וטואלטיקה', 'g-no-such-product'), 'כללי');
  // no vote at all: the keyword guess is all there is, as before
  assert.equal(shelfWithoutConcept('מוצר כלשהו', { tied: [], out: [] }, 'שימורים', 'g-no-such-product'), 'שימורים');
  assert.equal(shelfWithoutConcept('מוצר כלשהו', undefined, 'שימורים'), 'שימורים');
});

test('every concept refused: its department is not evidence, but a food / non-food contradiction with the keywords is כללי', () => {
  // 7290003996575 (19.11): cooked vacuum beet - not the fresh beet, and not a cleaning product either
  // since 14.12.2026 (QA OA9) that product has a concept of its own; the refused vote is kept here as a literal
  assert.equal(vote('סלק וואקום שקית 500 גרם', 'סלק מבושל מהדרין (ק)', 'סלק וואקום 500 גרם ח').winner, 'beet-cooked');
  const beet = { winner: null, tied: [], out: ['beet'] };
  assert.equal(shelfWithoutConcept('סלק וואקום שקית 500 גרם', beet, 'ניקיון וטואלטיקה', 'g-no-such-product'), 'כללי');
  // same side of the food line: the keyword guess stands (a krantz cake refused by the cinnamon spice is a cake)
  assert.equal(shelfWithoutConcept('עוגת קראנץ קינמון 500 גר', { tied: [], out: ['spice-cinnamon'] }, 'מאפים ולחם', 'g-no-such-product'), 'מאפים ולחם');
  // a winner or a tie never reports `out`
  assert.deepEqual(vote('חלב 3% 1 ליטר', 'חלב טרי 3% 1 ליטר').out, []);
});

test('exclusion words that cost real products, narrowed after the review', () => {
  // "שלמ" keeps frozen whole beans (named without a frozen word) out of the fresh concept; a FRESH whole bean is fresh
  is('שעועית ירוקה טריה שלמה מרינה ישראל', 'beans-green');
  is('שעועית ירוקה שלמה טר', 'beans-green');
  // since 14.12.2026 (QA OA7) those frozen names have a concept of their own instead of none
  is('שעועית ירוקה שלמה 800 ג wb', 'frozen-vegetables');
  is('שעועית ירוקה שלמה עד', 'frozen-vegetables');
  // "מקלות" is a snack-stick word on every produce concept; celery sticks are celery
  is('מקלות סלרי', 'celery');
  is('סלרי מקלות ליח', 'celery');
  assert.notEqual(assignConcept('מקלות גזר ליח', concepts), 'celery');
  // a chicken-and-beef sausage is neither the chicken sausage nor refused by the general one
  is('נקניקיות עוף ובקר בסגנון צרפתי 300 גרם', 'sausage-other');
  is('נקניקיות עוף 400 גרם', 'chicken-sausage');
  // rice-shaped ptitim WITH vermicelli are ptitim; noodles shaped like ptitim are not
  is('פתיתים אפויים אורז עם אטריות אסם 500 גרם', 'ptitim');
  assert.notEqual(assignConcept('אטריות קונגאק בצורת פתיתים', concepts), 'ptitim');
  // applesauce carried the fresh-produce exclusion list: a manufacturer name and "סוכ" refused plain applesauce
  is('רביעיית רסק תפוחי עץ 452 גר` וילי פוד', 'applesauce');
  is('רסק תפוחי עץ ללא תוספת סוכר', 'applesauce');
  // 7290018192023 (19.11) through the vote: three names for, one refusal by the "cut" word
  assert.equal(vote('סלרי מקלות ליח', 'סלרי חתוך', 'גבעול סלרי', 'מקלות סלרי').winner, 'celery');
});

test('the general pet food yields to the format a chain states (wet / dry), like the other general concepts', () => {
  // 7290019321675 (19.11): one name says "מזון", the other only "מחית" - the same pouch
  const v = vote('פרמיו מזון לחתול בוגר מחית עוף', 'פרמיו מחית בשר עוף לחתול בוגר');
  assert.equal(v.winner, 'pet-food-cat');
  assert.equal(yieldToStatedKind(v.winner, v.stated, concepts), 'cat-food-wet');
  assert.equal(productOf('7290019321675', { a: 'פרמיו מזון לחתול בוגר מחית עוף', b: 'פרמיו מחית בשר עוף לחתול בוגר' }).conceptId, 'cat-food-wet');
  // nobody states a format: it stays the general concept
  assert.equal(productOf('7290000000017', { a: 'מזון לחתול בוגר עוף 1 קג', b: 'אוכל לחתולים עוף' }).conceptId, 'pet-food-cat');
});

test('the frozen breaded cauliflower bite keeps its "no concept" pin (it is not the crisp snack)', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const { records } = JSON.parse(readFileSync(path.join(here, '..', 'config', 'products', 'verified.json'), 'utf8'));
  assert.equal(records.g7290118428855.conceptId, null);
  assert.equal(records.g7290118428855.category, 'מעדנייה');
});

