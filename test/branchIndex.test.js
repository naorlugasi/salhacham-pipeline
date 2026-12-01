/** scripts/build-branch-index.mjs: pure builder (offline) + one CLI run against a tiny DuckDB when duckdb exists. */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { buildBranchIndex } from '../scripts/build-branch-index.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const row = (o) => ({ stores: 1, price: 10, lastSeen: '2026-09-18', rows: 1, weighted: 0, names: [], manufacturers: [], ...o });
const NOW = new Date('2026-12-01T00:00:00Z');

function sample() {
  return buildBranchIndex({
    gtinRows: [
      row({ gtin: '1111111111111', chainId: 'a', stores: 5, rows: 5, price: 12.345, names: [{ v: 'שמן קנולה 1 ליטר', n: 4 }, { v: 'שמן קנולה', n: 1 }], manufacturers: [{ v: 'יצרן הדגמה בע"מ', n: 5 }] }),
      row({ gtin: '1111111111111', chainId: 'b', stores: 9, rows: 9, price: 11, lastSeen: '2026-09-17', names: [{ v: 'שמן קנולה 1 ליטר', n: 6 }, { v: 'שמן קנולה 1 ליטר בקבוק', n: 3 }] }),
      row({ gtin: '2222222222222', chainId: 'a', names: [{ v: 'גבינה צהובה', n: 1 }] }),   // online catalogue
      row({ gtin: '3333333333333', chainId: 'a', names: [{ v: 'מוצר ישן', n: 1 }] }),     // products.json gtinAliases
      row({ gtin: '4444444444444', chainId: 'a', rows: 3, weighted: 3, stores: 3, names: [{ v: 'נקניק במשקל 500 גרם', n: 3 }] }),
      row({ gtin: '5555555555555', chainId: 'a', names: [{ v: 'מוצר מתחלף', n: 1 }] }),
    ],
    codeRows: [row({ code: '99', chainId: 'a', names: [{ v: 'לחם פנימי', n: 1 }], stores: 2 }), row({ code: '12', chainId: 'a', names: [{ v: 'עוגה', n: 1 }] })],
    onlineGtins: new Set(['2222222222222', '3333333333333']),
    aliases: { 5555555555555: '6666666666666' },
    sourceRunDate: '2026-09-18', now: NOW,
  });
}

test('contract fields and exclusions', () => {
  const idx = sample();
  assert.equal(idx.version, 1);
  assert.equal(idx.windowDays, 14);
  assert.equal(idx.sourceRunDate, '2026-09-18');
  assert.equal(idx.generatedAt, NOW.toISOString());
  assert.deepEqual(idx.items.map((i) => i.gtin), ['1111111111111', '4444444444444', '5555555555555']);
  assert.equal(idx.count, 3);
});

test('mode name, per-chain median, stores sum, sorted chains, cleaned manufacturer', () => {
  const it = sample().items[0];
  assert.equal(it.name, 'שמן קנולה 1 ליטר');
  assert.deepEqual(it.chains.map((c) => c.chainId), ['b', 'a']);
  assert.equal(it.chains[1].price, 12.35);
  assert.equal(it.stores, 14);
  assert.equal(it.lastSeen, '2026-09-18');
  assert.equal(it.manufacturer, 'יצרן הדגמה');
  assert.equal(it.isWeighted, false);
  assert.deepEqual(it.size, { value: 1000, unit: 'ml', count: 1 });
  assert.equal(it.aliasOf, null);
});

test('conceptId follows the catalogue matching', () => {
  const it = sample().items[0];
  assert.equal(typeof it.conceptId, 'string');
  assert.match(it.conceptId, /oil/);
});

test('weighed -> size null; alias -> aliasOf', () => {
  const idx = sample();
  assert.equal(idx.items[1].isWeighted, true);
  assert.equal(idx.items[1].size, null);
  assert.equal(idx.items[2].aliasOf, '6666666666666');
});

test('codes grouped per chain, sorted by code', () => {
  const idx = sample();
  assert.deepEqual(idx.codes.a.map((c) => c.code), ['12', '99']);
  assert.equal(idx.codes.a[1].name, 'לחם פנימי');
  assert.equal(idx.codes.a[1].stores, 2);
  assert.ok('conceptId' in idx.codes.a[1]);
});

function findDuckdb() {
  if (process.env.DUCKDB_BIN) return process.env.DUCKDB_BIN;
  for (const p of ['/opt/homebrew/bin/duckdb', '/usr/local/bin/duckdb', '/usr/bin/duckdb']) if (existsSync(p)) return p;
  try { return execFileSync('sh', ['-c', 'command -v duckdb'], { encoding: 'utf8' }).trim() || null; } catch { return null; }
}
const DUCKDB_BIN = findDuckdb();

test('CLI: builds the file from a tiny DuckDB', { skip: !DUCKDB_BIN && 'duckdb not installed' }, () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'branch-index-'));
  try {
    const dataRoot = path.join(tmp, 'root');
    mkdirSync(path.join(dataRoot, 'data', 'catalogs'), { recursive: true });
    writeFileSync(path.join(dataRoot, 'data', 'catalogs', 'x.json'), JSON.stringify({ items: [{ gtin: '2222222222222' }] }));
    writeFileSync(path.join(dataRoot, 'data', 'products.json'), JSON.stringify([{ gtin: '9', gtinAliases: ['3333333333333'] }]));
    const db = path.join(tmp, 't.duckdb');
    const out = path.join(tmp, 'out.json');
    const sql = `create table prices_current (chain_id varchar, store_id varchar, code varchar, gtin varchar, price double, unit_price double, is_weighted boolean, name varchar, manufacturer varchar, file_ts varchar, run_date date);
insert into prices_current values
('a','1','c1','1111111111111',10,null,false,'שמן קנולה 1 ליטר','יצרן בע"מ','t','2026-09-18'),
('a','2','c1','1111111111111',12,null,false,'שמן קנולה 1 ליטר','יצרן בע"מ','t','2026-09-18'),
('b','1','d1','1111111111111',20,null,false,'שמן קנולה','','t','2026-09-17'),
('a','1','c2','2222222222222',5,null,false,'בקטלוג','','t','2026-09-18'),
('a','1','c3','3333333333333',5,null,false,'בכינוי','','t','2026-09-18'),
('a','1','c4','4444444444444',5,null,false,'ישן מדי','','t','2026-08-01'),
('a','1','77',null,7,null,false,'לחם פנימי','','t','2026-09-18');`;
    execFileSync(DUCKDB_BIN, [db], { input: sql });
    const log = execFileSync('node', [path.join(ROOT, 'scripts', 'build-branch-index.mjs')], { encoding: 'utf8', env: { ...process.env, BRANCH_INDEX_DB: db, BRANCH_INDEX_OUT: out, DATA_ROOT: dataRoot } });
    assert.match(log, /^branch-index: 1 items/);
    const idx = JSON.parse(readFileSync(out, 'utf8'));
    assert.equal(idx.sourceRunDate, '2026-09-18');
    assert.deepEqual(idx.items.map((i) => i.gtin), ['1111111111111']);
    const it = idx.items[0];
    assert.equal(it.stores, 3);
    assert.equal(it.manufacturer, 'יצרן');
    assert.deepEqual(it.chains.map((c) => [c.chainId, c.stores, c.price]), [['a', 2, 11], ['b', 1, 20]]);
    assert.equal(idx.codes.a[0].code, '77');
    assert.ok(readFileSync(out, 'utf8').endsWith('\n'));
    // missing DB: warn, exit 0, file untouched
    const log2 = execFileSync('node', [path.join(ROOT, 'scripts', 'build-branch-index.mjs')], { encoding: 'utf8', env: { ...process.env, BRANCH_INDEX_DB: path.join(tmp, 'none.duckdb'), BRANCH_INDEX_OUT: out, DATA_ROOT: dataRoot } });
    assert.match(log2, /^warn: branch-index: /);
    assert.equal(JSON.parse(readFileSync(out, 'utf8')).count, 1);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
