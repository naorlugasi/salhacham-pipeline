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

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The newest commit (of the last `depth` touching the file) whose data/catalogs/<chain>.json has items. */
export function lastGoodPublished(chainId, { root = ROOT, depth = 40, git = (args) => execFileSync('git', args, { cwd: root, maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8') } = {}) {
  const file = `data/catalogs/${chainId}.json`;
  const commits = git(['log', `-${depth}`, '--format=%h', '--', file]).split('\n').filter(Boolean);
  for (const c of commits) {
    let j;
    try { j = JSON.parse(git(['show', `${c}:${file}`])); } catch { continue; }
    if (Array.isArray(j.items) && j.items.length) return { commit: c, catalog: j };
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

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const chains = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (!chains.length) { console.error('usage: node scripts/restore-catalog-from-published.mjs <chainId> [chainId ...]'); process.exit(2); }
  for (const chainId of chains) {
    const target = path.join(ROOT, 'data', 'prices', chainId, 'catalog.full.json');
    let onDisk = null;
    try { onDisk = existsSync(target) ? JSON.parse(readFileSync(target, 'utf8')).items?.length ?? 0 : null; } catch { onDisk = 0; }
    if (onDisk) { console.log(`${chainId}: catalog.full.json has ${onDisk} items - left alone`); continue; }
    const good = lastGoodPublished(chainId);
    if (!good) { console.log(`${chainId}: no published catalogue with items in the last 40 commits - nothing restored`); continue; }
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, JSON.stringify(fullFromPublished(good.catalog, good.commit)));
    console.log(`${chainId}: restored ${good.catalog.items.length} items from ${good.commit} (sourceDate ${good.catalog.sourceDate ?? '?'})`);
  }
}
