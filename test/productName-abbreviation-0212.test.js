// The display name prefers a full chain name over an abbreviated one (backend 2.12.2026, QA COMPARE-27): Segal white
// semi-dry 7290000521022 was shown as Shufersal's "יין סגל לבן רג.ח.יבש750מ" once Osher Ad stopped listing it, and
// "ח.יבש" read as no sweetness. The aisle is still read without the cost (scripts/build-products.mjs projectProduct).
import test from 'node:test';
import assert from 'node:assert/strict';
import { bestName, abbreviationMarks } from '../scripts/build-products.mjs';
import { readFileSync } from 'node:fs';
import { compatible, rules } from '../src/pricing/substituteRules.js';

const SEGAL = ['סגל לבן חצי יבש 750', 'יין סגל לבן חצי יבש', 'סגל לבן חצי יבש 750 מ"ל', 'יין סגל לבן רג.ח.יבש750מ', 'של סגל, יין לבן חצי יבש'];

test('abbreviation marks: a dot between letters, a number glued to a word', () => {
  assert.ok(abbreviationMarks('יין סגל לבן רג.ח.יבש750מ') >= 3);
  assert.equal(abbreviationMarks('סגל לבן חצי יבש 750 מ"ל'), 0);
});

test('the display name: an abbreviated winner gives way only to a name that keeps everything it says', () => {
  // a full name that keeps every number and word wins a tie on votes; the aisle pick (no cost) is unchanged
  const rice = ['אורז בסמתי גולד מוזהב 1ק"ג', 'אורז בסמתי גולד מוזהב 1 ק"ג'];
  assert.equal(bestName(rice, { abbreviationCost: 6 }), 'אורז בסמתי גולד מוזהב 1 ק"ג');
  // zero losses (main session 2.12.2026): a 1-2 letter word, a shortened brand, a decimal size - the rule changes nothing
  for (const names of [['טוסו שוקולד חלב 100גרם לל"ת', 'טוסו שוקולד חלב 100 גרם'], ['טובורג רד בק.חוזר 500מ"ל', 'בירה טובורג חוזר 500'],
    ['פלמוליב תחליב רחצה 750מל', 'תחליב רחצה 750 מל פלמול'], ['ליידי ספיד סטיק ורוד 65ג', 'ליידי ספיד סטיק ורוד 65.2 ג']]) {
    assert.equal(bestName(names, { abbreviationCost: 6 }), bestName(names), names[0]);
  }
  // main session 2.12.2026: a truncated name is no better - "על האש" cut off, or a cut-off prefix of a longer name
  assert.equal(bestName(['המבורג.ניויורק על האש400', 'המבורגר ניו יורק על'], { abbreviationCost: 6 }), 'המבורג.ניויורק על האש400');
  // Segal: every full name drops "יין" or the 750 - the abbreviated name stays (the sweetness rule reads it now)
  assert.equal(bestName(SEGAL, { abbreviationCost: 6 }), 'יין סגל לבן רג.ח.יבש750מ');
  // an initial does not keep a word: "ס.ק" is not "סטארקיסט"
  assert.equal(bestName(['ממרח טונה סטארקיסט3*160ג', 'ממרח טונה ס.ק 3*160'], { abbreviationCost: 6 }), 'ממרח טונה סטארקיסט3*160ג');
});

test('wine sweetness reads "ח.יבש" as semi-dry: Segal takes a semi-dry stand-in again (Yochananof, Hazi Hinam)', () => {
  const ml = { value: 750, unit: 'ml', count: 1 };
  const wine = (gtin, name) => ({ id: gtin, gtin, name, conceptId: 'wine-white', category: 'משקאות', isWeighted: false, size: ml, brand: null });
  const segal = wine('7290000521022', 'יין סגל לבן רג.ח.יבש750מ');
  const judge = (c) => compatible({ product: segal, candidate: c, requireSize: true, sizeUnit: 'ml', referencePrice: 21.9, candidatePrice: 22.1, candidateName: c.name, purpose: 'missing' }, rules());
  assert.equal(judge(wine('7290017289182', 'לבן חצי יבש סדרת ישראלי')).ok, true);
  assert.equal(judge(wine('7290008802529', 'וינו לבן חצי יבש 750 מ"ל')).ok, true);
  assert.equal(judge(wine('7290000000002', 'יין לבן יבש 750 מ"ל')).ok, false, 'dry is not semi-dry');
});

test('the display-name rule is held off (config/product-names.json, main session 2.12.2026)', () => {
  assert.equal(JSON.parse(readFileSync(new URL('../config/product-names.json', import.meta.url), 'utf8')).abbreviationCost, 0);
});
