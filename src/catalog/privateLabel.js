/**
 * Private-label detection: is this catalog item the chain's own brand?
 *
 * Signals (config/private-label.json, per chain):
 *   prefixes  the barcode starts with one of the chain's GS1 company prefixes (Shufersal 7296073, Carrefour 3560070/1)
 *   names     a whole-word match of the chain's brand name in the item name or manufacturer ("שוקו 400 גר רמי לוי"),
 *             or in the catalogue's reviewed brand for the barcode (`item.catalogBrand`, config/products/brands.json)
 *   cut       brand words a chain's name field cuts short: the name ENDS with the first letters of the word
 *             ("אורז פרסי יוח", "קמח לבן 1 קילו - קרפ"). See cutRe below for how short the tail may be.
 *   exclude   phrases that void a name match ("מארז חסכון" is a value pack, not Rami Levy's "חסכון" brand)
 *
 * Why not the manufacturer field alone: it is empty or "לא ידוע" for most items in most chains (§1.3 of the plan),
 * and for an own-label product it names the packer ("רייסלנד פודס", "יותאי פרודוס").
 * Products sold by several chains cannot be one chain's private label, so callers may also check exclusivity.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_CONFIG = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'config', 'private-label.json');

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Whole-word match that understands Hebrew: no letter or digit directly before or after. */
const wordRe = (word) => new RegExp(`(?<![\\p{L}\\d])${escape(word)}(?![\\p{L}\\d])`, 'iu');

/** The shortest tail of a cut brand word that still names it (receipt audit 20.11). */
const CUT_MIN_LETTERS = 3;
const CUT_MIN_LETTERS_AFTER_DASH = 2;
/**
 * A brand word cut short by the chain's name field (Carrefour, Yochananof, Osher Ad and Keshet publish names of
 * at most 20 characters; Victory cuts at 40): the name ENDS with a proper prefix of the word, at a word start.
 * Three letters are enough ("יוח", "קרפ"): measured on the 19.11 files, every Yochananof name that ends in
 * "יוח"/"יוחנ"/"יוחננ"/"יוחננו" is its own label, and the one near miss ("תבליני יוחאי ביטון") is not a prefix.
 * Two letters name the brand only right after a dash - Carrefour writes "<product> - קרפור <line>", so
 * "אורז פרסי 1 ק\"ג - קר" is the brand cut, while a bare "קר" at the end is the word cold ("שמן שומשום בכבישה
 * קר") and stays unread. One letter never counts. Only the item NAME is read: nothing cuts a manufacturer field
 * at a brand word.
 */
const cutRe = (word) => {
  const tails = (min) => Array.from({ length: Math.max(0, word.length - min) }, (_, i) => escape(word.slice(0, min + i))).reverse().join('|');
  const plain = tails(CUT_MIN_LETTERS);
  const dashed = tails(CUT_MIN_LETTERS_AFTER_DASH);
  const parts = [];
  if (plain) parts.push(`(?<![\\p{L}\\d])(?:${plain})`);
  if (dashed) parts.push(`[-–]\\s*(?:${dashed})`);
  return parts.length ? new RegExp(`(?:${parts.join('|')})[\\s.*]*$`, 'iu') : null;
};

/**
 * 22.11.2026 (receipt audit r5, tr-identity-labels): a chain whose name field is cut at a known length (`cutLength`
 * in config/private-label.json, Yochananof 20) may leave only TWO letters of its brand word - "שמן קנולה 1 ליטר  יו",
 * "מטליות מיקרופייבר יו". Two letters name the brand only when the name really reaches the cut (at least
 * cutLength - 1 characters once spaces are trimmed: the file keeps a double space the catalogue collapses), at a
 * word start, at the very end. Weaker than 'cut' - "מארז שמינייה מולר יו" is a yogurt cut, and 13 chains sell it -
 * so it is a separate signal, 'cut-short', that counts only for a barcode ONE chain family sells (like 'brand').
 */
const cutShortRe = (word) => {
  if (word.length < 3) return null;
  const tails = Array.from({ length: word.length - 2 }, (_, i) => escape(word.slice(0, 2 + i))).reverse().join('|');
  return new RegExp(`(?<![\\p{L}\\d])(?:${tails})[\\s.*]*$`, 'iu');
};

export function loadPrivateLabelConfig(file = DEFAULT_CONFIG) {
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  const out = {};
  for (const [chainId, c] of Object.entries(raw)) {
    if (chainId.startsWith('_')) continue;
    out[chainId] = {
      prefixes: c.prefixes ?? [],
      names: (c.names ?? []).map(wordRe),
      cut: (c.cut ?? []).map(cutRe).filter(Boolean),
      cutShort: c.cutLength ? (c.cut ?? []).map(cutShortRe).filter(Boolean) : [],
      cutLength: c.cutLength ?? null,
      exclude: (c.exclude ?? []).map(wordRe),
    };
  }
  return out;
}

let cached = null;
const config = () => (cached ??= loadPrivateLabelConfig());

/**
 * A shown name without any chain's own name in it (products session, 14.12.2026): a barcode sold by two or more chain
 * families is not one chain's product, so "שום יבש יבוא רמי לוי" is shown at Shufersal as "שום יבש יבוא". Only the
 * chains' `names` words (an `exclude` phrase - "מארז חסכון" - keeps its word); spaces and a dangling dash are tidied.
 * A name that would be left empty or with no letter is returned unchanged.
 */
export function withoutChainNames(name, cfg = config()) {
  const text = String(name ?? '');
  const res = Object.values(cfg).flatMap((c) => c.names);
  const kept = Object.values(cfg).flatMap((c) => c.exclude).filter((re) => re.test(text));
  if (kept.length) return text;
  let out = text;
  for (const re of res) out = out.replace(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'), ' ');
  out = out.replace(/\s*[-–]\s*$/u, '').replace(/^\s*[-–]\s*/u, '').replace(/\s{2,}/gu, ' ').trim();
  return /\p{L}/u.test(out) ? out : text;
}

/**
 * Which signal marks `item` as `chainId`'s private label: 'prefix' | 'name' | 'cut' | 'cut-short' | 'brand' | null.
 * 'brand' and 'cut-short' are weak: callers count them only for a barcode one chain family sells.
 * item = { gtin|code, name, brand|manufacturer, catalogBrand }
 *
 * 'brand' (20.11): the reviewed consumer brand of the barcode (`catalogBrand`, optional) is the chain's own name
 * while the chain's row cannot say so - Carrefour's 20-character name ends before the brand and its manufacturer
 * field names the packer. It is read for the chain's OWN rows only, like every other signal here, so a brand
 * record never marks another chain's row.
 */
export function privateLabelSignal(item, chainId, cfg = config()) {
  const c = cfg[chainId];
  if (!c) return null;
  const code = String(item.gtin ?? item.code ?? '');
  if (c.prefixes.some((p) => code.startsWith(p))) return 'prefix';
  const name = String(item.name ?? '');
  const text = `${name} ${item.brand ?? item.manufacturer ?? ''}`;
  if (c.exclude.some((re) => re.test(text))) return null;
  if (c.names.some((re) => re.test(text))) return 'name';
  if ((c.cut ?? []).some((re) => re.test(name))) return 'cut';
  if (c.cutShort?.length && name.trim().length >= c.cutLength - 1 && c.cutShort.some((re) => re.test(name))) return 'cut-short';
  const catalogBrand = String(item.catalogBrand ?? '');
  if (catalogBrand && c.names.some((re) => re.test(catalogBrand))) return 'brand';
  return null;
}

/** Signals that mark a row only when ONE chain family sells the barcode: the build applies that gate
 *  (scripts/build-products.mjs ownLabelOf). Nothing reading a single row can apply it. */
export const WEAK_OWN_LABEL = new Set(['brand', 'cut-short']);

/** True for a row that is the chain's own label on a signal the row alone proves. A weak signal
 *  (WEAK_OWN_LABEL) does not count unless the caller passes `{ includeWeak: true }` - it has applied the
 *  one-family gate itself. */
export function isPrivateLabel(item, chainId, cfg, { includeWeak = false } = {}) {
  const signal = privateLabelSignal(item, chainId, cfg);
  return signal != null && (includeWeak || !WEAK_OWN_LABEL.has(signal));
}
