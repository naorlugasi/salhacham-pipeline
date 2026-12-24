#!/usr/bin/env node
/**
 * Has any chain published a price file newer than the one our published catalogue was built from? (Naor 23.12.2026:
 * "צריך לבדוק עדכונים כל חצי שעה" - check for updates every half hour.)
 *
 *   node scripts/check-newer.mjs [chain ...]      # default: every chain in scripts/fetch-prices.mjs SOURCES
 *
 * The light half of scripts/check-and-publish.sh: it only LISTS the price-transparency portals (the same listing a fetch
 * does, through listChainFiles, so it names exactly the files a fetch would take) and downloads nothing. A chain is
 * newer when the PriceFull or the PromoFull a fetch would take now is stamped later than the one in its published
 * data/catalogs/<chain>.json (source.price / source.promo). A chain with no published catalogue is newer as soon as
 * its portal lists a file.
 *
 * CHECK_SEEN_FILE (default none): a JSON { chain: { price, promo } } of files already fetched and found to carry the same
 * prices as the published catalogue (scripts/lib/catalog-fingerprint.mjs remember). A file is newer only when it is newer
 * than both the published one and the seen one, so an unchanged re-publication is fetched once, not at every tick.
 *
 * --behind (24.12.2026): only the chains whose published price file is from an earlier Israel day (publishedBefore). Shuk
 * City's 24.12 file was listed at 06:06, three minutes after the morning fetch had kept 23.12's file with status ok; the retry
 * slots only looked at failed chains, so nothing looked again that day. A retry slot now runs --behind and re-fetches what
 * it reports newer. With none behind it lists nothing and exits 10.
 * --behind --no-list: print "behind: <chain ...>" (empty when none) and touch no portal; exit 0.
 * CHECK_CATALOG_DIR (default data/catalogs): where the published catalogues are read from (tests).
 *
 * Output: one line per chain, then "stale: <chain ...>" for the newer chains whose published file is from an earlier day,
 * and "newer: <chain ...>" when there is something to publish.
 * Exit 0 = at least one chain is newer, 10 = nothing newer anywhere, 1 = no portal could be listed.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SOURCES, listChainFiles, sourceDateFromName } from './fetch-prices.mjs';
import { nowIsraelISO } from './lib/pipelineStatus.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const LIST_TIMEOUT_MS = Number(process.env.CHECK_LIST_TIMEOUT_MS ?? 180000);

/** ms of a file name's stamp, or null. */
const at = (name) => { const d = sourceDateFromName(name); return d ? Date.parse(d) : null; };

/**
 * Pure: is what the portal offers now newer than what we published?
 *   ours: { price, promo } names (or URLs) from the published catalogue, or null when the chain has none;
 *   portal: { price, promo } names a fetch would take now.
 * Returns { newer: boolean, why: string }.
 */
export function compareFiles(ours, portal, seen = null) {
  if (!portal?.price) return { newer: false, why: 'the portal lists no price file for us' };
  if (!ours?.price) return { newer: true, why: 'no published catalogue yet' };
  const why = [];
  const later = (a, b) => (at(b) != null && (at(a) == null || at(b) > at(a)) ? b : a);
  const op = later(ours.price, seen?.price), om = later(ours.promo, seen?.promo);
  const p = at(portal.price), m = at(portal.promo);
  if (p != null && (at(op) == null || p > at(op))) why.push(`price ${stampOf(op)} -> ${stampOf(portal.price)}`);
  if (m != null && (at(om) == null || m > at(om))) why.push(`promo ${stampOf(om)} -> ${stampOf(portal.promo)}`);
  return why.length ? { newer: true, why: why.join(', ') } : { newer: false, why: `price ${stampOf(ours.price)}, promo ${stampOf(ours.promo)}` };
}
/** Pure: is the published catalogue's price file from a day before `today` ('YYYY-MM-DD', Israel), or missing? Such a
 *  chain is behind by a day or more, and scripts/check-and-publish.sh publishes it at once, past the 60-minute gap. */
export function publishedBefore(ours, today) {
  if (!ours?.price) return true;
  const d = sourceDateFromName(ours.price);
  return d != null && d.slice(0, 10) < today;
}
const stampOf = (name) => (String(name ?? '').match(/-(\d{8}-?\d{4,6})/) ?? [])[1] ?? '-';

function published(chainId) {
  try {
    const dir = process.env.CHECK_CATALOG_DIR || path.join(ROOT, 'data', 'catalogs');
    const c = JSON.parse(readFileSync(path.join(dir, `${chainId}.json`), 'utf8'));
    return { price: c.source?.price ?? null, promo: c.source?.promo ?? null, store: c.source?.store ?? null };
  } catch { return null; }
}

const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what}: no answer in ${ms / 1000}s`)), ms).unref())]);

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const flags = process.argv.slice(2).filter((a) => a.startsWith('--'));
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  let chains = args.length ? args : Object.keys(SOURCES);
  if (flags.includes('--behind')) {
    const today = nowIsraelISO().slice(0, 10);
    chains = chains.filter((c) => publishedBefore(published(c), today));
    if (flags.includes('--no-list')) { console.log(`behind: ${chains.join(' ')}`.trimEnd()); process.exit(0); }
    if (!chains.length) { console.log(`no chain's published file is from before ${today}`); process.exit(10); }
  }
  let seen = {};
  if (process.env.CHECK_SEEN_FILE) { try { seen = JSON.parse(readFileSync(process.env.CHECK_SEEN_FILE, 'utf8')); } catch { /* none yet */ } }
  const t0 = Date.now();
  const results = await Promise.all(chains.map(async (chainId) => {
    const t = Date.now();
    try {
      const portal = await withTimeout(listChainFiles(chainId), LIST_TIMEOUT_MS, chainId);
      return { chainId, ...compareFiles(published(chainId), portal, seen[chainId]), store: portal.store, secs: (Date.now() - t) / 1000 };
    } catch (err) {
      return { chainId, error: String(err.message ?? err).split('\n')[0], secs: (Date.now() - t) / 1000 };
    }
  }));
  for (const r of results) {
    console.log(`${r.chainId.padEnd(12)} ${r.error ? `could not list: ${r.error}` : `${r.newer ? 'NEWER ' : 'same  '} store ${r.store ?? '-'}: ${r.why}`} (${r.secs.toFixed(1)}s)`);
  }
  const newer = results.filter((r) => r.newer).map((r) => r.chainId);
  const listed = results.filter((r) => !r.error).length;
  console.log(`checked ${listed}/${results.length} portals in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  if (!listed) process.exit(1);
  if (!newer.length) { console.log('nothing newer than what we published'); process.exit(10); }
  const today = nowIsraelISO().slice(0, 10);
  const stale = newer.filter((c) => publishedBefore(published(c), today));
  if (stale.length) console.log(`stale: ${stale.join(' ')}`);
  console.log(`newer: ${newer.join(' ')}`);
  process.exit(0);
}
