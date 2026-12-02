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

test('the display name: a full name wins a tie on votes; the aisle pick is unchanged; more votes still win', () => {
  assert.notEqual(bestName(SEGAL, { abbreviationCost: 6 }), 'יין סגל לבן רג.ח.יבש750מ');
  assert.equal(bestName(SEGAL), 'יין סגל לבן רג.ח.יבש750מ', 'the aisle reads the old pick');
  assert.equal(bestName(['יין סגל לבן רג.ח.יבש750מ', 'יין סגל לבן רג.ח.יבש750מ', 'סגל לבן חצי יבש'], { abbreviationCost: 6 }), 'יין סגל לבן רג.ח.יבש750מ');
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
