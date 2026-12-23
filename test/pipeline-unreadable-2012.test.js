// 20.12.2026: encrypted "...gz.locked" portal files (they start "RNSMWARE4") were read as text, parsed to 0 items and
// loaded as empty stores. A file that is not gzip, zip or XML is unreadable: skipped, counted, never retried, never fatal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { decodeArchive, UNREADABLE, parseFileName, portals } from '../pipeline/listing.mjs';
import { fetchRetailer } from '../pipeline/fetch.mjs';
import { loadRetailer } from '../pipeline/load.mjs';

const LOCKED = Buffer.concat([Buffer.from('RNSMWARE4'), Buffer.from([0x75, 0xf9, 0xf6, 0x8a, 0xd0, 0xa7, 0x9f, 0x27, 0x8e, 0x2f])]);

test('decodeArchive: encrypted bytes are unreadable; gzip, plain and UTF-16 XML still decode', () => {
  assert.throws(() => decodeArchive(LOCKED), (e) => e.code === UNREADABLE && /starts "RNSMWARE4/.test(e.message));
  assert.throws(() => decodeArchive(gzipSync(LOCKED)), (e) => e.code === UNREADABLE, 'a gzip around non-XML too');
  assert.equal(decodeArchive(gzipSync('<?xml version="1.0"?><Root/>')), '<?xml version="1.0"?><Root/>');
  assert.equal(decodeArchive(Buffer.from('﻿  <Root/>')), '  <Root/>');
  assert.equal(decodeArchive(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('<Root/>', 'utf16le')])), '<Root/>');
});

test('fetchRetailer: an unreadable file is counted once, kept out of the load, and not downloaded again', async () => {
  const realFetch = globalThis.fetch;
  const root = mkdtempSync(path.join(tmpdir(), 'unreadable-'));
  const date = '20261220';
  // The files are dated 20261220 and listRetailer drops files older than 3 days: pin the clock to that day.
  const now = new Date('2026-12-20T12:00:00').getTime();
  const names = ['PriceFull7290785400000-001-120-20261220-001017.gz.locked', 'PriceFull7290785400000-001-121-20261220-001017.gz'];
  const orig = portals.test;
  portals.test = async () => names.map((name) => ({ ...parseFileName(name), name, url: `https://files.test/${name}` }));
  let downloads = 0;
  globalThis.fetch = async (url) => { downloads++; return new Response(String(url).includes('locked') ? LOCKED : gzipSync('<Root><Item/></Root>'), { status: 200 }); };
  try {
    const m = await fetchRetailer({ root, chainId: 'keshet', src: { portal: 'test' }, date, concurrency: 1, log: () => {}, now });
    assert.equal(m.summary.unreadable, 1);
    assert.equal(m.summary.failed, 0, 'not a failure');
    assert.equal(m.summary.downloaded, 1);
    assert.equal(downloads, 2, 'no 3x re-download of an encrypted file');
    assert.equal(m.files[names[0]].sha1, undefined, 'never handed to the loader');
    downloads = 0;
    const again = await fetchRetailer({ root, chainId: 'keshet', src: { portal: 'test' }, date, concurrency: 1, log: () => {}, now });
    assert.equal(downloads, 0);
    assert.equal(again.summary.unreadable, 1);
  } finally {
    globalThis.fetch = realFetch;
    if (orig) portals.test = orig; else delete portals.test;
    rmSync(root, { recursive: true, force: true });
  }
});

let hasDuck = true;
try { execFileSync('duckdb', ['-version'], { stdio: 'ignore' }); } catch { hasDuck = false; }
test('loadRetailer: an unreadable file already on disk (and an unreadable Stores file) is skipped and counted, the chain loads', { skip: !hasDuck && 'duckdb not installed' }, async () => {
  const { mkdirSync, writeFileSync } = await import('node:fs');
  const { RAW, MANIFEST } = await import('../pipeline/fetch.mjs');
  const root = mkdtempSync(path.join(tmpdir(), 'unreadable-load-'));
  const date = '20261220', chainId = 'keshet';
  try {
    const dir = RAW(root, chainId, date); mkdirSync(dir, { recursive: true });
    const good = 'PriceFull7290785400000-001-121-20261220-001017.gz', bad = 'PriceFull7290785400000-001-120-20261220-001017.gz.locked', stores = 'Stores7290785400000-000-20261220-001017.gz.locked';
    writeFileSync(path.join(dir, good), gzipSync('<Root><Items><Item><ItemCode>7290000000001</ItemCode><ItemName>חלב</ItemName><ItemPrice>6.90</ItemPrice></Item></Items></Root>'));
    writeFileSync(path.join(dir, bad), LOCKED);
    writeFileSync(path.join(dir, stores), LOCKED);
    mkdirSync(path.dirname(MANIFEST(root, chainId, date)), { recursive: true });
    writeFileSync(MANIFEST(root, chainId, date), JSON.stringify({ chainId, date, files: {
      [good]: { kind: 'PriceFull', storeId: '121', ts: '20261220-001017', sha1: 'a', bytes: 1 },
      [bad]: { kind: 'PriceFull', storeId: '120', ts: '20261220-001017', sha1: 'b', bytes: 1 },
      [stores]: { kind: 'Stores', ts: '20261220-001017', sha1: 'c', bytes: 1 },
    } }));
    const lines = [];
    const r = loadRetailer({ root, chainId, date, log: (l) => lines.push(l) });
    assert.equal(r.unreadable, 1);
    assert.equal(r.files, 1);
    assert.equal(r.rows, 1);
    assert.ok(lines.some((l) => /unreadable 1 \(not loaded\)/.test(l)), lines.join('\n'));
    assert.ok(lines.some((l) => /skipped Stores.*unreadable file/.test(l)));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
