// ops/runs/PUBLISH-FAILING.md (main session's decision, 17.12.2026): written by every run that did not
// publish, removed by the first run that did. On 16-17.12 24 failed runs went unnoticed for two days.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const LIB = new URL('../scripts/lib/publish-failing-marker.sh', import.meta.url).pathname;

function run(dir, rc, pending, slice, mode = 'retry') {
  return execFileSync('bash', ['-c', `. "$1"; update_publish_failing_marker "$2" "$3" "$4" "$5"`, 'x',
    LIB, String(rc), join(dir, 'ops/runs/PUBLISH-FAILING.md'), pending, mode], { input: slice, encoding: 'utf8' }).trim();
}

const FAILED_SLICE = [
  '2026-12-16 06:42:44 --- products:build finished in 554s (exit 1)',
  '2026-12-16 06:42:44 ERROR: products:build failed with exit 1',
  '2026-12-16 06:42:44 === FAILED (exit 1) after 762s - nothing published ===',
].join('\n');

test('a failed run writes the marker with since, count and the last ERROR line', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pfm-'));
  const out = run(dir, 1, join(dir, 'none'), FAILED_SLICE);
  assert.match(out, /publish-failing marker: 1 failed run\(s\) since /);
  const m = readFileSync(join(dir, 'ops/runs/PUBLISH-FAILING.md'), 'utf8');
  assert.match(m, /^since: \d{4}-\d\d-\d\d \d\d:\d\d$/m);
  assert.match(m, /^failed runs: 1$/m);
  assert.match(m, /^last run: .* \(retry\)$/m);
  assert.match(m, /^last error: 06:42:44 ERROR: products:build failed with exit 1$/m);
});

test('a second failed run keeps since and counts up', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pfm-'));
  mkdirSync(join(dir, 'ops/runs'), { recursive: true });
  writeFileSync(join(dir, 'ops/runs/PUBLISH-FAILING.md'), '# x\n\nsince: 2026-12-16 06:42\nfailed runs: 23\n');
  run(dir, 1, join(dir, 'none'), '2026-12-17 07:03:21 ERROR: prices:fetch: every chain failed - nothing to publish');
  const m = readFileSync(join(dir, 'ops/runs/PUBLISH-FAILING.md'), 'utf8');
  assert.match(m, /^since: 2026-12-16 06:42$/m);
  assert.match(m, /^failed runs: 24$/m);
  assert.match(m, /^last error: 07:03:21 ERROR: prices:fetch: every chain failed/m);
});

test('a run with exit 0 but the pending mark still there counts as failed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pfm-'));
  const pending = join(dir, '.publish-pending');
  writeFileSync(pending, '');
  run(dir, 0, pending, 'nothing here');
  const m = readFileSync(join(dir, 'ops/runs/PUBLISH-FAILING.md'), 'utf8');
  assert.match(m, /^last error: \(no ERROR line/m);
});

test('a good publish removes the marker', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pfm-'));
  run(dir, 1, join(dir, 'none'), FAILED_SLICE);
  const out = run(dir, 0, join(dir, 'none'), '2026-12-17 18:20:00 pushed abc1234 to origin/x', 'daily');
  assert.equal(out, 'publish-failing marker removed: the catalog was published');
  assert.equal(existsSync(join(dir, 'ops/runs/PUBLISH-FAILING.md')), false);
});

test('a good run with no marker writes nothing and prints nothing', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pfm-'));
  assert.equal(run(dir, 0, join(dir, 'none'), 'ok'), '');
  assert.equal(existsSync(join(dir, 'ops/runs')), false);
});

test('a marker that cannot be written is a warn line, never a failure', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pfm-'));
  writeFileSync(join(dir, 'ops'), 'a file where the directory should be');
  const out = run(dir, 1, join(dir, 'none'), FAILED_SLICE);
  assert.match(out, /^warn: could not write /);
});

test('git add of the report directory stages the marker removal (commit_report relies on it)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pfm-git-'));
  const g = (...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
  g('init', '-q');
  run(dir, 1, join(dir, 'none'), FAILED_SLICE);
  g('add', '--', 'ops/runs'); g('commit', '-qm', 'fail', '--', 'ops/runs');
  run(dir, 0, join(dir, 'none'), 'ok');
  assert.notEqual(g('status', '--porcelain', '--', 'ops/runs'), '');
  g('add', '--', 'ops/runs'); g('commit', '-qm', 'ok', '--', 'ops/runs');
  assert.equal(g('ls-files', 'ops/runs'), '');
});
