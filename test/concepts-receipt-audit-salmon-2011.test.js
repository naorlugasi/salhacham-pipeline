import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts, assignConcept, conceptById } from '../src/catalog/concepts.js';
import { buildProducts, slimCatalog, rowConcept, conceptInState } from '../scripts/build-products.mjs';

/**
 * 20.11.2026, receipt audit round 2 - salmon, and the fresh/frozen side of a barcode.
 *
 * Five receipts bought fresh salmon fillet by the kilo and three chains answered "missing" (findings 653-655,
 * 905, 906, 932, 933, 1110 and their text and pdf twins). Two tree facts were behind it, next to the engine's
 * one-cheapest-row card:
 *
 *  1. One barcode was frozen at one chain and fresh at the next. 7290000659312 is Tnuva's frozen fillet: Yochananof
 *     writes "פילה סלמון קפוא  תנו", Carrefour, Quik and Yeinot Bitan write "דגי תנובה פילה סלמון". Each weighed row
 *     was tagged from its own name, so the frozen fillet was Carrefour's cheapest row of the FRESH card (84.90
 *     against the fresh fillet's 139.90). A state word on any chain's name now counts for the barcode.
 *  2. "נתחי סלמון" and "מנות סלמון" were two concepts, and chains use the two words for one barcode
 *     (7290003361441 is "מנות סלמון קפוא 600 גרם רביעייה דלידג" at Rami Levy and "נתחי פילה סלמון 600" at
 *     Carrefour), so a 500 g pack of the one never got a 600 g pack of the other (findings 25, 26, 41, 79, 80,
 *     91). They are one concept now; fresh and frozen stay two.
 *
 * Every name below is a real chain name of the 19.11 publish. Measured on those catalogs re-projected: see
 * receipt-audit-2026-11-20/phase2/r1-tr-salmon.md.
 */
const concepts = loadConcepts();
const is = (name, id) => assert.equal(assignConcept(name, concepts), id, `${name} -> ${id}`);

// --- membership by name: what each chain's wording says on its own ---------------------------------------------

test('fresh salmon fillet: the rows the receipts should have been priced from say טרי and are salmon', () => {
  // ramilevy 1750247 / 3361618, yochananof 501130, carrefour 7290000027995 / 7290000618007, yochananof 502311,
  // hazihinam 7290000029498 (the receipt's own row), shufersal, victory 571515
  for (const name of ['פילה סלמון שלם טרי', 'פילה סלמון שלם טרי.', 'פילה סלמון פרוס טרי', 'פילה סלמון טרי  פרימ',
    'פילה סלמון טרי ארוז', 'פילה סלמון טרי ללא עור', 'סלמון נורבגי טרי', 'פילה סלמון טרי']) is(name, 'salmon');
});

test('frozen salmon fillet: the word, a cut-off word and the kilo grade are salmon-frozen', () => {
  // yochananof 7290000659312 / 331225 / 7290008611060, carrefour 7290000611053 / 7290000225940, ramilevy 1690260, victory 659312
  for (const name of ['פילה סלמון קפוא  תנו', 'פילה סלמון נורווגי ק', 'פילה סלמון נורבגי קפ', 'פילה סלומון 1-1.4 קפ',
    'פילה סלמון קפוא', 'פילה סלמון תנובה בואקום קפוא']) is(name, 'salmon-frozen');
});

test('a fillet whose name states no state is not moved by its name: it reads salmon, and nothing here guesses it frozen', () => {
  // carrefour 7290000659312, ramilevy 653280, yochananof 7290008286589, ramilevy 1690277. Two of them ARE frozen
  // (another chain's name, a promotion's text); the name alone does not say so, and a price is not evidence.
  for (const name of ['דגי תנובה פילה סלמון', 'פילה סלמון פרמיום בד"ץ דגי תנובה שקיל', 'פילה סלמון נורווגי', 'פילה סלמון נורבגי']) is(name, 'salmon');
});

test('נתחי and מנות are one concept, fresh and frozen apart', () => {
  // The shopper's pack (shufersal 7296073755104) and the packs the chains should have offered for it.
  for (const name of ['נתחי פילה סלמון ע.ע קפוא', 'מנות סלמון קפוא 600 גרם רביעייה דלידג', 'סלמון מנות 600 גרם קפוא דלידג - לפי יח\'',
    'נתחי פילה דג סלמון קפוא עם עור - 4 נתחים', 'נתחי פילה סלמון קפוא', 'רביעייה מנות פילה סלמון קפוא רמי לוי',
    'מנות סלמון נורווגי ק', 'נתחי סלמון קפוא פרוס']) is(name, 'salmon-portions-frozen');
  // ramilevy 3361632 / 1206843 / 2957355, yochananof 501796, carrefour 7290003361441's own wording, shufersal
  for (const name of ['נתחי פילה סלמון טרי', 'מנות סלמון פרמיום', 'נתחי פילה סלמון', 'נתחי פילה סלמון 600', 'מנות סלמון ללא עור',
    'נתחי דג סלמון טרי קג', 'סלמון פילה מנות לפי משקל']) is(name, 'salmon-portions');
  assert.equal(conceptById('salmon-cuts', concepts), null, 'the split concept is gone');
  assert.equal(conceptById('salmon-cuts-frozen', concepts), null);
});

test('near-miss: a whole piece, a steak and a canned mix are not portions', () => {
  is('נתח סלמון פרימיום', 'salmon');
  is('נתח פילה סלמון קפוא', 'salmon-frozen');
  is('סטייק סלמון  טרי', 'salmon');
  // StarKist cans: "מיקס סלמון נתחי סלמו" is a 160 g ready meal, "נתחי סלמון אטלנטי בר..." a tin in sauce.
  for (const name of ['מיקס סלמון נתחי סלמו', 'נתחי סלמון אטלנטי בר', 'נתחי סלמון אטלנטי בש', 'נתחי סלמון אטלנטי מע',
    'סטארקיסט מיקס נתחי סלמון עם קינואה אדומה וירקות']) is(name, null);
});

// --- the state of a barcode: one chain's word counts for all of them ----------------------------------------------

const weighed = (code, gtin, name, price, brand = 'לא ידוע') => ({ storeItemId: code, code, gtin, name, brand, price, isWeighted: true, unit: 'ק"ג', inStock: true, promotions: [] });
const chain = (chainId, items) => ({ catalog: { chainId, storeId: '1', items }, online: null });
// Real rows of the 19.11 publish (prices per kilo). 7290000659312 is the barcode of the findings.
const salmonChains = () => ({
  yochananof: chain('yochananof', [
    weighed('7290000659312', '7290000659312', 'פילה סלמון קפוא  תנו', 79.9),
    weighed('501130', null, 'פילה סלמון שלם טרי', 109.9),
    weighed('7290008286589', '7290008286589', 'פילה סלמון נורווגי', 69.9, 'פירסט סי פוד'),
  ]),
  carrefour: chain('carrefour', [
    weighed('7290000659312', '7290000659312', 'דגי תנובה פילה סלמון', 84.9, ','),
    weighed('7290000027995', '7290000027995', 'פילה סלמון שלם טרי.', 139.9, ','),
    weighed('7290000662213', '7290000662213', 'נתח פילה סלמון קפוא', 99.9, ','),
  ]),
  ramilevy: chain('ramilevy', [
    weighed('653280', null, 'פילה סלמון פרמיום בד"ץ דגי תנובה שקיל', 79.9),
    weighed('1750247', null, 'פילה סלמון שלם טרי', 119.9),
    weighed('1690260', null, 'פילה סלמון קפוא', 50.8),
  ]),
  victory: chain('victory', [
    weighed('571515', null, 'פילה סלמון טרי', 129, ''),
    weighed('7290001918951', '7290001918951', 'פילה סלמון קוהו קפוא בלדי', 69.9, ''),
  ]),
  mck: chain('mck', [weighed('7290000659312', '7290000659312', 'נתחי פילה סלמון', 79.9, '')]),
});
const build = (chains) => {
  const products = buildProducts(chains, { minChains: 1, concepts });
  const byId = new Map(products.map((p) => [p.id, p]));
  const conceptPrices = new Map(products.filter((p) => p.kind === 'concept').map((p) => [p.conceptId, p.basePrice]));
  const productConcepts = new Map(products.filter((p) => p.gtin && p.kind !== 'concept').map((p) => [p.gtin, p.conceptId ?? null]));
  const gtins = new Set(products.map((p) => p.gtin));
  const slim = (chainId, withProducts = true) => slimCatalog(chainId, chains[chainId], gtins, { conceptPrices, conceptList: concepts, ...(withProducts ? { productConcepts } : {}) }).items;
  return { products, byId, slim, productConcepts };
};

test('a barcode one chain calls קפוא is frozen: the product, its row at every chain, and the cards', () => {
  const { byId, slim } = build(salmonChains());
  assert.equal(byId.get('g7290000659312').conceptId, 'salmon-frozen', 'one name says קפוא, none says טרי');
  // the row at each chain, whatever that chain wrote
  assert.equal(slim('yochananof').find((i) => i.gtin === '7290000659312').conceptId, 'salmon-frozen');
  assert.equal(slim('carrefour').find((i) => i.gtin === '7290000659312').conceptId, 'salmon-frozen', 'carrefour wrote no state word; the barcode is frozen all the same');
  // the fresh card is priced from fresh and unmarked rows only; carrefour's is its fresh fillet now
  const fresh = byId.get('c-salmon');
  assert.deepEqual(fresh.sources.find((s) => s.chain === 'carrefour'), { chain: 'carrefour', name: 'פילה סלמון שלם טרי.', price: 139.9 });
  assert.ok(!fresh.sources.some((s) => s.name === 'דגי תנובה פילה סלמון'), 'the frozen fillet prices the fresh card at no chain');
  assert.deepEqual(byId.get('c-salmon-frozen').sources.find((s) => s.chain === 'carrefour'), { chain: 'carrefour', name: 'דגי תנובה פילה סלמון', price: 84.9 });
  // the fresh rows are still tagged fresh
  assert.equal(slim('carrefour').find((i) => i.gtin === '7290000027995').conceptId, 'salmon');
  assert.equal(slim('yochananof').find((i) => i.name === 'פילה סלמון שלם טרי').conceptId, 'salmon');
});

test('slimCatalog without productConcepts reads a row from its own name, as before (additive option)', () => {
  const { slim } = build(salmonChains());
  assert.equal(slim('carrefour', false).find((i) => i.gtin === '7290000659312').conceptId, 'salmon');
});

test('an unmarked row is never moved without a word: no barcode, or a barcode nobody calls frozen', () => {
  const { byId, slim } = build(salmonChains());
  // ramilevy 653280 has no barcode: nothing says what it is but its name. It stays where its name puts it,
  // cheaper than the fresh fillets or not (receipt audit phase 1, decision 3).
  assert.equal(slim('ramilevy').find((i) => i.storeItemId === '653280').conceptId, 'salmon');
  // yochananof 7290008286589: a barcode, one name, no state word.
  assert.equal(byId.get('g7290008286589').conceptId, 'salmon');
  assert.equal(slim('yochananof').find((i) => i.gtin === '7290008286589').conceptId, 'salmon');
});

test('only the state crosses from the product to a row: what the row is stays the row\'s own reading', () => {
  const { productConcepts } = build(salmonChains());
  // M.C.K sells the same barcode as "נתחי פילה סלמון": frozen like the barcode, portions like its name.
  assert.equal(rowConcept(salmonChains().mck.catalog.items[0], concepts, productConcepts), 'salmon-portions-frozen');
  // a row that says טרי keeps its own reading even under a product voted frozen
  assert.equal(rowConcept(weighed('1', '7290000659312', 'פילה סלמון טרי', 99), concepts, productConcepts), 'salmon');
  // a row of another product altogether is not pulled into the fish counter
  assert.equal(rowConcept(weighed('1', '7290000659312', 'חזה עוף טרי', 39.9), concepts, productConcepts), 'chicken-breast');
  // and a product on the fresh side says nothing about a row: fresh is also where a silent barcode lands
  assert.equal(rowConcept(weighed('1', '7290008286589', 'פילה סלמון קפוא', 60), concepts, productConcepts), 'salmon-frozen');
});

test('the manufacturer line is never the state word', () => {
  const chains = {
    a: chain('a', [weighed('7290000000017', '7290000000017', 'פילה סלמון נורווגי', 80, 'דגים קפואים בע"מ')]),
    b: chain('b', [weighed('7290000000017', '7290000000017', 'פילה סלמון', 82, 'קפוא זן')]),
  };
  assert.equal(build(chains).byId.get('g7290000000017').conceptId, 'salmon');
});

test('chains that contradict each other settle nothing: the vote stands and each row keeps its own word', () => {
  const chains = {
    a: chain('a', [weighed('7290000000024', '7290000000024', 'פילה סלמון טרי', 120)]),
    b: chain('b', [weighed('7290000000024', '7290000000024', 'פילה סלמון קפוא', 70)]),
  };
  const { byId, productConcepts } = build(chains);
  assert.equal(byId.get('g7290000000024').conceptId, 'salmon', 'a 1:1 vote, decided as every tie is (by id)');
  assert.equal(rowConcept(chains.a.catalog.items[0], concepts, productConcepts), 'salmon');
  assert.equal(rowConcept(chains.b.catalog.items[0], concepts, productConcepts), 'salmon-frozen');
});

test('a reviewed name counts like a chain\'s name: 7290000644783 is "דגי תנובה נתחי פילה סלמון קפוא" in verified.json', () => {
  // No chain's name of this barcode says קפוא; the record Naor approved on 27.9 does.
  const chains = {
    victory: chain('victory', [weighed('7290000644783', '7290000644783', 'נתחי פילה סלמון', 89.9, '')]),
    yochananof: chain('yochananof', [weighed('7290000644783', '7290000644783', 'סלמון מנות רביעיה תנ', 89.9, 'טרוטל')]),
    keshet: chain('keshet', [weighed('7290000644783', '7290000644783', 'מנות סלמון ממותג', 94.9, ',')]),
  };
  const { byId, productConcepts } = build(chains);
  assert.equal(byId.get('g7290000644783').conceptId, 'salmon-portions-frozen');
  for (const c of Object.values(chains)) assert.equal(rowConcept(c.catalog.items[0], concepts, productConcepts), 'salmon-portions-frozen', c.catalog.chainId);
});

test('the same holds for every fresh/frozen twin: amnon fillet, sea bass, chicken legs, beef tongue', () => {
  const chains = {
    hazihinam: chain('hazihinam', [
      weighed('7290000663036', '7290000663036', 'פילה אמנון קפוא ללא עור', 39.9, ''),
      weighed('7290000664293', '7290000664293', 'פילה לברק יפני 100% דג', 62.9, ''),
    ]),
    carrefour: chain('carrefour', [
      weighed('7290000663036', '7290000663036', 'פילה אמנון ללא עור 1', 45.9, ','),
      weighed('7290000664293', '7290000664293', 'פילה לברק יפני 100%', 64.9, ','),
    ]),
    shukcity: chain('shukcity', [weighed('7290000664293', '7290000664293', 'פילה לברק יפני 100% דג קפוא תנובה', 69.9)]),
    osherad: chain('osherad', [
      weighed('7290002505013', '7290002505013', 'כרעיים עוף קפוא קהיל', 39.9, 'עוף טוב'),
      weighed('7290002939542', '7290002939542', 'לשון בקר קפוא עטרה', 39.9, 'עטרה'),
    ]),
    shufersal: chain('shufersal', [weighed('7290002505013', '7290002505013', 'כרעיים עוף קהילות מחיר ל', 37.9, 'עוף טוב')]),
    mck: chain('mck', [weighed('7290002939542', '7290002939542', 'לשון בקר עטרה חלק', 44.9, '')]),
  };
  const { byId, productConcepts } = build(chains);
  const want = { 7290000663036: 'amnon-fillet-frozen', 7290000664293: 'lavrak-fillet-frozen', 7290002505013: 'chicken-leg-frozen', 7290002939542: 'beef-tongue-frozen' };
  for (const [gtin, id] of Object.entries(want)) {
    assert.equal(byId.get(`g${gtin}`).conceptId, id, gtin);
    for (const c of Object.values(chains)) for (const item of c.catalog.items) if (item.gtin === gtin) assert.equal(rowConcept(item, concepts, productConcepts), id, `${c.catalog.chainId} ${item.name}`);
  }
});

test('conceptInState: moves a concept inside its own pair only', () => {
  assert.equal(conceptInState('salmon', 'frozen', concepts), 'salmon-frozen');
  assert.equal(conceptInState('salmon-frozen', 'fresh', concepts), 'salmon');
  assert.equal(conceptInState('salmon-portions', 'frozen', concepts), 'salmon-portions-frozen');
  assert.equal(conceptInState('salmon-smoked', 'frozen', concepts), 'salmon-smoked', 'no twin, no move');
  assert.equal(conceptInState('salmon', null, concepts), 'salmon');
});
