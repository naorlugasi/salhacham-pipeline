// Receipt audit 20.11, round 2, ruling 9 (Naor approved 22.11.2026): barcodes are folded automatically only on
// strong evidence - same manufacturer, same normalised name, same size, never both sold by one chain.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findStrongAliases, nameKey } from '../src/catalog/strongAliases.js';
import { applyStrongAliases, buildProducts, validateGtinAliases } from '../scripts/build-products.mjs';
import { loadConcepts } from '../src/catalog/concepts.js';

const FAM = { ybitan: 'carrefour', quik: 'carrefour', yochananof_b: 'yochananof' };
const familyOf = (c) => FAM[c] ?? c;
const row = (chain, gtin, name, manufacturer = 'קוקה קולה') => ({ chain, gtin, name, manufacturer, isWeighted: false });
const find = (rows, opts = {}) => findStrongAliases(rows, { familyOf, ...opts });
const pairs = (r) => r.aliases.map((a) => `${a.alias}>${a.canonical}`);

// the two real Coca-Cola shapes of the audit: one chain's own second barcode for a product the others sell under the common one
const coke = [
  row('shufersal', '7290013585387', 'קולה זירו 1 ליטר', '---'),
  row('keshet', '7290013585387', 'קוקה קולה זירו 1 ל'),
  row('yochananof', '7290013585387', 'קוקה קולה זירו 1 ליט', 'קוקה קולה ישראל'),
  row('osherad', '7290110115975', 'קוקה קולה זירו  1 לי'),
  row('tivtaam', '7290110115975', 'קוקה ZERO  ליטר', 'לא ידוע'),
];

test('nameKey: the manufacturer, the brand words, the size (cut or glued) and the punctuation are not the name; a percent and a flavour are', () => {
  assert.equal(nameKey('קוקה קולה זירו  1 לי', 'קוקה קולה'), 'זירו');
  assert.equal(nameKey('קולה זירו 1 ליטר.', 'קוקה קולה'), 'זירו');
  assert.equal(nameKey('קוקה קולה זירו 1.5ליטר', 'קוקה קולה'), 'זירו');
  assert.equal(nameKey('קוקה קולה 1 ליטר', 'קוקה קולה'), 'קוקה קולה', 'the manufacturer is the whole name: the size-stripped name is compared');
  assert.notEqual(nameKey('חלב תנובה 3% 1 ליטר', 'תנובה'), nameKey('חלב תנובה 1% 1 ליטר', 'תנובה'));
  assert.equal(nameKey('חלב תנובה 3% 1 ליטר', 'תנובה'), 'חלב 3%');
});

test('two barcodes of one product - same manufacturer, name, size, and no chain sells both - are folded onto the one most chains sell', () => {
  const r = find(coke);
  assert.deepEqual(pairs(r), ['7290110115975>7290013585387']);
  assert.equal(r.aliases[0].basis, 'strong');
  assert.deepEqual(r.queue, []);
});

test('the manufacturer is whole name: Coca-Cola 1 L at one chain under a second code is the same product', () => {
  const r = find([
    row('shufersal', '7290013585394', 'קוקה קולה 1 ליטר', '---'), row('victory', '7290013585394', 'קוקה קולה', null),
    row('keshet', '7290013585394', 'קוקה קולה 1 ל'), row('osherad', '7290110115968', 'קוקה קולה 1 ליטר'),
  ]);
  assert.deepEqual(pairs(r), ['7290110115968>7290013585394']);
});

test('a chain that sells both codes says they are two products: Sprite Zero 7290110115838 / 7290110115272 is never folded', () => {
  const sprite = (c, g, m = 'החברה המרכזית לייצור') => row(c, g, 'ספרייט זירו 1.5 ליטר', m);
  const r = find([
    sprite('shufersal', '7290110115838'), sprite('shufersal', '7290110115272'),
    sprite('osherad', '7290110115838'), sprite('osherad', '7290110115272'),
    sprite('carrefour', '7290110115272', ','), sprite('victory', '7290110115272', null),
  ]);
  assert.deepEqual(pairs(r), []);
  assert.deepEqual(r.queue, [], 'a pair a chain sells together is refused, not queued');
  assert.equal(r.refused['both-sold-by-one-chain'], 1);
});

test('the sister chains are one family: a pickup sub-chain selling the other code stops the fold too', () => {
  const r = find([
    row('yochananof', '7290013585387', 'קוקה קולה זירו 1 ליטר'), row('yochananof_b', '7290110115975', 'קוקה קולה זירו 1 ליטר'),
    row('osherad', '7290110115975', 'קוקה קולה זירו 1 ליטר'),
  ]);
  assert.deepEqual(pairs(r), []);
});

test('a different manufacturer, or none, goes to the queue naming the failing test, never applied', () => {
  const r = find([
    row('shufersal', '7290000000017', 'חמאת בוטנים טבעית 510 גרם', 'פרודמאן'), row('victory', '7290000000024', 'חמאת בוטנים טבעית 510 גרם', 'יונייטד פודס'),
    row('keshet', '7290000000031', 'פפריקה חריפה 100 גרם', 'תבליני טעם'), row('mck', '7290000000048', 'פפריקה חריפה 100 גרם', null),
  ]);
  assert.deepEqual(pairs(r), []);
  assert.deepEqual(r.queue.map((q) => [q.gtins.join('+'), q.failing.join()]), [['7290000000017+7290000000024', 'manufacturer'], ['7290000000031+7290000000048', 'manufacturer']]);
});

test('a different size, or no size at all, is not the same product; one failing test is queued, two are only counted', () => {
  const r = find([
    row('a', '7290000000055', 'שמן זית 750 מל', 'יד מרדכי'), row('b', '7290000000062', 'שמן זית 1 ליטר', 'יד מרדכי'),
    row('a', '7290000000079', 'שמן זית כתית', 'יד מרדכי'), row('b', '7290000000086', 'שמן זית כתית', 'יד מרדכי'),
    row('a', '7290000000093', 'עוגיות 200 גרם', 'אסם'), row('b', '7290000000109', 'עוגיות 200 גרם', 'שטראוס'),
  ], { reviewedSize: () => null });
  assert.deepEqual(pairs(r), []);
  // 750 ml and 1 L share no name key once the size is gone? they do: both read "שמן זית" - one test fails (size)
  assert.ok(r.queue.some((q) => q.gtins.join() === '7290000000055,7290000000062' && q.failing.join() === 'size'));
  assert.ok(r.queue.some((q) => q.gtins.join() === '7290000000079,7290000000086' && q.failing.join() === 'size'), 'no size on either side never passes');
});

test('a fat percent is a word of the name: 3% and 1% milk are not folded', () => {
  const r = find([row('a', '7290000000116', 'חלב 3% 1 ליטר', 'תנובה'), row('b', '7290000000123', 'חלב 1% 1 ליטר', 'תנובה')]);
  assert.deepEqual(pairs(r), []);
  assert.deepEqual(r.queue, []);
});

test('a pair a person ruled different in not-aliases.json is never folded', () => {
  const r = find(coke, { notAliases: [['7290013585387', '7290110115975']] });
  assert.deepEqual(pairs(r), []);
  assert.equal(r.refused['ruled-different'], 1);
});

test('a group of three codes is folded only when every pair passes; the code with reviewed aliases stays the canonical', () => {
  const rows = [
    row('a', '7290000000130', 'עוגיות שוקולד 200 גרם', 'אסם'), row('b', '7290000000147', 'עוגיות שוקולד 200 גרם', 'אסם'), row('c', '7290000000154', 'עוגיות שוקולד 200 גרם', 'אסם'),
  ];
  assert.deepEqual(pairs(find(rows)).sort(), ['7290000000147>7290000000130', '7290000000154>7290000000130']);
  const withReviewed = find(rows, { configCanonicals: new Set(['7290000000154']) });
  assert.deepEqual(pairs(withReviewed).sort(), ['7290000000130>7290000000154', '7290000000147>7290000000154']);
  // chain "a" sells both the first and the third code: the whole group is queued, not the half that happened to agree
  const clash = find([...rows, row('a', '7290000000154', 'עוגיות שוקולד 200 גרם', 'אסם')]);
  assert.deepEqual(pairs(clash), []);
  assert.deepEqual(clash.queue.filter((q) => q.gtins.length === 3).map((q) => q.failing), [['not-every-pair-passes']]);
});

test('one chain\'s stray name does not tie a barcode to another product', () => {
  const r = find([
    row('a', '7290000000161', 'ספרייט ליים 1 ליטר'), row('b', '7290000000161', 'ספרייט ליים 1 ליטר'), row('c', '7290000000161', 'קוקה קולה 1 ליטר'),
    row('d', '7290000000178', 'קוקה קולה 1 ליטר'),
  ]);
  assert.deepEqual(pairs(r), []);
});

test('a code whose own chains disagree on what it is (one name per chain family, tied) never matches: its pairs go to the queue as name-ambiguous', () => {
  const r = find([
    row('mck', '7290002862031', 'חריסה מתוקה 250 גרם', 'הררית'), row('shufersal', '7290002862031', 'חריסה פיקנטית 250 גרם', 'הררית'),
    row('ramilevy', '7290019283799', 'חריסה מתוקה 250 גרם', 'הררית'),
  ]);
  assert.deepEqual(pairs(r), []);
  assert.ok(r.queue.some((q) => q.failing.includes('name-ambiguous') && q.gtins.includes('7290019283799')));
});

test('a plain name that more chain families write outvotes two single-chain qualifiers: the code is not ambiguous', () => {
  const r = find([
    row('a', '7290000000222', 'קוקה קולה 1 ליטר'), row('b', '7290000000222', 'קוקה קולה 1 ליטר'), row('c', '7290000000222', 'קלאסי קוקה קולה 1 ליטר'), row('d', '7290000000222', 'בודד קוקה קולה 1 ליטר'),
    row('e', '7290000000239', 'קוקה קולה 1 ליטר'),
  ]);
  assert.deepEqual(pairs(r), ['7290000000239>7290000000222']);
});

test('nameKey: a number glued after letters, and a unit written before its number, are a size', () => {
  assert.equal(nameKey('חריסה פיקנטי250ג', 'הררית'), 'חריסה פיקנטי');
  assert.equal(nameKey('קולה זירו ליטר 1', 'קוקה קולה'), 'זירו');
});

test('a manufacturer with a legal-entity suffix is the same manufacturer as without it', () => {
  const r = find([
    row('a', '7290000000208', 'חומוס צמחי 400 גרם', 'ברא צמחים בע"מ'), row('b', '7290000000208', 'חומוס צמחי 400 גרם', 'ברא צמחים בע"מ'),
    row('c', '7290000000215', 'חומוס צמחי 400 גרם', 'ברא צמחים'),
  ]);
  assert.deepEqual(pairs(r).length, 1);
});

test('weighed rows and rows without a barcode are not read', () => {
  const r = find([{ ...row('a', '7290000000185', 'עגבניות 1 קג'), isWeighted: true }, { ...row('b', '7290000000192', 'עגבניות 1 קג'), isWeighted: true }, row('c', null, 'עגבניות 1 קג')]);
  assert.deepEqual(pairs(r), []);
});

// ---- the build: the rows are rewritten like a reviewed alias, the product carries the alias, the chain's own code stays
const item = (code, name, price, brand) => ({ storeItemId: code, code, gtin: code, name, brand, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [] });
const chain = (chainId, items) => ({ catalog: { chainId, storeId: '1', items }, online: null, codes: null });

test('applyStrongAliases rewrites the secondary code to the canonical in the chain that sells it, keeps its own code, and the product lists the alias', () => {
  const chains = {
    shufersal: chain('shufersal', [item('7290013585387', 'קולה זירו 1 ליטר', 7.5, '---')]),
    keshet: chain('keshet', [item('7290013585387', 'קוקה קולה זירו 1 ל', 6.9, 'קוקה קולה')]),
    osherad: chain('osherad', [item('7290110115975', 'קוקה קולה זירו  1 לי', 6.9, 'קוקה קולה')]),
  };
  const result = applyStrongAliases(chains, [], { notAliases: [] });
  assert.deepEqual(result.aliases.map((a) => `${a.alias}>${a.canonical}`), ['7290110115975>7290013585387']);
  const row = chains.osherad.catalog.items[0];
  assert.equal(row.gtin, '7290013585387');
  assert.equal(row.code, '7290110115975', 'the chain\'s own code is what its cart knows the item by');
  assert.equal(row.storeItemId, '7290110115975');
  const products = buildProducts(chains, { minChains: 1, max: 100, concepts: loadConcepts(), aliases: result.aliases });
  const p = products.find((x) => x.gtin === '7290013585387');
  assert.equal(p.chains, 3);
  assert.deepEqual(p.gtinAliases, ['7290110115975']);
  assert.equal(products.some((x) => x.gtin === '7290110115975'), false);
  validateGtinAliases(result.aliases);
});

test('applyStrongAliases leaves a pair a chain sells together exactly as published', () => {
  const chains = {
    shufersal: chain('shufersal', [item('7290110115838', 'ספרייט זירו 1.5 ליטר', 8.5, 'החברה המרכזית לייצור'), item('7290110115272', 'ספרייט זירו 1.5 ליטר', 8.5, 'החברה המרכזית לייצור')]),
    osherad: chain('osherad', [item('7290110115838', 'ספרייט זירו 1.5 ליטר', 8.2, 'החברה המרכזית לייצור')]),
  };
  const result = applyStrongAliases(chains, [], { notAliases: [] });
  assert.deepEqual(result.aliases, []);
  assert.deepEqual(chains.shufersal.catalog.items.map((i) => i.gtin), ['7290110115838', '7290110115272']);
});

test('one manufacturer, several brands: Coke Zero 1 L and Sprite Zero 1 L share manufacturer, size and "zero" and are not one name', () => {
  const r = find([
    row('shufersal', '7290013585387', 'קולה זירו 1 ליטר'), row('keshet', '7290013585387', 'קוקה קולה זירו 1 ל'),
    row('osherad', '7290110117160', 'ספרייט זירו 1 ליטר'), row('victory', '7290110117160', 'ספרייט זירו 1 ליטר'),
  ]);
  assert.deepEqual(pairs(r), []);
  assert.deepEqual(r.queue, []);
});

test('applyStrongAliases: an automatic pairing that does not validate against the reviewed list is queued with a warn line, never thrown (the publish is not cancelled)', () => {
  const chains = () => ({
    shufersal: chain('shufersal', [item('7290013585387', 'קולה זירו 1 ליטר', 7.5, '---')]),
    keshet: chain('keshet', [item('7290013585387', 'קוקה קולה זירו 1 ל', 6.9, 'קוקה קולה')]),
    osherad: chain('osherad', [item('7290110115975', 'קוקה קולה זירו  1 לי', 6.9, 'קוקה קולה')]),
  });
  // a reviewed alias already folds the canonical elsewhere: folding into it too would chain two merges
  const reviewed = [{ alias: '7290013585387', canonical: '7290000000185' }];
  const warns = [];
  const c = chains();
  const result = applyStrongAliases(c, reviewed, { notAliases: [], warn: (m) => warns.push(m) });
  assert.deepEqual(result.aliases, [], 'not applied');
  assert.equal(c.osherad.catalog.items[0].gtin, '7290110115975', 'the row is left as published');
  const q = result.queue.find((x) => x.failing.includes('alias-config-conflict'));
  assert.deepEqual(q.gtins, ['7290110115975', '7290013585387']);
  assert.equal(warns.length, 1);
  assert.match(warns[0], /7290110115975 -> 7290013585387/);
  // the same pair with no conflicting reviewed alias still applies
  const ok = applyStrongAliases(chains(), [], { notAliases: [], warn: (m) => warns.push(m) });
  assert.equal(ok.aliases.length, 1);
  assert.equal(warns.length, 1);
  // the reviewed file itself still throws: validateGtinAliases is unchanged
  assert.throws(() => validateGtinAliases([{ alias: 'x', canonical: 'y' }]));
});
