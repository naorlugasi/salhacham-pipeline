#!/usr/bin/env node
/**
 * Rebuild an EMPTY data/prices/<chain>/catalog.full.json from the last published data/catalogs/<chain>.json in git that
 * still had items (main session 20.12.2026). From 19.12 three chains' portal files ("...gz.locked") parsed to 0 items, the
 * 0-item catalogue overwrote the last good catalog.full.json on מרלוג, and products:build published those chains empty.
 * fetch-prices.mjs now refuses such a catalogue before writing (catalogueRefusal), but the good file on disk was already
 * gone: this puts the newest good one back so the chain compares on it, marked failed, until its files parse again.
 *
 * What is lost against a real catalog.full.json: the published slim catalogue does not carry the chains' size fields
 * (quantity, unitOfMeasure, unitQty, unitPrice), so the chain-field size tier of products:build has nothing from these
 * chains until a real file comes back. Prices, promotions, names and barcodes are as published that day.
 *
 * Usage (on מרלוג, read-only on git): node scripts/restore-catalog-from-published.mjs <chainId> [chainId ...]
 * A chain whose catalog.full.json on disk has items is left alone. Prints one line per chain.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writePipelineStatus, nowIsraelISO } from './lib/pipelineStatus.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The newest commit (of the last `depth` touching the file) whose data/catalogs/<chain>.json has items. */
export function lastGoodPublished(chainId, { root = ROOT, depth = 40, git = (args) => execFileSync('git', args, { cwd: root, maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8') } = {}) {
  const file = `data/catalogs/${chainId}.json`;
  const commits = git(['log', `-${depth}`, '--format=%h', '--', file]).split('\n').filter(Boolean);
  for (const [i, c] of commits.entries()) {
    let j;
    try { j = JSON.parse(git(['show', `${c}:${file}`])); } catch { continue; }
    // brokeAt: when the first publish after the good one went out (the start of the failure), or null if the good one is the newest.
    if (Array.isArray(j.items) && j.items.length) return { commit: c, catalog: j, brokeAt: i ? git(['log', '-1', '--format=%cI', commits[i - 1]]).trim() || null : null };
  }
  return null;
}

/**
 * A catalog.full.json from a published slim catalogue. Pure. The slim rows carry what products:build added and redoes on
 * every build: branch-fill rows (priceSource 'branches', re-added from branch-fill.json), the folded barcode moved to
 * `foldedGtin` (put back on `gtin`), and the build's conceptId / privateLabel / branch fields (dropped).
 */
export function fullFromPublished(slim, commit) {
  const { items, fetchStatus, failedSince, fetchedAt, priceSource, ...meta } = slim;
  void fetchStatus; void failedSince; void priceSource;
  const rows = items.filter((i) => i.priceSource !== 'branches').map((i) => {
    const { conceptId, privateLabel, priceSource: ps, branchStores, branchKnown, foldedGtin, ...row } = i;
    void conceptId; void privateLabel; void ps; void branchStores; void branchKnown;
    return foldedGtin && !row.gtin ? { ...row, gtin: foldedGtin } : row;
  });
  return { ...meta, generatedAt: fetchedAt ?? meta.generatedAt ?? null, source: { ...(meta.source ?? {}), restoredFrom: commit }, items: rows };
}

/** Restore when the catalogue on disk is missing, empty, or under half of the last good published one (pure). */
export const RESTORE_BELOW = 0.5;
export function needsRestore(onDisk, lastGoodRows) {
  if (!lastGoodRows) return false;
  return !onDisk || onDisk < lastGoodRows * RESTORE_BELOW;
}

/**
 * The chain's entry in data/pipeline-status.json after a restore (main session 20.12.2026): failed whatever the fetch said
 * (a 0-item catalogue was recorded "ok" on 19-20.12), the restored catalogue's own dates, and failedSince moved back to
 * when the bad publishes began ("failedSince 19.12"), never forward. Pure: returns the new status object.
 */
export function markRestored(status, chainId, { brokeAt = null, sourceDate = null, fetchedAt = null, now }) {
  const chains = status?.chains ?? {};
  const e = chains[chainId] ?? {};
  const wasFailing = e.status === 'failed' || e.status === 'missing';
  const since = [wasFailing ? e.failedSince : null, brokeAt].filter(Boolean).sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? now;
  return { ...status, chains: { ...chains, [chainId]: { ...e, status: 'failed', sourceDate, fetchedAt, failedSince: since, attempts: Math.max(1, e.attempts ?? 0), error: wasFailing && e.error ? e.error : 'catalogue empty on disk - restored from the last good published catalogue' } } };
}
/** Kept for the 6d053e4 tests: only the failedSince move, only for a chain already recorded failed. */
export function backdateFailedSince(status, chainId, brokeAt) {
  const e = status?.chains?.[chainId];
  if (!e || e.status !== 'failed' || !brokeAt) return null;
  if (e.failedSince && Date.parse(e.failedSince) <= Date.parse(brokeAt)) return null;
  return { ...status, chains: { ...status.chains, [chainId]: { ...e, failedSince: brokeAt } } };
}

const readRows = (file) => { try { return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')).items?.length ?? 0) : null; } catch { return 0; } };

/**
 * Usage (on מרלוג, run by daily-refresh.sh after the fetch stage, for every chain):
 *   node scripts/restore-catalog-from-published.mjs <chainId> ...          restore where needed (needsRestore)
 *   node scripts/restore-catalog-from-published.mjs --list-degraded <chainId> ...
 *       print the chains whose catalog.full.json on disk is empty or a restored one (source.restoredFrom), one per line
 * It keys on the state on disk, not on how the fetch failed (20.12: the portal listed 0 files, so nothing was "refused").
 */
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const chains = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (!chains.length) { console.error('usage: node scripts/restore-catalog-from-published.mjs [--list-degraded] <chainId> [chainId ...]'); process.exit(2); }
  const fileOf = (chainId) => path.join(ROOT, 'data', 'prices', chainId, 'catalog.full.json');
  if (process.argv.includes('--list-degraded')) {
    for (const chainId of chains) {
      const f = fileOf(chainId);
      if (!existsSync(f)) continue;
      let j; try { j = JSON.parse(readFileSync(f, 'utf8')); } catch { console.log(chainId); continue; }
      if (!j.items?.length || j.source?.restoredFrom) console.log(chainId);
    }
    process.exit(0);
  }
  const statusPath = path.join(ROOT, 'data', 'pipeline-status.json');
  for (const chainId of chains) {
    const target = fileOf(chainId);
    const onDisk = readRows(target);
    // Cheap path first: a chain with items on disk is compared with the newest published catalogue only.
    const good = lastGoodPublished(chainId, onDisk ? { depth: 1 } : {});
    const goodRows = good ? fullFromPublished(good.catalog, good.commit).items.length : 0;
    if (!needsRestore(onDisk, goodRows)) continue;
    const pick = onDisk ? lastGoodPublished(chainId) : good;
    if (!pick) { console.log(`${chainId}: catalog.full.json has ${onDisk ?? 'no'} items and no published catalogue with items in the last 40 commits - nothing restored`); continue; }
    mkdirSync(path.dirname(target), { recursive: true });
    const full = fullFromPublished(pick.catalog, pick.commit);
    writeFileSync(target, JSON.stringify(full));
    let st = { runAt: null, chains: {} };
    try { st = JSON.parse(readFileSync(statusPath, 'utf8')); } catch { /* none yet */ }
    const next = markRestored(st, chainId, { brokeAt: pick.brokeAt, sourceDate: full.sourceDate ?? null, fetchedAt: full.generatedAt ?? null, now: nowIsraelISO() });
    try { writePipelineStatus(statusPath, next); } catch (err) { console.log(`warn: could not write ${statusPath}: ${err.message}`); }
    console.log(`${chainId}: catalog.full.json had ${onDisk ?? 'no'} items - restored ${full.items.length} rows from ${pick.commit} (sourceDate ${full.sourceDate ?? '?'}, failed since ${next.chains[chainId].failedSince})`);
  }
}
