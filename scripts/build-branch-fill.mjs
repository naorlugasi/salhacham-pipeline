#!/usr/bin/env node
/**
 * data/prices/<chain>/branch-fill.json - branch prices for the barcodes a chain's online file leaves out (Naor
 * 1.12.2026: "כן תציג את המוצר מהסניפים"; rules in config/branch-fill.json). scripts/build-products.mjs adds these
 * rows to the chain's catalogue with priceSource 'branches' and the store counts (docs/PIPELINE-CONTRACT.md §2.2).
 * The file lists every barcode that qualifies, online or not; the build subtracts the online file it builds with
 * (2.12.2026: Osher Ad has no online store and its stand-in store changes between runs - the fill was computed
 * against store 026, a retry run that skips this script published against 028, and Segal semi-dry white, sold in
 * 19 of 24 branches and in 026's file but not 028's, was in neither).
 * Data only from the every-store DuckDB (data/pipeline/prices.duckdb, the chains' published branch files).
 *
 *   node scripts/build-branch-fill.mjs
 *
 * Env (tests): BRANCH_FILL_DB (duckdb file), DATA_ROOT (where data/prices/<chain>/catalog.full.json is read and
 * branch-fill.json written; default the repo), BRANCH_FILL_CONFIG. A missing duckdb / DB or any failure prints a
 * `warn:` line and exits 0, keeping each chain's last branch-fill.json (one product never blocks the publish).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAliasMap } from './build-branch-index.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const round2 = (v) => Math.round(Number(v) * 100) / 100;
const trimName = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

/** Is this store one of the chain's regular branches (config/branch-fill.json)? Pure. */
export function regularStore(store, chainConfig, config) {
  if (!config.storeTypes.includes(String(store.store_type ?? ''))) return false;
  if (config.excludeCities.includes(String(store.city ?? '').trim())) return false;
  const name = String(store.name ?? '');
  return !(chainConfig.excludeNames ?? []).some((re) => new RegExp(re, 'u').test(name));
}

/**
 * Pure. rows: one per (gtin, store) of one chain - { gtin, store_id, price, is_weighted, name, manufacturer };
 * regular: Set of the chain's regular store ids that loaded a file in the window; online: Set of the barcodes the
 * chain's online file has (aliases folded). Returns the fill items, sorted by barcode.
 */
export function branchFill({ rows, regular, online, aliases = new Map(), config }) {
  const known = regular.size;
  const need = Math.max(config.minStores, Math.ceil(config.share * known));
  const byGtin = new Map();
  for (const r of rows) {
    if (!r.gtin || !regular.has(r.store_id) || !(Number(r.price) > 0)) continue;
    const gtin = aliases.get(String(r.gtin)) ?? String(r.gtin);
    if (online.has(gtin) || online.has(String(r.gtin))) continue;
    (byGtin.get(gtin) ?? byGtin.set(gtin, new Map()).get(gtin)).set(r.store_id, r);
  }
  const items = [];
  for (const gtin of [...byGtin.keys()].sort()) {
    const stores = [...byGtin.get(gtin).values()];
    if (stores.length < need) continue;
    if (stores.filter((r) => r.is_weighted).length * 2 >= stores.length) continue;
    const prices = stores.map((r) => Number(r.price)).sort((a, b) => a - b);
    const mid = prices.length >> 1;
    const price = prices.length % 2 ? prices[mid] : (prices[mid - 1] + prices[mid]) / 2;
    const count = (pick) => { const m = new Map(); for (const r of stores) { const v = trimName(pick(r)); if (v) m.set(v, (m.get(v) ?? 0) + 1); } return [...m].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0]?.[0] ?? null; };
    items.push({ gtin, name: count((r) => r.name) ?? '', manufacturer: count((r) => r.manufacturer), price: round2(price), stores: stores.length, known });
  }
  return items;
}

/**
 * The branch-fill.json of one chain (Pure): every barcode that qualifies, whether or not the online file has it -
 * the build subtracts the online file it builds with, which a retry run may have replaced since. `count` is how many
 * the online file of this run leaves out (the run report's number), `qualified` how many the file lists.
 */
export function chainFillFile({ chainId, rows, regular, online, aliases = new Map(), config, sourceRunDate, generatedAt = new Date().toISOString() }) {
  const items = branchFill({ rows, regular, online: new Set(), aliases, config });
  const count = items.filter((i) => !online.has(i.gtin)).length;
  return { chainId, generatedAt, sourceRunDate, regularStores: regular.size, share: config.share, count, qualified: items.length, items };
}

/** The rows branch-fill.json adds to a chain's catalog.full.json items (scripts/build-products.mjs loadChains). Pure. */
export function fillRows(fill) {
  return (fill?.items ?? []).map((it) => ({
    storeItemId: it.gtin, code: it.gtin, gtin: it.gtin, name: it.name, brand: null, manufacturer: it.manufacturer ?? null,
    price: it.price, isWeighted: false, unit: "יח'", inStock: true, updatedAt: fill.sourceRunDate ?? null, promotions: [],
    priceSource: 'branches', branchStores: it.stores, branchKnown: it.known,
  }));
}

/**
 * The rows a chain's catalogue takes from its fill (Pure): none when the chain is held (`publish: false`), and none
 * with a warn line when they would be more than `maxShare` of the online rows - a range, not a gap (main session
 * 1.12.2026). `have`: the online file's barcodes (aliases folded); `online`: its row count.
 */
export function fillForChain({ chainId, rows, have, online, config }) {
  const chain = config.chains?.[chainId];
  if (!chain || chain.publish === false) return { rows: [] };
  const fresh = rows.filter((r) => r.gtin && !have.has(r.gtin));
  const max = Number(config.maxShare);
  if (Number.isFinite(max) && fresh.length > max * online) {
    return { rows: [], warn: `warn: branch-fill: ${chainId} would add ${fresh.length} rows to ${online} online rows (over ${Math.round(max * 100)}%) - not filled today, its catalogue goes out without branch prices` };
  }
  return { rows: fresh };
}

function findDuckdb() {
  if (process.env.DUCKDB_BIN) return process.env.DUCKDB_BIN;
  for (const p of ['/opt/homebrew/bin/duckdb', '/usr/local/bin/duckdb', '/usr/bin/duckdb']) if (existsSync(p)) return p;
  try { return execFileSync('sh', ['-c', 'command -v duckdb'], { encoding: 'utf8' }).trim() || null; } catch { return null; }
}

function duckJson(bin, db, sql) {
  const out = execFileSync(bin, ['-json', '-readonly', db], { input: sql, encoding: 'utf8', maxBuffer: 1 << 30 });
  return out.trim() ? JSON.parse(out) : [];
}

const sqlText = (v) => `'${String(v).replace(/'/g, "''")}'`;

function main() {
  const warn = (why) => console.log(`warn: branch-fill: ${why} - keeping the last data/prices/<chain>/branch-fill.json`);
  try {
    const dataRoot = process.env.DATA_ROOT || ROOT;
    const db = process.env.BRANCH_FILL_DB || path.join(dataRoot, 'data', 'pipeline', 'prices.duckdb');
    const config = JSON.parse(readFileSync(process.env.BRANCH_FILL_CONFIG || path.join(ROOT, 'config', 'branch-fill.json'), 'utf8'));
    const bin = findDuckdb();
    if (!bin) return warn('duckdb is not installed');
    if (!existsSync(db)) return warn(`no DuckDB at ${db}`);
    const [{ d } = {}] = duckJson(bin, db, `select max(run_date)::varchar d from prices_current`);
    if (!d) return warn('prices_current is empty');
    const aliases = loadAliasMap();
    const report = [];
    for (const [chainId, chainConfig] of Object.entries(config.chains)) {
      const full = path.join(dataRoot, 'data', 'prices', chainId, 'catalog.full.json');
      if (!existsSync(full)) { report.push(`${chainId} no online file`); continue; }
      try {
        const online = new Set();
        for (const it of JSON.parse(readFileSync(full, 'utf8')).items ?? []) if (it.gtin) { online.add(String(it.gtin)); online.add(aliases.get(String(it.gtin)) ?? String(it.gtin)); }
        const window = `run_date >= date ${sqlText(d)} - ${Number(config.windowDays)}`;
        const stores = duckJson(bin, db, `select s.store_id, s.store_type, s.city, s.name from stores s where s.chain_id = ${sqlText(chainId)} and s.store_id in (select distinct store_id from prices_current where chain_id = ${sqlText(chainId)} and ${window})`);
        const regular = new Set(stores.filter((s) => regularStore(s, chainConfig, config)).map((s) => s.store_id));
        const rows = duckJson(bin, db, `select gtin, store_id, price, is_weighted, name, manufacturer from prices_current where chain_id = ${sqlText(chainId)} and ${window} and gtin is not null and gtin <> ''`);
        const file = chainFillFile({ chainId, rows, regular, online, aliases, config, sourceRunDate: d });
        const out = path.join(dataRoot, 'data', 'prices', chainId, 'branch-fill.json');
        const tmp = `${out}.tmp`;
        writeFileSync(tmp, JSON.stringify(file) + '\n');
        renameSync(tmp, out);
        report.push(`${chainId} ${file.count} (${regular.size} regular stores, ${file.qualified} qualify)`);
      } catch (e) {
        report.push(`${chainId} failed`);
        warn(`${chainId}: ${String(e?.message ?? e).split('\n')[0]}`);
      }
    }
    console.log(`branch-fill ${d}: ${report.join('; ')}`);
  } catch (e) {
    warn(String(e?.message ?? e).split('\n')[0]);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
