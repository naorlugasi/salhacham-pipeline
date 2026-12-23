#!/usr/bin/env node
// `npm run test:future [days...]` (default 30 400): the whole suite with the wall clock moved forward, one run per
// shift. A test whose fixture is dated "today" and is not pinned fails here the day it is written instead of
// turning the branch red days later (23.12.2026, see scripts/test/clock-shift.mjs).
// CI only (.github/workflows/ci.yml job future-clock) and before a push; never in scripts/daily-refresh.sh, so a
// flake here can not cancel מרלוג's publish.
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const shim = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), 'test', 'clock-shift.mjs')).href;
const shifts = process.argv.slice(2).map(Number).filter((n) => n > 0);
let failed = 0;
for (const days of shifts.length ? shifts : [30, 400]) {
  console.log(`\n=== npm test with the clock ${days} days ahead ===`);
  const env = { ...process.env, SHIFT_DAYS: String(days), NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import=${shim}`.trim() };
  const r = spawnSync(process.execPath, ['--test', 'test/**/*.test.js'], { stdio: 'inherit', env });
  if (r.status !== 0) { failed++; console.log(`=== FAILED with the clock ${days} days ahead: a test depends on today's date - pin its clock (pass \`now\`) ===`); }
}
process.exit(failed ? 1 : 0);
