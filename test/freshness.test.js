// Per-chain freshness line of the daily run (scripts/lib/freshness.mjs, Naor 1.12.2026) and the additive
// everyStore field in data/pipeline-status.json, which a later fetch must carry over (it is written after the
// publish commit, so dropping it on the next fetch would mean it is never published).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseCounts, freshnessLines, withEveryStore } from '../scripts/lib/freshness.mjs';
import { updatePipelineStatus } from '../scripts/lib/pipelineStatus.mjs';

const status = {
  runAt: '2026-12-01T08:00:17+02:00',
  chains: {
    shufersal: { status: 'ok', sourceDate: '2026-12-01T03:40:00+02:00' },
    victory: { status: 'failed', sourceDate: '2026-11-30T05:17:47+02:00', error: 'victory: no PriceFull published yet for store 097 (portal listed 0 files, newest none)' },
    ramilevy: { status: 'ok', sourceDate: '2026-12-01T05:23:00+02:00' },
  },
};

test('parseCounts reads the stage coverage string', () => {
  const m = parseCounts('ramilevy:0/99 shufersal:417/417 junk');
  assert.deepEqual(m.get('ramilevy'), { stores: 0, known: 99 });
  assert.deepEqual(m.get('shufersal'), { stores: 417, known: 417 });
  assert.equal(m.size, 2);
});

test('freshness: one summary line, a warn for an old online file and for a chain with 0 stores today', () => {
  const lines = freshnessLines(status, '2026-12-01', parseCounts('ramilevy:0/99 shufersal:417/417'));
  assert.match(lines[0], /^freshness 2026-12-01: ramilevy online 2026-12-01, stores 0\/99; shufersal online 2026-12-01, stores 417\/417; victory online 2026-11-30$/);
  assert.equal(lines.length, 3);
  assert.match(lines[1], /^warn: freshness: ramilevy loaded 0 of 99 stores/);
  assert.match(lines[2], /^warn: freshness: victory online catalogue is from 2026-11-30, not 2026-12-01 \(victory: no PriceFull published yet/);
});

test('freshness: a fresh day has no warn line', () => {
  const lines = freshnessLines({ chains: { shufersal: { sourceDate: '2026-12-01T03:40:00+02:00' } } }, '2026-12-01', parseCounts('shufersal:417/417'));
  assert.equal(lines.length, 1);
});

test('everyStore is additive and survives the next fetch', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'freshness-'));
  try {
    const file = path.join(dir, 'status.json');
    writeFileSync(file, JSON.stringify(withEveryStore(status, '2026-12-01', parseCounts('ramilevy:98/99'))));
    const after = updatePipelineStatus(file, { ramilevy: { status: 'ok', sourceDate: '2026-12-02T05:20:00+02:00' } }, { now: '2026-12-02T05:58:00+02:00' });
    assert.deepEqual(after.chains.ramilevy.everyStore, { runDate: '2026-12-01', stores: 98, known: 99 });
    assert.equal(after.chains.ramilevy.sourceDate, '2026-12-02T05:20:00+02:00');
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).chains.shufersal.everyStore, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
