import { priceLine, upsellHint, round2 } from './promotions.js';
import { poolBundles, capPools } from './pooling.js';
import { selectBranch, pickupBranches } from '../geo/branches.js';
import { priceListMeta } from '../catalog/priceList.js';
import { findSubstitute, findSubstitutes } from './substitutes.js';
import { autoApplies } from './substituteRules.js';

export const LINE_STATUS = {
  OK: 'ok',
  SUBSTITUTED: 'substituted',
  MISSING: 'missing',
  OUT_OF_STOCK: 'out_of_stock',
};

// Owner ruling 22 (Naor 30.11.2026): the cheaper offer on a line the chain sells shows ALL brands, not only the chain's
// own - the default for a shopper who never chose is 'cheapest' (was 'privateLabel'). A shopper's explicit 'privateLabel'
// is honoured (own label only). With the default `apply: 'ask'` nothing is applied: an other-brand cheaper offer is an
// offer. What `apply: 'auto'` applies does not change (review 30.11.2026): a `substitutes` with NO `policy` - the
// backend's default, a shopper who never chose - offers every brand and applies the own label only (offerPolicyOf /
// applyPolicyOf); an explicit 'cheapest' applies any brand by line price, as before. This object keeps `policy` because
// the legacy server (server/app.js sanitizeSubstitutes) validates against it; under `apply: 'ask'` the two agree.
export const DEFAULT_SUBSTITUTES = { policy: 'cheapest', apply: 'ask' };
const CHEAPER_EPSILON = 0.005; // avoid flagging an "alternative" that is cheaper only by rounding noise

function buildPricedLine({ product, usedProduct, resolved, qty, status, substituteReason }) {
  const item = resolved.storeItem;
  const priced = priceLine({ unitPrice: item.price, qty, promotions: item.promotions, isWeighted: item.isWeighted });
  const hint = upsellHint({ unitPrice: item.price, qty, promotions: item.promotions, isWeighted: item.isWeighted });
  return {
    productId: product.id,
    name: product.name,
    qty,
    unit: product.unit,
    status,
    storeItemId: item.storeItemId,
    storeItemName: item.name,
    substituteFor: status === LINE_STATUS.SUBSTITUTED ? product.name : null,
    substituteReason: status === LINE_STATUS.SUBSTITUTED ? substituteReason : null,
    usedProductId: usedProduct.id,
    unitPrice: item.price,
    lineTotal: priced.total,
    promo: priced.promoText,
    savings: priced.savings,
    // Per-item update stamp from the chain's price file (YYYY-MM-DD), src/catalog/priceXml.js.
    // Not the same as priceList.sourceDate/asOf below, which is when the file itself was published.
    priceDate: item.updatedAt ?? null,
    // Members-only price, when it beats the regular one (decision 19.9: shown on a separate line, never in the total).
    club: priced.club ? { lineTotal: priced.club.total, promo: priced.club.promoText, savings: priced.club.savings, label: priced.club.promo.clubLabel ?? null } : null,
    // "Take N more and save": reaching a bundle costs no more than the current quantity.
    hint: hint ? { addQty: hint.addQty, lineTotal: hint.total, promo: hint.promoText } : null,
    matchMethod: resolved.method,
    matchScore: resolved.score,
    // "יש זול יותר" (docs/CONCEPTS.md §4): a same-concept candidate cheaper than this line, offered rather
    // than applied (substitutes.apply === 'ask'). Null when apply === 'auto' or no cheaper candidate exists -
    // except a 'much-cheaper' candidate (owner ruling 15, 27.11.2026), which is never applied and so stays the
    // offer on a line `auto` gave the in-band candidate behind it (confirmOnly).
    alternative: null,
    // The full ranked list `alternative` (= alternatives[0]) comes from (Naor, 12.10): filled for a line the
    // chain cannot fill. A cheaper offer on an available line stays single (§4), except when it is 'much-cheaper'
    // (confirmOnly) and an in-band cheaper offer exists behind it: then [that offer, the in-band one] (review
    // 28.11.2026), so a take-all can take the second. Always an array, [] when there is nothing to choose, so a
    // client branches on length (as with `caveats`).
    alternatives: [],
    // promoDetail / club.detail (docs/PIPELINE-CONTRACT.md §4.3) are filled in by compareCart after
    // poolBundles() runs, from the winning rule kept below as _rule/_clubRule - pooling can change
    // lineTotal (and, for a "variety" bundle, which rule actually won), so unitPriceEffective has to be
    // computed after it, not here.
    promoDetail: null,
    _promos: item.promotions ?? [],
    _weighted: !!item.isWeighted,
    _rule: priced.promo ?? null,
    _clubRule: priced.club ? priced.club.promo : null,
  };
}

/**
 * The API-facing shape of a promotion rule for one priced line (docs/PIPELINE-CONTRACT.md §4.3):
 * the same rule that already determines lineTotal/promo (or club.lineTotal/club.promo), exposed with
 * its machine-readable fields. `unitPriceEffective` is lineTotal/qty (₪/kg for weighed lines) computed
 * from the FINAL lineTotal (after pooling). `label` is the promo text for the regular rule, and the
 * club's name (not its promo text) for the club rule - matching the existing top-level `club.label`.
 */
function ruleDetail(rule, lineTotal, qty, club, label) {
  if (!rule) return null;
  return {
    type: rule.type,
    minQty: rule.minQty ?? null,
    maxQty: rule.maxQty ?? null,
    unitPriceEffective: qty ? round2(lineTotal / qty) : null,
    validTo: rule.validTo ?? null,
    club,
    label,
    promotionId: rule.promotionId ?? null,
  };
}

/**
 * Offers (or, in `apply: 'auto'`, applies) a cheaper same-concept candidate on top of an already-priced
 * OK line, per `substitutes.policy` (§4). Called whenever the primary product is what's being priced -
 * whether because there was no explicit `substituteProductId`, or because one was given but did not
 * resolve at this chain (in which case it falls back here "as usual", §4).
 */
function offerCheaperAlternative(built, { product, qty, chainId, mapping, substitutes, keptOwn = false }) {
  if (substitutes.policy === 'none') return built;
  // Owner ruling 22 (Naor 30.11.2026), review 30.11: what is OFFERED widens, what is APPLIED does not change. Two
  // searches: `offerArgs` (offerPolicyOf: every brand unless the shopper chose 'privateLabel'; ruling 6's maker tier
  // orders it) builds the line's offers; `applyArgs` (applyPolicyOf: the own label when no policy was chosen, as the
  // pre-30.11 default; the pre-30.11 order by line price, `byMaker: false`) is what `apply: 'auto'` and ruling 13 apply.
  // A cheaper offer is same-concept only, and the customer's current price at this chain is the reference
  // the rules' price band is measured from (docs/CONCEPTS.md §4).
  // referenceLine (ruling 2, 22.11.2026): the offer must be cheaper for the shopper's quantity, not only smaller.
  const base = { product, qty, chainId, mapping, purpose: 'cheaper', referencePrice: built.unitPrice, referenceLine: built.lineTotal };
  const offerArgs = { ...base, policy: offerPolicyOf(substitutes) };
  const applyArgs = { ...base, policy: applyPolicyOf(substitutes), byMaker: false };
  const cheaper = (c) => (c && c.lineTotal < built.lineTotal - CHEAPER_EPSILON ? c : null);
  const candidate = cheaper(findSubstitute(offerArgs));
  if (!candidate) return built;
  // Owner ruling 15 (27.11.2026) only asks that a 'much-cheaper' candidate be confirmed; it never takes away the
  // in-band offer behind it (review 28.11.2026). That one - what this line was offered or given before ruling 15 -
  // is the one `apply: 'auto'` applies and a take-all may take; the much-cheaper leader stays shown beside it.
  const inBandCheaper = isMuchCheaper(candidate) ? cheaper(findSubstitute({ ...offerArgs, inBandOnly: true })) : candidate;
  // The same two picks of the apply search.
  const applyLead = cheaper(findSubstitute(applyArgs));
  const applyInBand = applyLead && isMuchCheaper(applyLead) ? cheaper(findSubstitute({ ...applyArgs, inBandOnly: true })) : applyLead;

  // (a `confirmOnly` concept has no cheaper offer at all; should one ever reach here it is offered, never applied)
  // Nor is a candidate the 'privateLabel' policy let through only because its department has no consumer brand
  // (produce, rules.json `unbranded`; 27.11.2026): an offer the shopper confirms, never applied on its own.
  // Nor one the price band's lower side let through only as a produce piece (compatible() `offerOnly`, 27.11.2026) by
  // `auto`'s own branch: owner ruling 13 applies such a piece before it, under every `apply` (below).
  // (compatible() `confirmOnly`, owner ruling 12, is a missing line's only; never applied should one reach here)
  // Nor one under the price band's lower side (owner ruling 15, Naor 27.11.2026: caveat 'much-cheaper', `confirmOnly`).
  const offerOnly = (c) => (applyArgs.policy === 'privateLabel' && !c.privateLabel) || c.offerOnly === true || c.confirmOnly === true;
  // Owner ruling 13 (Naor 27.11.2026): a much cheaper single piece of the same produce (a lettuce head at 3.90 for a
  // bag at 7.90, let under the price band's lower side by compatible() `offerOnly`) is applied into the chain's total
  // by itself, under every `apply` and every policy but 'none' - the one stand-in the server applies unasked.
  // `keptOwn`: the shopper switched back to their own product (priceCartLine) - the piece stays the line's offer.
  const piece = !keptOwn && autoApplies(product.conceptId) ? [applyLead, applyInBand].find(isCheaperPiece) ?? null : null;
  if (piece) return applyCheaperPiece(built, piece, cheaperOfferThan(offerArgs, applyArgs, piece, { leader: candidate, applyLead }) ?? piece, { product, qty });
  if (substitutes.apply === 'auto' && autoApplies(product.conceptId) && applyInBand && !offerOnly(applyInBand)) {
    const replaced = buildPricedLine({
      product,
      usedProduct: applyInBand.product,
      resolved: applyInBand.resolved,
      qty,
      status: LINE_STATUS.SUBSTITUTED,
      substituteReason: 'cheaper',
    });
    if (built.substituteTried) replaced.substituteTried = built.substituteTried;
    // Any offer cheaper still than what was applied (the much-cheaper leader, confirmOnly; under the default policy
    // another brand, ruling 22) stays an offer on the applied line, never applied (review 30.11.2026).
    const still = cheaperOfferThan(offerArgs, applyArgs, { product: applyInBand.product, lineTotal: replaced.lineTotal }, { leader: candidate, applyLead });
    if (still) replaced.alternative = toCheaperAlternative(still, replaced.lineTotal);
    return replaced;
  }

  built.alternative = toCheaperAlternative(candidate, built.lineTotal);
  // A much-cheaper `alternative` (confirmOnly) is followed by the in-band offer the take-all may take instead
  // (additive, 28.11.2026; `alternative` = alternatives[0] as on a missing line). [] otherwise, as before.
  // Owner ruling 22 (30.11.2026): the chain's own label, cheaper too but not the leader, comes last (`ownLabelBeside`).
  // Review 30.11.2026: ruling 6's maker tier may lead with the shopper's own brand; the cheapest offer by line price
  // (the pre-30.11 leader) is then not lost - it is listed right behind the leader, before the own label.
  const byPrice = offerArgs.policy === applyArgs.policy ? applyLead : cheaper(findSubstitute({ ...offerArgs, byMaker: false }));
  const priceLeader = byPrice && byPrice.lineTotal < candidate.lineTotal - CHEAPER_EPSILON ? byPrice : null;
  const ownLabel = ownLabelBeside(offerArgs, built, [candidate, inBandCheaper, priceLeader]);
  const seen = new Set([candidate.product.id]);
  const behind = [inBandCheaper, priceLeader, ownLabel].filter((c) => c && !seen.has(c.product.id) && seen.add(c.product.id));
  if (behind.length) built.alternatives = [built.alternative, ...behind.map((c) => toCheaperAlternative(c, built.lineTotal))];
  return built;
}

/**
 * Owner ruling 22 (Naor 30.11.2026, review 30.11): a shopper who never chose a brand policy (`policy` absent - the
 * default, DEFAULT_SUBSTITUTES) is OFFERED every brand and has applied, under `apply: 'auto'`, the own label only, as
 * before 30.11. An explicit choice is honoured as it always was: 'privateLabel' offers and applies the own label,
 * 'cheapest' offers and applies any brand by line price.
 */
export const offerPolicyOf = (substitutes) => substitutes?.policy ?? 'cheapest';
export const applyPolicyOf = (substitutes) => substitutes?.policy ?? 'privateLabel';

/**
 * What stays the line's `alternative` once the engine applied something (review 30.11.2026): the first of the offer
 * leader, the cheapest offer by line price (offer policy, `byMaker: false`) and the apply search's own leader (a
 * much-cheaper one, as before 30.11) that is cheaper than the applied line and is not the applied product. So an other
 * brand the default policy offers but does not apply is never lost behind the own label it applied; under an explicit
 * policy the two searches agree and this is the pre-30.11 rule (the much-cheaper leader only).
 */
function cheaperOfferThan(offerArgs, applyArgs, applied, picks) {
  const usedId = applied.product.id;
  const fits = (c) => c && c.lineTotal < applied.lineTotal - CHEAPER_EPSILON && c.product.id !== usedId;
  const byPrice = () => (offerArgs.policy === applyArgs.policy ? null : findSubstitute({ ...offerArgs, byMaker: false }));
  return [picks.leader, byPrice, picks.applyLead].map((c) => (typeof c === 'function' ? c() : c)).find(fits) ?? null;
}

/**
 * Owner ruling 22 (Naor 30.11.2026): the cheaper offer shows every brand (the default, and policy 'cheapest'). When its
 * leader is another brand, the chain's own label - what the 'privateLabel' policy offered on this line until 30.11 - is
 * not lost: its cheapest line, when also cheaper than the shopper's, is listed after the leader (and after the in-band
 * offer behind a much-cheaper leader) in the line's `alternatives`. Null when the offer search is the own label only,
 * when the leader is the own label, or when the own label is already in `shown`.
 */
function ownLabelBeside(offerArgs, built, shown) {
  if (offerArgs.policy !== 'cheapest' || shown[0]?.privateLabel) return null;
  const own = findSubstitute({ ...offerArgs, policy: 'privateLabel' });
  if (!own || !own.privateLabel || own.lineTotal >= built.lineTotal - CHEAPER_EPSILON) return null;
  return shown.some((c) => c && c.product.id === own.product.id) ? null : own;
}

/** Owner ruling 15 (27.11.2026): a candidate under the price band's lower side. */
const isMuchCheaper = (c) => !!c?.caveats?.includes('much-cheaper');

/**
 * Owner ruling 13 (Naor 27.11.2026): a cheaper offer that passed ONLY as a produce piece under the price band's lower
 * side (compatible() `offerOnly`: one piece against one piece, unbranded department, nothing weighed, no caveat) AND
 * with compatible()'s positive evidence of one piece of the same product (`cheaperPiece`, review fix 28.11.2026: a
 * concept sold by the head or the bunch, at most rules.json `unbranded.pieces.maxRatio` times cheaper, no count or pack
 * form in a name, the shopper's name words in the candidate's). Any caveat, `confirmOnly` ('much-cheaper' included),
 * another pack count or weaker evidence keeps it an offer, as before.
 */
const isCheaperPiece = (c) => !!c && c.offerOnly === true && c.cheaperPiece === true && !c.caveats?.length && !c.confirmOnly && !c.product.isWeighted
  && !c.resolved.storeItem.isWeighted && (c.packs === undefined || c.packs === null);

/**
 * Ruling 13: the line priced at the piece (status 'substituted', substituteReason 'cheaper', caveat 'cheaper-piece')
 * with the additive `autoSwap` naming what the shopper's own product costs here. The shopper switches back by sending
 * the line's own productId as its substituteProductId (their own choice always wins). A 'much-cheaper' leader that is
 * cheaper still stays the line's offer (confirmOnly), as on an auto-applied line.
 */
function applyCheaperPiece(built, piece, leader, { product, qty }) {
  const swapped = buildPricedLine({ product, usedProduct: piece.product, resolved: piece.resolved, qty, status: LINE_STATUS.SUBSTITUTED, substituteReason: 'cheaper' });
  if (built.substituteTried) swapped.substituteTried = built.substituteTried;
  swapped.caveats = [...(swapped.caveats ?? []), 'cheaper-piece'];
  swapped.autoSwap = { reason: 'cheaper-piece', original: { productId: product.id, unitPrice: built.unitPrice, linePrice: built.lineTotal } };
  if (leader !== piece && leader.lineTotal < swapped.lineTotal - CHEAPER_EPSILON) swapped.alternative = toCheaperAlternative(leader, swapped.lineTotal);
  return swapped;
}

/** One cheaper candidate as the API's cheaper-offer `alternative`, its saving measured from `against`. */
function toCheaperAlternative(candidate, against, allCaveats = false) {
  return {
    productId: candidate.product.id,
    name: candidate.product.name,
    storeItemName: candidate.resolved.storeItem.name,
    unitPrice: candidate.unitPrice,
    lineTotal: candidate.lineTotal,
    savings: round2(against - candidate.lineTotal),
    privateLabel: candidate.privateLabel,
    reason: 'cheaper',
    tier: candidate.tier,
    family: candidate.family,
    // Owner ruling 15 (Naor 27.11.2026, additive): a cheaper offer under the price band's lower side carries the
    // caveat 'much-cheaper' and `confirmOnly: true` - shown, entered only when the shopper confirms it, never by a
    // take-all. Absent on every other cheaper offer (whose caveats, if any, were never emitted here). `allCaveats`: a
    // much-cheaper missing-line stand-in kept as the offer on an auto-applied line keeps every caveat it has.
    // And 'other-size' (29.11.2026, receipt audit 403; rulings 3 and 6): a bigger pack of the same kind, cheaper at the
    // till and per unit of measure (compatible() `biggerPack`: `confirmOnly`, never applied), with the whole `packs`
    // the shopper's quantity takes.
    ...(isMuchCheaper(candidate) ? { caveats: allCaveats ? [...candidate.caveats] : [...otherSize(candidate), 'much-cheaper'] } : otherSize(candidate).length ? { caveats: otherSize(candidate) } : {}),
    ...(candidate.confirmOnly ? { confirmOnly: true } : {}),
    ...(candidate.caveats?.includes('other-size') && candidate.packs ? { packs: candidate.packs } : {}),
  };
}

/**
 * The caveats a cheaper offer carries besides 'much-cheaper', as a list ([] on every other offer): 'other-size' of a
 * bigger pack (receipt audit 403) and 'other-kind' of another lettuce kind (Naor 2.12.2026, "פה צריך הערה": offered,
 * confirmed, with its note - rules.json variant.groups.lettuce._otherKindNote).
 */
const otherSize = (c) => ['other-size', 'other-kind'].filter((k) => c?.caveats?.includes(k));

/**
 * The ranked SAME-PRODUCT candidates a line the chain cannot fill may choose from - same leaf only, never
 * the family (Naor, 14.10: "אפשר 5, אבל חייב להיות אותו מוצר"). The reference price is the catalog median
 * of the original (basePrice), there being no price of its own at this chain. Ordered cheapest per unit
 * of measure first (`findSubstitutes`'s own doc) - `unavailableLine`'s single pick (`alternative`) is the
 * first of this list when it is non-empty.
 */
function missingLineArgs({ product, qty, chainId, mapping, inBandOnly = false }) {
  return { product, qty, chainId, mapping, policy: 'cheapest', purpose: 'missing', referencePrice: product.basePrice ?? null, ...(inBandOnly ? { inBandOnly } : {}) };
}
function findMissingReplacements(args) {
  return findSubstitutes(missingLineArgs(args));
}

/**
 * The single last-resort pick for a missing line with NO same-product candidate at all (Naor, 14.10:
 * "אבל חייב להיות אותו מוצר" leaves `findMissingReplacements` empty there) - yesterday's (12.10) behaviour,
 * unchanged: an 'other-flavour' same-brand candidate of the same leaf if one exists, else the best
 * candidate from the concept's family ("אורז" for basmati when the chain has no basmati at all), carrying
 * 'other-family'. Null when neither exists either. Never returns anything findMissingReplacements would
 * already have found - callers only reach this when that list came back empty.
 */
function missingLineFallback(args) {
  const base = missingLineArgs(args);
  return findSubstitute({ ...base, scope: 'concept' }) ?? findSubstitute({ ...base, scope: 'family' });
}

/**
 * One missing-line candidate as the API's `alternative` shape (`caveats` always present, [] = confirmed).
 * `confirmOnly` (additive, 28.11.2026; rulings 7 and 11): the stand-in of a `confirmOnly` concept - wine, coffee
 * capsules, panty liners, sanitary pads - is never applied and enters no total until the shopper picks it; the
 * field says so to a client (the take-all button leaves it out). From 27.11.2026 (owner ruling 12) also a stand-in
 * the engine marks `confirmOnly` itself: a whole olive for a cracked one (caveat 'other-kind'), or an olive whose
 * names state no kind for a cracked one. Absent otherwise.
 */
function toMissingAlternative(found, confirmOnly = false) {
  return {
    productId: found.product.id, name: found.product.name, storeItemName: found.resolved.storeItem.name,
    unitPrice: found.unitPrice, lineTotal: found.lineTotal, savings: 0, privateLabel: found.privateLabel, reason: 'missing',
    tier: found.tier, family: found.family, caveats: found.caveats ?? [],
    ...(confirmOnly ? { confirmOnly: true } : {}),
  };
}

/**
 * The chain does not sell (or has no stock of) the product this line needs. Look for another product
 * answering the same concept - any brand, cheapest for the quantity; the customer's `policy` never applies
 * to a line that would otherwise be lost (§4). `apply: 'auto'` replaces it; `ask` (the default, decision
 * 20.9) keeps the line missing and offers the candidate. `substituteTried` names an explicit choice this
 * chain does not sell either - the line still gets offered a third product of the same concept (20.9).
 */
function unavailableLine({ product, qty, chainId, mapping, substitutes, primaryResolved, substituteTried = null }) {
  const status = !primaryResolved ? LINE_STATUS.MISSING : LINE_STATUS.OUT_OF_STOCK;
  const candidates = findMissingReplacements({ product, qty, chainId, mapping });
  // Naor, 14.10: when there is no same-product candidate at all, `alternative` still falls back to the old
  // single last-resort pick - but `alternatives` stays `[]`: one fallback offer, no list to choose from.
  const found = candidates[0] ?? missingLineFallback({ product, qty, chainId, mapping });
  // A replacement with a caveat (size unconfirmed, other flavour, other size, another leaf of the family) is
  // always asked about, never applied on its own - even under `apply: 'auto'`: the shopper has to see what is
  // different before it goes in the cart. A family stand-in therefore never reaches the `auto` branch below.
  // Nor is a stand-in for a `confirmOnly` concept (ruling 7, 22.11.2026: wine, coffee capsules; ruling 11, 27.11.2026:
  // panty liners, sanitary pads), caveat or not.
  // Nor one the engine marks `confirmOnly` (owner ruling 12, 27.11.2026: a whole olive for a cracked one, an olive that
  // states no kind).
  // A 'much-cheaper' leader (owner ruling 15) is confirmed by the shopper, but it does not take away the in-band
  // stand-in behind it (review 28.11.2026): `auto` applies that one, as before ruling 15, under the same conditions,
  // and keeps the much-cheaper leader as the line's offer when it is cheaper still.
  const autoOn = substitutes.apply === 'auto' && autoApplies(product.conceptId);
  const pick = autoOn && isMuchCheaper(found) ? findSubstitutes(missingLineArgs({ product, qty, chainId, mapping, inBandOnly: true }))[0] ?? null : found;
  if (pick && autoOn && !pick.caveats && !pick.confirmOnly) {
    const built = buildPricedLine({ product, usedProduct: pick.product, resolved: pick.resolved, qty, status: LINE_STATUS.SUBSTITUTED, substituteReason: 'missing' });
    built.substituteTried = substituteTried;
    built.substituteTier = pick.tier;
    built.substituteFamily = pick.family;
    if (pick !== found && found.lineTotal < built.lineTotal - CHEAPER_EPSILON) built.alternative = toCheaperAlternative(found, built.lineTotal, true);
    return built;
  }
  const confirmOnly = !autoApplies(product.conceptId);
  return {
    productId: product.id,
    name: product.name,
    qty,
    unit: product.unit,
    status,
    lineTotal: 0,
    priceDate: null,
    substituteTried,
    alternative: found ? toMissingAlternative(found, confirmOnly || !!found.confirmOnly) : null,
    // The rest of `candidates` (Naor, 12.10): "אתה צריך להציע לו את כל האופציות להחלפה שיבחר לבד" - every
    // eligible candidate for the shopper to pick from, `alternative` being alternatives[0]; [] when nothing
    // was found at all.
    alternatives: candidates.map((c) => toMissingAlternative(c, confirmOnly || !!c.confirmOnly)),
  };
}

function priceCartLine(line, chainId, { mapping, productsById, substitutes }) {
  const product = productsById.get(line.productId);
  if (!product) return { productId: line.productId, name: line.productId, qty: line.qty, status: LINE_STATUS.MISSING, lineTotal: 0, priceDate: null };

  const primaryResolved = mapping.resolve(product.id, chainId);
  const primaryAvailable = !!(primaryResolved && primaryResolved.storeItem.inStock);

  // Switching back (ruling 13 follow-through, 28.11.2026): the shopper's "substitute" is the line's own product - the
  // way back from an automatic swap (`autoSwap.original.productId`). Not a swap of a product for itself: the line is
  // priced as the original (no substituteReason / substituteFor / autoSwap; missing where the chain lacks it), and
  // nothing is swapped in by the engine on it - neither ruling 13's piece nor `apply: 'auto'`'s cheaper or missing
  // pick - because the shopper's choice wins. What would have been swapped in stays the line's ordinary offer.
  if (line.substituteProductId && line.substituteProductId === product.id) {
    const own = { ...substitutes, apply: 'ask' };
    if (!primaryAvailable) return unavailableLine({ product, qty: line.qty, chainId, mapping, substitutes: own, primaryResolved });
    const built = buildPricedLine({ product, usedProduct: product, resolved: primaryResolved, qty: line.qty, status: LINE_STATUS.OK });
    return offerCheaperAlternative(built, { product, qty: line.qty, chainId, mapping, substitutes: own, keptOwn: true });
  }

  // An explicit customer substitute (docs/CONCEPTS.md §4) is checked first and, when it resolves and is
  // in stock at this chain, ALWAYS wins - regardless of whether the original itself is available.
  if (line.substituteProductId) {
    const substitute = productsById.get(line.substituteProductId);
    const subResolved = substitute ? mapping.resolve(substitute.id, chainId) : null;
    if (subResolved && subResolved.storeItem.inStock) {
      return buildPricedLine({
        product,
        usedProduct: substitute,
        resolved: subResolved,
        qty: line.qty,
        status: LINE_STATUS.SUBSTITUTED,
        substituteReason: 'customer',
      });
    }

    // The chosen substitute isn't sold (or in stock) here. Fall back to the original when it is available;
    // otherwise the line is not simply lost: a third product of the same concept is offered (20.9).
    if (!primaryAvailable) {
      return unavailableLine({ product, qty: line.qty, chainId, mapping, substitutes, primaryResolved, substituteTried: substitute ? substitute.name : null });
    }

    let built = buildPricedLine({ product, usedProduct: product, resolved: primaryResolved, qty: line.qty, status: LINE_STATUS.OK });
    built.substituteTried = substitute ? substitute.name : null;
    // Cheaper-alternative offers still apply as usual (§4) - the failed explicit choice doesn't suppress them. But the
    // shopper chose a product (precommit review 28.11.2026): ruling 13's piece is not swapped in by itself on this
    // fallback (`keptOwn`), it stays the line's offer - the shopper's choice always wins. `apply: 'auto'`'s in-band
    // cheaper pick is the shopper's own setting and is unchanged. Same in the backend's basket.ts priceOneLine.
    built = offerCheaperAlternative(built, { product, qty: line.qty, chainId, mapping, substitutes, keptOwn: true });
    return built;
  }

  if (!primaryAvailable) {
    return unavailableLine({ product, qty: line.qty, chainId, mapping, substitutes, primaryResolved });
  }

  const built = buildPricedLine({ product, usedProduct: product, resolved: primaryResolved, qty: line.qty, status: LINE_STATUS.OK });
  // Available line with a cheaper same-concept candidate, per `substitutes.policy` (§4).
  return offerCheaperAlternative(built, { product, qty: line.qty, chainId, mapping, substitutes });
}

function availabilityText(available, total, missingCount) {
  if (total === 0) return 'הסל ריק';
  if (missingCount === 0) return `כל ${total} המוצרים זמינים`;
  return `ברשת זו חסרים ${missingCount} מוצרים מתוך ${total}`;
}

/**
 * Build the comparison table for a cart across all chains.
 *
 * Lines whose product is no longer in the unified catalog (the pipeline drops products sold by
 * fewer than 3 chains, docs/PIPELINE-CONTRACT.md §2.1) are reported in `unknownProducts` and
 * excluded from every row - they are not "missing at this chain", they are gone everywhere.
 *
 * @param {object} args
 * @param {{lines:Array<{productId:string, qty:number, substituteProductId?:string}>}} args.cart
 * @param {Array} args.chains chain descriptors (with branches and the pickupOnly / inStoreOnly / parent flags)
 * @param {import('../catalog/mapping.js').MappingEngine} args.mapping
 * @param {{city?:string}|null} [args.address]
 * @param {Date} [args.now]
 * @param {{policy:'none'|'privateLabel'|'cheapest', apply:'ask'|'auto'}} [args.substitutes] docs/CONCEPTS.md §4
 * @param {'total'|'goods'} [args.ranking] count the delivery fee in the ranking, or compare the shopping alone
 */
export function compareCart({ cart, chains, mapping, address = null, now = new Date(), substitutes = DEFAULT_SUBSTITUTES, ranking = 'total' }) {
  const productsById = mapping.productsById;
  const allLines = cart.lines ?? [];
  const unknownProducts = allLines.filter((l) => !productsById.has(l.productId)).map((l) => ({ productId: l.productId, qty: l.qty }));
  const lines = allLines.filter((l) => productsById.has(l.productId));
  const totalItems = lines.length;

  const rows = chains.map((chain) => {
    // A chain we hold no price list for cannot be compared. It may still exist for the handoff
    // (Express Mehadrin publishes no price files at all, docs/TODO.md §2), but presenting it as a
    // deliverable row means an empty basket priced at the delivery fee alone.
    const catalogItems = mapping.catalogs?.[chain.id]?.items?.length ?? 0;
    const branch = catalogItems ? selectBranch(chain, address) : null;
    const base = {
      chainId: chain.id,
      chainName: chain.name,
      color: chain.color ?? null,
      verified: chain.verified ?? false,
      pickupOnly: !!chain.pickupOnly,
      inStoreOnly: !!chain.inStoreOnly,
      parent: chain.parent ?? null,
      priceList: priceListMeta(mapping.catalogs?.[chain.id]),
      // A pickup chain has no delivery: the customer chooses where to collect, and the terms follow
      // that choice, so every collection point is offered (decision 20.9).
      pickupPoints: pickupBranches(chain),
    };
    if (!branch) {
      return {
        ...base,
        deliverable: false,
        reason: catalogItems ? (address?.city ? `אין משלוחים ל${address.city}` : 'לא נמצא סניף מספק') : 'אין מחירון לרשת זו',
        branch: null,
        lines: [],
        available: 0,
        total: totalItems,
        missing: [],
        coverage: 0,
        subtotal: 0,
        deliveryFee: 0,
        grandTotal: 0,
        isComplete: false,
        isBestValue: false,
      };
    }

    const pricedLines = lines.map((line) => priceCartLine(line, chain.id, { mapping, productsById, substitutes }));
    poolBundles(pricedLines); // "מגוון": bundles shared across several barcodes of the same promotion
    capPools(pricedLines); // a promotion's maxQty is shared by every basket line it prices, not granted per barcode
    for (const l of pricedLines) {
      l.promoDetail = ruleDetail(l._rule, l.lineTotal, l.qty, false, l.promo);
      if (l.club) l.club.detail = ruleDetail(l._clubRule, l.club.lineTotal, l.qty, true, l.club.label);
      delete l._promos; delete l._weighted; delete l._rule; delete l._clubRule;
    }
    const missing = pricedLines.filter((l) => l.status === LINE_STATUS.MISSING || l.status === LINE_STATUS.OUT_OF_STOCK);
    const available = totalItems - missing.length;
    const subtotal = round2(pricedLines.reduce((sum, l) => sum + (l.lineTotal ?? 0), 0));
    const savings = round2(pricedLines.reduce((sum, l) => sum + (l.savings ?? 0), 0));
    const clubSubtotal = round2(pricedLines.reduce((sum, l) => sum + (l.club ? l.club.lineTotal : (l.lineTotal ?? 0)), 0));
    const clubLabel = pricedLines.find((l) => l.club?.label)?.club.label ?? null;
    // Delivery terms are not in the price files; they are read from each chain's own published terms
    // and carry the date they were checked (docs/CHAINS.md). An unchecked fee is left out of the total
    // rather than guessed - the ranking would otherwise turn on a number nobody verified - and an
    // unchecked minimum never raises a warning.
    // The fee that enters the total is the fee of the branch's channel: the delivery fee for a
    // delivering branch, the pickup / handling fee for a collection point (Yochananof charges ₪15 per
    // order, 22.9). A pickup branch has no delivery fee, and a zero there would hand it the ranking.
    const pickup = branch.fulfilment === 'pickup' || (!!chain.pickupOnly && branch.fulfilment == null);
    const feeType = pickup ? 'pickup' : 'delivery';
    const channelFee = pickup ? branch.pickupFee : branch.deliveryFee;
    const freeDelivery = !pickup && branch.freeDeliveryAbove != null && subtotal >= branch.freeDeliveryAbove;
    const deliveryFee = freeDelivery ? 0 : (channelFee ?? 0);
    const deliveryTerms = branch.deliveryTerms ?? { verified: false };
    const deliveryKnown = channelFee != null;
    const belowMinOrder = branch.minOrder != null && subtotal > 0 && subtotal < branch.minOrder;

    // "עם תחליפים" (§4/§5): what the basket would cost if every offered `alternative` were applied.
    const withAlt = pricedLines.filter((l) => l.alternative);
    const altSubtotal = round2(pricedLines.reduce((sum, l) => sum + (l.alternative ? l.alternative.lineTotal : (l.lineTotal ?? 0)), 0));
    const withAlternatives = withAlt.length
      ? { subtotal: altSubtotal, grandTotal: round2(altSubtotal + deliveryFee), savings: round2(subtotal - altSubtotal), count: withAlt.length }
      : null;
    const substitutedCount = pricedLines.filter((l) => l.status === LINE_STATUS.SUBSTITUTED).length;

    return {
      ...base,
      deliverable: true,
      branch: { id: branch.id, name: branch.name, city: branch.city },
      lines: pricedLines,
      available,
      total: totalItems,
      missing: missing.map((l) => ({ productId: l.productId, name: l.name, status: l.status })),
      substituted: pricedLines.filter((l) => l.status === LINE_STATUS.SUBSTITUTED).map((l) => ({ productId: l.productId, name: l.name, with: l.storeItemName })),
      substitutedCount,
      withAlternatives,
      coverage: totalItems ? round2(available / totalItems) : 0,
      availabilityText: availabilityText(available, totalItems, missing.length),
      subtotal,
      savings,
      deliveryFee,
      feeType,
      pickupFee: branch.pickupFee ?? null,
      freeDelivery,
      deliveryEta: branch.eta ?? null,
      deliveryKnown,
      deliveryTerms,
      minOrder: branch.minOrder ?? null,
      belowMinOrder,
      grandTotal: round2(subtotal + deliveryFee),
      club: clubSubtotal < subtotal ? { subtotal: clubSubtotal, grandTotal: round2(clubSubtotal + deliveryFee), savings: round2(subtotal - clubSubtotal), label: clubLabel } : null,
      isComplete: totalItems > 0 && missing.length === 0,
      isBestValue: false,
    };
  });

  // Ranking is the customer's choice (decision 20.9). 'total' counts the delivery fee, 'goods' compares
  // the shopping alone. It matters more than it sounds: measured over nineteen baskets the fee changed
  // the winner in ten of them, and every time in favour of a pickup chain, whose fee is zero because
  // the customer drives to the branch. Neither reading is wrong, so the customer picks.
  const price = (row) => (ranking === 'goods' ? row.subtotal : row.grandTotal);

  const deliverable = rows.filter((r) => r.deliverable && r.total > 0);
  const complete = deliverable.filter((r) => r.isComplete && !r.belowMinOrder);
  let best = null;
  if (complete.length) best = complete.reduce((a, b) => (price(b) < price(a) ? b : a));
  else if (deliverable.length) {
    best = deliverable.reduce((a, b) => (b.coverage > a.coverage || (b.coverage === a.coverage && price(b) < price(a)) ? b : a));
  }
  if (best) best.isBestValue = true;

  rows.sort((a, b) => {
    if (a.deliverable !== b.deliverable) return a.deliverable ? -1 : 1;
    if (a.isComplete !== b.isComplete) return a.isComplete ? -1 : 1;
    if (a.coverage !== b.coverage) return b.coverage - a.coverage;
    return price(a) - price(b);
  });

  return {
    generatedAt: now.toISOString(),
    ranking,
    address: address ?? null,
    itemCount: totalItems,
    unknownProducts,
    bestChainId: best ? best.chainId : null,
    rows,
  };
}
