// The 30-minute check (Naor 23.12.2026: "צריך לבדוק עדכונים כל חצי שעה") and the Rami Levy fallback file found on the
// same day. Pure parts are tested directly; scripts/check-and-publish.sh runs for real with the portal check and the
// refresh replaced by recorders; daily-refresh.sh's --newer wiring is read from the script.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { largestStoreFile } from '../scripts/fetch-prices.mjs';
import { compareFiles, publishedBefore } from '../scripts/check-newer.mjs';
import { fingerprint, remember } from '../scripts/lib/catalog-fingerprint.mjs';

const RL = (store, ts, size) => ({ fname: `PriceFull7290058140886-001-${store}-${ts}.gz`, size });

test('fallback file: the newest file of each store, then the largest - not the largest file of any day', () => {
  // 23.12.2026: 029's file of 21.12 01:10 was the largest ever listed, so it was taken for three days.
  const rows = [RL('029', '20261221-011016', 1198199), RL('029', '20261223-060026', 1104320), RL('050', '20261223-180006', 1188648), RL('050', '20261222-120007', 1100000)];
  assert.equal(largestStoreFile(rows).fname, RL('050', '20261223-180006').fname);
});

test('fallback file: a store that stopped publishing does not win on an old large file', () => {
  const rows = [RL('044', '20261221-010000', 2000000), RL('029', '20261223-060026', 1104320)];
  assert.equal(largestStoreFile(rows).fname, RL('029', '20261223-060026').fname);
});

test('fallback file: the last good catalogue store keeps the chain while it publishes on the newest day', () => {
  const rows = [RL('029', '20261223-060026', 1104320), RL('050', '20261223-180006', 1188648)];
  assert.equal(largestStoreFile(rows, { prefer: '029' }).fname, RL('029', '20261223-060026').fname);
  assert.equal(largestStoreFile(rows, { prefer: '039' }).fname, RL('050', '20261223-180006').fname, 'a store not listed today does not hold it');
  assert.equal(largestStoreFile([RL('029', '20261222-060026', 1), RL('050', '20261223-180006', 1)], { prefer: '029' }).fname, RL('050', '20261223-180006').fname, 'nor one a day behind');
  assert.equal(largestStoreFile([]), null);
});

const F = (kind, ts) => `https://x/${kind}Full7290055700007-001-471-${ts}.gz`;

test('newer: a later price or promo file than the published one is newer; the same files are not', () => {
  const ours = { price: F('Price', '20261223-121017'), promo: F('Promo', '20261223-121209') };
  assert.equal(compareFiles(ours, { price: F('Price', '20261223-121017'), promo: F('Promo', '20261223-121209') }).newer, false);
  assert.equal(compareFiles(ours, { price: F('Price', '20261223-181017'), promo: F('Promo', '20261223-121209') }).newer, true);
  const promoOnly = compareFiles(ours, { price: F('Price', '20261223-121017'), promo: F('Promo', '20261223-151209') });
  assert.equal(promoOnly.newer, true);
  assert.match(promoOnly.why, /^promo 20261223-121209 -> 20261223-151209$/);
  assert.equal(compareFiles(ours, { price: F('Price', '20261222-121017'), promo: null }).newer, false, 'an older file is not newer');
});

test('newer: a file already fetched and found unchanged (seen) is not reported again; a later one is', () => {
  const ours = { price: F('Price', '20261223-001017'), promo: F('Promo', '20261223-001017') };
  const seen = { price: F('Price', '20261223-060026'), promo: F('Promo', '20261223-060026') };
  assert.equal(compareFiles(ours, { price: F('Price', '20261223-060026'), promo: F('Promo', '20261223-060026') }, seen).newer, false);
  assert.equal(compareFiles(ours, { price: F('Price', '20261223-120026'), promo: F('Promo', '20261223-060026') }, seen).newer, true);
});

test('newer: no published catalogue is newer as soon as the portal lists a file; no file listed is never newer', () => {
  assert.equal(compareFiles(null, { price: F('Price', '20261223-001017') }).newer, true);
  assert.equal(compareFiles({ price: F('Price', '20261223-001017') }, { price: null }).newer, false);
});

test('content gate: the fingerprint follows the items, not the stamps; remember keeps the source names', () => {
  const items = [{ code: '1', price: 9.9, promotions: [] }];
  const a = { items, generatedAt: 'x', sourceDate: '2026-12-23T00:10:00+02:00', source: { price: 'a' } };
  const b = { items: structuredClone(items), generatedAt: 'y', sourceDate: '2026-12-23T06:00:00+02:00', source: { price: 'b' } };
  assert.equal(fingerprint(a), fingerprint(b));
  assert.notEqual(fingerprint(a), fingerprint({ ...b, items: [{ ...items[0], price: 8.9 }] }));
  assert.equal(fingerprint(null), 'none');
  const seen = remember({ other: { price: 'o' } }, 'ramilevy', { source: { price: 'p', promo: 'q' } });
  assert.equal(seen.ramilevy.price, 'p');
  assert.equal(seen.ramilevy.promo, 'q');
  assert.equal(seen.other.price, 'o');
  assert.deepEqual(remember({}, 'x', { source: {} }), {}, 'a catalogue without a source file records nothing');
});

const SCRIPT = new URL('../scripts/check-and-publish.sh', import.meta.url).pathname;

function tick({ checkExit, checkOut = '', lock = null, publishedMinAgo = null }) {
  const dir = mkdtempSync(path.join(tmpdir(), 'checktick-'));
  const logs = path.join(dir, 'logs'); mkdirSync(logs);
  // The script compares with bash's `date +%s`, so the mark is written on that clock, not on this process's Date
  // (npm run test:future shifts Date only).
  const shellNow = Number(spawnSync('date', ['+%s']).stdout.toString().trim());
  if (publishedMinAgo != null) writeFileSync(path.join(logs, '.check-published-at'), String(shellNow - publishedMinAgo * 60));
  if (lock) { mkdirSync(path.join(logs, lock.dir)); if (lock.stage) writeFileSync(path.join(logs, lock.dir, 'stage'), lock.stage); }
  const check = path.join(dir, 'check.cjs');
  writeFileSync(check, `require('fs').writeFileSync(${JSON.stringify(path.join(dir, 'checked'))}, process.env.CHECK_SEEN_FILE || '');\nprocess.stdout.write(${JSON.stringify(checkOut)});\nprocess.exit(${checkExit});\n`);
  const refresh = path.join(dir, 'refresh.sh');
  writeFileSync(refresh, `#!/bin/bash\necho "$@" >> ${JSON.stringify(path.join(dir, 'refreshed'))}\n`);
  chmodSync(refresh, 0o755);
  const r = spawnSync('bash', [SCRIPT], { env: { ...process.env, SALHACHAM_LOG_DIR: logs, SALHACHAM_REFRESH: refresh, SALHACHAM_CHECK_NEWER: check } });
  const read = (f) => (existsSync(path.join(dir, f)) ? readFileSync(path.join(dir, f), 'utf8') : null);
  const day = readFileSync(path.join(logs, (spawnSync('ls', [logs]).stdout.toString().split('\n').find((f) => f.startsWith('checks-')))), 'utf8');
  const out = { status: r.status, checked: read('checked'), refreshed: read('refreshed'), log: day };
  rmSync(dir, { recursive: true, force: true });
  return out;
}

test('tick: nothing newer lists the portals, runs no refresh and logs one line', () => {
  const t = tick({ checkExit: 10, checkOut: 'checked 14/14 portals in 7.8s\nnothing newer than what we published\n' });
  assert.equal(t.status, 0);
  assert.ok(t.checked?.endsWith('.seen-files.json'), 'the check is given the seen file');
  assert.equal(t.refreshed, null);
  assert.equal(t.log.trim().split('\n').length, 1);
  assert.match(t.log, /nothing newer - checked 14\/14/);
});

test('tick: newer chains run the refresh with --newer=<chains>', () => {
  const t = tick({ checkExit: 0, checkOut: 'ramilevy     NEWER  store 029: price a -> b (1.9s)\nchecked 14/14 portals in 7.8s\nnewer: ramilevy osherad\n' });
  assert.equal(t.refreshed?.trim(), '--newer=ramilevy,osherad');
  assert.match(t.log, /newer: ramilevy osherad - ramilevy NEWER store 029: price a -> b;/);
  assert.match(t.log, /refresh exit 0/);
});

test('tick: a run holding the lock means no listing and no refresh; the every-store stage does not block', () => {
  for (const lock of [{ dir: '.run.lock' }, { dir: '.run.lock', stage: 'publish' }, { dir: '.retry.lock' }]) {
    const t = tick({ checkExit: 0, checkOut: 'newer: ramilevy\n', lock });
    assert.equal(t.checked, null, `${lock.dir} ${lock.stage ?? ''}`);
    assert.equal(t.refreshed, null);
    assert.match(t.log, /^\S+ \S+ skip: /);
  }
  const t = tick({ checkExit: 0, checkOut: 'newer: ramilevy\n', lock: { dir: '.run.lock', stage: 'pipeline' } });
  assert.equal(t.refreshed?.trim(), '--newer=ramilevy');
});

test('tick: a failed check (no portal answered) runs no refresh', () => {
  const t = tick({ checkExit: 1, checkOut: 'no portal could be listed\n' });
  assert.equal(t.refreshed, null);
  assert.match(t.log, /check failed \(exit 1\)/);
});

test('daily-refresh.sh: --newer is retry mode, adds its chains to the failed ones, and gates on the content', () => {
  const src = readFileSync(new URL('../scripts/daily-refresh.sh', import.meta.url), 'utf8');
  const parse = src.match(/^NEWER=""\n[\s\S]*?^done$/m)[0];
  const r = spawnSync('bash', ['-c', `LOG_DIR=/x; MODE=daily\n${parse}\necho "$MODE|$NEWER"`, 'x', '--newer=ramilevy,osherad']);
  assert.equal(r.stdout.toString().trim(), 'retry|ramilevy osherad');
  const rec = src.indexOf('FAILED_TARGETS="$RETRY_TARGETS"');
  assert.ok(rec > 0 && rec < src.indexOf('[ -n "$NEWER" ] && RETRY_TARGETS='), 'newer chains are added after the failed ones are recorded');
  assert.match(src, /if \[ -n "\$NEWER" \] && \[ -z "\$FAILED_TARGETS" \] && \[ "\$PENDING_AT_START" = 0 \] \\\n\s*&& \[ "\$\(node scripts\/check-newer\.mjs --behind --no-list \$NEWER 2>\/dev\/null\)" = "behind:" \]; then\n\s*GATE=1/, 'the gate only when nothing failed, nothing is pending and no newer chain is a day behind');
  const gate = src.match(/if \[ "\$GATE" = 1 \][\s\S]*?\n {2}fi\n/)[0];
  assert.match(gate, /remember "\$SEEN_FILE" \$NEWER/);
  assert.match(gate, /return 2/);
  assert.ok(src.indexOf(gate) < src.indexOf('run "products:build"'), 'the gate comes before the build');
  assert.match(src, /if \[ "\$\{QUIET_REPORT:-0\}" != 1 \]; then\n\s*write_report/);
});

test('launchd: the check plist runs check-and-publish.sh every 1800s with the runner environment', () => {
  const plist = readFileSync(new URL('../ops/launchd/com.salhacham.check.plist', import.meta.url), 'utf8');
  assert.match(plist, /<key>StartInterval<\/key>\s*<integer>1800<\/integer>/);
  assert.match(plist, /<string>\/Users\/naor\/Projects\/SalHacham\/pipeline\/scripts\/check-and-publish\.sh<\/string>/);
  assert.match(plist, /<string>com\.salhacham\.check<\/string>/);
  assert.match(plist, /node@22\/bin/);
});

test('gap: a publish by this check less than 60 minutes ago holds the next one; later, it goes', () => {
  const out = 'checked 14/14 portals in 7.8s\nnewer: hazihinam\n';
  const held = tick({ checkExit: 0, checkOut: out, publishedMinAgo: 25 });
  assert.equal(held.refreshed, null);
  assert.match(held.log, /held: newer hazihinam, but this check published 25 min ago \(minimum 60 min\)/);
  assert.equal(tick({ checkExit: 0, checkOut: out, publishedMinAgo: 61 }).refreshed?.trim(), '--newer=hazihinam');
  assert.equal(tick({ checkExit: 0, checkOut: out }).refreshed?.trim(), '--newer=hazihinam', 'no publish by the check yet');
  assert.equal(tick({ checkExit: 0, checkOut: out, publishedMinAgo: -600 }).refreshed?.trim(), '--newer=hazihinam', 'a mark from the future holds nothing');
});

test('gap: a chain whose published file is from an earlier day publishes at once', () => {
  const t = tick({ checkExit: 0, checkOut: 'stale: ramilevy\nnewer: ramilevy hazihinam\n', publishedMinAgo: 5 });
  assert.equal(t.refreshed?.trim(), '--newer=ramilevy,hazihinam');
  assert.match(t.log, /newer: ramilevy hazihinam \(from an earlier day: ramilevy\)/);
});

test('gap: publishedBefore is a published price file from an earlier Israel day, or none', () => {
  assert.equal(publishedBefore({ price: F('Price', '20261221-011016') }, '2026-12-23'), true);
  assert.equal(publishedBefore({ price: F('Price', '20261223-001016') }, '2026-12-23'), false);
  assert.equal(publishedBefore(null, '2026-12-23'), true);
});

test('gap: daily-refresh.sh --newer writes the mark only after a data commit was pushed', () => {
  const src = readFileSync(new URL('../scripts/daily-refresh.sh', import.meta.url), 'utf8');
  assert.match(src, /commit --quiet -m "data: daily price refresh \$DATE" \|\| return 1\n\s*DATA_COMMITTED=1/);
  assert.match(src, /push_branch \|\| return 1\n[^\n]*\n\s*\[ -n "\$NEWER" \] && \[ "\$\{DATA_COMMITTED:-0\}" = 1 \] && date \+%s > "\$CHECK_MARK"/);
  assert.match(src, /CHECK_MARK="\$LOG_DIR\/\.check-published-at"/);
  const tickSrc = readFileSync(SCRIPT, 'utf8');
  assert.match(tickSrc, /CHECK_MARK="\$LOG_DIR\/\.check-published-at"/, 'the tick reads the same file');
});

// 24.12.2026: Shuk City published 24.12 at 06:06, three minutes after the morning fetch had kept 23.12's file (status ok);
// the retry slots looked only at failed chains, so the chain stayed a day old all day.
const CHECK = fileURLToPath(new URL('../scripts/check-newer.mjs', import.meta.url));
const catalogs = (byChain) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'behind-'));
  for (const [chain, stamp] of Object.entries(byChain)) {
    writeFileSync(path.join(dir, `${chain}.json`), JSON.stringify({ source: { price: `PriceFull7290058148776-000-305-${stamp}.gz`, promo: null } }));
  }
  return dir;
};
// A stamp no clock (test:future shifts it by up to 400 days) reaches: never behind.
const FUTURE = '29991231';

test('behind: --behind --no-list names the chains whose published file is from an earlier day, without listing a portal', () => {
  const dir = catalogs({ shukcity: '20201223-050614', ramilevy: `${FUTURE}-011016` });
  try {
    const r = spawnSync('node', [CHECK, '--behind', '--no-list', 'shukcity', 'ramilevy'], { env: { ...process.env, CHECK_CATALOG_DIR: dir } });
    assert.equal(r.status, 0);
    assert.equal(r.stdout.toString().trim(), 'behind: shukcity');
    const none = spawnSync('node', [CHECK, '--behind', '--no-list', 'ramilevy'], { env: { ...process.env, CHECK_CATALOG_DIR: dir } });
    assert.equal(none.stdout.toString().trim(), 'behind:');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('behind: with no chain behind, --behind lists no portal and exits 10', () => {
  const dir = catalogs({ ramilevy: `${FUTURE}-011016` });
  try {
    const r = spawnSync('node', [CHECK, '--behind', 'ramilevy'], { env: { ...process.env, CHECK_CATALOG_DIR: dir } });
    assert.equal(r.status, 10);
    assert.match(r.stdout.toString(), /no chain's published file is from before/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('behind: a plain retry slot re-fetches the chains a day behind whose portal lists a newer file', () => {
  const src = readFileSync(new URL('../scripts/daily-refresh.sh', import.meta.url), 'utf8');
  const block = src.match(/if \[ -z "\$NEWER" \]; then\n\s*BEHIND_NEWER=[\s\S]*?\n {2}fi\n/)[0];
  assert.match(block, /node scripts\/check-newer\.mjs --behind /);
  assert.match(block, /RETRY_TARGETS="\$\(printf '%s\\n' \$RETRY_TARGETS \$BEHIND_NEWER/);
  const at = src.indexOf(block);
  assert.ok(at > src.indexOf('FAILED_TARGETS="$RETRY_TARGETS"'), 'after the failed chains are recorded, so a behind chain does not count as failed');
  assert.ok(at < src.indexOf('if [ -z "$RETRY_TARGETS" ] && [ ! -e "$PENDING_MARK" ]'), 'before the nothing-to-do exit');
});
