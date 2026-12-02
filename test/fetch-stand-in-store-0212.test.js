// Osher Ad has no online store; its catalogue stands in from a branch (main session 2.12.2026,
// config/stand-in-stores.json). The largest-file fallback flipped between 028 (07:00), 011 (07:10), 023 and 026
// (08:00) from run to run, and Segal semi-dry white, in 026's file and not 028's, came and went with it.
// File names are the portal's own shape for chain 7290103152017.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { standInChoice } from '../scripts/fetch-prices.mjs';

const CHAIN = '7290103152017';
const file = (store, day, time = '0800') => `PriceFull${CHAIN}-001-${store}-${day}${time}.gz`;
const config = JSON.parse(readFileSync(new URL('../config/stand-in-stores.json', import.meta.url), 'utf8'));
const stores = config.chains.osherad.stores;
const today = '2026-12-03';
const now = Date.parse('2026-12-03T05:55:00+02:00');
const choose = (listed, lastGood) => standInChoice({ listed, chain: CHAIN, stores, today, lastGood, maxAgeHours: config.maxAgeHours, now });

test('config: Osher Ad stands in from 026, then 023; no other chain is listed', () => {
  assert.deepEqual(stores, ['026', '023']);
  assert.deepEqual(Object.keys(config.chains), ['osherad']);
  assert.equal(config.maxAgeHours, 48);
});

test("today's 026 file is taken even when a larger or earlier store published too", () => {
  const listed = [file('028', '20261203', '0700'), file('026', '20261202'), file('026', '20261203'), file('023', '20261203')];
  assert.deepEqual(choose(listed, null), { use: file('026', '20261203'), store: '026' });
});

test("026 has not published today and 023 has: today's 023 file", () => {
  const listed = [file('028', '20261203', '0700'), file('026', '20261202'), file('023', '20261203')];
  assert.deepEqual(choose(listed, { store: '026', sourceDate: '2026-12-02T08:00:13+02:00' }), { use: file('023', '20261203'), store: '023' });
});

test('neither has published today and the last good catalogue is 026 from yesterday: keep it, a retry takes today\'s', () => {
  const listed = [file('028', '20261203', '0700'), file('026', '20261202'), file('023', '20261202')];
  const v = choose(listed, { store: '026', sourceDate: '2026-12-02T08:00:13+02:00' });
  assert.deepEqual(Object.keys(v), ['keep']);
  assert.match(v.keep, /keeping the last good file of store 026 \(2026-12-02T08:00:13\+02:00\)/);
});

test('neither has published today and the last good catalogue is too old, or not a stand-in store\'s: the largest file, with a warn line', () => {
  const listed = [file('028', '20261203', '0700'), file('026', '20261202')];
  const old = choose(listed, { store: '026', sourceDate: '2026-11-30T08:00:13+02:00' });
  assert.match(old.largest, /^warn: stand-in: .*store 026 is 70h old \(limit 48h\)/);
  assert.match(choose(listed, { store: '028', sourceDate: '2026-12-02T07:00:05+02:00' }).largest, /last good catalogue is store 028's/);
  assert.match(choose(listed, null).largest, /no last good catalogue/);
});
