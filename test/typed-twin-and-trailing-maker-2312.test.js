// Products session, 23.12.2026, two proposals for the build:
// 1. A fresh name "rejecting" its own frozen twin is not a typed rejection when a state word settled the side: about 30 of
//    49 typed-majority-lost items were chicken-drumstick vs chicken-drumstick-frozen and the like.
// 2. A chain that leaves ManufacturerName empty and writes the company at the end of the name (Victory: "טחון בקר 1 קג
//    מחפוד קפוא עוף ירושלים") has that company stripped when other chains publish it as their ManufacturerName.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildProducts, setKnownMakers, trailingKnownMaker } from '../scripts/build-products.mjs';

const row = (name, gtin, extra = {}) => ({ gtin, name, price: 30, brand: null, isWeighted: false, ...extra });
const build = (rows) => {
  const chains = {};
  for (const [c, item] of rows) (chains[c] ??= { catalog: { items: [] } }).catalog.items.push(item);
  const report = {};
  const products = buildProducts(chains, { report, minChains: 1, salIsraelGtins: new Set() });
  return { products, report };
};

test('a frozen name against its fresh twin is not listed when the state word settled the side', () => {
  const g = '7290002505020';
  const { products, report } = build([['osherad', row('שוקיים עוף קפוא', g)], ['shufersal', row('שוקיים עוף', g)], ['victory', row('שוקיים עוף ארוז', g)]]);
  assert.equal(products.find((p) => p.gtin === g).conceptId, 'chicken-drumstick-frozen');
  assert.deepEqual(report.typedRejections, []);
});

test('the same pair is still listed when the names state both sides (nothing settled it)', () => {
  const g = '7290002505020';
  const { report } = build([['osherad', row('שוקיים עוף קפוא', g)], ['shufersal', row('שוקיים עוף', g)], ['ramilevy', row('שוקיים עוף טריים', g)]]);
  assert.deepEqual(report.typedRejections.map((r) => [r.winner, r.rejecting]), [['chicken-drumstick', ['chicken-drumstick-frozen']]]);
});

test('build wiring: a twin rejection is dropped only when the product is published on that pair', () => {
  const src = readFileSync(new URL('../scripts/build-products.mjs', import.meta.url), 'utf8');
  assert.match(src, /\.filter\(\(r\) => !\(r\.settledPair && statePairs\(list\)\.get\(r\.product\.conceptId\) === r\.settledPair\)\)/);
});

test('known makers: multi-word ManufacturerName values from two chain families or more, legal tail removed', () => {
  const makers = setKnownMakers({
    osherad: { catalog: { items: [row('נקניקיות עוף', '1', { brand: 'עוף ירושלים' }), row('x', '2', { brand: 'קהילות' })] } },
    ramilevy: { catalog: { items: [row('כרעיים עוף', '3', { brand: 'עוף ירושלים בע"מ' }), row('y', '4', { brand: 'קהילות' })] } },
    victory: { catalog: { items: [row('z', '5', { brand: 'רק כאן אחד' })] } },
  });
  assert.ok(makers.includes('עופ ירושלימ'), makers.join(' | '));
  assert.ok(!makers.some((m) => m.startsWith('קהיל')), 'one word is never a known maker');
  assert.ok(!makers.some((m) => m.startsWith('רק כאנ')), 'one chain family is not enough');
  assert.equal(trailingKnownMaker('טחון בקר 1 קג מחפוד קפוא עוף ירושלים'), 'עופ ירושלימ');
  assert.equal(trailingKnownMaker('עוף ירושלים כרעיים'), null, 'only at the end of the name');
});

test('Victory ground beef with the maker at the end reads as ground beef, not chicken', () => {
  const g = '7290002105749';
  const { products } = build([
    ['victory', row('טחון בקר 1 קג מחפוד קפוא עוף ירושלים', g)],
    ['osherad', row('נקניקיות עוף', '7290002386834', { brand: 'עוף ירושלים' })],
    ['ramilevy', row('כרעיים עוף ארוז', '7290000000017', { brand: 'עוף ירושלים' })],
  ]);
  assert.match(products.find((p) => p.gtin === g).conceptId ?? '', /^beef-ground/);
});
