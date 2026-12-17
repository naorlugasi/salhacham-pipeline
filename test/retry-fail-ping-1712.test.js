// The last --only-failed slot of a day that published nothing sends one healthchecks /fail (main session,
// 17.12.2026). Every other retry stays silent, as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const LIB = new URL('../scripts/lib/retry-fail-ping.sh', import.meta.url).pathname;
const PLIST = new URL('../ops/launchd/com.salhacham.retry.plist', import.meta.url).pathname;
const SCRIPT = new URL('../scripts/daily-refresh.sh', import.meta.url).pathname;

const pings = (kind, hour, last, today = '2026-12-17', env = {}) =>
  spawnSync('bash', ['-c', '. "$1"; retry_day_failed_ping "$2" "$3" "$4" "$5"', 'x', LIB, kind, hour, last, today],
    { env: { ...process.env, ...env } }).status === 0;

test('the 20:00 retry of a day with no publish sends /fail', () => {
  assert.equal(pings('fail', '20', '2026-12-15'), true);
  assert.equal(pings('fail', '23', '2026-12-16'), true);
  assert.equal(pings('fail', '20', ''), true);   // no publish in the history at all
});

test('earlier retries, successful retries and days that published stay silent', () => {
  assert.equal(pings('fail', '18', '2026-12-15'), false);
  assert.equal(pings('fail', '08', '2026-12-15'), false);
  assert.equal(pings('fail', '20', '2026-12-17'), false); // the morning published; a later retry failing is not a dead day
  assert.equal(pings('', '20', '2026-12-15'), false);
  assert.equal(pings('start', '20', '2026-12-15'), false);
  assert.equal(pings('fail', 'xx', '2026-12-15'), false);
});

test('RETRY_LAST_SLOT_HOUR can be overridden from pipeline.env', () => {
  assert.equal(pings('fail', '18', '2026-12-15', '2026-12-17', { RETRY_LAST_SLOT_HOUR: '18' }), true);
});

test('the default last slot matches the last slot of the retry plist', () => {
  const hours = [...readFileSync(PLIST, 'utf8').matchAll(/<key>Hour<\/key>\s*<integer>(\d+)<\/integer>/g)].map((m) => Number(m[1]));
  const def = Number(readFileSync(LIB, 'utf8').match(/RETRY_LAST_SLOT_HOUR:-(\d+)/)[1]);
  assert.equal(def, Math.max(...hours));
});

test('daily-refresh.sh asks the helper before a retry pings', () => {
  const s = readFileSync(SCRIPT, 'utf8');
  assert.match(s, /retry_day_failed_ping "\$kind"/);
  assert.match(s, /retry-fail-ping\.sh/);
});
