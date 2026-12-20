// 20.12.2026: three chains' "...gz.locked" portal files parsed to 0 items and went out as "ok" for two days. A catalogue
// with no items, or under half of the last good one, is refused before anything is written; daily-refresh raises it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { catalogueRefusal } from '../scripts/fetch-prices.mjs';
import { fullFromPublished, lastGoodPublished, backdateFailedSince } from '../scripts/restore-catalog-from-published.mjs';

test('0 items, or under half of the last good catalogue, is refused; a normal day is not', () => {
  assert.match(catalogueRefusal({ items: 0, lastGoodItems: 13148, file: 'https://x/PriceFull7290803800003-000-050-20261219-004032.gz.locked' }), /^catalogue refused: parsed 0 items from PriceFull.*\.locked \(last good catalogue 13148\)/);
  assert.match(catalogueRefusal({ items: 0 }), /^catalogue refused: parsed 0 items/);
  assert.match(catalogueRefusal({ items: 6000, lastGoodItems: 13148 }), /under 50% of the last good catalogue's 13148/);
  assert.equal(catalogueRefusal({ items: 13000, lastGoodItems: 13148 }), null);
  assert.equal(catalogueRefusal({ items: 7000, lastGoodItems: 13148 }), null);
  assert.equal(catalogueRefusal({ items: 40, lastGoodItems: null }), null);
});

test('fetchChain checks before it writes: no file is written ahead of catalogueRefusal', () => {
  const s = readFileSync(new URL('../scripts/fetch-prices.mjs', import.meta.url), 'utf8');
  const body = s.slice(s.indexOf('export async function fetchChain'));
  const check = body.indexOf('catalogueRefusal(');
  assert.ok(check > 0);
  const firstWrite = body.indexOf('writeFileSync(');
  assert.ok(firstWrite > check, 'the first writeFileSync in fetchChain comes after the refusal check');
});

test('refused-chains lists exactly the chains whose error is a refusal', () => {
  const dir = mkdtempSync(join(tmpdir(), 'refused-'));
  const f = join(dir, 'status.json');
  writeFileSync(f, JSON.stringify({ runAt: 'x', chains: {
    yochananof: { status: 'failed', failedSince: '2026-12-19T05:57:01+02:00', attempts: 3, error: 'yochananof: catalogue refused: parsed 0 items' },
    osherad: { status: 'failed', failedSince: '2026-12-20T06:00:00+02:00', attempts: 1, error: 'osherad: no PriceFull published yet for any store' },
    keshet: { status: 'ok', error: null },
  } }));
  const out = execFileSync('node', [new URL('../scripts/lib/pipelineStatus.mjs', import.meta.url).pathname, 'refused-chains', f], { encoding: 'utf8' });
  assert.equal(out.trim().split('\n').length, 1);
  assert.match(out, /^yochananof 2026-12-19T05:57:01\+02:00 yochananof: catalogue refused/);
});

test('daily-refresh raises a refusal: ERROR line, marker, /fail ping', () => {
  const s = readFileSync(new URL('../scripts/daily-refresh.sh', import.meta.url), 'utf8');
  assert.match(s, /pipelineStatus\.mjs refused-chains/);
  assert.match(s, /log "ERROR: catalogue refused/);
  assert.match(s, /update_publish_failing_marker "\$\(\[ -n "\$REFUSED_NOW" \] && echo 1 \|\| echo "\$rc"\)"/);
  assert.match(s, /\[ -z "\$\{REFUSED_NOW:-\}" \] && ping_hc \|\| ping_hc fail/);
  // a refused chain whose catalogue on disk is empty is restored before products:build
  const restore = s.indexOf('RESTORED="$(node scripts/restore-catalog-from-published.mjs $(all_price_chains)');
  assert.ok(restore > 0 && restore < s.indexOf('run "products:build"'), 'restored before products:build');
});

test('retry: a chain with an empty catalogue on disk is a retry target', () => {
  const s = readFileSync(new URL('../scripts/daily-refresh.sh', import.meta.url), 'utf8');
  assert.match(s, /RETRY_TARGETS="\$\(\{ node scripts\/lib\/pipelineStatus\.mjs bad-chains[^\n]*empty_catalog_chains \$\(all_price_chains\)/);
  const fn = s.match(/^empty_catalog_chains\(\) \{ (node -e "[^\n]*") "\$@" 2>\/dev\/null; \}$/m);
  assert.ok(fn, 'empty_catalog_chains defined');
  const dir = mkdtempSync(join(tmpdir(), 'empty-'));
  for (const [c, items] of [['yochananof', []], ['ramilevy', [{ code: '1' }]]]) {
    execFileSync('mkdir', ['-p', join(dir, 'data/prices', c)]);
    writeFileSync(join(dir, 'data/prices', c, 'catalog.full.json'), JSON.stringify({ items }));
  }
  const out = execFileSync('bash', ['-c', `${fn[1]} yochananof ramilevy nochain`], { cwd: dir, encoding: 'utf8' });
  assert.equal(out.trim(), 'yochananof');
});

test('restore: a published slim catalogue becomes a fetch-shaped catalogue', () => {
  const slim = { chainId: 'yochananof', storeId: '050', fetchStatus: 'ok', failedSince: null, fetchedAt: '2026-12-18T05:57:00+02:00', priceSource: 'file', sourceDate: '2026-12-18T00:40:32+02:00', source: { store: '050' }, items: [
    { code: '1', gtin: '7290000000001', name: 'a', price: 1, conceptId: 'x', privateLabel: false },
    { code: '2', gtin: null, foldedGtin: '7290000000002', name: 'b', price: 2 },
    { code: '3', gtin: '7290000000003', name: 'c', price: 3, priceSource: 'branches', branchStores: 4, branchKnown: 9 },
  ] };
  const full = fullFromPublished(slim, 'dd3d749');
  assert.equal(full.items.length, 2);
  assert.deepEqual(full.items[0], { code: '1', gtin: '7290000000001', name: 'a', price: 1 });
  assert.equal(full.items[1].gtin, '7290000000002');
  assert.equal(full.source.restoredFrom, 'dd3d749');
  assert.equal(full.fetchStatus, undefined);
  assert.equal(full.generatedAt, '2026-12-18T05:57:00+02:00');
});

test('restore: the newest published catalogue that still has items', () => {
  const files = { a1: { items: [] }, b2: { items: [] }, c3: { items: [{ code: '1' }] } };
  const git = (args) => (args[0] === 'log' ? 'a1\nb2\nc3\n' : JSON.stringify(files[args[1].split(':')[0]]));
  assert.equal(lastGoodPublished('yochananof', { git }).commit, 'c3');
});

test('restore: brokeAt is the first publish after the good one; failedSince only moves back, only for a failed chain', () => {
  const files = { a1: { items: [] }, b2: { items: [] }, c3: { items: [{ code: '1' }] } };
  const dates = { a1: '2026-12-20T06:00:00+02:00', b2: '2026-12-19T06:20:33+02:00' };
  const git = (args) => (args[0] === 'log' && args[1] === '-1' ? dates[args[3]] : args[0] === 'log' ? 'a1\nb2\nc3\n' : JSON.stringify(files[args[1].split(':')[0]]));
  assert.equal(lastGoodPublished('yochananof', { git }).brokeAt, '2026-12-19T06:20:33+02:00');
  const st = { chains: { yochananof: { status: 'failed', failedSince: '2026-12-20T22:30:00+02:00' }, keshet: { status: 'ok', failedSince: null } } };
  assert.equal(backdateFailedSince(st, 'yochananof', '2026-12-19T06:20:33+02:00').chains.yochananof.failedSince, '2026-12-19T06:20:33+02:00');
  assert.equal(backdateFailedSince(st, 'keshet', '2026-12-19T06:20:33+02:00'), null);
  assert.equal(backdateFailedSince({ chains: { y: { status: 'failed', failedSince: '2026-12-18T00:00:00+02:00' } } }, 'y', '2026-12-19T06:20:33+02:00'), null);
});
