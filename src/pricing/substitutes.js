/**
 * Substitutes (docs/CONCEPTS.md §4): finding another product that answers the same customer
 * intent (`product.conceptId`) at a given chain, either because the original is not sold there
 * or because a cheaper same-concept product exists.
 *
 * "Same concept" only opens the door. The rules of 22.9.2026 (src/pricing/substituteRules.js,
 * config/substitutes/rules.json) decide whether a candidate is really the same thing: same form of sale
 * (a kilo for a kilo), same department, size within tolerance, same physical form, same dietary variant,
 * same flavour / filling, the same percentage, and a price within a band of what the customer pays today.
 * A concept can be declared a shelf (`missingOnly`) or off limits (`none`), and concepts of one family
 * ("אורז": white, basmati, jasmine, brown) stand in for one another when the line would otherwise be lost.
 * Since 12.10 the families are the concept tree's own (config/concepts, src/catalog/concepts.js families()),
 * with rules.json `families` as an override layer (a family switched off, leaves kept out); a family stand-in
 * always carries the caveat 'other-family' ("מאותה משפחה").
 */
import { conceptById, concepts as allConcepts, families as treeFamilies } from '../catalog/concepts.js';
import { priceLine } from './promotions.js';
import { rules as loadRules, compatible, familyOf as familyOfRules, buildFamilyTree, conceptPolicy, sizeWithin as sizeWithinRule, sizeRatio, packRatio, ownMeasurePrices, twinKey, measureGap, compareMeasureGap, sameBrand, weightEquivalent, pieceMeasureRatio, pieceOutside, sameBrandOtherScript, sharedTastes, noConsumerBrand, orderAxisMatch, countOnlyMeasure, OTHER_SIZE_SPAN } from './substituteRules.js';
import { normalizeText, stem } from '../catalog/matching.js';

export const SIZE_TOLERANCE = 0.25;
export const sizeWithin = sizeWithinRule;

/** Sentinel for "the concept is unknown" - distinct from a concept whose sizeUnit is really null. */
const UNKNOWN_SIZE_UNIT = Symbol('unknown-size-unit');

// Real concept metadata comes from config/concepts/*.json via conceptById. Tests swap this seam
// so they stay deterministic and independent of that (concurrently edited) config.
let conceptLookup = conceptById;
/** Test-only: override concept lookup. Pass a falsy value to restore the real conceptById. */
export function _setConceptLookup(fn) { conceptLookup = typeof fn === 'function' ? fn : conceptById; }

// The four ordering mechanisms of 27.11.2026 (receipt audit 300/309, 557, 874, 721/960; docs/CONCEPTS.md rulings 3 and 6):
// `span` - a pack beyond OTHER_SIZE_SPAN of the shopper's gets no per-unit key; `names` - the name-closeness
// tie-break; `house` - a house brand's same-maker tier is the pricing chain's own label; `nameWord` - one listed place
// for the candidate carrying the shopper's distinguishing name word (nameWordPlace). All on, always, in production.
// No module switch (precommit review 28.11.2026: the audit's `_setOrdering` could leak a switched-off mechanism into
// every later compare of the process): a test that shows what one mechanism does passes `args.ordering` (e.g.
// `{ nameWord: false }`) to findSubstitute / findSubstitutes, and it holds for that one call only (withOrdering).
const ALL_ORDERING = Object.freeze({ span: true, names: true, house: true, nameWord: true });
let ordering = ALL_ORDERING;
/** Runs `fn` with `switches` over ALL_ORDERING and restores the previous ordering however `fn` ends. */
function withOrdering(switches, fn) {
  if (!switches) return fn();
  const before = ordering;
  ordering = Object.freeze({ ...ALL_ORDERING, ...switches });
  try { return fn(); } finally { ordering = before; }
}
/** entry -> its per-unit sort key from the last sortByUnitPrice (null: no comparable measure), for houseLeaders. */
const unitKeys = new WeakMap();

// The concept tree's families, one row per concept ({ conceptId, family: {id,name}, category }). Tests swap
// this seam for the same reason as conceptLookup; a falsy value restores the live tree.
let familyEntriesOverride = null;
/** Test-only: override the concept tree's family rows. Pass a falsy value to restore config/concepts. */
export function _setFamilyTree(entries) { familyEntriesOverride = entries || null; }
const familyTrees = new WeakMap(); // compiled rules -> { source, tree }
function familyTree(r) {
  const source = familyEntriesOverride ?? allConcepts();
  let hit = familyTrees.get(r);
  if (!hit || hit.source !== source) {
    const entries = familyEntriesOverride
      ?? treeFamilies(source).flatMap((f) => f.conceptIds.map((conceptId) => ({ conceptId, family: { id: f.id, name: f.name }, category: f.category })));
    hit = { source, tree: buildFamilyTree(entries, r) };
    familyTrees.set(r, hit);
  }
  return hit.tree;
}

/** The family a missing line of `conceptId` may borrow from (a hand-made rules.json family, else the concept
 * tree's), or null. The same answer evaluateSubstitutes acts on. */
export function familyOf(conceptId, r = loadRules()) { return conceptId ? familyOfRules(conceptId, r, familyTree(r)) : null; }

function conceptSizeUnit(conceptId) {
  const concept = conceptLookup(conceptId);
  // Guard: an unknown concept id gets no size-check bypass - both sizes are required and must match.
  return concept ? concept.sizeUnit : UNKNOWN_SIZE_UNIT;
}

// conceptId -> products, built once per MappingEngine (7,000+ products × every cart line × 14 chains otherwise).
const conceptIndexes = new WeakMap();
function productsByConcept(mapping) {
  let index = conceptIndexes.get(mapping);
  if (!index) {
    index = new Map();
    for (const p of mapping.productsById.values()) if (p.conceptId) (index.get(p.conceptId) ?? index.set(p.conceptId, []).get(p.conceptId)).push(p);
    conceptIndexes.set(mapping, index);
  }
  return index;
}

const gtinIndexes = new WeakMap();
/** The catalogue product of a barcode (products.json), or null. */
function productOfGtin(mapping, gtin) {
  if (!gtin) return null;
  let index = gtinIndexes.get(mapping);
  if (!index) {
    index = new Map();
    for (const p of mapping.productsById.values()) if (p.gtin) index.set(String(p.gtin), p);
    gtinIndexes.set(mapping, index);
  }
  return index.get(String(gtin)) ?? mapping.productsById.get(String(gtin)) ?? null;
}

function isPrivateLabelCandidate(product, storeItem, chainId) {
  return !!(storeItem?.privateLabel || product.privateLabelOf === chainId);
}

/**
 * The shopper's product with every name the chains give it by barcode (20.11, receipt audit): compatible() reads
 * its kind and flavours from these as well as from the catalogue name, which often says less ("ממרח השחר 500 גרם"
 * against a chain's "השחר ממרח שוקולד חלבי"). Only barcode and manual matches count - a concept or fuzzy match is
 * another product's name.
 */
function withChainNames(product, mapping) {
  if (!product.gtin) return product;
  const names = new Set();
  for (const chainId of Object.keys(mapping.catalogs ?? {})) {
    const resolved = mapping.resolve(product.id, chainId);
    const name = resolved && (resolved.method === 'gtin' || resolved.method === 'manual') ? resolved.storeItem.name : null;
    if (name && name !== product.name) names.add(name);
  }
  return names.size ? { ...product, names: [...names] } : product;
}

/** Same money, within rounding: the tie-break below prefers the chain's own brand among these. */
const TIE_EPSILON = 0.005;

/**
 * Every candidate for `product` at `chainId`, each with the verdict of the rules - the audit reads this,
 * findSubstitute picks the cheapest of the accepted ones.
 *
 * @param {object} args
 * @param {object} args.product the original (unified catalog) product
 * @param {number} args.qty
 * @param {string} args.chainId
 * @param {import('../catalog/mapping.js').MappingEngine} args.mapping
 * @param {'privateLabel'|'cheapest'} args.policy
 * @param {'cheaper'|'missing'} [args.purpose]  why we are looking: a cheaper offer on an available line, or a replacement for a line the chain cannot fill
 * @param {number|null} [args.referencePrice]   what the customer pays per unit/kg today (this chain's price; basePrice for a missing line)
 * @param {number|null} [args.referenceLine]    findSubstitute(s) only, a cheaper offer: what the shopper's own line costs at this
 *                                               chain - the offer must be cheaper for the quantity (cheaperForTheQuantity, ruling 2)
 * @param {'concept'|'family'} [args.scope]     same concept (default) or the concept's family (missing lines only)
 * @param {boolean} [args.rules]                false = the pre-22.9 behaviour (concept + size only); the audit's "before"
 */
export function evaluateSubstitutes({ product, qty, chainId, mapping, policy, purpose = 'cheaper', referencePrice = null, scope = 'concept', rules = true }) {
  const out = [];
  if (!product?.conceptId) return out;
  const r = rules ? loadRules() : null;
  // The family tier is for a line the chain cannot fill, never a cheaper offer, and needs the rules to know the
  // families; a concept that is off limits (`none`) borrows from none either.
  // A `confirm` concept (ruling 7: wine, coffee capsules) is the same kind exactly - nothing from its family.
  if (scope === 'family' && (!r || purpose !== 'missing' || ['none', 'confirm'].includes(conceptPolicy(product.conceptId, r)))) return out;
  const conceptIds = scope === 'family'
    ? (familyOf(product.conceptId, r)?.concepts ?? []).filter((c) => c !== product.conceptId)
    : [product.conceptId];
  const index = productsByConcept(mapping);
  const ownSizeUnit = conceptSizeUnit(product.conceptId);
  const shopper = r ? withChainNames(product, mapping) : product;
  // A cheaper offer in a department with no consumer brand (rules.json `unbranded`: produce; 27.11.2026, ruling 8
  // follow-through): the shopper's 'privateLabel' policy does not hold it back - a grower's name is no brand. Read
  // from the concept's department. compare.js offers such a candidate and never applies it on its own.
  const anyLabel = purpose === 'cheaper' && policy === 'privateLabel' && noConsumerBrand(conceptLookup(product.conceptId)?.category ?? product.category, r);
  for (const conceptId of conceptIds) {
    if (r) {
      const pol = conceptPolicy(conceptId, r);
      if (pol === 'none' || (pol === 'missingOnly' && purpose !== 'missing')) continue;
      // ('confirm', ruling 7: a missing line's offer of the same concept only - no cheaper offer, no family leaf)
      if (pol === 'confirm' && (purpose !== 'missing' || scope === 'family')) continue;
    }
    const sizeUnit = conceptSizeUnit(conceptId);
    const requireSize = sizeUnit !== null; // sizeUnit === null (a known concept with no size) skips the size check entirely
    // Across a family the two leaves must measure in the same unit (12.10); within one concept they always do.
    const sameSizeUnit = conceptId === product.conceptId || sizeUnit === ownSizeUnit;
    for (const candidate of index.get(conceptId) ?? []) {
      if (candidate.id === product.id) continue;
      const entry = { candidate, conceptId, ok: false, reason: null, resolved: null };
      out.push(entry);
      if (!rules && requireSize && !(product.isWeighted && candidate.isWeighted) && !sizeWithin(product.size, candidate.size, SIZE_TOLERANCE)) { entry.reason = 'size'; continue; }

      const resolved = mapping.resolve(candidate.id, chainId);
      if (!resolved || !resolved.storeItem.inStock) { entry.reason = 'not-sold'; continue; }
      entry.resolved = resolved;
      const item = resolved.storeItem;
      const privateLabel = isPrivateLabelCandidate(candidate, item, chainId);
      if (policy === 'privateLabel' && !privateLabel && !anyLabel) { entry.reason = 'policy'; continue; }

      if (r) {
        // In a piece-measured concept (rules.json `nearest`, cups) the candidate's pack count may be stated by
        // another chain's name only (27.11.2026, r3-en-cups-per-piece): compatible() reads every name of its barcode.
        const judged = r.nearestByConcept?.has(conceptId) ? withChainNames(candidate, mapping) : candidate;
        const verdict = compatible({ product: shopper, candidate: judged, requireSize, sizeUnit: typeof sizeUnit === 'string' ? sizeUnit : null, sameSizeUnit, referencePrice, candidatePrice: item.price, candidateName: item.name, purpose, qty }, r);
        if (!verdict.ok) { entry.reason = verdict.reason; continue; }
        if (verdict.caveats) entry.caveats = verdict.caveats;
        if (verdict.assumed) entry.assumed = true;
        if (verdict.offerOnly) entry.offerOnly = true;
        if (verdict.sizeBand) entry.sizeBand = true;
        // (owner ruling 13, review fix 28.11.2026: of those, the one piece the callers apply by themselves)
        if (verdict.cheaperPiece) entry.cheaperPiece = true;
        // (owner ruling 12, 27.11.2026: a last-resort other kind, or a candidate whose names state no kind for a cracked
        // olive - offered, never applied on its own)
        if (verdict.confirmOnly) entry.confirmOnly = true;
        // (owner ruling 16 amended, Naor 1.12.2026: a bag for a weighed nut line - only when no weighed row answers it)
        if (verdict.bagFallback) entry.bagFallback = true;
        // (Naor 1.12.2026, Victory salmon: a weighed row for a packed meat or fish line - only when no packed row answers it)
        if (verdict.weighedFallback) {
          // (guard, 1.12.2026, from the products track's membership round): a weighed product resolves to a chain row
          // through its concept or its name, and a barcoded row is its own product - offered for a packed line only
          // when that product is of the concept it answers ('חזה הודו גולן' sold by weight is pastrami-turkey, never
          // turkey breast). The product decides; the row's own concept tag only for a barcode with no product (backend
          // 1.12.2026: 7290000652832 is salmon-portions-frozen in the products but tagged salmon-frozen on the row).
          const own = productOfGtin(mapping, item.gtin);
          if (own ? own.conceptId !== conceptId : (item.conceptId && item.conceptId !== conceptId)) { entry.reason = 'form-of-sale'; continue; }
          entry.weighedFallback = true;
        }
        // (29.11.2026, receipt audit 741/894/901: a cup whose pack count is unknown - ranked after every known count)
        if (verdict.countUnknown) entry.countUnknown = true;
        // (owner ruling 15, 27.11.2026: under the price band's lower side - offered with 'much-cheaper', confirmed by the
        // shopper; kept out of `caveats` here so the ranking treats it as the product it is, toSubstituteResult adds it)
        if (verdict.muchCheaper) entry.muchCheaper = true;
        if (verdict.packs !== undefined && verdict.packs !== qty) entry.packs = verdict.packs;
        // (ruling 2, 27.11.2026: a pack of N of the shopper's own piece - the exact size, in whole packs)
        if (verdict.exactPieces) entry.exactPieces = true;
        // (29.11.2026, receipt audit 891/892/897: a cup compared as counts - the counts compared, and whether its
        // volume is outside the size tolerance of the shopper's, read from every chain's name of its barcode)
        if (verdict.pieceOutside) entry.pieceOutside = true;
        // (receipt audit 247, 29.11.2026: inside OTHER_SIZE_SPAN of the whole line only - a last resort, statesLess)
        if (verdict.lineSpan) entry.lineSpan = true;
        if (verdict.pieceSizes) entry.pieceSizes = verdict.pieceSizes;
        // (29.11.2026, audit ruling 539 with receipt audit 733/891/892/897: the cup's volume over the shopper's, read from
        // every name on both sides - standInOrder's cup order, cupArrange)
        if (r.nearestByConcept?.has(conceptId)) {
          const ratio = pieceMeasureRatio(shopper, [judged.name, item.name, ...(judged.names ?? [])], candidate.size, conceptId, r);
          if (ratio > 0) entry.pieceRatio = ratio;
        }
        // (ruling 3, 27.11.2026: more of the product on a `_more` axis - a double roll - at the shopper's own count)
        if (verdict.moreOf) entry.moreOf = true;
        if (verdict.percentGap !== undefined) entry.percentGap = verdict.percentGap;
        // (27.11.2026: how many taste words another flavour shares with the shopper's - lastResortOrder's tier)
        if (verdict.caveats?.includes('other-flavour')) entry.sharedTastes = sharedTastes(shopper, candidate, item.name, r);
      }

      // Ruling 2 (22.11.2026): an other-size stand-in is priced as the whole packs the shopper's quantity takes
      // (compatible() `packs`), never one pack per pack of the shopper's and never a fraction of a pack.
      const priced = priceLine({ unitPrice: item.price, qty: entry.packs ?? qty, promotions: item.promotions, isWeighted: item.isWeighted });
      Object.assign(entry, { ok: true, privateLabel, unitPrice: item.price, lineTotal: priced.total, savings: priced.savings });
    }
  }
  // Owner ruling 16 amended (Naor 1.12.2026, "במידה ואין שקול אפשר להציע שקית"): weighed first - a packed bag stands in for
  // a weighed nut line only when no weighed row of the chain does. And its reverse for meat and fish (Naor 1.12.2026,
  // Victory salmon, "כן, להציע"): a weighed row stands in for a packed line only when no packed row of the chain does.
  const fallback = (e) => e.bagFallback || e.weighedFallback;
  if (out.some(fallback) && out.some((e) => e.ok && !fallback(e) && !!e.candidate.isWeighted === !!product.isWeighted)) {
    for (const e of out) if (fallback(e)) Object.assign(e, { ok: false, reason: 'form-of-sale' });
  }
  return out;
}

/**
 * Ranks two accepted evaluateSubstitutes entries the pre-14.10 way: fewer caveats first, whatever the
 * price; among 'other-size' stand-ins the nearest size next (|ln ratio| treats half and double alike); then
 * the cheaper line; a tie within rounding goes to the chain's own brand (docs/CONCEPTS.md §4, private
 * label). Still used where Naor's 14.10 per-gram order does not apply: a cheaper offer (never a caveat, so
 * this is line price - see rankedSameConcept), a `scope: 'family'` pick, and a missing line's
 * 'other-flavour' last-resort pick. Negative when `a` should rank before `b`.
 */
function compareCandidates(a, b, product, tier = null) {
  const caveatCount = (e) => e.caveats?.length ?? 0;
  const ca = caveatCount(a), cb = caveatCount(b);
  if (ca !== cb) return ca - cb;
  // (owner ruling 22 with ruling 6, Naor 30.11.2026: a cheaper offer of the shopper's own brand before one of another
  // brand - `makerTier`, rankedSameConcept's cheaper branch only)
  if (tier) { const t = tier(a) - tier(b); if (t) return t; }
  const sizeDistance = (e) => {
    if (!e.caveats?.includes('other-size')) return 0;
    const ratio = sizeRatio(product.size, e.candidate.size);
    return ratio ? Math.abs(Math.log(ratio)) : Infinity;
  };
  const da = sizeDistance(a), db = sizeDistance(b);
  if (Math.abs(da - db) > 1e-9) return da - db;
  if (Math.abs(a.lineTotal - b.lineTotal) > TIE_EPSILON) return a.lineTotal - b.lineTotal;
  if (a.privateLabel !== b.privateLabel) return a.privateLabel ? -1 : 1;
  return 0;
}

/**
 * What a candidate costs per ONE of the shopper's own packs - Naor, 14.10: "מחיר פר גרם מהזול ליקר".
 * Ranking by this is ranking by price per gram / millilitre / unit, but it is measured against the shopper's
 * size through `sizeRatio`, the same comparison the size rules used to admit the candidate, so it is
 * unit-safe by construction: a gram is never weighed against a millilitre or a piece (sizeRatio is null
 * there), and a count-matched pack ("50 יחידות" against "50 שקיות x 1.5 גר") is compared by count, as the
 * rules compared it. `value * count` is the pack's measure on both sides (a 4x56 pack is 224).
 *
 * The price is the LINE price (what this cart pays for the candidate, promotions for this quantity
 * included), not the chain's shelf price: qty is the same for every candidate, so lineTotal / ratio orders
 * exactly like ₪ per gram for this cart - and a "2 ב-10" the shopper would get counts, which the shelf
 * price hides (measured on the receipts 14.10: per-kilo shelf price picked a ₪94.28 chicken fillet line
 * over a ₪90 one).
 *
 *  - two weighed products: both are priced by the kilo already, ratio 1 (₪/kg for this many kilos);
 *  - a candidate with no size that the rules accepted (22.11, receipt audit; substituteRules.js packRatio): one
 *    pack for one, so its line price - a 3.90 head of lettuce no longer sits behind a 7.90 one whose chain
 *    publishes "1 יח'", nor a 3.20 bunch of coriander behind a 70 g tray at 8.00;
 *  - the shopper's size unknown (every candidate 'size-unconfirmed', or a null size in a concept with no size
 *    unit), or the two sizes not comparable (a gram against a piece or a millilitre): null.
 * In a concept with no size unit (sizeUnit null) the size rules admit any pack, so the measure is used
 * only where the two sizes happen to be comparable - 650 g of cherry tomatoes against the shopper's 460 g
 * is cheaper per gram, a head of lettuce against a 250 g box is not comparable at all.
 * A null goes after every candidate with a measure, ranked by line price (compareByUnitPrice) - unless the
 * shopper's size is the unknown one and every candidate's is known: sortByUnitPrice then ranks the whole list
 * by the candidates' own price per measure (ownMeasurePrices).
 */
function packEquivalentPrice(entry, product, qty = null) {
  // Ruling 8 (Naor 22.11.2026): weighed against a box ('other-form-of-sale') is measured per kilo - the line scaled
  // to the shopper's own kilos (or boxes).
  if (!!product.isWeighted !== !!entry.candidate.isWeighted) return qty ? weightEquivalent(product, entry.candidate, entry.lineTotal, entry.packs ?? null, qty) : null;
  if (product.isWeighted && entry.candidate.isWeighted) return entry.lineTotal;
  // A bare count accepted for a pack of a measure (28.11.2026, receipt audit 127: "2 יח'" of foil for "2 × 7.5 מטר",
  // 'size-unconfirmed'): its measure is unknown, so it has no price per metre - after every measured candidate.
  if (entry.caveats?.includes('size-unconfirmed') && countOnlyMeasure(product.size, entry.candidate.size)) return null;
  // A cup whose pack count is unknown (compatible() `countUnknown`, 29.11.2026): no price per cup either.
  if (entry.countUnknown) return null;
  // (a cup compared as counts read from the names, compatible() `pieceSizes`: per cup, 29.11.2026)
  const ratio = entry.pieceSizes ? packRatio(entry.pieceSizes.shopper, entry.pieceSizes.candidate) : packRatio(product.size, entry.candidate.size);
  if (!ratio) return null;
  // Ruling 2 (22.11.2026): a line of whole packs (`packs`) is measured per what it buys - packs x ratio of the
  // shopper's packs - and scaled to the shopper's quantity, so the order stays price per gram / ml / piece.
  return entry.packs && qty ? (entry.lineTotal * qty) / (entry.packs * ratio) : entry.lineTotal / ratio;
}

/** A measure a name states (receipt audit 121, 27.11.2026; narrowed after review the same day): a number glued to a
 * count, length, weight or volume word ("7.5מ", "7.5 מטר", "60 מ X 2", "10 יח'", "500 גרם"), a multiplier ("X 2",
 * "2X"), or a pair/triple word ("זוג", "זוגי", "צמד", "שלישיית"). A bare digit is not one: a wattage, a model code
 * or a dimension ("100W", "MQ500", "BH-9875", "90*75", "70*50", "50/70 ס") states no pack, and neither does a number
 * glued to a word ("5 ב1", "39מברשת") or a model number before the singular "יחידה" ("דגם 6 יחידה"). */
const END = String.raw`(?=$|[\s,.;:)\-/])`;
const MEASURE = new RegExp([
  String.raw`(?<![\p{L}\d.,])\d+(?:[.,]\d+)?\s*(?:יח(?:ידות|['"׳])?${END}|מטר(?:ים)?|מ['׳]|מ${END}|גרם|גר['׳]?${END}|ג['׳]|ק"ג|קג${END}|מ"ל|מל${END}|ליטר|ל['׳])`,
  String.raw`(?:^|[\s(])[xX×]\s*\d+`,
  String.raw`\d+\s*[xX×]${END}`,
  String.raw`(?:^|[\s(])(?:זוג(?:י|ות)?|צמד|שלישיי?ת|רביעיי?ת)${END}`,
].join('|'), 'u');
export const namesAMeasure = (name) => MEASURE.test(String(name ?? ''));
/** A size-unconfirmed entry whose candidate states no size at all - no size, and no measure (namesAMeasure) in its
 * catalogue or chain name ("נייר אלומניום 7.5 מטר זוגי" states one the parser does not read) (compareByUnitPrice). A
 * weighed candidate is sold by the kilo and is not one. */
const statesNoSize = (e) => !!e.caveats?.includes('size-unconfirmed') && !e.candidate.isWeighted && !e.candidate.size
  && !namesAMeasure(e.candidate.name) && !namesAMeasure(e.resolved?.storeItem?.name);

/**
 * Ranks two accepted, same-product evaluateSubstitutes entries for a missing line's `alternatives` list
 * (Naor, 14.10: "אפשר 5, אבל חייב להיות אותו מוצר... מחיר פר גרם מהזול ליקר"): cheapest per unit of
 * measure first (`packEquivalentPrice`) - a confirmed (no caveat) and an 'other-size' candidate are the
 * same product in a different pack, so they rank together; the caveat count and "nearest size" no longer
 * separate them. Candidates with no comparable measure ('size-unconfirmed' - the shopper's OWN size is the
 * unknown one - or, in a concept with no size unit, a pack measured differently) go after every measured
 * one, by line price. A tie within rounding (a shekel amount on both branches, so TIE_EPSILON) goes to
 * the chain's own brand (docs/CONCEPTS.md §4, private label), then to the confirmed size over 'other-size'.
 * `key` caches packEquivalentPrice per entry.
 */
function compareByUnitPrice(a, b, key, gap = () => null, outside = () => false, shopperMeasure = false, near = () => 0, sizeGap = () => null) {
  // A percent the shopper's product states and the candidate's names do not (28.11.2026, receipt audit 224; compatible()
  // 'percent-unconfirmed', confirmOnly): after every candidate that states it, whatever the price.
  const ua = !!a.caveats?.includes('percent-unconfirmed'), ub = !!b.caveats?.includes('percent-unconfirmed');
  if (ua !== ub) return ua ? 1 : -1;
  // A cup whose pack count is unknown (29.11.2026, receipt audit 741/894/901; compatible() `countUnknown`, confirmOnly):
  // after every cup whose count is known, whatever the price.
  if (!!a.countUnknown !== !!b.countUnknown) return a.countUnknown ? 1 : -1;
  // A cup whose piece is outside the size tolerance of the shopper's (27.11.2026, rules.json `nearest`,
  // pieceOutside) is another cup, not a cheaper one: after every cup inside it, whatever the price.
  const oa = outside(a), ob = outside(b);
  if (oa !== ob) return oa ? 1 : -1;
  const pa = key(a), pb = key(b);
  if ((pa === null) !== (pb === null)) return pa === null ? 1 : -1;
  // Neither measured, and the shopper's name states a measure the files did not read as its size (27.11.2026, receipt
  // audit 121; `namesAMeasure` - a count, length, weight or volume, never a bare digit): a size-unconfirmed candidate
  // that states nothing (`statesNoSize`) goes after every other. A 2-roll pack of foil at 9.90 before an own-label roll
  // that no field or name gives a size at 8.90, for "2 XPO רדיד אלומיניום 7.5מ". A shopper whose name states nothing
  // ("ספוג רחצה") keeps the line-price order (X98, X99).
  if (pa === null && pb === null && shopperMeasure) { const sa = statesNoSize(a), sb = statesNoSize(b); if (sa !== sb) return sa ? 1 : -1; }
  const [va, vb] = pa === null ? [a.lineTotal, b.lineTotal] : [pa, pb];
  if (Math.abs(va - vb) > TIE_EPSILON) return va - vb;
  if (a.privateLabel !== b.privateLabel) return a.privateLabel ? -1 : 1;
  // Still level (a dozen eggs at exactly the 18-pack's price per egg): the shopper's own size first.
  const caveats = (a.caveats?.length ?? 0) - (b.caveats?.length ?? 0);
  if (caveats) return caveats;
  // Level on everything (20.11, audit ruling 539): the measure the names state, nearest the shopper's first -
  // a 9 oz cup before an 8 oz one for a 10 oz line, both 50 cups at 9.90 (rules.json `nearest`).
  const measured = compareMeasureGap(gap(a), gap(b));
  if (measured) return measured;
  // Then the stated size nearest the shopper's (r4 review fix, 27.11.2026; ruling 3): at an exact per-unit tie the
  // 100 ml toothpaste at 8.00 before a 125 ml one at 10.00, the 500 g penne at 3.00 before a 400 g at 2.40 - the
  // names do not decide over the shopper's own size.
  const ga = sizeGap(a), gb = sizeGap(b);
  if (ga !== null && gb !== null && Math.abs(ga - gb) > 1e-9) return ga - gb;
  // Last (27.11.2026, receipt audit 557): the candidate whose names share the most words with the shopper's
  // (`nameCloseness`) - the same deep-nourish wash in 750 ml before three other 750 ml washes of the brand at 17.90.
  return near(b) - near(a);
}

/** A word of the size or the pack - a unit of measure ("750 מ\"ל", "1 ליטר", "10 יח'") or a pack ("שקית", "מארז", "משאבה"):
 * not a word of the product's own (nameCloseness). */
const SIZE_WORDS = new Set(['גרמ', 'גרמים', 'גר', 'קג', 'מג', 'מל', 'ליטר', 'ליטרים', 'סמ', 'סמק', 'ממ', 'מטר', 'מטרים', 'יח', 'יחידה', 'יחידות', 'oz', 'ml', 'gr', 'kg', 'שקית', 'שקיות', 'מארז', 'אריזה', 'אריזת', 'חבילה', 'חבילת', 'בקבוק', 'פחית', 'פחיות', 'קופסה', 'קופסת', 'מגש', 'משאבה', 'בודד']);
/** The words of one name for nameCloseness: normalized, the brand and the manufacturer taken out as whole phrases
 * first (a manufacturer's name is never a product word), then the digits of each word ("6כריות" is "כריות", "סלק30" is
 * "סלק") and the words of a size ("מל", "ליטר", "יח"). */
function closenessWords(name, phrases, split = false) {
  let text = ` ${normalizeText(name)} `;
  for (const b of phrases) text = text.split(` ${b} `).join(' ');
  const words = new Set();
  // (`split`, nameWordPlace only: a word glued to a count is two words - "תימנית5יח" is "תימנית" and "יח")
  for (const raw of text.split(' ')) {
    for (const w of split ? raw.split(/[\d.%]+/) : [raw.replace(/[\d.%]+/g, '')]) if (w.length > 1 && !SIZE_WORDS.has(w)) words.add(w);
  }
  return words;
}
/** One word for nameCloseness: the same word, or one a chain's file cut short ("עמוק" for "עמוקה"), three letters at least. */
const sameWord = (x, y) => x === y || (Math.min(x.length, y.length) >= 3 && (x.startsWith(y) || y.startsWith(x)));
/** A word and, when it starts with a Hebrew prefix letter (ו ה ל ב מ ש) and three letters are left, the word without
 * it (r4 review fix, 27.11.2026): "ושמפו" is "שמפו", "וסבון" is "סבון". */
const PREFIX_LETTERS = new Set(['ו', 'ה', 'ל', 'ב', 'מ', 'ש']);
const variantsOf = (w) => (w.length >= 4 && PREFIX_LETTERS.has(w[0]) ? [w, w.slice(1)] : [w]);
/** How close a candidate's names are to the shopper's (27.11.2026, receipt audit 557), higher is closer - the
 * backend's card-row rule (bestCardRow, docs/CONCEPTS.md: "בשוויון השורה ששמה חולק הכי הרבה מילים"): the most words of
 * ONE name of the shopper's (the catalogue name, or one chain's name of the barcode - withChainNames) that the
 * candidate's names (its own and the chain's item) carry - the same word, or one a chain's file cut short ("עמוק" for
 * "עמוקה", three letters at least). Read name by name, so the words of two chains' names do not add up: "הזנה עמוקה"
 * at one chain and "להזנה עמוקה" at the next do not make a gentle "הזנה עדינה" wash as near as the deep one. */
export function nameCloseness(shopper, candidate, itemName) {
  const phrases = [shopper.brand, shopper.manufacturer, candidate.brand, candidate.manufacturer]
    .filter((b) => typeof b === 'string').map((b) => normalizeText(b)).filter((b) => b.length >= 2);
  const theirs = [...closenessWords(candidate.name ?? '', phrases), ...(itemName ? closenessWords(itemName, phrases) : [])];
  const same = (x, y) => variantsOf(x).some((v) => variantsOf(y).some((u) => sameWord(v, u)));
  let best = 0;
  for (const name of [shopper.name, ...(shopper.names ?? [])]) {
    if (!name) continue;
    let n = 0;
    for (const w of closenessWords(name, phrases)) if (theirs.some((t) => same(w, t))) n += 1;
    best = Math.max(best, n);
  }
  return best;
}

/** A candidate whose stated size is more than OTHER_SIZE_SPAN times the shopper's, or less than a third of it (27.11.2026,
 * receipt audit 300/309): its price per gram is no comparison - in a concept with no size unit the rules admit any
 * pack, and a 48 g Labello (really 4.8 g: one chain's name) led a 10 g lip balm and the chain's own at 10.00. */
function beyondSpan(product, candidate) {
  if (product.isWeighted || candidate.isWeighted) return false;
  const ratio = sizeRatio(product.size, candidate.size);
  return ratio > 0 && (ratio > OTHER_SIZE_SPAN + 1e-9 || ratio < 1 / OTHER_SIZE_SPAN - 1e-9);
}

/** Sorts same-product entries by unit price for `product` (see compareByUnitPrice). `shopper` is the shopper's product
 * with its chain names (withChainNames), for the name-closeness tie-break (nameCloseness); null - the last resort's
 * other flavours, whose names differ by their flavour words (tasteFirst orders those) - leaves the tie-break out. */
function sortByUnitPrice(entries, product, qty = null, shopper = null) {
  const cache = new Map();
  // The shopper's size unknown and every candidate's known (22.11): the candidates' own price per measure. A
  // pack more than OTHER_SIZE_SPAN times the cheapest line's size comes back null: after the rest, by line price.
  const own = !product.size && !product.isWeighted
    ? ownMeasurePrices(entries.map((e) => ({ size: e.candidate.isWeighted ? null : e.candidate.size, total: e.lineTotal })))
    : null;
  if (own) entries.forEach((e, i) => cache.set(e, own[i]));
  // A pack beyond OTHER_SIZE_SPAN of the shopper's known size (27.11.2026, receipt audit 300/309: what
  // ownMeasurePrices does when the shopper's size is the unknown one): no measure - after the measured, by line price.
  const key = (e) => {
    if (!cache.has(e)) cache.set(e, ordering.span && beyondSpan(product, e.candidate) ? null : packEquivalentPrice(e, product, qty));
    return cache.get(e);
  };
  const closeness = new Map();
  const near = (e) => {
    if (!ordering.names || !shopper) return 0;
    if (!closeness.has(e)) closeness.set(e, nameCloseness(shopper, e.candidate, e.resolved?.storeItem?.name));
    return closeness.get(e);
  };
  const r = loadRules();
  const gaps = new Map();
  const gap = (e) => { if (!gaps.has(e)) gaps.set(e, measureGap(product.name, [e.candidate.name, e.resolved?.storeItem?.name], product.conceptId, r)); return gaps.get(e); };
  const outsides = new Map();
  const outside = (e) => {
    if (!outsides.has(e)) outsides.set(e, !!e.pieceOutside || pieceOutside(pieceMeasureRatio(product, [e.candidate.name, e.resolved?.storeItem?.name], e.candidate.size, product.conceptId, r), r.sizeTolerance));
    return outsides.get(e);
  };
  // The stated size's distance from the shopper's, |ln ratio| (r4 review fix): only on the same-product list (with `near`),
  // and only inside the size tolerance (ruling 3's exact class, isExactSize): two packs outside it that tie per unit
  // keep their order (refuted 196: an 18-egg line, the 12 and the 30 at the same price per egg).
  const sizeGap = (e) => {
    if (!ordering.names || !shopper || product.isWeighted || e.candidate.isWeighted) return null;
    if (!product.size || !e.candidate.size || !sizeWithin(product.size, e.candidate.size, SIZE_TOLERANCE)) return null;
    const ratio = sizeRatio(product.size, e.candidate.size);
    return ratio > 0 ? Math.abs(Math.log(ratio)) : null;
  };
  const shopperNamesAMeasure = !product.size && !product.isWeighted && namesAMeasure(product.name);
  const sorted = leadWithAMatch(payLessNearTheLead(entries.sort((a, b) => compareByUnitPrice(a, b, key, gap, outside, shopperNamesAMeasure, near, sizeGap)), product, key));
  for (const e of sorted) unitKeys.set(e, key(e));
  return sorted;
}

/** How close per kilo two weighed-against-packed candidates are for the one cheaper to pay to lead (payLessNearTheLead). */
const PAY_LESS_SPAN = 0.05;

/**
 * Naor 2.12.2026 ("כן, זולה לתשלום", R1 compare, Carrefour walnuts; the backend's payLessNearTheLead, be96536): a line
 * weighed against packed (a nut bag, a tray, a weighed row for a packed line - ordered per kilo for the shopper's
 * quantity) is led by the candidate cheaper to pay when it is within 5% per kilo of the lead - 200 g at 17.20 (86.0/kg)
 * before 280 g at 24.00 (85.7/kg) for 198 g of walnuts. Only the run at the head of the per-kilo order that is within
 * the span moves; everything else stays. Packed against packed is untouched (the size-band ruling is open).
 */
function payLessNearTheLead(sorted, product, key) {
  const cross = (e) => !!product.isWeighted !== !!e.candidate.isWeighted;
  const lead = sorted[0];
  const base = lead ? key(lead) : null;
  if (!lead || base === null || !(base > 0) || !cross(lead)) return sorted;
  let end = 1;
  while (end < sorted.length && cross(sorted[end]) && key(sorted[end]) !== null && key(sorted[end]) <= base * (1 + PAY_LESS_SPAN)) end++;
  if (end === 1) return sorted;
  let best = 0;
  for (let i = 1; i < end; i++) if (sorted[i].lineTotal < sorted[best].lineTotal - TIE_EPSILON) best = i;
  if (best > 0) sorted.unshift(...sorted.splice(best, 1));
  return sorted;
}

/**
 * A candidate whose scent was only assumed (20.11: the shopper's product states none, compatible() `assumed`)
 * never LEADS while one that matches what the names say exists: a blueberry lip balm is not the offer for an
 * "original" one because it is cheaper. It keeps its place by price in the rest of the list the shopper chooses
 * from - the chain's own lavender soap at 7.90 is listed for a soap that names no scent.
 */
function leadWithAMatch(sorted) {
  if (!sorted[0]?.assumed) return sorted;
  const i = sorted.findIndex((e) => !e.assumed);
  if (i > 0) sorted.unshift(...sorted.splice(i, 1));
  return sorted;
}

function toSubstituteResult(entry, tier, family) {
  return {
    product: entry.candidate,
    resolved: entry.resolved,
    unitPrice: entry.unitPrice,
    lineTotal: entry.lineTotal,
    savings: entry.savings,
    privateLabel: entry.privateLabel,
    tier,
    family: family ? { id: family.id, name: family.name } : null,
    // Owner ruling 15 (Naor 27.11.2026): a candidate under the price band's lower side carries the caveat
    // 'much-cheaper' ("much cheaper - check it is the same product", last) and `confirmOnly` below.
    ...(entry.caveats || entry.muchCheaper ? { caveats: [...(entry.caveats ?? []), ...(entry.muchCheaper ? ['much-cheaper'] : [])] } : {}),
    // Ruling 2 (22.11.2026): the packs `lineTotal` is for, when not one per pack of the shopper's.
    ...(entry.packs ? { packs: entry.packs } : {}),
    // A produce piece let under the price band's lower side (compatible() `offerOnly`, 27.11.2026): an offer. Owner
    // ruling 13 (Naor 27.11.2026): compare.js applies it into the chain's total by itself (applyCheaperPiece, `autoSwap`)
    // only when compatible() also found positive evidence of one piece of the same product (`cheaperPiece`, 28.11.2026).
    ...(entry.offerOnly ? { offerOnly: true } : {}),
    ...(entry.cheaperPiece ? { cheaperPiece: true } : {}),
    // Owner ruling 12 (27.11.2026): compatible() `confirmOnly` - entered only when the shopper picks it. Also every
    // 'much-cheaper' candidate (owner ruling 15, 27.11.2026).
    ...(entry.confirmOnly ? { confirmOnly: true } : {}),
  };
}

/** The softenings that make a candidate another product (rulings 5 and 10, 22.11.2026): another flavour, another
 * fat percent; and from 27.11.2026 (owner ruling 12) another kind - a whole olive for a cracked one, the last resort
 * after every same-kind candidate. Another size is the same product in another pack. */
const SOFTENED = new Set(['other-flavour', 'other-percent', 'other-kind']);
/** Caveats that say nothing about the candidate's size (isExactSize, 14.12.2026). */
const SIZE_SILENT = new Set(['other-line', 'other-purpose']);

/** Same product as the customer's: same leaf, same kinds, same flavour signature - size may differ
 * (Naor, 14.10: "אפשר 5, אבל חייב להיות אותו מוצר"). An 'other-flavour' or 'other-percent' candidate answers the
 * concept but is a different product, so it is never a list member - only ever the last-resort single pick. */
const isSameProduct = (e) => !e.caveats?.some((c) => SOFTENED.has(c));

/**
 * Ruling 10 (Naor 22.11.2026): another fat percent is offered only as the NEAREST percent the chain has. Of the
 * 'other-percent' entries, those further from the shopper's percent than the nearest one are dropped; every other
 * entry is kept.
 */
function nearestPercentOnly(entries) {
  const gaps = entries.map((e) => e.percentGap).filter((g) => Number.isFinite(g));
  if (!gaps.length) return entries;
  const nearest = Math.min(...gaps);
  return entries.filter((e) => !Number.isFinite(e.percentGap) || e.percentGap <= nearest + 1e-9);
}

/**
 * The last-resort pick of a missing line that has no same product at the chain (rulings 5, 6 and 10, Naor
 * 22.11.2026): the softened entries - another flavour, the nearest other fat percent - the shopper's brand first
 * (ruling 6, across the size classes: the same brand's other filling before another brand's), then each group in
 * the same order as a same-product list (per unit of measure, ruling 3's exact size when it is cheaper at the till).
 * Before 22.11.2026 this was the same brand only, by fewest caveats (compareCandidates).
 */
function lastResortOrder(entries, args) {
  const sorted = sortByUnitPrice(nearestPercentOnly(entries.filter((e) => !isSameProduct(e))), args.product, args.qty);
  const house = houseLeaders(sorted, args.product, args.chainId);
  const mine = (e) => sameMakerEntry(args.product, e) || house(e);
  const groups = statesMaker(args.product)
    ? [sorted.filter(mine), sorted.filter((e) => !mine(e))]
    : [sorted];
  return groups.flatMap((group) => tasteFirst(group).flatMap((part) => standInOrder(part, args.product, args.chainId, namedShopper(args))));
}

/** The shopper's product with its chain names (withChainNames), for the name-closeness tie-break. */
const shopperOf = (args) => (args.mapping && ordering.names ? withChainNames(args.product, args.mapping) : args.product);
/** The shopper's product with its chain names for the order axes of standInOrder (not an audit switch: the backend
 * reads the same names, shopperArgs). */
const namedShopper = (args) => (args.mapping ? withChainNames(args.product, args.mapping) : args.product);

/**
 * Inside one maker group of the last resort (27.11.2026, receipt audit 325): another flavour that shares a taste
 * word with the shopper's (`sharedTastes`: mint-lime for lemon-lime) before one that shares none (berries, plain).
 * Entries that are not another flavour (the nearest other percent) stay in the first part. Order only: what is
 * admitted is compatible()'s.
 */
function tasteFirst(group) {
  const far = (e) => e.caveats?.includes('other-flavour') && !(e.sharedTastes > 0);
  return [group.filter((e) => !far(e)), group.filter(far)].filter((part) => part.length);
}

function dedupeByItem(entries) {
  const seenProducts = new Set();
  const seenItems = new Set();
  // One bottle under two barcodes (22.11, receipt audit): the chain's own name, the size and the line price are
  // all the same, so the shopper would read one row twice (substituteRules.js twinKey). The better-ranked stays.
  const seenTwins = new Set();
  const out = [];
  for (const e of entries) {
    const item = e.resolved?.storeItem;
    const itemKey = item ? String(item.storeItemId ?? item.code ?? item.gtin ?? '') : '';
    const twin = item ? twinKey(item.name, e.candidate.size, e.lineTotal) : null;
    if (seenProducts.has(e.candidate.id) || (itemKey && seenItems.has(itemKey)) || (twin && seenTwins.has(twin))) continue;
    seenProducts.add(e.candidate.id);
    if (itemKey) seenItems.add(itemKey);
    if (twin) seenTwins.add(twin);
    out.push(e);
  }
  return out;
}

/**
 * The first `limit` of a ranked, de-duplicated list - with one place kept for the shopper's own size (22.11,
 * receipt audit). Ranked per unit of measure, five bigger packs can fill the list and the pack the shopper
 * actually buys (six 500 ml bottles of soda at 16.00, beside 6 x 1.5 L packs) is never shown. When none of the
 * first `limit` is caveat-free and a caveat-free candidate exists further down, the best-ranked one takes the
 * last place. Who LEADS is untouched: the order above it, and the first entry, stay as ranked (14.10).
 */
function listWithOwnSize(ranked, limit, keep = null, words = null) {
  const list = ranked.slice(0, limit);
  const exact = (e) => !e.caveats?.length;
  if (limit < 2 || ranked.length <= limit) return list;
  let own = null;
  if (!list.some(exact)) {
    own = ranked.slice(limit).find(exact) ?? null;
    if (own) list[list.length - 1] = own;
  }
  // Ruling 3 (22.11.2026): the pack that is cheapest per unit of measure stays listed as the alternative when
  // the exact size leads - it takes the place of the last candidate that is not the shopper's own size.
  if (keep && ranked.includes(keep) && !list.includes(keep)) {
    let j = list.length - 1;
    while (j > 0 && exact(list[j])) j -= 1;
    if (j > 0) { list.splice(j, 1); list.push(keep); }
  }
  // The shopper's distinguishing name word (27.11.2026, receipt audit 721/960): see nameWordPlace.
  if (ordering.nameWord && words?.shopper) nameWordPlace(ranked, list, { ...words, brandWords: words.brandWords ?? new Set(), reserved: [own, keep].filter(Boolean), exact });
  return list;
}

/** Words that say nothing of a product's own (nameWordPlace): a degree or a scope ("מאוד", "במיוחד", "לכל", "סוגי"),
 * a praise ("מעולה", "איכותי"), "new". */
const NOT_A_PRODUCT_WORD = new Set(['מאוד', 'במיוחד', 'לכל', 'כל', 'סוגי', 'סוגים', 'הסוגים', 'של', 'עם', 'ללא', 'בלי', 'או', 'גם', 'מעולה', 'מעולים', 'איכותי', 'איכותית', 'חדש', 'חדשה', 'חדשים', 'מבצע', 'מיוחד', 'מיוחדת', 'ניחוח', 'טעם', 'סגנון', 'מספר', 'מידה'].map((w) => normalizeText(w)));
/** A count or a container (nameWordPlace): a pack's word, not the product's - "זוג", "שלישייה", "בצנצנת". */
const PACK_WORDS = [...SIZE_WORDS, ...['זוג', 'צמד', 'שלישייה', 'רביעייה', 'שישייה', 'מארז', 'צנצנת', 'גליל', 'גלילים'].map((w) => normalizeText(w))];
/** Same word for nameWordPlace: nameCloseness's reading (a Hebrew prefix letter off, a word a chain's file cut short). */
const closeWord = (x, y) => variantsOf(x).some((v) => variantsOf(y).some((u) => sameWord(v, u)));
/** closeWord for the words nameWordPlace counts as carried (r6 review fix, 27.11.2026): a word cut short is met from
 * four letters only - a three-letter word is read whole, so the shopper's "פרי" (fruit) is not "פריחה" (blossom). */
const carriedWord = (x, y) => variantsOf(x).some((v) => variantsOf(y).some((u) => u === v || (Math.min(u.length, v.length) >= 4 && (u.startsWith(v) || v.startsWith(u)))));
/** concept -> its words (name and synonyms) and its match patterns, for nameWordPlace. */
const conceptWordsCache = new WeakMap();
function conceptWords(concept) {
  if (!concept) return { words: [], patterns: [] };
  let out = conceptWordsCache.get(concept);
  if (!out) {
    const words = [];
    for (const n of [concept.name, ...(concept.synonyms ?? [])]) if (typeof n === 'string') words.push(...closenessWords(n, [], true));
    const patterns = [];
    for (const p of [...(concept.match?.all ?? []), ...(concept.match?.any ?? [])]) {
      try { if (typeof p === 'string') patterns.push(new RegExp(p, 'u')); } catch { /* a pattern this reading cannot compile says nothing */ }
    }
    out = { words, patterns };
    conceptWordsCache.set(concept, out);
  }
  return out;
}
/** mapping -> concept id -> the words of every brand and manufacturer filed in the concept (nameWordPlace: a maker's
 * name is never a product word, also where a name carries it unfiled - "סנו", "קולגייט"). */
const brandWordIndexes = new WeakMap();
function conceptBrandWords(mapping, conceptId) {
  if (!mapping?.productsById || !conceptId) return new Set();
  let byConcept = brandWordIndexes.get(mapping);
  if (!byConcept) brandWordIndexes.set(mapping, (byConcept = new Map()));
  let words = byConcept.get(conceptId);
  if (!words) {
    words = new Set();
    for (const p of productsByConcept(mapping).get(conceptId) ?? []) {
      for (const b of [p.brand, p.manufacturer]) if (typeof b === 'string') for (const w of normalizeText(b).split(' ')) if (w.length > 1) words.add(w);
    }
    byConcept.set(conceptId, words);
  }
  return words;
}

/**
 * One listed place for the candidate that carries the shopper's distinguishing name word (27.11.2026, receipt audit
 * 721/960). A Yemenite round pita at a chain whose only Yemenite pita is a 5-pack: ranked per unit, five regular
 * 10-packs fill the list and the one pita that says what the shopper's name says is never shown. The shopper's
 * distinguishing words are the words of its catalogue name (read as nameCloseness reads it: brand and manufacturer
 * out, size words and digits out - a word glued to a count, "תימנית5יח", is split there) of three letters or more
 * that are not the concept's (a word of its name or synonyms, or one its match patterns meet: "פיתה"), not a size or
 * pack word with a prefix letter ("בבקבוק"), not a word of a brand or manufacturer filed in the concept, and not a
 * word that says nothing of a product (NOT_A_PRODUCT_WORD). When a candidate further down carries such a word that
 * no listed candidate carries, the best-ranked one takes the last place that is neither the leader, nor a reserved
 * one (the own size, ruling 3's per-unit best), nor the only own-size entry left, nor the list's cheapest line at the
 * till, nor the only listed carrier of another of the shopper's words (r6 review fix); a word cut short is met from four
 * letters only (carriedWord). Who LEADS never changes, the
 * cheaper offer never changes, nothing is refused or admitted: the list's members only.
 */
function nameWordPlace(ranked, list, { shopper, concept, brandWords, reserved, exact }) {
  const { words: own, patterns } = conceptWords(concept);
  const plain = (w) => w.length >= 3 && !variantsOf(w).some((v) => [...NOT_A_PRODUCT_WORD].some((p) => sameWord(v, p)))
    && !variantsOf(w).some((v) => PACK_WORDS.some((p) => sameWord(v, p)) || brandWords.has(v) || own.some((c) => sameWord(v, c) || stem(v) === stem(c)) || patterns.some((p) => p.test(v)));
  const carried = new Map();
  // `loose` (r6 review fix): the words read as nameCloseness reads them, a three-letter word cut short included ("אנט"
  // for "אנטריקוט") - for keeping a listed carrier's place only; a place is taken on the strict reading (carriedWord).
  const wordsOf = (e, loose = false) => {
    let c = carried.get(e);
    if (!c) {
      const phrases = [shopper.brand, shopper.manufacturer, e.candidate.brand, e.candidate.manufacturer]
        .filter((b) => typeof b === 'string').map((b) => normalizeText(b)).filter((b) => b.length >= 2);
      const mine = [...closenessWords(shopper.name ?? '', phrases, true)].filter(plain);
      const theirs = [...closenessWords(e.candidate.name ?? '', phrases, true), ...closenessWords(e.resolved?.storeItem?.name ?? '', phrases, true)];
      c = { strict: new Set(mine.filter((w) => theirs.some((t) => carriedWord(w, t)))), loose: new Set(mine.filter((w) => theirs.some((t) => closeWord(w, t)))) };
      carried.set(e, c);
    }
    return loose ? c.loose : c.strict;
  };
  const listed = new Set();
  for (const e of list) for (const w of wordsOf(e)) listed.add(w);
  const pick = ranked.find((e) => !list.includes(e) && [...wordsOf(e)].some((w) => !listed.has(w)));
  if (!pick) return;
  const exactLeft = list.filter(exact).length;
  // r6 review fix (27.11.2026): one distinguishing word is never traded for another - a listed entry that is the only
  // one carrying a shopper word ("קקאו" in a cocoa wafer, when the pick says "חלב") keeps its place; and the list's
  // cheapest line at the till keeps its place too, so the shopper never loses the cheapest visible choice. No place
  // left: nothing is reserved.
  const onlyCarrier = (e) => [...wordsOf(e, true)].some((w) => !list.some((o) => o !== e && wordsOf(o, true).has(w)));
  const cheapestAtTill = list.reduce((m, e) => (Number.isFinite(e.lineTotal) && !(e.lineTotal >= m.lineTotal) ? e : m), list[0]);
  const kept = (e) => reserved.includes(e) || (exact(e) && exactLeft <= 1) || e === cheapestAtTill || onlyCarrier(e);
  let j = list.length - 1;
  while (j > 0 && kept(list[j])) j -= 1;
  if (j > 0) { list.splice(j, 1); list.push(pick); }
}

/** One maker for the shopper's purposes (ruling 6): the same brand (substituteRules.js sameBrand - a filler is no
 * brand), or, where a brand is not given, the own label of the same chain. */
const sameMaker = (a, b) => sameBrand(a.brand, b.brand) || (!!a.privateLabelOf && a.privateLabelOf === b.privateLabelOf);
const statesMaker = (p) => sameBrand(p.brand, p.brand) || !!p.privateLabelOf;
/** sameMaker for a ranked entry (27.11.2026, receipt audit 749-753): also one brand written in two alphabets
 * (sameBrandOtherScript) - one maker filed under "Sprite" at one chain and "ספרייט" at the next. The candidate is
 * read from its catalogue name and the chain's own. */
const sameMakerEntry = (product, e) => sameMaker(product, e.candidate)
  || sameBrandOtherScript(product.brand, [product.name], e.candidate.brand, [e.candidate.name, e.resolved?.storeItem?.name]);
/** A house brand for a house brand (27.11.2026, receipt audit 874; a wording choice of ruling 6): when the shopper's
 * product names no brand and is a chain's own label (`privateLabelOf`), its same-maker tier at another chain is that
 * chain's own label - Yochananof's own hand soap stands in as Rami Levy's own. Never for a shopper with a brand. */
const housePricing = (product, chainId) => ordering.house && !!chainId && !!product.privateLabelOf && !sameBrand(product.brand, product.brand);
const houseLabelEntry = (product, e, chainId) => housePricing(product, chainId) && e.candidate.privateLabelOf === chainId;
/** The house-brand entries of `entries` that take the same-maker tier (27.11.2026, conservative reading): an own label
 * of the pricing chain whose line is not dearer than the cheapest line of another maker in its group (`groupOf`: the
 * size class in standInOrder). A shopper who bought a chain's own label bought it for its price - a dearer own label
 * elsewhere (a 24.90 twin pizza for a 14.70 one, an 8.30 petit beurre for 6.80) does not lead; it keeps its place. */
function houseLeaders(entries, product, chainId, groupOf = () => 0) {
  if (!housePricing(product, chainId)) return () => false;
  const cheapest = new Map();
  const cheapestUnit = new Map();
  for (const e of entries) {
    if (sameMakerEntry(product, e)) continue;
    const g = groupOf(e);
    // per unit, against every other line of the group, the chain's other own labels too: an own 200 g bag of spinach
    // at 12.90 does not lead the chain's own 400 g at 15.90 (r4 review fix, 27.11.2026)
    const k = unitKeys.get(e);
    if (k !== null && k !== undefined) cheapestUnit.set(g, Math.min(cheapestUnit.get(g) ?? Infinity, k));
    if (houseLabelEntry(product, e, chainId)) continue;
    cheapest.set(g, Math.min(cheapest.get(g) ?? Infinity, e.lineTotal));
  }
  // Not dearer at the till AND not dearer per unit of measure (r4 review fix, 27.11.2026): a 750 ml own grape juice at
  // 14.90 is cheaper than Segal's 1 L at 15.50 only because it is smaller (19.87/L against 15.50/L) - it does not lead.
  // An own label with no per-unit key (no comparable measure) leads only where no other maker's line has one.
  const unitOk = (e) => {
    const best = cheapestUnit.get(groupOf(e));
    if (best === undefined) return true;
    const k = unitKeys.get(e);
    return k !== null && k !== undefined && k <= best + TIE_EPSILON;
  };
  return (e) => houseLabelEntry(product, e, chainId) && e.lineTotal <= (cheapest.get(groupOf(e)) ?? Infinity) + TIE_EPSILON && unitOk(e);
}

/**
 * The shopper's own size (ruling 3): a candidate accepted with no caveat whose size is within the size tolerance
 * (±25%) of the shopper's and is packed the same way - a multipack against a multipack (three 80 g tins against
 * four), a single pack against a single pack (a 6 x 500 ml pack is not a 3 L bottle; the pack rule already refuses
 * that pair). In a concept counted in pieces the count is the size itself, already held to the tolerance. Two
 * weighed products are the same size by definition (both by the kilo). A candidate with no size, or a shopper with
 * none, is not.
 */
function isExactSize(entry, product) {
  // more of the product at the shopper's own count (a `_more` axis, compatible() `moreOf`, 27.11.2026, receipt audit
  // X41): six double rolls for six regular ones are the shopper's size class - the same count, more paper - though
  // the caveat 'other-size' tells the shopper so (and keeps it from being applied unasked)
  if (entry.moreOf && !entry.caveats?.some((c) => c !== 'other-size')) {
    const [mine, theirs] = [product.size, entry.candidate.size];
    return !!mine && !!theirs && sizeWithin(mine, theirs, SIZE_TOLERANCE) && (mine.unit === 'unit' || ((mine.count ?? 1) > 1) === ((theirs.count ?? 1) > 1));
  }
  // (a softened last-resort entry, lastResortOrder: another flavour or percent says nothing about its size; nor does
  // the loose or packed form of two rows sold by the piece, ruling 8 by the piece - r4-en-produce-unit-offers
  // review fix, 27.11.2026: the bunch is still the bag's one piece)
  // (14.12.2026: nor does another brand or line, 'other-line', or another stated purpose, 'other-purpose' - the same size
  // of Schweppes for Sprite is the shopper's size class, ranked after the same maker's Zero, not as another size)
  if (entry.caveats?.some((c) => !SOFTENED.has(c) && !SIZE_SILENT.has(c) && !(c === 'other-form-of-sale' && !product.isWeighted && !entry.candidate.isWeighted))) return false;
  if (product.isWeighted && entry.candidate.isWeighted) return true;
  // a pack of N of the shopper's own piece for a quantity N divides (ruling 2, compatible() `exactPieces`, 27.11.2026):
  // a twin pack of the 125 ml tube for two tubes is the shopper's exact size
  if (entry.exactPieces) return true;
  const [mine, theirs] = [product.size, entry.candidate.size];
  if (!mine || !theirs || !sizeWithin(mine, theirs, SIZE_TOLERANCE)) return false;
  return mine.unit === 'unit' || ((mine.count ?? 1) > 1) === ((theirs.count ?? 1) > 1);
}

/**
 * The order of the cups inside one size class of a missing line's stand-ins, in a piece-measured concept (rules.json
 * `nearest`: disposable cups) - 29.11.2026, receipt audit 733/891/892/897 with audit ruling 539, once the chains'
 * quantity fields gave the cups their true counts and most of them came level on the count. `pieceRatio` is the cup's
 * volume over the shopper's (pieceMeasureRatio over every name of both barcodes, evaluateSubstitutes); an entry with
 * none keeps its place (byPlace), and a class with none is untouched.
 *  - A cup outside the size tolerance of the shopper's (`pieceOutside`) goes after every cup inside it, whatever its
 *    brand or price: a candidate whose count is known never loses to one whose cup is far off.
 *  - Inside each brand tier and order-axis tier (`groupOf`, standInOrder's byPlace; ruling 6 - review 29.11.2026, receipt
 *    audit 733: the shopper's brand at 236 ml for a 300 ml line before a nearer other brand), a cup no bigger than the
 *    shopper's comes nearest first (ruling 539: a 9 oz cup for a 10 oz line before a cheaper
 *    8 oz one - a smaller cup is cheaper because it holds less, as a pack cheaper only because it is smaller does not
 *    lead, 14.10), then by place.
 *  - A bigger cup goes in front of the first smaller cup it is cheaper than at the till (ruling 3: more for less), and
 *    after every smaller cup otherwise (the true 10 oz cup at 11.90 after the 9 oz one at 9.90, ruling 539); bigger
 *    cups keep their own order (per unit, by place).
 * `may(o, e)`: whether the cup order lets `o` stand before `e` - standInOrder's other-size entries pass an exact one only so.
 */
function cupOrder(r, groupOf = () => 0) {
  const tolerance = r?.sizeTolerance ?? SIZE_TOLERANCE;
  const ratioOf = (e) => (e.pieceRatio > 0 ? e.pieceRatio : null);
  const gap = (e) => (ratioOf(e) ? Math.abs(Math.log(ratioOf(e))) : 0);
  const bigger = (e) => ratioOf(e) !== null && ratioOf(e) > 1 + 1e-9;
  const off = (e) => !!e.pieceOutside || pieceOutside(ratioOf(e), tolerance);
  const cheaperAtTill = (o, e) => o.lineTotal < e.lineTotal - TIE_EPSILON || (Math.abs(o.lineTotal - e.lineTotal) <= TIE_EPSILON && gap(o) < gap(e) - 1e-9);
  const may = (o, e) => {
    if (ratioOf(o) === null || ratioOf(e) === null) return true;
    if (off(o) !== off(e)) return off(e);
    // another brand or order-axis tier: the cup order does not cross it (ruling 6; ruling 3 settles, review 29.11)
    if (groupOf(o) !== groupOf(e)) return true;
    if (bigger(o) && !bigger(e)) return cheaperAtTill(o, e);
    if (!bigger(o) && !bigger(e)) return gap(o) <= gap(e) + 1e-9;
    return true;
  };
  const arrangeRun = (inside) => {
    const smaller = inside.filter((e) => !bigger(e)).map((e, i) => [e, i])
      .sort(([a, i], [b, j]) => (Math.abs(gap(a) - gap(b)) > 1e-9 ? gap(a) - gap(b) : i - j)).map(([e]) => e);
    const out = [...smaller];
    let floor = 0;
    for (const o of inside.filter(bigger)) {
      let k = out.findIndex((e, i) => i >= floor && !bigger(e) && cheaperAtTill(o, e));
      if (k < 0) k = out.length;
      out.splice(k, 0, o);
      floor = k + 1;
    }
    return out;
  };
  // inside each brand / order-axis tier of the list (byPlace: groupOf runs are consecutive) - ruling 6 keeps the
  // shopper's brand first in its size class whatever the cup's nearness (review 29.11.2026, receipt audit 733); a cup
  // outside the tolerance goes after every cup inside it across the tiers
  const arrange = (list) => {
    if (!list.some((e) => ratioOf(e) !== null)) return list;
    const out = [];
    let run = [];
    for (const e of list.filter((x) => !off(x))) {
      if (run.length && groupOf(run[0]) !== groupOf(e)) { out.push(...arrangeRun(run)); run = []; }
      run.push(e);
    }
    out.push(...arrangeRun(run));
    return [...out, ...list.filter(off)];
  };
  return { arrange, may };
}

/**
 * The order of a missing line's stand-ins, rulings 3 and 6 (Naor 22.11.2026, "כן, כולן"). `sorted` is
 * the same product only (same kind and flavour; the size may differ), ranked per unit of measure (14.10).
 *  - Ruling 6: another brand with the same kind, flavour and size class is a valid stand-in, ranked after the
 *    same brand. The size class is the exact size (isExactSize) or another size; inside each class the shopper's
 *    brand comes first (a candidate whose brand is unknown is another brand; a shopper with no brand ranks every
 *    candidate together). A same-brand pack of another size is not put over an exact size of another brand:
 *    ruling 3 settles those two.
 *  - Ruling 3: the exact size wins when it is cheaper at the till for the shopper's quantity, and a tie goes to it.
 *    Inside the exact class the order stays per unit (14.10): a pack inside the tolerance that is cheaper at the
 *    till only because it is smaller (three pads for four, 300 g of pretzels for 400 g) does not lead - the reading
 *    ruling 2 gave a cheaper offer. An other-size entry goes in front of an exact-size entry only when it is cheaper
 *    at the till (its line is the whole packs the quantity takes, ruling 2) AND per unit (ranked ahead of it) than
 *    THAT entry and than every exact-size entry behind it (review 26.11): a bigger pack that is cheaper than every
 *    exact size it passes stays the default, and a dear exact size of the shopper's brand at the head no longer
 *    lets the bigger pack pass a cheaper exact size of another brand. An exact size smaller than the shopper's
 *    and dearer per unit than the bigger pack is cheaper at the till only because it is smaller: it does not hold
 *    the pack back (it is passed, not beaten) - as long as the pack costs no more at the till than the shopper's own
 *    size would in it (27.11.2026, receipt audit 158). Other-size entries placed in one gap keep
 *    their per-unit order, so the pack cheapest per unit of measure stays listed as the alternative.
 *  - Inside each class and brand tier (27.11.2026, receipt audit 192), a candidate stating the shopper's value on an
 *    order axis (rules.json `variant.orderAxes`: a tray's footprint) comes first. A `_more` axis value at the shopper's
 *    own count (a double roll, `moreOf`) is in the shopper's size class (isExactSize), with its caveat.
 * A candidate whose scent was only assumed still never leads (leadWithAMatch). The array carries `perUnitBest`, the
 * head of the per-unit order (sortByUnitPrice, itself after leadWithAMatch: the cheapest per unit of measure that
 * is not only assumed, when one exists), which findSubstitutes keeps on the list.
 */
function standInOrder(sorted, product, chainId = null, shopper = product) {
  const rank = new Map(sorted.map((e, i) => [e, i]));
  const brand = statesMaker(product);
  const house = houseLeaders(sorted, product, chainId, (e) => isExactSize(e, product));
  const tier = (e) => ((brand && sameMakerEntry(product, e)) || house(e) ? 0 : 1);
  // (27.11.2026, receipt audit 192: a candidate that states the shopper's value on an order axis - rules.json
  // `variant.orderAxes`, a tray's 26*32 footprint - goes ahead of one stating another or none, inside its tier)
  // The shopper's side is read with the chains' names of its barcode too (`shopper`, withChainNames - r6, 27.11.2026,
  // parity with the backend's shopperArgs): a catalogue name that states no footprint where a chain's name does.
  const r = loadRules();
  const axisMatches = new Map(sorted.map((e) => [e, orderAxisMatch(shopper ?? product, e.candidate, e.resolved?.storeItem?.name, r)]));
  const axis = (e) => (axisMatches.get(e) ? 0 : 1);
  const byPlace = (a, b) => tier(a) - tier(b) || axis(a) - axis(b) || rank.get(a) - rank.get(b);
  const cups = cupOrder(r, (e) => tier(e) * 2 + axis(e));
  const exact = cups.arrange(sorted.filter((e) => isExactSize(e, product)).sort(byPlace));
  const other = cups.arrange(sorted.filter((e) => !isExactSize(e, product)).sort(byPlace));
  // cheaper at the till AND per unit than exact entry `e` (a tie at the till goes to the exact size); a cup only where the
  // cup order lets it stand before `e` (cupOrder.may)
  const beats = (o, e) => o.lineTotal < e.lineTotal - TIE_EPSILON && rank.get(o) < rank.get(e) && cups.may(o, e);
  // an exact size smaller than the shopper's (inside the tolerance) and dearer per unit than \`o\` is cheaper at the
  // till only because it is smaller (three pads for four): it does not hold a bigger pack back, it stays listed -
  // as long as \`o\` costs no more at the till than the shopper's own size would in \`e\` (e's line scaled up to the
  // shopper's size; 27.11.2026, receipt audit 158, ruling 3): three 80 g tins at 14.90 for four are 19.87 at the
  // shopper's 320 g, and a 4 x 140 g pack at 24.90 does not pass them; a 200 g turmeric at 7.90 does pass a 100 g at
  // 7.80 for a 120 g line (9.36 at 120 g)
  const smallerOnly = (o, e) => {
    const ratio = sizeRatio(product.size, e.candidate.size) ?? 1;
    return ratio < 1 - 1e-9 && rank.get(o) < rank.get(e) && o.lineTotal <= e.lineTotal / ratio + TIE_EPSILON && cups.may(o, e);
  };
  const passes = (o, e) => beats(o, e) || smallerOnly(o, e);
  // the gap an other-size entry goes in: in front of an exact entry it beats, when it also passes every exact entry
  // behind that one (review 26.11: checked against all of them, not only the first)
  const gapOf = (o) => {
    let k = exact.length;
    while (k > 0 && passes(o, exact[k - 1])) k -= 1;
    while (k < exact.length && !beats(o, exact[k])) k += 1;
    return k;
  };
  const gaps = new Map(other.map((o) => [o, gapOf(o)]));
  const out = [];
  for (let k = 0; k <= exact.length; k += 1) {
    out.push(...other.filter((o) => gaps.get(o) === k));
    if (k < exact.length) out.push(exact[k]);
  }
  // What the shopper's product states and the candidate does not (28.11.2026, receipt audit 224 and 127): a percent
  // ('percent-unconfirmed') or a measure (a bare count for a measured pack, 'size-unconfirmed') goes after every entry
  // that states it, whatever its brand tier or price - stable, so each part keeps the order above.
  const late = out.filter((e) => statesLess(e, product));
  if (late.length && late.length < out.length) out.splice(0, out.length, ...out.filter((e) => !statesLess(e, product)), ...late);
  // (a house brand, 27.11.2026: inside the leading tier - the chain's own label that only assumes a scent leads when
  // no own label matches outright; another maker's match does not pass it)
  const ordered = housePricing(product, chainId) && out.length && tier(out[0]) === 0 ? leadWithAMatchAmong(out, (e) => tier(e) === 0) : leadWithAMatch(out);
  ordered.perUnitBest = sorted[0] ?? null;
  return ordered;
}

/** An entry that states less than the shopper's product on a property the shopper's names state (28.11.2026): an
 * unconfirmed percent, a bare count accepted for a pack of a measure, or a cup whose pack count is unknown
 * (`countUnknown`, 29.11.2026) (standInOrder). */
const statesLess = (e, product) => !!e.caveats?.includes('percent-unconfirmed') || !!e.countUnknown || !!e.lineSpan
  || (!!e.caveats?.includes('size-unconfirmed') && countOnlyMeasure(product.size, e.candidate.size));

/** leadWithAMatch among the entries `within` holds only: the first of them that is not only assumed leads. */
function leadWithAMatchAmong(sorted, within) {
  if (!sorted[0]?.assumed) return sorted;
  const i = sorted.findIndex((e) => within(e) && !e.assumed);
  if (i > 0) sorted.unshift(...sorted.splice(i, 1));
  return sorted;
}

/**
 * The ranked same-concept entries one search ranks (both findSubstitute and findSubstitutes read this, so
 * `findSubstitutes(args)[0]` is always `findSubstitute(args)` for `scope: 'concept'`):
 *  - a MISSING line (Naor, 14.10): only the same-product entries (no 'other-flavour'; 'other-size' and
 *    'size-unconfirmed' stay), cheapest per unit of measure first (sortByUnitPrice), then rulings 3 and 6
 *    (22.11.2026, standInOrder): the shopper's brand first, the exact size first when it is cheaper or equal at
 *    the till;
 *  - a CHEAPER offer on a line the chain does sell: every accepted entry by line price (compareCandidates
 *    - a cheaper offer never carries a caveat, so that is line price, then private label). Kept by line
 *    price on purpose (review 14.10): the offer's claim is "you save ₪X on this line", the caller drops a
 *    candidate whose line is not cheaper, and the size tolerance (±25%) already keeps the packs alike -
 *    ranking it per gram made the per-gram winner a bigger pack whose line costs more, and the offer was
 *    lost although a cheaper line existed (18 of 205 offers on Naor's five receipts).
 */
function rankedSameConcept(entries, args) {
  if (args.purpose === 'missing') return standInOrder(sortByUnitPrice(entries.filter(isSameProduct), args.product, args.qty, shopperOf(args)), args.product, args.chainId, namedShopper(args));
  // Owner ruling 22 (Naor 30.11.2026): the cheaper offer may be of any brand (compare.js DEFAULT_SUBSTITUTES); ruling 6's
  // order holds - the shopper's own maker first (sameMakerEntry), then every other brand by line price.
  // The tier orders what is OFFERED only: `byMaker: false` (compare.js offerCheaperAlternative's auto pick, review
  // 30.11.2026) keeps the pre-30.11 order by line price, so what `apply: 'auto'` applies does not change (ruling 22).
  // It comes after the caveat count on purpose: ruling 6 ranks another brand of the same kind, flavour and size class
  // after the same brand, so a same-brand candidate with a caveat (another size) does not lead an exact one.
  const maker = args.byMaker === false ? null : statesMaker(args.product);
  const makerTier = maker ? (e) => (sameMakerEntry(args.product, e) ? 0 : 1) : null;
  const kept = [...entries].filter((e) => cheaperForTheQuantity(e, args)).sort((a, b) => compareCandidates(a, b, args.product, makerTier));
  // At most sizeBand.maxPerLine offers of another size a line (Naor 3.12.2026); the same-size ones are not counted.
  const max = loadRules().sizeBand?.maxPerLine;
  if (!max) return kept;
  let other = 0;
  return kept.filter((e) => !e.sizeBand || ++other <= max);
}

/**
 * Ruling 2 (Naor 22.11.2026, "כן, כולן"): a cheaper offer is compared on what the shopper's quantity costs, so
 * a pack that is cheaper only because it is smaller is not a cheaper offer (two 120 g packs at 23.80 against
 * two 156 g at 27 buy 240 g for the price the shopper pays for 312 g at less). With `referenceLine` - what the
 * shopper's own line costs at this chain - a candidate stays only when its line is cheaper AND it is not
 * dearer per unit of measure (its pack-equivalent line, packEquivalentPrice, under referenceLine). A candidate
 * whose size cannot be measured against the shopper's keeps today's line comparison alone. No `referenceLine`
 * (the audit, and callers before 22.11.2026): every entry, as before.
 */
function cheaperForTheQuantity(entry, args) {
  const ref = args.referenceLine;
  if (!(Number.isFinite(ref) && ref > 0)) return true;
  const equivalent = packEquivalentPrice(entry, args.product, args.qty);
  // Another size inside rules.json sizeBand (Naor 3.12.2026): judged per unit of measure only - at least
  // minSavingPerUnit cheaper - since a pack up to twice the line's amount costs more at the till by design.
  const band = entry.sizeBand ? loadRules().sizeBand : null;
  if (band) return equivalent !== null && equivalent <= ref * (1 - band.minSavingPerUnit) + TIE_EPSILON;
  if (entry.lineTotal >= ref - TIE_EPSILON) return false;
  return equivalent === null || equivalent < ref - TIE_EPSILON;
}

/**
 * An accepted entry, and with `args.inBandOnly` (review of owner ruling 15, 28.11.2026) only one inside the price
 * band: a 'much-cheaper' candidate needs the shopper's confirmation, so the callers that APPLY a stand-in on their
 * own (`apply: 'auto'`) or offer one a take-all may take (compare.js) ask again without it - the in-band candidate
 * a much-cheaper leader would otherwise hide is what was applied / offered before ruling 15, and still is.
 */
const inBand = (e, args) => e.ok && !(args.inBandOnly && e.muchCheaper);

/**
 * Best candidate to answer `product`'s concept (or, `scope: 'family'`, its family) at `chainId`, or null.
 *
 * `scope: 'concept'`: the first of rankedSameConcept (for a missing line, the cheapest same product per
 * unit of measure - Naor, 14.10; for a cheaper offer, the cheapest line). When a missing line has NOT ONE
 * same-product candidate, a softened one answers instead - another flavour (never another kind), or the nearest
 * other fat percent - in lastResortOrder (rulings 5, 6 and 10, 22.11.2026: the shopper's brand first, then the
 * same-product order). Naor's 14.10 last-resort single pick, never a list member. `scope: 'family'` is the old
 * rule (`compareCandidates`: fewest caveats, nearest size, cheaper line, private label) over the nearest percent.
 * Same arguments as evaluateSubstitutes.
 *
 * @returns {{product:object, resolved:object, unitPrice:number, lineTotal:number, savings:number, privateLabel:boolean, tier:'concept'|'family', family:{id:string,name:string}|null, caveats?:string[]}|null}
 */
export function findSubstitute(args) {
  return withOrdering(args.ordering, () => findSubstituteOrdered(args));
}

function findSubstituteOrdered(args) {
  const scope = args.scope === 'family' ? 'family' : 'concept';
  const entries = evaluateSubstitutes({ ...args, scope }).filter((e) => inBand(e, args));
  let best = null;
  if (scope === 'concept') {
    best = rankedSameConcept(entries, args)[0] ?? null;
    if (!best && args.purpose === 'missing') best = lastResortOrder(entries, args)[0] ?? null;
  } else {
    // (ruling 10: a fat-percent leaf of the family stands in only as the nearest percent of the same brand)
    best = nearestPercentOnly(entries).sort((a, b) => compareCandidates(a, b, args.product))[0] ?? null;
  }
  if (!best) return null;
  const family = scope === 'family' ? familyOf(args.product.conceptId) : null;
  return toSubstituteResult(best, scope, family);
}

/**
 * The full ranked list a missing line's shopper chooses from (Naor, 12.10: "אתה צריך להציע לו את כל
 * האופציות להחלפה שיבחר לבד"; refined 14.10: "אפשר 5, אבל חייב להיות אותו מוצר").
 *
 * For a missing line every member is the same product as `args.product`: same leaf (`tier: 'concept'`
 * always - a family candidate is never a list member), same kinds, same flavour; size may differ
 * ('other-size', 'size-unconfirmed'). Ordered cheapest per gram / ml / unit first, measured against the
 * shopper's own size (packEquivalentPrice - Naor, 14.10: "מחיר פר גרם מהזול ליקר"); confirmed and
 * 'other-size' together, candidates with no comparable measure after, by line price; a tie goes to the
 * chain's own brand. For a cheaper offer (`purpose` not 'missing') the same list is by line price.
 *
 * De-duplicated by product id and by the chain item it resolves to - several weighed products can resolve,
 * through their concept, to the same cheapest chain item (12.10 review: ramilevy listed "תפוח אדמה לבן
 * ארוז" four times); the better-ranked one stays. So are two rows the shopper could not tell apart (one bottle
 * under two barcodes: same chain name, size and line price). Capped at `limit` (default 5) after the
 * de-duplication, the last place going to the best caveat-free candidate when the first `limit` hold none
 * (listWithOwnSize, 22.11): the shopper's own size is always among the choices when the chain sells it.
 *
 * **Empty is a real answer**: `[]` can still go with a single `alternative` - unavailableLine (compare.js)
 * then falls back to `findSubstitute({...args, scope: 'concept'}) ?? findSubstitute({...args, scope:
 * 'family'})` (other-flavour same brand, else the family) and reports `alternatives: []` beside it.
 * When non-empty, `findSubstitutes(args)[0]` is exactly `findSubstitute({...args, scope: 'concept'})`.
 *
 * @param {object} args    same as findSubstitute / evaluateSubstitutes (`args.scope` is ignored - always
 *                          a `scope: 'concept'` search)
 * @param {{limit?: number}} [opts]
 * @returns {Array<{product:object, resolved:object, unitPrice:number, lineTotal:number, savings:number, privateLabel:boolean, tier:'concept', family:null, caveats?:string[]}>}
 */
export function findSubstitutes(args, { limit = 5 } = {}) {
  return withOrdering(args.ordering, () => findSubstitutesOrdered(args, limit));
}

function findSubstitutesOrdered(args, limit) {
  const entries = evaluateSubstitutes({ ...args, scope: 'concept' }).filter((e) => inBand(e, args));
  const ranked = rankedSameConcept(entries, args);
  const words = { shopper: args.product, concept: conceptLookup(args.product.conceptId), brandWords: conceptBrandWords(args.mapping, args.product.conceptId) };
  return listWithOwnSize(dedupeByItem(ranked), limit, ranked.perUnitBest, words)
    .map((e) => toSubstituteResult(e, 'concept', null));
}
