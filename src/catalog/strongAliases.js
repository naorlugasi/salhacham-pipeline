/**
 * Automatic barcode aliases on STRONG evidence only (receipt audit 20.11, round 2, ruling 9; Naor approved
 * 22.11.2026, docs/CONCEPTS.md "Barcode aliases on strong evidence"). Two barcodes are one product, folded
 * by the build, only when ALL FOUR hold, each read from the price files of the publish being built:
 *
 *   1. manufacturer   the normalised ManufacturerName of the two codes is equal (and says something: a
 *                     bare comma, "לא ידוע", a legal-entity string is no manufacturer). The manufacturer is
 *                     NOT part of the name compare below - it is only compared on its own.
 *   2. name           after stripping the manufacturer's words, the size, punctuation and spacing (the brand stays),
 *                     a chain name of one code equals a chain name of the other (word order kept; a
 *                     percent, a flavour, "zero" stay: only a number WITH its unit is a size). A code whose own chains disagree on
 *                     what it is (two best-supported names, each with a content word the other lacks) is `name-ambiguous` and never
 *                     matches. When the
 *                     manufacturer was the whole name ("קוקה קולה 1 ליטר") the size-stripped name is compared.
 *   3. size           the same size (value, unit, count), read from the names or a reviewed size. A code with
 *                     no size has none: it never passes.
 *   4. never together no chain FAMILY sells both codes (checked over every chain of the build). A chain that
 *                     lists both says, by itself, that they are two products.
 *
 * Besides those four: a pair the owner already marked "not the same" (config/products/not-aliases.json)
 * never passes; a group of three or more codes merges only when EVERY pair in it passes (a clique), else the
 * whole group goes to the queue; a name shared by more codes than MAX_BLOCK is too generic to read.
 *
 * Everything weaker stays a human decision: a pair that shares a normalised name but fails a test is returned
 * in `queue`, with the failing tests named, and is NEVER applied. Pure: plain rows in, plain data out.
 */
import { normalizeText } from './matching.js';
import { normalizeBrandField } from './attrs.js';
import { NOT_A_BRAND } from './brands.js';
import { parseSize } from './size.js';
import { fullNames } from './identity.js';

export const MAX_BLOCK = 25;

const UNIT_WORDS = ['ליטר', 'מיליליטר', 'מל', 'ל', 'גרם', 'גר', 'ג', 'קג', 'קילוגרם', 'קילו', 'יחידות', 'יחידה', 'יח', 'מטר', 'סמ', 'ממ', 'גרמים', 'ליטרים', 'פחיות', 'בקבוקים'];
// a unit word, or a cut of one: the chains clip names at ~20 characters ("1 לי", "1.5 מי")
const unitCut = (w) => UNIT_WORDS.some((u) => u === w || (w.length >= 1 && w.length < u.length && u.startsWith(w) && (w.length >= 2 || u === 'ליטר' || u === 'גרם')));
const NUM = /^\d+(?:\.\d+)?$/;
const SHARP = /(\d)(?=[^\d.\s%])/g;
const SHARP_BEFORE = /([^\d.\s%])(?=\d)/g;

/** The words of a chain name that name the PRODUCT: the size (a number with its unit, or a cut of it) removed, the
 *  words of the manufacturer removed, a lone "x" count mark dropped. Order kept. The reviewed BRAND is deliberately NOT
 *  stripped: one manufacturer sells several brands (Coca-Cola Company: Coca-Cola, Sprite, Fanta), and without the brand
 *  word "קולה זירו" and "ספרייט זירו" would read as the same name. */
export function nameKey(name, manufacturer) {
  const sizeOut = (text) => {
    const toks = normalizeText(text).replace(SHARP, '$1 ').replace(SHARP_BEFORE, '$1 ').split(' ').filter(Boolean);
    const out = [];
    for (let i = 0; i < toks.length; i++) {
      const w = toks[i];
      if (NUM.test(w)) {
        const next = toks[i + 1];
        if (next !== undefined && unitCut(next)) { i++; continue; }
        // a unit written BEFORE its number ("ליטר 1"): the unit word just kept is dropped with it
        if (out.length && unitCut(out[out.length - 1])) { out.pop(); continue; }
        // a number glued to nothing: kept (a fat percent is "3%", a count stays a count the other names may not say)
        out.push(w); continue;
      }
      if (/^[x×]$/.test(w)) continue;
      out.push(w);
    }
    return out;
  };
  const whole = sizeOut(name).join(' ');
  if (!manufacturer) return whole;
  const drop = new Set(normalizeText(manufacturer).split(' ').filter((w) => w.length >= 2));
  const words = sizeOut(name).filter((w) => !drop.has(w));
  return words.length ? words.join(' ') : whole;
}

/** the content words of a chain name: size, Latin-only words and unit words are not content */
const contentWords = (name) => new Set(nameKey(name, null).split(' ').filter((w) => w && !/^[a-z0-9.%]+$/i.test(w) && !UNIT_WORDS.includes(w) && !NUM.test(w)));

const usableManufacturer = (raw) => {
  const s = String(raw ?? '').trim();
  if (!s || /^[-\s,.]*$/.test(s) || /---|unknown|n\/a/i.test(s)) return null;
  // the legal-entity suffix (בע"מ) is stripped first, so "ברא צמחים בע"מ" and "ברא צמחים" are one manufacturer; a string
  // that is still a company description after that (תעשיות, שיווק, a street, a long number) is no manufacturer
  const n = normalizeBrandField(s);
  if (!n || (n.match(/\p{L}/gu) ?? []).length < 2 || NOT_A_BRAND.test(n)) return null;
  return normalizeText(n);
};

const sizeKey = (s) => (s && s.value > 0 ? `${s.value}|${s.unit}|${s.count ?? 1}|${s.perPack ?? ''}` : null);

/** the most common value of a list, or null on no value or a tie for first place */
function mode(values) {
  const c = new Map();
  for (const v of values) if (v) c.set(v, (c.get(v) ?? 0) + 1);
  const e = [...c.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  if (!e.length) return null;
  if (e[1] && e[1][1] === e[0][1]) return null;
  return e[0][0];
}

/**
 * @param rows  [{ chain, gtin, name, manufacturer, isWeighted }] - one per chain row; only barcoded, non-weighed rows count
 * @param opts  familyOf(chain) -> family id; reviewedSize(gtin) -> {value,unit,count}|null;
 *              notAliases: [[gtin, gtin, ...]] groups a person ruled "different"; configCanonicals: Set of gtins that already
 *              carry reviewed aliases
 * @returns { aliases: [{alias, canonical, why, basis}], queue: [{gtins, failing, names}], refused: {test: count}, blocksSkipped }
 */
export function findStrongAliases(rows, { familyOf = (c) => c, reviewedSize = () => null, notAliases = [], configCanonicals = new Set() } = {}) {
  const by = new Map();
  for (const r of rows) {
    if (!r.gtin || r.isWeighted) continue;
    const g = by.get(r.gtin) ?? { gtin: r.gtin, names: [], mfrs: [], rawMfr: new Map(), families: new Set(), nameFamilies: new Map() };
    const fam = familyOf(r.chain);
    g.families.add(fam);
    if (r.name) { g.names.push(r.name); (g.nameFamilies.get(r.name) ?? g.nameFamilies.set(r.name, new Set()).get(r.name)).add(fam); }
    const m = usableManufacturer(r.manufacturer);
    if (m) { g.mfrs.push(m); if (!g.rawMfr.has(m)) g.rawMfr.set(m, r.manufacturer); }
    by.set(r.gtin, g);
  }
  const notSame = new Set();
  for (const group of notAliases) for (const a of group) for (const b of group) if (a < b) notSame.add(`${a}|${b}`);

  const info = new Map();
  for (const g of by.values()) {
    const mfr = mode(g.mfrs);
    const full = fullNames(g.names);
    // a key counts by the chain families that give it; only the best-supported keys of a code speak for it, so
    // one chain's stray or wrong name never ties a code to another product
    const weight = new Map();
    for (const n of full) {
      const k = nameKey(n, mfr ? g.rawMfr.get(mfr) : null);
      if (k.length >= 2) weight.set(k, new Set([...(weight.get(k) ?? []), ...g.nameFamilies.get(n)]));
    }
    const top = Math.max(0, ...[...weight.values()].map((v) => v.size));
    const keys = new Set([...weight].filter(([, v]) => v.size === top).map(([k]) => k));
    // The code's own chains must not disagree on what it is: two best-supported names, each with a content word the
    // other lacks ("מתוקה" / "פיקנטי"), are two products behind one code, and it speaks for no match. A name that only
    // ADDS words, a Latin spelling and a bare unit word do not disagree; and a plainer name that more chain families
    // write than either of the two ("קוקה קולה" against "קוקה קולה קלאסי" / "קוקה קולה 1 ל בודד") outvotes their qualifiers.
    const own = new Map(); // content words (sorted) -> chain families that write exactly them (every name, cut ones too)
    for (const [n, fams] of g.nameFamilies) {
      const k = [...contentWords(n)].sort().join(' ');
      own.set(k, new Set([...(own.get(k) ?? []), ...fams]));
    }
    const topNames = [...new Set(full.filter((n) => keys.has(nameKey(n, mfr ? g.rawMfr.get(mfr) : null))))].map((n) => { const w = contentWords(n); return { w, sup: own.get([...w].sort().join(' '))?.size ?? 0 }; });
    const bridged = (a, b) => [...own].some(([k, fams]) => {
      const w = k ? k.split(' ') : [];
      return w.length && w.every((x) => a.w.has(x) && b.w.has(x)) && fams.size > Math.max(a.sup, b.sup);
    });
    const ambiguous = topNames.some((a, x) => topNames.some((b, y) => y > x && [...a.w].some((w) => !b.w.has(w)) && [...b.w].some((w) => !a.w.has(w)) && !bridged(a, b)));
    const size = mode(full.map((n) => sizeKey(parseSize(n)))) ?? sizeKey(reviewedSize(g.gtin));
    info.set(g.gtin, { gtin: g.gtin, mfr, keys, ambiguous, size, families: g.families, names: [...new Set(full)].slice(0, 4) });
  }

  // blocks: codes that share a normalised name
  const block = new Map();
  for (const i of info.values()) for (const k of i.keys) (block.get(k) ?? block.set(k, []).get(k)).push(i.gtin);
  let blocksSkipped = 0;
  const pairs = new Map(); // "a|b" -> failing tests
  for (const [k, gtins] of block) {
    if (gtins.length < 2) continue;
    if (gtins.length > MAX_BLOCK) { blocksSkipped++; continue; }
    gtins.sort();
    for (let x = 0; x < gtins.length; x++) for (let y = x + 1; y < gtins.length; y++) {
      const a = info.get(gtins[x]); const b = info.get(gtins[y]);
      const id = `${a.gtin}|${b.gtin}`;
      if (pairs.has(id)) continue;
      const failing = [];
      if (!a.mfr || !b.mfr || a.mfr !== b.mfr) failing.push('manufacturer');
      if (!a.size || !b.size || a.size !== b.size) failing.push('size');
      if ([...a.families].some((f) => b.families.has(f))) failing.push('both-sold-by-one-chain');
      // a code whose own chains disagree on what it is (several best-supported names) never speaks for a match
      if (a.ambiguous || b.ambiguous) failing.push('name-ambiguous');
      if (notSame.has(id)) failing.push('ruled-different');
      pairs.set(id, failing);
    }
  }

  // components over passing pairs; a component merges only as a clique
  const parent = new Map();
  const find = (x) => { while ((parent.get(x) ?? x) !== x) x = parent.get(x); return x; };
  const passing = [...pairs].filter(([, f]) => !f.length).map(([id]) => id.split('|'));
  for (const [a, b] of passing) { const ra = find(a); const rb = find(b); if (ra !== rb) parent.set(ra, rb); }
  const comps = new Map();
  for (const [a, b] of passing) for (const g of [a, b]) { const r = find(g); (comps.get(r) ?? comps.set(r, new Set()).get(r)).add(g); }

  const aliases = [];
  const queue = [];
  const merged = new Set();
  for (const set of comps.values()) {
    const members = [...set].sort();
    const bad = [];
    for (let x = 0; x < members.length; x++) for (let y = x + 1; y < members.length; y++) if (pairs.get(`${members[x]}|${members[y]}`)?.length || !pairs.has(`${members[x]}|${members[y]}`)) bad.push([members[x], members[y]]);
    const reviewed = members.filter((m) => configCanonicals.has(m));
    if (bad.length || reviewed.length > 1) {
      queue.push({ gtins: members, failing: [bad.length ? 'not-every-pair-passes' : 'two-reviewed-canonicals'], names: members.map((m) => info.get(m).names[0]) });
      for (const m of members) merged.add(m);
      continue;
    }
    const canonical = [...members].sort((p, q) => (configCanonicals.has(q) - configCanonicals.has(p)) || (info.get(q).families.size - info.get(p).families.size) || (p < q ? -1 : 1))[0];
    for (const m of members) {
      merged.add(m);
      if (m === canonical) continue;
      aliases.push({ alias: m, canonical, why: `automatic (ruling 9): same manufacturer, same name, same size, never sold together by one chain - ${info.get(m).names[0]} / ${info.get(canonical).names[0]}`, basis: 'strong' });
    }
  }
  // The weaker pairs share a normalised name and fail a test. A pair a chain sells together, or a person ruled
  // different, is not a candidate at all (counted in `refused`); a pair failing two tests is too far apart to be worth a
  // look; the near misses - exactly one of manufacturer / size failing - are the human queue.
  const refused = {};
  for (const [id, failing] of pairs) {
    if (!failing.length) continue;
    if (failing.includes('both-sold-by-one-chain') || failing.includes('ruled-different')) {
      const k = failing.includes('ruled-different') ? 'ruled-different' : 'both-sold-by-one-chain';
      refused[k] = (refused[k] ?? 0) + 1;
      continue;
    }
    if (failing.length > 1 && !failing.includes('name-ambiguous')) { refused['two-tests-fail'] = (refused['two-tests-fail'] ?? 0) + 1; continue; }
    const [a, b] = id.split('|');
    queue.push({ gtins: [a, b], failing, names: [info.get(a).names[0], info.get(b).names[0]], manufacturers: [info.get(a).mfr, info.get(b).mfr], sizes: [info.get(a).size, info.get(b).size] });
  }
  aliases.sort((p, q) => (p.alias < q.alias ? -1 : 1));
  return { aliases, queue, refused, blocksSkipped, info };
}
