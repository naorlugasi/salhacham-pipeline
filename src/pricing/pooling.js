/**
 * "מגוון" promotions: one promotion covering several barcodes ("3 ב-10 מגוון חטיפי אסם"). The register pools the
 * units of all participating items, so 2 × A + 1 × B earn the "3 ב-10" price. priceLine() works per line and would
 * miss it; poolBundles() runs after it, per chain, and re-prices lines that share a promotionId.
 *
 * Rules pooled: multi (N for X) and bundleFree (2+1). Assumptions where the files are silent:
 *   multi       the bundles cover the DEAREST units and the leftover units (not filling a bundle) are the CHEAPEST ones
 *               at shelf price; a bundle that would cost more than its units' shelf prices is not formed. 28.11.2026
 *               (receipt audit findings 256-258, victory/yochananof/osherad "6 ב 20" chips): until then the dearest
 *               units were left outside, so a basket was priced above what the register charges the shopper who
 *               puts the dearest bags in the bundle (34.70 where 32.00 is possible). The files do not say which
 *               units the register bundles; the estimate is the lowest total the rule allows, as with bundleFree.
 *   bundleFree  the free units are the CHEAPEST ones ("הזול מביניהם", as the chains write).
 * Club-only promotions and rules with maxQty are not pooled into bundles (kept per line). Weighted lines never pool.
 *
 * capPools() (27.11.2026, receipt audit R3 victory 'שוקולד פרה מוגבל 2 יח'' / ramilevy 'ביסלי אסם ב-1.90' maxQty 3):
 * a promotion's maxQty is the promotion's, not one barcode's - the chain's PromoFull row carries MaxQty on the
 * <Promotion>, once for all its items. priceLine() can only cap one line, so three bars of a "max 2" deal were all
 * priced at the promo price. capPools() runs after poolBundles(), per chain, over the lines whose WINNING regular rule
 * is a capped, non-club rule with a promotionId, and shares the cap across them: at most maxQty units in the basket
 * get the promotion. The units over it are priced by priceLine() with the line's OTHER regular promotions (an uncapped
 * "2 ב-20" on the same sauce still applies at the till), else the shelf price; a line better off without the capped
 * promotion altogether leaves the pool and frees its units for the others. Review fixes 27.11.2026:
 *   - one promotionId can carry different rules on different items (yochananof 374217: "3 ב-18" on some, "18 ₪
 *     ליחידה בקניית 3" on others); only lines whose winning rule has the same shape (type and parameters) share a
 *     pool, so each shape gets its own cap - a choice: the files give one MaxQty per promotion, but pricing every
 *     item with another item's rule is wrong in both directions.
 *   - a per-unit promo price is never above the shelf price, and a shared cap never lowers the basket total.
 *   - the club alternative is recomputed after the regular total rises (created when the club price now wins).
 *   Which units fall inside the cap is not in the files. 28.11.2026 (audit findings 256-258), the same principle as
 *   the bundles above: the units the promotion saves most on are inside (per-unit rules: the largest shelf-minus-promo
 *   saving; bundle rules: the dearest units), the rest stay outside; on an equal saving the earlier basket line keeps
 *   the promotion (the later one falls outside). Until then the dearest units stayed outside.
 * Club rules stay per line (members' prices are never in the regular total). Weighted or fractional lines never join.
 */
import { round2, describePromo, priceLine } from './promotions.js';

const sum = (a) => a.reduce((s, x) => s + x, 0);

/**
 * @param {Array} lines priced lines with { qty, unitPrice, lineTotal, savings, promo, _promos, _weighted }
 * Mutates lineTotal / savings / promo of pooled lines and adds `pooled: { promotionId, with: [names] }`.
 * Returns the extra savings found by pooling.
 */
export function poolBundles(lines) {
  const byPromo = new Map();
  for (const l of lines) {
    if (!l._promos || l._weighted || !Number.isInteger(l.qty) || l.qty <= 0 || l.unitPrice == null) continue;
    for (const p of l._promos) {
      if (p.club || p.maxQty || !p.promotionId || !['multi', 'bundleFree'].includes(p.type)) continue;
      if (!byPromo.has(p.promotionId)) byPromo.set(p.promotionId, []);
      byPromo.get(p.promotionId).push({ l, p });
    }
  }
  const candidates = [];
  for (const [promotionId, members] of byPromo) {
    if (members.length < 2) continue;
    const p = members[0].p;
    const units = members.flatMap(({ l }) => Array(l.qty).fill(l.unitPrice));
    if (!Math.floor(units.length / p.minQty)) continue;
    const pooledTotal = bundleTotal(p, units);
    const current = sum(members.map((m) => m.l.lineTotal));
    if (pooledTotal < current - 0.005) candidates.push({ promotionId, members, p, pooledTotal, gain: current - pooledTotal });
  }
  candidates.sort((a, b) => b.gain - a.gain);
  const taken = new Set();
  let extra = 0;
  for (const c of candidates) {
    if (c.members.some((m) => taken.has(m.l))) continue;
    const base = sum(c.members.map((m) => m.l.unitPrice * m.l.qty));
    let allocated = 0;
    c.members.forEach((m, i) => {
      const share = i === c.members.length - 1 ? round2(c.pooledTotal - allocated) : round2((c.pooledTotal * m.l.unitPrice * m.l.qty) / base);
      allocated = round2(allocated + share);
      m.l.lineTotal = share;
      m.l.savings = round2(m.l.unitPrice * m.l.qty - share);
      m.l.promo = describePromo(c.p);
      m.l._rule = c.p; // keep promoDetail (src/pricing/compare.js) in sync with the pooled rule
      m.l.pooled = { promotionId: c.promotionId, with: c.members.filter((o) => o !== m).map((o) => o.l.name) };
      taken.add(m.l);
    });
    extra += c.gain;
  }
  return round2(extra);
}

/** Price of one unit inside a per-unit promotion (null when the rule is not per unit); never above the shelf price. */
function perUnitPromoPrice(p, unitPrice) {
  switch (p.type) {
    case 'unit': return Math.min(unitPrice, p.unitPrice);
    case 'percent': return unitPrice * (1 - p.percent / 100);
    case 'discount': return Math.max(0, unitPrice - p.amount);
    default: return null;
  }
}

/**
 * Pooled total for whole units (shelf prices) under one bundle rule (see the header). multi: the bundles take the
 * dearest units, minQty at a time, and only while a bundle costs less than its units at shelf price; the cheapest
 * units are the leftovers. bundleFree: the cheapest units are the free ones.
 */
function bundleTotal(p, prices) {
  const units = [...prices].sort((a, b) => b - a);
  const groups = Math.floor(units.length / p.minQty);
  if (p.type !== 'multi') return sum(units) - sum([...units].sort((a, b) => a - b).slice(0, groups * p.freeQty));
  let total = sum(units);
  for (let g = 0; g < groups; g++) {
    const group = sum(units.slice(g * p.minQty, (g + 1) * p.minQty));
    if (group - p.totalPrice < 0.005) break; // sorted dearest first: no later bundle saves either
    total -= group - p.totalPrice;
  }
  return total;
}

const PER_UNIT_TYPES = new Set(['unit', 'percent', 'discount']);
const CAP_TYPES = new Set([...PER_UNIT_TYPES, 'multi', 'bundleFree']); // 'second' stays per line (no pooled reading)

/**
 * The rule's shape: one promotionId can carry different rules on different items (yochananof 374217 "עד 6 יח'" is
 * "3 ב-18" on some items and "18 ₪ ליחידה בקניית 3" on others). Only members with the same shape share a pool.
 */
const ruleShape = (p) => [p.promotionId, p.type, p.minQty ?? 1, p.maxQty, p.totalPrice, p.unitPrice, p.percent, p.amount, p.freeQty].join('|');

/** The line's regular promotions other than the capped one: what its units outside the cap can still get. */
const otherRegular = (l, promotionId) => (l._promos ?? []).filter((q) => !q.club && q.promotionId !== promotionId);

/** Per-member totals for one pool: inside units with the capped rule, outside units priced by priceLine() without it. */
function poolTotals(p, members) {
  const units = members.flatMap((m) => Array.from({ length: m.l.qty }, () => ({ m, price: m.l.unitPrice })));
  // the largest saving first (per-unit rules: shelf minus promo price; bundle rules: the dearest unit), earlier basket
  // line first on a tie: the first `cap` units keep the promotion, the later line's units fall outside
  const saving = (u) => round2(PER_UNIT_TYPES.has(p.type) ? u.price - perUnitPromoPrice(p, u.price) : u.price);
  units.sort((a, b) => saving(b) - saving(a) || a.m.order - b.m.order);
  const inside = units.slice(0, p.maxQty);
  const insideCount = new Map(members.map((m) => [m, 0]));
  for (const u of inside) insideCount.set(u.m, insideCount.get(u.m) + 1);
  const totals = new Map(members.map((m) => [m, 0]));
  if (PER_UNIT_TYPES.has(p.type)) {
    for (const u of inside) totals.set(u.m, totals.get(u.m) + perUnitPromoPrice(p, u.price));
  } else {
    // a bundle rule over the units inside the cap, shared out in proportion to their shelf value
    const pooled = bundleTotal(p, inside.map((u) => u.price));
    const base = sum(inside.map((u) => u.price));
    for (const u of inside) totals.set(u.m, totals.get(u.m) + (base ? (pooled * u.price) / base : 0));
  }
  const outsidePromo = new Map();
  for (const m of members) {
    const out = m.l.qty - insideCount.get(m);
    if (!out) continue;
    const r = priceLine({ unitPrice: m.l.unitPrice, qty: out, promotions: otherRegular(m.l, p.promotionId) });
    totals.set(m, totals.get(m) + r.total);
    outsidePromo.set(m, r.promo);
  }
  return { totals, insideCount, outsidePromo, units: units.length };
}

/** After a regular re-price: the line's club alternative, kept only while it beats the new regular total. */
function refreshClub(l) {
  if (!l.club) {
    const clubRules = (l._promos ?? []).filter((q) => q.club);
    if (!clubRules.length) return;
    const r = priceLine({ unitPrice: l.unitPrice, qty: l.qty, promotions: clubRules });
    if (!r.club) return;
    l.club = { lineTotal: r.club.total, promo: r.club.promoText, savings: 0, label: r.club.promo.clubLabel ?? null, detail: null };
    l._clubRule = r.club.promo;
  }
  if (l.club.lineTotal == null) return;
  if (l.club.lineTotal < l.lineTotal - 0.005) l.club.savings = round2(l.lineTotal - l.club.lineTotal);
  else { l.club = null; l._clubRule = null; }
}

/**
 * Shares a promotion's maxQty across the basket lines that won it (see the header). Mutates lineTotal / savings /
 * promo / _rule / pooled (and hint, club, _clubRule) of the lines it re-prices. Returns the change in the regular
 * total (positive: the basket costs more than per-line capping said; a shared cap never lowers it).
 */
export function capPools(lines) {
  const byShape = new Map();
  lines.forEach((l, order) => {
    const p = l._rule;
    if (!p || p.club || !(p.maxQty > 0) || !p.promotionId || !CAP_TYPES.has(p.type)) return;
    if (l._weighted || !Number.isInteger(l.qty) || l.qty <= 0 || l.unitPrice == null) return;
    const key = ruleShape(p);
    if (!byShape.has(key)) byShape.set(key, []);
    byShape.get(key).push({ l, p, order });
  });
  let delta = 0;
  for (const all of byShape.values()) {
    const p = all[0].p;
    const promotionId = p.promotionId;
    let members = all;
    let res = null;
    // A line better off without the capped promotion (its other promotion beats what the pool leaves it) leaves the
    // pool and frees its units for the others; the pool only shrinks, so this ends.
    const alone = new Map();
    for (;;) {
      if (members.length < 2) { res = null; break; }
      res = poolTotals(p, members);
      if (res.units <= p.maxQty) { res = null; break; } // every line was already inside its own cap, and so is the basket
      const leaving = members.filter((m) => {
        const r = priceLine({ unitPrice: m.l.unitPrice, qty: m.l.qty, promotions: otherRegular(m.l, promotionId) });
        if (r.total < res.totals.get(m) - 0.005) { alone.set(m, r); return true; }
        return false;
      });
      if (!leaving.length) break;
      members = members.filter((m) => !leaving.includes(m));
    }
    const current = sum(all.map((m) => m.l.lineTotal));
    const newTotals = new Map();
    for (const m of all) {
      if (res && res.totals.has(m)) newTotals.set(m, round2(res.totals.get(m)));
      else if (alone.has(m)) newTotals.set(m, alone.get(m).total);
      else newTotals.set(m, m.l.lineTotal);
    }
    const newTotal = round2(sum([...newTotals.values()]));
    // nothing changed, or (never expected) a shared cap that would make the basket cheaper: keep per-line prices
    if (Math.abs(newTotal - current) < 0.005 || newTotal < current) continue;
    const pooledMembers = res ? members : [];
    for (const m of all) {
      const l = m.l;
      const share = newTotals.get(m);
      if (Math.abs(share - l.lineTotal) < 0.005 && !pooledMembers.includes(m)) continue;
      l.lineTotal = share;
      l.savings = round2(l.unitPrice * l.qty - share);
      let rule;
      if (pooledMembers.includes(m)) {
        rule = res.insideCount.get(m) > 0 ? p : (res.outsidePromo.get(m) ?? null);
        l.pooled = { promotionId, with: pooledMembers.filter((o) => o !== m).map((o) => o.l.name) };
      } else {
        rule = alone.get(m)?.promo ?? null;
      }
      if (!(l.savings > 0.005)) rule = null;
      l.promo = rule ? describePromo(rule) : null;
      l._rule = rule; // keep promoDetail (src/pricing/compare.js) in sync with what is charged
      // "take N more" for this promotion: the basket already holds its cap
      if (l.hint && l.hint.promo === describePromo(p)) l.hint = null;
      refreshClub(l);
    }
    delta += newTotal - current;
  }
  return round2(delta);
}
