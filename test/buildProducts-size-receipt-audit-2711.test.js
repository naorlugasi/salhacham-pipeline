/**
 * Sizes of one barcode from what the chains write, receipt audit step r5-tr-size-parser (27.11.2026): a pack word beside a weight
 * that is the pack's total, the net weight over the drained one in a jar, a lost decimal point, the length of a roll as the size of
 * a concept measured in metres. Real chain names of the 19.11 catalogs; made-up barcodes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProducts, dropLostDecimalSizes, sizeHint, sizeNameVotes } from '../scripts/build-products.mjs';
import { conceptById, loadConcepts } from '../src/catalog/concepts.js';

const item = (gtin, name, price, extra = {}) => ({ storeItemId: gtin, code: gtin, gtin, name, brand: 'X', price, isWeighted: false, unit: "יח'", inStock: true, promotions: [], ...extra });
const CHAINS = ['shufersal', 'ramilevy', 'victory', 'osherad', 'hazihinam', 'carrefour', 'yochananof', 'tivtaam'];
const productOf = (gtin, names, report = null) => {
  const data = Object.fromEntries(names.map((name, i) => [CHAINS[i], { catalog: { chainId: CHAINS[i], storeId: '1', items: [item(gtin, name, 10)] }, online: null }]));
  return buildProducts(data, { minChains: 1, max: 10, report }).find((p) => p.gtin === gtin);
};

test('a pack word beside a weight the other names prove is the total: 6 x 90 g, never 6 x 540 g (finding 1032)', () => {
  const p = productOf('7290000271101', ['אלסבון מוצק 3ב1 דאב90*6ג', 'שישיית סבון מוצק דאב קלאסי 540 גרם', 'דאב אל סבון מוצק בניחוח קלאסי - מארז שישייה']);
  assert.equal(p.conceptId, 'soap-bar');
  assert.deepEqual(p.size, { value: 90, unit: 'g', count: 6 });
});

test('a pack word with a weight and no name that proves it stays what it says (the total is not guessed)', () => {
  const p = productOf('7290000271102', ['שישיית סבון מוצק דאב קלאסי 540 גרם', 'דאב אל סבון מוצק בניחוח קלאסי - מארז שישייה']);
  assert.deepEqual(p.size, { value: 540, unit: 'g', count: 6 });
});

test('a total only replaces a reading with the same pack count and the same unit', () => {
  const p = productOf('7290000271103', ['שוקולד פרה 2*100ג', 'שוקולד פרה שלישיית 200 גרם', 'שוקולד פרה 200 גרם']);
  assert.deepEqual(p.size, { value: 200, unit: 'g', count: 1 }, 'the 3-pack of 200 is not rewritten as 3 x 100 (no 3 x 100 is stated) and loses the vote');
});

test('jars: the net weight two chain families state wins over the drained weight three state (findings 159, 395, 418)', () => {
  const p = productOf('7290000271104', ['מלפפון במלח 10-12 A2 בית השיטה 560 גר`', 'מלפפון מלח 10-12 320 גר בית השיטה', 'מלפפונים 10-12 במלח 560ג', 'מלפפונים במלח 10-12 בית השטה 320 גרם', 'מלפפונים במלח 10-12 בית השיטה 320 גרם']);
  assert.equal(p.conceptId, 'pickles');
  assert.deepEqual(p.size, { value: 560, unit: 'g', count: 1 });
});

test('jars: one family\'s larger weight is a slip, a clear majority for the smaller stays, and another department is not touched', () => {
  const lone = productOf('7290000271105', ['מלפפון במלח 10-12 560 גר`', 'מלפפון מלח 10-12 320 גר בית השיטה', 'מלפפונים במלח 10-12 בית השטה 320 גרם', 'מלפפונים במלח 10-12 בית השיטה 320 גרם']);
  assert.deepEqual(lone.size, { value: 320, unit: 'g', count: 1 });
  const sachet = productOf('7290000271106', ['רוטב צלי לבקר 30 גרם', 'רוטב צלי לבשר אסם 22 גרם', 'רוטב צלי לבשר בשקית22ג', 'אבקת רוטב צלי לבשר-22 גרם', 'רוטב לצלי 22 גרם', 'רוטב צלי לבקר 30 גרם']);
  assert.deepEqual(sachet.size, { value: 22, unit: 'g', count: 1 }, '22 g from four names against 30 g from two: no net/drained pair');
  const other = productOf('7290000271107', ['שוקולד מריר 560 גרם', 'שוקולד מריר 320 גרם', 'שוקולד מריר 560 גרם', 'שוקולד מריר 320 גרם', 'שוקולד מריר 320 גרם']);
  assert.equal(other.category, 'חטיפים וממתקים');
  assert.deepEqual(other.size, { value: 320, unit: 'g', count: 1 }, 'a bar is not a jar: the vote stands');
});

test('a roll\'s length is the size of foil, cling wrap and baking paper; the concepts are measured in metres', () => {
  for (const id of ['aluminum-foil', 'plastic-wrap', 'baking-paper']) assert.equal(conceptById(id, loadConcepts()).sizeUnit, 'm', id);
  assert.deepEqual(sizeHint('plastic-wrap', 'ניקיון וטואלטיקה'), { unitHint: 'm', bareUnit: 'm', cuts: true });
  const foil = productOf('7290000271108', ['2 XPOרדיד אלומיניום 7.5מ']);
  assert.equal(foil.conceptId, 'aluminum-foil');
  assert.deepEqual(foil.size, { value: 7.5, unit: 'm', count: 2 });
  assert.equal(foil.sizeSource, 'name');
  const wrap = productOf('7290000271109', ['ניילון נצמד זוגות 2*30 רמי לוי']);
  assert.deepEqual(wrap.size, { value: 30, unit: 'm', count: 2 }, 'the 30 is metres, not a pack of 30');
  const roll = productOf('7290000271110', ['XPO רדיד אלומינ30ס"מ*60מ', 'רדיד אלומיניום עבה רוחב 30 ס"מ (60 מטר) רמי לוי']);
  assert.deepEqual(roll.size, { value: 60, unit: 'm', count: 1 });
});

test('paper towels: "קשת 8 גלי" counts eight rolls, "ענק3ג" is no 3 g, and the barcode keeps the count its other names state', () => {
  assert.deepEqual(productOf('7290000271111', ['מגבות נייר קשת 8 גלי']).size, { value: 1, unit: 'unit', count: 8 });
  const p = productOf('7290000271112', ['מגבות נייר 3 שכבות ענק3ג', 'נייר מגבת תלת שכבתית 3 יח\' TNX', 'מגבות נייר 3 שכבות גדולות וחזקות XXLי 3 גלילים']);
  assert.equal(p.conceptId, 'paper-towel');
  assert.deepEqual(p.size, { value: 1, unit: 'unit', count: 3 });
});

test('a soda-machine gas cylinder has no volume from its capacity', () => {
  const p = productOf('7290000271113', ['בלון מילוי מיכל גז עד 60 ליטר CQC ורוד סודהסטרים', 'מילוי גז וורוד 60 לי', 'מילוי מיכל גז CQC עד 60 ליטר']);
  assert.equal(p.size, null);
  assert.equal(p.sizeSource, null);
});

// --- a lost decimal point ------------------------------------------------------------------------------------------------
const balm = (id, brand, value, extra = {}) => ({ id, name: id, brand, conceptId: 'lip-balm', isWeighted: false, size: { value, unit: 'g', count: 1 }, sizeSource: 'name', ...extra });
const field = () => [balm('a', 'וזלין', 7), balm('b', 'וזלין', 10), balm('c', 'נוביאה', 4.5), balm('d', 'נוביאה', 5)];
const infoOf = (...ids) => new Map(ids.map((id) => [id, { votes: 1, conflicts: [] }]));

test('dropLostDecimalSizes: one name\'s "48" on a brand whose other sticks are 4.8 g and 5.2 g is dropped, never guessed', () => {
  const products = [...field(), balm('l1', 'לבלו', 48), balm('l2', 'לבלו', 48), balm('l3', 'לבלו', 4.8), balm('l4', 'לבלו', 5.2)];
  const changed = dropLostDecimalSizes(products, infoOf('l1', 'l2', 'l3', 'l4'));
  assert.deepEqual(changed.map((c) => c.id), ['l1', 'l2']);
  assert.equal(products.find((p) => p.id === 'l1').size, null);
  assert.equal(products.find((p) => p.id === 'l1').sizeSource, null);
  assert.deepEqual(products.find((p) => p.id === 'l3').size, { value: 4.8, unit: 'g', count: 1 }, 'the sibling that states 4.8 is the evidence and is kept');
});

test('dropLostDecimalSizes: a tenth that another name of the barcode states replaces it', () => {
  const products = [...field(), balm('l1', 'לבלו', 48), balm('l3', 'לבלו', 4.8)];
  const info = new Map([['l1', { votes: 1, conflicts: [{ text: 'לבלו 4.8 גרם', size: { value: 4.8, unit: 'g', count: 1 } }] }]]);
  dropLostDecimalSizes(products, info);
  assert.deepEqual(products.find((p) => p.id === 'l1').size, { value: 4.8, unit: 'g', count: 1 });
});

test('dropLostDecimalSizes: a real big pack is never touched - it ends in 0, has two names, has no sibling a tenth of it, or is not from a name', () => {
  const big = (id, brand, value, extra) => balm(id, brand, value, extra);
  const products = [...field(), big('k1', 'כללי', 50), big('k2', 'כללי', 480), big('m1', 'מיקס', 346), big('m2', 'מיקס', 20), big('n1', 'לבלו', 48), big('n2', 'לבלו', 4.8), big('n3', 'לבלו', 48, { sizeSource: 'chain' })];
  const changed = dropLostDecimalSizes(products, new Map([['k1', { votes: 1 }], ['k2', { votes: 1 }], ['m1', { votes: 1 }], ['n1', { votes: 2 }], ['n3', { votes: 1 }]]));
  assert.deepEqual(changed, [], 'no 0 ending, a sibling that is not a tenth, two names, a chain-field size');
});

test('dropLostDecimalSizes: needs at least three sized products of other brands, a weighed card or a pack of several is skipped', () => {
  const thin = [balm('a', 'וזלין', 7), balm('b', 'וזלין', 10), balm('l1', 'לבלו', 48), balm('l3', 'לבלו', 4.8)];
  assert.deepEqual(dropLostDecimalSizes(thin, infoOf('l1')), []);
  const multi = [...field(), balm('l1', 'לבלו', 48, { size: { value: 48, unit: 'g', count: 2 } }), balm('l3', 'לבלו', 4.8)];
  assert.deepEqual(dropLostDecimalSizes(multi, infoOf('l1')), []);
});

test('sizeNameVotes counts the chain names that state the size the product got', () => {
  assert.equal(sizeNameVotes(['מלפפון 560 גרם', 'מלפפון 320 גרם', 'מלפפון 560ג'], { value: 560, unit: 'g', count: 1 }), 2);
  assert.equal(sizeNameVotes(['מלפפון'], { value: 560, unit: 'g', count: 1 }), 0);
  assert.equal(sizeNameVotes(['מלפפון 560 גרם'], null), 0);
});

test('a length with no count takes the pair the other names state; one name\'s "זוג" is no count', () => {
  const pair = productOf('7290000271114', ['רדיד אלומניום ארוך 45 ס"מ רוחב ניקול 7.5 מטר', 'זוג רדיד אלומיניום ארוך', 'רדיד אלומיניום רוחב 45 ס"מ - מארז זוג', 'זוג רדיד ניקול ארוך אלומיניום']);
  assert.equal(pair.conceptId, 'aluminum-foil');
  assert.deepEqual(pair.size, { value: 7.5, unit: 'm', count: 2 });
  const one = productOf('7290000271115', ['רדיד אלומניום ארוך 45 ס"מ רוחב ניקול 7.5 מטר', 'זוג רדיד אלומיניום ארוך']);
  assert.deepEqual(one.size, { value: 7.5, unit: 'm', count: 1 }, 'a single "זוג" is not enough to say how many rolls the stated length belongs to');
});

test('a name that itself multiplies is never rewritten by the pack-word rule: five "2*200" beside one "100 גר*2" stay 2 x 200', () => {
  const p = productOf('7290000271116', ['שוקולד פרה 2*200ג', 'שוקולד פרה 2*200 גרם', 'שוקולד פרה 2*200ג', 'שוקולד פרה 2*200 גר', 'שוקולד פרה 2*200ג', 'שוקולד פרה 100 גר*2']);
  assert.deepEqual(p.size, { value: 200, unit: 'g', count: 2 });
});

test('jars: a tie between readings more than 15% apart gives no size from the names (Naor 9.12.2026, "כן, גודל ריק")', () => {
  // 2-2-2 between 550, 560 and 335: no majority, and the tied readings stand more than 15% apart
  const two = productOf('7290000271117', ['מלפפון במלח 550 גרם', 'מלפפון במלח 550 גר', 'מלפפונים במלח 560ג', 'מלפפונים במלח 560 גרם', 'מלפפונים במלח 335 גרם', 'מלפפונים במלח 335 גר']);
  assert.equal(two.size, null);
  const tie = productOf('7290000271118', ['מלפפון במלח 340 גרם', 'מלפפון במלח 340 גר', 'מלפפונים במלח 215ג', 'מלפפונים במלח 215 גרם']);
  assert.equal(tie.size, null, 'a 2-2 tie between 340 and 215 is not a coin toss');
  // a majority still decides
  const three = productOf('7290000271119', ['מלפפון במלח 340 גרם', 'מלפפון במלח 340 גר', 'מלפפונים במלח 340ג', 'מלפפונים במלח 215 גרם']);
  assert.equal(three.size?.value, 340);
  // a tie within 15% is the same size: the vote's tie-break still gives one
  const close = productOf('7290000271120', ['מלפפון במלח 550 גרם', 'מלפפון במלח 550 גר', 'מלפפונים במלח 560ג', 'מלפפונים במלח 560 גרם']);
  assert.ok([550, 560].includes(close.size?.value));
});
