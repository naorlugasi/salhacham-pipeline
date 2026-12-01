#!/usr/bin/env node
/**
 * Per-chain freshness at the end of a daily run (Naor 1.12.2026: "תבדוק איזה קטלוגים לא מעודכנים להיום").
 * Two facts per chain, side by side, so a stale chain is one line in the run report instead of a hunt
 * through it:
 *   - online: the date of the price file behind the published catalogue (data/pipeline-status.json
 *     chains[id].sourceDate, written by scripts/fetch-prices.mjs);
 *   - every store: stores loaded into the every-store DuckDB today / stores seen in the last 14 days.
 * A warn line for every chain whose online file is not from today, or that loaded no store today.
 *
 *   node scripts/lib/freshness.mjs <status.json> <YYYY-MM-DD> "<chain>:<today>/<known> ..." [--write]
 *
 * --write records the every-store counts in the status file as an additive field per retailer:
 * chains[id].everyStore = { runDate, stores, known } (docs/PIPELINE-CONTRACT.md). Never blocks a run:
 * any error prints a warn line and exits 0.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPipelineStatus, writePipelineStatus } from './pipelineStatus.mjs';

/** Online catalogue rows that are the same download as an every-store retailer (pipeline/retailers.mjs). */
export const RETAILER_OF = { yochananof_b: 'yochananof', ybitan: 'carrefour', quik: 'carrefour' };

/** "shufersal:417/419 ramilevy:0/99" -> Map(chain -> {stores, known}) */
export function parseCounts(text) {
  const out = new Map();
  for (const tok of String(text ?? '').trim().split(/\s+/).filter(Boolean)) {
    const m = tok.match(/^([a-z_]+):(\d+)\/(\d+)$/);
    if (m) out.set(m[1], { stores: Number(m[2]), known: Number(m[3]) });
  }
  return out;
}

/** The report lines for one run: a summary line and one warn line per stale chain. Pure. */
export function freshnessLines(status, today, counts) {
  const chains = status?.chains ?? {};
  const ids = [...new Set([...Object.keys(chains), ...counts.keys()])].sort();
  const parts = [];
  const warns = [];
  for (const id of ids) {
    const sourceDay = String(chains[id]?.sourceDate ?? '').slice(0, 10) || null;
    const every = counts.get(id) ?? null;
    let part = `${id} online ${sourceDay ?? 'none'}`;
    if (every) part += `, stores ${every.stores}/${every.known}`;
    parts.push(part);
    if (chains[id] && sourceDay !== today) warns.push(`warn: freshness: ${id} online catalogue is from ${sourceDay ?? 'nowhere'}, not ${today}${chains[id].error ? ` (${String(chains[id].error).slice(0, 120)})` : ''}`);
    if (every && every.stores === 0) warns.push(`warn: freshness: ${id} loaded 0 of ${every.known} stores into the every-store index today`);
  }
  return [`freshness ${today}: ${parts.join('; ')}`, ...warns];
}

/** Adds chains[retailer].everyStore to a status object (new object, additive field only). Pure. */
export function withEveryStore(status, today, counts) {
  const chains = { ...(status?.chains ?? {}) };
  for (const [id, c] of counts) chains[id] = { ...(chains[id] ?? {}), everyStore: { runDate: today, stores: c.stores, known: c.known } };
  return { ...status, chains };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const [file, today, countsText] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
    if (!file || !/^\d{4}-\d{2}-\d{2}$/.test(today ?? '')) throw new Error('usage: freshness.mjs <status.json> <YYYY-MM-DD> "<chain>:<n>/<m> ..." [--write]');
    const status = readPipelineStatus(file) ?? { chains: {} };
    const counts = parseCounts(countsText);
    for (const line of freshnessLines(status, today, counts)) console.log(line);
    if (process.argv.includes('--write') && counts.size) writePipelineStatus(file, withEveryStore(status, today, counts));
  } catch (err) {
    console.log(`warn: freshness: not computed (${err.message})`);
  }
}
