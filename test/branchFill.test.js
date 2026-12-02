// Branch prices for what a chain's online file leaves out (Naor 1.12.2026: "כן תציג את המוצר מהסניפים";
// scripts/build-branch-fill.mjs, config/branch-fill.json). Case: Shufersal peeled garlic 7290017291949, sold in most
// branches at 9.90 and absent from the online store 413.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { branchFill, regularStore, fillRows, fillForChain, chainFillFile } from '../scripts/build-branch-fill.mjs';

const config = JSON.parse(readFileSync(new URL('../config/branch-fill.json', import.meta.url), 'utf8'));
const SHUFERSAL = config.chains.shufersal;

test('regular branches: a physical store outside Eilat that is no pharmacy or wholesale format', () => {
  assert.equal(regularStore({ store_type: '1', city: '8300', name: 'שלי ברניצקי' }, SHUFERSAL, config), true);
  assert.equal(regularStore({ store_type: '1', city: '2600', name: 'דיל אילת  הסתת' }, SHUFERSAL, config), false, 'Eilat is VAT-free');
  assert.equal(regularStore({ store_type: '1', city: '5000', name: 'BE פרישמן ת"א' }, SHUFERSAL, config), false, 'BE is a pharmacy');
  assert.equal(regularStore({ store_type: '1', city: '5000', name: 'יוניברס חולון' }, SHUFERSAL, config), false, 'wholesale');
  assert.equal(regularStore({ store_type: '2', city: '5000', name: 'שופרסל ONLINE' }, SHUFERSAL, config), false, 'a virtual store');
});

const row = (gtin, store, price, more = {}) => ({ gtin, store_id: store, price, is_weighted: false, name: 'שום קלוף 170 גרם', manufacturer: 'קטיף', ...more });
const ten = new Set(Array.from({ length: 10 }, (_, i) => String(i + 1).padStart(3, '0')));

test('a barcode most regular branches sell and the online file lacks is filled at the median branch price', () => {
  const rows = [...ten].slice(0, 7).map((s, i) => row('7290017291949', s, [9.9, 9.9, 8.9, 11.9, 9.9, 14.9, 9.9][i]));
  rows.push(row('7290017291949', '900', 4.9)); // not a regular branch (Eilat): never counted
  const items = branchFill({ rows, regular: ten, online: new Set(), config });
  assert.deepEqual(items, [{ gtin: '7290017291949', name: 'שום קלוף 170 גרם', manufacturer: 'קטיף', price: 9.9, stores: 7, known: 10 }]);
});

test('never a barcode the online file has (aliases folded), never under the share, never weighed, never under minStores', () => {
  const rows = [...ten].slice(0, 7).map((s) => row('7290017291949', s, 9.9));
  assert.deepEqual(branchFill({ rows, regular: ten, online: new Set(['7290017291949']), config }), []);
  assert.deepEqual(branchFill({ rows, regular: ten, online: new Set(['7290000000001']), aliases: new Map([['7290017291949', '7290000000001']]), config }), []);
  assert.deepEqual(branchFill({ rows: rows.slice(0, 4), regular: ten, online: new Set(), config }), [], '4 of 10 is no majority');
  assert.deepEqual(branchFill({ rows: rows.map((r) => ({ ...r, is_weighted: true })), regular: ten, online: new Set(), config }), [], 'weighed rows are not filled');
  const small = new Set(['001', '002', '003', '004']);
  assert.deepEqual(branchFill({ rows: rows.slice(0, 4), regular: small, online: new Set(), config }), [], `minStores ${config.minStores}`);
});

test('the catalogue rows say where the price came from', () => {
  const rows = fillRows({ sourceRunDate: '2026-12-01', items: [{ gtin: '7290017291949', name: 'שום קלוף 170 גרם', manufacturer: 'קטיף', price: 9.9, stores: 211, known: 277 }] });
  assert.deepEqual(rows, [{ storeItemId: '7290017291949', code: '7290017291949', gtin: '7290017291949', name: 'שום קלוף 170 גרם', brand: null, manufacturer: 'קטיף', price: 9.9, isWeighted: false, unit: "יח'", inStock: true, updatedAt: '2026-12-01', promotions: [], priceSource: 'branches', branchStores: 211, branchKnown: 277 }]);
});

test('config: the threshold is at least half the regular branches, Eilat excluded, Keshet and Shuk City held', () => {
  assert.equal(config.share, 0.5);
  assert.ok(config.excludeCities.includes('2600'));
  assert.equal(config.chains.keshet.publish, false);
  assert.equal(config.chains.shukcity.publish, false);
  for (const id of ['victory', 'mck', 'ybitan', 'quik', 'yochananof_b']) assert.equal(config.chains[id], undefined, id);
});

test('a chain whose fill is over maxShare of its online catalogue is not filled that day, with a warn line', () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ gtin: `72900000001${String(i).padStart(2, '0')}` }));
  const have = new Set(['7290000000100']);
  const ok = fillForChain({ chainId: 'shufersal', rows, have, online: 1000, config });
  assert.equal(ok.rows.length, 19, 'the online barcode is never added twice');
  assert.equal(ok.warn, undefined);
  const over = fillForChain({ chainId: 'shufersal', rows, have, online: 100, config });
  assert.deepEqual(over.rows, []);
  assert.match(over.warn, /^warn: branch-fill: shufersal would add 19 rows to 100 online rows \(over 10%\) - not filled today/);
  assert.deepEqual(fillForChain({ chainId: 'keshet', rows, have, online: 1000, config }), { rows: [] }, 'held');
  assert.deepEqual(fillForChain({ chainId: 'victory', rows, have, online: 1000, config }), { rows: [] }, 'not listed');
});

// 2.12.2026, Osher Ad (no online store; its stand-in store changes between runs): the fill was computed against store
// 026's file, a retry run that skips build-branch-fill re-fetched and published against store 028, and Segal semi-dry
// white 7290000521022 - in 026's file, not in 028's, sold in 19 of 24 branches at 19.90 - was in neither.
test('a fill computed against one online file still covers a barcode the next online file leaves out', () => {
  const stores = new Set(Array.from({ length: 24 }, (_, i) => String(i + 1).padStart(3, '0')));
  const segal = (s) => ({ gtin: '7290000521022', store_id: s, price: 19.9, is_weighted: false, name: 'יין סגל לבן חצי יבש', manufacturer: 'יקבי ברקן' });
  const common = (s) => ({ gtin: '7290000521008', store_id: s, price: 19.9, is_weighted: false, name: 'יין סגל אדום יבש', manufacturer: 'יקבי ברקן' });
  const rows = [...stores].flatMap((s, i) => (i < 19 ? [segal(s), common(s)] : [common(s)]));
  const online026 = new Set(['7290000521022', '7290000521008']);
  const file = chainFillFile({ chainId: 'osherad', rows, regular: stores, online: online026, config, sourceRunDate: '2026-12-02', generatedAt: 'x' });
  assert.equal(file.count, 0, 'store 026 has both: nothing missing in this run');
  assert.equal(file.qualified, 2);
  const have028 = new Set(['7290000521008']);
  const { rows: added } = fillForChain({ chainId: 'osherad', rows: fillRows(file), have: have028, online: 6000, config });
  assert.deepEqual(added.map((r) => [r.gtin, r.price, r.priceSource, r.branchStores, r.branchKnown]), [['7290000521022', 19.9, 'branches', 19, 24]]);
});
