#!/usr/bin/env node
/**
 * Reviewed pins left on a parent concept after a narrower leaf was added.
 *
 * A record in config/products/verified.json that names a `conceptId` wins over the names' vote. A pin written
 * when the tree had only the parent ("shampoo", 28.9) keeps the barcode there after the leaf exists
 * ("shampoo-kids", 3.11), although every chain's name says the leaf. This lists the pins whose barcode the vote
 * now reads as a concept that provably refines the pinned one (conceptRefines: the leaf accepts only names the
 * parent accepts too), so moving the pin narrows it and never contradicts the review. Run it after adding leaves.
 *
 *   node scripts/concept-stale-pins.mjs           # list
 *   node scripts/concept-stale-pins.mjs --write   # move each pin to the leaf, with an evidence line
 *
 * Reads data/catalogs (the published price files) only. Never touches data/.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadChains, groupItemsByGtin, conceptVote, yieldToStatedKind } from './build-products.mjs';
import { concepts, conceptRefines } from '../src/catalog/concepts.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FILE = path.join(ROOT, 'config', 'products', 'verified.json');

/** [{ id, from, to, names }] for the pins the vote narrows. Pure over its inputs (tested). */
export function stalePins(records, groups, list = concepts()) {
  const out = [];
  for (const [id, rec] of Object.entries(records ?? {})) {
    if (!rec?.conceptId || !id.startsWith('g')) continue;
    const g = groups.get(id.slice(1));
    if (!g?.named?.length) continue;
    const v = conceptVote(g.named, list, id.slice(1));
    const to = v.winner ? yieldToStatedKind(v.winner, v.stated, list, v.against) : null;
    if (to && to !== rec.conceptId && conceptRefines(to, rec.conceptId, list)) out.push({ id, from: rec.conceptId, to, names: g.named.map((n) => `${n.chain}: ${n.name}`) });
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const raw = readFileSync(FILE, 'utf8');
  const json = JSON.parse(raw);
  const found = stalePins(json.records, groupItemsByGtin(loadChains()));
  for (const r of found) console.log(`${r.id}  ${r.from} -> ${r.to}  | ${r.names.slice(0, 4).join(' | ')}`);
  console.log(`${found.length} pin(s) on a parent concept whose names read as its leaf`);
  if (process.argv.includes('--write') && found.length) {
    const today = new Date().toISOString().slice(0, 10);
    for (const r of found) {
      const rec = json.records[r.id];
      rec.conceptId = r.to;
      (rec.evidence ??= []).push(`concept-stale-pins ${today}: ${r.from} -> ${r.to}, the leaf was added after this review and the chains' names read as it`);
    }
    const indent = raw.match(/^(\s+)"/m)?.[1].length ?? 2;
    writeFileSync(FILE, JSON.stringify(json, null, indent) + (raw.endsWith('\n') ? '\n' : ''));
    console.log(`wrote ${found.length} record(s) to config/products/verified.json`);
  }
}
