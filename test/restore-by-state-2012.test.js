// 20.12.2026 22:25: the portal listed 0 files for the four locked chains, so their fetch failed on the ordinary path, was
// never "refused", and the restore (keyed on a refusal) did not run. The restore and the alarm now key on the state on disk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { needsRestore, markRestored } from '../scripts/restore-catalog-from-published.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

test('needsRestore: missing, empty or under half of the last good published catalogue', () => {
  assert.equal(needsRestore(0, 13148), true);
  assert.equal(needsRestore(null, 13148), true);
  assert.equal(needsRestore(6000, 13148), true);
  assert.equal(needsRestore(7000, 13148), false);
  assert.equal(needsRestore(0, 0), false, 'nothing good to restore from');
});

test('markRestored: failed whatever the fetch said, true dates, failedSince back to the first bad publish', () => {
  const brokeAt = '2026-12-19T06:20:33+02:00';
  const dates = { brokeAt, sourceDate: '2026-12-18T00:40:32+02:00', fetchedAt: '2026-12-18T05:57:00+02:00', now: '2026-12-20T22:30:00+02:00' };
  // recorded "ok" with 0 items (19-20.12)
  let e = markRestored({ chains: { yochananof: { status: 'ok', sourceDate: '2026-12-20T00:40:32+02:00', failedSince: null, attempts: 0, error: null, everyStore: { stores: 0 } } } }, 'yochananof', dates).chains.yochananof;
  assert.deepEqual([e.status, e.sourceDate, e.fetchedAt, e.failedSince], ['failed', dates.sourceDate, dates.fetchedAt, brokeAt]);
  assert.deepEqual(e.everyStore, { stores: 0 }, 'other fields kept');
  // "portal listed 0 files": failed since this run
  e = markRestored({ chains: { yochananof: { status: 'failed', failedSince: '2026-12-20T22:25:10+02:00', attempts: 1, error: 'yochananof: no PriceFull published yet for store 050 (portal listed 0 files, newest none)' } } }, 'yochananof', dates).chains.yochananof;
  assert.equal(e.failedSince, brokeAt);
  assert.match(e.error, /portal listed 0 files/);
  // never forward
  e = markRestored({ chains: { y: { status: 'failed', failedSince: '2026-12-15T06:00:00+02:00' } } }, 'y', dates).chains.y;
  assert.equal(e.failedSince, '2026-12-15T06:00:00+02:00');
  // no bad publish to point at: now
  e = markRestored({ chains: {} }, 'z', { ...dates, brokeAt: null }).chains.z;
  assert.equal(e.failedSince, dates.now);
});

test('CLI, "portal lists 0 files while the disk catalogue is empty": restored from the last good publish, status failed since 19.12', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'restore-state-'));
  try {
    mkdirSync(path.join(root, 'scripts', 'lib'), { recursive: true });
    copyFileSync(path.join(HERE, '../scripts/restore-catalog-from-published.mjs'), path.join(root, 'scripts', 'restore-catalog-from-published.mjs'));
    copyFileSync(path.join(HERE, '../scripts/lib/pipelineStatus.mjs'), path.join(root, 'scripts', 'lib', 'pipelineStatus.mjs'));
    const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
    git('init', '-q');
    mkdirSync(path.join(root, 'data', 'catalogs'), { recursive: true });
    const pub = (items, date, extra = {}) => {
      writeFileSync(path.join(root, 'data', 'catalogs', 'yochananof.json'), JSON.stringify({ chainId: 'yochananof', storeId: '050', sourceDate: '2026-12-18T00:40:32+02:00', fetchStatus: 'ok', fetchedAt: '2026-12-18T05:57:00+02:00', items, ...extra }));
      git('add', 'data/catalogs/yochananof.json');
      execFileSync('git', ['commit', '-qm', 'data'], { cwd: root, env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t', GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date } });
    };
    pub([{ code: '1', gtin: '7290000000001', name: 'חלב', price: 6.9 }, { code: '2', gtin: '7290000000002', name: 'לחם', price: 8.9, priceSource: 'branches' }], '2026-12-18T06:20:00+02:00');
    pub([], '2026-12-19T06:20:33+02:00', { sourceDate: '2026-12-19T00:40:32+02:00' });
    pub([], '2026-12-20T06:20:00+02:00', { sourceDate: '2026-12-20T00:40:32+02:00' });
    mkdirSync(path.join(root, 'data', 'prices', 'yochananof'), { recursive: true });
    mkdirSync(path.join(root, 'data', 'prices', 'shufersal'), { recursive: true });
    writeFileSync(path.join(root, 'data', 'prices', 'yochananof', 'catalog.full.json'), JSON.stringify({ chainId: 'yochananof', items: [] }));
    writeFileSync(path.join(root, 'data', 'prices', 'shufersal', 'catalog.full.json'), JSON.stringify({ chainId: 'shufersal', items: [{ code: '9' }] }));
    writeFileSync(path.join(root, 'data', 'pipeline-status.json'), JSON.stringify({ runAt: 'x', chains: {
      yochananof: { status: 'failed', sourceDate: '2026-12-20T00:40:32+02:00', fetchedAt: null, failedSince: '2026-12-20T22:25:10+02:00', attempts: 1, error: 'yochananof: no PriceFull published yet for store 050 (portal listed 0 files, newest none)' },
      shufersal: { status: 'ok', failedSince: null },
    } }));
    const run = (...a) => execFileSync('node', ['scripts/restore-catalog-from-published.mjs', ...a], { cwd: root, encoding: 'utf8' });
    assert.equal(run('--list-degraded', 'yochananof', 'shufersal', 'nochain').trim(), 'yochananof');
    const out = run('yochananof', 'shufersal');
    assert.match(out, /^yochananof: catalog\.full\.json had 0 items - restored 1 rows from [0-9a-f]+ \(sourceDate 2026-12-18T00:40:32\+02:00, failed since 2026-12-19T06:20:33\+02:00\)$/m);
    assert.doesNotMatch(out, /shufersal/, 'a chain with items and no published catalogue is left alone');
    const cat = JSON.parse(readFileSync(path.join(root, 'data', 'prices', 'yochananof', 'catalog.full.json'), 'utf8'));
    assert.equal(cat.items.length, 1, 'branch rows are not restored');
    assert.equal(cat.sourceDate, '2026-12-18T00:40:32+02:00');
    const st = JSON.parse(readFileSync(path.join(root, 'data', 'pipeline-status.json'), 'utf8')).chains.yochananof;
    assert.deepEqual([st.status, st.sourceDate, st.failedSince], ['failed', '2026-12-18T00:40:32+02:00', '2026-12-19T06:20:33+02:00']);
    assert.equal(run('--list-degraded', 'yochananof').trim(), 'yochananof', 'still raised while on a restored catalogue');
    assert.equal(run('yochananof'), '', 'idempotent: a restored catalogue is not restored again');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('daily-refresh: restore for every chain before the all-failed check; the alarm keys on the disk state; build never ships 0 rows as ok', () => {
  const s = readFileSync(path.join(HERE, '../scripts/daily-refresh.sh'), 'utf8');
  const restore = s.indexOf('RESTORED="$(node scripts/restore-catalog-from-published.mjs $(all_price_chains)');
  assert.ok(restore > 0 && restore < s.indexOf('pipelineStatus.mjs all-failed "$STATUS_FILE" $ALL_CHAINS'));
  assert.match(s, /all-failed "\$STATUS_FILE" \$ALL_CHAINS && ! printf '%s\\n' "\$RESTORED" \| grep -q ' - restored '/);
  assert.match(s, /DEGRADED_NOW="\$\(node scripts\/restore-catalog-from-published\.mjs --list-degraded \$\(all_price_chains\)/);
  const b = readFileSync(path.join(HERE, '../scripts/build-products.mjs'), 'utf8');
  assert.match(b, /const empty = byGtin\.size \+ conceptExtras\.length === 0;\n\s+if \(empty\) return \{ fetchStatus: 'failed'/);
});
