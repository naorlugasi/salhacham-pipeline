#!/usr/bin/env node
/**
 * Build the unified product catalog and the slim per-chain catalogs from the downloaded price files.
 *
 *   node scripts/fetch-prices.mjs            # data/prices/<chain>/catalog.full.json (git-ignored)
 *   node scripts/online-prices.mjs           # data/prices/<chain>/online.json (optional overlays)
 *   node scripts/build-products.mjs [--min-chains 3] [--max 6000]
 *
 * Writes:
 *   data/products.json          products sold by at least --min-chains chains (matched by GTIN), with a
 *                               category derived from keyword rules, the most common name and the median price
 *   data/catalogs/<chain>.json  each chain's items for those products only, so the app ships a few MB
 *                               instead of the full 15k-item files. Prices come ONLY from the published
 *                               online-store file; an online.json overlay (storefront API) verifies
 *                               them, marks stock and adds images. It is never a price source.
 *   data/catalogs/demo.json     demo store catalog regenerated for the new product set
 */
import { readFileSync, writeFileSync, existsSync, readdirSync, unlinkSync, statSync, mkdirSync } from 'node:fs';
import { readPipelineStatus as readStatusFile, writePipelineStatus as writeStatusFile } from './lib/pipelineStatus.mjs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { generateCatalog } from '../src/catalog/seedCatalogs.js';
import { privateLabelSignal, WEAK_OWN_LABEL, withoutChainNames } from '../src/catalog/privateLabel.js';
import { isCodeBrand } from '../src/catalog/brands.js';
import { brandsFromNames } from '../src/catalog/brandFromName.js';
import { categorize, CATEGORIES, ICONS, DEPARTMENT_SLUGS, OTHER_DEPARTMENT_SLUG, OTHER_DEPARTMENT_NAME, departmentSlug, FOOD_CATEGORIES } from '../src/catalog/categorize.js';
import { categoryLabel, displayName } from '../src/catalog/categoryLabels.js';
export { categorize, CATEGORY_RULES, DEPARTMENT_SLUGS, OTHER_DEPARTMENT_SLUG, OTHER_DEPARTMENT_NAME, departmentSlug } from '../src/catalog/categorize.js';
import { normalizeText, stem } from '../src/catalog/matching.js';
import { isGtin, gtinCheckDigitOk } from '../src/catalog/priceXml.js';
import { concepts as defaultConcepts, assignConcept, readConcepts, conceptRefines, conceptById, conceptFiles, typeWords, hasFlavourMarker, resolveFamily, stripManufacturer, isUsableManufacturer, cleanManufacturerName, CONCEPTS_DIR, INDEX_FILE, TYPE_WORDS_FILE } from '../src/catalog/concepts.js';
import { verifiedRecord, applyVerified } from '../src/catalog/verified.js';
import { conceptAssignment } from '../src/catalog/conceptAssignments.js';
import { parseSize, describeSize, statesSinglePiece, packWordCount, regularRolls, sizeUnitsConfig, sizeUnitsTableForChain, sizeFromChainFields, resolveChainFieldSize } from '../src/catalog/size.js';
import { loadSalIsraelConfig } from '../src/basket/salIsraelConfig.js';
import { extractAttrs, buildBrandLexicon, setBrandLexicon, computeAttrsVersion } from '../src/catalog/attrs.js';
import { inheritPerIdRecords } from '../src/catalog/identity.js';
import { findStrongAliases } from '../src/catalog/strongAliases.js';
import { fillRows, fillForChain } from './build-branch-fill.mjs';

/** "הסל של ישראל" (config/sal-israel.json) gtins that must always make it into products.json, even
 *  sold by fewer than --min-chains chains (docs/SAL-ISRAEL.md) - tolerant of a missing/empty config,
 *  since the daily build must not fail before the basket list exists or if it is ever deleted. Includes
 *  every barcode of every line (`gtins`, not just the primary `gtin`): a chain that only sells a
 *  secondary size/stage variant must still get that line into its catalog. */
function loadSalIsraelGtins() {
  try {
    const cfg = loadSalIsraelConfig();
    return new Set((cfg.products ?? []).flatMap((p) => p.gtins ?? [p.gtin]));
  } catch {
    return new Set();
  }
}

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PRICES = path.join(ROOT, 'data', 'prices');
const argv = process.argv.slice(2);
const opt = (name, def) => { const i = argv.indexOf(`--${name}`); return i === -1 ? def : argv[i + 1]; };
// No product is excluded (Naor, 23.9): a chain that gives a product its own barcode and its own name
// does it so the price cannot be compared, and making it comparable is the job. So one chain is enough
// (--min-chains 1) and there is no cap (--max Infinity); both flags still work for a smaller local build.
// The size this creates is answered by the department shards (§2.1.1), not by hiding products: ~48,000
// products, products.json ~21 MB, the largest shard ~4.4 MB and 346 KB on the wire.
const MIN_CHAINS = Number(opt('min-chains', 1));
const MAX = Number(opt('max', Infinity));
// products.json is no longer the file a consumer downloads (the shards are), so this only flags a build
// that grew unexpectedly; the per-shard warning below is the one that tracks what is actually fetched.
// 24 -> 32 MB on 4.10: the file passed 24 MB by design (attrs, aliases, seven chains; 26.5 MB) and the
// backend reads it whole into memory on Railway, where that is not a constraint - the next real step is
// the R2 move (docs/DATA-SERVICE-PLAN.md §11), not a split.
const MAX_PRODUCTS_JSON_BYTES = 32 * 1024 * 1024;
const PIPELINE_STATUS_PATH = path.join(ROOT, 'data', 'pipeline-status.json');
// Department shards (docs/PIPELINE-CONTRACT.md §2.1.1, decision 23.9): products.json is about to grow past
// what a cold consumer should have to download whole, so build-products additionally writes one file per
// department under data/products/ plus data/products-index.json describing them. products.json itself is
// unchanged and stays the contract's authoritative surface until a versioned change removes it.
const PRODUCTS_DIR = path.join(ROOT, 'data', 'products');
const PRODUCTS_INDEX_PATH = path.join(ROOT, 'data', 'products-index.json');
const MAX_SHARD_BYTES = 4 * 1024 * 1024; // per-shard warning: the size a consumer actually downloads

/** Reader/writer for `data/pipeline-status.json`, on top of the shared module the fetcher writes with
 * (scripts/lib/pipelineStatus.mjs, docs/PIPELINE-CONTRACT.md §2.4). Two differences kept on purpose:
 * a missing or unparsable file reads as `null` here (the build then treats every chain as "ok",
 * exactly as before the file existed, and never creates the file itself - only the fetcher does), and
 * the argument order matches the build's tests. */
export function readPipelineStatus(filePath = PIPELINE_STATUS_PATH) {
  if (!existsSync(filePath)) return null;
  const status = readStatusFile(filePath); // an unparsable file reads as empty there; here it is "no status", like a missing one
  return status.runAt == null && !Object.keys(status.chains).length ? null : status;
}
export function writePipelineStatus(status, filePath = PIPELINE_STATUS_PATH) {
  writeStatusFile(filePath, status);
}

/** A chain whose catalog.full.json disappeared entirely (not merely stale - see `fetchStatus` on
 * slimCatalog for that case) is "missing" (decision 22.9, docs/PLAN-PER-CHAIN-AND-PRICE-HISTORY.md §A2).
 * Marks each of `missingChainIds` as status "missing" in the pipeline-status object, preserving
 * whatever else was recorded for it (sourceDate of the last good file, attempts, error...). Returns
 * `status` unchanged (including `null`, when no status file exists yet) if there is nothing to mark -
 * build-products never creates the status file itself, only updates one A1 already wrote. */
export function markChainsMissing(status, missingChainIds) {
  if (!status || !missingChainIds.length) return status;
  const chains = { ...(status.chains ?? {}) };
  for (const id of missingChainIds) chains[id] = { ...(chains[id] ?? {}), status: 'missing' };
  return { ...status, chains };
}

/** Private-label family heads (docs/CONCEPTS.md §3): sibling chains sharing one storefront/brand
 *  report under the family's lead chain id so `privateLabelOf` never fragments across them. */
const FAMILY_HEAD = { ybitan: 'carrefour', quik: 'carrefour', yochananof_b: 'yochananof' };
const familyHead = (chainId) => FAMILY_HEAD[chainId] ?? chainId;

/** Chains decorate a name on promotion ("*מבצע* נוזל אגוזי קו") and the decoration is counted against the
 * ~20-character limit, so it eats the tail: "קוקוס" survives as "קו", and a coconut drink reads as a nut.
 * 523 names carry it today. Stripping it leaves the plain truncation, which pickConcept already knows to
 * distrust when a fuller name exists. */
const PROMO_PREFIX = /^[\s*]*מבצע[\s*]*/;
const cleanName = (s) => String(s ?? '').replace(PROMO_PREFIX, '').replace(/^[\s*#!.-]+/, '').replace(/\s+/g, ' ').replace(/["']+$/g, '').trim();
/** Best display name: the most common one, preferring reasonably long names over truncated ones.
 * Data quirk: about half the chains truncate names to ~20 characters, so a short name that is an
 * exact prefix of a longer one is usually the same product with its tail cut off, not a different
 * item. When the two occur with similar frequency (neither swamps the other), the untruncated,
 * longer name wins even if it is not the single most frequent string. */
/** Abbreviation marks in a chain name (backend 2.12.2026: Shufersal's "יין סגל לבן רג.ח.יבש750מ" won on length over "סגל לבן
 * חצי יבש 750 מ"ל" once Osher Ad stopped listing the wine, and its "ח.יבש" read as no sweetness): a dot between two letters
 * ("רג.ח.") and a number glued to a word ("יבש750מ"). Each costs a name ABBREVIATION_COST of its score, so a full name wins
 * a tie on votes; a name more chains agree on still wins. The display name only (`abbreviationCost`): the aisle is still read
 * from the old pick (projectProduct). */
// config/product-names.json `abbreviationCost` (0 = off; held by the main session 2.12.2026 until the before/after list is checked).
const ABBREVIATION_COST = (() => { try { return Number(JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'config', 'product-names.json'), 'utf8')).abbreviationCost) || 0; } catch { return 0; } })();
export const abbreviationMarks = (n) => (String(n).match(/[א-ת]\.[א-ת]/gu)?.length ?? 0) + (String(n).match(/[א-ת]\d|\d[א-ת]/gu)?.length ?? 0);
/** config/products/piece-weights.json, or an empty file when it is missing. */
export function readPieceWeights(file = path.join(ROOT, 'config', 'products', 'piece-weights.json')) {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { version: 1, concepts: {} };
}
const PIECE_UNITS = new Set(['piece', 'head', 'bunch']);
/** The published piece weights: { version, concepts: { id: { grams, unit, source, url, note? } } }, a concept kept only with a
 *  positive grams, a known unit (piece when absent), a source and a url, and - with `usedConcepts` - only when a product carries it. */
export function publishedPieceWeights(raw, usedConcepts = null) {
  const concepts = {};
  for (const [id, e] of Object.entries(raw?.concepts ?? {})) {
    if (id.startsWith('_') || (usedConcepts && !usedConcepts.has(id))) continue;
    const unit = e?.unit ?? 'piece';
    if (!(Number(e?.grams) > 0) || !PIECE_UNITS.has(unit) || !e.source || !e.url) continue;
    concepts[id] = { grams: Number(e.grams), unit, source: e.source, url: e.url, ...(e.note ? { note: e.note } : {}) };
  }
  return { version: 1, concepts };
}
export const bestName = (names, { abbreviationCost = 0 } = {}) => {
  const c = new Map();
  for (const n of names) if (n && n.length > 2) c.set(n, (c.get(n) ?? 0) + 1);
  const entries = [...c.entries()].map(([n, count]) => ({ n, count, score: count * 10 + Math.min(n.length, 40) }));
  const similarFrequency = (a, b) => Math.abs(a.count - b.count) <= Math.max(a.count, b.count) * 0.5;
  entries.sort((a, b) => {
    if (similarFrequency(a, b)) {
      if (b.n.length > a.n.length && b.n.startsWith(a.n)) return 1;
      if (a.n.length > b.n.length && a.n.startsWith(b.n)) return -1;
    }
    return b.score - a.score;
  });
  const won = entries[0] ?? null;
  if (!won || !abbreviationCost || !abbreviationMarks(won.n)) return won?.n ?? null;
  // An abbreviated winner gives way only to a name that keeps everything it says (main session 2.12.2026: a truncated name is
  // no better than an abbreviated one): every number and every word (keepsEverything), not cut off (a prefix of a longer name),
  // with fewer marks and at least as many votes. Best of those by score less the marks' cost.
  const full = entries.filter((e) => e !== won && e.count >= won.count && abbreviationMarks(e.n) < abbreviationMarks(won.n)
    && keepsEverything(won.n, e.n) && !entries.some((o) => o.n.length > e.n.length && o.n.startsWith(e.n)))
    .sort((x, y) => (y.score - abbreviationCost * abbreviationMarks(y.n)) - (x.score - abbreviationCost * abbreviationMarks(x.n)));
  return (full[0] ?? won).n;
};
/**
 * A name cut at 20 characters gives way to a name of the same barcode that completes it (QA's finding, main session's go-ahead,
 * 17.12.2026). Five chain families cap the item name at 20 characters in their price files (carrefour/quik/ybitan, osherad,
 * keshet, yochananof: 58-75% of their rows are exactly 20 long), and bestName's family vote let three or four of them outvote
 * the one chain that writes the full name: "ביסלי מוגזמים בטעם מ" against "ביסלי מוגזמים בטעם מלפפון חמוץ 60 גרם". A completer
 * keeps every word of the cut name but the last, has a word that starts with the cut last word (written out, or the same),
 * and is at least 3 characters longer once quotes are ignored. The longest completer wins; no completer, the name stands.
 * Only the displayed name: the department and concept still read every chain name, and a verified name still wins.
 * Measured on 47cd8b9: 314 of 8,679 twenty-character names.
 */
export const CUT_NAME_LENGTH = 20;
export function completeCutName(name, candidates) {
  if (!name || [...name].length !== CUT_NAME_LENGTH) return name;
  const plain = (x) => String(x).replace(/["'`׳״]/g, '').replace(/\s+/g, ' ').trim();
  const words = (x) => plain(x).split(' ').filter(Boolean);
  const mine = words(name);
  if (!mine.length) return name;
  const last = mine[mine.length - 1];
  const rest = mine.slice(0, -1);
  const base = plain(name).length;
  let best = null;
  for (const c of new Set(candidates ?? [])) {
    if (!c || c === name || plain(c).length < base + 3) continue;
    const theirs = words(c);
    if (!rest.every((w) => theirs.includes(w)) || !theirs.some((w) => w.startsWith(last))) continue;
    if (!best || plain(c).length > plain(best).length) best = c;
  }
  return best ?? name;
}
const nameWords = (n) => String(n).replace(/(?<!\d)\.|\.(?!\d)|[,()\-+*/\\:'"`]/g, ' ').replace(/(\d)([א-ת])/gu, '$1 $2').replace(/([א-ת])(\d)/gu, '$1 $2').split(/\s+/).filter(Boolean);
/** Does `other` keep every word `name` states (main session 2.12.2026: zero losses)? A number exactly; a piece of a dotted
 * abbreviation ("ס" of "ס.גוף") as the start of some word ("ספריי"); any other word of 1-2 letters exactly ("רד", "ק" and "ג"
 * of "ק"ג"); a longer word as itself or written longer ("חלבו" -> "חלבון"), never shorter ("פלמול" does not keep "פלמוליב") or as an initial ("ס.ק" does not keep "סטארקיסט"). */
const keepsEverything = (name, other) => {
  const theirs = nameWords(other);
  const pieces = new Set([...String(name).matchAll(/([א-ת]+)\.(?=[א-ת])|(?<=[א-ת]\.)([א-ת]+)/gu)].map((m) => m[1] ?? m[2]));
  return nameWords(name).every((w) => {
    if (/^\d/.test(w)) return theirs.includes(w);
    if (pieces.has(w)) return theirs.some((x) => x.startsWith(w));
    if (w.length < 3) return theirs.includes(w);
    return theirs.some((x) => x === w || x.startsWith(w));
  });
};
/** One vote per chain FAMILY for each name, not one per chain. Sibling chains share a storefront and publish the
 * same names - carrefour, ybitan and quik; yochananof and its pickup sub-chain - so counting them separately let a
 * family outvote every other chain with its own worst name. On 28.9 a Yoplait 8-pack that Rami Levy and Victory
 * name "יופלה ... מעודן" was shown as "מאגדת 8*150גרם גביעי", the generic truncated name both Yochananof chains
 * give it, and because of "גביעי" it sat in בית וכלים with no concept. A family counts each distinct name once. */
const familyVotes = (named) => {
  const seenPair = new Set();
  const out = [];
  for (const { chain, name } of named) {
    const key = `${familyHead(String(chain).split(':')[0])}|${name}`;
    if (seenPair.has(key)) continue;
    seenPair.add(key);
    out.push(name);
  }
  return out;
};
const median = (nums) => { const a = nums.filter((n) => Number.isFinite(n) && n > 0).sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : null; };
const mode = (values) => { const c = new Map(); for (const v of values) if (v) c.set(v, (c.get(v) ?? 0) + 1); return [...c.entries()].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0]?.[0] ?? null; };

/** The pack structure the names of one barcode give between them (22.11.2026, receipt audit: a 5x100 tissue pack was
 * "5 units" for three chains that wrote "חמישייה", "100 יח' במארז" for a fourth and "500 ממחטות" for a fifth, so it
 * stood against a shopper's 500-sheet pack as five tissues). One name says the pack count in a word with no digit
 * ("חמישייה", "זוג"), others state what a pack holds and the whole total, and the numbers fit: a x b = c with the
 * total c written out by a name of its own. Two sources then agree on the structure and every bare count that is
 * one of the three numbers is read as that pack of packs. A pack structure already written by a name ("5*100 יח")
 * or by a promotion description does the same for the word and the numbers that match it. Without a written
 * total, or a written structure, nothing is combined: "חמישייה" beside "100 יח'" could be five packs or one.
 * `parsed` entries are mutated in place; `extra` (promotion descriptions) only supplies evidence. */
export function reconcilePackCounts(parsed, extra = []) {
  const all = [...parsed, ...extra];
  const bare = all.filter((x) => x.size.unit === 'unit' && !x.size.perPack && x.size.value === 1 && x.size.count >= 2);
  const words = bare.filter((x) => !/\d/.test(x.n));
  const written = new Set(bare.filter((x) => /\d/.test(x.n)).map((x) => x.size.count));
  const structures = new Map(); // `${count}x${perPack}` -> { count, perPack }
  for (const x of all) if (x.size.unit === 'unit' && x.size.value === 1 && x.size.perPack > 1 && x.size.count > 1) structures.set(`${x.size.count}x${x.size.perPack}`, { count: x.size.count, perPack: x.size.perPack });
  for (const w of words) {
    const a = w.size.count;
    if (a < 2 || a > 24) continue;
    for (const b of written) if (b >= 2 && b !== a && written.has(a * b)) structures.set(`${a}x${b}`, { count: a, perPack: b });
  }
  if (!structures.size) return parsed;
  // Several structures for one barcode are no agreement: only a single one is applied.
  const byPack = [...structures.values()];
  if (byPack.length !== 1) return parsed;
  const { count: a, perPack: b } = byPack[0];
  for (const x of parsed) {
    const bareX = x.size.unit === 'unit' && !x.size.perPack && x.size.value === 1;
    if (!bareX) continue;
    const word = !/\d/.test(x.n);
    if ((word && x.size.count === a) || (!word && (x.size.count === b || x.size.count === a * b))) x.size = { value: 1, unit: 'unit', count: a, perPack: b };
  }
  return parsed;
}

/** What a promotion description says about the size of ITS barcode (22.11.2026, receipt audit: a tealight pack whose
 * name carries no number in any chain, while the promotion line of the same barcode reads "נרות חימום להבונים 100 יח").
 * Only a promotion of a single barcode counts (a "variety" promotion lists the whole range under one text), the
 * leading price chains glue onto the text ("19.90נרות") goes, and a text with a deal in it (a percentage, "2 ב-20",
 * "מוגבל 3", "עד 6 יח", a shekel price) says how many the DEAL covers, not what the pack holds, so it is skipped.
 * Returns the cleaned texts; the caller decides what to read from them. */
const PROMO_DEAL_RE = /הנחה|מוגבל|מוג(\s|$)|קנה|קבל|מתנה|%|₪|ש"ח|שח|עד\s*\d|\d\s*ב\s*-?\s*\d|(^|\s)ב\s*-?\s*\d|\+\s*\d|(^|\s)\d+\.\d{1,2}(\s|$)/;
/** A count next to a pocket-pack word ("טישו 15 יחידות פוקט") counts packs, not what the barcode holds in tissues. */
const POCKET_RE = /פוקט|כיס/;
export function promoSizeTexts(descriptions) {
  const out = new Set();
  for (const d of descriptions ?? []) {
    const text = String(d ?? '').replace(/^\s*\d+\.\d{2}(?=\D)/, '').replace(/^\s*\d+(?=[^\d\s.,])/, ' ').replace(/\s+/g, ' ').trim();
    if (!text || PROMO_DEAL_RE.test(text) || POCKET_RE.test(text)) continue;
    out.add(text);
  }
  return [...out];
}

/** Size from promotion descriptions, the last thing tried before a reviewed web size: pieces only, in a concept counted
 * in pieces (a measured size has a chain field behind it, and a deal text beside a weight is too easily another
 * product's), only a count written in digits, and only when every description of the barcode says the same total. */
export function promoUnitSize(texts, hint = {}) {
  if (hint.unitHint !== 'unit') return null;
  // A count the text writes in digits: a pack word alone ("זוג שקיות אוכל") says how many packs, never how much a pack holds,
  // and a candidate sized by it would read as the same size as a shopper's "2 x 150".
  texts = texts.filter((t) => /\d/.test(t));
  const sizes = texts.map((t) => parseSize(t, hint)).filter(Boolean);
  if (!sizes.length || sizes.some((z) => z.unit !== 'unit')) return null;
  const total = (z) => (z.perPack ?? z.value) * (z.count || 1);
  if (new Set(sizes.map(total)).size !== 1) return null;
  return pickSize(texts, null, hint);
}

/** The names (and promotion descriptions) of one barcode that state a size other than the one it was given
 * (22.11.2026, receipt audit): reported in a warn line, never overwritten. A count that is the pack count or the pieces
 * of one pack of the chosen size, and a reading that has no size, are no conflict. */
export function sizeConflictsOf(texts, size, hint = {}) {
  if (!size) return [];
  const total = (z) => (z.perPack ?? z.value) * (z.count || 1);
  const out = [];
  for (const t of new Set(texts)) {
    const z = parseSize(t, hint);
    if (!z || z.unit !== size.unit) { if (z && z.unit !== size.unit && !(z.unit === 'unit' || size.unit === 'unit')) out.push({ text: t, size: z }); continue; }
    if (Math.abs(total(z) - total(size)) < 1e-6) continue;
    if (z.unit === 'unit' && !z.perPack && (z.count === size.count || z.count === size.perPack)) continue;
    out.push({ text: t, size: z });
  }
  return out;
}

/** Size (docs/CONCEPTS.md §3) is computed from every name the barcode has across chains, not only
 * the chosen display name - a truncated chain's name often lost the size/unit entirely.
 *
 * The vote is on the TOTAL a package holds, not on how a name spells it: "10*30 גר", "300 גרם" and "300 גר"
 * are one box of Choketa cakes, and voting on {value, count} split them three ways and let the one chain that
 * wrote "300 גרם מארז עשירייה" (read as ten times 300) win - a 3 kg box (28.9). Names vote once per chain family,
 * like the display name. A tie goes to the size in the name the shopper reads (one chain's "15 קג" typo tied
 * with "1.5 ק"ג" and won on being the longer name), then to the longest name. Inside the winning total, the
 * spelling most names use. */
export /** Readings of one barcode further apart than this are different sizes (the review queue's size-disagreement bound). */
const SIZE_TIE_RATIO = 1.15;
const pickSize = (names, shownName = null, hint = {}, extraTexts = [], info = {}) => {
  // A pack of packs counted in pieces ({ count: 2, perPack: 150 }) votes with the pieces it holds, so it agrees with
  // the chain that wrote "300 יח" - `value` is 1 on it (src/catalog/size.js).
  const totalKey = (s) => `${(s.perPack ?? s.value) * (s.count || 1)}|${s.unit}`;
  const parsed = names.map((n) => ({ n, size: parseSize(n, hint) })).filter((x) => x.size);
  // The same barcode's promotion descriptions (promoSizeTexts) help read the pack structure of the names; they never
  // vote on their own here.
  reconcilePackCounts(parsed, extraTexts.map((n) => ({ n, size: parseSize(n, hint) })).filter((x) => x.size));
  // One chain's unit slip (20.11, receipt audit): "שישייה בטעם לימון 0.5 מ"ל" beside another chain's "0.5 ליטר" is the
  // same half-litre bottle, and the slip published a six-pack of 0.5 ml. When one name's per-unit value is exactly
  // a thousandth of another's in the same unit and is under 5 (no grocery pack is 0.5 ml or 1.5 g when a sibling
  // name says 500 ml or 1.5 kg), the small reading is the larger one with the wrong unit word.
  for (const x of parsed) {
    if (x.size.unit === 'unit' || !(x.size.value < 5)) continue;
    if (parsed.some((y) => y.size.unit === x.size.unit && Math.abs(y.size.value - x.size.value * 1000) < 1e-6)) x.size = { ...x.size, value: x.size.value * 1000 };
  }
  // A pack word beside a weight writes the TOTAL of the pack (27.11.2026, receipt audit #1032): "שישיית סבון מוצק 540 גרם" reads
  // as six times 540 g, while another chain's "דאב90*6ג" is six times 90 g and 90 x 6 is the 540 the first one wrote. When a name
  // of the same barcode states the pack as count x each (the same count, the same unit) and the written weight equals that
  // product, the written weight is the total, not the weight of one piece.
  for (const x of parsed) {
    if (x.size.unit === 'unit' || x.size.perPack || !(x.size.count >= 2)) continue;
    // Only a count that comes from a pack word: a name that itself multiplies ("100 גר*2", "2*200") states count x each and
    // is never rewritten by another name's multiplication.
    if (/\d\s*[*×xX]\s*\d/.test(x.n)) continue;
    const each = parsed.find((y) => y !== x && y.size.unit === x.size.unit && !y.size.perPack && y.size.count === x.size.count && y.size.value !== x.size.value
      && Math.abs(y.size.value * y.size.count - x.size.value) <= 0.005 * x.size.value);
    if (each) x.size = { ...each.size };
  }
  // Net over drained (27.11.2026, receipt audit #159/#395/#418): a jar of pickles or olives is printed with its net weight by
  // some chains and its drained weight by others ("560 גרם" and "320 גרם" of the same barcode), and the smaller one is never
  // the pack. In a tinned or jarred product (`hint.netOverDrained`) a single weight of 1.4-2.1 times another that at least two chain
  // families state (one family's slip is no reading), and that is stated by at least half as many names as the smaller one (a clear
  // majority for the smaller weight - a 22 g sachet beside a lone 30 g - is no net/drained pair), is the net weight and the
  // smaller readings are read as it. Packs of
  // several (count > 1) and anything but grams are left to the vote.
  if (hint.netOverDrained) {
    const singles = parsed.filter((x) => x.size.unit === 'g' && x.size.count === 1 && !x.size.perPack);
    const votes = new Map();
    for (const x of singles) votes.set(x.size.value, (votes.get(x.size.value) ?? 0) + 1);
    const drainedOf = (value) => singles.filter((x) => value / x.size.value >= 1.4 && value / x.size.value <= 2.1);
    // Acts only when exactly ONE weight has partners in the window (two competing net weights, "550/560" or "830/850", are
    // a tie for the vote to settle as before), and never when the net and the drained readings have equal votes (a 2-2 tie).
    const nets = [...votes.entries()]
      .filter(([value, n]) => n >= 2 && drainedOf(value).length && drainedOf(value).length <= 2 * n && drainedOf(value).length !== n);
    const net = nets.length === 1 ? nets[0] : null;
    if (net) for (const x of drainedOf(net[0])) x.size = { ...x.size, value: net[0] };
  }
  // A length with no count, a count with no length (27.11.2026): in a concept measured in metres, "רדיד אלומיניום ארוך 45 ס"מ 7.5 מטר"
  // states the length of a roll and no number of rolls, while five other names of the barcode say "זוג". When the bare counts of
  // the names all say one number of 2 or more, stated by at least two names, a length read as one roll is that many rolls.
  if (hint.unitHint === 'm') {
    const counts = [...new Set(parsed.filter((x) => x.size.unit === 'unit' && !x.size.perPack && x.size.count >= 2).map((x) => x.size.count))];
    const stated = parsed.filter((x) => x.size.unit === 'unit' && !x.size.perPack && x.size.count >= 2).length;
    if (counts.length === 1 && stated >= 2) for (const x of parsed) if (x.size.unit === 'm' && x.size.count === 1) x.size = { ...x.size, count: counts[0] };
  }
  // A count stated in a name beats a per-piece weight (27.11.2026, receipt audit #843): in a concept counted in pieces a
  // chain that writes only "2ג" (the weight of one bag) beside names that all say "25 יחידות" / "25 שקיקים" is the 25-bag
  // box, not a 2 g pack - the weight stays as the piece measure ({ value: 2, unit: 'g', count: 25 }). Only when the names
  // that count agree on one number of 10 or more, only a lone reading of 3 g or less (the same bound as "25 שקיקים * 1.5 גרם"
  // in parseSize), and never in a concept sold by weight or volume. No name states a count -> nothing is added.
  if (hint.unitHint === 'unit') {
    const stated = new Set(parsed.filter((x) => x.size.unit === 'unit' && !x.size.perPack && x.size.count >= 10).map((x) => x.size.count));
    if (stated.size === 1) {
      const [n] = stated;
      for (const x of parsed) if (x.size.unit === 'g' && x.size.count === 1 && x.size.value <= 3) x.size = { ...x.size, count: n };
    }
  }
  const byTotal = new Map();
  for (const { n, size } of parsed) {
    const entry = byTotal.get(totalKey(size)) ?? { votes: 0, longest: 0, spellings: new Map() };
    entry.votes++;
    entry.longest = Math.max(entry.longest, n.length);
    const spelling = `${size.value}|${size.count}|${size.perPack ?? ''}`;
    const s = entry.spellings.get(spelling) ?? { size, count: 0, longest: 0 };
    s.count++; s.longest = Math.max(s.longest, n.length);
    entry.spellings.set(spelling, s);
    byTotal.set(totalKey(size), entry);
  }
  if (!byTotal.size) return null;
  // A bare count ("שישיית קוקה קולה" -> 6 units) says how many, not how much: when some name gives a weight or a
  // volume, the count stops competing with it and backs the measured reading with the same pack count instead -
  // otherwise three chains writing "שישייה" outvote two writing "6 * 1.5 ליטר", and a 9 L pack prices as 6 units.
  // The same holds against a name that says what each pack holds in pieces (20.11): "חמישייה" backs "5*100 יח".
  const isBare = (e) => [...e.spellings.values()].every((s) => s.size.unit === 'unit' && !s.size.perPack);
  const measured = [...byTotal.entries()].filter(([, e]) => !isBare(e));
  if (measured.length) {
    for (const [k, e] of [...byTotal.entries()].filter(([, entry]) => isBare(entry))) {
      const count = [...e.spellings.values()][0].size.count;
      // The count backs the total and, in a concept counted in pieces, on a tie inside it the spelling that has that
      // pack count: "4 יח" beside "4*100מ" and another chain's "400מ"ל" is a four-pack of ice creams, and the tie went
      // to the longer name. Only a tie (the spelling most chains use still wins), and only where the concept itself
      // counts pieces, so its bare-count neighbours ("4 יח") stay comparable with it by the pack count; a weighed
      // concept keeps the one total its neighbours are sized by.
      for (const [, m] of measured) {
        const same = [...m.spellings.values()].filter((s) => s.size.count === count);
        if (!same.length) continue;
        m.votes += e.votes;
        if (hint.unitHint === 'unit') for (const s of same) s.backed = true;
      }
      byTotal.delete(k);
    }
  }
  const shown = shownName ? parseSize(shownName, hint) : null;
  const shownKey = shown ? totalKey(shown) : null;
  // No majority, no size (Naor 9.12.2026, "כן, גודל ריק"): when the readings with the most votes are measured in one unit
  // and stand more than 15% apart ("215 גרם" at two chains, "340 גרם" at two others), which of them is the pack is not
  // known - the shown name and the longest name settled it, right as often as wrong (143 of 292 ties took the older
  // chain record). The names then give no size (`info.tie`); the chains' fields and a reviewed size may still give one,
  // a bare number at the end of a name may not. Readings within 15%, a count of pieces and "88 גרם" / "88 מ"ל" are no tie.
  {
    const top = Math.max(...[...byTotal.values()].map((e) => e.votes));
    const tied = [...byTotal.entries()].filter(([, e]) => e.votes === top).map(([k]) => { const [t, unit] = k.split('|'); return { t: Number(t), unit }; });
    const measuredTie = tied.length >= 2 && tied.every((x) => x.unit === tied[0].unit && x.unit !== 'unit' && x.t > 0);
    if (measuredTie && Math.max(...tied.map((x) => x.t)) / Math.min(...tied.map((x) => x.t)) > SIZE_TIE_RATIO) { info.tie = true; return null; }
  }
  const [, win] = [...byTotal.entries()].sort(([ka, a], [kb, b]) => b.votes - a.votes || (kb === shownKey) - (ka === shownKey) || b.longest - a.longest)[0];
  // Inside the winning total: the spelling most names use; among counts of pieces the one that keeps the pack
  // structure ("2*150 יחידות" over "300 יח"); then the longest name.
  const structured = (s) => (s.size.unit === 'unit' && s.size.count > 1 && s.size.perPack > 1 ? 1 : 0);
  return [...win.spellings.values()].sort((a, b) => b.count - a.count || !!b.backed - !!a.backed || structured(b) - structured(a) || b.longest - a.longest)[0].size;
};

/** How many chain FAMILIES state the size a product got from its names (27.11.2026): 0 when the size is not from the names. */
export function sizeNameVotes(names, size, hint = {}) {
  if (!size) return 0;
  const total = (z) => (z.perPack ?? z.value) * (z.count || 1);
  return names.filter((n) => { const z = parseSize(n, hint); return z && z.unit === size.unit && Math.abs(total(z) - total(size)) < 1e-6; }).length;
}

/** A decimal point lost in ONE chain's name (27.11.2026, receipt audit #301): Rami Levy writes "48 גרם" on three Labello
 * lip balms that weigh 4.8 g, and every other chain names no size. The number is dropped to unknown (never guessed), or
 * read from another name of the same barcode that states a tenth of it, when all of this holds: the size is a single
 * g/ml reading from one chain family's name; it does not end in 0 (a true 5 g is written 5, a lost point leaves a last
 * digit: 48, never 50 or 1000); the concept has at least three sized products of OTHER brands and it is at least three
 * times the largest of them; and the SAME brand has another product in the concept whose size is within 15% of a tenth of
 * it (Labello's own 4.8 g and 5.2 g sticks) - the evidence that a tenth is what that brand sells. A real 1 kg bag, a 400 ml
 * jar or a 346 g mixed pack is never touched: it ends in 0, or no sibling of its brand is a tenth of it. `info`: id ->
 * { votes, conflicts } from projectProduct. Returns the ids changed, with before -> after, for the warn line and the tests. */
export function dropLostDecimalSizes(products, info = new Map()) {
  const byConcept = new Map();
  for (const p of products) {
    if (!p.conceptId || p.isWeighted || !p.size || p.size.count !== 1 || !(p.size.unit === 'g' || p.size.unit === 'ml') || !(p.size.value > 0)) continue;
    const k = `${p.conceptId}|${p.size.unit}`;
    if (!byConcept.has(k)) byConcept.set(k, []);
    byConcept.get(k).push(p);
  }
  const changed = [];
  for (const members of byConcept.values()) {
    for (const p of members) {
      const v = p.size.value;
      if (p.sizeSource !== 'name' || (info.get(p.id)?.votes ?? 0) !== 1 || !Number.isInteger(v) || v < 10 || v % 10 === 0) continue;
      const peers = members.filter((q) => q !== p && (q.brand ?? null) !== (p.brand ?? null)).map((q) => q.size.value);
      if (peers.length < 3) continue;
      const hi = Math.max(...peers);
      if (!(v >= 3 * hi)) continue;
      if (!members.some((q) => q !== p && (q.brand ?? null) === (p.brand ?? null) && p.brand && Math.abs(q.size.value - v / 10) <= 0.15 * (v / 10))) continue;
      const tenth = (info.get(p.id)?.conflicts ?? []).find((c) => c.size.unit === p.size.unit && c.size.count === 1 && Math.abs(c.size.value * 10 - v) < 1e-6);
      changed.push({ p, id: p.id, name: p.name, before: p.size, after: tenth ? { ...tenth.size } : null });
    }
  }
  // Applied after every product has been judged, so one dropped size is never the evidence for another.
  for (const c of changed) { c.p.size = c.after; if (!c.after) c.p.sizeSource = null; delete c.p; }
  return changed;
}

/** What the build knows about how a product is measured, for what parseSize cannot read from a name alone
 * (20.11.2026). `unitHint` is the concept's own sizeUnit. `bareUnit` is what a number with no unit ("4*140") is
 * taken to be: pieces for a concept counted in pieces outside the food departments (tissues, wipes, bags); in the
 * food departments what it always was - drinks pour, the rest weigh, also for a pack of rolls or ice creams that
 * its concept counts in pieces; and nothing at all for a product with no measured concept in cleaning, household,
 * baby, pharmacy, pets or כללי, where a bare multiplication is no size rather than invented grams. */
const NO_BARE_UNIT_CATEGORIES = new Set(['ניקיון וטואלטיקה', 'תינוקות', 'בעלי חיים', 'בית וכלים', 'טיפוח ויופי', 'פארם ותוספים', 'כללי']);
export function sizeHint(conceptId, category, list = defaultConcepts()) {
  const unit = conceptId ? conceptById(conceptId, list)?.sizeUnit : null;
  const unitHint = unit === 'g' || unit === 'ml' || unit === 'unit' || unit === 'm' ? unit : null;
  // A cut count word ("100 יחי", "24 י") is not read on a weighed or poured product, nor on make-up that is not
  // counted in pieces: "אייליינר גל עמיד - 86 י" and "שפתון 51 יחי" end in a shade number.
  const cuts = unitHint === 'unit' || unitHint === 'm' || (unitHint === null && category !== 'טיפוח ויופי');
  if (unitHint === 'g' || unitHint === 'ml') return { unitHint, bareUnit: unitHint, cuts };
  // A non-food concept counted in pieces: a count the name states is the size, a litre or gram figure beside it is one
  // piece's (3.12.2026, main: "שקיות אשפה 50 ליטר 20 יח'" is 20 bags; size.js parseSize `countFirst`).
  const countFirst = unitHint === 'unit' && !!category && !FOOD_CATEGORIES.has(category);
  if (!category || NO_BARE_UNIT_CATEGORIES.has(category)) return { unitHint, bareUnit: unitHint, cuts, ...(countFirst ? { countFirst } : {}) };
  return { unitHint, bareUnit: category === 'משקאות' ? 'ml' : 'g', cuts, ...(countFirst ? { countFirst } : {}) };
}

/** Size fallback (10.10.2026) when no chain NAME yields one: the chains' own price-file fields
 * (Quantity/UnitOfMeasure/UnitQty, config/size-units.json), only ever called on a barcode whose
 * FINAL isWeighted is false (the caller's job - see projectProduct) since a weighed product never
 * gets a size from these fields (owner hard rule). `chainFields` is `g.chainFields`
 * (groupItemsByGtin): already excludes any row a chain itself marked weighted, whatever the
 * product's eventual majority says. One vote per chain FAMILY, like familyVotes for names -
 * siblings share one storefront feed and must not inflate a single source's weight threefold. */
const pickSizeFromChainFields = (chainFields, config = sizeUnitsConfig()) => {
  const seenFamilies = new Set();
  const candidates = [];
  for (const cf of chainFields) {
    const head = familyHead(cf.chain);
    if (seenFamilies.has(head)) continue;
    seenFamilies.add(head);
    const table = sizeUnitsTableForChain(cf.chain, config);
    const size = table ? sizeFromChainFields(cf, table) : null;
    if (size) candidates.push({ size, weight: config.chainReliability[cf.chain] ?? 0 });
  }
  return resolveChainFieldSize(candidates);
};

/** The chain-field size (pickSizeFromChainFields) with the number of chain FAMILIES whose own fields state the same total
 * (within 5%; grams and millilitres read as one measure, as the chains mix them on the same pack). */
const chainFieldConsensus = (chainFields, config = sizeUnitsConfig()) => {
  const size = pickSizeFromChainFields(chainFields, config);
  if (!size) return null;
  const total = size.value * (size.count || 1);
  const measure = (u) => (u === 'g' || u === 'ml' ? 'gml' : u);
  const families = new Set();
  for (const cf of chainFields) {
    const table = sizeUnitsTableForChain(cf.chain, config);
    const own = table ? sizeFromChainFields(cf, table) : null;
    if (!own || measure(own.unit) !== measure(size.unit)) continue;
    const t = own.value * (own.count || 1);
    if (Math.abs(t - total) / Math.max(t, total) <= 0.05) families.add(familyHead(cf.chain));
  }
  return { size, families: families.size };
};

/**
 * A size read from the names, checked against the total the chains' own price-file fields agree on (3.12.2026, products
 * survey: 61 products more than six times from their concept's price per gram). Only when two or more chain families
 * state that total, and only for grams or millilitres on both sides. Returns null when the two agree (within 25%) or
 * cannot be compared, else `{ size, kind }`:
 *   'total-as-each' - a pack word or count multiplied a figure that was already the whole pack ("לקקן עשיריה 120 גרם",
 *                     "טורטייה שמינייה 320 גרם", "פיתות שמינייה 800 גר"): the fields state the figure itself.
 *   'missing-count' - one portion's figure and no count ("המבורגר 100גר 15 יח", "4* דל מונטה 240 מ"ל"): the fields
 *                     state a whole multiple of it, 2 to 24, and one of the `names` states that number (a protein
 *                     yogurt's "20 גרם חלבון" against a 200 g cup is not ten portions).
 *   'contradicted'  - three times or more apart any other way (a protein weight, "4 מ"ל" for a 4 x 330 ml pack,
 *                     "A2.5 גר" for an 800 g tin): the chains' total is the size - unless one of the barcode's own promotion
 *                     texts (`promos`, any promotion of the barcode: it repeats the figure, never supplies one) states the name's total with a unit: "תרסיס מסיר אבנית
 *                     750" against fields of 75 (centilitres) and a promotion "תרסיס לניקוי טאץ 750מ"ל" is 750 ml (backend,
 *                     6.12.2026). A deal text counts here: it repeats the figure the name already gives, it does not supply one.
 */
export function reconcileWithChainFields(nameSize, fields, { minFamilies = 2, names = [], promos = [] } = {}) {
  if (!nameSize || !fields || fields.families < minFamilies) return null;
  const gml = (u) => u === 'g' || u === 'ml';
  const f = fields.size;
  if (!gml(nameSize.unit) || !gml(f.unit)) return null;
  const count = nameSize.count || 1;
  const nt = nameSize.value * count;
  const ft = f.value * (f.count || 1);
  if (!(nt > 0) || !(ft > 0)) return null;
  const off = (a, b) => Math.abs(a - b) / Math.max(a, b);
  if (off(nt, ft) <= 0.25) return null;
  if (count > 1 && off(nameSize.value, ft) <= 0.1) {
    return { kind: 'total-as-each', size: { value: Math.round((nameSize.value / count) * 100) / 100, unit: nameSize.unit, count } };
  }
  if (count === 1) {
    const k = ft / nameSize.value;
    const n = Math.round(k);
    if (n >= 2 && n <= 24 && Math.abs(k - n) / k <= 0.03 && statesCount(names, n)) return { kind: 'missing-count', size: { value: nameSize.value, unit: nameSize.unit, count: n } };
  }
  if (Math.max(nt, ft) / Math.min(nt, ft) >= 3) {
    const confirmed = promos.some((t) => { const z = parseSize(String(t ?? '')); return z && gml(z.unit) && off(z.value * (z.count || 1), nt) <= 0.05; });
    return confirmed ? null : { kind: 'contradicted', size: { value: ft, unit: nameSize.unit, count: 1 } };
  }
  return null;
}

/** Whether a name states `n` as a count: the number on its own ("15 יח", "5/55גר", "(4)", "מארז12יח") - not the figure of a
 * weight or volume ("12 גרם") - or a pack word for it ("רביעיית"). */
function statesCount(names, n) {
  const own = new RegExp(String.raw`(?<![\d.,])${n}(?![\d.,])(?!\s*(?:גרם|גר|ג['"׳]|ג(?![א-ת])|ק"ג|קג|מ"ל|מל|ליטר|ל(?![א-ת])|%))`, 'u');
  return names.some((t) => own.test(String(t)) || packWordCount(t) === n);
}

/** conceptId (docs/CONCEPTS.md §3), also from every name across chains: the concept the majority of
 * the (non-null) per-name assignConcept results agree on; all-null -> null.
 *
 * Truncated names do not get a vote when a fuller one exists. Half the chains cut the name to ~20 characters,
 * and what the cut removes is exactly the part that says what the product is: "גלילי וופל במילוי קרם בטעם
 * אגוז" is a wafer, but five chains publish it as "רולים אגוז עלמה 100" - the filling is gone, the nut looks
 * like the product, and a plain majority hands the barcode to the walnut concept, which then offers it as a
 * substitute for walnuts. A name that is a prefix of a longer name for the same barcode is the same name with
 * its tail cut off, so it is dropped before the vote (and all of them are kept if that would leave none).
 *
 * The remaining names are not equally informative either. A name that spells out a filling, a flavour or a
 * scent states a fact about the product; a name that omits it is merely silent, not disagreeing. So a name
 * carrying such a marker (hasFlavourMarker, from the same list the matcher strips by) votes with the weight
 * of five plain ones - enough that one full name beats the truncations of a whole aisle, while a single
 * mis-worded name still cannot outvote a large, consistent majority. Five is where the outcome stops moving:
 * every higher weight gives the same catalog. */
const FLAVOUR_NAME_WEIGHT = 5;
/**
 * `named` is `g.named` (docs/CONCEPTS.md §1): `{ chain, name, brand }` per chain row, carrying the raw
 * manufacturer alongside the name it was published with so stripManufacturer can remove it before the
 * concept vote - "סולת בשקית טחנת קמח דגן" must not lose to flour-white because its mill's name happens
 * to contain the word קמח (Naor, 11.10). The truncation filter below still runs on the untouched NAME
 * (stripping first would make two different manufacturers' names collide into one shorter string and
 * confuse "is this a prefix of that one"), and only the survivors are stripped and voted.
 */
/**
 * Fresh and frozen are two products (Naor, 28.9), and which one a BARCODE is, is a fact about the barcode, not
 * about one chain's wording of it. A chain that writes "פילה סלמון קפוא תנו" and three that write "דגי תנובה
 * פילה סלמון" are selling the same frozen fillet; read name by name, the barcode came out frozen at the first
 * and fresh at the other three, and the frozen fillet was the cheapest row of the FRESH per-kilo card there
 * (receipt audit 20.11, 7290000659312). So the state word of any chain's name counts for the whole barcode.
 *
 * A state pair is a concept and its `<id>-frozen` twin (scripts/frozen-twins.mjs writes them; salmon /
 * salmon-frozen is the hand-written pair of the same shape). Evidence is only ever a state WORD, read from the
 * name after the manufacturer is stripped: type-words.json `frozenTwins.word` for frozen, its `fresh` list
 * (טרי) for fresh. Never the manufacturer or the brand line, never a price, and a name with no state word says
 * nothing - an unmarked barcode stays exactly where its names put it. A name counts only when it is itself a
 * product of some state pair (its own concept has a twin), so a chain that reuses the barcode for a frozen pizza
 * cannot freeze a chicken breast. Names that state both (one chain טרי, another קפוא) settle nothing and the
 * vote stands.
 */
const statePairsCache = new WeakMap();
const statePairs = (list) => {
  let pairs = statePairsCache.get(list);
  if (!pairs) {
    const ids = new Set(list.map((c) => c.id));
    pairs = new Map(); // id -> { fresh, frozen } for both members of a pair
    for (const id of ids) if (ids.has(`${id}-frozen`)) { const pair = { fresh: id, frozen: `${id}-frozen` }; pairs.set(pair.fresh, pair); pairs.set(pair.frozen, pair); }
    statePairsCache.set(list, pairs);
  }
  return pairs;
};
let stateWordsCached = null;
const stateWords = () => {
  if (!stateWordsCached) {
    const raw = JSON.parse(readFileSync(path.join(CONCEPTS_DIR, TYPE_WORDS_FILE), 'utf8'));
    stateWordsCached = {
      frozen: raw.frozenTwins?.word ? new RegExp(raw.frozenTwins.word, 'iu') : null,
      fresh: (raw.fresh ?? []).length ? new RegExp(raw.fresh.map((p) => `(?:${p})`).join('|'), 'iu') : null,
    };
  }
  return stateWordsCached;
};
/** 'frozen' | 'fresh' | null for one name (already stripped of its manufacturer); null when it states both or neither. */
const stateOfName = (stripped) => {
  const text = normalizeText(stripped ?? '');
  if (!text) return null;
  const { frozen, fresh } = stateWords();
  const isFrozen = Boolean(frozen?.test(text));
  const isFresh = Boolean(fresh?.test(text));
  return isFrozen === isFresh ? null : isFrozen ? 'frozen' : 'fresh';
};
/**
 * The state a barcode's names agree on: `entries` is `[{ stripped, conceptId }]`, one per name. Returns 'frozen'
 * or 'fresh' when at least one name that belongs to a state pair says so and none says the opposite, else null.
 *
 * 22.12.2026 (products, backend's empty meat cells): a name that reads as no concept at all still states the barcode's
 * state when `winner` (the barcode's voted concept) is of a state pair and the name shares a word (no digits, no state
 * word) with a name of the barcode that reads as the winner. Victory's "טחון בקר 1 קג מחפוד קפוא עוף ירושלים" is no
 * concept (the maker's "עוף" trips the beef guard), so its "קפוא" was never read and the barcode stayed fresh beef-ground
 * at every chain. A name with a concept of its own outside the pairs still says nothing, and so does an unread name that
 * shares no word with the winner's names (a chain reusing the barcode for a frozen pizza cannot freeze a chicken breast).
 */
const statedState = (entries, list, winner = null) => {
  const pairs = statePairs(list);
  const { frozen, fresh } = stateWords();
  const wordsOf = (n) => normalizeText(n ?? '').split(/\s+/).filter((w) => w.length > 1 && !/\d/.test(w) && !frozen?.test(w) && !fresh?.test(w));
  const pair = winner ? pairs.get(winner) : null;
  const winnerWords = pair ? new Set(entries.filter((e) => e.conceptId === pair.fresh || e.conceptId === pair.frozen).flatMap((e) => wordsOf(e.stripped))) : new Set();
  const seen = new Set();
  for (const { stripped, conceptId } of entries) {
    if (!conceptId && !wordsOf(stripped).some((w) => winnerWords.has(w))) continue;
    if (conceptId && !pairs.has(conceptId)) continue;
    const state = stateOfName(stripped);
    if (state) seen.add(state);
  }
  return seen.size === 1 ? [...seen][0] : null;
};
/** `conceptId` moved to the side of its state pair that `state` names; unchanged when it has no pair or no state. */
export const conceptInState = (conceptId, state, list = defaultConcepts()) => {
  const pair = conceptId && state ? statePairs(list).get(conceptId) : null;
  return pair ? pair[state] : conceptId;
};
/**
 * The concept of one weighed catalogue ROW (the tag slimCatalog writes and the row buildConceptProducts prices a
 * card from). It is read from the row's own name, as before, with one exception: a barcoded row whose own name
 * states no state and reads as the FRESH side of a state pair, while its product was voted frozen, is the
 * frozen twin of what its own name says. The barcode is frozen at every chain that sells it, not only at the
 * chain that wrote the word.
 *
 * What the row is stays the row's own reading - a chain that names the barcode "נתחי פילה סלמון" where the
 * product is a whole frozen fillet is tagged as frozen portions, not as the fillet (chains do reuse and misname
 * barcodes, and a row is priced into the card its own name describes). Only the state crosses. It crosses one
 * way: a product is on the frozen side because a name said so (statedState, or the twin's own frozen word),
 * while the fresh side is also where a barcode lands when nobody said anything, so a product's fresh side is
 * never evidence against a row. A row that itself says טרי keeps its own reading too - chains that contradict
 * each other settle nothing. A row with no barcode has no product to follow; a row whose product folded into its
 * card follows that product through `foldedGtin` (the caller adds the folded products to `productConcepts`).
 */
export function rowConcept(item, list = defaultConcepts(), productConcepts = null) {
  const stripped = stripManufacturer(item.name, manufacturerCandidates(item), list);
  // Every row read here is weighed (conceptItemCandidate), so a packed-only kind gives way (weighedForm).
  const own = weighedForm(assignConcept(stripped, list), Boolean(item.isWeighted), list);
  // The row's barcode: its own, or the one it carried until its product folded into the concept card
  // (foldIntoConceptCards keeps it as `foldedGtin`). A folded row is still a row of that barcode, so one chain's
  // "קפוא" still counts at the chains that left the word out (22.11: 7290000652177 was Nile perch frozen at
  // Hatzi Hinam and fresh at Carrefour and Yochananof, on one barcode).
  const barcode = item.gtin ?? item.foldedGtin ?? null;
  if (!own || !barcode || !productConcepts) return own;
  const pairs = statePairs(list);
  const ownPair = pairs.get(own);
  const votedPair = pairs.get(productConcepts.get(barcode));
  if (!ownPair || !votedPair || own !== ownPair.fresh || productConcepts.get(barcode) !== votedPair.frozen) return own;
  return stateOfName(stripped) === 'fresh' ? own : ownPair.frozen;
}

/**
 * A kind that only a PACK can be (receipt audit 26.11, X176). Some concepts are a form the factory gives the
 * product: yellow-cheese-sliced is the cheese sliced and sealed in a 200 g pack. At the deli counter slicing is a
 * service - Shufersal's "עמק 28% פרוס כ 400ג א" is the same Emek 28% as the block next to it, sold by the kilo at
 * the same 52.85 - and the packed kind's members are all packed everywhere else, so a weighed product filed
 * there is offered at no other chain (form-of-sale). Such a concept names, in its own JSON, the concept its
 * weighed products are (`"weighedAs": "yellow-cheese-block"`): a weighed product or weighed row that reads as
 * it is that concept instead, whatever its name says about slicing. A packed product keeps the kind its names
 * state. `isWeighted` is the product fact (the chains' majority, projectProduct); nothing is read from the id.
 */
export const weighedForm = (conceptId, isWeighted, list = defaultConcepts()) =>
  (conceptId && isWeighted ? conceptById(conceptId, list)?.weighedAs ?? conceptId : conceptId);

/**
 * A GENERIC concept yields to the kind a chain did state (receipt audit 20.11, twin concepts). Some concepts are
 * what a name reads as when the chain left the telling word out: "טחינה 500 גרם" reads as raw tahini and "סבון
 * נוזלי" as a liquid soap of no stated use, while another chain names the same barcode "סלט טחינה 500 גרם" or
 * "סבון גוף". The silent names used to outvote the one that speaks (Tzabar's 400 g tahini salad: 7 names read raw,
 * 5 read salad), so one product line was split over two concepts by which chains happen to sell each pack.
 * Such a concept lists the kinds it yields to in its own JSON (`yieldsTo`, config/concepts): when it wins the
 * vote and at least one name of the barcode reads as one of them, the barcode is that kind - the most voted of
 * them, ties by id. It is one-way and declared per concept: a concept that names a kind of its own never yields,
 * and a concept nobody voted for is never chosen.
 */
export function yieldToStatedKind(winner, counts, list = defaultConcepts(), against = new Map()) {
  const stated = (conceptById(winner, list)?.yieldsTo ?? []).filter((id) => counts.has(id));
  if (!stated.length) return winner;
  // The most voted kind; on equal votes the one fewer names refused (r5-tr-food-membership, 27.11.2026): "חומוס בשקית" names read as
  // ready hummus, 'גרגירי חומוס מושרים ומבושלים מוקפאים' reads as frozen chickpeas and refuses the dry ones, and a tie on
  // votes (frozen 1, dry 1) was settled by the alphabet in favour of the kind that name had just refused.
  const net = (id) => counts.get(id) - (against.get(id) ?? 0);
  return stated.sort((a, b) => counts.get(b) - counts.get(a) || net(b) - net(a) || a.localeCompare(b))[0];
}

/**
 * The vote itself (receipt audit 20.11, pickconcept-vote-rules). Every full name of the barcode is read against
 * the concepts once (readConcepts) and does two things:
 *
 *  - it votes FOR the one concept it reads as (weight 1, or FLAVOUR_NAME_WEIGHT when it spells out a flavour);
 *  - it REFUSES every concept whose positive rules accept the name and whose exclusions (its `none` list, the
 *    fresh/processed guard, the pet and vegan scopes) reject it. That name is not silent about the concept:
 *    "אספרגוס מוחמץ" says the product is not fresh asparagus, "רוטב אגוזי לוז" that it is not loose walnuts,
 *    "מגבונים להסרת איפור" that it is not a baby wipe. A refusal used to count as an abstention, so one chain's
 *    terse name ("רוטב בלגה אגוז", 1 vote) gave the whole barcode the nut concept against two names that ruled it
 *    out. A refusal weighs 1 whatever the name: it is one chain's statement, and the flavour weight exists to
 *    let a full name beat truncations, not to count a flavour phrase five times against a concept. A name whose
 *    positive rules a concept does not accept still says nothing about it either way.
 *
 * Refusals are used twice, and differently.
 *
 *  1. A concept more names refuse than vote for is OUT, whoever refused it (a product without a concept is
 *     still listed; a product in the wrong one is offered as a substitute for it). An even split leaves it in:
 *     the exclusion lists were written by hand, one name at a time, and one refusing name against one voting
 *     name is not proof.
 *  2. Among the concepts still in, a concept is ranked by its votes minus the refusals that come from a RIVAL
 *     READING ON ITS OWN SHELF: a name that votes for another concept of the same department, or a name a
 *     product-wide scope rules out (vegan, pet). That is the case of a kind some names state and others leave
 *     out: three chains write "גבינה צהובה גוש חלב" and three "... פרוסה" - 3:3 on votes, and the alphabet used to
 *     hand it to yellow-cheese-block - but block's own `none` says פרוס, so the sliced names count against it and
 *     it is 3 against 1. A refusal by a name that reads as something from ANOTHER department does not rank
 *     (it still counts for 1.): "נרות חימום שקד" reads as an almond snack and is refused by the tealight concept,
 *     and that is a scent being misread, not a second opinion about what kind of candle it is.
 *
 * A tie is no longer settled by the alphabet. Equal scores go to the concept with more votes (balanced evidence
 * leaves the majority where it was), then to the concept fewer names refuse ("אננס שלם 850 גרם" reads as the
 * fruit and "פרוסות אננס בסירופ קל" as the tin, 1:1 - and the second name is refused by the fresh concept), then
 * away from a general concept that declares it yields to the other (`yieldsTo`), then to the narrower concept
 * when the rules themselves prove one is narrower (conceptRefines, the same proof matchingConcepts uses within
 * one name). Otherwise the names do not say which of the two the barcode is and it gets none, with a warn line
 * (`tied`, printed by the build) so a person can settle it in the concept rules or in verified.json. One product
 * never blocks the publish.
 *
 * Returns { winner, tied, out, counts, stated, against, ballots, read }: `counts` is the FOR weight per concept,
 * `stated` the part of it that belongs to concepts still in (what yieldToStatedKind reads), `against` every refusal per concept (a state pair under its fresh id), `tied` the concepts of an unresolved tie
 * (winner null), `out` the concepts some name read as when none of them is left standing (winner null, no tie),
 * `ballots` one entry per name ({ name, conceptId, refused, weight }), `read` every voting name
 * with its concept (for the state word).
 */
export function conceptVote(named, conceptList = defaultConcepts(), gtin = null) {
  const byName = new Map(); // name -> brand of its first occurrence (ties are inconsequential - one barcode's manufacturer rarely differs by chain)
  for (const { name, brand } of named) {
    if (!name || name.length <= 2) continue;
    if (!byName.has(name)) byName.set(name, brand ?? null);
  }
  const clean = [...byName.keys()];
  const full = clean.filter((n) => !clean.some((other) => other.length > n.length && other.startsWith(n)));
  // A reviewed brand (config/products/brands.json) - see companyLikeReviewedBrand below. Computed once
  // per gtin, not once per name, but only ever OFFERED to a name whose own field is unusable
  // (isUsableManufacturer): it is the fallback for a row that says nothing on its own (Victory's empty
  // ManufacturerName for the flour mill), never a second opinion on a row that already names something -
  // trying it everywhere turned other rows' merely-silent (null) votes into wrong ones once the brand's
  // own leftover word happened to double as some unrelated concept's trigger (a Kinder "הפי היפו" wafer's
  // truncated names, stripped of the brand, read as loose hazelnuts/walnuts).
  const reviewedCompanyBrand = companyLikeReviewedBrand(gtin);
  // Fresh and frozen are voted as ONE candidate (a state pair, see statePairs above): which side the barcode is on
  // is the state question, settled after the vote by the state words of all its names, so "פילה סלמון קפוא" and
  // "פילה סלמון" are two votes for salmon and the first is not a refusal of the second.
  const pairs = statePairs(conceptList);
  const unit = (id) => pairs.get(id)?.fresh ?? id;
  const counts = new Map(); // FOR, per concept id as read
  const votes = new Map(); // FOR, per unit
  const against = new Map(); // every refusal, per unit
  const rivalled = new Map(); // the refusals that rank (see 2. above), per unit
  const read = []; // every voting name, with its own concept or null, for the state word (statedState)
  const ballots = [];
  const texts = []; // every full name, stripped and normalized, with the concept it reads as, for the product-level veto below
  for (const n of (full.length ? full : clean)) {
    const ownBrand = byName.get(n);
    const candidates = isUsableManufacturer(ownBrand) ? [ownBrand] : [ownBrand, reviewedCompanyBrand, trailingKnownMaker(n)];
    const stripped = stripManufacturer(n, candidates, conceptList);
    const { hits, refused, scoped } = readConcepts(stripped, conceptList);
    const own = hits.length === 1 ? hits[0] : null;
    texts.push({ text: normalizeText(stripped), own });
    // (a name of no concept is read for the state word only, against the winner's names: statedState, 22.12.2026)
    if (!own) read.push({ stripped, conceptId: null });
    if (!own && !refused.length) continue;
    const weight = hasFlavourMarker(stripped) ? FLAVOUR_NAME_WEIGHT : 1;
    ballots.push({ name: n, conceptId: own?.id ?? null, refused: refused.map((c) => c.id), weight });
    const refusedUnits = new Map(); // unit -> does this refusal rank
    for (const c of refused) {
      if (own && unit(own.id) === unit(c.id)) continue; // its own state twin
      refusedUnits.set(unit(c.id), refusedUnits.get(unit(c.id)) || scoped.includes(c) || Boolean(own && own.category === c.category));
    }
    for (const [id, ranks] of refusedUnits) {
      against.set(id, (against.get(id) ?? 0) + 1);
      if (ranks) rivalled.set(id, (rivalled.get(id) ?? 0) + 1);
    }
    if (!own) continue;
    read.push({ stripped, conceptId: own.id });
    counts.set(own.id, (counts.get(own.id) ?? 0) + weight);
    votes.set(unit(own.id), (votes.get(unit(own.id)) ?? 0) + weight);
  }
  // The side of a state pair the names put the barcode on before any state word is read: the side more of them
  // read as, and the fresh side when they are level (it is also where a barcode nobody describes lands).
  const side = (id) => {
    const pair = pairs.get(id);
    return pair && (counts.get(pair.frozen) ?? 0) > (counts.get(pair.fresh) ?? 0) ? pair.frozen : id;
  };
  const score = (id) => votes.get(id) - (rivalled.get(id) ?? 0);
  // The product-level veto (receipt audit r5, 27.11.2026), declared per concept (`"noneAnyName": true`, like `yieldsTo`): a
  // word the concept's `none` list rules out, found in ANY of the barcode's names, takes the concept out of the vote -
  // also when the name that holds it is one whose positive rules the concept does not accept, which is not a refusal
  // above, as long as that name itself reads as another concept (a rival kind said in the excluded word; a name that reads as nothing says
  // nothing). Rami Levy's "טישו צבעוני שלשיות 3*100" reads as a tissue and holds "טישו", a baby-wipes `none` word, but says no "מגבוני", so it
  // never refused baby wipes and the three chains that wrote "מגבונים שלישיה צבעוני" outvoted it 3:1 (the receipt's
  // tissue was filed as wipes). Opt-in on purpose: applied to every concept (measured over the 19.11 catalogue) it moved
  // 805 products, and the `none` lists of most concepts hold scent, flavour and state words that one chain's name may
  // carry without the barcode being something else (M&M to chocolate bars, frozen mince to nothing, a tealight
  // candle to almonds). A concept declares it only when its exclusions are identity words of rival products.
  const vetoed = new Set();
  for (const id of counts.keys()) {
    const c = conceptById(id, conceptList);
    if (c?.noneAnyName && c._none?.length && texts.some(({ text, own }) => own && unit(own.id) !== unit(id) && c._none.some((re) => re.test(text)))) vetoed.add(unit(id));
  }
  const standing = [...votes.keys()].filter((id) => !vetoed.has(id) && votes.get(id) >= (against.get(id) ?? 0)).sort((a, b) => score(b) - score(a) || a.localeCompare(b));
  // `stated`: the votes of the concepts still in - what a general winner may yield to (yieldToStatedKind).
  const stated = new Map([...counts].filter(([id]) => standing.includes(unit(id))));
  const base = { counts, stated, against, read, ballots, reviewedCompanyBrand, tied: [], out: [] };
  // Nothing stands: every concept a name read as is refused by more names than read as it (`out`, as read).
  if (!standing.length) return { ...base, winner: null, out: [...counts.keys()] };
  // Equal scores. In order: the concept more names vote for (when the evidence is balanced the majority keeps
  // it: "נקניק קורנדביף" from two chains does not take a barcode four chains call קורנדביף); the concept fewer
  // names refuse; a general concept gives way to a kind it declares it yields to (yieldToStatedKind's rule, here
  // between equals); the provably narrower one.
  let top = standing.filter((id) => score(id) === score(standing[0]));
  const most = Math.max(...top.map((id) => votes.get(id)));
  top = top.filter((id) => votes.get(id) === most);
  const fewest = Math.min(...top.map((id) => against.get(id) ?? 0));
  top = top.filter((id) => (against.get(id) ?? 0) === fewest);
  if (top.length > 1) {
    const kept = top.filter((id) => !(conceptById(id, conceptList)?.yieldsTo ?? []).some((other) => top.includes(other)));
    if (kept.length) top = kept;
  }
  if (top.length === 1) return { ...base, winner: side(top[0]) };
  const narrowest = top.filter((id) => top.every((other) => other === id || conceptRefines(id, other, conceptList)));
  if (narrowest.length === 1) return { ...base, winner: side(narrowest[0]) };
  return { ...base, winner: null, tied: top };
}

/**
 * The vote's winner is rejected by TYPED names (main session 20.12.2026, after the per-chain vote A/B: the vote stays as it
 * is, and these are listed every build for the concept rules to settle). A typed name is a ballot that reads as a concept
 * other than the winner and whose refusals include the winner. Chains behind a ballot: the distinct chains (an ":online"
 * row is its chain) with a row whose name is that ballot's name or a prefix of it - identical and cut names are one ballot
 * in the vote, but each was published by a chain. `majority`: the typed names come from at least as many chains as the
 * winner's ("typed-majority-lost"); otherwise "typed-minority-lost". Pure; null when no typed name rejects the winner.
 * Never changes a concept.
 */
export function typedRejection(named, vote) {
  const winner = vote?.winner;
  if (!winner) return null;
  const typed = (vote.ballots ?? []).filter((b) => b.conceptId && b.conceptId !== winner && b.refused.includes(winner));
  if (!typed.length) return null;
  const chainsOf = (ballotName) => named.filter((x) => x.name && ballotName.startsWith(x.name)).map((x) => String(x.chain ?? '').split(':')[0]);
  const typedChains = [...new Set(typed.flatMap((b) => chainsOf(b.name)))].sort();
  const winnerChains = [...new Set((vote.ballots ?? []).filter((b) => b.conceptId === winner).flatMap((b) => chainsOf(b.name)))].sort();
  return { winner, rejecting: [...new Set(typed.map((b) => b.conceptId))].sort(), winnerChains, typedChains, majority: typedChains.length >= winnerChains.length };
}
/** gtin -> typedRejection(...) of the last buildProducts run, filled by pickConcept. */
const conceptVoteRejected = new Map();

/** Barcodes whose names tied between concepts in the last buildProducts run (conceptVote): gtin -> concept ids.
 *  Filled by pickConcept, reset by buildProducts, printed by the CLI as one warn line. Never fatal. */
const conceptVoteTies = new Map();

/** `reviewedNames`: names a person wrote for this barcode (the verified record's `name`). They never vote for
 *  a concept; they are read for the state word only, like one more chain's name. */
const pickConcept = (named, conceptList, gtin, reviewedNames = [], undecided = null) => {
  const vote = conceptVote(named, conceptList, gtin);
  const { winner: voted, tied, out, stated, against, read, reviewedCompanyBrand } = vote;
  if (tied.length && gtin) conceptVoteTies.set(gtin, tied);
  const rej = gtin ? typedRejection(named, vote) : null;
  const keepRejection = () => { if (rej) conceptVoteRejected.set(gtin, rej); };
  if (undecided) { undecided.tied = tied; undecided.out = out; }
  if (!voted) { keepRejection(); return null; }
  const winner = yieldToStatedKind(voted, stated, conceptList, against);
  if (!statePairs(conceptList).has(winner)) { keepRejection(); return winner; }
  for (const n of reviewedNames) {
    if (!n || n.length <= 2) continue;
    const stripped = stripManufacturer(n, [reviewedCompanyBrand], conceptList);
    read.push({ stripped, conceptId: assignConcept(stripped, conceptList) });
  }
  const state = statedState(read, conceptList, winner);
  // A fresh name "rejecting" its own frozen twin (or the reverse) is not a disagreement about what the product is:
  // the pair is one candidate and the state word settles the side after the vote (products session, 23.12.2026:
  // about 30 of 49 typed-majority-lost items were chicken-drumstick vs chicken-drumstick-frozen and the like, every
  // one already published on the side its state word chose). Marked here, dropped where the product's final concept is
  // known (report.typedRejections in buildProducts): a product a later step left with no concept stays listed.
  const pair = statePairs(conceptList).get(winner);
  if (rej && state && [vote.winner, ...rej.rejecting].every((c) => statePairs(conceptList).get(c) === pair)) rej.settledPair = pair;
  keepRejection();
  return conceptInState(winner, state, conceptList);
};

/**
 * The department of a barcode the vote left without a concept (receipt audit 22.11, review of the vote).
 * categorize() with no concept guesses the department from keywords in ONE name, and for these barcodes the
 * guess threw away what the vote did establish: "גבינה צפתית במים 5%" (tzfat / maasdam tie, both dairy) went to
 * משקאות on the word מים, a chocolate gift bag to ניקיון וטואלטיקה on שקית, a cava to שימורים. The names did not
 * agree on the concept; most of the time they agree on the shelf.
 *
 *  - A TIE. Each tied concept is asked where it would put the product (categorize with that concept, so a
 *    reviewed label and the concept-rejection rules apply as usual). One answer: that department - every
 *    reading of the names puts it there. Several answers: the keyword guess stands only when it is one of
 *    them (two independent readings agree); otherwise the department is unknown, and unknown is כללי.
 *  - OUT (every concept a name read as is refused by more names than read as it). The refused concept's
 *    department is not evidence - "לינדט אקסלנס" is not on the hair-dye shelf - so the keyword guess stands,
 *    unless it and the refused readings disagree on whether the product is food at all ("סלק וואקום שקית":
 *    names read as beet, keywords say cleaning). Then nothing here knows, and it is כללי.
 *
 * `keyword` is the department categorize() gave without a concept. Returns the department to use.
 */
export function shelfWithoutConcept(name, { tied = [], out = [] } = {}, keyword, id = null) {
  if (tied.length) {
    const shelves = new Set(tied.map((conceptId) => categorize(name, conceptId, id)));
    if (shelves.size === 1) return [...shelves][0];
    return shelves.has(keyword) ? keyword : 'כללי';
  }
  if (out.length && keyword !== 'כללי') {
    const shelves = out.map((conceptId) => categorize(name, conceptId, id));
    if (shelves.some((shelf) => shelf !== 'כללי' && FOOD_CATEGORIES.has(shelf) !== FOOD_CATEGORIES.has(keyword))) return 'כללי';
  }
  return keyword;
}

/** config/products/aliases.json (docs/ALIASES.md): reviewed GTIN aliases - barcodes a human confirmed are
 *  the same product sold under two codes (typically a packaging change), so the build should merge their
 *  prices into one product instead of showing them as two separate "missing at this chain" lines. Never
 *  derived automatically; candidates for review come from scripts/alias-candidates.mjs. A missing or empty
 *  file reads as no aliases, same tolerance as loadSalIsraelGtins above. */
const ALIASES_PATH = path.join(ROOT, 'config', 'products', 'aliases.json');

/** A barcode-looking value: the same shape build-products treats as a gtin everywhere else
 *  (src/catalog/priceXml.js isGtin - 8/12-14 digits, or an 11-digit UPC-A whose check digit validates
 *  once zero-padded). Reused here so an alias config can never point at something that was never a gtin
 *  to begin with. */
const looksLikeBarcode = (s) => isGtin(s);

/** Throws on a malformed alias list; never auto-corrects (a bad entry must stop the build loudly rather
 *  than silently merge, or fail to merge, the wrong products). Checks, in order: both sides look like a
 *  barcode, alias != canonical, no alias repeated, and no chain of aliases - an alias's canonical is never
 *  itself used as an alias elsewhere, which would mean a chain of two merges instead of one. Returns
 *  `aliases` unchanged so it can be used inline. */
export function validateGtinAliases(aliases) {
  const seenAlias = new Set();
  const aliasCodes = new Set(aliases.map((a) => a.alias));
  for (const { alias, canonical } of aliases) {
    if (!looksLikeBarcode(alias) || !looksLikeBarcode(canonical)) {
      throw new Error(`gtin alias ${alias} -> ${canonical}: both alias and canonical must look like a barcode`);
    }
    if (alias === canonical) throw new Error(`gtin alias ${alias}: alias cannot equal its own canonical`);
    if (seenAlias.has(alias)) throw new Error(`gtin alias ${alias}: used twice`);
    seenAlias.add(alias);
    if (aliasCodes.has(canonical)) {
      throw new Error(`gtin alias ${alias} -> ${canonical}: ${canonical} is itself an alias elsewhere - aliases may not chain`);
    }
  }
  return aliases;
}

const BRANDS_PATH = path.join(ROOT, 'config', 'products', 'brands.json');
/** Reviewed consumer brand per barcode (config/products/brands.json): wins over the chains' brand field, which names
 *  the distributor. Tolerant of a missing file, like the aliases. */
export function loadReviewedBrands(filePath = BRANDS_PATH) {
  if (!existsSync(filePath)) return new Map();
  const j = JSON.parse(readFileSync(filePath, 'utf8'));
  return new Map(Object.entries(j.brands ?? {}).filter(([g, v]) => /^\d{8,14}$/.test(g) && v?.brand).map(([g, v]) => [g, v.brand]));
}
const BRAND_FROM_NAME_PATH = path.join(ROOT, 'config', 'products', 'brand-from-name.json');
/** Brand names that are also an everyday word (config/products/brand-from-name.json): never read from a name. */
export function loadNotBrandWords(filePath = BRAND_FROM_NAME_PATH) {
  if (!existsSync(filePath)) return [];
  return (JSON.parse(readFileSync(filePath, 'utf8')).notBrands ?? []).filter((w) => typeof w === 'string' && w.trim());
}
let reviewedBrands = null;
const reviewedBrand = (gtin) => (reviewedBrands ??= loadReviewedBrands()).get(gtin) ?? null;

/** The reviewed brand (config/products/brands.json), offered to stripManufacturer as a FALLBACK
 * manufacturer-name candidate only for a row whose OWN field is unusable (empty or a filler like "לא
 * ידוע" - isUsableManufacturer in src/catalog/concepts.js) - never a second opinion on a row that already
 * names something, which is a separate, much riskier idea (see the callers below). Still gated to two or
 * more words ("טחנת קמח דגן", "מחלבות גד"), never a single word ("פרינגלס", "קינדר", "אוראו", "מילקה",
 * "פיטנס", "צ'יריוס") that a snack/pantry concept (config/concepts/snacks.json, pantry.json) still needs
 * intact - though stripManufacturer's own identity/type-signal guards now also catch most single-word
 * brand lines even without this gate, two-word ones ("פררו רושה"/Ferrero Rocher, "הפי היפו"/Happy Hippo)
 * are a mix of real companies and real brand lines that only the "OWN field is unusable" restriction
 * above reliably separates. Naor, 11.10 follow-up: Victory's own ManufacturerName field for the
 * flour-mill barcode is empty, and Yochananof's is the filler "לא ידוע" - the mill's name reaches us only
 * as the reviewed brand (recorded by scripts/brands-import.mjs from the product's own name). */
export const companyLikeReviewedBrand = (gtin) => {
  const b = gtin ? reviewedBrand(gtin) : null;
  return b && b.trim().split(/\s+/).filter(Boolean).length >= 2 ? b : null;
};

/** Both manufacturer-name candidates for one chain's own catalog ITEM (not the merged gtin - see
 * `pickConcept` above for the per-NAME, merged-across-chains equivalent): its own `brand` field
 * (src/catalog/priceXml.js ManufacturerName) alone when usable, else that field plus the reviewed brand
 * for its gtin (gated as above) - the reviewed brand is a fallback for a silent row, not a second
 * candidate alongside one that already says something. */
const manufacturerCandidates = (item) => isUsableManufacturer(item.brand) ? [item.brand] : [item.brand, companyLikeReviewedBrand(item.gtin), trailingKnownMaker(item.name)];

/**
 * A maker written at the END of a name by a chain that leaves ManufacturerName empty (products session, 23.12.2026):
 * Victory writes "טחון בקר 1 קג מחפוד קפוא עוף ירושלים" - the company, עוף ירושלים, after the product - and the word
 * עוף sent ground beef to chicken-ground or to no concept. The company is published as ManufacturerName by other
 * chains, so the candidates are the multi-word ManufacturerName values (legal-form tail removed) that at least two
 * chain families publish; a row with no usable field of its own offers the one its name ends with to stripManufacturer,
 * whose guards (a concept's own identity, a type-word signal, a stripped name that a concept's own `none` refuses)
 * apply as for any maker. One word is never enough: a one-word maker is too often a brand line or a product word.
 * Filled from the chains by setKnownMakers (main and buildProducts); empty until then.
 */
let knownMakers = [];
export function setKnownMakers(chains) {
  const families = new Map(); // normalized maker -> Set(chain family)
  for (const [chainId, { catalog } = {}] of Object.entries(chains ?? {})) {
    for (const item of catalog?.items ?? []) {
      const m = cleanManufacturerName(item.brand);
      if (!m) continue;
      const core = normalizeText(m);
      if (core.split(' ').filter(Boolean).length < 2) continue;
      if (!families.has(core)) families.set(core, new Set());
      families.get(core).add(familyHead(chainId));
    }
  }
  knownMakers = [...families].filter(([, f]) => f.size >= 2).map(([m]) => m).sort((a, b) => b.length - a.length);
  return knownMakers;
}
/** The known maker the name ends with (longest first), or null. */
export const trailingKnownMaker = (name) => {
  const text = normalizeText(name ?? '');
  return knownMakers.find((m) => text.endsWith(` ${m}`)) ?? null;
};

const SIZES_PATH = path.join(ROOT, 'config', 'products', 'sizes.json');
/** Reviewed size per barcode (config/products/sizes.json, scripts/sizes-import.mjs, 10.10.2026): the THIRD
 *  size tier, read only when both pickSize (chain names) and pickSizeFromChainFields (the chains' own
 *  price-file fields) already came up empty for this gtin - never overrides either. Same loading shape
 *  and missing-file tolerance as loadReviewedBrands just above. */
export function loadReviewedSizes(filePath = SIZES_PATH) {
  if (!existsSync(filePath)) return new Map();
  const j = JSON.parse(readFileSync(filePath, 'utf8'));
  // 11.10: an entry may carry `override: true` - a size verified against the pack (web, Opus review) that
  // must replace a wrong name or chain-field reading (רסק תפו"ע 4*113: the chain wrote Quantity 4 = cups).
  return new Map(Object.entries(j.sizes ?? {})
    .filter(([g, v]) => /^\d{8,14}$/.test(g) && v?.size && Number(v.size.value) > 0 && ['g', 'ml', 'unit'].includes(v.size.unit))
    .map(([g, v]) => [g, { size: v.size, override: v.override === true }]));
}
let reviewedSizes = null;
const reviewedSizeEntry = (gtin) => (reviewedSizes ??= loadReviewedSizes()).get(gtin) ?? null;
/** The reviewed size as a plain {value, unit, count} (tests inject either shape). */
const reviewedSize = (gtin) => { const e = reviewedSizeEntry(gtin); return e ? packsOfPieces(e.size ?? e) : null; };
/** A reviewed size counted in pieces is published in the one shape the names produce (src/catalog/size.js, 20.11):
 *  `value` of a count is always 1. A lookup page's "3 packs of 50" was entered as { value: 50, unit: 'unit', count: 3 }
 *  (five entries of 10-11.10); it leaves here as { value: 1, unit: 'unit', count: 3, perPack: 50 }, so it compares
 *  with a bare three-pack the way "3*50 יח" in a name does. A count written as the value alone (count 1) is that
 *  count. g / ml sizes, and anything that is not whole numbers, pass untouched. The config file is not rewritten. */
export function packsOfPieces(size) {
  if (!size || size.unit !== 'unit' || !(size.value > 1) || !Number.isInteger(size.value)) return size;
  const count = size.count ?? 1;
  if (!Number.isInteger(count) || count < 1) return size;
  return count > 1 ? { value: 1, unit: 'unit', count, perPack: size.value } : { value: 1, unit: 'unit', count: size.value };
}
/** Concepts of rules.json `nearest` (a measure the names state that is not the pack size: a cup's volume). */
let nearestIds = null;
export function nearestConceptIds() {
  if (nearestIds) return nearestIds;
  try {
    const j = JSON.parse(readFileSync(path.join(ROOT, 'config', 'substitutes', 'rules.json'), 'utf8'));
    nearestIds = new Set(Object.keys(j.nearest ?? {}).filter((k) => !k.startsWith('_')));
  } catch { nearestIds = new Set(); }
  return nearestIds;
}
const reviewedOverrides = (gtin) => { const e = reviewedSizeEntry(gtin); return !!(e && e.override === true); };
/**
 * Reviewed (web-tier) sizes that the product's own price says are wrong (20.11.2026, receipt audit: "שום גבישי
 * בשקית" carried 1 kg from a lookup page at a shelf price of 4.9 - a tenth of what its concept costs per gram -
 * and so was never offered for the 80 g bag it is). A web size is the only tier no chain wrote, and nothing
 * checked it. For every product sized from the web, its price per gram / millilitre / piece is compared with
 * the median of the products of the same concept whose size a chain's name or fields gave (five or more of
 * them, same unit); further than `ratio` times away either way is reported. A report only - the caller prints
 * a warn line and the build goes on (one product never blocks the publish); the fix is the entry in
 * config/products/sizes.json.
 */
export function implausibleWebSizes(products, { ratio = 6, minPeers = 5 } = {}) {
  const perMeasure = (p) => (p.size && p.basePrice > 0 && p.size.value > 0 ? p.basePrice / (p.size.value * (p.size.count || 1)) : null);
  const peers = new Map(); // conceptId|unit -> per-measure prices of name/chain-sized products
  for (const p of products) {
    if (!p.conceptId || p.isWeighted || !(p.sizeSource === 'name' || p.sizeSource === 'chain')) continue;
    const v = perMeasure(p); if (v === null) continue;
    const k = `${p.conceptId}|${p.size.unit}`;
    (peers.get(k) ?? peers.set(k, []).get(k)).push(v);
  }
  const out = [];
  for (const p of products) {
    if (p.sizeSource !== 'web' || !p.conceptId || p.isWeighted) continue;
    const v = perMeasure(p); const list = peers.get(`${p.conceptId}|${p.size?.unit}`);
    if (v === null || !list || list.length < minPeers) continue;
    const mid = median(list);
    if (v > mid * ratio || v * ratio < mid) out.push({ id: p.id, name: p.name, conceptId: p.conceptId, size: p.size, basePrice: p.basePrice, timesTheConcept: Math.round((v / mid) * 100) / 100 });
  }
  return out;
}

/** The number a name ends in when no unit follows it: "פופקורן אורג500" -> 500, "סוכריות גומי אבטיח 150" -> 150. Two to
 * four digits after a letter or a space, 20 to 3000, a multiple of 5 (a pack's weight or volume is; a shade, a
 * model or a name such as "רמי מרטן 1738" mostly is not), not a year; null otherwise (a percent, a decimal, a unit, a number
 * inside the name). Read only where projectProduct's bare tier allows it. */
export function bareTrailingNumber(name) {
  const m = String(name ?? '').trim().match(/(?:^|[\s\u05d0-\u05ea])(\d{2,4})$/u);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 20 && n <= 3000 && n % 5 === 0 && !(n >= 1990 && n <= 2099) ? n : null;
}

/** Sizes the bare tier read (sizeInfo .bare) that the product's own price does not bear out: its price per gram or
 * millilitre against the median of the same concept's products sized by a chain's name or fields (`minPeers` or
 * more, same unit). Further than `ratio` times either way, or too few peers to tell, and the size goes (a shade or
 * a slice count read as grams: "גבינת גאודה פרוסה 40" at 15.90). */
/**
 * A pack word beside a weight or a volume ("לחם פרנה רביעייה 550 גרם", "שישיית 330 מ"ל") is read as that many pieces of
 * the figure. For drinks it mostly is; for bread and snacks the figure is often the whole pack - the frena 4-pack is
 * 550 g, not 2.2 kg (QA's stand-in audit, 6.12.2026). Where the chains' fields do not settle it (reconcileWithChainFields),
 * the product's own price does: when the per-piece reading puts its price per measure `ratio` times or more off its
 * concept's median and the whole-pack reading lands within `near` of it, the figure is the pack's total (a six-pack of
 * 1.5 L water is far cheaper a litre than one bottle, but read as 1.5 L in all it would be far dearer: it stays six bottles) - kept as the same count of
 * pieces of figure / count. Returns the products changed (their size is changed in place). Needs `minPeers` peers sized
 * by a name or by chain fields.
 */
export function packWordTotals(products, { ratio = 3, near = 1.5, minPeers = 5 } = {}) {
  const perMeasure = (p, size) => p.basePrice / (size.value * (size.count || 1));
  const peers = new Map();
  for (const p of products) {
    if (!p.conceptId || p.isWeighted || !p.size || !(p.basePrice > 0) || !(p.sizeSource === 'name' || p.sizeSource === 'chain')) continue;
    if (p.size.unit !== 'g' && p.size.unit !== 'ml') continue;
    const k = `${p.conceptId}|${p.size.unit}`;
    (peers.get(k) ?? peers.set(k, []).get(k)).push(perMeasure(p, p.size));
  }
  const changed = [];
  for (const p of products) {
    const z = p.size;
    // (grams in a food department only: a drinks multipack is per bottle - a six-pack of water is far cheaper a litre than
    // one bottle and still six bottles - and outside food a pack's price says too little)
    if (!z || p.isWeighted || p.sizeSource !== 'name' || !(p.basePrice > 0) || !(z.count > 1) || z.unit !== 'g' || !FOOD_CATEGORIES.has(p.category)) continue;
    if (packWordCount(p.name) !== z.count || /\d\s*[*xX×]\s*\d/.test(p.name)) continue;
    const list = peers.get(`${p.conceptId}|${z.unit}`);
    if (!list || list.length < minPeers) continue;
    const mid = median(list);
    const off = (v) => Math.max(v / mid, mid / v);
    const asPieces = perMeasure(p, z);
    const asTotal = p.basePrice / z.value;
    if (off(asPieces) >= ratio && off(asTotal) <= near) {
      const before = { ...z };
      p.size = { value: Math.round((z.value / z.count) * 100) / 100, unit: z.unit, count: z.count };
      changed.push({ id: p.id, name: p.name, before, after: p.size });
    }
  }
  return changed;
}

export function implausibleBareSizes(products, info, { ratio = 3, minPeers = 5 } = {}) {
  const perMeasure = (p) => (p.size && p.basePrice > 0 && p.size.value > 0 ? p.basePrice / (p.size.value * (p.size.count || 1)) : null);
  const peers = new Map();
  for (const p of products) {
    if (!p.conceptId || p.isWeighted || info.get(p.id)?.bare || !(p.sizeSource === 'name' || p.sizeSource === 'chain')) continue;
    const v = perMeasure(p); if (v === null) continue;
    const k = `${p.conceptId}|${p.size.unit}`;
    (peers.get(k) ?? peers.set(k, []).get(k)).push(v);
  }
  const dropped = new Set(); const kept = [];
  for (const p of products) {
    if (!info.get(p.id)?.bare || !p.size) continue;
    const v = perMeasure(p); const list = peers.get(`${p.conceptId}|${p.size.unit}`);
    const mid = list && list.length >= minPeers ? median(list) : null;
    if (v === null || mid === null || v > mid * ratio || v * ratio < mid) dropped.add(p.id);
    else kept.push({ id: p.id, name: p.name, size: p.size, timesTheConcept: Math.round((v / mid) * 100) / 100 });
  }
  return { dropped, kept };
}

/** Test-only cache reset (mirrors src/catalog/verified.js's resetVerified), so test/buildProducts.test.js
 *  can inject a reviewed size for a made-up gtin without writing to the real config file. */
export function resetReviewedSizes(map = null) { reviewedSizes = map; }

export function loadGtinAliases(filePath = ALIASES_PATH) {
  if (!existsSync(filePath)) return [];
  const raw = JSON.parse(readFileSync(filePath, 'utf8'));
  return validateGtinAliases(raw.aliases ?? []);
}

/** Pure per-chain rewrite (docs/ALIASES.md): an item whose gtin is a reviewed alias is rewritten to its
 *  canonical gtin, keeping every other field untouched - in particular `storeItemId` and `code`, the
 *  chain's OWN identifiers, which is what the cart handoff sends (src/catalog/priceXml.js
 *  buildCatalogFromFiles; the backend's handoff uses storeItemId, never gtin). So after the rewrite the
 *  chain still adds the shopper's exact item to the exact cart row the chain expects - only the gtin used
 *  to GROUP it with the rest of the catalog changes.
 *
 *  When the same chain ALSO publishes the canonical gtin as its own row, the alias row is dropped instead
 *  of rewritten: the canonical's own row already prices that chain, and keeping both would either double
 *  it in a chain-level listing or let the alias row's (possibly different) price silently win depending on
 *  iteration order. One row per chain per canonical gtin, exactly like every other gtin. */
export function applyGtinAliases(items, aliases) {
  if (!aliases?.length) return items;
  const byAlias = new Map(aliases.map((a) => [a.alias, a.canonical]));
  const present = new Set(items.map((i) => i.gtin).filter(Boolean));
  const out = [];
  for (const item of items) {
    const canonical = item.gtin ? byAlias.get(item.gtin) : undefined;
    if (canonical === undefined) { out.push(item); continue; }
    if (present.has(canonical)) continue; // the canonical's own row in this chain wins; the alias row is dropped
    out.push({ ...item, gtin: canonical });
  }
  return out;
}

/** config/products/not-aliases.json: groups of barcodes a person ruled "different" (docs/ALIASES.md). Tolerant of a
 *  missing file, like the aliases. */
export function loadNotAliases(filePath = path.join(ROOT, 'config', 'products', 'not-aliases.json')) {
  if (!existsSync(filePath)) return [];
  const raw = JSON.parse(readFileSync(filePath, 'utf8'));
  return (Array.isArray(raw) ? raw : raw.notAliases ?? []).map((n) => n.gtins).filter((g) => Array.isArray(g));
}

/** Automatic barcode aliases on strong evidence only (ruling 9, Naor 22.11.2026; src/catalog/strongAliases.js, docs/CONCEPTS.md).
 *  Reads every chain row of THIS build, folds each strong pair into one barcode in place (applyGtinAliases, the same rewrite
 *  the reviewed aliases get: the chain's own code and storeItemId stay), and returns what it did. `aliases` is the list to
 *  hand buildProducts next to the reviewed ones (so the product carries `gtinAliases`); `queue` is every near miss - a pair
 *  that shares a normalised name and fails exactly one test, with the failing test named - and is never applied. */
export function applyStrongAliases(chains, reviewedAliases = [], { notAliases = loadNotAliases(), warn = (m) => console.error(m) } = {}) {
  const rows = [];
  for (const [chain, data] of Object.entries(chains)) {
    for (const i of data.catalog.items) if (i.gtin && !i.isWeighted) rows.push({ chain, gtin: i.gtin, name: i.name, manufacturer: i.brand, isWeighted: false });
  }
  const result = findStrongAliases(rows, {
    familyOf: familyHead, reviewedSize: (g) => reviewedSize(g),
    notAliases, configCanonicals: new Set(reviewedAliases.map((a) => a.canonical)),
  });
  // One at a time against the reviewed list (28.11.2026): the reviewed file is a person's config and a bad entry there still
  // stops the build (loadGtinAliases), but an unexpected automatic pairing in one day's files must never cancel the publish
  // ("one product never blocks the publish"). A pairing that does not validate is not applied; it goes to the review queue.
  const accepted = [];
  for (const alias of result.aliases) {
    try { validateGtinAliases([...reviewedAliases, ...accepted, alias]); accepted.push(alias); }
    catch (err) {
      result.queue.push({ gtins: [alias.alias, alias.canonical], failing: ['alias-config-conflict'], names: [], error: err.message });
      warn(`warn: automatic barcode alias ${alias.alias} -> ${alias.canonical} not applied, sent to the review queue: ${err.message}`);
    }
  }
  result.aliases = accepted;
  for (const data of Object.values(chains)) data.catalog.items = applyGtinAliases(data.catalog.items, result.aliases);
  return result;
}

let branchFillConfig;
/** The branch-fill rows of a chain that config/branch-fill.json publishes, minus every barcode already in `items`. */
function branchFillRows(chainId, items, aliases) {
  if (process.env.BRANCH_FILL === '0') return [];
  const file = path.join(PRICES, chainId, 'branch-fill.json');
  if (!existsSync(file)) return [];
  branchFillConfig ??= JSON.parse(readFileSync(path.join(ROOT, 'config', 'branch-fill.json'), 'utf8'));
  const have = new Set(items.map((i) => i.gtin).filter(Boolean));
  const rows = [...new Map(applyGtinAliases(fillRows(JSON.parse(readFileSync(file, 'utf8'))), aliases).map((r) => [r.gtin, r])).values()];
  const { rows: out, warn } = fillForChain({ chainId, rows, have, online: items.length, config: branchFillConfig });
  if (warn) console.log(warn);
  return out;
}

/** `aliases` defaults to config/products/aliases.json but a caller may pass its own list - in particular
 *  `[]` for a truly raw, unfolded load (tests; a tool that needs to see a gtin exactly as the chains
 *  published it, before any alias rewrite - docs/ALIASES.md). */
export function loadChains(aliases = loadGtinAliases()) {
  const chains = {};
  if (!existsSync(PRICES)) return chains;
  for (const chainId of readdirSync(PRICES)) {
    const full = path.join(PRICES, chainId, 'catalog.full.json');
    const online = path.join(PRICES, chainId, 'online.json');
    if (!existsSync(full)) continue;
    // Rule (18.9.2026): the catalog is built only from what the chain publishes under the price
    // transparency regulations. Anything gathered from a chain's website - the storefront snapshots
    // (scripts/online-prices.mjs -> online.json) and Shufersal's site codes (codes.json) - is an audit
    // tool: applied only with SITE_CHECK=1 for a manual comparison, never in the daily build.
    const audit = process.env.SITE_CHECK === '1';
    const codes = path.join(PRICES, chainId, 'codes.json');
    const catalog = existsSync(full) ? JSON.parse(readFileSync(full, 'utf8')) : { chainId, items: [], source: null };
    catalog.items = catalog.items.filter(isRealPrice);
    catalog.items = applyGtinAliases(catalog.items, aliases);
    // Branch prices for what the online file leaves out (Naor 1.12.2026, "כן תציג את המוצר מהסניפים";
    // config/branch-fill.json, scripts/build-branch-fill.mjs): rows marked priceSource 'branches', never a barcode the
    // online file has. BRANCH_FILL=0 builds without them.
    // The branch rows meet the same floor (20.12.2026: four till rows at 0.01-0.10 - "פריט כללי קנייה מהיר", carrier bags,
    // a hazihinam placeholder - came in through branch-fill, became one-chain products and led "מהזול").
    const fill = branchFillRows(chainId, catalog.items, aliases).filter(isRealPrice);
    if (fill.length) catalog.items = [...catalog.items, ...fill];
    chains[chainId] = { catalog, online: audit && existsSync(online) ? JSON.parse(readFileSync(online, 'utf8')) : null, codes: audit && existsSync(codes) ? JSON.parse(readFileSync(codes, 'utf8')) : null };
  }
  return chains;
}

/** Which family head, if any, marks this gtin as its private label: the head with the most raw
 * (catalog.full.json) items flagging the signal wins; ties broken alphabetically for determinism. */
/** Which signal marks this chain row as the chain's own label (src/catalog/privateLabel.js), or null. The row is
 * read together with the reviewed brand of its barcode (config/products/brands.json), so a row whose own name was
 * cut before the brand word - Carrefour's 20 characters, "אורז פרסי 1 ק\"ג -" - is still known by the brand the
 * catalogue shows ('brand').
 *
 * A reviewed brand comes from a lookup and is sometimes the wrong chain's name on a product everybody sells (on
 * 19.11: mushrooms recorded as "טיב טעם", a cheese snack sold by seven chains as "קשת טעמים"), and nothing in the
 * row itself backs it. So 'brand' counts only for a barcode that ONE chain family sells: groupItemsByGtin holds
 * those votes apart until it knows the sellers, and slimCatalog is told which barcodes passed (`ownLabelOf`). */
/** Signals that mark a row only when ONE chain family sells the barcode (privateLabel.js). */
const ownLabelSignal = (item, chainId) => privateLabelSignal(item.gtin ? { ...item, catalogBrand: reviewedBrand(item.gtin) } : item, chainId);

const resolvePrivateLabelOf = (g) => {
  if (!g.plFamilies.size) return null;
  return [...g.plFamilies.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
};

/** Voucher/delivery/deposit lines that show up as weighted-looking "items" in some price files but are not
 * products at all - never a concept-product candidate (docs/CONCEPTS.md follow-up, 19.9.2026). */
// A row that is not a product but a line on a receipt. Most of these only became visible when the 3-chain
// threshold was lifted (23.9), because a chain's own bookkeeping is by definition sold by one chain:
// "קופון ציפר" (232 barcodes, one name, 1 agora, last updated 2021), "מיחזור אריזה" in seven package sizes,
// and checkout donations ("תרומה 20 ש"ח", "תרומה סל מלא"). Anchored or spelled narrowly on purpose - a scan
// of the full catalog showed that bare דמי matches Pall Mall Demi cigarettes and a makeup base, bare הרכבה
// matches assembly toys, and בוטל matches Boss Bottled. "לא לאתר!" is a chain telling its own site not to list the
// row ("לא לאתר! עוף טחון", 28.9) - a product we must not list either.
// 30.9 (Naor: "שקיות גופיה תוריד את זה לא אמור להופיע"): the checkout carrier bag every chain rings up at 0.10 is
// not a product either - "שקית גופיה", "שקיות קופה", "שקית שרות קופה", Osher Ad's "שקית ענק" - nor a deposit spelled
// "פקדון", a customer-service credit, an online gift voucher or a promotion line priced at 0.10 ("נקניקיות ב 19.90 ש"ח").
// Garbage, freezer and sandwich bags are real products and do not match.
// 20.12.2026 (products session, QA): the deposit word only at the start ("פקדון בקבוק בירה ריק", "פיקדון חוזר 1.2 ש"ח"),
// since real drinks end with it ("טובורג רד פחית פקדון", "נשר מאלט בקבוק פקדון"); "בקבוק חוזר <size> פקד" for the deposit row whose
// name is cut before the word (not the bare words: Victory sells "בקבוק חוזר טובורג רד" at 10.90); a till's catch-all ("פריט כללי קנייה מהיר") and a return code ("... מקט להחזרות ...").
export const SERVICE_ITEM_RE = /משלוח|איסוף|זיכוי|^פי?קדון|^בקבוק חוזר [\d.]+ ?(?:מ"?ל|ליטר|ל)? ?פי?קד|פריט כללי|קני?יה מהיר|מקט להחזר|קופון|מיחזור אריזה|^תרומה|עמלת|לא לאתר|שקית גופיה|שקיות גופיה|שקי(?:ת|ות) (?:שרות )?קופה|שקית ענק|פיצוי לקוח|מתנה אונליין|ב ?\d+(?:\.\d+)? ש"ח$/;
/* A price under 20 agorot is never a product's price: every row below it in the files is a coupon, a bag, a deposit
 * or a placeholder, and the one real product among them - Carrefour's "גבינה לבנה 5% 750 גר" at 0.01 - is the
 * chain's own error (30.9, Naor: "לא הגיוני"). Such a row is dropped at load, so it can neither make a product nor
 * price one; the product keeps the other chains' prices. */
const MIN_REAL_PRICE = 0.2;
export const isRealPrice = (item) => !(Number.isFinite(item.price) && item.price > 0 && item.price < MIN_REAL_PRICE);

/** Organic is a different product at a different price, not a cheaper-or-dearer version of the same one:
 * Shufersal's only matching carrot is "מארז גזר אורגני" at 11.90 where every other chain sells plain
 * carrot for 2.90-6.90. Letting it speak for `carrot` made Shufersal look 2.4x dearer than it is, so an
 * organic item never represents a plain concept. (Giving organic produce concepts of its own would price
 * it properly instead of hiding it - config/concepts/, so a follow-up for the pipeline author.) */
const ORGANIC_RE = /אורגנ/;

/** Concepts that are a shelf, not a product: their breadth is the definition, so no match rule can narrow
 * them and no price band can catch them. "סלט מוכן" is the case - Hazi Hinam alone assigns 14 different
 * salads to it (tahini 35, potato 42, matbucha 49, egg 67, avocado 77) while Shufersal assigns exactly one
 * item, "תערובת סלט חמוציות וקשיו" at 119, a nut-and-dried-fruit mix that is not a deli salad at all.
 * Taking each chain's cheapest then compares two different dishes, and the chains can agree closely enough
 * to look fine while still being incomparable. Such a concept stays useful for substitutes and mapping; it
 * just never becomes a weighed product with a price per kilo.
 *
 * The list has to be named rather than derived, and a price check cannot derive it: `pastrami-other`'s chains
 * cluster tightly at 87-106 and still quote six different cures, while `beef-cuts-other` is just as broad by
 * its id and is one product in every chain - so neither "the id ends in -other" nor "the prices disagree" is
 * the rule. What separates them is whether ONE form dominates the concept's weighed rows: a dominant
 * form means one product wearing many labels, a scatter across forms means a family. Name count alone
 * cannot tell those apart - `salmon` carries 31 distinct names like a bucket, yet 52 of its 60 weighed
 * rows are fillet, so it is a product to narrow rather than a family to drop (docs/CONCEPTS.md §6 has
 * the test and the measurement). A `weighedProduct: false` flag in config/concepts/ would put this next
 * to the concept it describes, which is where it belongs (docs/CONCEPTS.md §6 follow-up). */
const BUCKET_CONCEPTS = new Set([
  'deli-salad-other',
  // 23.9 (Naor: "איזה פטרייה? איזה תפוח? זה הבדל עצום"). The deli counter and the fish counter sell a family,
  // not a product, and the names prove it: across the chains' weighed rows `pastrami-other` carries 69 distinct
  // descriptions (בדבש טהור, מקסיקנית, על גחלים, של פעם...), `pastrami-turkey` 40, `salami` 50 (איטלקי מפולפל,
  // פפרוני, תה מעושן), `herring` 16 (פילה כבוש, בשמן, עם בצל), `trout` 14 (שלם, פילה, מעושן קר), `pastrami-chicken`
  // 6 over a single-digit chain count. Each chain's cheapest is then a different cut at a different cure, and the
  // median reads as one price for "פסטרמה" that no shopper can act on. They stay concepts for substitutes and
  // mapping; they just publish no per-kilo card.
  'pastrami-other', 'pastrami-turkey', 'pastrami-chicken', 'salami', 'herring', 'trout',
  // 28.9, the meat and fish counter (WEIGHED_CARD_CATEGORIES). These were split the same day into one concept
  // per cut (tongue, brisket, shoulder, entrecote, sinta... and beef ribs apart from lamb ribs), and what is
  // left in them is the remainder no single cut claims - "סטייק" with no cut named, a numbered cut with no
  // name, mackerel that is neither smoked nor canned. A card would still read as one price for several.
  'beef-cuts', 'beef-cuts-frozen', 'beef-steak', 'beef-steak-frozen',
  'beef-cut-numbered', 'beef-cut-numbered-frozen', 'turkey-cuts', 'turkey-cuts-frozen', 'mackerel',
  // 28.9, the deli counter by weight: `sausage-other` was mortadella, tea sausage, veal frankfurters and
  // "שאריות נקניק" at once. Split the same day (wiener, merguez, chorizo, bratwurst, cocktail, mortadella,
  // tea, servelat, Russian, snack); what is left is still the remainder no kind claims.
  'sausage-other',
]);

/** A weighed concept product is a price per kilo, so it may only ever be built from rows the chain
 * publishes as sold by weight. Chains say so in the price file - `bIsWeighted`, mirrored onto
 * `item.isWeighted` - and they are consistent about it: Rami Levy's "כוסברה (בתפזורת)" at 3.20 and
 * M.C.K's "כוסברה" at 3.90 are bunches (bIsWeighted=0, UnitQty=יח'), while Tiv Taam's "כוסברה במשקל" at
 * 39 and Yochananof's "כוסברה עלים" at 100 are kilos (bIsWeighted=1, UnitOfMeasure=קילוגרם). The build
 * demanded `isWeighted` only of barcoded rows and waved every internal-code row through, so a 3.20 bunch
 * and a 100 kilo landed in the same median - and because each chain contributes its *cheapest* match, the
 * bunch won. Carrefour shows the same fault inside one chain: "פטריות שמפניון" (code 374, bIsWeighted=0,
 * UnitQty=יחידות) at 9.90 is a tray, "פטריות שמפניון תפזור" (bIsWeighted=1, קילוגרם) at 39.90 is the kilo.
 *
 * Only `isWeighted` is trustworthy here. `UnitQty`/`UnitOfMeasure` disagree with themselves across chains
 * - 548 weighted rows at Osher Ad say יחידות, 70 at Yeinot Bitan say ליטר, and M.C.K labels 33 weighted
 * rows "גרם 100" while their ItemPrice is still per kilo - which is why src/catalog/priceXml.js keeps
 * `isWeighted` and drops the rest rather than shipping a field nothing may depend on. */
const conceptItemCandidate = (item) =>
  Boolean(item.isWeighted)
  && Boolean(item.name) && !SERVICE_ITEM_RE.test(item.name) && !ORGANIC_RE.test(item.name)
  && Number.isFinite(item.price) && item.price > 0;
/* A dried-fruit and nut packer's kilo is never the fresh one, even when its name forgets to say so: Osher
 * Ad's "משמש במשקל" at 64 is דין שיווק's dried apricot, priced into the fresh apricot card against a 28
 * median (28.9). Every weighed row these packers publish is nuts or dried fruit, so they are kept out of the
 * produce cards only - the same packer IS the bulk nut and dried-fruit counter those cards are made of. */
const DRIED_PACKER_RE = /דין שיווק/;
const packerOutOfPlace = (item, conceptId, list) =>
  DRIED_PACKER_RE.test(item.brand ?? '') && conceptById(conceptId, list)?.category === 'ירקות ופירות';

/** How far a single chain's price may sit from the concept's median before it stops being evidence about
 * the same product. Genuine loose produce agrees closely: over the 40 emitted weighed concepts the widest
 * chain sits 2.4x from its median (tomato) and the typical one 1.7x, so 3x is clear of real variation
 * while still catching a bunch quoted against kilos (31x), a tray against loose mushrooms (4x) or a
 * nut-and-dried-fruit mix standing in for a deli salad (3.4x).
 *
 * The ratio is measured against the median rather than as a min/max spread on purpose: min/max grows with
 * the number of chains, so it would punish exactly the products enough chains sell to be worth comparing.
 * `tomato` is the example - 11 chains, 2.90 to 11.90 (4.1x end to end), yet no chain further than 2.4x
 * from the 6.90 median and no single item identifiably wrong. */
const CONCEPT_PRICE_RATIO = 3;
const withinConceptBand = (price, base) =>
  Number.isFinite(price) && price > 0 && Number.isFinite(base) && base > 0
  && price <= base * CONCEPT_PRICE_RATIO && price * CONCEPT_PRICE_RATIO >= base;

/** Concept products for weight-sold goods (fresh produce, deli/fish by weight): these never carry a GTIN,
 * so they are invisible to the GTIN-keyed loop above even though every chain sells them under its own
 * internal code. For every concept with sizeUnit: null (the fresh-food author's marker for "genuinely
 * weighed, no fixed package size" - see config/concepts/produce-deli-frozen.json), collect the weighted
 * items of every chain that assign to it; a concept sold by >= 3 chains (family heads counted once, same
 * as FAMILY_HEAD elsewhere) becomes one product priced at the median of each chain's cheapest match.
 *
 * Each chain contributes its *cheapest* match, which is what makes a single bad row a bad product price
 * rather than a rounding error, so the cheapest has to be the chain's price for the concept and nothing
 * else. Two passes enforce that: `conceptItemCandidate` drops rows that are not a kilo of the thing (a
 * bunch, a tray, an organic variant), and then the chains are made to agree - a chain further than
 * CONCEPT_PRICE_RATIO from the provisional median is not quoting the same product, so it loses its vote
 * and the median is retaken without it. A concept left with fewer than 3 agreeing chains publishes no
 * product at all: a missing card beats a wrong price, the same rule the catalog applies to categories.
 *
 * The chain is dropped rather than the whole product wherever the rest still agree - `carrot` and
 * `mushroom` are sold by 11 and 9 families and are worth comparing. What neither pass can see is a concept
 * that is a shelf rather than a product, where every chain's row is honest and they are still not the same
 * dish; those are named in BUCKET_CONCEPTS and skipped outright. */
/* Aisles whose concepts get a weighed card whenever enough chains sell them by the kilo, whatever their
 * sizeUnit says: a chicken breast is packed in trays and sold loose at the counter, so its concept keeps a
 * gram size for the trays while the counter rows still deserve one card instead of one product per chain
 * (Naor, 28.9: 30 separate "חזה עוף" cards). Fresh and frozen are separate concepts there
 * (scripts/frozen-twins.mjs), so each card is one form. */
const WEIGHED_CARD_CATEGORIES = new Set(['בשר ועוף', 'חלב וביצים', 'שימורים', 'חטיפים וממתקים', 'מעדנייה']);
/* Owner ruling 23 (Naor, 30.11.2026): a weighed counter item that only one chain family sells by the kilo, with no
 * barcode (yochananof 93642 'תערובת בריאות במשקל', 502113 'בר ים טרי'), is SHOWN at that chain's price. Such a row has
 * no product of its own (no gtin) and no card (fewer than 3 families), so slimCatalog dropped it and a receipt line
 * could neither resolve to it nor be priced. A concept the author flags `counterItem: true` (config/concepts) is a
 * single product sold at a counter, not a shelf, so its card needs only ONE agreeing family instead of three. Nothing
 * else changes: the card is still built only from the families' own weighed rows (`chains` says how many, `sources`
 * names each row), its basePrice is the median of those families alone, and a chain that has no such row has no
 * price for it (the consumer shows it missing). No row is invented for another chain and the card does not claim a
 * cross-chain median it does not have. The same band and agreement passes apply once two or more families sell it. */
const COUNTER_ITEM_MIN_FAMILIES = 1;
const CARD_MIN_FAMILIES = 3;
export const cardMinFamilies = (concept) => (concept?.counterItem === true ? COUNTER_ITEM_MIN_FAMILIES : CARD_MIN_FAMILIES);
function buildConceptProducts(chains, list, productConcepts = null) {
  const weightConcepts = new Set(list.filter((c) => c.sizeUnit === null || c.counterItem === true || WEIGHED_CARD_CATEGORIES.has(c.category)).map((c) => c.id));
  if (!weightConcepts.size) return { products: [], disagreed: [], band: [] };
  const perConcept = new Map(); // conceptId -> Map(familyHead -> {price, name, chain} of the cheapest row)
  const perChain = new Map(); // conceptId -> Map(chainId -> the chain's OWN cheapest row), for `sources`
  for (const [chainId, { catalog }] of Object.entries(chains)) {
    const head = familyHead(chainId);
    for (const item of catalog.items) {
      if (!conceptItemCandidate(item)) continue;
      // rowConcept: a barcoded row is fresh or frozen as its barcode is, not as this chain happened to word it.
      const conceptId = rowConcept(item, list, productConcepts);
      if (!conceptId || !weightConcepts.has(conceptId) || BUCKET_CONCEPTS.has(conceptId) || packerOutOfPlace(item, conceptId, list)) continue;
      const byHead = perConcept.get(conceptId) ?? new Map();
      const best = byHead.get(head);
      if (!best || item.price < best.price) byHead.set(head, { price: item.price, name: cleanName(item.name), chain: chainId });
      perConcept.set(conceptId, byHead);
      const byChain = perChain.get(conceptId) ?? new Map();
      const own = byChain.get(chainId);
      if (!own || item.price < own.price) byChain.set(chainId, { price: item.price, name: cleanName(item.name), chain: chainId });
      perChain.set(conceptId, byChain);
    }
  }
  const products = [];
  const disagreed = [];
  const band = [];
  for (const [conceptId, byHead] of perConcept) {
    const concept = conceptById(conceptId, list);
    const minFamilies = cardMinFamilies(concept);
    if (byHead.size < minFamilies) continue;
    const provisional = median([...byHead.values()].map((b) => b.price));
    const agreeing = [...byHead.entries()].filter(([, b]) => withinConceptBand(b.price, provisional));
    for (const [head, b] of byHead) {
      if (!agreeing.some(([h]) => h === head)) disagreed.push({ conceptId, head, price: b.price, provisional });
    }
    if (agreeing.length < minFamilies) continue;
    if (!concept) continue;
    const id = `c-${conceptId}`;
    // A concept product IS its concept, so the department the concept's author declared wins over guessing
    // from its name. Going through categorize() alone put two of them in the wrong aisle: it consults the
    // concept's category but only past `conceptRejected`, a guard built to catch a PRODUCT whose name
    // contradicts its concept ("יוגורט קיווי" is not produce). Handed the concept's own name that guard has
    // nothing to compare - a concept cannot contradict itself - and it rejected two concepts from their own
    // department, because "יבש" reads as dried: `onion-yellow` ("בצל יבש") and `garlic` ("שום יבש") are the
    // cured storage bulbs, the ordinary kind a list means, and both were filed under שימורים. A reviewed
    // label still wins over both, which is why categorize() is still asked first for one. */
    const reviewedCategory = categoryLabel(id);
    const category = reviewedCategory && CATEGORIES.includes(reviewedCategory) ? reviewedCategory
      : CATEGORIES.includes(concept.category) ? concept.category
      : categorize(concept.name, conceptId, id);
    // A weighed card is a median over a different row in every chain, so it has to say which row: the shopper
    // can then see that "פטריות" is שמפיניון in one chain and פורטובלו in another, instead of a bare median
    // (Naor, 23.9). Additive field `sources`, cheapest first (docs/PIPELINE-CONTRACT.md §2.1).
    // One row per CHAIN, not per family: the median counts a family once (ybitan and quik are carrefour's price
    // list, yochananof_b is yochananof's pickup list), but a consumer prices each chain it serves from that
    // chain's own row, and a row per family showed the sister chain's product instead - carrefour's melon card
    // explained by ybitan's "מלון פונטו", yochananof's hot pepper by yochananof_b's (cartBackend, 28.9).
    const agreeingHeads = new Set(agreeing.map(([head]) => head));
    const sources = [...(perChain.get(conceptId)?.values() ?? [])].filter((b) => agreeingHeads.has(familyHead(b.chain)))
      .map((b) => ({ chain: b.chain, name: b.name, price: b.price })).sort((a, b) => a.price - b.price || a.chain.localeCompare(b.chain));
    // How close this concept sits to CONCEPT_PRICE_RATIO, measured the way the band is enforced: the
    // furthest surviving chain from the median. Reported so the margin shrinking is visible as concepts
    // multiply - each new one is a fresh chance for a prepared or frozen form to leak in and widen the
    // spread, and the day one crosses the ratio a real chain is dropped with only a log line to say so.
    const basePrice = median(agreeing.map(([, b]) => b.price));
    band.push({ conceptId, chains: agreeing.length, basePrice, worst: Math.max(...agreeing.map(([, b]) => Math.max(b.price / basePrice, basePrice / b.price))) });
    const v = applyVerified(verifiedRecord(id), { name: concept.name, category });
    products.push({
      id, name: v.name, category: v.category, brand: null,
      unit: 'ק"ג', isWeighted: true, gtin: null, basePrice, aliases: [...(concept.synonyms ?? []), ...(v.name !== concept.name ? [concept.name] : [])],
      icon: ICONS[v.category] ?? ICONS['כללי'], chains: agreeing.length, conceptId, conceptFamily: resolveFamily(concept, list), conceptGroup: concept.group ?? null, size: null, sizeSource: null, privateLabelOf: null, manufacturer: null, manufacturerKnown: false, kind: 'concept', verified: v.verified, sources,
    });
  }
  return { products, disagreed, band };
}

/**
 * The per-gtin projection buildProducts() applies to every candidate: the unified name, category, brand,
 * size and FINAL conceptId (heuristic -> verified record -> concept-assignment gap-filler, in that order).
 * Factored out of buildProducts()'s candidate-mapping loop (4.10) so it reads as one function instead of
 * being inlined; pure given `g` (the seen() accumulator: chains/names/named/brands/prices/weighted/
 * plFamilies) and the concept list; reads config/categories/names.json, config/products/verified.json and
 * config/products/concept-assignments.json exactly as buildProducts always did. `commonName` rides along
 * (unexported detail buildProducts itself needs for the `aliases` field) rather than being recomputed
 * twice. `conceptIdDecided` (true when a verified record explicitly carries a `conceptId` key, even to
 * null) is additive and unused inside buildProducts - docs/ALIASES.md's identity-merge rule needs exactly
 * this distinction (a DECIDED null must never cluster on a heuristic concept, an UNRESOLVED one may), but
 * that step is now computed offline (`scripts/identity-merge.mjs`) straight from the published
 * products.json + config/products/verified.json, not from this function.
 */
/** `manufacturer` / `manufacturerKnown` from the raw per-chain ManufacturerName values (g.brands). */
export function manufacturerFields(rawValues) {
  const counts = new Map();
  for (const raw of rawValues ?? []) { const c = cleanManufacturerName(raw); if (c) counts.set(c, (counts.get(c) ?? 0) + 1); }
  let best = null, bestN = 0;
  for (const [c, n] of counts) if (n > bestN) { best = c; bestN = n; } // Map keeps insertion order: ties -> first seen
  return { manufacturer: best, manufacturerKnown: best !== null };
}

/** Can this raw ManufacturerName stand as the product's `brand` when no reviewed brand exists? Not a filler, and
 * not a value without a single letter: a bare "," (Carrefour's empty field, the brand of 2,738 products on
 * 19.11), "-" or a supplier NUMBER is a code, not a name. Deliberately narrower than isUsableManufacturer, which
 * also turns down company-form strings ("גידרון תעשיות בע\"מ") and two-letter names ("גד", "JK") that are the
 * only brand those products have. */
const namesABrand = (b) => Boolean(b) && /\p{L}/u.test(b) && !isCodeBrand(b) && !/^(לא ידוע|unknown|כללי|n\/a|none)$/i.test(b);

/** True when some chain's name of the barcode carries a word that marks it as for an animal (type-words `pet`). */
export function namesForAnimal(named) {
  const { _pet } = typeWords();
  return Boolean(_pet) && named.some(({ name }) => name && _pet.test(normalizeText(name)));
}

export function projectProduct(gtin, g, list = defaultConcepts()) {
  // A manual display name (config/categories/names.json, decision 22.9) beats the common name when the
  // common name is the supplier's series and says nothing; the common name stays searchable as an alias.
  // The name a shopper reads counts each chain FAMILY once (familyVotes); the aisle is still read from the name the
  // per-chain vote picks, as before. They are split on purpose. Measured 28.9: family-voted names are fuller for
  // 2,310 of the 2,521 products they change, but reading the aisle from them moves 57 products and about half the
  // wrong way - a truncated old name sometimes carried the keyword ("פרוטי בר- חטיף פרי") that the full name does
  // not ("פרוטיבר בטעם תות"). Voting the aisle across every chain's name was tried and was worse, 278 moves. So
  // the aisle stays exactly where it was, and making it robust to one chain's bad name is its own problem.
  // (14.12.2026, products session: a barcode two or more chain families sell is no chain's product - its shown name drops a
  // chain's own name, "שום יבש יבוא רמי לוי" -> "שום יבש יבוא"; measured on the 14.12 data: 3 products)
  const votedName = completeCutName(bestName(familyVotes(g.named), { abbreviationCost: ABBREVIATION_COST }), g.named.map((x) => x.name));
  const commonName = votedName && new Set([...g.chains].map(familyHead)).size >= 2 ? withoutChainNames(votedName) : votedName;
  const categoryName = bestName(g.names);
  const manualName = displayName(`g${gtin}`);
  const undecided = {};
  // A weighed product of a packed-only kind is the concept that kind names (weighedForm); the same majority
  // as isWeighted below.
  const picked = weighedForm(pickConcept(g.named, list, gtin, [verifiedRecord(`g${gtin}`)?.name], undecided), g.weighted > g.chains.size / 2, list);
  const guessedCategory = categorize(manualName ?? categoryName, picked, `g${gtin}`); // reviewed label > concept category > keyword rules
  // No concept because the names tied or all refused: the vote still says something about the shelf.
  const shelf = picked ? guessedCategory : shelfWithoutConcept(manualName ?? categoryName, undecided, guessedCategory, `g${gtin}`);
  // A word that marks a product as FOR AN ANIMAL (type-words `pet`) in ANY chain's name puts the barcode on the pet shelf
  // (receipt audit r5, 27.11.2026): the aisle is read from one name only (see above), and "גורמה רווליישן פטה סלמון" (one
  // chain's name) says no pet word while another chain's "פנסי רבולושין פטה סלמון" does - the cat food sat in בשר ועוף.
  // The same statement is product-wide in the concept vote (readConcepts `scoped`), so the shelf follows it. A reviewed
  // label for the barcode still wins. Only the NAMES are read, never the manufacturer field.
  const heuristicCategory = !categoryLabel(`g${gtin}`) && namesForAnimal(g.named) ? 'בעלי חיים' : shelf;
  // isWeighted decides the price unit (docs/PIPELINE-CONTRACT.md) and is computed before size so
  // the chain-field fallback below can respect it: a weighed product never gets a size from these
  // fields (owner hard rule, 10.10.2026), even when it is weighed only at SOME of the chains that
  // sell it (cabbage: loose at ramilevy, pre-packed per unit at osherad) - the merged product's
  // own majority decides, not any one chain's row (groupItemsByGtin already drops a weighed ROW's
  // fields at the source, as a second, narrower guard).
  const isWeighted = g.weighted > g.chains.size / 2;
  // size (docs/CONCEPTS.md §3): the chain NAMES vote first (pickSize); only when that yields
  // nothing - and the product is not weighed - do the chains' own price-file fields vote
  // (pickSizeFromChainFields, config/size-units.json); only when THAT also yields nothing (still
  // not weighed) does a reviewed web lookup (config/products/sizes.json, scripts/sizes-import.mjs,
  // 10.10.2026, reviewedSize above) fill the gap. `sizeSource` says which of the three actually
  // produced the value that ends up on the product (`null` when none did, or the product is
  // weighed); a verified record below may still override the value itself exactly as it already
  // overrides category/concept/name, without changing where the pre-verification guess came from.
  // Naor, 11.10: a product sold by weight has no package size at all - its price is per kg - so a name's
  // "זוג סטייק" or "מוגבל עד 4 ק"ג" is not a size either (80 weighed products carried one until today).
  const hint = sizeHint(picked, heuristicCategory, list);
  const promoTexts = promoSizeTexts(g.promoDescriptions);
  // A jarred or tinned product's names may state its net weight or its drained weight (pickSize, `netOverDrained`).
  const sizeVote = {};
  const nameSize = isWeighted ? null : pickSize(familyVotes(g.named), manualName ?? commonName, { ...hint, netOverDrained: heuristicCategory === 'שימורים' }, promoTexts, sizeVote);
  let size = nameSize;
  let sizeSource = nameSize ? 'name' : null;
  // A piece count on loose produce (products session 15.12.2026): one chain's "שום 4 ראשים" on a code the others sell as
  // "שום יבש" - different packs under one code - published count 4 for all of them. On a shared produce code
  // (SHARED_PRODUCE_CODE, where each chain packs its own), a count read from the names stands only when a strict majority of
  // the chain families selling the code state that same count; otherwise the product has no size (no invented data).
  // Not on every produce concept: measured 15.12, that also erased true counts ("כיסוי תבניות 30 יח" filed under a herb).
  if (size && size.unit === 'unit' && SHARED_PRODUCE_CODE.test(gtin)) {
    const total = (z) => (z.perPack ?? z.value) * (z.count || 1);
    const families = new Map();
    for (const { chain, name } of g.named) {
      const head = familyHead(String(chain).split(':')[0]);
      const z = parseSize(name, hint);
      if (!families.has(head)) families.set(head, false);
      if (z && z.unit === 'unit' && total(z) === total(size)) families.set(head, true);
    }
    const agree = [...families.values()].filter(Boolean).length;
    if (agree * 2 <= families.size) { size = null; sizeSource = null; }
  }
  // The names contradict each other on the piece count (main session 17.12.2026, products' rule): on produce, a count above
  // one read from the names while another chain's name for the same barcode states a single piece ("יחידה"/"בודד", no
  // digit, size.js statesSinglePiece) - Osher Ad's "שום 4 ראשים" against Yochananof's "שום יבש יחידה" on 5827076685376
  // published count 4 for every chain. Neither count is true for all of them, so the product has no size, and no later
  // tier (chain fields, promotion line, bare number, the single-piece fallback) puts one back; a reviewed size
  // (config/products/sizes.json) or a verified record still can.
  // Measured on 47cd8b9: 18 of 1,888 produce products carry a name count above one; this moves exactly that one.
  let namesContradictCount = false;
  if (size && size.unit === 'unit' && heuristicCategory === PRODUCE_DEPARTMENT
      && (size.perPack ?? size.value) * (size.count || 1) > 1 && g.named.some((x) => statesSinglePiece(x.name))) {
    size = null; sizeSource = null; namesContradictCount = true;
  }
  let promoSized = false;
  // The names' size against the total the chains' fields agree on (reconcileWithChainFields).
  const fieldCheck = nameSize && !isWeighted && !namesContradictCount ? reconcileWithChainFields(nameSize, chainFieldConsensus(g.chainFields), { names: g.named.map((x) => x.name), promos: g.promoTextsAll }) : null;
  if (fieldCheck) { size = fieldCheck.size; sizeSource = fieldCheck.kind === 'contradicted' ? 'chain' : 'name'; }
  // A reviewed size marked `override` (verified against the pack) beats both the name and the chain
  // fields - that is what it is for; without the flag the reviewed size stays the third tier below.
  if (!isWeighted && reviewedOverrides(gtin)) { size = reviewedSize(gtin); sizeSource = 'web'; }
  if (!size && !isWeighted && !namesContradictCount) {
    const chainSize = pickSizeFromChainFields(g.chainFields);
    if (chainSize) { size = chainSize; sizeSource = 'chain'; }
  }
  // A double or triple roll in a count the chains' fields gave (Naor 6.12.2026: "גליל כפול = 2 רגילים"; a name-read count
  // is already in regular rolls, size.js regularRolls)
  if (size && sizeSource === 'chain' && size.unit === 'unit') {
    const rolls = g.named.map((x) => regularRolls(x.name, size)).find((z) => z !== size);
    if (rolls) size = rolls;
  }
  // A concept whose pack size is a COUNT (rules.json `nearest`: a disposable cup) names a volume that is the
  // piece's measure, not the pack's ('כוסות נייר 240 מ"ל' is fifty 240 ml cups). When the name states only that
  // volume and the chains' own fields state a pack count, the count is the size (receipt audit 897, 29.11).
  if (size && sizeSource === 'name' && (size.unit === 'g' || size.unit === 'ml') && !isWeighted && picked && nearestConceptIds().has(picked)) {
    const countSize = pickSizeFromChainFields(g.chainFields);
    if (countSize?.unit === 'unit') { size = countSize; sizeSource = 'chain'; }
  }
  if (!size && !isWeighted) {
    const webSize = reviewedSize(gtin);
    if (webSize) { size = webSize; sizeSource = 'web'; }
  }
  // The same barcode's promotion line (22.11, receipt audit): a count of pieces it states, when no name, no chain field and no reviewed web size does.
  if (!size && !isWeighted && !namesContradictCount) {
    const promoSize = promoUnitSize(promoTexts, hint);
    if (promoSize) { size = promoSize; sizeSource = 'promo'; promoSized = true; }
  }
  // A bare number at the end of a name, glued or not, and no unit (3.12.2026, backend R3: Rami Levy's
  // "פופקורן אורג500" was refused on size). Food only, and only in a concept measured in grams or millilitres,
  // where the number can only be the pack's weight or volume; elsewhere it is a shade, a model or a cut ("שפתון
  // טדי טינט20", "לק 255", "מחבת קוטר 26"). Every name that ends in such a number must state the same one. Kept only
  // when the product's own price agrees (implausibleBareSizes, after every product is projected).
  let bareSized = false;
  if (!size && !isWeighted && !namesContradictCount && !sizeVote.tie && FOOD_CATEGORIES.has(heuristicCategory)) {
    // the concept the rules picked, or the reviewed assignment that fills the gap below
    const unitConcept = picked ?? conceptAssignment(`g${gtin}`);
    const unit = unitConcept ? conceptById(unitConcept, list)?.sizeUnit : null;
    if (unit === 'g' || unit === 'ml') {
      const values = new Set(g.named.map((x) => bareTrailingNumber(x.name)).filter((n) => n !== null));
      if (values.size === 1) { size = { value: [...values][0], unit, count: 1 }; sizeSource = 'name'; bareSized = true; }
    }
  }
  // Last (20.11): a name that says "יחידה" / "בודד" and no number is one piece - only in a concept whose products
  // are single pieces (counted in pieces, defaultSize 1 or 2: a bath sponge, a toothbrush). In a concept that
  // counts what a pack holds, "מגבונים בודד" is one PACK of wipes, and on produce "יחידה" is how it is sold.
  if (!size && !isWeighted && !namesContradictCount) {
    const concept = picked ? conceptById(picked, list) : null;
    if ((concept?.sizeUnit === 'unit' || concept?.sizeUnit === 'm') && concept.defaultSize >= 1 && concept.defaultSize <= 2 && g.named.some((x) => statesSinglePiece(x.name))) {
      size = { value: 1, unit: 'unit', count: 1 }; sizeSource = 'name';
    }
  }
  // A verified record (config/products/verified.json, docs/PLAN-PRODUCT-TRUTH.md §2) beats every heuristic,
  // field by field; `verified` on the product says whether one exists. The common name stays searchable.
  const v = applyVerified(verifiedRecord(`g${gtin}`), {
    name: manualName ?? commonName, brand: reviewedBrand(gtin) ?? mode(g.brands.filter(namesABrand)) ?? null,
    category: heuristicCategory, conceptId: conceptForCategory(picked, heuristicCategory, list), size,
  });
  const { name, category } = v;
  // A reviewed concept assignment (config/products/concept-assignments.json) fills only a gap: no concept from
  // the rules and none decided by a verified record. It never overrides either.
  const rec = verifiedRecord(`g${gtin}`);
  const conceptId = v.conceptId ?? ((!rec || !('conceptId' in rec)) ? conceptAssignment(`g${gtin}`) : null);
  return {
    id: `g${gtin}`, name, category, brand: v.brand,
    unit: isWeighted ? 'ק"ג' : "יח'", isWeighted, gtin, basePrice: median(g.prices), icon: ICONS[category], chains: g.chains.size,
    conceptId, conceptFamily: conceptFamilyFor(conceptId, list), conceptGroup: conceptGroupFor(conceptId, list, category), size: v.size,
    // Additive (10.10.2026; 'promo' 28.11.2026, a count read only from a promotion line): 'name' | 'chain' | 'web' | 'promo' | null, see the comment above `nameSize` - null
    // exactly when there is no size at all (kept in lockstep with `v.size` here, not with
    // `size`, so a rare verified-only size - the heuristic found nothing but the record itself
    // carries one - still reads as a source rather than breaking the "null iff no size" rule).
    sizeSource: v.size ? (sizeSource ?? 'name') : null,
    privateLabelOf: resolvePrivateLabelOf(g), verified: v.verified,
    // Additive (3.11.2026): the ManufacturerName of the price files (NOT the consumer brand above), cleaned; mode
    // across chains, first seen on a tie; null + manufacturerKnown false when no chain published a usable value.
    ...manufacturerFields(g.brands),
    commonName,
    // Additive, unused inside buildProducts itself (see the function doc above): true exactly when a
    // VERIFIED RECORD explicitly carries a `conceptId` key (rec && 'conceptId' in rec) - "decided,
    // including to null" as opposed to a product no rule/record/assignment ever touched.
    conceptIdDecided: Boolean(rec && Object.prototype.hasOwnProperty.call(rec, 'conceptId')),
    // Unpublished (warn line only): names that state another size than the one chosen (sizeConflictsOf).
    promoSized, bareSized: bareSized && v.size === size, sizeFix: fieldCheck && v.size === size ? { kind: fieldCheck.kind, from: nameSize } : null,
    sizeConflicts: isWeighted ? [] : sizeConflictsOf([...familyVotes(g.named), ...promoTexts], v.size, hint),
    sizeVotes: isWeighted || sizeSource !== 'name' || promoSized || v.size !== size ? 0 : sizeNameVotes(familyVotes(g.named), v.size, hint),
  };
}

/**
 * The raw per-gtin accumulator (chains/names/named/brands/prices/weighted/plFamilies) that buildProducts
 * grouped inline before 4.10 - factored out of the candidate-mapping loop for readability. Behaviour
 * byte-for-byte identical to the loop this replaced.
 */
export function groupItemsByGtin(chains) {
  const byGtin = new Map();
  const seen = (gtin) => byGtin.get(gtin) ?? byGtin.set(gtin, { chains: new Set(), names: [], named: [], brands: [], prices: [], weighted: 0, plFamilies: new Map(), plByBrand: new Map(), chainFields: [], promoDescriptions: [], promoTextsAll: [] }).get(gtin);
  for (const [chainId, { catalog, online }] of Object.entries(chains)) {
    // A promotion that covers several barcodes of the chain ("variety") carries one text for all of them.
    const barcodesOfPromotion = new Map();
    for (const item of catalog.items) {
      if (!item.gtin) continue;
      for (const p of item.promotions ?? []) if (p.promotionId != null) (barcodesOfPromotion.get(p.promotionId) ?? barcodesOfPromotion.set(p.promotionId, new Set()).get(p.promotionId)).add(item.gtin);
    }
    for (const item of catalog.items) {
      if (!item.gtin) continue;
      // Chains publish till rows that are not products at all ("זיכוי/חיוב שיקלי", "משלוח ענק אונליין");
      // they carry a barcode and a price, so only the name gives them away.
      if (!item.name || SERVICE_ITEM_RE.test(item.name)) continue;
      const g = seen(item.gtin);
      // brand rides along on `named` too (not just the parallel `brands` array above, which the online
      // overlay loop below never pushes to and so cannot be safely zipped by index with `names`/`named`):
      // pickConcept needs each NAME paired with the manufacturer that was published next to it, to strip
      // before matching (docs/CONCEPTS.md §1, stripManufacturer in src/catalog/concepts.js).
      const itemBrand = cleanName(item.brand);
      g.chains.add(chainId); g.names.push(cleanName(item.name)); g.named.push({ chain: chainId, name: cleanName(item.name), brand: itemBrand }); g.brands.push(itemBrand); g.prices.push(item.price); if (item.isWeighted) g.weighted++;
      // Private-label detection (src/catalog/privateLabel.js) only looks at what the chain itself
      // publishes (catalog.full.json), never the storefront overlay - see the loop below.
      const ownLabel = ownLabelSignal(item, chainId);
      if (ownLabel) {
        const head = familyHead(chainId);
        const votes = WEAK_OWN_LABEL.has(ownLabel) ? g.plByBrand : g.plFamilies; // 'brand' and 'cut-short' wait for the sellers, below
        votes.set(head, (votes.get(head) ?? 0) + 1);
      }
      // size-from-chain-fields (10.10.2026, src/catalog/size.js's sizeFromChainFields): a chain's
      // own Quantity/UnitOfMeasure/UnitQty only when THIS ROW itself is not weighted - an owner
      // hard rule, independent of the merged product's eventual isWeighted (some chains sell the
      // very same barcode both loose-weighed and pre-packed per unit, e.g. cabbage: loose at
      // ramilevy, pre-packed per unit at osherad), and every chain sets Quantity=1 plus a fixed
      // per-kg basis on its own weighed rows regardless of the real item, so a weighed row's
      // fields never mean anything about package size in the first place.
      if (!item.isWeighted) {
        for (const p of item.promotions ?? []) if (p.description && (p.promotionId == null || barcodesOfPromotion.get(p.promotionId)?.size === 1)) g.promoDescriptions.push(p.description);
        // (every promotion's text, for reconcileWithChainFields: one that repeats the name's own figure confirms it, whatever
        // else the promotion covers)
        for (const p of item.promotions ?? []) if (p.description) g.promoTextsAll.push(p.description);
        g.chainFields.push({ chain: chainId, quantity: item.quantity, unitOfMeasure: item.unitOfMeasure, unitQty: item.unitQty, unitPrice: item.unitPrice, price: item.price });
      }
    }
    for (const [gtin, p] of Object.entries(online?.items ?? {})) {
      const g = seen(gtin);
      // The storefront overlay never carries a manufacturer field, so this name votes with no brand to strip.
      g.chains.add(chainId); g.names.push(cleanName(p.name)); g.named.push({ chain: `${chainId}:online`, name: cleanName(p.name), brand: null }); g.prices.push(p.price); if (p.isWeighted) g.weighted++;
    }
  }
  // The catalogue-brand votes count only where one chain family is the only seller (ownLabelSignal).
  for (const g of byGtin.values()) {
    if (!g.plByBrand.size || new Set([...g.chains].map(familyHead)).size !== 1) continue;
    for (const [head, n] of g.plByBrand) g.plFamilies.set(head, (g.plFamilies.get(head) ?? 0) + n);
  }
  return byGtin;
}

export function buildProducts(chains, { minChains = MIN_CHAINS, max = MAX, concepts: conceptList, salIsraelGtins, report, aliases: gtinAliasConfig = [] } = {}) {
  const list = conceptList ?? defaultConcepts();
  conceptVoteTies.clear();
  conceptVoteRejected.clear();
  setKnownMakers(chains);
  const salBasketGtins = salIsraelGtins ?? loadSalIsraelGtins();
  // gtin -> alias codes folded into it (config/products/aliases.json, docs/ALIASES.md). The rewrite that
  // actually merges the rows happens earlier, per chain, in loadChains() (applyGtinAliases); by the time
  // buildProducts sees the items every alias gtin is already gone, replaced by its canonical - so this map
  // is read from the config itself (what applyGtinAliases was told to fold), not re-derived from the items.
  const aliasesByCanonical = new Map();
  for (const { alias, canonical } of gtinAliasConfig) {
    const codes = aliasesByCanonical.get(canonical) ?? [];
    codes.push(alias);
    aliasesByCanonical.set(canonical, codes);
  }
  const byGtin = groupItemsByGtin(chains);
  const named = (g) => g.names.some((n) => n.length > 2);
  const entries = [...byGtin.entries()];
  // The shared bucket: sold by enough chains, capped at --max (docs/CONCEPTS.md §3).
  const shared = entries.filter(([, g]) => g.chains.size >= minChains && named(g));
  shared.sort((a, b) => b[1].chains.size - a[1].chains.size || (median(a[1].prices) ?? 0) - (median(b[1].prices) ?? 0));
  const sharedSlice = shared.slice(0, max);
  const sharedGtins = new Set(sharedSlice.map(([gtin]) => gtin));
  // Private-label products are added on top of the cap: they belong in the catalog even sold by one
  // chain only, and --max never trims them (docs/CONCEPTS.md §3).
  const privateLabelExtras = entries.filter(([gtin, g]) => !sharedGtins.has(gtin) && named(g) && resolvePrivateLabelOf(g) != null);
  const privateLabelGtins = new Set(privateLabelExtras.map(([gtin]) => gtin));
  // "הסל של ישראל" products are added on top too, same reasoning: the basket must always be priceable,
  // even for a product only 1-2 chains happen to publish (docs/SAL-ISRAEL.md, coordinator follow-up 22.9).
  const salIsraelExtras = entries.filter(([gtin, g]) => !sharedGtins.has(gtin) && !privateLabelGtins.has(gtin) && named(g) && salBasketGtins.has(gtin));
  const candidates = [...sharedSlice, ...privateLabelExtras, ...salIsraelExtras];
  const sizeInfo = new Map();
  const products = candidates.map(([gtin, g]) => {
    const { commonName, name, sizeConflicts, sizeVotes, promoSized, bareSized, sizeFix, ...projected } = projectProduct(gtin, g, list);
    if (report && sizeFix) (report.sizeFixes ??= []).push({ id: projected.id, name, kind: sizeFix.kind, from: sizeFix.from, size: projected.size });
    sizeInfo.set(projected.id, { votes: sizeVotes, conflicts: sizeConflicts, bare: bareSized });
    if (report && promoSized) (report.promoSized ??= []).push({ id: projected.id, name, size: projected.size });
    if (report && sizeConflicts?.length) (report.sizeConflicts ??= []).push({ id: projected.id, name, size: projected.size, sizeSource: projected.sizeSource, conflicts: sizeConflicts });
    const gtinAliases = aliasesByCanonical.get(gtin);
    return {
      id: projected.id, name, category: projected.category, brand: projected.brand,
      unit: projected.unit, isWeighted: projected.isWeighted, gtin: projected.gtin, basePrice: projected.basePrice,
      aliases: commonName && commonName !== name ? [commonName] : [], icon: projected.icon, chains: projected.chains,
      conceptId: projected.conceptId, conceptFamily: projected.conceptFamily, conceptGroup: projected.conceptGroup ?? null, size: projected.size, sizeSource: projected.sizeSource, privateLabelOf: projected.privateLabelOf, manufacturer: projected.manufacturer, manufacturerKnown: projected.manufacturerKnown, verified: projected.verified,
      // Additive (docs/ALIASES.md, docs/PIPELINE-CONTRACT.md §2.1): the alias gtin(s) folded into this
      // product, only present when non-empty - a product with no reviewed alias carries no such field.
      ...(gtinAliases?.length ? { gtinAliases } : {}),
    };
  });
  const lostDecimals = dropLostDecimalSizes(products, sizeInfo);
  if (report && lostDecimals.length) report.lostDecimalSizes = lostDecimals;
  // A web-tier size its own price contradicts is dropped, not only reported (29.11, receipt audit 744: a 1 kg lookup
  // on an 80 g bag of garlic crystals): no size is refused on size, a wrong one is offered. The caller prints the warn line.
  const oddWebSizes = implausibleWebSizes(products);
  if (oddWebSizes.length) {
    const odd = new Set(oddWebSizes.map((r) => r.id));
    for (const p of products) if (odd.has(p.id)) { p.size = null; p.sizeSource = null; }
    if (report) report.oddWebSizes = oddWebSizes;
  }
  // A size read from a bare number is dropped when the product's price disagrees with it, or when too few peers can say.
  const packTotals = packWordTotals(products);
  if (report && packTotals.length) report.packTotals = packTotals;
  const bare = implausibleBareSizes(products, sizeInfo);
  for (const p of products) if (bare.dropped.has(p.id)) { p.size = null; p.sizeSource = null; }
  if (report) report.bareSizes = { kept: bare.kept, dropped: bare.dropped.size };
  // A barcode no chain gave a brand takes the brand its own name states, when the catalogue already knows that
  // brand (src/catalog/brandFromName.js, Naor 9.12.2026). After every reviewed and field brand is in place, and
  // `brand` only: nothing that reads config/products/brands.json sees it.
  const namedBrands = brandsFromNames(products, { notBrands: loadNotBrandWords() });
  for (const p of products) { const b = namedBrands.get(p.id); if (b && !p.brand) p.brand = b; }
  if (report) report.brandsFromNames = { filled: namedBrands.size, sample: products.filter((p) => namedBrands.has(p.id)).slice(0, 4).map((p) => `${p.id} ${p.name} -> ${p.brand}`) };
  // Concept products (weighted goods with no GTIN) are added on top, like private-label extras: they
  // never compete for the --max cap since they aren't in `entries`/`shared` at all.
  // The cards are priced from rows, and a barcoded row takes its fresh/frozen side from its product (rowConcept):
  // gtin -> the concept just projected for it. A barcode outside the published slice has no product to follow.
  const productConcepts = new Map(products.map((p) => [p.gtin, p.conceptId ?? null]));
  const concept = buildConceptProducts(chains, list, productConcepts);
  products.push(...concept.products);
  // Chains dropped for disagreeing are the signal that a concept's match rules or a chain's price file
  // moved; `report` lets the CLI print them without buildProducts having to know about the console.
  if (report) {
    report.conceptDisagreements = concept.disagreed;
    // Barcodes whose names tied between two concepts and that no reviewed record settled (conceptVote): left
    // without a concept, listed so a person can settle each in the concept rules or in verified.json.
    report.conceptVoteTies = products.filter((p) => p.gtin && !p.conceptId && conceptVoteTies.has(p.gtin)).map((p) => ({ id: p.id, name: p.name, tied: conceptVoteTies.get(p.gtin) }));
    // Products whose concept vote was won against typed names (typedRejection): review-queue items, one per product.
    // A fresh/frozen twin "rejection" settled by a state word is dropped when the product is published on that pair
    // (settledPair, pickConcept; products session 23.12.2026). Kept when no name stated a state, or when the product
    // ended with no concept or another one.
    report.typedRejections = products.filter((p) => p.gtin && conceptVoteRejected.has(p.gtin))
      .map((p) => ({ product: p, ...conceptVoteRejected.get(p.gtin) }))
      .filter((r) => !(r.settledPair && statePairs(list).get(r.product.conceptId) === r.settledPair));
    report.conceptBand = concept.band;
    // Every chain's raw name per published barcode, for the cross-checks (src/catalog/productChecks.js).
    report.namesByGtin = new Map(candidates.map(([gtin, g]) => [gtin, g.named]));
    // Every chain's raw `brand` field per barcode, for the attribute layer (src/catalog/attrs.js,
    // docs/ATTRS.md) - same shape and the same reason as namesByGtin above.
    report.brandsByGtin = new Map(candidates.map(([gtin, g]) => [gtin, g.brands]));
  }
  products.sort((a, b) => a.category.localeCompare(b.category, 'he') || a.name.localeCompare(b.name, 'he'));
  return products;
}

/** Hebrew department name for a shard slug - the reverse of DEPARTMENT_SLUGS, plus the `other` shard. */
const DEPARTMENT_NAME_BY_SLUG = { ...Object.fromEntries(Object.entries(DEPARTMENT_SLUGS).map(([name, slug]) => [slug, name])), [OTHER_DEPARTMENT_SLUG]: OTHER_DEPARTMENT_NAME };

/** Groups `products` into department shards (docs/PIPELINE-CONTRACT.md §2.1.1): one array per department
 * slug, containing exactly the products whose `category` is that department, in the same order they appear
 * in `products` (already sorted category-then-name by buildProducts, so a shard needs no re-sort). A product
 * whose category is missing or not one of the 13 known ones - a data bug, since categorize() itself always
 * returns one of them - lands in the `other` shard instead of being dropped, so every product ends up in
 * exactly one shard and none are silently lost. */
export function shardProductsByDepartment(products) {
  const bySlug = new Map();
  for (const p of products) {
    const slug = departmentSlug(p.category);
    if (!bySlug.has(slug)) bySlug.set(slug, []);
    bySlug.get(slug).push(p);
  }
  return bySlug;
}

/**
 * Writes data/products/<slug>.json (one per non-empty department shard) and data/products-index.json
 * describing them (docs/PIPELINE-CONTRACT.md §2.1.1) - the index is how a consumer discovers the shards
 * over HTTP without a `readdir`, the same reasoning as config/concepts/index.json
 * (src/catalog/concepts.js INDEX_FILE): a 14th department must become visible with no code change beyond
 * adding it to DEPARTMENT_SLUGS.
 *
 * A department that shipped a shard on a previous build and lost every product since must not leave a
 * stale file the new index no longer lists (docs/PIPELINE-CONTRACT.md §3: what is published must match
 * what is announced) - the same rule the CLI already applies to a chain with no catalog left below
 * (missingChainIds). Returns the department rows (id, name, file, count, bytes) so the caller can print a
 * size table and warn on an oversized shard without re-reading the files.
 */
export function writeProductShards(products, { productsDir = PRODUCTS_DIR, indexPath = PRODUCTS_INDEX_PATH, buildId = new Date().toISOString(), attrsVersion = null } = {}) {
  mkdirSync(productsDir, { recursive: true });
  const bySlug = shardProductsByDepartment(products);
  const rows = [];
  for (const [slug, items] of bySlug) {
    const file = path.join(productsDir, `${slug}.json`);
    // The shards are what a shopper's browser downloads (docs/PIPELINE-CONTRACT.md §2.1.1, 4 MB a shard) and no
    // client reads `attrs` yet; it stays in products.json, which the backend loads. +11% on every shard for a
    // field nobody renders is the wrong trade until a screen needs it (3.10).
    writeFileSync(file, JSON.stringify(items.map(({ attrs, ...rest }) => rest), null, 1) + '\n');
    rows.push({ id: slug, name: DEPARTMENT_NAME_BY_SLUG[slug] ?? slug, file: `products/${slug}.json`, count: items.length, bytes: statSync(file).size });
  }
  const keep = new Set(rows.map((r) => `${r.id}.json`));
  for (const file of readdirSync(productsDir)) {
    if (file.endsWith('.json') && !keep.has(file)) unlinkSync(path.join(productsDir, file));
  }
  rows.sort((a, b) => a.id.localeCompare(b.id));
  // attrsVersion (docs/ATTRS.md, docs/PIPELINE-CONTRACT.md §2.1): additive, only written when the caller
  // passes one - a hash of config/attributes.json + rules.json's form/diet/variant sections, so a consumer
  // (cartBackend's /health) can tell the extraction rules moved even on a day the product list did not.
  writeFileSync(indexPath, JSON.stringify({ version: 1, buildId, generatedAt: buildId, departments: rows, total: products.length, ...(attrsVersion ? { attrsVersion } : {}) }, null, 1) + '\n');
  return rows;
}

/**
 * A fresh-produce concept (category ירקות ופירות, docs/CONCEPTS.md §7) belongs only to a product whose reviewed
 * department is produce. When the label says otherwise - dried parsley in a shaker, canned mushrooms, diced
 * tomatoes, a mango drink - the concept's name would headline the card ("פטרוזיליה" over "מימון פטרוזיליה
 * במיכל") and the product would be offered as a substitute for the fresh thing. The concept is dropped and the
 * product keeps its department (23.9, Naor's report on the parsley spice). Every other category pairing is left
 * alone: a concept may legitimately sit in a neighbouring department (hummus in שימורים or מעדנייה).
 */
const FRESH_CONCEPT_CATEGORIES = new Set(['ירקות ופירות', 'בשר ועוף']);
/**
 * The general food/non-food guard (24.9, docs/CONCEPTS.md §12): a hair-dye shade named "דבש" (honey), "אגוז"
 * (walnut) or "קינמון" (cinnamon), or a hand cream named "שמן זית" (olive oil), really does carry the word -
 * this is not a word-boundary bug, the product genuinely says that word as its own word. What's wrong is that
 * the concept it names (category שימורים / חטיפים וממתקים, both food) is landing on a product the label put
 * in טיפוח ויופי, which is not food. The fix does not special-case cosmetics: a concept whose own category is
 * food is dropped from a product whose department is not food (FOOD_CATEGORIES, src/catalog/categorize.js),
 * and the mirror case - a concept from a non-food category surviving on a product the label put in a food
 * department - is dropped too. FRESH_CONCEPT_CATEGORIES above stays exactly as it was: its exact-department
 * match is strictly stronger than this rule (it also rejects a fresh-produce/meat concept sitting in a
 * DIFFERENT food department - e.g. a mushroom "steak" concept on a בשר ועוף product - which the food/non-food
 * boundary alone would let through, since both sides are food); this guard only adds the food/non-food
 * boundary on top, for the concepts FRESH_CONCEPT_CATEGORIES does not already decide.
 */
export function conceptForCategory(conceptId, category, list = defaultConcepts()) {
  if (!conceptId) return conceptId;
  const concept = conceptById(conceptId, list);
  if (!concept) return conceptId;
  // Extended to raw meat on 23.9 (evening): שניצל עוף / נתחי בקר are fresh cuts, and a product the label puts in
  // מעדנייה (nuggets, pastrami) or ירקות ופירות (portobello "steak" mushrooms) is not that cut.
  // Receipt audit 20.11: a concept that is itself a processed form (explicit kind "processed": chicken-nuggets,
  // mackerel-smoked, beef-jerky) is not a fresh cut, so the exact-department rule has nothing to protect - it
  // only took the concept away from the schnitzelonim the label (Naor, 27.9) put in מעדנייה. The food/non-food
  // boundary below still applies to it.
  if (FRESH_CONCEPT_CATEGORIES.has(concept.category) && category !== concept.category && concept.kind !== 'processed') return null;
  if (FOOD_CATEGORIES.has(concept.category) !== FOOD_CATEGORIES.has(category)) return null;
  return conceptId;
}

/** `conceptFamily` on a product (docs/CONCEPTS.md §10, docs/PIPELINE-CONTRACT.md §2.1): the sub-category
 * inside a department ("פטריות" → שמפיניון/פורטובלו) so the storefront can filter without re-deriving
 * anything (src/catalog/concepts.js familiesForCategory). `null` only when the product has no conceptId.
 * Computed from the FINAL conceptId (after conceptForCategory's guard), never the pre-guard one, so a
 * product whose concept was dropped there loses its family too instead of keeping a stale one. */
export function conceptFamilyFor(conceptId, list = defaultConcepts()) {
  if (!conceptId) return null;
  const concept = conceptById(conceptId, list);
  return concept ? resolveFamily(concept, list) : null;
}

/** `conceptGroup` on a product (docs/CONCEPTS.md §17, docs/PIPELINE-CONTRACT.md §2.1, Naor 14.10): the
 * optional level between the department and the family ("גבינות" above בולגרית / גבינה לבנה / קוטג'),
 * read off the concept's `group` that loadConcepts resolved from families.json. `null` when the product
 * has no conceptId AND when its family sits directly under the department - unlike conceptFamily, a null
 * here does not mean "no concept". Same FINAL-conceptId discipline as conceptFamilyFor. */
export function conceptGroupFor(conceptId, list = defaultConcepts(), productCategory = undefined) {
  if (!conceptId) return null;
  const concept = conceptById(conceptId, list);
  if (!concept?.group) return null;
  // A group is a shelf INSIDE the product's department. When the chains shelve a product in another
  // department than its concept's (a pantry-concept jar filed under dairy), the concept's group would
  // put a "בצקים קפואים" chip in the dairy aisle - 232 products, 0.7%, on the 16.10 publish. The
  // family still travels (conceptFamily keeps its 23.9 semantics); the group does not.
  if (productCategory !== undefined && concept.category !== productCategory) return null;
  return concept.group;
}

/** Shufersal: the site's own product code replaces the formula-derived one; a barcode the site does not
 *  know is not sold online (scripts/resolve-shufersal-codes.mjs). Unchecked barcodes keep the formula. */
export function applySiteCodes(item, codes) {
  const entry = codes?.items?.[item.gtin];
  if (!entry || entry.error) return item;
  if (entry.code === null) return { ...item, inStock: false, siteCode: null };
  return { ...item, storeItemId: entry.code, siteCode: entry.code };
}

// quantity/unitOfMeasure/unitQty/unitPrice (priceXml.js buildCatalogFromFiles, 10.10.2026,
// size-from-chain-fields) exist only to feed sizeFromChainFields inside build-products itself;
// they have no use in the PUBLISHED per-chain catalog and slimCatalog must not let them ride
// along just because it spreads the rest of the item (docs/PIPELINE-CONTRACT.md is additive but
// these were never meant to reach it - see the field's own comment in priceXml.js).
const CHAIN_FIELD_EXTRAS = ['quantity', 'unitOfMeasure', 'unitQty', 'unitPrice'];
const dropChainFieldExtras = (item) => {
  const out = { ...item };
  for (const k of CHAIN_FIELD_EXTRAS) delete out[k];
  return out;
};

export function slimCatalog(chainId, { catalog, online, codes }, gtins, { conceptPrices = new Map(), conceptList, status, productConcepts = null, ownLabelOf = null } = {}) {
  const byGtin = new Map();
  // `ownLabelOf` (gtin -> the family head a product is the own label of, additive option 22.11): the 'brand' signal
  // marks a row only when its product passed the one-family test (ownLabelSignal). Without the map it marks none.
  const ownLabelRow = (item) => {
    const signal = ownLabelSignal(item, chainId);
    return WEAK_OWN_LABEL.has(signal) ? ownLabelOf?.get(item.gtin) === familyHead(chainId) : signal != null;
  };
  // Price rule (17.9.2026): prices come ONLY from the price file the chain publishes under the
  // transparency regulations. The storefront API overlay never sets a price: it verifies the file
  // (mismatch statistics kept in source.online.verify), marks what the online store does not sell
  // (inStock) and contributes product images. Products the overlay knows but the file does not are
  // not added - no published price, no price shown.
  for (const item of catalog.items) if (item.gtin && gtins.has(item.gtin)) byGtin.set(item.gtin, applySiteCodes({ ...(online ? { ...dropChainFieldExtras(item), inStock: false, onlinePrice: false } : dropChainFieldExtras(item)), ...(ownLabelRow(item) ? { privateLabel: true } : {}) }, codes));
  // Concept products (weighted goods, docs/CONCEPTS.md follow-up 19.9.2026): every item that assigns to an
  // emitted concept rides along, tagged with conceptId so MappingEngine can resolve it.
  //
  // A weighed row that also carries a barcode is tagged in place rather than skipped (24.9). Until the
  // 3-chain threshold was lifted, those rows were almost never in `gtins` - a chain's loose produce is sold
  // by one chain under its own barcode - so they fell to the concept path and got their tag. Publishing
  // every product sent them down the GTIN path instead, where they were included untagged, and the concept
  // card lost the chains that actually sell it: "פטריות פורטובלו" shipped with a price at one chain out of
  // three in its own `sources`, and "ענבים שחורים" with none out of five, which the customer read as "no
  // chain sells this". The earlier note here said a barcoded item never gets a conceptId to save bytes;
  // correctness wins, and it costs only the few hundred weighed produce rows per chain.
  //
  // MappingEngine prices a concept line from the chain's *cheapest* item carrying the conceptId, so this
  // is where a customer's basket actually gets its number and it has to admit exactly what
  // buildConceptProducts would have priced from: the same `conceptItemCandidate` gate, plus the published
  // basePrice as the band. Without the band a chain dropped for disagreeing would still price carts off
  // the row it was dropped for - Osher Ad's 1.90 "קישוא קרעה" against a 9.90 median - and the product card
  // and the cart line would disagree about what a kilo costs.
  const conceptExtras = [];
  if (conceptPrices.size) {
    const list = conceptList ?? defaultConcepts();
    for (const item of catalog.items) {
      if (!conceptItemCandidate(item)) continue;
      // `productConcepts` (gtin -> the product's conceptId, additive option 20.11): a barcoded row is tagged on
      // its product's side of a fresh/frozen pair, so one barcode is never fresh at one chain and frozen at the
      // next (rowConcept). Without the map the row is read from its own name alone, as before.
      const conceptId = rowConcept(item, list, productConcepts);
      if (conceptId == null || packerOutOfPlace(item, conceptId, list)) continue;
      if (!withinConceptBand(item.price, conceptPrices.get(conceptId))) continue;
      if (item.gtin && byGtin.has(item.gtin)) { byGtin.set(item.gtin, { ...byGtin.get(item.gtin), conceptId }); continue; }
      conceptExtras.push({ ...dropChainFieldExtras(item), conceptId, unit: 'ק"ג' });
    }
  }
  const verify = { compared: 0, identical: 0, examples: [] };
  for (const [gtin, p] of Object.entries(online?.items ?? {})) {
    const base = byGtin.get(gtin);
    if (!base) continue;
    if (base.price != null && p.price != null) {
      verify.compared++;
      if (Math.abs(base.price - p.price) < 0.005) verify.identical++;
      else if (verify.examples.length < 20) verify.examples.push({ gtin, file: base.price, site: p.price });
    }
    byGtin.set(gtin, { ...base, sitePrice: p.price ?? null, inStock: p.inStock !== false, isWeighted: p.isWeighted ?? base.isWeighted, image: p.image ?? base.image ?? null, onlinePrice: true });
  }
  const mismatchPct = verify.compared ? Math.round((1000 * (verify.compared - verify.identical)) / verify.compared) / 10 : null;
  return {
    chainId, storeId: catalog.storeId ?? null, generatedAt: new Date().toISOString(), sourceDate: catalog.sourceDate ?? null,
    // Fields from `status` (this chain's entry in data/pipeline-status.json, docs/PIPELINE-CONTRACT.md
    // §2.4) - additive, 22.9. A chain with no entry (no status file at all, or the chain simply isn't
    // listed in one yet) is "ok": that is what every build looked like before this file existed.
    // `failedSince`/`fetchedAt` ride along even when `status` is "ok" so a consumer always has them.
    // The file on disk outranks the status entry: a catalog.full.json downloaded after failedSince
    // means the chain recovered (a later fetch that could not publish), so it is "ok" whatever a stale
    // entry says (22.9: two recovered chains wore the red asterisk on today's prices).
    ...(() => {
      const failed = status?.status === 'failed';
      const recovered = failed && status?.failedSince && catalog.generatedAt && Date.parse(catalog.generatedAt) > Date.parse(status.failedSince);
      // A catalogue with no rows is never "ok" (20.12.2026: four chains went out empty and "ok" for two days).
      const empty = byGtin.size + conceptExtras.length === 0;
      if (empty) return { fetchStatus: 'failed', failedSince: status?.failedSince ?? catalog.generatedAt ?? null, fetchedAt: status?.fetchedAt ?? null };
      return {
        fetchStatus: failed && !recovered ? 'failed' : 'ok',
        failedSince: failed && !recovered ? (status?.failedSince ?? null) : null,
        fetchedAt: recovered ? catalog.generatedAt : (status?.fetchedAt ?? null),
      };
    })(),
    priceSource: 'file',
    source: { ...(catalog.source ?? {}), siteCodes: codes ? { fetchedAt: codes.fetchedAt, known: Object.values(codes.items).filter((c) => c.code).length, notOnSite: Object.values(codes.items).filter((c) => c.code === null).length } : null, online: online ? { fetchedAt: online.fetchedAt, items: Object.keys(online.items).length, verify: { compared: verify.compared, identical: verify.identical, mismatchPct, examples: verify.examples } } : null },
    items: [...byGtin.values(), ...conceptExtras],
  };
}

/** Loose produce is published under a shared code scheme, 7290000000 plus three digits: lettuce is 978 and
 * parsley 985 at six chains, mushrooms 374 and garlic 411 at five, so these codes do key across chains. But
 * a chain may reuse a number from that range for something of its own - 176 is cauliflower at Shufersal, a
 * challah at Hatzi Hinam and a delivery fee at Carrefour; 695 is cucumber at Yochananof and asparagus at
 * Osher Ad. Merged as one barcode, the product took its name from one chain and its concept from another,
 * and the site showed a card called "מלפפון" labelled "אספרגוס" (Naor, 28.9).
 *
 * So for a code in that range whose chain families name different concepts, the families that agree with
 * a strict majority keep the code, and every other family's row loses it (gtin null) - the same standing as
 * the chain's own short internal codes. A weighed row still reaches its concept card through the concept
 * path; it only stops being merged with, or standing beside, someone else's product. With no strict majority
 * (one family against one) no family keeps it. Only concepts count: a family whose name assigns none never
 * disagrees. */
const SHARED_PRODUCE_CODE = /^7290000000\d{3}$/;
const PRODUCE_DEPARTMENT = 'ירקות ופירות';
/* How a loose produce row is sold, not what it is: never a word two names "share". */
const GENERIC_PRODUCE_WORDS = new Set(['ארוז', 'ארוזה', 'ארוזימ', 'טרי', 'טריה', 'מגש', 'במגש', 'במגשית', 'מגשית', 'יח', 'ליח', 'מארז', 'שקית', 'בשקית', 'כשר', 'א', 'אא']);
export function demoteClashingSharedCodes(chains, list = defaultConcepts()) {
  const byCode = new Map(); // code -> Map(familyHead -> conceptId)
  const byDept = new Map(); // code -> Map(familyHead -> true when the name reads as a produce name)
  for (const [chainId, { catalog }] of Object.entries(chains)) {
    for (const item of catalog.items) {
      if (!item.gtin || !SHARED_PRODUCE_CODE.test(item.gtin) || !item.name) continue;
      const stripped = stripManufacturer(item.name, manufacturerCandidates(item), list);
      const conceptId = assignConcept(stripped, list);
      const head = familyHead(chainId);
      // 27.11.2026, receipt audit r5 (ruling 10 round): a name with no concept never disagrees on a CONCEPT, but it can
      // disagree on the DEPARTMENT - a drone and a delivery fee filed under produce PLU 91 beside "פלפל אדום".
      // The department a name reads as by itself (its concept's, else the keyword rules'); the words it holds, to
      // tell a produce name the keyword rules do not know ("תירס החוף ארוז", read as canned) from a foreign one.
      const dept = conceptId ? (conceptById(conceptId, list)?.category ?? categorize(item.name)) : categorize(item.name);
      const depts = byDept.get(item.gtin) ?? new Map();
      if (!depts.has(head)) depts.set(head, { produce: dept === PRODUCE_DEPARTMENT, words: identityWords(item, list).filter((w) => !GENERIC_PRODUCE_WORDS.has(w)) });
      byDept.set(item.gtin, depts);
      if (!conceptId) continue;
      const fams = byCode.get(item.gtin) ?? new Map();
      if (!fams.has(head)) fams.set(head, conceptId);
      byCode.set(item.gtin, fams);
    }
  }
  const demote = new Map(); // code -> Set(familyHead) that loses it
  // A shared produce code belongs to produce: the families whose name is not a produce name lose it when at least one
  // family's is (the produce families keep it; a clash among them is the concept vote below).
  for (const [code, depts] of byDept) {
    // a name another family on the code shares a word with is read as produce too (two chains saying "תירס" settle it)
    const shares = (h, w) => [...depts].some(([o, v]) => o !== h && v.words.some((x) => sameWord(w, x, true) || sameWord(x, w, true)));
    const isProduce = new Map([...depts].map(([h, v]) => [h, v.produce || v.words.some((w) => shares(h, w))]));
    if (![...isProduce.values()].some(Boolean) || [...isProduce.values()].every(Boolean)) continue;
    demote.set(code, new Set([...isProduce].filter(([, yes]) => !yes).map(([h]) => h)));
  }
  for (const [code, fams] of byCode) {
    if (new Set(fams.values()).size < 2) continue;
    const votes = new Map();
    for (const c of fams.values()) votes.set(c, (votes.get(c) ?? 0) + 1);
    const [top, n] = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
    const majority = n * 2 > fams.size ? top : null;
    demote.set(code, new Set([...(demote.get(code) ?? []), ...[...fams].filter(([, c]) => c !== majority).map(([head]) => head)]));
  }
  const demoted = [];
  for (const [chainId, data] of Object.entries(chains)) {
    const head = familyHead(chainId);
    for (const item of data.catalog.items) {
      if (item.gtin && demote.get(item.gtin)?.has(head)) { demoted.push({ chain: chainId, code: item.gtin, name: item.name }); item.gtin = null; }
    }
    for (const code of Object.keys(data.online?.items ?? {})) if (demote.get(code)?.has(head)) delete data.online.items[code];
  }
  return demoted;
}

/** config/products/foreign-barcode-rows.json (Naor 14.12.2026, "מאשר את שתיהן"): reviewed rows where one chain family
 *  publishes a barcode for an entirely different product (amba spice on the pumpkin code). Tolerant of a missing file;
 *  a malformed entry is skipped with a warning (one product never blocks the publish). */
export function loadForeignBarcodeRows(filePath = path.join(ROOT, 'config', 'products', 'foreign-barcode-rows.json'), warn = (m) => console.error(m)) {
  if (!existsSync(filePath)) return [];
  const raw = JSON.parse(readFileSync(filePath, 'utf8'));
  const rows = Array.isArray(raw) ? raw : raw.rows ?? [];
  return rows.filter((r) => {
    const ok = r && typeof r.gtin === 'string' && /^\d+$/.test(r.gtin) && typeof r.chain === 'string' && r.chain && typeof r.name === 'string' && r.name.trim();
    if (!ok) warn(`foreign-barcode-rows: skipped a malformed entry ${JSON.stringify(r)}`);
    return ok;
  });
}

/** Takes each listed family's row off its barcode (gtin null, like demoteClashingSharedCodes) while the chain still writes
 *  the listed name; the row stays in the chain's catalog as an internal item. Returns what it took off and the entries that
 *  matched no row today (the chain fixed its file, or stopped selling it). */
export function applyForeignBarcodeRows(chains, rows = loadForeignBarcodeRows()) {
  const norm = (n) => String(n ?? '').replace(/\s+/g, ' ').trim();
  const byGtin = new Map();
  for (const r of rows) byGtin.set(r.gtin, [...(byGtin.get(r.gtin) ?? []), r]);
  const dropped = [];
  const hit = new Set();
  for (const [chainId, data] of Object.entries(chains)) {
    const head = familyHead(chainId);
    for (const item of data.catalog.items) {
      const r = item.gtin && byGtin.get(item.gtin)?.find((x) => x.chain === head && norm(item.name).includes(norm(x.name)));
      if (!r) continue;
      hit.add(r);
      dropped.push({ chain: chainId, gtin: item.gtin, name: item.name, price: item.price ?? null });
      if (data.online?.items) delete data.online.items[item.gtin];
      item.gtin = null;
    }
  }
  return { dropped, stale: rows.filter((r) => !hit.has(r)) };
}

/**
 * Weighed in-store codes two chains use for two different products (main session 22.12.2026; products' list: Hazi Hinam
 * lamb fat and Tiv Taam veal fillet on 7290008834810, mozzarella and peanuts on 7290000004815, frozen drumsticks and
 * challah on 7290006719058). Merged, the product's names contradict, it gets no concept, and every row of it is lost to
 * its concept card. demoteClashingSharedCodes settles this for the shared produce range; this is the same split for every
 * other barcode that at least one chain sells by weight, on the strict evidence main approved:
 *   - the chain families' names fall into clusters that share no identity word (identityWords / sameWord: manufacturer
 *     stripped, selling-form words dropped, a cut last word read as a prefix) - spellings of one product share a word
 *     or a concept, and two clusters of one group are never split (קשקבל / קאשקבל, לבנה / לאבנה);
 *   - every family of every cluster that names a concept names one with a GROUP, and no two clusters share a group (a
 *     concept with no group proves no difference: the cheese tapas platter against "פינצוס פלפלונים+גב." is queued).
 * Then the cluster of a strict majority of the families keeps the code and the WEIGHED rows of every other family leave
 * it (gtin null, like the produce codes): a weighed row with a concept is priced on its concept card. With no strict
 * majority every weighed row leaves it. A row sold by the unit always keeps its barcode (it is a packaged product).
 * No row is left without a card: a cluster may leave only when every weighed row of it reads as a concept that has a
 * card (cardMinFamilies families sell that concept by weight, read from the names as the cards read them). One cluster
 * that may not leave keeps the code whatever the majority; two or more and nothing is split (queued instead).
 * What the rule leaves is returned as `queue` for the review queue (`barcode-collision`), for products to settle in
 * config/products/foreign-barcode-rows.json one by one: clusters of names that share no word once the words common to
 * many names are set aside (גבינה, טרי, פילה: in 1000 names or more), whose concepts differ or prices are 2x apart.
 * Mutates the rows; returns { demoted, queue }.
 */
const COMMON_WORD_NAMES = 1000;
export function splitForeignWeighedCodes(chains, list = defaultConcepts(), { commonWordNames = COMMON_WORD_NAMES } = {}) {
  // Cheap pass first: which barcodes are sold by two families or more, one of them by weight. Only those are read.
  const rowsByCode = new Map(); // code -> Map(familyHead -> { chainId, item, weighed })
  const wordNames = new Map(); // word -> how many names hold it
  for (const [chainId, { catalog }] of Object.entries(chains)) {
    for (const item of catalog.items) {
      if (!item.name) continue;
      for (const w of new Set(normalizeText(item.name).split(' ').filter(Boolean).map(stem))) wordNames.set(w, (wordNames.get(w) ?? 0) + 1);
      if (!item.gtin) continue;
      const fams = rowsByCode.get(item.gtin) ?? new Map();
      const head = familyHead(chainId);
      const f = fams.get(head);
      if (f) f.weighed ||= Boolean(item.isWeighted);
      else fams.set(head, { chainId, item, weighed: Boolean(item.isWeighted) });
      rowsByCode.set(item.gtin, fams);
    }
  }
  const byCode = new Map(); // code -> Map(familyHead -> { chainId, name, price, weighed, words, conceptId })
  for (const [code, fams] of rowsByCode) {
    if (fams.size < 2 || ![...fams.values()].some((f) => f.weighed)) continue;
    byCode.set(code, new Map([...fams].map(([head, { chainId, item, weighed }]) => [head, {
      chainId, name: item.name, price: Number(item.price) || null, weighed, words: identityWords(item, list),
      conceptId: assignConcept(stripManufacturer(item.name, manufacturerCandidates(item), list), list),
    }])));
  }
  // The concept cards as buildConceptProducts builds them from these rows (a card reads every weighed row, barcoded or
  // not, so the split moves no row on or off a card - it only decides which rows still make the barcode's product).
  // Built only when some barcode could be split.
  let cards = null;
  const share = (a, b) => a.some((w, i) => b.some((x, j) => sameWord(w, x, i === a.length - 1) || sameWord(x, w, j === b.length - 1)));
  const rare = (ws) => ws.filter((w) => (wordNames.get(w) ?? 0) < commonWordNames);
  const hasCard = (c) => {
    cards ??= new Set(buildConceptProducts(chains, list).products.map((p) => p.conceptId));
    return !!c && cards.has(c);
  };
  const clustersOf = (fams, words) => {
    const heads = [...fams.keys()];
    const root = new Map(heads.map((h) => [h, h]));
    const find = (h) => (root.get(h) === h ? h : find(root.get(h)));
    for (let i = 0; i < heads.length; i++) for (let j = i + 1; j < heads.length; j++) {
      if (share(words(fams.get(heads[i])), words(fams.get(heads[j])))) root.set(find(heads[i]), find(heads[j]));
    }
    const out = new Map();
    for (const h of heads) out.set(find(h), [...(out.get(find(h)) ?? []), h]);
    return [...out.values()];
  };
  const demote = new Map(); // code -> Set(familyHead) whose weighed rows leave it
  const queue = [];
  for (const [code, fams] of byCode) {
    if (fams.size < 2 || ![...fams.values()].some((f) => f.weighed)) continue;
    const describe = (hs) => {
      const concepts = hs.map((h) => fams.get(h).conceptId).filter(Boolean);
      const groups = concepts.map((c) => conceptGroupFor(c, list)?.id ?? null);
      const mayLeave = () => hs.every((h) => !fams.get(h).weighed || hasCard(fams.get(h).conceptId));
      return { heads: hs, concepts: new Set(concepts), groups: new Set(groups.filter(Boolean)), ungrouped: groups.some((g) => !g), mayLeave };
    };
    const parts = clustersOf(fams, (f) => f.words).map(describe);
    if (parts.length > 1) {
      const disjoint = parts.every((a, i) => parts.every((b, j) => i === j || ![...a.groups].some((g) => b.groups.has(g))));
      const grouped = disjoint && parts.every((pt) => pt.groups.size && !pt.ungrouped);
      const stuck = grouped ? parts.filter((pt) => !pt.mayLeave()) : [];
      if (grouped && stuck.length <= 1) {
        const top = stuck[0] ?? parts.find((pt) => pt.heads.length * 2 > fams.size) ?? null;
        demote.set(code, new Set(parts.filter((pt) => pt !== top).flatMap((pt) => pt.heads)));
        continue;
      }
    }
    const loose = clustersOf(fams, (f) => rare(f.words)).map(describe);
    if (loose.length < 2) continue;
    const rows = [...fams.values()];
    const conceptsDiffer = new Set(loose.flatMap((pt) => [...pt.concepts])).size > 1;
    // (kilo prices compare only between weighed rows: a 2 kg bag sold by the unit is no price gap)
    const prices = rows.filter((r) => r.weighed).map((r) => r.price).filter((x) => x > 0);
    const apart = prices.length > 1 && Math.max(...prices) >= 2 * Math.min(...prices);
    const forms = new Set(rows.map((r) => r.weighed)).size > 1;
    // (weighed against a unit only when a side reads as no concept - a bottle deposit on a lemon's code; one concept sold
    // by weight at one chain and by the unit at another, under two spellings, is one product)
    const unread = forms && loose.some((pt) => !pt.concepts.size);
    if (conceptsDiffer || apart || unread) {
      queue.push({ gtin: code, reason: [conceptsDiffer && 'concepts differ', apart && 'prices 2x apart', forms && 'weighed against unit'].filter(Boolean).join(', '),
        groupsDiffer: loose.every((a, i) => loose.every((b, j) => i === j || ![...a.groups].some((g) => b.groups.has(g)))),
        clusters: loose.map((pt) => pt.heads.map((h) => { const r = fams.get(h); return { chain: r.chainId, name: r.name, price: r.price, weighed: r.weighed, conceptId: r.conceptId }; })) });
    }
  }
  const demoted = [];
  for (const [chainId, data] of Object.entries(chains)) {
    const head = familyHead(chainId);
    for (const item of data.catalog.items) {
      if (item.gtin && item.isWeighted && demote.get(item.gtin)?.has(head)) { demoted.push({ chain: chainId, code: item.gtin, name: item.name, price: item.price ?? null }); item.gtin = null; }
    }
    // (the chain's online price of a code it no longer sells under that barcode goes with it)
    for (const code of Object.keys(data.online?.items ?? {})) {
      if (demote.get(code)?.has(head) && !data.catalog.items.some((i) => i.gtin === code)) delete data.online.items[code];
    }
  }
  return { demoted, queue };
}

/**
 * A chain's SHORT code for a weighed item is often the tail of the barcode the other chains publish for the same
 * item: Victory files Dean's Moroccan olive as 9077490 where Shufersal and Hatzi Hinam file 7290009077490, and
 * Yochananof files Tnuva's parmesan as 46563 where four chains file 7290000046563. With no barcode the row was
 * only ever its concept card's cheapest kilo, and the product itself read "not sold" at the chain a receipt for
 * it came from (receipt audit 20.11).
 *
 * A short code is also a number each chain is free to use for anything (Victory's 1664384 is beef bones,
 * 7290001664384 is Hatzi Hinam's veal fillet), so nothing is padded blindly. A row gets the barcode only on
 * evidence inside the published files, all of it:
 *   - the row is sold by weight, has no barcode, and its code is 5 to 7 digits;
 *   - 729 + the code, zero-padded to 13 digits, passes the GS1 check digit;
 *   - another chain family publishes that barcode on a weighed row, and this family does not (a family that
 *     files both the short code and the barcode is telling us they are two items);
 *   - the two names agree on the product: neither is fresh where the other is frozen or organic where the other
 *     is not, their concepts do not differ, their kilo prices are within the concept band of each other, and
 *     every identity word of the shorter name is in the longer one (identityWords: manufacturer stripped,
 *     selling-form words dropped, a cut last word read as a prefix). A name of one word agrees with too much
 *     ("זיתים" is every olive), so the shorter name needs two words unless the two names are the same.
 *
 * The row keeps `code` and `storeItemId` (what the chain's site and till know it by); only `gtin` is set, which
 * is what groups it with the other chains' rows. Mutates the rows, returns what it linked. No alias between two
 * BARCODES is ever made here (that is config/products/aliases.json, reviewed by a person).
 */
const SHORT_CHAIN_CODE = /^\d{5,7}$/;
/** 729 + the code zero-padded to 13 digits when the GS1 check digit holds, else null. */
export const paddedIsraeliBarcode = (code) => {
  const padded = `729${String(code).padStart(10, '0')}`;
  return SHORT_CHAIN_CODE.test(String(code)) && gtinCheckDigitOk(padded) ? padded : null;
};
/* How the kilo is sold, not what it is. */
const SELLING_FORM_WORDS = new Set(['במשקל', 'משקל', 'שקיל', 'בשקילה', 'לשקילה', 'קג', 'לקג', 'ק', 'מחיר', 'לפי', 'בסגנונ', 'סגנונ']);
const identityWords = (item, list) => normalizeText(stripManufacturer(item.name, manufacturerCandidates(item), list))
  .split(' ').filter((t) => t && !SELLING_FORM_WORDS.has(t)).map(stem);
/* The same word, or the LAST word of a name cut short ("זית מבוקע/חרוזית/יוו"): three letters or more that begin the other. */
const sameWord = (a, b, aIsLast) => a === b || (aIsLast && a.length >= 3 && b.startsWith(a));
const wordsWithin = (small, large) => small.every((w, i) => large.some((x, j) => sameWord(w, x, i === small.length - 1) || sameWord(x, w, j === large.length - 1)));
const namesAgree = (a, b) => {
  if (!a.length || !b.length) return false;
  const [small, large] = a.length <= b.length ? [a, b] : [b, a];
  if (!wordsWithin(small, large)) return false;
  return small.length >= 2 || (large.length === 1);
};
/**
 * Ruling 9 (Naor 22.11.2026), the SHORT weighed codes: a row that passes every test above except the NAME test is
 * never linked on its own. It is written to the review queue (`queue`, data/local/strong-alias-queue.json
 * `shortCodeQueue`, never published) with its evidence, and a person decides. A person's accept is an entry of
 * `shortCodeLinks` in config/products/aliases.json ({ chain, code, gtin, why, since }; loadShortCodeLinks), passed
 * here as `reviewed`: the row is linked on the next build by this same function - one code path with the evidence
 * links - provided it is still a short weighed code of that chain, 729 + the code is the entry's barcode, and the
 * chain's family does not publish that barcode itself. Nothing is added to namesAgree and the one-word guard stays.
 */
const REVIEWED_LINK_KEY = (chainId, code) => `${chainId}|${code}`;
export function loadShortCodeLinks(filePath = ALIASES_PATH) {
  if (!existsSync(filePath)) return [];
  const links = JSON.parse(readFileSync(filePath, 'utf8')).shortCodeLinks ?? [];
  const seen = new Set();
  for (const l of links) {
    if (!l?.chain || paddedIsraeliBarcode(l.code) !== l.gtin) throw new Error(`short code link ${l?.chain} ${l?.code} -> ${l?.gtin}: gtin must be 729 + the code zero-padded to 13 digits with a valid check digit`);
    const key = REVIEWED_LINK_KEY(l.chain, l.code);
    if (seen.has(key)) throw new Error(`short code link ${l.chain} ${l.code}: used twice`);
    seen.add(key);
  }
  return links;
}
export function linkShortWeighedCodes(chains, list = defaultConcepts(), { reviewed = [], queue = null } = {}) {
  const pairs = statePairs(list);
  const freshSide = (conceptId) => pairs.get(conceptId)?.fresh ?? conceptId;
  const read = (item) => {
    const stripped = stripManufacturer(item.name, manufacturerCandidates(item), list);
    return { words: identityWords(item, list), conceptId: assignConcept(stripped, list), state: stateOfName(stripped), organic: ORGANIC_RE.test(item.name), price: item.price };
  };
  const accepted = new Map(reviewed.map((l) => [REVIEWED_LINK_KEY(l.chain, l.code), l]));
  const candidates = []; // { chainId, item, padded }
  const wanted = new Set();
  for (const [chainId, { catalog }] of Object.entries(chains)) {
    for (const item of catalog.items) {
      if (item.gtin || !conceptItemCandidate(item)) continue;
      const padded = paddedIsraeliBarcode(item.code);
      if (!padded) continue;
      candidates.push({ chainId, item, padded });
      wanted.add(padded);
    }
  }
  if (!candidates.length) return [];
  const published = new Map(); // barcode -> [{ head, item }] of every row that carries it
  for (const [chainId, { catalog }] of Object.entries(chains)) {
    for (const item of catalog.items) if (item.gtin && wanted.has(item.gtin) && item.name) published.set(item.gtin, [...(published.get(item.gtin) ?? []), { head: familyHead(chainId), item }]);
  }
  const linked = [];
  for (const { chainId, item, padded } of candidates) {
    const rows = published.get(padded) ?? [];
    const head = familyHead(chainId);
    if (rows.some((r) => r.head === head)) continue;
    const review = accepted.get(REVIEWED_LINK_KEY(chainId, item.code));
    if (!rows.length) {
      if (review) console.log(`short code link ${chainId} ${item.code}: skipped, no other family publishes ${padded} any more`);
      continue;
    }
    const own = read(item);
    // Every test but the name: the same tests as before, now split so a name-only refusal can be queued.
    const sameThing = (r) => {
      if (!conceptItemCandidate(r.item)) return null;
      const other = read(r.item);
      if (own.organic !== other.organic) return null;
      if (own.state && other.state && own.state !== other.state) return null;
      if (own.conceptId && other.conceptId && freshSide(own.conceptId) !== freshSide(other.conceptId)) return null;
      return withinConceptBand(own.price, other.price) ? other : null;
    };
    const same = rows.map((r) => ({ r, other: sameThing(r) })).filter((x) => x.other);
    // A reviewed accept (a person said the names are the same thing) still has to pass every other test it was
    // accepted on - chains reuse short codes, so a stale accept must not link a reassigned code.
    if (review && review.gtin === padded) {
      if (same.length) {
        linked.push({ chain: chainId, code: item.code, gtin: padded, name: item.name, as: same[0].r.item.name, reviewed: true });
        item.gtin = padded;
      } else console.log(`short code link ${chainId} ${item.code}: skipped, it no longer passes the organic/state/concept/kilo-price tests`);
      continue;
    }
    const witness = same.find((x) => namesAgree(own.words, x.other.words));
    if (witness) {
      linked.push({ chain: chainId, code: item.code, gtin: padded, name: item.name, as: witness.r.item.name });
      item.gtin = padded;
    } else if (same.length && queue) {
      queue.push({
        rule: 'short-code-name-only', reason: 'name', chain: chainId, code: item.code, gtin: padded,
        name: item.name, price: item.price, conceptId: own.conceptId ?? null, words: own.words,
        candidates: same.map(({ r, other }) => ({ family: r.head, name: r.item.name, price: r.item.price, conceptId: other.conceptId ?? null, words: other.words })),
        accept: { chain: chainId, code: item.code, gtin: padded },
      });
    }
  }
  return linked;
}

/** A weighed card already carries every chain's loose kilo of its concept, yet a chain that published that
 * kilo under a 13-digit code also got a product of its own beside the card: searching "מלפפון" showed the
 * card and then "מלפפון" again, "רק בשופרסל", "רק בחצי חינם" (Naor, 28.9 - 138 such cards across the produce
 * aisle). Before 23.9 the 3-chain floor hid them; publishing every product brought them back as duplicates.
 *
 * Such a product folds into the card: it leaves products.json and its rows lose the code, so they ride along
 * as the card's concept rows exactly like a chain's internal produce codes - the card, its sources and the
 * basket price are unchanged. Each row keeps the barcode it lost as `foldedGtin` (additive, 22.11). Only a product that IS the card folds: every row sold by weight and admitted
 * by conceptItemCandidate (so never organic), priced inside the card's band, and a name that is the
 * concept's own name, a synonym, or a name some chain already prices the card by, once the packaging words
 * are gone ("מלפפון ארוז", "עגבניה (ק)", "תפוח עץ סמיט"). Several chains sharing one produce code fold the
 * same way - "גזר ארוז" at four chains is the carrot card again.
 * A variety keeps its card - "תפוח עץ גאלה", "מלון גולדן סוויט" are what a shopper searches for by name.
 * Nobody stores these product ids yet (Naor, 28.9), which is what makes removing them safe today. */
const PACKAGING_WORDS = /(^| )(ארוז(ה|ימ|ות)?|מובחר(ת|ימ|ות)?|ישראל(י|ית)?|טרי(ה|ימ|ות)?|במשקל|משקל|בתפזורת|תפזורת|ברשת|יח|יחידה|יחידות|לק"?ג|ק"?ג|קג|ק|גדול(ה|ימ)?|רגיל(ה|ימ)?|אוצר הארצ|שטופ(ה|ימ)?|נקי(ה|ימ)?|שקיל|מחיר|לפי|דג|\d+)(?= |$)/g;
const produceCore = (s) => {
  // The same product in each chain's spelling: "תפו\"א"/"תפוא" is "תפוח אדמה", and "תפוח עץ X" is "תפוח X".
  let t = normalizeText(s).replace(/[()*.,\-]/g, ' ').replace(/(^| )תפו"?א(?= |$)/g, '$1תפוח אדמה').replace(/(^| )תפוח עצ(?= |$)/g, '$1תפוח');
  for (let prev = null; prev !== t;) { prev = t; t = t.replace(PACKAGING_WORDS, ' '); }
  return t.replace(/\s+/g, ' ').trim();
};
export function foldIntoConceptCards(products, chains, list = defaultConcepts()) {
  const cards = new Map(products.filter((p) => p.kind === 'concept').map((p) => [p.conceptId, p]));
  if (!cards.size) return { products, folded: [] };
  const rows = new Map(); // gtin -> [{ chainId, item }]
  for (const [chainId, { catalog }] of Object.entries(chains)) {
    for (const item of catalog.items) if (item.gtin) rows.set(item.gtin, [...(rows.get(item.gtin) ?? []), { chainId, item }]);
  }
  const fold = new Set();
  for (const p of products) {
    const card = p.kind !== 'concept' && p.isWeighted && p.gtin ? cards.get(p.conceptId) : null;
    if (!card) continue;
    const own = rows.get(p.gtin) ?? [];
    if (!own.length) continue;
    if (!own.every((r) => conceptItemCandidate(r.item) && !packerOutOfPlace(r.item, p.conceptId, list) && withinConceptBand(r.item.price, card.basePrice))) continue;
    // The card's own name, its synonyms, and every name a chain already prices the card by.
    const concept = conceptById(p.conceptId, list);
    const names = new Set([concept?.name, ...(concept?.synonyms ?? []), ...(card.sources ?? []).map((src) => src.name)].filter(Boolean).map(produceCore));
    if (!names.has(produceCore(p.name))) continue;
    fold.add(p.gtin);
  }
  // `foldedGtin` (additive, 22.11): the barcode the row carried. The row prices the card like a chain's internal
  // code. Informational: inside the build rowConcept reads it to keep the row on its product's fresh/frozen side,
  // and it is published on the chain's catalogue row, but NO consumer reads it - a receipt barcode is not priced
  // from this row (28.11.2026, docs/PIPELINE-CONTRACT.md).
  for (const { catalog } of Object.values(chains)) for (const item of catalog.items) if (item.gtin && fold.has(item.gtin)) { item.foldedGtin = item.gtin; item.gtin = null; }
  return { products: products.filter((p) => !fold.has(p.gtin)), folded: products.filter((p) => fold.has(p.gtin)) };
}

/**
 * `formerIds` (additive, 28.11.2026, docs/PIPELINE-CONTRACT.md §2.1): the published product ids that now resolve to
 * this product. A product id leaves products.json when its card or barcode is folded, merged or deleted, and a saved
 * basket or a backend row that holds it would resolve to nothing; the consumer looks the id up in `formerIds` instead.
 * Three sources, none a list in code, all of them stable from one build to the next (so a successor keeps the id
 * for good, not only on the day the old one vanished):
 *   - config/products/retired-ids.json: `{ retired: { <oldId>: { successor, reason, date } } }` for ids a person
 *     retired (a deleted concept card, a split concept); `successor: null` says there is none (a note, no formerId);
 *   - every barcode in a product's `gtinAliases` (config/products/aliases.json and the strong aliases of ruling 9):
 *     the alias barcode's `g<alias>` id was a product of its own before it folded into the twin;
 *   - every product foldIntoConceptCards folded into its weighed card: its `g<gtin>` id belongs to `c-<conceptId>`.
 * `previousIds` (the ids of the last published products.json) turns the build into a check: an id that was published
 * and is neither a product now nor accounted for by the three sources is a warn line, never a failure.
 * Returns `{ attached, vanished, unaccounted, problems }`; the products are changed in place.
 */
export function attachFormerIds(products, { folded = [], retired = {}, previousIds = null } = {}) {
  const byId = new Map(products.map((p) => [p.id, p]));
  const former = new Map(); // successor id -> Set of old ids
  const accounted = new Set();
  const problems = [];
  const add = (successorId, oldId) => {
    if (!oldId || oldId === successorId || byId.has(oldId)) return;
    if (!former.has(successorId)) former.set(successorId, new Set());
    former.get(successorId).add(oldId);
    accounted.add(oldId);
  };
  for (const [oldId, entry] of Object.entries(retired)) {
    if (byId.has(oldId)) { problems.push(`retired id ${oldId} is a product again - its entry in config/products/retired-ids.json is stale`); continue; }
    accounted.add(oldId);
    if (!entry?.successor) continue;
    if (!byId.has(entry.successor)) { problems.push(`retired id ${oldId}: successor ${entry.successor} is not a product in this build`); continue; }
    add(entry.successor, oldId);
  }
  for (const p of products) for (const g of p.gtinAliases ?? []) add(p.id, `g${g}`);
  const cardOf = new Map(products.filter((p) => p.kind === 'concept').map((p) => [p.conceptId, p]));
  for (const f of folded) { const card = cardOf.get(f.conceptId); if (card) add(card.id, f.id); }
  for (const [successorId, ids] of former) byId.get(successorId).formerIds = [...ids].sort();
  const vanished = previousIds ? [...previousIds].filter((id) => !byId.has(id)).sort() : [];
  const unaccounted = vanished.filter((id) => !accounted.has(id));
  return { attached: [...former.values()].reduce((n, s) => n + s.size, 0), vanished, unaccounted, problems };
}

export const RETIRED_IDS_PATH = path.join(ROOT, 'config', 'products', 'retired-ids.json');
export function loadRetiredIds(filePath = RETIRED_IDS_PATH) {
  if (!existsSync(filePath)) return {};
  return JSON.parse(readFileSync(filePath, 'utf8')).retired ?? {};
}
/** The ids of the last PUBLISHED products.json: git HEAD of data/ (read-only; the runner commits data, so HEAD is the
 *  previous publish), or null when git cannot say (no repository, no such file) - the check is then skipped. */
/**
 * Splits the vanished-and-unaccounted ids of attachFormerIds into the two kinds that need different hands
 * (main session's decision, 17.12.2026). On 17.12 the build warned "503 published product id(s) vanished with no
 * successor (add them to config/products/retired-ids.json ...)" and all 503 were store churn: 502 barcodes no chain
 * listed any more and one card that fell under its family threshold. Churn must never go to retired-ids (the id
 * comes back when the store relists it, and the entry then turns into "is a product again"); the contract already
 * tells consumers an id can vanish the next day (docs/PIPELINE-CONTRACT.md §2.1, `id`).
 *   - config: a `c-<concept>` id whose concept is gone from config/concepts, or a `g<barcode>` id whose barcode is
 *     still on a row of today's catalogs (as its gtin, its code or a folded gtin) yet is no product - a rename, a
 *     demotion or a fold the build did on purpose. These want a retired-ids entry or a look.
 *   - churn: everything else - a barcode no chain lists today, a card whose concept exists but fell under the threshold.
 * `chains` is the build's chain map ({ catalog: { items } }); `conceptExists(id)` answers for a concept id.
 */
export function classifyVanishedIds(ids, { chains = {}, conceptExists = () => true } = {}) {
  const listed = new Set();
  for (const { catalog } of Object.values(chains)) for (const it of catalog?.items ?? []) for (const k of [it.gtin, it.code, it.foldedGtin]) if (k) listed.add(String(k));
  const config = [], churn = [];
  for (const id of ids) {
    if (id.startsWith('c-')) (conceptExists(id.slice(2)) ? churn : config).push(id);
    else if (id.startsWith('g') && listed.has(id.slice(1))) config.push(id);
    else churn.push(id);
  }
  return { config, churn };
}

export function previousPublishedIds(root = ROOT) {
  try {
    const raw = execFileSync('git', ['show', 'HEAD:data/products.json'], { cwd: root, maxBuffer: 512 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8');
    return new Set(JSON.parse(raw).map((p) => p.id));
  } catch { return null; }
}

/**
 * Phase 1 of the product-attribute layer (docs/ATTRS.md): attaches `attrs` to every barcoded, non-concept
 * product from the union of its unified `name` and every chain's raw name (`namesByGtin`, the same map
 * src/catalog/productChecks.js reads), builds the brand lexicon from the catalog's own already-decided
 * brand fields first (src/catalog/attrs.js buildBrandLexicon/setBrandLexicon), and turns every conflict
 * extractAttrs reports into a review-queue item in productChecks.js's own item shape - rule
 * "attrs-conflict", one check per conflicting key (docs/PIPELINE-CONTRACT.md §2.0). A verified record
 * (config/products/verified.json) that already states an `attrs.<key>` (an additive, optional sub-object
 * verified.js does not itself need to know about - `loadVerified` does not restrict a record's shape
 * beyond `size`/`verifiedBy`) closes that question: its value wins outright and no conflict is queued for
 * it, the same "decided" rule src/catalog/productChecks.js applies to name/category/conceptId/size.
 *
 * Returns `{ byKey: { <key>: { read, conflicts } }, queueItems }` - the per-key counts for the build's log
 * line and the review-queue entries - kept separate from productChecks.js's own rules/items so neither
 * file has to know about the other's internals.
 */
export function attachProductAttrs(products, { namesByGtin = new Map(), brandsByGtin = new Map(), verifiedOf = () => null } = {}) {
  setBrandLexicon(buildBrandLexicon(products.map((p) => p.brand), 5, products.map((p) => p.name)));
  const byKey = {};
  const bump = (key, field) => { (byKey[key] ??= { read: 0, conflicts: 0 })[field]++; };
  const queueItems = [];
  for (const p of products) {
    if (p.kind === 'concept' || !p.gtin) continue;
    const chainNames = namesByGtin.get(p.gtin) ?? [];
    const names = [p.name, ...chainNames.map((n) => n.name)];
    // A reviewed brand (config/products/brands.json) is the brand; it is listed first and, below, wins outright.
    const reviewed = reviewedBrand(p.gtin);
    const brandField = reviewed ? [reviewed] : [p.brand, ...(brandsByGtin.get(p.gtin) ?? [])];
    const { attrs, conflicts } = extractAttrs(names, { brandField, conceptId: p.conceptId, manufacturer: p.manufacturer ?? null, reviewedBrand: !!reviewed, category: p.category ?? null });
    const rec = verifiedOf(p.id);
    const decided = (key) => !!rec?.attrs && Object.prototype.hasOwnProperty.call(rec.attrs, key.split('.')[0]);
    // A source label that is already a synthetic tag ("(brand field, majority)") is printed as-is; a real
    // name is resolved back to the chain(s) that published it, falling back to "unified name" for the
    // display name itself when no chain happens to publish it verbatim.
    const chainsFor = (name) => {
      if (name.startsWith('(')) return name;
      const chains = chainNames.filter((n) => n.name === name).map((n) => n.chain);
      return chains.length ? chains.join(', ') : '(unified name)';
    };
    const checks = [];
    for (const { key, values } of conflicts) {
      if (decided(key)) continue;
      bump(key.split('.')[0], 'conflicts');
      const shown = values.slice(0, 2);
      const detail = `${key}: "${shown[0].value}" (${chainsFor(shown[0].name)}) מול "${shown[1].value}" (${chainsFor(shown[1].name)})${values.length > 2 ? ` ועוד ${values.length - 2} ערכים` : ''}`;
      checks.push({ rule: 'attrs-conflict', priority: 'low', detail, suggestion: `attrs.${key} = "${shown[0].value}"` });
    }
    if (rec?.attrs) for (const [k, v] of Object.entries(rec.attrs)) { if (v === null) delete attrs[k]; else attrs[k] = v; } // a verified attrs value always wins; null = the attribute is read wrongly off a mislabelled chain name, drop it (22.11.2026)
    if (Object.keys(attrs).length) {
      p.attrs = attrs;
      for (const key of Object.keys(attrs)) bump(key, 'read');
    }
    if (checks.length) {
      const distinctNames = [...new Map(chainNames.map((n) => [n.name, n])).values()];
      queueItems.push({ id: p.id, name: p.name, category: p.category, conceptId: p.conceptId ?? null, chains: p.chains ?? null, names: distinctNames.map((n) => `${n.chain}: ${n.name}`), checks });
    }
  }
  return { byKey, queueItems };
}

/**
 * Step 2's per-id inheritance ONLY (docs/ALIASES.md): the identity-merge candidate search itself moved out
 * of the daily build to the offline `scripts/identity-merge.mjs` (4.10.2026 - one auto-merge found
 * catalog-wide did not justify the ~15s it added to every build, nor 2,961 queue items in a published
 * file). What stays in the build is making every per-id config file follow the alias map for merges that
 * ALREADY exist via config/products/aliases.json: a verified record, a reviewed label, a manual display
 * name or a concept-assignment pinned to an ALIAS's own id applies to the canonical whenever the canonical
 * itself is silent on that field; a real disagreement on the SAME field is never silently resolved (THE
 * RULE) - it becomes a `"verified-conflict"` review-queue item instead, and the field is left exactly as
 * the normal pipeline already computed it.
 *
 * Mutates `products` in place (patches category/conceptId/name/size and conceptFamily when conceptId
 * changed) and returns the verified-conflict review-queue items.
 */
export function applyAliasPerIdInheritance(products, { concepts: conceptList } = {}) {
  const list = conceptList ?? defaultConcepts();
  const decided = (id) => {
    const rec = verifiedRecord(id) ?? {};
    const out = {};
    for (const k of ['category', 'conceptId', 'name', 'size']) if (Object.prototype.hasOwnProperty.call(rec, k)) out[k] = rec[k];
    // labels.json / names.json / concept-assignments.json only fill a field verified.json left silent -
    // same precedence buildProducts itself applies (categoryLabel feeds categorize(), displayName beats the
    // common name, conceptAssignment only fills a gap left by both the rules and a verified record).
    if (!('category' in out)) { const label = categoryLabel(id); if (label) out.category = label; }
    if (!('name' in out)) { const manual = displayName(id); if (manual) out.name = manual; }
    if (!('conceptId' in out)) { const a = conceptAssignment(id); if (a) out.conceptId = a; }
    return out;
  };
  const verifiedConflictItems = [];
  for (const p of products) {
    if (!p.gtinAliases?.length) continue;
    const aliasIds = p.gtinAliases.map((g) => `g${g}`);
    const { patch, conflicts } = inheritPerIdRecords(p.id, aliasIds, decided);
    for (const [field, value] of Object.entries(patch)) p[field] = value;
    if (patch.conceptId !== undefined) { p.conceptFamily = conceptFamilyFor(p.conceptId, list); p.conceptGroup = conceptGroupFor(p.conceptId, list, p.category); }
    for (const c of conflicts) {
      verifiedConflictItems.push({
        id: p.id, name: p.name, category: p.category, conceptId: p.conceptId ?? null, chains: p.chains ?? null,
        names: [], // no per-chain names at this level; the detail below carries the disagreement itself
        checks: [{
          rule: 'verified-conflict', priority: 'high',
          detail: `${c.field}: ${c.values.map((v) => `${v.id}=${JSON.stringify(v.value)}`).join(' vs ')}`,
          suggestion: null,
        }],
      });
    }
  }
  return verifiedConflictItems;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const gtinAliases = loadGtinAliases();
  const chains = loadChains(gtinAliases);
  setKnownMakers(chains); // before splitForeignWeighedCodes reads rows (trailingKnownMaker)
  if (!Object.keys(chains).length) { console.error('no downloaded price data in data/prices - run scripts/fetch-prices.mjs first'); process.exit(1); }
  const demotedCodes = demoteClashingSharedCodes(chains);
  if (demotedCodes.length) console.log(`shared produce codes a chain reuses for something else, kept internal there: ${demotedCodes.length} row(s) - ${demotedCodes.slice(0, 8).map((d) => `${d.chain} ${d.code.slice(-3)} "${d.name}"`).join(', ')}`);
  // Naor 14.12.2026: reviewed rows where one chain uses a barcode for an entirely different product leave that barcode.
  const foreign = applyForeignBarcodeRows(chains);
  console.log(`foreign barcode rows taken off their barcode (config/products/foreign-barcode-rows.json): ${foreign.dropped.length} row(s)${foreign.dropped.length ? ` - ${foreign.dropped.map((d) => `${d.chain} ${d.gtin} "${d.name}"`).join(', ')}` : ''}${foreign.stale.length ? `; listed but not in today's files: ${foreign.stale.map((r) => `${r.chain} ${r.gtin}`).join(', ')}` : ''}`);
  // Main session 22.12.2026: weighed codes two families use for two different products, on strict evidence; what the
  // rule leaves is queued (barcode-collision) for products to settle in foreign-barcode-rows.json.
  const collisions = splitForeignWeighedCodes(chains);
  console.log(`weighed codes two chains use for different products, split: ${collisions.demoted.length} row(s) off their barcode${collisions.demoted.length ? ` - ${collisions.demoted.map((d) => `${d.chain} ${d.code} "${d.name}"`).join(', ')}` : ''}; left for review: ${collisions.queue.length} (barcode-collision)`);
  // Ruling 9 (22.11.2026): barcodes that are one product on strong evidence are folded here, on the rows of this build.
  const strong = applyStrongAliases(chains, gtinAliases);
  const buildAliases = [...gtinAliases, ...strong.aliases];
  console.log(`strong barcode aliases applied: ${strong.aliases.length}${strong.aliases.length ? ` - ${strong.aliases.slice(0, 8).map((a) => `${a.alias} -> ${a.canonical}`).join(', ')}` : ''}; near misses for review: ${strong.queue.length} (data/local/strong-alias-queue.json)`);
  const shortCodeQueue = [];
  const linkedCodes = linkShortWeighedCodes(chains, undefined, { reviewed: loadShortCodeLinks(), queue: shortCodeQueue });
  console.log(`short weighed codes that fail only the name test, for review: ${shortCodeQueue.length} (data/local/strong-alias-queue.json, shortCodeQueue; an accept goes to config/products/aliases.json shortCodeLinks)`);
  mkdirSync(path.join(ROOT, 'data', 'local'), { recursive: true });
  writeFileSync(path.join(ROOT, 'data', 'local', 'strong-alias-queue.json'), JSON.stringify({ version: 1, rule: 'docs/CONCEPTS.md: barcode aliases on strong evidence', applied: strong.aliases, queue: strong.queue, refused: strong.refused, shortCodeQueue }, null, 1) + '\n');
  if (linkedCodes.length) console.log(`short weighed chain codes tied to the barcode they are the tail of: ${linkedCodes.length} row(s) - ${linkedCodes.slice(0, 8).map((l) => `${l.chain} ${l.code} "${l.name}" = ${l.gtin}`).join(', ')}`);
  const report = {};
  const { products, folded } = foldIntoConceptCards(buildProducts(chains, { report, aliases: buildAliases }), chains);
  if (folded.length) console.log(`weighed products folded into their concept card (the card already carries that chain's kilo): ${folded.length} - ${folded.slice(0, 8).map((p) => `"${p.name}"`).join(', ')}`);
  // Per-id config follows the alias map for merges that already exist (docs/ALIASES.md) - the identity
  // candidate search that would propose NEW merges runs offline, scripts/identity-merge.mjs, not here.
  const verifiedConflictItems = applyAliasPerIdInheritance(products);
  // formerIds: the ids that now resolve to a product (docs/PIPELINE-CONTRACT.md §2.1). Read before anything is written:
  // the previous publish is git HEAD, so a local build that has already rewritten data/ cannot confuse the check.
  const formerResult = attachFormerIds(products, { folded, retired: loadRetiredIds(), previousIds: previousPublishedIds() });
  console.log(`formerIds: ${formerResult.attached} retired product id(s) now resolve to a successor; ${formerResult.vanished.length} id(s) left products.json since the last publish`);
  for (const pr of formerResult.problems) console.error(`warn: ${pr}`);
  const vanishedKinds = classifyVanishedIds(formerResult.unaccounted, { chains, conceptExists: (id) => !!conceptById(id) });
  if (vanishedKinds.churn.length) console.log(`store churn: ${vanishedKinds.churn.length} published product id(s) left because no chain lists the barcode today or a card fell under its threshold (normal; consumers treat an unknown id as unavailable, docs/PIPELINE-CONTRACT.md §2.1): ${vanishedKinds.churn.slice(0, 8).join(', ')}${vanishedKinds.churn.length > 8 ? ' ...' : ''}`);
  if (vanishedKinds.config.length) console.error(`warn: ${vanishedKinds.config.length} published product id(s) vanished for a config reason (concept gone, or barcode still in a catalog with no product) and have no successor - add each to config/products/retired-ids.json (successor null when there is none): ${vanishedKinds.config.slice(0, 12).join(', ')}${vanishedKinds.config.length > 12 ? ' ...' : ''}`);
  const gtins = new Set(products.map((p) => p.gtin));
  const conceptProducts = products.filter((p) => p.kind === 'concept');
  const conceptPrices = new Map(conceptProducts.map((p) => [p.conceptId, p.basePrice]));
  // gtin -> the product's concept, for the fresh/frozen side of a barcoded weighed row (slimCatalog, rowConcept).
  // A folded product is gone from `products`, and its rows still follow its side (rowConcept, `foldedGtin`).
  const productConcepts = new Map([...products.filter((p) => p.gtin && p.kind !== 'concept'), ...folded].map((p) => [p.gtin, p.conceptId ?? null]));
  // gtin -> the family whose own label the product is, for the rows the catalogue brand alone marks (slimCatalog).
  const ownLabelOf = new Map(products.filter((p) => p.gtin && p.privateLabelOf).map((p) => [p.gtin, p.privateLabelOf]));
  // Phase 1 of the product-attribute layer (docs/ATTRS.md): every barcoded product gets `attrs` before
  // products.json is written, so the field ships in the same file on the same build, not a follow-up pass.
  const attrsResult = attachProductAttrs(products, { namesByGtin: report.namesByGtin, brandsByGtin: report.brandsByGtin, verifiedOf: (id) => verifiedRecord(id) });
  const attrsVersion = computeAttrsVersion();
  const attrsEligible = products.filter((p) => p.gtin && p.kind !== 'concept').length;
  const attrsKeys = Object.keys(attrsResult.byKey).sort();
  if (attrsKeys.length) {
    console.log(`attrs: ${attrsEligible} eligible products, version ${attrsVersion}\n${attrsKeys.map((k) => `  ${k.padEnd(10)} read ${String(attrsResult.byKey[k].read).padStart(6)}  conflicts ${attrsResult.byKey[k].conflicts}`).join('\n')}`);
  }
  const productsPath = path.join(ROOT, 'data', 'products.json');
  writeFileSync(productsPath, JSON.stringify(products, null, 1) + '\n');
  // Average piece weights (14.12.2026, config/products/piece-weights.json): only entries with grams, source and url, and only
  // for a concept the products carry - the backend reads data/piece-weights.json beside products.json.
  {
    const usedConcepts = new Set(products.map((p) => p.conceptId).filter(Boolean));
    writeFileSync(path.join(ROOT, 'data', 'piece-weights.json'), JSON.stringify(publishedPieceWeights(readPieceWeights(), usedConcepts), null, 1) + '\n');
  }
  // The consumers read config/ over HTTP, where there is no readdir: without this index a concept file
  // added here would simply not exist in production, and the concepts in it would look like substitutes
  // that vanished (docs/PIPELINE-CONTRACT.md §6).
  writeFileSync(path.join(CONCEPTS_DIR, INDEX_FILE), JSON.stringify({ files: conceptFiles(), typeWords: TYPE_WORDS_FILE }, null, 1) + '\n');
  const productsJsonBytes = statSync(productsPath).size;
  const productsJsonMb = Math.round((productsJsonBytes / (1024 * 1024)) * 100) / 100;
  // Department shards (docs/PIPELINE-CONTRACT.md §2.1.1): data/products/<slug>.json + data/products-index.json,
  // additive alongside products.json - a consumer downloads one department instead of the whole catalog.
  const shardRows = writeProductShards(products, { attrsVersion });
  const shardTable = [...shardRows].sort((a, b) => b.bytes - a.bytes)
    .map((r) => `  ${r.name.padEnd(18)} ${String(r.count).padStart(6)} products  ${(Math.round((r.bytes / (1024 * 1024)) * 100) / 100).toFixed(2).padStart(6)} MB  ${r.file}`)
    .join('\n');
  const oversizedShards = shardRows.filter((r) => r.bytes > MAX_SHARD_BYTES);
  const catalogDir = path.join(ROOT, 'data', 'catalogs');
  // A chain with no catalog.full.json at all is "missing" (below); a chain that has one but whose fetch
  // was flagged failed is still built from it and only shown as stale (docs/PIPELINE-CONTRACT.md §2.4).
  const pipelineStatus = readPipelineStatus();
  const summary = [];
  for (const [chainId, data] of Object.entries(chains)) {
    const status = pipelineStatus?.chains?.[chainId];
    const slim = slimCatalog(chainId, data, gtins, { conceptPrices, status, productConcepts, ownLabelOf });
    writeFileSync(path.join(catalogDir, `${chainId}.json`), JSON.stringify(slim) + '\n');
    const v = slim.source.online?.verify;
    const privateLabelCount = slim.items.filter((i) => i.privateLabel).length;
    const conceptItemCount = slim.items.filter((i) => i.conceptId).length;
    const sharedCount = slim.items.length - privateLabelCount - conceptItemCount;
    summary.push(`${chainId.padEnd(12)} ${String(slim.items.length).padStart(5)} of ${products.length} products (${sharedCount} shared, ${privateLabelCount} private-label, ${conceptItemCount} concept)  store ${data.catalog.source?.store ?? '-'}${v?.compared ? `  site check: ${v.identical}/${v.compared} identical, ${v.mismatchPct}% differ` : ''}${slim.fetchStatus === 'failed' ? `  stale since ${slim.failedSince}` : ''}`);
  }
  // chains without real data must not show fake prices: drop their seed catalogs, loudly - this is the
  // one case that still removes a chain from the comparison (decision 22.9), so both the log and the
  // published status (when one exists) must say so unambiguously.
  const missingChainIds = [];
  for (const file of readdirSync(catalogDir)) {
    const id = file.replace(/\.json$/, '');
    if (id !== 'demo' && !chains[id]) {
      unlinkSync(path.join(catalogDir, file));
      summary.push(`${id.padEnd(12)} removed (no price data)`);
      console.error(`${id} MISSING: no price data on disk - not in the comparison`);
      missingChainIds.push(id);
    }
  }
  if (missingChainIds.length) {
    const updatedStatus = markChainsMissing(pipelineStatus, missingChainIds);
    if (updatedStatus) writePipelineStatus(updatedStatus);
  }
  const demo = generateCatalog('demo', products.slice(0, 150));
  writeFileSync(path.join(catalogDir, 'demo.json'), JSON.stringify(demo, null, 1) + '\n');
  const cats = new Map(); for (const p of products) cats.set(p.category, (cats.get(p.category) ?? 0) + 1);
  const totalPrivateLabel = products.filter((p) => p.privateLabelOf).length;
  const conceptCoverage = Math.round((1000 * products.filter((p) => p.conceptId).length) / products.length) / 10;
  const sizeCoverage = Math.round((1000 * products.filter((p) => p.size).length) / products.length) / 10;
  const conceptCats = new Map(); for (const p of conceptProducts) conceptCats.set(p.category, (conceptCats.get(p.category) ?? 0) + 1);
  const avgConceptChains = conceptProducts.length ? Math.round((10 * conceptProducts.reduce((s, p) => s + p.chains, 0)) / conceptProducts.length) / 10 : 0;
  console.log(`products: ${products.length} (${products.length - totalPrivateLabel - conceptProducts.length} shared, ${totalPrivateLabel} private-label, ${conceptProducts.length} concept)\ncategories: ${[...cats.entries()].map(([c, n]) => `${c} ${n}`).join(', ')}\nconcept products by category: ${[...conceptCats.entries()].map(([c, n]) => `${c} ${n}`).join(', ') || '(none)'}  avg chains/concept: ${avgConceptChains}\nconcept coverage: ${conceptCoverage}%  size coverage: ${sizeCoverage}%\nproducts.json: ${productsJsonMb} MB\ndepartment shards (sorted by size):\n${shardTable}\n${summary.join('\n')}`);
  // Concept health, as a warning in the run report rather than a test: a product whose name says its concept's
  // word is only a flavour, filling or scent ("חטיפי קרח בטעמי פירות" under a fruit concept) means a rule
  // matched too widely. It used to be a ratchet in npm test, and on 22.9 one new olive product turned it red and
  // cancelled four publishes; a quality metric must not block the day's prices. Review with
  // `node scripts/category-labels.mjs --concept-health`, then fix the rule or clear the product in
  // config/categories/concept-reviewed.json.
  const { flavourPollution } = await import('./category-labels.mjs');
  const polluted = flavourPollution(products);
  const pollutedTotal = polluted.reduce((n, r) => n + r.hit.length, 0);
  if (pollutedTotal) {
    const examples = polluted.slice(0, 5).map((r) => `${r.id} ${r.hit.length}/${r.items.length}${r.hit[0]?.name ? ` (e.g. "${r.hit[0].name}")` : ''}`).join('; ');
    console.error(`warn: ${pollutedTotal} product(s) carry their concept's word as a flavour, filling or scent - a concept rule matches too widely; review with scripts/category-labels.mjs --concept-health: ${examples}`);
  }
  // Cross-checks between name, department, concept and size (docs/PLAN-PRODUCT-TRUTH.md stage א): the
  // products that need a human look, with the evidence, in data/review-queue.json. A warn line, never fatal.
  {
    const { productChecks, summarizeChecks, compileDepartmentGuards } = await import('../src/catalog/productChecks.js');
    const guardsFile = path.join(ROOT, 'config', 'categories', 'department-guards.json');
    const departmentGuards = existsSync(guardsFile) ? compileDepartmentGuards(JSON.parse(readFileSync(guardsFile, 'utf8'))) : null;
    const { parseSize } = await import('../src/catalog/size.js');
    const { categoryLabel, displayName } = await import('../src/catalog/categoryLabels.js');
    const checks = productChecks(products, report.namesByGtin ?? new Map(), {
      conceptById: (id) => conceptById(id, defaultConcepts()), parseSize, sizeHint: (conceptId, category) => sizeHint(conceptId, category),
      keywordCategory: (name) => categorize(name), labelOf: (id) => categoryLabel(id), manualName: (id) => displayName(id), verifiedOf: (id) => verifiedRecord(id), departmentGuards,
    });
    // Attribute conflicts (docs/ATTRS.md, attachProductAttrs above) join the same queue, in the same item
    // shape, under their own rule id ("attrs-conflict") - one file, one place to look, even though they come
    // from a different module than productChecks.js's own four cross-checks.
    // "verified-conflict" (docs/ALIASES.md): two decided per-id records disagree on a field for a product
    // already merged via config/products/aliases.json (applyAliasPerIdInheritance above) - the only
    // identity-merge-related item the BUILD itself still produces; candidate "same-product" clusters are a
    // proposal from the offline scripts/identity-merge.mjs, never a build-queue item (4.10.2026).
    // "typed-majority-lost" / "typed-minority-lost" (typedRejection, main session 20.12.2026): the vote's winner is rejected
    // by names that read as another concept - from as many chains as the winner's or more, or from fewer. Listed every
    // build for the concept rules to settle; the concept itself is never changed here.
    const namesOf = report.namesByGtin ?? new Map();
    const typedItems = (report.typedRejections ?? []).map(({ product: p, winner, rejecting, winnerChains, typedChains, majority }) => ({
      id: p.id, name: p.name, category: p.category, conceptId: p.conceptId ?? null, chains: p.chains ?? null,
      names: [...new Set((namesOf.get(p.gtin) ?? []).map((n) => (typeof n === 'string' ? n : `${n.chain}: ${n.name}`)))],
      checks: [{
        rule: majority ? 'typed-majority-lost' : 'typed-minority-lost', priority: majority ? 'high' : 'low',
        detail: `vote winner ${winner} (${winnerChains.length} chain(s): ${winnerChains.join(', ')}) rejected by ${rejecting.join(' / ')} (${typedChains.length} chain(s): ${typedChains.join(', ')})`,
        gtin: p.gtin, winner, rejecting, winnerChains, typedChains,
        suggestion: null,
      }],
    }));
    // "barcode-collision" (splitForeignWeighedCodes, main session 22.12.2026): a weighed code whose chains' names share no
    // word and read as different concepts, or are priced 2x apart, that the strict split did not settle. High when the
    // concepts sit in different groups or the prices are 2x apart; low otherwise (two cheeses of one group).
    const byGtinProduct = new Map(products.filter((p) => p.gtin).map((p) => [p.gtin, p]));
    const collisionItems = collisions.queue.map((q) => {
      const p = byGtinProduct.get(q.gtin);
      const rows = q.clusters.flat();
      const high = q.groupsDiffer || /2x/.test(q.reason);
      return {
        id: p?.id ?? `g${q.gtin}`, name: p?.name ?? rows[0].name, category: p?.category ?? null, conceptId: p?.conceptId ?? null, chains: p?.chains ?? null,
        names: rows.map((r) => `${r.chain}: ${r.name}`),
        checks: [{
          rule: 'barcode-collision', priority: high ? 'high' : 'low',
          detail: `${q.reason}: ${q.clusters.map((cl) => cl.map((r) => `${r.chain} "${r.name}" ${r.weighed ? 'kg' : 'unit'} ${r.price ?? '?'} ${r.conceptId ?? '-'}`).join(' + ')).join(' | ')}`,
          gtin: q.gtin, clusters: q.clusters,
          suggestion: 'config/products/foreign-barcode-rows.json',
        }],
      };
    });
    const items = [...checks.items, ...attrsResult.queueItems, ...verifiedConflictItems, ...typedItems, ...collisionItems];
    const byRule = { ...checks.byRule };
    for (const item of [...attrsResult.queueItems, ...verifiedConflictItems, ...typedItems, ...collisionItems]) for (const c of item.checks) byRule[c.rule] = (byRule[c.rule] ?? 0) + 1;
    writeFileSync(path.join(ROOT, 'data', 'review-queue.json'), JSON.stringify({ version: 1, generatedAt: new Date().toISOString(), count: items.length, byRule, items }, null, 1) + '\n');
    if (checks.items.length) console.error(`warn: ${summarizeChecks(checks)} - data/review-queue.json`);
    if (attrsResult.queueItems.length) console.error(`warn: ${attrsResult.queueItems.length} product(s) queued for an attrs conflict (attrs-conflict) - data/review-queue.json`);
    if (verifiedConflictItems.length) console.error(`warn: ${verifiedConflictItems.length} merged product(s) with a per-id record conflict (verified-conflict) - data/review-queue.json`);
    if (collisionItems.length) console.error(`warn: ${collisionItems.length} weighed code(s) two chains may use for different products, left for review (barcode-collision) - settle in config/products/foreign-barcode-rows.json; data/review-queue.json`);
    if (typedItems.length) console.error(`warn: ${byRule['typed-majority-lost'] ?? 0} product(s) whose concept vote was won against typed names from as many chains or more (typed-majority-lost), ${byRule['typed-minority-lost'] ?? 0} against typed names from fewer chains (typed-minority-lost) - settle in the concept rules; data/review-queue.json`);
  }
  // A barcode whose names tie between two concepts gets none (conceptVote). A warn line, never an abort.
  const voteTies = report.conceptVoteTies ?? [];
  if (voteTies.length) console.error(`warn: ${voteTies.length} product(s) left without a concept because their chain names tie between two - settle in the concept rules or config/products/verified.json: ${voteTies.slice(0, 8).map((r) => `${r.id} ${r.name} (${r.tied.join(' / ')})`).join('; ')}`);
  // A size one chain's name or promotion line states differently from the one the vote chose: a warn line, never an
  // abort, and never an overwrite (22.11).
  const promoSizedList = report.promoSized ?? [];
  if (promoSizedList.length) console.error(`warn: ${promoSizedList.length} product(s) are sized from a promotion line only (the size goes when the promotion ends): ${promoSizedList.slice(0, 6).map((r) => `${r.id} ${r.name} (${describeSize(r.size)})`).join('; ')}${promoSizedList.length > 6 ? ' ...' : ''}`);
  const sizeConflicts = report.sizeConflicts ?? [];
  if (sizeConflicts.length) console.error(`warn: ${sizeConflicts.length} product(s) have a name that states another size than the one chosen - check the names: ${sizeConflicts.slice(0, 6).map((r) => `${r.id} ${r.name} (${describeSize(r.size)} <- ${r.sizeSource}; "${r.conflicts[0].text}" = ${describeSize(r.conflicts[0].size)})`).join('; ')}${sizeConflicts.length > 6 ? ' ...' : ''}`);
  const lostDecimalSizes = report.lostDecimalSizes ?? [];
  if (lostDecimalSizes.length) console.error(`warn: ${lostDecimalSizes.length} product(s) had a size with a lost decimal point (one chain's name, ten times the concept's other brands) - the size is dropped or read from another name: ${lostDecimalSizes.slice(0, 6).map((r) => `${r.id} ${r.name} (${describeSize(r.before)} -> ${r.after ? describeSize(r.after) : 'no size'})`).join('; ')}${lostDecimalSizes.length > 6 ? ' ...' : ''}`);
  // A web-tier size its own price contradicts (implausibleWebSizes): buildProducts already dropped it; this is the warn line, never an abort.
  const sizeFixes = report.sizeFixes ?? [];
  if (sizeFixes.length) console.log(`sizes checked against the chains' fields: ${['total-as-each', 'missing-count', 'contradicted'].map((k) => `${sizeFixes.filter((r) => r.kind === k).length} ${k}`).join(', ')} (${sizeFixes.slice(0, 4).map((r) => `${r.id} ${r.name}: ${describeSize(r.from)} -> ${describeSize(r.size)}`).join('; ')})`);
  if (report.packTotals?.length) console.log(`pack-word sizes read as the pack's total by their price: ${report.packTotals.length} (${report.packTotals.slice(0, 4).map((r) => `${r.id} ${r.name}: ${describeSize(r.before)} -> ${describeSize(r.after)}`).join('; ')})`);
  if (report.brandsFromNames) console.log(`brands read from names: ${report.brandsFromNames.filled} products (${report.brandsFromNames.sample.join('; ')})`);
  if (report.bareSizes) console.log(`bare-number sizes: ${report.bareSizes.kept.length} kept, ${report.bareSizes.dropped} dropped by their price (${report.bareSizes.kept.slice(0, 4).map((r) => `${r.id} ${r.name}`).join('; ')})`);
  const oddWebSizes = report.oddWebSizes ?? [];
  if (oddWebSizes.length) console.error(`warn: ${oddWebSizes.length} reviewed size(s) in config/products/sizes.json are far from their concept's price per measure and were DROPPED (the product has no size) - fix or remove the entry: ${oddWebSizes.slice(0, 8).map((r) => `${r.id} ${r.name} (${r.timesTheConcept}x)`).join('; ')}${oddWebSizes.length > 8 ? ' ...' : ''}`);
  // How much room the weighed band still has. A warn line, never an abort: one bad product must not cancel
  // a day's publish (docs/RUNNER-MAC.md). It is here because the margin is shrinking as concepts multiply -
  // the widest concept sat 2.38x from its median when 3x was chosen, 2.50x after the 24.9 split and 2.76x
  // after the 27.9 produce round - and the day one crosses 3x a real chain is dropped with only a log line.
  // A concept near the ratio is usually a prepared or frozen form leaking in rather than real variation:
  // "פריזר מיני שום" at 55 against fresh garlic at 9.90, cut pineapple at 40-49 against a whole one at 12.90.
  const bandRows = (report.conceptBand ?? []).slice().sort((a, b) => b.worst - a.worst);
  if (bandRows.length) {
    const near = bandRows.filter((r) => r.worst >= CONCEPT_PRICE_RATIO * 0.8);
    console.log(`weighed band: ${bandRows.length} concepts, widest ${bandRows[0].worst.toFixed(2)}x of its median (${bandRows[0].conceptId}), threshold ${CONCEPT_PRICE_RATIO}x`);
    if (near.length) console.error(`warn: ${near.length} weighed concept(s) within 20% of the ${CONCEPT_PRICE_RATIO}x band - check for a prepared or frozen form in the concept: ${near.map((r) => `${r.conceptId} ${r.worst.toFixed(2)}x`).join(', ')}`);
  }
  // Chains that lost their vote on a weighed concept: normally a handful, and each one is a chain
  // publishing something that is not a kilo of the concept. A concept that loses so many chains that it
  // stops being published at all is listed too - that is a product card disappearing from the app.
  const disagreements = report.conceptDisagreements ?? [];
  if (disagreements.length) {
    const emitted = new Set(conceptProducts.map((p) => p.conceptId));
    console.log(`\nweighed concepts: ${disagreements.length} chain(s) dropped for disagreeing by more than ${CONCEPT_PRICE_RATIO}x with the concept median`);
    for (const d of disagreements) console.log(`  ${d.conceptId.padEnd(20)} ${d.head.padEnd(12)} ${String(d.price).padStart(8)} vs median ${d.provisional}${emitted.has(d.conceptId) ? '' : '   (concept no longer published)'}`);
  }
  // The invariant the two-pass build exists to hold, checked against the raw price files rather than
  // against the filtered output - re-reading the written catalogs would only re-apply the band they were
  // already filtered by and could never fail. Every chain whose price file offers a weighed row for a
  // published concept must either be priced within CONCEPT_PRICE_RATIO of that concept's basePrice, or be
  // one of the chains buildConceptProducts explicitly dropped. Anything else means the product card and
  // the cart line no longer agree about what a kilo costs - a bunch priced as a kilo again, or the two
  // paths having drifted apart in a refactor. It is reported loudly, not fatal: the row is already outside
  // the band slimCatalog admits, so no cart line is priced from it, and a red build would cancel the day's
  // publish for all 14 chains over one chain's row - the per-chain rule of 22.9 (docs/PLAN-PER-CHAIN-AND-
  // PRICE-HISTORY.md part A) says one chain's problem never blocks the others. The refactor-drift case is
  // covered by test/buildProducts.test.js (docs/CONCEPTS.md §6).
  const dropped = new Set(disagreements.map((d) => `${d.conceptId}|${d.head}`));
  const conceptList = defaultConcepts();
  const unpriceable = [];
  for (const [chainId, data] of Object.entries(chains)) {
    const head = familyHead(chainId);
    const cheapest = new Map(); // conceptId -> cheapest candidate row this chain publishes
    for (const item of data.catalog.items) {
      if (!conceptItemCandidate(item)) continue;
      const conceptId = assignConcept(stripManufacturer(item.name, manufacturerCandidates(item), conceptList), conceptList);
      if (conceptId == null || !conceptPrices.has(conceptId) || packerOutOfPlace(item, conceptId, conceptList)) continue;
      const cur = cheapest.get(conceptId);
      if (!cur || item.price < cur.price) cheapest.set(conceptId, item);
    }
    for (const [conceptId, item] of cheapest) {
      if (withinConceptBand(item.price, conceptPrices.get(conceptId))) continue;
      if (dropped.has(`${conceptId}|${head}`)) continue;
      unpriceable.push(`${chainId} ${conceptId} ${item.price} (basePrice ${conceptPrices.get(conceptId)}) ${item.name}`);
    }
  }
  if (unpriceable.length) {
    console.error(`warn: ${unpriceable.length} weighed concept row(s) more than ${CONCEPT_PRICE_RATIO}x from their basePrice and not recorded as dropped (excluded from the chain catalogs by the band; the build continues):\n  ${unpriceable.join('\n  ')}`);
  }
  // Size is a warning, not a gate (Naor, 22.9: nothing about the data may cancel the day's publish). At 2.84 MB
  // the file is 6% under the 3 MB figure the UI was sized for; when it crosses, the consumers need to know,
  // and the answer is the R2/derived-files plan (DATA-SERVICE-PLAN §11-12), not a day without prices.
  if (productsJsonBytes > MAX_PRODUCTS_JSON_BYTES) {
    console.error(`warn: products.json is ${productsJsonMb} MB, over the ${MAX_PRODUCTS_JSON_BYTES / (1024 * 1024)} MB size the UI was designed for - published anyway; time to split or move the file (docs/DATA-SERVICE-PLAN.md §11-12)`);
  }
  // Per-shard warning (docs/PIPELINE-CONTRACT.md §2.1.1): the number that matters is what a single
  // department download costs a consumer, not the sum of them - so this checks each shard on its own
  // against MAX_SHARD_BYTES rather than the total across data/products/.
  if (oversizedShards.length) {
    console.error(`warn: ${oversizedShards.length} department shard(s) over the ${MAX_SHARD_BYTES / (1024 * 1024)} MB size a consumer actually downloads: ${oversizedShards.map((r) => `${r.name} (${(Math.round((r.bytes / (1024 * 1024)) * 100) / 100).toFixed(2)} MB)`).join(', ')} - published anyway (docs/PIPELINE-CONTRACT.md §2.1.1)`);
  }
}
