import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts, assignConcept, conceptById } from '../src/catalog/concepts.js';
import { mkdtempSync, cpSync, writeFileSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CONCEPTS_DIR } from '../src/catalog/concepts.js';
import { buildProducts, slimCatalog, foldIntoConceptCards, cardMinFamilies } from '../scripts/build-products.mjs';

/**
 * Receipt audit 20.11, findings 846 and 917: two gtin-less counter PLUs of yochananof (93642 'תערובת בריאות במשקל' 88/kg,
 * 502113 'בר ים טרי' 124.90/kg). Until 30.11 they stayed unpriced (last-concepts.md, 29.11): a weighed card needed 3
 * agreeing chain families and slimCatalog publishes a barcode-less row only for a concept with a card price.
 *
 * Owner ruling 23 (Naor, 30.11.2026): such an item, sold by weight by ONE chain family, is SHOWN with that chain's price;
 * other chains show it missing unless they sell the same thing (hazihinam 7290000025667 'דג בר-ים טרי' is the same fish).
 * Ruling 16 still keeps the packed cups out of the nut mix. Mechanism: a concept flagged `counterItem: true` gets its card
 * from as few as ONE agreeing family (build-products.mjs, cardMinFamilies); nothing is priced for a chain without a row.
 *
 * The rows below are the chains' own rows as fetch-prices wrote them (data/prices/<chain>/catalog.full.json, 10.10:
 * yochananof 050 502113, yochananof_b 015 93642, hazihinam 103/203 7290000025667). yochananof's own 93642 comes from fill
 * stores 017/007 at 88.00 (ruling 19, fetch-prices.mjs; 29.11 files, not on this disk), so its row is built in that shape.
 */
const concepts = loadConcepts();
const row = (code, name, price, extra = {}) => ({ storeItemId: code, code, gtin: null, name, brand: 'לא ידוע', price, isWeighted: true, unit: 'ק"ג', quantity: 1, unitOfMeasure: '1קילוגרם', unitQty: 'קילוגרם', unitPrice: price, inStock: true, updatedAt: '2026-05-18', promotions: [], ...extra });
const chain = (chainId, storeId, items) => ({ catalog: { chainId, storeId, items }, online: null });
const HEALTH_MIX_YOCHANANOF = row('93642', 'תערובת בריאות במשקל', 88, { sourceStore: '017' });
const HEALTH_MIX_YOCHANANOF_B = row('93642', 'תערובת בריאות במשקל', 95, { updatedAt: '2025-08-08' });
const HEALTH_MIX_CUP_TIVTAAM = { storeItemId: '7290117906545', code: '7290117906545', gtin: '7290117906545', name: 'תערובת בריאות גביע אקסטרה 270 גר', brand: 'לא ידוע', price: 17.5, isWeighted: false, unit: "יח'", inStock: true, promotions: [] };
const BAR_YAM_YOCHANANOF = row('502113', 'בר ים טרי', 124.9, { brand: 'משתנה' });
const BAR_YAM_HAZIHINAM = { storeItemId: '7290000025667', code: '7290000025667', gtin: '7290000025667', name: 'דג בר-ים טרי', brand: null, price: 99, isWeighted: true, unit: 'ק"ג', quantity: null, unitOfMeasure: null, unitQty: 'קילוגרם', unitPrice: 0, inStock: true, updatedAt: '2024-01-09', promotions: [], sourceStore: '203' };
const LAVRAK_HAZIHINAM = { storeItemId: '7290001129524', code: '7290001129524', gtin: '7290001129524', name: 'דג לברק טרי', brand: null, price: 79.9, isWeighted: true, unit: 'ק"ג', inStock: true, promotions: [] };
const UNRELATED = (chainId) => ({ storeItemId: '7290000000001', code: '7290000000001', gtin: '7290000000001', name: 'חלב 3% בקרטון 1 ליטר', brand: 'תנובה', price: 6.9, isWeighted: false, unit: "יח'", inStock: true, promotions: [], __chain: chainId });

const build = (chains) => {
  const products = buildProducts(chains, { minChains: 1 });
  const conceptPrices = new Map(products.filter((p) => p.kind === 'concept').map((p) => [p.conceptId, p.basePrice]));
  const gtins = new Set(products.map((p) => p.gtin));
  const slim = Object.fromEntries(Object.entries(chains).map(([id, data]) => [id, slimCatalog(id, data, gtins, { conceptPrices })]));
  return { products, slim };
};

test('ruling 23: the two counter items have concepts of their own; ruling 16 keeps the packed cup out; bar-yam is not lavrak', () => {
  assert.equal(assignConcept('תערובת בריאות במשקל', concepts), 'health-mix');
  assert.notEqual(assignConcept('תערובת בריאות גביע אקסטרה 270 גר', concepts), 'health-mix', 'ruling 16: a packed cup never joins the weighed mix');
  for (const n of ['בר ים טרי', 'דג בר-ים טרי', 'בר-ים']) assert.equal(assignConcept(n, concepts), 'bar-yam', n);
  assert.notEqual(assignConcept('פילה בר-ים', concepts), 'bar-yam', 'a fillet is not the whole fish');
  assert.equal(assignConcept('לברק טרי במשקל', concepts), 'lavrak-whole');
  assert.equal(assignConcept('דג לברק טרי', concepts), 'lavrak-whole');
  for (const id of ['health-mix', 'bar-yam']) {
    assert.equal(conceptById(id, concepts)?.counterItem, true, id);
    assert.equal(cardMinFamilies(conceptById(id, concepts)), 1, id);
  }
  assert.equal(cardMinFamilies(conceptById('lavrak-whole', concepts)), 3, 'every other concept keeps the 3-family card');
});

test('846 / ruling 23: health mix sold by one family is published and priced at that family only', () => {
  const chains = {
    yochananof: chain('yochananof', '050', [HEALTH_MIX_YOCHANANOF]),
    yochananof_b: chain('yochananof_b', '015', [HEALTH_MIX_YOCHANANOF_B]),
    tivtaam: chain('tivtaam', '1', [HEALTH_MIX_CUP_TIVTAAM]),
    shufersal: chain('shufersal', '1', [UNRELATED('shufersal')]),
  };
  const { products, slim } = build(chains);
  const card = products.find((p) => p.id === 'c-health-mix');
  assert.ok(card, 'a card for the counter item');
  assert.equal(card.kind, 'concept');
  assert.equal(card.isWeighted, true);
  assert.equal(card.gtin, null);
  assert.equal(card.chains, 1, 'one family: yochananof and yochananof_b count once');
  assert.equal(card.basePrice, 88, "the family's own price, no cross-chain median");
  assert.deepEqual(card.sources, [{ chain: 'yochananof', name: 'תערובת בריאות במשקל', price: 88 }, { chain: 'yochananof_b', name: 'תערובת בריאות במשקל', price: 95 }]);
  const y = slim.yochananof.items.find((i) => i.code === '93642');
  assert.ok(y, 'the barcode-less row is published through conceptExtras');
  assert.equal(y.conceptId, 'health-mix');
  assert.equal(y.price, 88);
  assert.equal(y.unit, 'ק"ג');
  assert.equal(slim.yochananof_b.items.find((i) => i.code === '93642')?.conceptId, 'health-mix');
  // No price is invented for a chain that has no such row: shufersal and tivtaam carry nothing with the concept.
  for (const c of ['shufersal', 'tivtaam']) assert.ok(!slim[c].items.some((i) => i.conceptId === 'health-mix'), c);
  // Ruling 16: the packed cup is its own product and does not join the weighed card.
  const cup = products.find((p) => p.gtin === '7290117906545');
  assert.ok(cup && cup.conceptId !== 'health-mix');
});

test('846: a concept WITHOUT counterItem still needs 3 agreeing families (the guard against a shelf stays)', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'concepts-probe-'));
  cpSync(CONCEPTS_DIR, dir, { recursive: true });
  writeFileSync(path.join(dir, 'probe.json'), JSON.stringify({ concepts: [{ id: 'probe-counter', name: 'פרובה דלפק', category: 'פיצוחים ופירות יבשים', sizeUnit: null, synonyms: [], match: { all: ['פרובה דלפק'] } }] }));
  const idx = JSON.parse(readFileSync(path.join(dir, 'index.json'), 'utf8'));
  writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ ...idx, files: [...idx.files, 'probe.json'] }));
  const list = loadConcepts(dir);
  assert.equal(assignConcept('פרובה דלפק במשקל', list), 'probe-counter');
  const chains = { yochananof: chain('yochananof', '1', [row('1', 'פרובה דלפק במשקל', 88)]), hazihinam: chain('hazihinam', '2', [row('2', 'פרובה דלפק במשקל', 90)]) };
  const products = buildProducts(chains, { minChains: 1, concepts: list });
  assert.ok(!products.some((p) => p.conceptId === 'probe-counter' && p.kind === 'concept'), 'two families, no flag: no card');
  const conceptPrices = new Map(products.filter((p) => p.kind === 'concept').map((p) => [p.conceptId, p.basePrice]));
  const slim = slimCatalog('yochananof', chains.yochananof, new Set(products.map((p) => p.gtin)), { conceptPrices, conceptList: list });
  assert.ok(!slim.items.some((i) => i.code === '1'), 'so the row is not published');
});

test('917 / ruling 23: sea bream resolves to its own card, priced at yochananof (502113) and hazihinam (7290000025667)', () => {
  const chains = {
    yochananof: chain('yochananof', '050', [BAR_YAM_YOCHANANOF]),
    hazihinam: chain('hazihinam', '103', [BAR_YAM_HAZIHINAM, LAVRAK_HAZIHINAM]),
    shufersal: chain('shufersal', '1', [UNRELATED('shufersal')]),
  };
  const built = buildProducts(chains, { minChains: 1 });
  const card = built.find((p) => p.id === 'c-bar-yam');
  assert.ok(card, 'a card for the counter fish');
  assert.equal(card.chains, 2);
  assert.deepEqual(card.sources.map((s) => [s.chain, s.price]), [['hazihinam', 99], ['yochananof', 124.9]]);
  // The build folds hazihinam's weighed barcode into the card (it is that chain's kilo of the same fish).
  const { products, folded } = foldIntoConceptCards(built, chains);
  assert.deepEqual(folded.map((p) => p.id), ['g7290000025667']);
  const conceptPrices = new Map(products.filter((p) => p.kind === 'concept').map((p) => [p.conceptId, p.basePrice]));
  const gtins = new Set(products.map((p) => p.gtin));
  const slim = Object.fromEntries(Object.entries(chains).map(([id, data]) => [id, slimCatalog(id, data, gtins, { conceptPrices })]));
  assert.equal(slim.yochananof.items.find((i) => i.code === '502113')?.conceptId, 'bar-yam');
  assert.equal(slim.yochananof.items.find((i) => i.code === '502113')?.price, 124.9);
  const h = slim.hazihinam.items.find((i) => i.code === '7290000025667');
  assert.equal(h?.conceptId, 'bar-yam');
  assert.equal(h?.price, 99);
  // Not merged with lavrak: hazihinam sells both, 99 and 79.9.
  assert.notEqual(slim.hazihinam.items.find((i) => i.code === '7290001129524')?.conceptId, 'bar-yam');
  assert.ok(!slim.shufersal.items.some((i) => i.conceptId === 'bar-yam'), 'a chain without the fish has no price for it');
});

test('ruling 23: with only one family selling the fish (the frozen 19.11 catalogs: hazihinam alone) the card still publishes at that chain', () => {
  const chains = { hazihinam: chain('hazihinam', '103', [BAR_YAM_HAZIHINAM]), shufersal: chain('shufersal', '1', [UNRELATED('shufersal')]) };
  const { products, slim } = build(chains);
  const card = products.find((p) => p.id === 'c-bar-yam');
  assert.equal(card?.chains, 1);
  assert.equal(card?.basePrice, 99);
  assert.equal(slim.hazihinam.items.find((i) => i.code === '7290000025667')?.conceptId, 'bar-yam');
});
