import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts } from '../src/catalog/concepts.js';
import { splitForeignWeighedCodes } from '../scripts/build-products.mjs';

/**
 * Main session 22.12.2026 (products' list of weighed codes two chains use for different products): the strict split -
 * names that share no identity word, concepts of different groups, every row left with a card - and the review queue
 * (`barcode-collision`) for what it leaves. Names and prices are the chains' own, published 22.12 (data 0c12b4f).
 */
const concepts = loadConcepts();
const row = (gtin, name, price, isWeighted = true) => ({ storeItemId: gtin ?? name, code: gtin ?? name, gtin, name, price, isWeighted, unit: isWeighted ? 'ק"ג' : "יח'", inStock: true, promotions: [] });
const chains = (rows) => {
  const out = {};
  for (const [chainId, r] of rows) (out[chainId] ??= { catalog: { chainId, storeId: '1', items: [] }, online: null }).catalog.items.push(r);
  return out;
};
const gtinOf = (cs, chainId, name) => cs[chainId].catalog.items.find((i) => i.name === name).gtin;
// three families selling a concept by weight with no barcode: the concept has a card (cardMinFamilies)
const card = (name, price) => ['shufersal', 'victory', 'tivtaam'].map((c) => [c, row(null, name, price)]);

test('22.12 mozzarella against peanuts: the side with no card keeps the code, the mozzarella rows go to their card', () => {
  const code = '7290000004815';
  const cs = chains([
    ['carrefour', row(code, 'גבינת מוצרלה חצי קשה', 100)], ['ybitan', row(code, 'גבינת מוצרלה חצי קשה', 103)], ['hazihinam', row(code, 'בוטן חצוי מטוגן', 60)],
    ...card('גבינת מוצרלה במשקל', 95),
  ]);
  const { demoted, queue } = splitForeignWeighedCodes(cs, concepts);
  assert.deepEqual(demoted.map((d) => d.chain).sort(), ['carrefour', 'ybitan']);
  assert.equal(gtinOf(cs, 'hazihinam', 'בוטן חצוי מטוגן'), code, 'peanuts have no card: they keep the barcode');
  assert.equal(queue.length, 0);
});

test('22.12 frozen drumsticks by weight against a packaged challah: the weighed row leaves, the unit rows never do', () => {
  const code = '7290006719058';
  const cs = chains([
    ['ramilevy', row(code, 'שוקיים עוף ארוז קפוא', 47.9)], ['shufersal', row(code, 'חלה רגילה 500 גרם', 5.9, false)], ['tivtaam', row(code, 'חלה רגילה', 6.62, false)],
    ...['carrefour', 'victory', 'hazihinam'].map((c) => [c, row(null, 'שוקיים עוף קפוא', 39.9)]),
  ]);
  const { demoted } = splitForeignWeighedCodes(cs, concepts);
  assert.deepEqual(demoted.map((d) => `${d.chain} ${d.name}`), ['ramilevy שוקיים עוף ארוז קפוא']);
  assert.equal(gtinOf(cs, 'shufersal', 'חלה רגילה 500 גרם'), code);
});

test('22.12 spellings of one product are never split nor queued (קשקבל / קאשקבל, לבנה / לאבנה)', () => {
  const cs = chains([
    ['shufersal', row('7290004480363', 'קשקבל 26% במשקל', 159)], ['tivtaam', row('7290004480363', 'קאשקבל במשקל', 159)], ['yochananof', row('7290004480363', '*מבצע* קאשקבל גלגל', 129)],
    ['shukcity', row('7290004861315', 'לבנה 5% המושבה', 46)], ['yochananof', row('7290004861315', '*מבצע* לאבנה כפרית 5', 39)],
  ]);
  const { demoted, queue } = splitForeignWeighedCodes(cs, concepts);
  assert.deepEqual([demoted.length, queue.length], [0, 0]);
});

test('22.12 left for review: one group (lamb fat / veal fillet, tzfat / maasdam) and a concept with no group (tapas platter)', () => {
  const cs = chains([
    ['hazihinam', row('7290008834810', 'שומן כבש טרי (ליה כבש)', 189)], ['tivtaam', row('7290008834810', 'פילה עגל טרי', 274.9)],
    ['carrefour', row('7290000002872', 'גבינה צפתית במים 5%', 80)], ['keshet', row('7290000002872', 'גבינה מאסדם הולנדית', 85)],
    ['hazihinam', row('7290003006120', 'טאפאס גבינות', 162)], ['shufersal', row('7290003006120', 'פינצוס פלפלונים+גב.משקל', 179)],
  ]);
  // (in today's 146k names "טרי" and "גבינה" are in over 1000 each; here a word in two names is that common)
  const { demoted, queue } = splitForeignWeighedCodes(cs, concepts, { commonWordNames: 2 });
  assert.equal(demoted.length, 0, 'nothing is split automatically');
  assert.deepEqual(queue.map((q) => q.gtin).sort(), ['7290000002872', '7290003006120', '7290008834810']);
  for (const q of queue) assert.match(q.reason, /concepts differ/);
});
