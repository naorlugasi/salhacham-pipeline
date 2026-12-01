#!/usr/bin/env node
/**
 * data/branch-index.json - an IDENTIFICATION index for the receipt-import flow (docs/PIPELINE-CONTRACT.md §2.6).
 * Given a barcode that is in no online catalogue, it says what the product is, from the every-store DuckDB
 * (data/pipeline/prices.duckdb, schema in pipeline/load.mjs). It is NOT part of the catalogue: it never enters
 * products.json, the tree, compare or ranking.
 *
 *   node scripts/build-branch-index.mjs
 *
 * Env (tests): BRANCH_INDEX_DB (duckdb file), BRANCH_INDEX_OUT (output file), DATA_ROOT (where data/catalogs and
 * data/products.json are read; default the repo). A missing duckdb / DB or any failure prints a `warn:` line and
 * exits 0 without touching the published file (one product never blocks the publish).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, renameSync, existsSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { concepts as defaultConcepts, assignConcept, stripManufacturer, cleanManufacturerName } from '../src/catalog/concepts.js';
import { parseSize } from '../src/catalog/size.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const WINDOW_DAYS = 14;

const median2 = (v) => (v == null ? null : Math.round(Number(v) * 100) / 100);

/** [{v, n}] -> the most common v (ties: longest); `pick` maps a raw value first (null = unusable, skipped). */
function mode(lists, pick = (v) => v) {
  const counts = new Map();
  for (const list of lists) for (const { v, n } of list ?? []) {
    const k = pick(v);
    if (k) counts.set(k, (counts.get(k) ?? 0) + Number(n));
  }
  let best = null, bestN = -1;
  for (const [k, n] of counts) if (n > bestN || (n === bestN && k.length > best.length)) { best = k; bestN = n; }
  return best;
}
const trimName = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const maxDate = (a, b) => (a > b ? a : b);

/** Pure. gtinRows / codeRows: one row per (gtin|code, chain) already aggregated in SQL:
 *  { gtin | code, chainId, stores, price, lastSeen, rows, weighted, names: [{v, n}], manufacturers: [{v, n}] } */
export function buildBranchIndex({ gtinRows, codeRows = [], onlineGtins, aliases = {}, concepts = defaultConcepts(), sourceRunDate, now = new Date() }) {
  const online = onlineGtins instanceof Set ? onlineGtins : new Set(onlineGtins ?? []);
  const aliasMap = aliases instanceof Map ? aliases : new Map(Object.entries(aliases));
  const conceptOf = (name, manufacturer) => {
    const text = manufacturer ? stripManufacturer(name, [manufacturer], concepts) : stripManufacturer(name, null, concepts);
    return assignConcept(text, concepts) ?? null;
  };
  const byGtin = new Map();
  for (const r of gtinRows) {
    if (!r.gtin || online.has(r.gtin)) continue;
    if (!byGtin.has(r.gtin)) byGtin.set(r.gtin, []);
    byGtin.get(r.gtin).push(r);
  }
  const items = [];
  for (const gtin of [...byGtin.keys()].sort()) {
    const rows = byGtin.get(gtin);
    const name = mode(rows.map((r) => r.names), trimName) ?? '';
    const manufacturer = mode(rows.map((r) => r.manufacturers), cleanManufacturerName);
    const total = rows.reduce((s, r) => s + Number(r.rows ?? 0), 0);
    const weighted = rows.reduce((s, r) => s + Number(r.weighted ?? 0), 0);
    const isWeighted = weighted * 2 > total;
    const chains = rows.map((r) => ({ chainId: r.chainId, stores: Number(r.stores), price: median2(r.price), lastSeen: r.lastSeen }))
      .sort((a, b) => b.stores - a.stores || (a.chainId < b.chainId ? -1 : 1));
    items.push({
      gtin, name, manufacturer: manufacturer ?? null,
      size: isWeighted ? null : (parseSize(name) ?? null),
      isWeighted, chains,
      stores: chains.reduce((s, c) => s + c.stores, 0),
      lastSeen: chains.reduce((m, c) => maxDate(m, c.lastSeen), ''),
      conceptId: conceptOf(name, manufacturer),
      aliasOf: aliasMap.get(gtin) ?? null,
    });
  }
  const codes = {};
  for (const r of [...codeRows].sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0))) {
    const name = mode([r.names], trimName) ?? '';
    (codes[r.chainId] ??= []).push({
      code: r.code, name, isWeighted: Number(r.weighted ?? 0) * 2 > Number(r.rows ?? 0),
      stores: Number(r.stores), price: median2(r.price), lastSeen: r.lastSeen, conceptId: conceptOf(name, null),
    });
  }
  return { version: 1, generatedAt: now.toISOString(), sourceRunDate, windowDays: WINDOW_DAYS, count: items.length, items, codes };
}

/** Every barcode an online catalogue knows: data/catalogs/*.json items[].gtin, products.json gtin + gtinAliases. */
export function loadOnlineGtins(dataRoot) {
  const set = new Set();
  const dir = path.join(dataRoot, 'data', 'catalogs');
  if (existsSync(dir)) for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const j = JSON.parse(readFileSync(path.join(dir, f), 'utf8'));
    for (const it of j.items ?? []) if (it.gtin) set.add(String(it.gtin));
  }
  const pf = path.join(dataRoot, 'data', 'products.json');
  if (existsSync(pf)) {
    const j = JSON.parse(readFileSync(pf, 'utf8'));
    for (const p of Array.isArray(j) ? j : j.products ?? []) {
      if (p.gtin) set.add(String(p.gtin));
      for (const g of p.gtinAliases ?? []) set.add(String(g));
    }
  }
  return set;
}

/** config/products/aliases.json -> Map alias gtin -> canonical gtin */
export function loadAliasMap(file = path.join(ROOT, 'config', 'products', 'aliases.json')) {
  const m = new Map();
  if (!existsSync(file)) return m;
  for (const a of JSON.parse(readFileSync(file, 'utf8')).aliases ?? []) if (a.alias && a.canonical) m.set(String(a.alias), String(a.canonical));
  return m;
}

function findDuckdb() {
  if (process.env.DUCKDB_BIN) return process.env.DUCKDB_BIN;
  for (const p of ['/opt/homebrew/bin/duckdb', '/usr/local/bin/duckdb', '/usr/bin/duckdb']) if (existsSync(p)) return p;
  try { return execFileSync('sh', ['-c', 'command -v duckdb'], { encoding: 'utf8' }).trim() || null; } catch { return null; }
}

const aggSql = (key, where) => `
with base as (select * from prices_current where ${where} and run_date >= (select max(run_date) from prices_current) - ${WINDOW_DAYS}),
nm as (select ${key}, chain_id, trim(name) v, count(*) n from base where name is not null and trim(name) <> '' group by all),
nml as (select ${key}, chain_id, list({'v': v, 'n': n}) as nameList from nm group by all),
mf as (select ${key}, chain_id, trim(manufacturer) v, count(*) n from base where manufacturer is not null and trim(manufacturer) <> '' group by all),
mfl as (select ${key}, chain_id, list({'v': v, 'n': n}) as mfrList from mf group by all),
main as (select ${key}, chain_id, count(distinct store_id) stores, median(price) filter (where price > 0) price, max(run_date)::varchar lastSeen,
  count(*) as "rows", sum(case when is_weighted then 1 else 0 end) weighted from base group by all)
select main.${key} ${key}, main.chain_id chainId, stores, price, lastSeen, "rows", weighted, coalesce(nameList, []) as "names", coalesce(mfrList, []) as manufacturers
from main left join nml using (${key}, chain_id) left join mfl using (${key}, chain_id)`;

function duckJson(bin, db, sql) {
  const out = execFileSync(bin, ['-json', '-readonly', db], { input: sql, encoding: 'utf8', maxBuffer: 1 << 30 });
  return out.trim() ? JSON.parse(out) : [];
}

function main() {
  const warn = (why) => { console.log(`warn: branch-index: ${why} - keeping the last published data/branch-index.json`); };
  try {
    const dataRoot = process.env.DATA_ROOT || ROOT;
    const db = process.env.BRANCH_INDEX_DB || path.join(dataRoot, 'data', 'pipeline', 'prices.duckdb');
    const out = process.env.BRANCH_INDEX_OUT || path.join(dataRoot, 'data', 'branch-index.json');
    const bin = findDuckdb();
    if (!bin) return warn('duckdb is not installed');
    if (!existsSync(db)) return warn(`no DuckDB at ${db}`);
    const [{ d } = {}] = duckJson(bin, db, `select max(run_date)::varchar d from prices_current`);
    if (!d) return warn('prices_current is empty');
    const gtinRows = duckJson(bin, db, aggSql('gtin', 'gtin is not null and gtin <> \'\''));
    const codeRows = duckJson(bin, db, aggSql('code', '(gtin is null or gtin = \'\')'));
    const idx = buildBranchIndex({ gtinRows, codeRows, onlineGtins: loadOnlineGtins(dataRoot), aliases: loadAliasMap(), sourceRunDate: d });
    const text = JSON.stringify(idx) + '\n';
    const tmp = `${out}.tmp`;
    writeFileSync(tmp, text);
    renameSync(tmp, out);
    const perChain = {};
    for (const it of idx.items) for (const c of it.chains) perChain[c.chainId] = (perChain[c.chainId] ?? 0) + 1;
    const nCodes = Object.values(idx.codes).reduce((s, l) => s + l.length, 0);
    console.log(`branch-index: ${idx.count} items (per chain: ${Object.entries(perChain).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ')}), ${nCodes} internal codes, ${(statSync(out).size / 1e6).toFixed(1)} MB`);
  } catch (e) {
    warn(String(e?.message ?? e).split('\n')[0]);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
