import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts, assignConcept, matchingConcepts } from '../src/catalog/concepts.js';

/**
 * 3.12.2026 - QA on the closest list: a mug and a blanket named by their colour ("מאג רוזה", "כירבולית רוזה") and a perfume
 * ("212 ויפ רוזה אלקסיר 80מל") sat in wine-rose, because the bare word "רוזה" was enough. A rosé needs a second sign of wine:
 * the word wine, a wine bottle size, dryness, a grape or a style, a wine region, a vintage year. Grape juice named rosé ("תירוש רוזה") is juice
 * (a name that says "יין תירוש" stays wine, 11.10), and a hake meal cut at "מרלוז" is not Merlot.
 * Every name is a real chain name.
 */
const concepts = loadConcepts();
const is = (name, id) => assert.equal(assignConcept(name, concepts), id, `${name} -> ${id}`);
const isNot = (name, id) => assert.ok(!matchingConcepts(name, concepts).some((c) => c.id === id), `${name} is not ${id}`);

test('wine-rose: the colour word alone is not a wine', () => {
  for (const name of ['מאג רוזה', 'כירבולית רוזה', '212 ויפ רוזה אלקסיר 80מל', 'ראמן רוזה סמיאנג 140 גרם', 'בירה רוזה 1664 בק 33']) isNot(name, 'wine-rose');
  is('ראמן רוזה סמיאנג 140 גרם', 'instant-ramen');
});

test('wine-rose: a second sign of wine keeps the rosé', () => {
  for (const name of ['יין שגיב רוזה', 'אלמנטס רוזה 750 מ"ל', 'רוזה חצי יבש', 'מוסקטו רוזה', 'אמרדורי למברוסקו רוזה', 'ייו רוזה גרנאש המושבה', 'רוזה אור פרובאנס',
    'יסמין רוזה 2024', 'ברקן,רזרב גולד רוזה', 'ורדי רוזה Rose', 'דלתון רוזה 750 אסטיי', 'מארז יין קפיטל רוזה']) is(name, 'wine-rose');
});

test('grape juice named rosé is juice, not a rosé wine', () => {
  for (const name of ['תירוש טבעי רוזה 100% 1 לי', 'תירוש רוזה 1 ליטר 10', 'מיץ ענבים תירוש רוזה 1 ליטר']) is(name, 'juice-grape');
});

test('wine-red: a hake meal cut at "מרלוז" is not Merlot; Merlot stays', () => {
  isNot('מנה עסקית פילה מרלוז', 'wine-red');
  for (const name of ['תבור מרלו', 'יין פקיעין מרלו', 'מרלו קלאסיק ברקן']) is(name, 'wine-red');
});
