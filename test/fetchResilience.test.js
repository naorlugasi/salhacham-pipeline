/**
 * Offline tests for the 1.12 fetch fixes: laib empty getbranches / empty getfiles / "not published yet",
 * Osher Ad's empty listing message, and one truncated every-store file no longer failing the chain.
 * Every network call is a stub on globalThis.fetch.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { mkdtempSync, existsSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { portals, fetchChain } from '../scripts/fetch-prices.mjs';
import { fetchRetailer, MANIFEST } from '../pipeline/fetch.mjs';

const json = (v) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } });
async function withFetch(stub, fn) {
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => stub(String(url), init);
  try { return await fn(); } finally { globalThis.fetch = real; }
}
const CHAIN = '7290696200003';
const file = (n, type = 'PriceFull') => ({ fileName: `${type}${CHAIN}-001-097-20261201-055500.gz`, branchNumber: n, fileType: type });

test('laib: empty getbranches + configured store proceeds via getfiles', async () => {
  const src = { portal: 'laib', chain: CHAIN, store: '097', storeName: 'אינטרנט' };
  const out = await withFetch((url) => (url.includes('getbranches') ? json([]) : json([file('97'), file('97', 'PromoFull')])),
    () => portals.laib(src, { wait: async () => {} }));
  assert.match(out.price, /PriceFull.*097/);
  assert.match(out.promo, /PromoFull/);
  assert.equal(src.storeName, 'אינטרנט');
});

test('laib: getbranches failing is tolerated when a store is configured', async () => {
  const src = { portal: 'laib', chain: CHAIN, store: '097' };
  const out = await withFetch((url) => (url.includes('getbranches') ? new Response('x', { status: 404 }) : json([file('97')])),
    () => portals.laib(src, { wait: async () => {} }));
  assert.ok(out.price);
});

test('laib: no configured store and no matching branch still throws', async () => {
  const src = { portal: 'laib', chain: CHAIN, store: null };
  await assert.rejects(withFetch((url) => json(url.includes('getbranches') ? [{ number: 5, name: 'סניף' }] : []), () => portals.laib(src, { wait: async () => {} })), /no online branch/);
});

test('laib: empty getfiles then a populated one succeeds after a retry', async () => {
  const src = { portal: 'laib', chain: CHAIN, store: '097' };
  let calls = 0, waits = [];
  const out = await withFetch((url) => (url.includes('getbranches') ? json([]) : json(++calls === 1 ? [] : [file('97')])),
    () => portals.laib(src, { wait: async (ms) => { waits.push(ms); } }));
  assert.ok(out.price);
  assert.equal(calls, 2);
  assert.deepEqual(waits, [20000]);
});

test('laib: still empty after the retries says "not published yet ... listed 0 files"', async () => {
  const src = { portal: 'laib', chain: CHAIN, store: '097', chainId: 'victory' };
  let calls = 0;
  await assert.rejects(withFetch((url) => (url.includes('getbranches') ? json([]) : (calls++, json([]))), () => portals.laib(src, { wait: async () => {} })),
    /victory: no PriceFull published yet for store 097 \(portal listed 0 files, newest none\)/);
  assert.equal(calls, 3);
});

test('laib: files listed but none for the store names the newest listed file', async () => {
  const src = { portal: 'laib', chain: CHAIN, store: '097', chainId: 'victory' };
  await assert.rejects(withFetch((url) => (url.includes('getbranches') ? json([]) : json([file('12')])), () => portals.laib(src, { wait: async () => {} })),
    /portal listed 1 files, newest PriceFull/);
});

test('osherad: an empty portal listing reports "not published yet ... any store"', async () => {
  const stub = (url, init) => {
    if (url.endsWith('/login')) return new Response('<meta name="csrftoken" content="t1">', { status: 200 });
    if (url.endsWith('/login/user')) return new Response('', { status: 302 });
    if (url.endsWith('/file')) return new Response('<meta name="csrftoken" content="t2">', { status: 200 });
    if (url.includes('/file/json/dir')) return json({ aaData: [] });
    throw new Error(`unexpected ${url}`);
  };
  await assert.rejects(withFetch(stub, () => fetchChain('osherad')), /osherad: no PriceFull published yet for any store \(portal listed 0 files/);
});

// --- every-store fetch: truncated archives
const NAME = () => {
  const d = new Date(), p = (n) => String(n).padStart(2, '0');
  return `PriceFull${CHAIN}-001-097-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}00.gz`;
};
const GOOD = gzipSync(Buffer.from('<Root><Items></Items></Root>'));
const TRUNC = GOOD.subarray(0, GOOD.length - 8);
const SRC = { portal: 'laib', chain: CHAIN };
const stubFor = (bodies) => {
  let n = 0;
  return (url) => (url.includes('getfiles') ? json([{ fileName: NAME(), size: 1 }]) : new Response(bodies[Math.min(n++, bodies.length - 1)]));
};

test('fetchRetailer: a truncated gzip once, then a good one, ends good with a sha1', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'fr-'));
  const m = await withFetch(stubFor([TRUNC, GOOD]), () => fetchRetailer({ root, chainId: 'x', src: { ...SRC }, date: '20261201', kinds: ['PriceFull'], log: () => {} }));
  const e = m.files[NAME()];
  assert.ok(e.sha1 && !e.error);
  assert.equal(m.summary.failed, 0);
});

test('fetchRetailer: always truncated records the error, no sha1, no file on disk', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'fr-'));
  const m = await withFetch(stubFor([TRUNC]), () => fetchRetailer({ root, chainId: 'x', src: { ...SRC }, date: '20261201', kinds: ['PriceFull'], log: () => {} }));
  const e = m.files[NAME()];
  assert.equal(e.sha1, undefined);
  assert.match(e.error, /^corrupt archive: /);
  assert.equal(m.summary.failed, 1);
  assert.equal(existsSync(path.join(root, 'data', 'pipeline', 'raw', 'x', '20261201', NAME())), false);
});

// --- loader: one corrupt file is skipped (needs the duckdb CLI)
let haveDuck = true;
try { execFileSync('duckdb', ['--version'], { stdio: 'ignore' }); } catch { haveDuck = false; }
test('loadRetailer: a truncated file is skipped, the other store loads, the manifest drops its sha1', { skip: !haveDuck }, async () => {
  const { loadRetailer } = await import('../pipeline/load.mjs');
  const root = mkdtempSync(path.join(tmpdir(), 'ld-'));
  const date = '20261201';
  const dir = path.join(root, 'data', 'pipeline', 'raw', 'x', date);
  mkdirSync(dir, { recursive: true });
  const xml = '<Root><Items><Item><ItemCode>7290000066318</ItemCode><ItemName>a</ItemName><ItemPrice>4.00</ItemPrice></Item></Items></Root>';
  writeFileSync(path.join(dir, 'good.gz'), gzipSync(Buffer.from(xml)));
  const bad = gzipSync(Buffer.from(xml)); writeFileSync(path.join(dir, 'bad.gz'), bad.subarray(0, bad.length - 8));
  mkdirSync(path.dirname(MANIFEST(root, 'x', date)), { recursive: true });
  writeFileSync(MANIFEST(root, 'x', date), JSON.stringify({ chainId: 'x', date, files: {
    'good.gz': { kind: 'PriceFull', storeId: '001', ts: '1', sha1: 'a', bytes: 1 },
    'bad.gz': { kind: 'PriceFull', storeId: '002', ts: '1', sha1: 'b', bytes: 1 },
  } }));
  const lines = [];
  const r = loadRetailer({ root, chainId: 'x', date, log: (l) => lines.push(l) });
  assert.equal(r.corrupt, 1);
  assert.equal(r.files, 1);
  assert.ok(lines.some((l) => /x skipped corrupt bad\.gz: /.test(l)));
  assert.equal(existsSync(path.join(dir, 'bad.gz')), false);
  const mf = JSON.parse(readFileSync(MANIFEST(root, 'x', date), 'utf8'));
  assert.equal(mf.files['bad.gz'].sha1, undefined);
  assert.ok(mf.files['good.gz'].sha1);
});
