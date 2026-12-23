// A red npm test sends healthchecks /fail at once, from the daily run or a retry, once a day for that cause
// (main session, 23.12.2026: nine failed runs from 06:49 and the first alert would have come at 20:00).
// Chain-down retries stay silent until the 20:00 slot, as decided 17.12. Runs the real ping_hc from
// daily-refresh.sh with curl replaced by a recorder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const LIB = new URL('../scripts/lib/retry-fail-ping.sh', import.meta.url).pathname;
const SCRIPT = new URL('../scripts/daily-refresh.sh', import.meta.url).pathname;
const PING_HC = readFileSync(SCRIPT, 'utf8').match(/^ping_hc\(\) \{[\s\S]*?^\}$/m)[0];

// One run: MODE, TESTS_FAILED, the hour and the last publish date; returns the /fail pings sent.
function run(dir, { mode, testsFailed, kind = 'fail', hour = '09', lastPublish = '2026-12-22' }) {
  const out = path.join(dir, 'pings');
  const sh = `
    . "$LIB"
    ${PING_HC}
    log() { :; }
    curl() { for a; do last="$a"; done; echo "$last" >> "$OUT"; }
    date() { if [ "$1" = +%H ]; then echo "$HOUR"; else command date "$@"; fi; }
    git() { echo "$LAST_PUBLISH"; }
    ping_hc "$KIND"`;
  const r = spawnSync('bash', ['-c', sh], { env: { ...process.env, LIB, OUT: out, HOUR: hour, LAST_PUBLISH: lastPublish, KIND: kind,
    MODE: mode, TESTS_FAILED: String(testsFailed), LOG_DIR: dir, DATE: '2026-12-23', REPO: dir, HEALTHCHECK_URL: 'https://hc.test/x' } });
  assert.equal(r.status, 0, String(r.stderr));
  return existsSync(out) ? readFileSync(out, 'utf8').trim().split('\n') : [];
}

test('a retry whose npm test failed sends /fail at once, and only once that day', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'testfail-'));
  try {
    assert.deepEqual(run(dir, { mode: 'retry', testsFailed: 1 }), ['https://hc.test/x/fail']);
    assert.deepEqual(run(dir, { mode: 'retry', testsFailed: 1 }), ['https://hc.test/x/fail'], 'the next retry stays silent');
    assert.ok(existsSync(path.join(dir, '.test-fail-pinged-2026-12-23')));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the daily run reports a red suite once; the retries after it stay silent', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'testfail-'));
  try {
    assert.deepEqual(run(dir, { mode: 'daily', testsFailed: 1 }), ['https://hc.test/x/fail']);
    assert.deepEqual(run(dir, { mode: 'retry', testsFailed: 1 }), ['https://hc.test/x/fail']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a chain-down retry stays silent before 20:00 and still sends the dead-day /fail at 20:00', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'testfail-'));
  try {
    assert.deepEqual(run(dir, { mode: 'retry', testsFailed: 0 }), []);
    assert.deepEqual(run(dir, { mode: 'retry', testsFailed: 0, hour: '20' }), ['https://hc.test/x/fail']);
    assert.ok(!existsSync(path.join(dir, '.test-fail-pinged-2026-12-23')), 'not a test failure');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a retry that succeeds never pings', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'testfail-'));
  try { assert.deepEqual(run(dir, { mode: 'retry', testsFailed: 1, kind: '' }), []); }
  finally { rmSync(dir, { recursive: true, force: true }); }
});

test('both npm test failures in daily-refresh.sh set TESTS_FAILED', () => {
  const s = readFileSync(SCRIPT, 'utf8');
  assert.match(s, /run "npm test" npm test --silent \|\| \{ TESTS_FAILED=1; return 1; \}/);
  assert.match(s, /if ! npm test --silent >\/dev\/null 2>&1; then\n\s*TESTS_FAILED=1/);
  assert.match(s, /test_fail_ping_due\(\) \{ return 1; \}/, 'a fallback when the lib is missing');
});
