#!/usr/bin/env node
/**
 * The 30-minute check's content gate (scripts/check-and-publish.sh, 23.12.2026). A chain often re-publishes the same
 * prices under a new stamp: Rami Levy's store 029 published 00:10, 01:10 and 06:00 on 23.12 with 0 changed prices
 * between them. A file that is only newer must not cost a 10-minute build and a 14 MB data commit.
 *
 *   node scripts/lib/catalog-fingerprint.mjs hash <chain ...>
 *       one line per chain: "<chain> <sha1 of data/prices/<chain>/catalog.full.json items>" ("<chain> none" without one)
 *   node scripts/lib/catalog-fingerprint.mjs remember <seen.json> <chain ...>
 *       records each chain's source price/promo file names from its catalog.full.json in <seen.json>, so
 *       scripts/check-newer.mjs does not report the same unchanged files again at the next tick.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const fullCatalog = (chain, root = ROOT) => {
  try { return JSON.parse(readFileSync(path.join(root, 'data', 'prices', chain, 'catalog.full.json'), 'utf8')); } catch { return null; }
};

/** Pure: a fingerprint of what a catalogue says about prices - its items (code, price, promotions and the rest), not its
 *  stamps (generatedAt, sourceDate, source). Two catalogues with equal fingerprints publish the same products. */
export function fingerprint(catalog) {
  if (!catalog || !Array.isArray(catalog.items)) return 'none';
  return createHash('sha1').update(JSON.stringify(catalog.items)).digest('hex');
}

/** Pure: seen.json after recording `chain`'s files. */
export function remember(seen, chain, catalog) {
  const next = { ...(seen ?? {}) };
  if (catalog?.source?.price) next[chain] = { price: catalog.source.price, promo: catalog.source.promo ?? null, at: new Date().toISOString() };
  return next;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'hash') {
    for (const chain of rest) console.log(`${chain} ${fingerprint(fullCatalog(chain))}`);
  } else if (cmd === 'remember') {
    const [file, ...chains] = rest;
    let seen = {};
    try { seen = JSON.parse(readFileSync(file, 'utf8')); } catch { /* first time */ }
    for (const chain of chains) seen = remember(seen, chain, fullCatalog(chain));
    writeFileSync(`${file}.tmp`, JSON.stringify(seen, null, 1));
    renameSync(`${file}.tmp`, file);
  } else {
    console.error('usage: catalog-fingerprint.mjs hash <chain ...> | remember <seen.json> <chain ...>');
    process.exit(2);
  }
}
