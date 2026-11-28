// Receipt audit 20.11, round 1, identity (r1-tr-identity, 22.11): a chain's short weighed code is tied to the barcode
// it is the tail of only on evidence in the files; a folded row keeps its barcode; a letterless manufacturer value is
// never a brand; a row whose name was cut before the brand word is own-label by the catalogue's brand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProducts, slimCatalog, foldIntoConceptCards, linkShortWeighedCodes, loadShortCodeLinks, paddedIsraeliBarcode, rowConcept, loadReviewedBrands } from '../scripts/build-products.mjs';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadConcepts } from '../src/catalog/concepts.js';
import { gtinCheckDigitOk } from '../src/catalog/priceXml.js';

const concepts = loadConcepts();
const weighed = (code, name, price, extra = {}) => ({ storeItemId: code, code, gtin: /^\d{13}$/.test(code) ? code : null, name, brand: null, price, isWeighted: true, unit: 'ק"ג', inStock: true, promotions: [], ...extra });
const chain = (chainId, items) => ({ catalog: { chainId, storeId: '1', items }, online: null, codes: null });
const linkOf = (chains) => linkShortWeighedCodes(chains, concepts).map((l) => `${l.chain} ${l.code} ${l.gtin}`);

test('paddedIsraeliBarcode: 729 + the code padded to 13 digits, only for 5-7 digits with a valid check digit', () => {
  assert.equal(paddedIsraeliBarcode('9077490'), '7290009077490');
  assert.equal(paddedIsraeliBarcode('46563'), '7290000046563');
  assert.equal(paddedIsraeliBarcode('9077491'), null, 'check digit fails');
  assert.equal(paddedIsraeliBarcode('978'), null, 'three digits are the shared produce scheme, not a tail');
  assert.equal(paddedIsraeliBarcode('12345678'), null, 'eight digits are a barcode of their own');
  assert.equal(paddedIsraeliBarcode('90774a0'), null);
  assert.ok(gtinCheckDigitOk('7290009077490'));
});

test('a short weighed code takes the barcode it is the tail of when another chain publishes that barcode under an agreeing name', () => {
  const chains = {
    shufersal: chain('shufersal', [weighed('7290009077490', 'זית מרוקאי במשקל', 58, { storeItemId: 'P_9077490' })]),
    hazihinam: chain('hazihinam', [weighed('7290009077490', 'זית בסגנון מרוקאי', 62)]),
    victory: chain('victory', [weighed('9077490', 'זית מרוקאי', 58)]),
  };
  const linked = linkShortWeighedCodes(chains, concepts);
  assert.deepEqual(linked.map((l) => [l.chain, l.code, l.gtin]), [['victory', '9077490', '7290009077490']]);
  const row = chains.victory.catalog.items[0];
  assert.equal(row.gtin, '7290009077490');
  assert.equal(row.code, '9077490', 'the chain\'s own code is what its till and site know the item by');
  assert.equal(row.storeItemId, '9077490');
  // The product is now sold at three chains, and Victory's row is priced by barcode and still prices the card.
  const products = buildProducts(chains, { minChains: 1, max: 100, concepts });
  const olive = products.find((p) => p.gtin === '7290009077490');
  assert.equal(olive.chains, 3);
  assert.equal(olive.isWeighted, true);
  const slim = slimCatalog('victory', chains.victory, new Set(products.map((p) => p.gtin)), { conceptPrices: new Map([['olives', 58]]), conceptList: concepts });
  assert.deepEqual(slim.items.map((i) => [i.code, i.gtin, i.conceptId]), [['9077490', '7290009077490', 'olives']]);
});

test('the manufacturer and the selling-form words are not words of the product, and the longer name may say more', () => {
  const chains = {
    hazihinam: chain('hazihinam', [weighed('7290002385455', 'בולגרית מעודנת 24%', 68)]),
    shufersal: chain('shufersal', [weighed('7290002385455', 'בולגרית מעודנת 24% במשקל', 59, { brand: 'מחלבות גד' })]),
    victory: chain('victory', [weighed('2385455', 'בולגרית מעודנת 24% מעדנייה גד', 70)]),
    yochananof: chain('yochananof', [weighed('46563', 'גבינה קשה פרמזן', 129, { brand: 'תנובה' })]),
    carrefour: chain('carrefour', [weighed('7290000046563', 'גבינה קשה גבע פרמזן', 149, { brand: ',' })]),
  };
  assert.deepEqual(linkOf(chains), ['victory 2385455 7290002385455', 'yochananof 46563 7290000046563']);
});

test('a name cut short agrees through its last word', () => {
  const chains = {
    yochananof: chain('yochananof', [weighed('7290009077704', 'זית מבוקע/חרוזית/יוו', 69)]),
    victory: chain('victory', [weighed('9077704', 'זית יווני מבוקע חרוזית', 69)]),
  };
  assert.deepEqual(linkOf(chains), ['victory 9077704 7290009077704']);
});

test('no blind padding: every missing piece of evidence leaves the row as it was', () => {
  const untouched = (chains, why) => {
    assert.deepEqual(linkOf(chains), [], why);
    for (const c of Object.values(chains)) for (const item of c.catalog.items) assert.equal(item.gtin, /^\d{13}$/.test(item.code) ? item.code : null, `${why}: ${item.code}`);
  };
  untouched({ victory: chain('victory', [weighed('9077490', 'זית מרוקאי', 58)]) }, 'no chain publishes the barcode');
  untouched({
    hazihinam: chain('hazihinam', [weighed('7290001664384', 'פילה עגל טרי', 180)]),
    victory: chain('victory', [weighed('1664384', 'עצמות בקר', 9.9)]),
  }, 'the same number is another item at the other chain');
  untouched({
    yochananof: chain('yochananof', [weighed('7290009077704', 'זית מבוקע/חרוזית/יוו', 69)]),
    victory: chain('victory', [weighed('9077704', 'זית שבור', 69)]),
  }, 'a word of the shorter name is missing from the longer one');
  untouched({
    yochananof: chain('yochananof', [weighed('7290009077575', 'זית סורי/מרוקאי במשקל', 58)]),
    victory: chain('victory', [weighed('9077575', 'זיתים', 58)]),
  }, 'a one-word name agrees with every olive');
  untouched({
    shufersal: chain('shufersal', [weighed('7290009077490', 'זית מרוקאי במשקל', 58)]),
    victory: chain('victory', [weighed('9077490', 'זית מרוקאי', 58, { isWeighted: false, unit: "יח'" })]),
  }, 'the short row is not sold by weight');
  untouched({
    shufersal: chain('shufersal', [weighed('7290009077490', 'זית מרוקאי 500 גרם', 18, { isWeighted: false, unit: "יח'" })]),
    victory: chain('victory', [weighed('9077490', 'זית מרוקאי', 58)]),
  }, 'the barcode is a pack, not a kilo');
  untouched({
    shufersal: chain('shufersal', [weighed('7290009077490', 'זית מרוקאי במשקל', 58)]),
    victory: chain('victory', [weighed('9077490', 'זית מרוקאי', 5.8)]),
  }, 'the prices are not a kilo of the same thing');
  untouched({
    hazihinam: chain('hazihinam', [weighed('7290004194550', 'כנפיים עוף טרי ארוז מחפוד', 14.9)]),
    victory: chain('victory', [weighed('4194550', 'כנפיים עוף קפוא ארוז מחפוד', 14.9)]),
  }, 'fresh and frozen are two products');
  untouched({
    hazihinam: chain('hazihinam', [weighed('7290009077490', 'זית מרוקאי אורגני', 62)]),
    victory: chain('victory', [weighed('9077490', 'זית מרוקאי', 58)]),
  }, 'organic is its own product');
  untouched({
    carrefour: chain('carrefour', [weighed('7290009077490', 'זית מרוקאי', 62)]),
    ybitan: chain('ybitan', [weighed('9077490', 'זית מרוקאי', 58)]),
  }, 'one chain family files both: two items');
  untouched({
    shufersal: chain('shufersal', [weighed('7290009077490', 'זית מרוקאי במשקל', 58)]),
    victory: chain('victory', [weighed('9077491', 'זית מרוקאי', 58)]),
  }, 'the check digit fails');
});

test('a row that says nothing about its state follows the barcode it was tied to', () => {
  const chains = {
    hazihinam: chain('hazihinam', [weighed('7290000663036', 'פילה אמנון קפוא ללא עור', 39.9)]),
    victory: chain('victory', [weighed('663036', 'פילה אמנון ללא עור', 39.9)]),
  };
  assert.deepEqual(linkOf(chains), ['victory 663036 7290000663036']);
  const products = buildProducts(chains, { minChains: 1, max: 100, concepts });
  const productConcepts = new Map(products.filter((p) => p.gtin).map((p) => [p.gtin, p.conceptId]));
  assert.equal(productConcepts.get('7290000663036'), 'amnon-fillet-frozen');
  assert.equal(rowConcept(chains.victory.catalog.items[0], concepts, productConcepts), 'amnon-fillet-frozen');
});

test('a product folded into its concept card leaves its barcode on the rows (foldedGtin), and they follow its state', () => {
  const chains = {
    a: chain('a', [weighed('101', 'מלפפון', 5.9), weighed('7290055500028', 'מלפפון ארוז', 6.9)]),
    b: chain('b', [weighed('202', 'מלפפון', 6.9)]),
    c: chain('c', [weighed('303', 'מלפפון', 7.9)]),
  };
  const { products, folded } = foldIntoConceptCards(buildProducts(chains, { minChains: 1, max: 100, concepts }), chains, concepts);
  assert.deepEqual(folded.map((p) => p.id), ['g7290055500028']);
  assert.ok(products.some((p) => p.id === 'c-cucumber'));
  assert.ok(!products.some((p) => p.id === 'g7290055500028'));
  const row = chains.a.catalog.items[1];
  assert.equal(row.gtin, null);
  assert.equal(row.foldedGtin, '7290055500028');
  assert.equal(row.code, '7290055500028');
  assert.equal(chains.a.catalog.items[0].foldedGtin, undefined, 'a row that never had a barcode gains no field');
  // The published row carries the field, next to the card's tag.
  const slim = slimCatalog('a', chains.a, new Set(products.map((p) => p.gtin)), { conceptPrices: new Map([['cucumber', 6.9]]), conceptList: concepts });
  assert.deepEqual(slim.items.map((i) => [i.code, i.gtin ?? null, i.foldedGtin ?? null, i.conceptId]), [['101', null, null, 'cucumber'], ['7290055500028', null, '7290055500028', 'cucumber']]);
  // One chain's "קפוא" counts at the chains that left the word out, also after the fold took the barcode.
  const productConcepts = new Map([['7290000652177', 'nile-perch-frozen']]);
  const silent = { ...weighed('7290000652177', 'נתחי פילה נסיכה 100%', 74.9), gtin: null };
  assert.equal(rowConcept(silent, concepts, productConcepts), 'nile-perch', 'a row with no barcode at all has no product to follow');
  assert.equal(rowConcept({ ...silent, foldedGtin: '7290000652177' }, concepts, productConcepts), 'nile-perch-frozen');
  assert.equal(rowConcept({ ...silent, name: 'נתחי פילה נסיכה טרי', foldedGtin: '7290000652177' }, concepts, productConcepts), 'nile-perch', 'a row that says טרי keeps its own reading');
});

test('a manufacturer value without a letter is never the brand', () => {
  const packed = (chainId, brand) => chain(chainId, [{ storeItemId: '7290055500011', code: '7290055500011', gtin: '7290055500011', name: 'עוגיות חמאה 200 גרם', brand, price: 9.9, isWeighted: false, unit: "יח'", inStock: true, promotions: [] }]);
  const brandOf = (values) => buildProducts(Object.fromEntries(values.map((b, i) => [`c${i}`, packed(`c${i}`, b)])), { minChains: 1, max: 10, concepts })[0].brand;
  assert.equal(brandOf([',', ',', ',']), null, 'Carrefour\'s empty field');
  assert.equal(brandOf(['-', '4471', 'לא ידוע']), null, 'a dash, a supplier number, a filler');
  assert.equal(brandOf([',', ',', 'אחוה']), 'אחוה', 'the one chain that names it wins over two that say nothing');
  assert.equal(brandOf(['גד', 'גד']), 'גד', 'a two-letter name is a name');
  assert.equal(brandOf(['גידרון תעשיות בע"מ']), 'גידרון תעשיות בע"מ', 'a company name is still the only brand the product has');
});

test('own label by the catalogue brand: a row whose name was cut before the brand word, on a barcode one family sells', () => {
  const [gtin] = [...loadReviewedBrands()].find(([g, brand]) => brand === 'קרפור' && !g.startsWith('356007')) ?? [];
  assert.ok(gtin, 'config/products/brands.json holds a barcode outside Carrefour\'s own prefixes whose reviewed brand is קרפור');
  const row = (name) => ({ storeItemId: gtin, code: gtin, gtin, name, brand: 'יותאי פרודוס קו.אל.ט', price: 8.9, isWeighted: false, unit: "יח'", inStock: true, promotions: [] });
  const family = { carrefour: chain('carrefour', [row('אורז לבן 1 קילו ארוז')]), ybitan: chain('ybitan', [row('אורז לבן 1 קילו ארוז')]) };
  const [product] = buildProducts(family, { minChains: 1, max: 10, concepts });
  assert.equal(product.privateLabelOf, 'carrefour', 'sub-chains count for the family head');
  const ownLabelOf = new Map([[gtin, product.privateLabelOf]]);
  const gtins = new Set([gtin]);
  assert.equal(slimCatalog('carrefour', family.carrefour, gtins, { ownLabelOf }).items[0].privateLabel, true);
  assert.equal(slimCatalog('ybitan', family.ybitan, gtins, { ownLabelOf }).items[0].privateLabel, true);
  assert.equal(slimCatalog('carrefour', family.carrefour, gtins).items[0].privateLabel, undefined, 'nobody vouched for the brand record: the row is not marked');
  // A brand record on a barcode another chain sells too is not evidence of an own label (the lookup is sometimes
  // wrong, and nothing in the row backs it), while a word in the row's own name still is.
  const shared = { ...family, mck: chain('mck', [row('אורז לבן 1 קילו ארוז')]) };
  assert.equal(buildProducts(shared, { minChains: 1, max: 10, concepts })[0].privateLabelOf, null);
  const named = { carrefour: chain('carrefour', [row('אורז לבן 1 קילו - קרפ')]), mck: chain('mck', [row('אורז לבן 1 קילו ארוז')]) };
  assert.equal(buildProducts(named, { minChains: 1, max: 10, concepts })[0].privateLabelOf, 'carrefour');
  assert.equal(slimCatalog('carrefour', named.carrefour, gtins).items[0].privateLabel, true);
  assert.equal(slimCatalog('mck', named.mck, gtins, { ownLabelOf }).items[0].privateLabel, undefined, 'the brand marks the family\'s own rows only');
});

// Ruling 9 (Naor 22.11.2026), the short weighed codes: a row that fails only the name test is queued for a person, never linked.
const olive = (extra) => ({
  yochananof: chain('yochananof', [weighed('7290009077575', 'זית סורי/מרוקאי במשק', 58)]),
  victory: chain('victory', [weighed('9077575', 'זיתים', 58)]),
  ...extra,
});

test('ruling 9: a short weighed code refused only on its name goes to the review queue with its evidence and stays unlinked', () => {
  const chains = {
    yochananof: chain('yochananof', [weighed('7290009077704', 'זית מבוקע/חרוזית/יוו', 69)]),
    victory: chain('victory', [weighed('9077704', 'זית שבור', 69)]),
  };
  const queue = [];
  assert.deepEqual(linkShortWeighedCodes(chains, concepts, { queue }), []);
  assert.equal(chains.victory.catalog.items[0].gtin, null, 'never linked on weak evidence');
  assert.equal(queue.length, 1);
  const [q] = queue;
  assert.deepEqual([q.reason, q.chain, q.code, q.gtin, q.name, q.price], ['name', 'victory', '9077704', '7290009077704', 'זית שבור', 69]);
  assert.deepEqual(q.accept, { chain: 'victory', code: '9077704', gtin: '7290009077704' });
  assert.equal(q.candidates.length, 1);
  assert.deepEqual([q.candidates[0].family, q.candidates[0].name, q.candidates[0].price], ['yochananof', 'זית מבוקע/חרוזית/יוו', 69]);
  assert.ok(q.conceptId === null || typeof q.conceptId === 'string');
});

test('ruling 9: a one-word name is queued, not linked, and the one-word guard is unchanged', () => {
  const chains = olive();
  const queue = [];
  assert.deepEqual(linkOf(olive()), []);
  assert.deepEqual(linkShortWeighedCodes(chains, concepts, { queue }), []);
  assert.deepEqual(queue.map((q) => [q.chain, q.code]), [['victory', '9077575']]);
});

test('ruling 9: a row that fails any other test is not queued (only the name test queues)', () => {
  const cases = {
    'another family files both': { carrefour: chain('carrefour', [weighed('7290009077704', 'זית מבוקע', 69)]), ybitan: chain('ybitan', [weighed('9077704', 'זית שבור', 69)]) },
    'organic differs': { a: chain('a', [weighed('7290009077704', 'זית מבוקע אורגני', 69)]), victory: chain('victory', [weighed('9077704', 'זית שבור', 69)]) },
    'prices outside the band': { a: chain('a', [weighed('7290009077704', 'זית מבוקע', 69)]), victory: chain('victory', [weighed('9077704', 'זית שבור', 6.9)]) },
    'fresh vs frozen': { a: chain('a', [weighed('7290004194550', 'כנפיים עוף טרי ארוז מחפוד', 14.9)]), victory: chain('victory', [weighed('4194550', 'כנפיים עוף קפוא ארוז מחפוד', 14.9)]) },
    'check digit fails': { a: chain('a', [weighed('7290009077704', 'זית מבוקע', 69)]), victory: chain('victory', [weighed('9077705', 'זית שבור', 69)]) },
    'nobody publishes the barcode': { victory: chain('victory', [weighed('9077704', 'זית שבור', 69)]) },
    'not sold by weight': { a: chain('a', [weighed('7290009077704', 'זית מבוקע', 69)]), victory: chain('victory', [weighed('9077704', 'זית שבור', 69, { isWeighted: false, unit: "יח'" })]) },
  };
  for (const [why, chains] of Object.entries(cases)) {
    const queue = [];
    linkShortWeighedCodes(chains, concepts, { queue });
    assert.deepEqual(queue, [], why);
  }
});

test('ruling 9: a row that links on evidence is not queued, and the queue never changes what links', () => {
  const make = () => ({
    shufersal: chain('shufersal', [weighed('7290009077490', 'זית מרוקאי במשקל', 58)]),
    victory: chain('victory', [weighed('9077490', 'זית מרוקאי', 58), weighed('9077704', 'זית שבור', 69)]),
    yochananof: chain('yochananof', [weighed('7290009077704', 'זית מבוקע/חרוזית/יוו', 69)]),
  });
  const queue = [];
  const withQueue = linkShortWeighedCodes(make(), concepts, { queue });
  assert.deepEqual(withQueue, linkShortWeighedCodes(make(), concepts));
  assert.deepEqual(withQueue.map((l) => l.code), ['9077490']);
  assert.deepEqual(queue.map((q) => q.code), ['9077704']);
});

test('ruling 9: a reviewed accept links the queued row on the next build, through the same function', () => {
  const chains = olive();
  const queue = [];
  linkShortWeighedCodes(olive(), concepts, { queue });
  const reviewed = [{ ...queue[0].accept, why: 'a person looked', since: '2026-11-27' }];
  const linked = linkShortWeighedCodes(chains, concepts, { reviewed });
  assert.deepEqual(linked.map((l) => [l.chain, l.code, l.gtin, l.reviewed]), [['victory', '9077575', '7290009077575', true]]);
  const row = chains.victory.catalog.items[0];
  assert.deepEqual([row.gtin, row.code, row.storeItemId], ['7290009077575', '9077575', '9077575'], 'the chain keeps its own code');
  // an entry that no longer fits (the chain family now files the barcode itself) is ignored
  const both = olive({ victory: chain('victory', [weighed('9077575', 'זיתים', 58), weighed('7290009077575', 'זית סורי', 58)]) });
  assert.deepEqual(linkShortWeighedCodes(both, concepts, { reviewed }), []);
  // a stale accept: the chain reused the code for something far outside the kilo band, or nobody else publishes the barcode
  const reused = olive({ victory: chain('victory', [weighed('9077575', 'זיתים', 5)]) });
  assert.deepEqual(linkShortWeighedCodes(reused, concepts, { reviewed }), []);
  assert.ok(!reused.victory.catalog.items[0].gtin);
  const alone = { victory: chain('victory', [weighed('9077575', 'זיתים', 58)]) };
  assert.deepEqual(linkShortWeighedCodes(alone, concepts, { reviewed }), []);
});

test('ruling 9: shortCodeLinks in config are validated (barcode must be 729 + the code) and the shipped list loads', () => {
  for (const l of loadShortCodeLinks()) assert.ok(l.why && l.since, `short code link ${l.chain} ${l.code} needs why and since`);
  const dir = mkdtempSync(path.join(tmpdir(), 'scl-'));
  const f = path.join(dir, 'aliases.json');
  writeFileSync(f, JSON.stringify({ aliases: [], shortCodeLinks: [{ chain: 'victory', code: '9077575', gtin: '7290009077575' }] }));
  assert.equal(loadShortCodeLinks(f).length, 1);
  writeFileSync(f, JSON.stringify({ shortCodeLinks: [{ chain: 'victory', code: '9077575', gtin: '7290009077490' }] }));
  assert.throws(() => loadShortCodeLinks(f), /729 \+ the code/);
  writeFileSync(f, JSON.stringify({ shortCodeLinks: [{ chain: 'victory', code: '9077575', gtin: '7290009077575' }, { chain: 'victory', code: '9077575', gtin: '7290009077575' }] }));
  assert.throws(() => loadShortCodeLinks(f), /used twice/);
});
