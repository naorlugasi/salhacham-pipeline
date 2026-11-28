/**
 * Size parser, receipt audit 20.11.2026 (causes unsized-candidate-refused-unit-counts-unparsed and
 * size-units-and-cross-unit-ratio). Every name below is a real chain name of the 19.11 catalogs; none is special-cased:
 * each stands for a form (a cut count word, a count glued to its noun, a pack of packs counted in pieces, a length).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSize, describeSize, statesSinglePiece } from '../src/catalog/size.js';

// A pack of packs is counted in packs and carries the pieces of one pack in `perPack` (value stays 1).
const units = (count, perPack) => (perPack ? { value: 1, unit: 'unit', count, perPack } : { value: 1, unit: 'unit', count });
const pieces = { unitHint: 'unit' };

test('cut count words: "יחי", "יחידו", a lone "י" behind the number', () => {
  assert.deepEqual(parseSize('נרות חימום בשקית 100 יחי'), units(100));
  assert.deepEqual(parseSize('כריות יפניות XPO 4 יחידו'), units(4));
  assert.deepEqual(parseSize('שקיות אשפה פרפקט 20 יחי\' 90/75 XXL'), units(20));
  assert.deepEqual(parseSize('אטבי כביסה איכותיים 24 י'), units(24));
  assert.deepEqual(parseSize('ספוג הפלא 6י XPO'), units(6));
  assert.deepEqual(parseSize('מצת מהודר 1 יחידה'), units(1));
});

test('a cut count word behind a shade or model number is not a count', () => {
  assert.equal(parseSize('שפתון שוקולד עמיד858 יחי'), null, 'glued to the word before it');
  assert.equal(parseSize('שפתון לימיטלס אפר003 יחי'), null);
  assert.equal(parseSize('צללית מונו 02 יחידה'), null, 'a leading zero is a code');
  assert.equal(parseSize('פיט פודרה 130 יחידה'), null, 'a singular counts one');
  assert.equal(parseSize('מטאטא דגם 6 יחידה'), null);
  // The caller switches the cut words off where a name ends in a shade number, and on a weighed or poured product.
  assert.equal(parseSize('אייליינר גל עמיד - 86 י', { cuts: false }), null);
  assert.equal(parseSize('באלם לחות לשפתיים 51 יחי', { unitHint: 'g' }), null);
});

test('household count nouns, also glued to the number and to a Latin brand', () => {
  assert.deepEqual(parseSize('7תבניות אלומיניום עגולות'), units(7));
  assert.deepEqual(parseSize('7תבנית אלומיניום גדולXPO'), units(7));
  assert.deepEqual(parseSize('9מטליות לניקוי משטחVIVI'), units(9));
  assert.deepEqual(parseSize('מארז 6 כריות יפניות SEVEN SEAS'), units(6));
  assert.deepEqual(parseSize('44 נרות חנוכה מקושטים - צבעוניים'), units(44));
  assert.deepEqual(parseSize('מארז 32 סוללות AAA א'), units(32));
  assert.deepEqual(parseSize('מטליות רב שימושיות9יחXPO'), units(9), 'only a Hebrew letter continues the count word');
  // Not a count: a razor's blades, a paper's plies, a candle's hours, an urn's capacity.
  assert.equal(parseSize('מכונת גילוח 5 סכינים'), null);
  assert.equal(parseSize('נר נשמה 6 שעות'), null);
  assert.equal(parseSize('מיחם נירוסטה 40 כוסות גולד ליין'), null);
  assert.equal(parseSize('מארז 5 חבילות ממחטות אף מנייר טישו דו שכבתי', pieces), null, 'packs are not the pieces');
});

test('counts read only on a product counted in pieces: an abbreviated noun, "מארז N", brackets, a round trailing number', () => {
  assert.deepEqual(parseSize('7תב.אלומיניום עגולות XPO', pieces), units(7));
  assert.deepEqual(parseSize('18ת.אלומיניום אינגלישXPO', pieces), units(18));
  assert.deepEqual(parseSize('50כוסות נייר אספרסו 100מ', pieces), units(50));
  assert.deepEqual(parseSize('לילי לח קידס מארז 4', pieces), units(4));
  assert.deepEqual(parseSize('כוסות נייר לשתיה חמה 10 OZ פאלאס (50)', pieces), units(50));
  assert.deepEqual(parseSize('נרות חימום הנרות 100', pieces), units(100));
  assert.deepEqual(parseSize('צלחות ענק צבעוני 25', pieces), units(25));
  for (const name of ['7תב.אלומיניום עגולות XPO', 'כוסות נייר לשתיה חמה 10 OZ פאלאס (50)', 'נרות חימום הנרות 100']) assert.equal(parseSize(name), null, name);
  // Brackets under ten are inches or a case quantity; a trailing number a word claims, or one that is not round, is not a count.
  assert.equal(parseSize('צלחת (9) ציבעוני', pieces), null);
  assert.equal(parseSize('קפסולות קפה עוצמה 10', pieces), null);
  assert.equal(parseSize('נרות שבת אורה מספר 20', pieces), null);
  assert.equal(parseSize('מפיות עגולות דגם 1374', pieces), null);
  assert.equal(parseSize('כוסות לשתייה חמה 16', pieces), null);
  assert.equal(parseSize('3שכבות נייר מגבת', pieces), null);
});

test('"N במארז" / "N בשקית" is a count', () => {
  assert.deepEqual(parseSize('נרות חימום 50 בשקית'), units(50));
  assert.deepEqual(parseSize('סכיני גילוח ג\'ילט מאך 3  - 8 במארז'), units(8));
});

test('a pack of packs counted in pieces keeps both numbers', () => {
  assert.deepEqual(parseSize('ממחטות אף 5*100יח XPO'), units(5, 100));
  assert.deepEqual(parseSize('נייר טישו 100*5יח LAMOON'), units(5, 100));
  assert.deepEqual(parseSize('פדים להסרת איפור במארז 80X3 יחידות'), units(3, 80));
  assert.deepEqual(parseSize('שקיות אוכל 2*150י LU'), units(2, 150), 'the lone י is the cut of יח behind a multiplication');
  assert.deepEqual(parseSize('ממחטות אף לכיס 10*10 יחי'), units(10, 10));
  assert.deepEqual(parseSize('גפרורים בינוניים (3 חב\' - 3*100 גפרורים) - רמי לוי'), units(3, 100));
  assert.equal(describeSize(units(5, 100)), '5 × 100 יח\'');
  assert.equal(describeSize(units(12)), '12 יח\'');
  // "יחיד" on a single-bed mattress cover is not a count of 90 packs.
  assert.deepEqual(parseSize('מגן מזרן 90*200 יחיד'), units(200));
});

test('a name that counts its pieces outright is not re-read from a multiplication beside it', () => {
  assert.deepEqual(parseSize('נייר אפיה 50 יח 37*4', pieces), units(50));
});

test('dimensions and lengths are never a size; a multiplication by a length keeps its count', () => {
  assert.deepEqual(parseSize('תבניות אלומיניום 5*26*32 ס"מ - 4 במארז', pieces), units(4), 'refuted R3#22: was read as 5 x 26 g');
  assert.equal(parseSize('קופסאות אחסון למקרר 10*20*5*36 ס"מ פלסטיק שקוף', pieces), null);
  assert.equal(parseSize('ישבנון 38*7*52 ס"מ'), null);
  assert.deepEqual(parseSize('20 שקיות זיפר בגודל 19*20 ס"מ'), units(20));
  assert.deepEqual(parseSize('ניילון נצמד 3*30 מטר'), units(3));
  assert.deepEqual(parseSize('ניילון נצמד 60 מ X 2', pieces), units(2));
  assert.deepEqual(parseSize('נייר אפיה גליל 25מ*3', pieces), units(3));
  assert.equal(parseSize('2 XPOרדיד אלומי30סמ*7.5מ', pieces), null, 'no count the parser can trust: no size');
  assert.equal(parseSize('חוט דנטלי 50 מטר'), null);
  assert.equal(parseSize('מנוע 50 סמ"ק'), null);
});

test('the chains\' cut of מ"ל behind a pack is millilitres, a metre only on a product counted in pieces', () => {
  assert.deepEqual(parseSize('רד בול משקה אנרגיה4*250מ', { unitHint: 'ml' }), { value: 250, unit: 'ml', count: 4 });
  assert.deepEqual(parseSize('אלסבון לבנדר3*500מ'), { value: 500, unit: 'ml', count: 3 }, 'no pack of anything else is 500 a piece');
  assert.deepEqual(parseSize('מים 500 מ\'\'ל'), { value: 500, unit: 'ml', count: 1 });
  assert.deepEqual(parseSize('קרם 50 מ\'ל'), { value: 50, unit: 'ml', count: 1 });
});

test('a bare "מ" is a metre only where a bare number counts pieces; on food counted in pieces it is the cut of מ"ל', () => {
  // An ice-cream multipack is counted in pieces and still poured: sizeHint gives { unitHint: 'unit', bareUnit: 'g' }.
  const foodPieces = { unitHint: 'unit', bareUnit: 'g' };
  assert.deepEqual(parseSize('מאגדת קוקי מיקס 4*100מ', foodPieces), { value: 100, unit: 'ml', count: 4 }, 'not four of 100 metres');
  assert.deepEqual(parseSize('נייר אפיה גליל 25מ*3', { unitHint: 'unit', bareUnit: 'unit' }), { value: 1, unit: 'unit', count: 3 });
});

test('a pack of packs is counted in packs, like the pack word beside it (the engine compares counts)', () => {
  // The substitute engine compares two 'unit' sizes by value * count. "8*60" and a bare "שמינייה" are the same eight
  // packs (Naor's 2.10 rule for a count against a measured pack); the pieces of one pack ride along in `perPack`.
  const total = (size) => size.value * size.count;
  assert.equal(total(parseSize('מגבונים לחים 8*60', pieces)), total(parseSize('מגבונים לחים שמינייה', pieces)));
  assert.equal(parseSize('מגבונים לחים 8*60', pieces).perPack, 60);
  assert.equal(parseSize('מגבונים לחים 8*60', pieces).value, 1);
  assert.equal(parseSize('מגבונים לחים שמינייה', pieces).perPack, undefined, 'a plain count carries no perPack');
});

test('statesSinglePiece: "יחידה" / "בודד" with no number in the name', () => {
  assert.equal(statesSinglePiece('ספוג רחצה מתמתח יחידה'), true);
  assert.equal(statesSinglePiece('ספוג רחצה עדין לתינוק בודד gold spa'), true);
  assert.equal(statesSinglePiece('מטאטא דגם 6 יחידה'), false);
  assert.equal(statesSinglePiece('ספוג רחצה'), false);
  assert.equal(parseSize('ספוג רחצה מתמתח יחידה', pieces), null, 'the build decides where one piece is a size');
});

test('sizes that were read right stay as they were', () => {
  assert.deepEqual(parseSize('קפיצות עוגיות מיני 12 יח\''), units(12));
  assert.deepEqual(parseSize('תה ירוק נענע 50 יחיד'), units(50));
  assert.deepEqual(parseSize('25 שק*1.5גר'), { value: 1.5, unit: 'g', count: 25 });
  assert.deepEqual(parseSize('מגבוני האגיס אקסטרה קר ללא בישום רביעיי 56 יח\''), units(4));
  assert.deepEqual(parseSize('6 כוסות 200 מ"ל', pieces), { value: 200, unit: 'ml', count: 1 }, 'a stated measure is read before any count');
  assert.deepEqual(parseSize('חיתולי האגיס 5-9 ק"ג 42 יחידות'), units(42));
});
