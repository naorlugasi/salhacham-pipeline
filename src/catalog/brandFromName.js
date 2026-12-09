/**
 * Brand from the product's own name, for a barcode whose brand field is empty (Naor 9.12.2026, "כן, תבנה").
 *
 * 43% of the barcoded products carry no brand: the chains left ManufacturerName empty or wrote a filler. Many
 * of them state the brand in the name ("חטיף הריבו דובונים 100 גרם"). A word of a name is not a brand, though
 * ("אורגני", "ללא", "פלסטיק" are what a looser reading returns), so a phrase fills the field only when the
 * catalogue itself already proves it is one:
 *
 *   1. it is the brand of at least `minProducts` products (never a brand this file invents),
 *   2. at least `minOwn` of those products state it in their own name (the brand is written in names at all),
 *   3. products of OTHER brands state it at most `maxOtherShare` as often (a product word such as "אורגני" is
 *      in the names of hundreds of brands; "הריבו" is in the names of Haribo products only),
 *   4. it is not listed in config/products/brand-from-name.json `notBrands` (a brand name that is also an everyday
 *      word: "מנורה" is a candle brand and a lamp),
 *   5. it is a whole-word match in the empty product's name, and the longest such phrase; two different brands
 *      of the same length leave the field empty.
 *
 * Nothing here is a reviewed brand: the result fills `brand` only, and never feeds the signals that read
 * config/products/brands.json (own-label 'brand', manufacturer stripping).
 */

const PUNCT = /["'`״׳.,()\-–*\/+]/g;
const norm = (s) => ` ${String(s ?? '').replace(PUNCT, ' ').replace(/\s+/g, ' ').trim().toLowerCase()} `;
const letters = (s) => String(s).replace(/[^\p{L}]/gu, '').length;

/**
 * products: [{ id, name, brand, gtin }]. Returns Map(id -> brand) for the barcoded products whose brand is empty
 * and whose name states a brand that passes the rule. Pure: the caller assigns.
 */
export function brandsFromNames(products, { minProducts = 5, minOwn = 3, maxOtherShare = 0.1, notBrands = [] } = {}) {
  const never = new Set(notBrands.map(norm));
  const barcoded = (products ?? []).filter((p) => p && p.gtin && p.name);
  const count = new Map();
  for (const p of barcoded) if (p.brand) count.set(p.brand, (count.get(p.brand) ?? 0) + 1);
  const names = barcoded.map((p) => ({ p, n: norm(p.name) }));
  const byToken = new Map();
  names.forEach((x, i) => { for (const t of new Set(x.n.trim().split(' '))) { let a = byToken.get(t); if (!a) byToken.set(t, (a = [])); a.push(i); } });

  // phrase -> { brand, gaps } for the brands that pass 1-3; two brands that normalise to one phrase are one vote
  const passing = [];
  for (const [brand, n] of count) {
    if (n < minProducts || letters(brand) < 3) continue;
    const phrase = norm(brand);
    if (never.has(phrase)) continue;
    const first = phrase.trim().split(' ')[0];
    let own = 0, other = 0; const gaps = [];
    for (const i of byToken.get(first) ?? []) {
      const x = names[i];
      if (!x.n.includes(phrase)) continue;
      if (!x.p.brand) gaps.push(x.p);
      else if (norm(x.p.brand) === phrase) own++;
      else other++;
    }
    if (own >= minOwn && other <= own * maxOtherShare && gaps.length) passing.push({ brand, n, phrase, gaps });
  }

  const best = new Map(); // id -> { brand, len, n, tie }
  for (const c of passing) {
    for (const p of c.gaps) {
      const cur = best.get(p.id);
      const len = c.phrase.length;
      if (!cur || len > cur.len) best.set(p.id, { brand: c.brand, phrase: c.phrase, len, n: c.n, tie: false });
      else if (len === cur.len && c.phrase !== cur.phrase) cur.tie = true;
      else if (len === cur.len && c.n > cur.n) { cur.brand = c.brand; cur.n = c.n; } // same phrase, two spellings: the commoner
    }
  }
  const out = new Map();
  for (const [id, b] of best) if (!b.tie) out.set(id, b.brand);
  return out;
}
