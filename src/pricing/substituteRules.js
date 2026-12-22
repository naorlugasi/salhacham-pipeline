/**
 * What counts as a substitute (docs/CONCEPTS.md §4, rules decided 22.9.2026).
 *
 * The definition: a substitute is a product the customer would put in the same place in the recipe
 * without noticing anything but the brand and the size. "Same concept" is necessary and not sufficient -
 * a frozen salmon fillet is not fresh salmon, grated gouda is not sliced gouda, a potato boureka is not
 * a cheese boureka, lactose-free milk is not milk, and a 96-product "cookies" concept is a shelf.
 *
 * Everything that can be data is data: config/substitutes/rules.json holds the families, the per-concept
 * policy and the marker vocabularies. This module turns names into signatures and compares two products.
 * Dependency-free apart from the name normalizer and the flavour-phrase stripper the concept matcher
 * already uses, so cartBackend can copy it next to substitutes.js.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeText } from '../catalog/matching.js';
import { withoutFlavourPhrases } from '../catalog/concepts.js';

export const RULES_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'config', 'substitutes', 'rules.json');

/** Categories where the physical-form markers mean what they say (a "dry hair" shampoo is not dried). */
const FOOD_CATEGORIES = new Set(['ירקות ופירות', 'חלב וביצים', 'בשר ועוף', 'מעדנייה', 'מאפים ולחם', 'שימורים', 'חטיפים וממתקים', 'משקאות']);

const FINAL_LETTERS = /[ךםןףץ]/;
/** An optional inseparable prefix (and/in/as/to/from/the/that) glued to the word we are looking for. */
const PREFIX = '[ובכלמהש]?';
function compileGroups(groups, where) {
  const out = [];
  for (const [id, patterns] of Object.entries(groups ?? {})) {
    if (id.startsWith('_')) continue;
    out.push({ id, res: patterns.map((p) => {
      if (FINAL_LETTERS.test(p)) throw new Error(`${where}.${id}: pattern "${p}" has a final-form letter; names are normalized to regular forms`);
      // A word-start pattern also matches behind an attached prefix letter: "ולואיזה", "בקפוא", "הטרי".
      // Hebrew glues ו/ב/כ/ל/מ/ה/ש to the next word, and the lookbehind alone would then miss the marker.
      return new RegExp(p.startsWith('(?<![א-ת])') ? p.replace('(?<![א-ת])', `(?<![א-ת])${PREFIX}`) : p, 'iu');
    }) });
  }
  return out;
}

/**
 * `variant.axes.<concept>.<axis>._asKind` (27.11.2026, owner ruling 12 - Naor approved: cracked and whole olives are
 * different kinds). For a line whose names state the axis value `value` and whose kind is one of `kinds` (or none),
 * the axis is the kind (sameVariant): a candidate stating the same value with a kind of `kinds` (or none) is the same
 * kind; one stating no value is judged by its kind, a candidate with no kind at all being `assumed` and confirmOnly
 * for a missing line; `lastResort` names the kinds offered for a missing line with the caveat 'other-kind' - `kinds`
 * outright, `wholeKinds` only when a name states one of `wholeWords`, and neither when a name states one of `notWords`
 * (not whole: pitted, halves); `unknownKind: "weighed"` lets the no-kind candidate through only weighed against
 * weighed (a counter row); `form` is the form group (rules.json `form`) those
 * words read, which compatible() waives for that last resort only (lastResortForm). Needs `_unknown: pass` and no `_more` /
 * `_mismatch`; the kinds must be the concept's `variant.groups`. An engine that predates it skips the key.
 * `unknownCut: "other-kind"` (28.11.2026, owner ruling 12 follow-through, receipt audit 138 - unknown passes on the
 * shopper's side only): for such a line a candidate whose names state NO value of the axis may be the other kind (a
 * Syrian olive that does not say cracked may be whole), so the one that passed on its kind (the same kind, or no kind
 * at all under `unknownKind`) is the last resort 'other-kind' instead - a missing line only, confirmOnly, after every
 * candidate that states the value; and `mixWords` are words that, said beside the value, make a candidate another
 * kind than the line (pitted, halves, rings, stuffed: refused). Without the key: judged by the kind, as before.
 */
function compileAsKind(spec, values, groups, where, forms = {}) {
  if ((values._unknown ?? 'refuse') !== 'pass' || values._more != null || values._mismatch != null) throw new Error(`substitute rules: ${where} needs _unknown: pass (and no _more or _mismatch)`);
  if (typeof spec.value !== 'string' || spec.value.startsWith('_') || !Array.isArray(values[spec.value])) throw new Error(`substitute rules: ${where}.value = ${JSON.stringify(spec.value)} is not a value of the axis`);
  const known = new Set(Object.keys(groups ?? {}).filter((k) => !k.startsWith('_')));
  const kinds = (list, key) => {
    if (!Array.isArray(list)) throw new Error(`substitute rules: ${where}.${key} must be a list of kinds`);
    for (const k of list) if (!known.has(k)) throw new Error(`substitute rules: ${where}.${key}: "${k}" is not a kind of the concept (variant.groups)`);
    return new Set(list.map((k) => `kind:${k}`));
  };
  const last = spec.lastResort ?? null;
  if (![undefined, 'any', 'weighed'].includes(spec.unknownKind)) throw new Error(`substitute rules: ${where}.unknownKind = ${JSON.stringify(spec.unknownKind)} (any | weighed)`);
  if (last?.form != null && (typeof last.form !== 'string' || last.form.startsWith('_') || !Array.isArray(forms[last.form]))) throw new Error(`substitute rules: ${where}.lastResort.form = ${JSON.stringify(last.form)} is not a group of rules.json form`);
  if (![undefined, 'kind', 'other-kind'].includes(spec.unknownCut)) throw new Error(`substitute rules: ${where}.unknownCut = ${JSON.stringify(spec.unknownCut)} (kind | other-kind)`);
  if (spec.mixWords != null && !Array.isArray(spec.mixWords)) throw new Error(`substitute rules: ${where}.mixWords must be a list of patterns`);
  return {
    value: spec.value,
    kinds: kinds(spec.kinds, 'kinds'),
    unknownWeighedOnly: spec.unknownKind === 'weighed',
    unknownCutOtherKind: spec.unknownCut === 'other-kind',
    mix: compileGroups({ mix: spec.mixWords ?? [] }, `${where}.mixWords`)[0]?.res ?? [],
    lastResort: last ? {
      kinds: kinds(last.kinds ?? [], 'lastResort.kinds'),
      wholeKinds: kinds(last.wholeKinds ?? [], 'lastResort.wholeKinds'),
      whole: compileGroups({ whole: last.wholeWords ?? [] }, `${where}.lastResort`)[0]?.res ?? [],
      form: last.form ?? null,
      not: compileGroups({ not: last.notWords ?? [] }, `${where}.lastResort`)[0]?.res ?? [],
    } : null,
  };
}

export function compileRules(raw) {
  // `families` (docs/CONCEPTS.md §4, 12.10) is an override layer on top of the concept tree's families. The tree is
  // the source; an entry here only takes away. Keyed by the family id ("spice") or id@category ("tomato@שימורים")
  // when the same id names a family in two departments:
  //   { "substitutes": false }           a family that mixes things a shopper would not swap - none of it stands in;
  //   { "without": [conceptIds] }        those leaves stay out of the family (rice paper is not rice);
  //   { "name": "...", "concepts": [...] } a hand-made family (the pre-12.10 form, unused since): its concepts leave
  //                                      their tree family, and the tree family it carved from no longer stands in.
  // The first two compile to nothing in an engine that predates them, so the file can ship ahead of the code.
  const familyOfConcept = new Map();
  const families = {};
  const familiesOff = new Set();
  const familyWithout = new Map();
  for (const [id, f] of Object.entries(raw.families ?? {})) {
    if (id.startsWith('_')) continue;
    if (f?.substitutes === false || Array.isArray(f?.without)) {
      if (f.concepts) throw new Error(`substitute rules: families.${id} mixes a tree switch (substitutes / without) with a hand-made concept list`);
      if (f.substitutes === false) familiesOff.add(id);
      else familyWithout.set(id, new Set(f.without));
      continue;
    }
    if (!Array.isArray(f?.concepts)) throw new Error(`substitute rules: families.${id} needs { substitutes: false }, { without: [...] } or { name, concepts }`);
    families[id] = { id, name: f.name ?? id, concepts: [...f.concepts], source: 'rules' };
    for (const c of f.concepts) {
      if (familyOfConcept.has(c)) throw new Error(`substitute rules: concept ${c} is in two families (${familyOfConcept.get(c)}, ${id})`);
      familyOfConcept.set(c, id);
    }
  }
  const policy = {};
  for (const [c, p] of Object.entries(raw.conceptPolicy ?? {})) {
    if (c.startsWith('_')) continue;
    if (!['full', 'missingOnly', 'none'].includes(p)) throw new Error(`substitute rules: conceptPolicy.${c} = "${p}" (full | missingOnly | none; 'confirm' comes from confirmOnly)`);
    policy[c] = p;
  }
  // `confirmOnly` (ruling 7, Naor 22.11.2026): concepts whose stand-in must be the same kind exactly and is only
  // ever OFFERED - wine (colour, sweetness, type) and coffee capsules (machine system, decaf). Compiled to the
  // policy 'confirm': offered for a line the chain cannot fill and never as a cheaper offer, never from or into a
  // family, and never applied on its own under any `apply` mode (autoApplies()). The file keeps such a concept at
  // conceptPolicy 'none', so an engine that predates this key (it compiles to nothing there) offers nothing at
  // all rather than an unchecked stand-in; a confirmOnly concept at any other policy is refused here.
  for (const [c, on] of Object.entries(raw.confirmOnly ?? {})) {
    if (c.startsWith('_')) continue;
    if (on !== true) throw new Error(`substitute rules: confirmOnly.${c} = ${JSON.stringify(on)} (true)`);
    if (policy[c] !== 'none') throw new Error(`substitute rules: confirmOnly.${c} needs conceptPolicy "none" (an older engine must offer nothing), found "${policy[c] ?? 'full'}"`);
    policy[c] = 'confirm';
  }
  // Longest first so "פירות יער" is taken before "פירות"; a matched phrase is blanked so it cannot count twice.
  const wordList = (list) => (list ?? []).map((w) => normalizeText(w)).filter(Boolean).sort((a, b) => b.length - a.length);
  const variantWords = wordList(raw.variant?.words);
  const variantByConcept = new Map();
  for (const [conceptId, words] of Object.entries(raw.variant?.concepts ?? {})) if (!conceptId.startsWith('_')) variantByConcept.set(conceptId, wordList(words));
  // Exclusive variant groups for one concept, in priority order: the first group a name matches is its variant,
  // and nothing else is read. For wipes the identity is scented vs unscented, however the chain spells it.
  const variantGroupsByConcept = new Map();
  for (const [conceptId, groups] of Object.entries(raw.variant?.groups ?? {})) if (!conceptId.startsWith('_')) variantGroupsByConcept.set(conceptId, compileGroups(groups, `variant.groups.${conceptId}`));
  // A fresh and a frozen twin (X or X-fresh / X-frozen) are one product in two states (ruling 6, Naor 6.12.2026): the twin
  // that lists no kinds reads its pair's, so a frozen line judges entrecote against a plain burger as the fresh one does
  // (main session, 6.12.2026: the state is the one difference).
  for (const [conceptId, groups] of [...variantGroupsByConcept]) {
    const base = conceptId.replace(/-(?:frozen|fresh)$/, '');
    const twins = conceptId.endsWith('-frozen') ? [base, `${base}-fresh`] : [`${base}-frozen`];
    for (const twin of twins) if (!variantGroupsByConcept.has(twin) && !raw.variant?.groups?.[twin]) variantGroupsByConcept.set(twin, groups);
  }
  // `variant.axes` (20.11, receipt audit): an attribute of a concept that its names state only sometimes - the lid
  // of an aluminium tray, the age band of a kids' toothbrush, the log shape of a goat cheese, long or short
  // pasta, a packed fresh herb. { conceptId: { axisId: { valueId: [patterns] } } }; inside one axis the values are
  // exclusive and the first that matches is the name's value. Unlike a kind (`groups`), a name that states no
  // value is UNKNOWN, not "the plain product": unknown passes on the shopper's side only (sameVariant). An axis
  // with `"_unknown": "pass"` also lets a silent candidate through and refuses only a stated conflict - for a
  // concept where most names are silent and a wrong guess costs little (a pasta shape nobody listed). Compiles
  // to nothing in an engine that predates it, so the file can ship ahead of the code.
  const variantAxesByConcept = new Map();
  for (const [conceptId, axes] of Object.entries(raw.variant?.axes ?? {})) {
    if (conceptId.startsWith('_')) continue;
    const list = Object.entries(axes ?? {}).filter(([axisId]) => !axisId.startsWith('_')).map(([axisId, values]) => {
      const unknown = values?._unknown ?? 'refuse';
      if (!['refuse', 'pass'].includes(unknown)) throw new Error(`substitute rules: variant.axes.${conceptId}.${axisId}._unknown = "${unknown}" (refuse | pass)`);
      // `_shopperUnknown: "refuse"` (22.11.2026, ruling 7): the axis cannot be guessed from the shopper's side
      // either - a capsule whose name states no machine system is not known to fit any machine, so it is offered
      // nothing. Stricter than the default (unknown passes on the shopper's side), never looser. An engine that
      // predates it skips the key (compileGroups ignores `_` keys).
      const shopperUnknown = values?._shopperUnknown ?? 'pass';
      if (!['refuse', 'pass'].includes(shopperUnknown)) throw new Error(`substitute rules: variant.axes.${conceptId}.${axisId}._shopperUnknown = "${shopperUnknown}" (refuse | pass)`);
      if (shopperUnknown === 'refuse' && unknown === 'pass') throw new Error(`substitute rules: variant.axes.${conceptId}.${axisId} refuses an unknown shopper but lets an unknown candidate pass`);
      // `_more: "other-size"` (27.11.2026, receipt audit X41, ruling 3): the axis's values are MORE of the product, not
      // another product - a double roll of paper towel is two rolls' worth on one core. A shopper's product that
      // states no value (a regular roll) then takes a candidate that states one as another size (caveat
      // 'other-size', a line the chain cannot fill only); a shopper's product that states one still takes only that
      // value (six regular rolls are not six double ones). Never looser on the shopper's stated side.
      const more = values?._more ?? null;
      if (more !== null && more !== 'other-size') throw new Error(`substitute rules: variant.axes.${conceptId}.${axisId}._more = "${more}" (other-size)`);
      if (more !== null && unknown === 'pass') throw new Error(`substitute rules: variant.axes.${conceptId}.${axisId} with _more cannot let an unknown candidate pass`);
      // `_mismatch: "other-flavour"` (27.11.2026, receipt audit 858/1160; ruling 5 - Naor 22.11.2026, "כן, כולן": the
      // last-resort softening is for a FLAVOUR difference only): the axis's values are TASTES the names state only
      // sometimes - the vegetable and the seasoning of a crispbread ("תפו"א וסלק", "מלח ים", "טבעי"). A stated conflict is
      // then a flavour difference, not another kind: refused as a cheaper offer, and for a line the chain cannot fill
      // offered as 'other-flavour' under the flavour rules (the same brand only outside variant.crossBrandFlavour, no
      // other softening with it). Every value a name states is read (a name states several tastes: potato AND beet),
      // and two names agree only on the same set. Only with `_unknown: pass`: a silent name stays unknown on either side.
      const mismatch = values?._mismatch ?? null;
      if (mismatch !== null && mismatch !== 'other-flavour') throw new Error(`substitute rules: variant.axes.${conceptId}.${axisId}._mismatch = "${mismatch}" (other-flavour)`);
      if (mismatch !== null && (unknown !== 'pass' || more !== null || shopperUnknown === 'refuse')) throw new Error(`substitute rules: variant.axes.${conceptId}.${axisId} with _mismatch needs _unknown: pass (and no _more or _shopperUnknown)`);
      const asKind = values?._asKind ? compileAsKind(values._asKind, values, raw.variant?.groups?.[conceptId], `variant.axes.${conceptId}.${axisId}._asKind`, raw.form ?? {}) : null;
      // `_candidateUnknown: "assumed"` (28.11.2026, review of owner ruling 15; receipt audit 101): between `refuse` and
      // `pass` - a candidate whose names state no value of an axis the shopper's product states is UNKNOWN on the
      // candidate's side: for a line the chain cannot fill it is let through as `assumed` (listed, never the lead while
      // a candidate that states the value exists), and it is never a cheaper offer ("the same for less") nor a family
      // stand-in. A stated conflict is refused as on any axis. Needs `_unknown: pass` (which an engine that predates
      // the key keeps applying, so the file can ship ahead of the code) and no `_more`, `_mismatch` or `_asKind`.
      const candidateUnknown = values?._candidateUnknown ?? null;
      if (candidateUnknown !== null && candidateUnknown !== 'assumed') throw new Error(`substitute rules: variant.axes.${conceptId}.${axisId}._candidateUnknown = "${candidateUnknown}" (assumed)`);
      if (candidateUnknown !== null && (unknown !== 'pass' || more !== null || mismatch !== null || asKind)) throw new Error(`substitute rules: variant.axes.${conceptId}.${axisId} with _candidateUnknown needs _unknown: pass (and no _more, _mismatch or _asKind)`);
      // `_conflict: "refuse"` (3.12.2026): an owner ruling says a stated other value is another product (ruling 7: a wine's
      // sweetness). The engine here refuses every non-taste axis conflict anyway; the flag (`hard`) is for a consumer that
      // softens conflicts into a caveat (the backend's closest list).
      const conflict = values?._conflict ?? null;
      if (conflict !== null && conflict !== 'refuse') throw new Error(`substitute rules: variant.axes.${conceptId}.${axisId}._conflict = "${conflict}" (refuse)`);
      // `_fromGroups: { valueId: [kind group ids] }` (3.12.2026): the values are the concept's own kind groups, read with
      // their patterns, so an axis over the kinds (a wine's type) has no second vocabulary. `_none: "valueId"`: a side
      // whose names state no value IS that value (ruling 7: a wine that states no type is the plain wine) - applied per
      // side in the comparison, never per name, so a chain's cut name does not contradict its full one.
      // Values of their own (plain keys) may sit beside `_fromGroups` when a kind group holds words of two values (the
      // still wines' dessert group: "בציר מאוחר" is a product type, "מוסקט" a style); `_fromGroups` values are read first.
      const fromGroups = values?._fromGroups ?? null;
      const groups = raw.variant?.groups?.[conceptId] ?? {};
      const compiledValues = [
        ...Object.entries(fromGroups ?? {}).filter(([id]) => !id.startsWith('_')).map(([id, groupIds]) => {
          for (const g of groupIds ?? []) if (!Array.isArray(groups[g])) throw new Error(`substitute rules: variant.axes.${conceptId}.${axisId}._fromGroups.${id}: "${g}" is not a kind group of ${conceptId}`);
          return compileGroups({ [id]: (groupIds ?? []).flatMap((g) => groups[g]) }, `variant.axes.${conceptId}.${axisId}`)[0];
        }),
        ...compileGroups(values, `variant.axes.${conceptId}.${axisId}`),
      ];
      const noneAs = values?._none ?? null;
      if (noneAs !== null && compiledValues.some((v) => v.id === noneAs)) throw new Error(`substitute rules: variant.axes.${conceptId}.${axisId}._none "${noneAs}" is also a stated value`);
      // `_listOnly: true` (3.12.2026): an axis read for a consumer's own list (the backend's closest list) that this
      // engine never applies - the wine type and style axes, where ruling 7's kind groups already decide stand-ins.
      const listOnly = values?._listOnly === true;
      // `_mismatchCaveat: "<caveat>"` (6.12.2026): two stated values that differ are no refusal but this caveat, confirm-only
      // (a refill pouch for a pump bottle of the same soap, Naor "לאישור בלבד"). An unstated side passes as `_unknown` says.
      const mismatchCaveat = typeof values?._mismatchCaveat === 'string' ? values._mismatchCaveat : null;
      return { id: axisId, ...(listOnly ? { listOnly } : {}), ...(mismatchCaveat ? { mismatchCaveat } : {}), ...(conflict ? { hard: true } : {}), ...(noneAs ? { noneAs } : {}), unknownPasses: unknown === 'pass', ...(candidateUnknown ? { unknownAssumed: true } : {}), shopperUnknownRefused: shopperUnknown === 'refuse', more: more !== null, taste: mismatch !== null, ...(asKind ? { asKind } : {}), values: compiledValues };
    });
    if (list.length) variantAxesByConcept.set(conceptId, list);
  }
  // `variant.orderAxes` (27.11.2026, receipt audit 192, rulings 2 and 3): an attribute that only ORDERS a missing line's
  // stand-ins - never refuses one. { conceptId: { axisId: { _read: "dimensions" } | { valueId: [patterns] } } }. A
  // candidate whose names state the value the shopper's product states goes ahead of one stating another or none, inside
  // its size class (substitutes.js standInOrder). `_read: "dimensions"` reads the two largest numbers of a name's
  // "A*B" or "A*B*C" (a tray's 26*32 footprint, its depth dropped; the order of the two does not matter).
  const orderAxesByConcept = new Map();
  for (const [conceptId, axes] of Object.entries(raw.variant?.orderAxes ?? {})) {
    if (conceptId.startsWith('_')) continue;
    const list = Object.entries(axes ?? {}).filter(([axisId]) => !axisId.startsWith('_')).map(([axisId, values]) => {
      const reader = values?._read ?? null;
      if (reader !== null && reader !== 'dimensions') throw new Error(`substitute rules: variant.orderAxes.${conceptId}.${axisId}._read = "${reader}" (dimensions)`);
      return { id: axisId, reader, values: reader ? [] : compileGroups(values, `variant.orderAxes.${conceptId}.${axisId}`) };
    });
    if (list.length) orderAxesByConcept.set(conceptId, list);
  }
  // `variant.scales` (3.12.2026, backend from QA's R1 wine finding: a sweet Moscato led the closest list for a semi-dry
  // white): an ORDERED attribute, where a nearer level is a better stand-in. { conceptId: { axisId: { _order: [levelIds],
  // levelId: [patterns], _default: { levelId: [patterns] } } } }. `_default` is read only on a name that states no level
  // (a Moscato that says neither dry nor sweet). Never a refusal: scaleLevels() reports the level, the caller orders by
  // distance. Compiles to nothing in an engine that predates it.
  const scalesByConcept = new Map();
  for (const [conceptId, axes] of Object.entries(raw.variant?.scales ?? {})) {
    if (conceptId.startsWith('_')) continue;
    const list = Object.entries(axes ?? {}).filter(([axisId]) => !axisId.startsWith('_')).map(([axisId, levels]) => {
      const where = `variant.scales.${conceptId}.${axisId}`;
      const order = levels?._order ?? [];
      // `_axis`: the levels are the values of that variant.axes axis of the concept, read as the axis reads them (the first
      // value in rule order) - one vocabulary for the refusal and the ordering.
      if (levels?._axis) {
        const axis = variantAxesByConcept.get(conceptId)?.find((a) => a.id === levels._axis);
        if (!axis) return null; // a rule set without that axis has no scale on it (ordering only, nothing to refuse)
        const axisIds = axis.values.map((v) => v.id);
        if (order.length !== axisIds.length || !axisIds.every((id) => order.includes(id))) throw new Error(`substitute rules: ${where}._order must list every value of the axis once (${axisIds.join(', ')})`);
        for (const id of Object.keys(levels?._default ?? {})) if (!order.includes(id)) throw new Error(`substitute rules: ${where}._default.${id} is not a level`);
        return { id: axisId, order, values: axis.values, defaults: compileGroups(levels?._default ?? {}, `${where}._default`), firstMatch: true };
      }
      const ids = Object.keys(levels ?? {}).filter((k) => !k.startsWith('_'));
      if (!order.length || order.length !== ids.length || !ids.every((id) => order.includes(id))) throw new Error(`substitute rules: ${where}._order must list every level once (${ids.join(', ')})`);
      for (const id of Object.keys(levels?._default ?? {})) if (!order.includes(id)) throw new Error(`substitute rules: ${where}._default.${id} is not a level`);
      return { id: axisId, order, values: compileGroups(levels, where), defaults: compileGroups(levels?._default ?? {}, `${where}._default`) };
    }).filter(Boolean);
    if (list.length) scalesByConcept.set(conceptId, list);
  }
  // `variant.exactKinds` (3.12.2026): concepts where an owner ruling says another kind is another product (ruling 7: a
  // wine's colour and type). The engine here never softens a kind outside kindIsFlavour anyway; kindsAreExact() is for a
  // consumer that shows other kinds with a caveat (the backend's closest list).
  const exactKinds = new Set((raw.variant?.exactKinds ?? []).filter((id) => !String(id).startsWith('_')));
  // Concepts whose kind IS the whole variant (baby wipes: scented vs unscented, however the chain spells it) -
  // for them the generic flavour words are not read at all. Every other concept reads its kind AND its
  // flavours (11.10: before this, a kind group silently switched flavour comparison off for its concept).
  const groupsOnly = new Set((raw.variant?.groupsOnly ?? []).filter((id) => !String(id).startsWith('_')));
  // `variant.kindIsFlavour` (22.11): concepts whose kind groups name TASTES - the fruit of a fruit soda, the
  // filling of a gyoza, the flavour of a hard candy. { conceptId: true | [groupIds] }: `true` = every group of
  // the concept, a list = those groups only (the alcoholic soda, the egg roll and the cake decoration stay
  // kinds). Between two tastes, or a taste and a name that states none, the mismatch is judged like a flavour
  // mismatch: refused for a cheaper offer, and for a line the chain cannot fill offered as 'other-flavour'
  // (compatible(); from another brand too since rulings 5 and 6, 22.11.2026). Everywhere else another kind is
  // another product and is never softened.
  // Compiles to nothing in an engine that predates it.
  const kindIsFlavour = new Map();
  for (const [conceptId, value] of Object.entries(raw.variant?.kindIsFlavour ?? {})) {
    if (conceptId.startsWith('_')) continue;
    const known = new Set((variantGroupsByConcept.get(conceptId) ?? []).map((g) => g.id));
    if (value !== true && !Array.isArray(value)) throw new Error(`substitute rules: variant.kindIsFlavour.${conceptId} needs true or a list of the concept's group ids`);
    const ids = value === true ? [...known] : value;
    for (const id of ids) if (!known.has(id)) throw new Error(`substitute rules: variant.kindIsFlavour.${conceptId} names "${id}", which is not a group of variant.groups.${conceptId}`);
    kindIsFlavour.set(conceptId, new Set(ids.map((id) => `kind:${id}`)));
  }
  // `variant.sizeKinds` (27.11.2026, receipt audit 261-265/270/508-510, ruling 5): a kind of the concept that a name
  // does not state and the pack's weight does. { conceptId: { kindId: { atLeastGrams: n } } } - a product whose
  // names state no kind (variant.groups) and whose size is at least n grams (value x count) is of kind `kindId`, a
  // kind of its own unless it is one of the concept's groups. Popcorn: a bag of half a kilo or more is kernels to pop
  // or a multipack of microwave bags ("פופקורן מיה 500 גרם", "פופקורן טבעי 5 * 100 גרם"), never the ready snack,
  // which is sold in bags of 50 to 250 g; read as no kind, they were the ready popcorn's stand-in. A product with no
  // size is no such kind (a size is never guessed). Compiles to nothing in an engine that predates it.
  const sizeKinds = new Map();
  for (const [conceptId, groups] of Object.entries(raw.variant?.sizeKinds ?? {})) {
    if (conceptId.startsWith('_')) continue;
    const list = Object.entries(groups ?? {}).filter(([id]) => !id.startsWith('_')).map(([id, rule]) => {
      const atLeast = Number(rule?.atLeastGrams);
      if (!(atLeast > 0)) throw new Error(`substitute rules: variant.sizeKinds.${conceptId}.${id} needs atLeastGrams > 0`);
      return { kind: `kind:${id}`, atLeastGrams: atLeast };
    });
    if (list.length) sizeKinds.set(conceptId, list);
  }
  // `variant.kindUnstated` (27.11.2026, receipt audit 1182; the asymmetric rule of 20.11): the concepts where a name
  // that states no kind is NOT the plain product but an unknown one - an olive oil called "קלאסי" is extra virgin or
  // refined, the name does not say. { conceptId: [groupIds] }: for a line the chain cannot fill, a shopper's product
  // none of whose names states a kind accepts a candidate of one of the listed kinds, let through as `assumed` (it
  // never leads, never a cheaper offer, never across a family). One way only: a shopper's product that states a kind
  // still refuses a candidate that states none, and a kind not listed (spray oil) stays another product. Everywhere
  // else "no kind" is the plain product of the concept (11.10). Compiles to nothing in an engine that predates it.
  const kindUnstated = new Map();
  for (const [conceptId, ids] of Object.entries(raw.variant?.kindUnstated ?? {})) {
    if (conceptId.startsWith('_')) continue;
    const known = new Set((variantGroupsByConcept.get(conceptId) ?? []).map((g) => g.id));
    if (!Array.isArray(ids) || !ids.length) throw new Error(`substitute rules: variant.kindUnstated.${conceptId} needs a list of the concept's group ids`);
    for (const id of ids) if (!known.has(id)) throw new Error(`substitute rules: variant.kindUnstated.${conceptId} names "${id}", which is not a group of variant.groups.${conceptId}`);
    kindUnstated.set(conceptId, new Set(ids.map((id) => `kind:${id}`)));
  }
  // 20.11 (receipt audit, docs/CONCEPTS.md §4 "חתימת הטעם"). Four small vocabularies next to the word lists; each
  // compiles to nothing in an engine that predates it, so the file can ship ahead of the code.
  //   fold     { canonical: [spellings] }  one flavour written several ways: שוקו / שוקולד / קקאו, תמר / תמרים.
  //   neutral  [phrases]                   a phrase that holds a flavour word and is not a flavour: "תפוח אדמה",
  //                                        "מוצקי קקאו". Blanked before the global words are read; a concept's own
  //                                        words are read first, so the potato filling of a boureka stays a kind.
  //   exempt   { conceptId: [words] }      the concept's own base or default taste: nut in walnuts, date in silan,
  //                                        peanut in Bamba, salted in pretzels. Not read inside that concept.
  //   stated   [words]                     tastes a name always states when they are true (hot, sweet, sour, salty,
  //                                        stuffed): a name without them says "not hot", so they never pass on the
  //                                        strength of a shopper's product that names no flavour (compatible()).
  const foldOf = new Map();
  for (const [canonical, list] of Object.entries(raw.variant?.fold ?? {})) {
    if (canonical.startsWith('_')) continue;
    const c = normalizeText(canonical);
    for (const w of wordList(list)) {
      if (foldOf.has(w) && foldOf.get(w) !== c) throw new Error(`substitute rules: variant.fold lists "${w}" under two flavours (${foldOf.get(w)}, ${c})`);
      if (w !== c) foldOf.set(w, c);
    }
  }
  for (const c of new Set(foldOf.values())) if (foldOf.has(c)) throw new Error(`substitute rules: variant.fold "${c}" is both a flavour and a spelling of ${foldOf.get(c)}`);
  const canonical = (w) => foldOf.get(w) ?? w;
  // `variant.conceptFold` (27.11.2026, review of r5-en-variant-vocabulary): a fold read inside one concept only,
  // { conceptId: { canonical: [spellings] } } - popcorn's "גבינת צדר" is its "גבינה", but a cheddar vegan slice is
  // not a mozzarella-style one. Read like variant.fold, after it. Compiles to nothing in an engine that predates it.
  const conceptFold = new Map();
  for (const [conceptId, folds] of Object.entries(raw.variant?.conceptFold ?? {})) {
    if (conceptId.startsWith('_')) continue;
    const local = new Map();
    for (const [canonicalWord, list] of Object.entries(folds ?? {})) {
      if (canonicalWord.startsWith('_')) continue;
      if (!Array.isArray(list) || !list.length) throw new Error(`substitute rules: variant.conceptFold.${conceptId}.${canonicalWord} needs a list of spellings`);
      const c = canonical(normalizeText(canonicalWord));
      for (const w of wordList(list)) {
        if (local.has(w) && local.get(w) !== c) throw new Error(`substitute rules: variant.conceptFold.${conceptId} lists "${w}" under two flavours (${local.get(w)}, ${c})`);
        if (w !== c) local.set(w, c);
      }
    }
    for (const c of new Set(local.values())) if (local.has(c)) throw new Error(`substitute rules: variant.conceptFold.${conceptId} "${c}" is both a flavour and a spelling of ${local.get(c)}`);
    if (local.size) conceptFold.set(conceptId, local);
  }
  // The spellings of a listed word are read like it, everywhere, and come back as its canonical flavour. A fold
  // none of whose spellings is in `words` (תפוא / תפוח אדמה) is no global flavour: it only brings a concept's own
  // kind-words (variant.concepts) to one spelling.
  const foldGroups = new Map();
  for (const [w, c] of foldOf) (foldGroups.get(c) ?? foldGroups.set(c, [c]).get(c)).push(w);
  const globalSpellings = [...foldGroups.values()].filter((group) => group.some((w) => variantWords.includes(w))).flat();
  const variantVocabulary = [...new Set([...variantWords, ...globalSpellings])].sort((a, b) => b.length - a.length);
  const variantNeutral = wordList(raw.variant?.neutral);
  const variantExempt = new Map();
  for (const [conceptId, words] of Object.entries(raw.variant?.exempt ?? {})) if (!conceptId.startsWith('_')) variantExempt.set(conceptId, new Set(wordList(words).map(canonical)));
  const variantStated = new Set(wordList(raw.variant?.stated).map(canonical));
  // `variant.compounds` (27.11.2026, receipt audit 325/608): a taste that two words name together and that holds
  // one of them - lemon-lime is a lemon taste. [{ all: [words], covers: [words] }]: when one side's names state
  // every word of `all` and the other side states every word of `covers` and nothing of `all` beyond it, the
  // other side is read as stating the whole compound (sameVariant). Every concept: wherever a name says
  // lemon-lime. Read on the flavours only, after the exemptions (inside soda-lemon-lime both words are exempt and
  // the compound never fires). Compiles to nothing in an engine that predates it.
  const variantCompounds = [];
  // `variant.joined` (27.11.2026, review of r3-en-kind-taste-brand): a word written run together from two taste
  // words ("לימונענע") is read as its parts wherever a name states it - whole word, behind an attached prefix
  // letter. { word: [parts] }. Without it the word stated no taste, and a lemon-mint drink read as lemon only.
  const variantJoined = [];
  for (const [word, parts] of Object.entries(raw.variant?.joined ?? {})) {
    if (word.startsWith('_')) continue;
    const w = normalizeText(word);
    const p = wordList(parts);
    if (!w || w.includes(' ') || p.length < 2) throw new Error(`substitute rules: variant.joined ${JSON.stringify(word)} needs one word and two or more parts`);
    variantJoined.push({ re: new RegExp(`(?<![א-תa-z])(${PREFIX})${escapeRe(w)}(?![א-תa-z])`, 'gu'), parts: [...(parts ?? [])].map((x) => normalizeText(x)).filter(Boolean).join(' ') });
  }
  for (const entry of raw.variant?.compounds ?? []) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const all = [...new Set(wordList(entry.all).map(canonical))];
    const covers = [...new Set(wordList(entry.covers).map(canonical))];
    if (all.length < 2 || !covers.length || covers.some((w) => !all.includes(w)) || covers.length >= all.length) throw new Error(`substitute rules: variant.compounds ${JSON.stringify(entry)} needs two or more words in "all" and "covers" a proper part of them`);
    variantCompounds.push({ all, covers });
  }
  //   unstated [categories]                the departments where a name that states no scent says nothing about it
  //                                        (soap, shampoo, softener, candles). In food a name with no flavour word
  //                                        IS the plain product - plain basmati is not strawberry basmati (14.10).
  const variantUnstated = new Set((raw.variant?.unstated ?? []).filter((c) => typeof c === 'string' && !c.startsWith('_')));
  //   unstatedExcept [concept ids]         concepts of those departments whose "flavour" words are the product itself
  //                                        - the shade of a hair dye, a lipstick or a nail polish (חום שוקולד, דבש,
  //                                        חמוציות), the scent of a perfume - so a name that states none is still
  //                                        not "any of them". An id ending in * covers every concept that starts
  //                                        with it (hair-color* = hair-color, hair-color-excellence, hair-color-spray).
  const exceptIds = (raw.variant?.unstatedExcept ?? []).filter((c) => typeof c === 'string' && !c.startsWith('_'));
  const variantUnstatedExcept = {
    ids: new Set(exceptIds.filter((c) => !c.endsWith('*'))),
    prefixes: exceptIds.filter((c) => c.endsWith('*')).map((c) => c.slice(0, -1)).filter(Boolean),
  };
  // `nearest` (20.11): a measure a concept's names state that is not the pack size - the volume of a disposable
  // cup, whose size is "50 יח'". It refuses nothing and prices nothing: it only orders two candidates that are
  // level on everything else (statedMeasure / measureGap below). Each entry is { pattern, factor }: the first
  // capture group is the number, `factor` brings it to the concept's common unit. Compiles to nothing in an
  // engine that predates it, so the file can ship ahead of the code.
  const nearestByConcept = new Map();
  for (const [conceptId, list] of Object.entries(raw.nearest ?? {})) {
    if (conceptId.startsWith('_')) continue;
    if (!Array.isArray(list)) throw new Error(`substitute rules: nearest.${conceptId} needs a list of { pattern, factor }`);
    nearestByConcept.set(conceptId, list.map(({ pattern, factor, max }, i) => {
      if (typeof pattern !== 'string' || !(Number(factor) > 0)) throw new Error(`substitute rules: nearest.${conceptId}[${i}] needs { pattern, factor > 0 }`);
      if (FINAL_LETTERS.test(pattern)) throw new Error(`nearest.${conceptId}: pattern "${pattern}" has a final-form letter; names are normalized to regular forms`);
      if (max !== undefined && !(Number(max) > 0)) throw new Error(`substitute rules: nearest.${conceptId}[${i}].max must be > 0`);
      // max (optional, in the stated unit): a larger number is no measure of one piece but a count run on into it
      return { re: new RegExp(pattern, 'iu'), factor: Number(factor), max: max === undefined ? Infinity : Number(max) };
    }));
  }
  // `nearestPieces` (27.11.2026, review of r3-en-cups-per-piece): the piece words of a `nearest` concept; a number
  // glued to one ("100כוסות") is the pack count statedCount reads. Compiles to nothing in an older engine.
  const pieceWordsByConcept = new Map();
  for (const [conceptId, words] of Object.entries(raw.nearestPieces ?? {})) {
    if (conceptId.startsWith('_')) continue;
    if (!Array.isArray(words) || !words.length || words.some((w) => typeof w !== 'string' || !w)) throw new Error(`substitute rules: nearestPieces.${conceptId} needs a list of words`);
    if (words.some((w) => FINAL_LETTERS.test(w))) throw new Error(`nearestPieces.${conceptId}: a word has a final-form letter; names are normalized to regular forms`);
    const alt = [...words].sort((a, b) => b.length - a.length).map(escapeRe).join('|');
    pieceWordsByConcept.set(conceptId, new RegExp(`(?<![\\p{L}\\d.,*/])(\\d{1,4})(?:${alt})(?![א-ת])`, 'u'));
  }
  // `nearestUnknownCount` (29.11.2026, receipt audit 741/894/901, close-en-unknown-count): the `nearest` concepts where a
  // candidate whose pack COUNT no field or name states, its stated piece inside the size tolerance of the shopper's, is
  // offered for a missing line as 'size-unconfirmed' + confirmOnly instead of refused on 'size' (unknownCountCup). It
  // relaxes the candidate side of the 2.10 rule (unknown passes on the shopper's side only) and contradicts refuted 538
  // ("unsized 7296073748342 stays out"), so it ships EMPTY - an owner decision turns it on. Compiles to nothing in an
  // older engine.
  const unknownCountConcepts = new Set();
  for (const conceptId of raw.nearestUnknownCount?.concepts ?? []) {
    if (typeof conceptId !== 'string' || !conceptId) throw new Error('substitute rules: nearestUnknownCount.concepts needs concept ids');
    if (!nearestByConcept.has(conceptId)) throw new Error(`substitute rules: nearestUnknownCount.${conceptId} has no \`nearest\` rule`);
    unknownCountConcepts.add(conceptId);
  }
  // `percent` (ruling 10, Naor 22.11.2026, "כן, כולן"): where a stated percentage is the fat of a dairy product.
  //   departments: [department]      a candidate there whose names state no percent is unknown and refused when the
  //                                  shopper's product states one (unknown passes on the shopper's side only); a
  //                                  percent that differs is offered,
  //                                  for a line the chain cannot fill, only as the nearest percent of the same
  //                                  product, with the caveat 'other-percent';
  //   concepts: { conceptId: n }     the percent a concept split by fat stands for (cottage-5 is 5%), read when a
  //                                  name states none. A concept rename must follow this map.
  // Outside these departments a percent (alcohol) stays identity: a different one is refused, an unknown one passes.
  // Compiles to nothing in an engine that predates it.
  // `variant.flavourIsKind` (ruling 5, Naor 22.11.2026): concepts whose flavour words name KINDS - the herb of an
  // infusion, the taste of a flavoured tea, the vegetable of a ready salad. There another flavour is another
  // product and is never softened into 'other-flavour' (no Earl Grey for mint tea, no potato salad for a carrot
  // one), from any brand. The mirror of `kindIsFlavour`. Compiles to nothing in an engine that predates it.
  const flavourIsKind = new Set((raw.variant?.flavourIsKind?.concepts ?? []).filter((id) => typeof id === 'string'));
  // `variant.crossBrandFlavour` (rulings 5 and 6, review of 27.11.2026): the concepts where the flavour is the free
  // dimension of one product - a pickled jalapeno sweet-sour or plain, a soda lemon-lime or plain - so another
  // brand's other flavour is a valid last-resort stand-in. Everywhere else another brand's "other flavour" is read
  // as another product (a shelf of named confections: Cheetos peanut balls for Reese's, a Mars 5-pack for a Snickers
  // one, Krembo for a Rio mousse) and refused; the same brand keeps its softening. An allow-list, so a concept the
  // list does not name stays as strict as before 22.11.2026. Compiles to nothing (no cross-brand softening at all)
  // in an engine that predates it.
  const crossBrandFlavour = new Set((raw.variant?.crossBrandFlavour?.concepts ?? []).filter((id) => typeof id === 'string'));
  // `variant.kindwordIsFlavour` (ruling 5, review of 27.11.2026): the concepts whose own kind-words
  // (`variant.concepts`) name TASTES - the filling of a Click bag, the seasoning of a chip, the cream of a wafer.
  // Only there a kind-word difference is softened into 'other-flavour' (from the same brand only); in every other
  // concept a kind-word is a kind and is refused from every brand (no walnut oil, walnut pie or mixed nuts for
  // walnuts, the same brand included). Compiles to nothing in an engine that predates it.
  const kindwordIsFlavour = new Set((raw.variant?.kindwordIsFlavour?.concepts ?? []).filter((id) => typeof id === 'string'));
  // `formOfSale` (ruling 8, Naor 22.11.2026, "כן, כולן"): where loose (weighed) and packed forms of one product
  // stand in for each other - the produce department only. `packed` are the words that make a weighed row a
  // packed bag sold by the kilo ("תפוז ארוז", "אבוקדו ברשת", "ענבים במארז"); `loose` the words that say loose
  // outright and win over a packed word. Read by saleForm() below. Compiles to nothing (weighed only against
  // weighed, everywhere, as before) in an engine that predates it.
  const saleWords = (list, where) => (list ?? []).filter((w) => typeof w === 'string').map((w) => {
    if (FINAL_LETTERS.test(w)) throw new Error(`formOfSale.${where}: pattern "${w}" has a final-form letter; names are normalized to regular forms`);
    return new RegExp(w, 'iu');
  });
  const formOfSale = raw.formOfSale
    ? { departments: new Set((raw.formOfSale.departments ?? []).filter((d) => typeof d === 'string')), packed: saleWords(raw.formOfSale.packed, 'packed'), loose: saleWords(raw.formOfSale.loose, 'loose') }
    : null;
  // `formOfSale.trays` (owner ruling 20, Naor 30.11.2026): departments where a counter-weighed line (meat, poultry) may
  // be answered, for a line the chain cannot fill, by a packed tray sold by the unit whose weight is known - compared per
  // kilo, caveat 'other-form-of-sale', `confirmOnly`. `concepts`: the concept ids (or id prefixes, "chicken" covers
  // "chicken-thigh-fillet") of meat and poultry - an inclusion list, so no fish concept is covered. Read by traysStandIn() below; compiles to
  // nothing (weighed only against weighed there, as before) in an engine or a config without it.
  const rawTrays = raw.formOfSale?.trays;
  const trays = rawTrays && Array.isArray(rawTrays.departments)
    ? { departments: new Set(rawTrays.departments.filter((d) => typeof d === 'string')), concepts: (rawTrays.concepts ?? []).filter((c) => typeof c === 'string' && c),
      // `allConceptsIn` (6.12.2026, the deli and cheese counters): departments where every concept takes a tray
      allConceptsIn: new Set((rawTrays.allConceptsIn ?? []).filter((d) => typeof d === 'string' && !d.startsWith('_'))) }
    : null;
  // `formOfSale.bags` (owner ruling 16 amended, Naor 1.12.2026: "בעניין אגוזי המלך וכדומה במידה ואין שקול אפשר להציע
  // שקית"): departments (nuts, seeds, dried fruit) where a weighed line the chain cannot fill may be offered a packed bag
  // of known weight - but only when the chain has no weighed stand-in (evaluateSubstitutes drops the bag beside one).
  // Same treatment as a tray: per kilo, caveat 'other-form-of-sale', `confirmOnly`. Read by bagsStandIn() below.
  const rawBags = raw.formOfSale?.bags;
  const bags = rawBags && Array.isArray(rawBags.departments)
    ? { departments: new Set(rawBags.departments.filter((d) => typeof d === 'string')) }
    : null;
  // `formOfSale.weighedForPacked` (owner ruling, Naor 1.12.2026 on the Victory salmon case: "כן, להציע"): departments
  // (meat, poultry, fish) where a PACKED line the chain cannot fill may be offered the same product sold by weight - the
  // reverse of `trays` - only when the chain has no packed stand-in (evaluateSubstitutes drops the weighed row beside
  // one). Priced per kilo for the pack's grams, caveat 'other-form-of-sale', `confirmOnly`. Read by weighedForPackedStandIn().
  const rawWfp = raw.formOfSale?.weighedForPacked;
  const weighedForPacked = rawWfp && Array.isArray(rawWfp.departments)
    ? { departments: new Set(rawWfp.departments.filter((d) => typeof d === 'string')),
      // `cheaperDepartments` (ruling 3, Naor 6.12.2026): where a SOLD packed line takes the counter row as an offer too
      cheaperDepartments: new Set((rawWfp.cheaperDepartments ?? []).filter((d) => typeof d === 'string' && !d.startsWith('_'))) }
    : null;
  // `formOfSale.singlePiece` (owner ruling, Naor 2.12.2026, via the main session: "ראש בודד ארוז (חסה או ברוקולי בשקית)
  // נחשב אותו מוצר כמו בתפזורת, בלי הערה?" - "כן, אותו מוצר"): concepts where one head packed in a bag is the loose
  // head itself, so the by-the-piece caveat below is not given. `notSingle`: name words that make a row something
  // else than one head (hearts, leaves, florets, a pair). Read by singlePieceSameForm(); nothing in an older config.
  const rawSingle = raw.formOfSale?.singlePiece;
  const singlePiece = rawSingle && Array.isArray(rawSingle.concepts)
    ? { concepts: new Set(rawSingle.concepts.filter((c) => typeof c === 'string' && c)), notSingle: saleWords(rawSingle.notSingle, 'singlePiece.notSingle') }
    : null;
  const percentDepartments = new Set((raw.percent?.departments ?? []).filter((d) => typeof d === 'string'));
  // `unbranded` (ruling 8 follow-through, Naor 22.11.2026, "כן, כולן"; 27.11.2026, r4-en-produce-unit-offers): the
  // departments whose products have no consumer brand - the grower's or packer's name on a head of lettuce is no
  // brand (manufacturer name is never a product word). There a cheaper offer may come from any label (noConsumerBrand).
  const unbrandedDepartments = new Set((raw.unbranded?.departments ?? []).filter((d) => typeof d === 'string'));
  // `unbranded.pieces` (owner ruling 13, Naor 27.11.2026; review fix 28.11.2026): the positive evidence a produce piece
  // under the price band needs to be applied into the chain's total by itself (pieceAppliesItself). Absent: none is.
  const rawPieces = raw.unbranded?.pieces;
  let unbrandedPieces = null;
  if (rawPieces) {
    const maxRatio = Number(rawPieces.maxRatio);
    if (!(maxRatio >= 1)) throw new Error('substitute rules: unbranded.pieces.maxRatio needs a number of 1 or more');
    const words = (list, key) => (list ?? []).map((w) => {
      if (typeof w !== 'string' || !w) throw new Error(`substitute rules: unbranded.pieces.${key} needs strings`);
      return w;
    });
    unbrandedPieces = {
      concepts: new Set(words(rawPieces.concepts, 'concepts')),
      maxRatio,
      refuse: words(rawPieces.refuse, 'refuse').map((w) => new RegExp(w, 'u')),
      ignore: words(rawPieces.ignore, 'ignore').map((w) => normalizeText(w)),
    };
  }
  const percentConcepts = new Map();
  for (const [conceptId, value] of Object.entries(raw.percent?.concepts ?? {})) {
    if (conceptId.startsWith('_')) continue;
    if (!(Number(value) >= 0)) throw new Error(`substitute rules: percent.concepts.${conceptId} needs a number`);
    percentConcepts.set(conceptId, Number(value));
  }
  // `percent.unconfirmed.concepts` (28.11.2026, receipt audit 224; the asymmetric rule of 20.11): outside the fat
  // departments, the concepts where a percent the shopper's product states (the cocoa share of a chocolate) is a
  // property of the product, so a candidate that states none is unknown on the CANDIDATE's side - for a line the
  // chain cannot fill offered with the caveat 'percent-unconfirmed' and `confirmOnly`, never a cheaper offer, never
  // across a family. Compiles to nothing (an unknown percent passes, as before) in an engine that predates it.
  const percentUnconfirmed = new Set((raw.percent?.unconfirmed?.concepts ?? []).filter((id) => typeof id === 'string'));
  // `variant.groups.<conceptId>._attr` (28.11.2026, receipt audit 422): the catalogue attribute (attrs.<key>) that states
  // the same kinds as the concept's groups - read on the candidate's side with its names (sameVariant).
  const variantGroupAttr = new Map();
  for (const [conceptId, groups] of Object.entries(raw.variant?.groups ?? {})) {
    if (conceptId.startsWith('_') || groups?._attr === undefined) continue;
    if (typeof groups._attr !== 'string' || !groups._attr) throw new Error(`substitute rules: variant.groups.${conceptId}._attr needs an attribute key`);
    variantGroupAttr.set(conceptId, groups._attr);
  }
  // `variant.groups.<conceptId>._candidateUnknown: "assumed"` (29.11.2026, receipt audit 422): the groups' counterpart of
  // the axes' `_candidateUnknown` (r9-en-stated-unknown, 28.11.2026) and of owner ruling 12's unknown cut - a candidate
  // whose names and attribute state no kind of the concept, against a shopper whose product states one, is unknown on
  // the candidate's side: for a line the chain cannot fill `assumed` and `confirmOnly` (listed, never the lead while a
  // candidate stating the shopper's kind exists, entered only when the shopper picks it); never a cheaper offer, never
  // across a family. Absent: refused on 'kind', as before. An engine that predates it keeps refusing.
  const variantGroupCandidateUnknown = new Set();
  for (const [conceptId, groups] of Object.entries(raw.variant?.groups ?? {})) {
    if (conceptId.startsWith('_') || groups?._candidateUnknown === undefined) continue;
    if (groups._candidateUnknown !== 'assumed') throw new Error(`substitute rules: variant.groups.${conceptId}._candidateUnknown = "${groups._candidateUnknown}" (assumed)`);
    variantGroupCandidateUnknown.add(conceptId);
  }
  // `variant.groups.<conceptId>._candidateUnknownOffer: [groupIds]` (owner ruling, Naor 1.12.2026, to QA: asked whether
  // a 'classic' oriental cookie should be offered as a cheaper option for one 'with sesame', "כן, להציע"): a shopper's
  // product that states one of these kinds accepts a candidate whose names state no kind - as a cheaper offer too, not
  // only for a missing line - `assumed` and `confirmOnly` (offered, never the lead, never applied on its own); never across
  // a family. A candidate that states another kind stays refused.
  const variantGroupCandidateUnknownOffer = new Map();
  for (const [conceptId, groups] of Object.entries(raw.variant?.groups ?? {})) {
    if (conceptId.startsWith('_') || groups?._candidateUnknownOffer === undefined) continue;
    const ids = groups._candidateUnknownOffer;
    if (!Array.isArray(ids) || !ids.length || ids.some((id) => !Array.isArray(groups[id]))) throw new Error(`substitute rules: variant.groups.${conceptId}._candidateUnknownOffer needs a list of the concept's group ids`);
    variantGroupCandidateUnknownOffer.set(conceptId, new Set(ids.map((id) => `kind:${id}`)));
  }
  // `variant.groups.<conceptId>._otherKindNote: [groupIds]` (owner ruling, Naor 2.12.2026, to the main session: "כן ארוז
  // ושקית אותו מוצר / אבל יש הבדל בין סוגי החסה ופה צריך הערה"): kinds of the concept that stand in for each other on a
  // line the chain cannot fill with the caveat 'other-kind' (confirmOnly) - on a missing line and as a cheaper offer too,
  // offered only and confirmed by the shopper, never applied by itself (Naor 17.12.2026: "רק באישור הקונה עם סוג אחר");
  // never across a family.
  // A name that states no kind is the concept's plain kind (lettuce: plain is Arab lettuce, receipt audit 20.11), so it
  // is one of them too, either way round. A kind outside the list keeps the strict kind rule (refused against any of
  // these and against none).
  const variantGroupOtherKindNote = new Map();
  for (const [conceptId, groups] of Object.entries(raw.variant?.groups ?? {})) {
    if (conceptId.startsWith('_') || groups?._otherKindNote === undefined) continue;
    const ids = groups._otherKindNote;
    if (!Array.isArray(ids) || !ids.length || ids.some((id) => !Array.isArray(groups[id]))) throw new Error(`substitute rules: variant.groups.${conceptId}._otherKindNote needs a list of the concept's group ids`);
    variantGroupOtherKindNote.set(conceptId, new Set(ids.map((id) => `kind:${id}`)));
  }
  return {
    percentUnconfirmed,
    variantGroupAttr,
    variantGroupCandidateUnknown,
    variantGroupCandidateUnknownOffer,
    variantGroupOtherKindNote,
    formOfSale,
    singlePiece,
    trays,
    bags,
    weighedForPacked,
    flavourIsKind,
    crossBrandFlavour,
    kindwordIsFlavour,
    percentDepartments,
    unbrandedDepartments,
    unbrandedPieces,
    percentConcepts,
    nearestByConcept,
    pieceWordsByConcept,
    unknownCountConcepts,
    groupsOnly,
    variantOnlyAlone: (raw.variant?.onlyAlone ?? []).filter((w) => !String(w).startsWith('_')),
    variantFoldSources: new Map(Object.entries(raw.variant?.fold ?? {}).filter(([k, v]) => !k.startsWith('_') && Array.isArray(v))),
    kindIsFlavour,
    sizeKinds,
    kindUnstated,
    families,
    familyOfConcept,
    familiesOff,
    familyWithout,
    policy,
    form: compileGroups(raw.form, 'form'),
    ...compileFormExtras(raw.form),
    diet: compileGroups(raw.diet, 'diet'),
    dietNotADiet: compileDietExtras(raw.diet),
    dietInConcept: compileDietInConcept(raw.diet),
    required: compileGroups(raw.required, 'required'),
    variantWords,
    variantVocabulary,
    variantFold: foldOf,
    variantConceptFold: conceptFold,
    variantNeutral,
    variantExempt,
    variantCompounds,
    variantJoined,
    variantStated,
    variantUnstated,
    variantUnstatedExcept,
    variantByConcept,
    variantGroupsByConcept,
    variantAxesByConcept,
    orderAxesByConcept,
    scalesByConcept,
    exactKinds,
    priceBand: Number(raw.priceBand) > 1 ? Number(raw.priceBand) : 3,
    sizeTolerance: Number(raw.sizeTolerance) > 0 ? Number(raw.sizeTolerance) : 0.25,
    sizeBand: compileSizeBand(raw.sizeBand),
    // rules.json `sizeIs` (3.12.2026, written by the products session): { conceptId: "capacity" | "dimension" } - a concept
    // whose size is no amount of product (a kettle's litres, a pot's diameter). The size band never applies there.
    sizeIs: compileSizeIs(raw.sizeIs),
    // rules.json `otherLine` (Naor 6.12.2026, "כן, לאישור בלבד"): concepts where another line of the same kind - the
    // words of a line, a scent or a flavour, never a kind, an axis, a diet or a percent - is offered with the caveat
    // 'other-line', confirm-only, on both routes.
    // rules.json `otherBrandConfirm` (Naor 9.12.2026): spirits across brands are confirm-only, like beer.
    otherBrandConfirm: new Set((raw.otherBrandConfirm?.concepts ?? []).filter((id) => typeof id === 'string' && !id.startsWith('_'))),
    // 14.12.2026 (Naor, "Yes, as recommended"): sweet soft drinks are confirm-only across brands only - another line of
    // the same brand (Sprite Zero for diet Sprite) is judged as before.
    otherBrandOnly: new Set((raw.otherBrandConfirm?.brandOnly ?? []).filter((id) => typeof id === 'string' && !id.startsWith('_'))),
    otherLine: new Set((raw.otherLine?.concepts ?? []).filter((id) => typeof id === 'string' && !id.startsWith('_'))),
    // rules.json `otherPurpose` (Naor 6.12.2026, ruling 5): { conceptId: [kind ids that are a stated purpose] } - another
    // purpose (or one side stating none) is the caveat 'other-purpose', confirm-only; every other kind stays hard.
    otherPurpose: new Map(Object.entries(raw.otherPurpose ?? {}).filter(([k, v]) => !k.startsWith('_') && Array.isArray(v)).map(([k, v]) => [k, new Set(v)])),
    // rules.json `beyondSpan` (Naor 6.12.2026, ruling 2): a missing line may take a size beyond OTHER_SIZE_SPAN, confirm-only
    // (`beyondSpan` on the verdict; the callers keep it only when cheaper at the till than every other stand-in).
    beyondSpan: raw.beyondSpan?.enabled === true,
    // rules.json `stateTwins` (Naor 6.12.2026, ruling 6): a missing line may take its fresh/frozen twin concept's product,
    // confirm-only, with 'fresh-not-frozen' / 'frozen-not-fresh' (`stateFallback`; the callers use it only when the line's
    // own state has no stand-in).
    stateTwins: raw.stateTwins?.enabled === true,
    // rules.json `stateTwins.withFormOfSale` (main session 22.12.2026 under Naor's 6.12 rulings 6 and 20): the twin may also be
    // the other form of sale (a weighed fresh part against a packed frozen one, or the reverse) - one allowed pair of
    // differences, both caveats, confirm-only. `departments` limits it; absent = every department where the form rules
    // already let the other form through.
    stateTwinForm: raw.stateTwins?.enabled === true && raw.stateTwins?.withFormOfSale?.enabled === true
      ? { departments: Array.isArray(raw.stateTwins.withFormOfSale.departments) ? new Set(raw.stateTwins.withFormOfSale.departments.filter((d) => typeof d === 'string' && !d.startsWith('_'))) : null }
      : null,
    // rules.json `sameSizeOnly` (Naor 6.12.2026, ruling 7): concepts whose stand-ins keep the shopper's size (formula).
    // rules.json `breadForm` (Naor 9.12.2026, QA R5 issue 3): rolls and a loaf of one bread concept are two forms of it.
    breadForm: { concepts: new Set((raw.breadForm?.concepts ?? []).filter((id) => typeof id === 'string' && !id.startsWith('_'))), rollMaxGrams: Number(raw.breadForm?.rollMaxGrams) || 200 },
    sameSizeOnly: new Set((raw.sameSizeOnly?.concepts ?? []).filter((id) => typeof id === 'string' && !id.startsWith('_'))),
    // rules.json `percent.unconfirmedFat` (Naor 6.12.2026, ruling 4): in the fat departments too a percent stated on one
    // side only is 'percent-unconfirmed', confirm-only, instead of a refusal.
    fatUnconfirmed: raw.percent?.unconfirmedFat === true,
    // rules.json `variant.shopperNamesOnCheaper` (Naor 6.12.2026, ruling 8, amending X403/X502): the cheaper route reads the
    // chains' names of the shopper's barcode too. Ships off until the backend's sample is approved.
    shopperNamesOnCheaper: raw.variant?.shopperNamesOnCheaper === true,
    // rules.json `variant.shopperNamesFillOnCheaper` (main session 6.12.2026, the narrow form of ruling 8 after the backend's
    // measurement of the full one): on the cheaper route the chains' names only fill a flavour the catalogue name leaves
    // unstated - never contradict it, never add a second value. Ships off until the main session sees the sample.
    shopperNamesFill: raw.variant?.shopperNamesFillOnCheaper === true,
    // rules.json `weighedShortfall.tolerance` (main session 6.12.2026, an arithmetic tolerance under ruling 2): whole packs
    // short of a weighed amount by up to this share of it cover it (packsForKilos).
    weighedShortfall: Number.isFinite(raw.weighedShortfall?.tolerance) && raw.weighedShortfall.tolerance >= 0 && raw.weighedShortfall.tolerance < 0.5 ? raw.weighedShortfall.tolerance : 0,
  };
}

export function loadRules(file = RULES_FILE) {
  return compileRules(JSON.parse(readFileSync(file, 'utf8')));
}

let cached = null;
export function rules() { return (cached ??= loadRules()); }
/** Test-only: swap the rule set (pass a raw rules object) or restore the file with a falsy value. */
export function _setRules(raw) { cached = raw ? compileRules(raw) : null; }

/**
 * The concept tree's families as substitute groups (Naor 12.10: "כשאין מוצר מאותו עלה ברשת, להציע מהמשפחה עם
 * הסתייגות 'מאותה משפחה'"). `entries` is one row per concept: `{ conceptId, family: { id, name }, category }` -
 * Cart reads them from config/concepts (src/catalog/concepts.js families()), cartBackend from the products'
 * published `conceptFamily`. Two concepts share a substitute family when they share the family id in the same
 * department (the same grouping families() makes). Left out: a family switched off in rules.json
 * (`substitutes: false`), the leaves a rules.json entry keeps out (`without`), a tree family that a hand-made
 * rules.json family carved members out of, and whatever is left with fewer than two concepts.
 * Returns conceptId -> { id, name, concepts, source: 'tree' }.
 */
export function buildFamilyTree(entries, r = rules()) {
  const groups = new Map();
  for (const e of entries ?? []) {
    if (!e?.conceptId || !e.family?.id) continue;
    const key = `${e.family.id}@${e.category ?? ''}`;
    const g = groups.get(key) ?? groups.set(key, { id: e.family.id, name: e.family.name ?? e.family.id, category: e.category ?? '', concepts: [] }).get(key);
    if (!g.concepts.includes(e.conceptId)) g.concepts.push(e.conceptId);
  }
  const tree = new Map();
  for (const g of groups.values()) {
    const keys = [g.id, `${g.id}@${g.category}`];
    if (keys.some((k) => r.familiesOff?.has(k))) continue;
    if (g.concepts.some((c) => r.familyOfConcept.has(c))) continue;
    const without = keys.flatMap((k) => [...(r.familyWithout?.get(k) ?? [])]);
    const concepts = g.concepts.filter((c) => !without.includes(c));
    if (concepts.length < 2) continue;
    const family = { id: g.id, name: g.name, concepts, source: 'tree' };
    for (const c of concepts) if (!tree.has(c)) tree.set(c, family);
  }
  return tree;
}

/** The family a concept's missing line may borrow from: a hand-made rules.json family first, then the concept
 * tree's (`tree`, from buildFamilyTree). Null when the concept has no family that stands in. */
export const familyOf = (conceptId, r = rules(), tree = null) => {
  const id = r.familyOfConcept.get(conceptId);
  if (id) return r.families[id];
  return tree?.get(conceptId) ?? null;
};
/** 'full' (the default), 'missingOnly', 'none', or 'confirm' (a `confirmOnly` concept: a missing line's offer
 * only, same concept only, never applied on its own - ruling 7). */
export const conceptPolicy = (conceptId, r = rules()) => r.policy[conceptId] ?? 'full';
/**
 * May a stand-in for a product of this concept be applied without the shopper confirming it (`apply: 'auto'`)?
 * False for a `confirmOnly` concept (policy 'confirm', ruling 7, 22.11.2026: wine and coffee capsules are always
 * an offer the shopper confirms). The caveat rule (a stand-in with a caveat is never applied) is the caller's.
 */
/**
 * A department whose products carry no consumer brand (rules.json `unbranded`: produce; 27.11.2026, r4-en-produce-unit-offers,
 * under ruling 8, Naor 22.11.2026): there the shopper's brand policy ('privateLabel') does not hold a cheaper offer back -
 * any same-concept candidate compatible() accepts may be offered, never applied on its own. `category` is the concept's
 * department (the raw config text). False without rules, or for a department not listed.
 */
export const noConsumerBrand = (category, r = rules()) => !!(r && category && r.unbrandedDepartments?.has(category));

export const autoApplies = (conceptId, r = rules()) => !r || !conceptId || conceptPolicy(conceptId, r) !== 'confirm';

/**
 * rules.json `sizeBand` (owner ruling, Naor 3.12.2026, "כן לשניהם"): the cheaper offer on a line the chain sells.
 *   sameSize          the size tolerance of a same-size cheaper offer (tighter than the missing route's sizeTolerance)
 *   min / max         another size is offered when the whole packs of it that cover the line hold between min and
 *                     max times the line's total amount (the shopper's size times the quantity) - a multipack against
 *                     singles too
 *   minSavingPerUnit  such an offer must be at least this much cheaper per unit of measure (the callers' check)
 *   maxPerLine        at most this many such offers per line (the callers' cut)
 *   departments       the shopper's departments the band applies in (main 3.12.2026: the cosmetics and hair opt-out of the
 *                     ruling, and only where a size is an amount, never a capacity); elsewhere the cheaper route is as before
 * Always offer-only and confirm-only. Null without the key: the cheaper route keeps sizeTolerance and the bigger pack up
 * to OTHER_SIZE_SPAN (29.11.2026), as an engine before 3.12.2026 did.
 */
function compileSizeIs(raw) {
  const out = new Map();
  for (const [conceptId, kind] of Object.entries(raw ?? {})) {
    if (conceptId.startsWith('_')) continue;
    if (kind !== 'capacity' && kind !== 'dimension') throw new Error(`substitute rules: sizeIs.${conceptId} = "${kind}" (capacity | dimension)`);
    out.set(conceptId, kind);
  }
  return out;
}

function compileSizeBand(raw) {
  if (!raw) return null;
  const num = (k, def) => (Number(raw[k]) > 0 ? Number(raw[k]) : def);
  const band = { sameSize: num('sameSize', 0.15), min: num('min', 0.5), max: num('max', 2), minSavingPerUnit: num('minSavingPerUnit', 0.1), maxPerLine: num('maxPerLine', 2),
    // `departments`: where a size is the amount of product the shopper gets (food, drink, cleaning, paper and disposables).
    // Elsewhere - cosmetics and hair, pharmacy, kitchenware and appliances (a kettle's litres are its capacity), pets,
    // baby, general - the band does not apply and the cheaper route is what it was before 3.12.2026. Null: everywhere.
    departments: Array.isArray(raw.departments) ? new Set(raw.departments.filter((d) => !String(d).startsWith('_'))) : null,
    // `excludeGroups`: tree groups (conceptGroup) left out inside those departments - the personal care that the chains
    // shelve with cleaning (shampoo, deodorant, body wash) and the tools that are no amount (razors, brushes).
    excludeGroups: new Set((Array.isArray(raw.excludeGroups) ? raw.excludeGroups : []).filter((g) => !String(g).startsWith('_'))),
    // `excludeConcepts`: concepts the band leaves out until the owner rules on them (infant formula, 3.12.2026)
    excludeConcepts: new Set((Array.isArray(raw.excludeConcepts) ? raw.excludeConcepts : []).filter((g) => !String(g).startsWith('_'))) };
  if (!(band.min < 1 && band.max > 1)) throw new Error(`substitute rules: sizeBand min ${band.min} / max ${band.max} must hold 1 between them`);
  return band;
}

/**
 * diet._notADiet { conceptId: [diet group ids] } (23.11, receipt audit): a diet label that is no variant inside that
 * concept. The abbreviation לל"ג is read as gluten-free like the words are, and in most leaves that is a product of
 * its own (a gluten-free wafer, bourekas, flour). On a chocolate bar it is a line on the wrapper: the Elite bar is
 * "שוקולד פרה חלב 100 גרם בד"צ לל"ג" at one chain and "שוקולד פרה חלב" at the next, and reading it left the
 * cornflakes bar of the same line with no stand-in (audit finding 225). The key starts with "_", which compileGroups
 * skips, so an engine that predates it reads the same groups as before.
 */
function compileDietInConcept(diet) {
  const ids = new Set(Object.keys(diet ?? {}).filter((id) => !id.startsWith('_')));
  const out = new Map();
  for (const [conceptId, groups] of Object.entries(diet?._inConcept ?? {})) {
    if (conceptId.startsWith('_')) continue;
    const compiled = [];
    for (const [id, patterns] of Object.entries(groups ?? {})) {
      if (!ids.has(id)) throw new Error(`diet._inConcept.${conceptId}: "${id}" is not a diet group`);
      compiled.push([id, (patterns ?? []).map((p) => new RegExp(p, 'u'))]);
    }
    out.set(conceptId, compiled);
  }
  return out;
}

function compileDietExtras(diet) {
  const ids = new Set(Object.keys(diet ?? {}).filter((id) => !id.startsWith('_')));
  const out = new Map();
  for (const [conceptId, list] of Object.entries(diet?._notADiet ?? {})) {
    if (conceptId.startsWith('_')) continue;
    for (const id of list ?? []) if (!ids.has(id)) throw new Error(`diet._notADiet.${conceptId}: "${id}" is not a diet group`);
    out.set(conceptId, new Set(list ?? []));
  }
  return out;
}

/**
 * What the form check knows beyond the word groups (22.11, receipt audit; every key starts with "_", which
 * compileGroups skips, so an engine that predates them reads the same groups as before):
 *   _axes       { state: [group ids], shape: [group ids] } - the groups that answer one question. The catalogue's
 *               `attrs.state` / `attrs.form` (src/catalog/attrs.js reads them from every chain's name with these
 *               same groups) are read on their axis; a group on no axis is an axis of its own.
 *   _unstated   { department | conceptId: [group ids] } - groups a name there may leave out without saying
 *               anything ("פילה סלמון" against "פילה סלמון שלם").
 *   _notAForm   { conceptId: [group ids] } - words that are no second form inside that concept (a frozen legume
 *               is blanched: "מבושלת" on a bag of frozen white beans is the same frozen beans). From 27.11.2026 a
 *               key may also be a department ('ירקות ופירות': ['fresh']), read for every concept of it (sameForm).
 */
function compileFormExtras(form) {
  const ids = new Set(Object.keys(form ?? {}).filter((id) => !id.startsWith('_')));
  const known = (list, where) => (list ?? []).map((id) => {
    if (!ids.has(id)) throw new Error(`form.${where}: "${id}" is not a form group`);
    return id;
  });
  const formAxisOf = new Map();
  const formAttrAxes = [];
  for (const [axis, list] of Object.entries(form?._axes ?? {})) {
    if (axis.startsWith('_')) continue;
    for (const id of known(list, `_axes.${axis}`)) {
      if (formAxisOf.has(id)) throw new Error(`form._axes: "${id}" is on two axes`);
      formAxisOf.set(id, axis);
    }
    formAttrAxes.push(axis);
  }
  const formUnstated = new Map();
  for (const [where, list] of Object.entries(form?._unstated ?? {})) {
    if (!where.startsWith('_')) formUnstated.set(where, new Set(known(list, `_unstated.${where}`)));
  }
  const formNotAForm = new Map();
  for (const [conceptId, list] of Object.entries(form?._notAForm ?? {})) {
    if (!conceptId.startsWith('_')) formNotAForm.set(conceptId, new Set(known(list, `_notAForm.${conceptId}`)));
  }
  return { formAxisOf, formAttrAxes, formUnstated, formNotAForm };
}

/** The catalogue attribute that answers each axis of `form._axes` (docs/ATTRS.md: `state` and `form`). */
const FORM_AXIS_ATTR = { state: 'state', shape: 'form' };

const matchedGroups = (text, groups) => groups.filter((g) => g.res.some((re) => re.test(text))).map((g) => g.id).sort();

/** A brand two products can be said to share: a filler ("," "לא ידוע" "כללי") is no brand at all. */
const BRAND_FILLER = /^(לא ידוע|כללי|unknown|ללא|אחר|שונות|ישראל)$/i;

const escapeRe = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Whole word, optionally behind an attached prefix letter ("ושזיפ" carries שזיפ, "בשמנ" carries שמנ). */
const wordRe = (w) => new RegExp(`(?<![א-תa-z])${PREFIX}${escapeRe(w)}(?![א-תa-z])`, 'u');
const phraseRe = (w) => new RegExp(`(?<![א-תa-z0-9])${escapeRe(w)}(?![א-תa-z0-9])`, 'gu');

/** The words that announce a flavour, a scent or a filling (src/catalog/concepts.js FLAVOUR_MARKERS, plus the
 * bare "קרם X" filling). The word right after one names the flavour. */
const VARIANT_MARKER = /^(בטעמ|בניחוח|בריח|במילוי|בציפוי|בתוספת|תמצית|מצופה|קרמ)$/;
/** After a marker these end the flavour instead of naming it: "בטעם טבעי" and "בטעם קלאסי" are no flavour, and neither are the pack
 * and purity words a phrase drags along (11.10, from the receipts: "תמצית וניל טהורה" vs "תמצית וניל טהור" read
 * as two flavours, "במבה במילוי קרם נוגט מארז 5*30" read מארז as one).
 * 23.11: nor is the texture or the colour of a coating - "שניצלונים בציפוי פריך" and "בציפוי זהוב" are the breaded
 * schnitzel every other name of the concept calls just "שניצלונים"; read as a flavour, "פריך" refused each of them. */
const VARIANT_NOT_A_FLAVOUR = /^(טהור|טהורה|טהורימ|טבעי|טבעית|קלאסי|קלאסית|מקורי|מקורית|רגיל|רגילה|אורגינל|מארז|מארזי|מארזימ|חבילת|שקית|קופסת|פריכ|פריכה|פריכימ|זהוב|זהובה)$/;
/** How a chain writes the same announcement without the ב ("בייגלה שטוחים טעם תאילנדי"). Read only to settle a
 * flavour another name of the same product cut to one letter: as a marker of its own it would take the second
 * word of a brand ("טוב טעם") for a flavour. */
const BARE_MARKER = /^(טעמ|ניחוח|ריח|מילוי|ציפוי)$/;
/** Is the concept one whose unstated scent is NOT unknown (`variant.unstatedExcept`)? */
const unstatedExcept = (conceptId, r) => !!conceptId && !!r.variantUnstatedExcept
  && (r.variantUnstatedExcept.ids.has(conceptId) || r.variantUnstatedExcept.prefixes.some((p) => conceptId.startsWith(p)));
/** The words that say "no flavour at all" - what settles a cut letter as the plain product ("בניחוח ק" of a name
 * whose other spelling says "קלאסי"). Not the pack words of VARIANT_NOT_A_FLAVOUR: "שקית" says nothing of "בטעם ש". */
const ATTACHED = new RegExp(`^${PREFIX.replace('?', '')}`, 'u');
const PLAIN_WORD = /^(טבעי|טבעית|קלאסי|קלאסית|מקורי|מקורית|רגיל|רגילה|אורגינל)$/;

/**
 * Reads one name: its kind (`kind:<id>`, the concept's exclusive group), the concept's own kind-words
 * (`identity`: the filling of a boureka, oil vs brine), its flavours, and which of the flavours may be a word the
 * till cut short (`loose`).
 *
 * 20.11, from the receipt audit (56 findings): a flavour is a word of the vocabulary, or the ONE word right after
 * a marker ("בטעם חמאה"). Before, every word the flavour-phrase stripper removed counted, so the brand, the line
 * and a cut-off tail became flavours - "סירופ בטעם ענבים יכין" read [יכינ, ענבימ], "עוגיות בטעם חמאה Danish
 * Delights" read [danish, delights, חמאה], "ביסקוויט בטעם שוקו - פתי בר האופה" read [בר, פתי, שוקו] - and the same
 * flavour of another brand was refused on `variant`. `strip` holds the product's brand and manufacturer: neither
 * is ever a product word, so they leave the name before the flavours are read.
 */
function readVariant(name, r, conceptId, strip = null) {
  // One basket line reads the shopper's names once per candidate, and a concept's candidates recur on every line:
  // the reading is a pure function of its arguments, so it is kept per rule set (callers never mutate a result).
  const cache = variantCaches.get(r) ?? variantCaches.set(r, new Map()).get(r);
  const key = `${conceptId ?? ''}\u0000${(strip ?? []).join('\u0001')}\u0000${name}`;
  let hit = cache.get(key);
  if (!hit) {
    if (cache.size >= 50000) cache.clear();
    cache.set(key, hit = readVariantUncached(name, r, conceptId, strip));
  }
  return hit;
}
const variantCaches = new WeakMap();

function readVariantUncached(name, r, conceptId, strip) {
  const out = { kind: null, axes: {}, identity: new Set(), flavours: new Set(), loose: new Set(), free: new Set(), cut: new Set(), text: '' };
  // (a run-together taste word, `variant.joined`, is read as its parts: "לימונענע" is "לימון נענע")
  // ("+" right after a number is a word normalizeText would drop: "מידה 5+" is the plus size, read as "5 פלוס" - never
  // "1+1", a promotion's sum, 3.12.2026)
  const plus = String(name ?? '').replace(/(\d)\s*\+(?!\d)/gu, '$1 פלוס');
  const full = (r.variantJoined ?? []).reduce((t, { re, parts }) => t.replace(re, (_, pre) => `${pre}${parts}`), normalizeText(plus));
  if (!full) return out;
  out.text = full;
  // The concept's axes (`variant.axes`): per axis, the first value the name states. Read from the whole name, like
  // the kind, and before anything else - a `groupsOnly` concept has axes too.
  for (const axis of (conceptId && r.variantAxesByConcept?.get(conceptId)) || []) {
    // (a taste axis, `_mismatch: other-flavour`, reads every value the name states, as one set: "beet+potato")
    if (axis.taste) {
      const all = axis.values.filter((x) => x.res.some((re) => re.test(full))).map((x) => x.id).sort();
      if (all.length) out.axes[axis.id] = all.join('+');
      continue;
    }
    const value = axis.values.find((x) => x.res.some((re) => re.test(full)));
    if (value) out.axes[axis.id] = value.id;
  }
  // A concept with exclusive groups reads only them. Baby wipes, 3.10: "בבישום עדין" and "בניחוח עדין" are one
  // variant and "ללא בישום" another, but the generic reading saw "עדין" in the second and nothing in the other
  // two - so Hatzi Hinam's exact match was refused and an unscented pack was offered for a scented one.
  const groups = conceptId && r.variantGroupsByConcept?.get(conceptId);
  if (groups) {
    // The kind (docs/CONCEPTS.md: an exclusive group, first match wins) joins the signature as `kind:<id>`,
    // so a kind can never collide with a flavour word. 11.10: it used to REPLACE the flavour reading for the
    // whole concept - with 64 concepts carrying kinds, orange-mint and sea-salt dark chocolate had become
    // substitutes. Only a `variant.groupsOnly` concept (baby wipes) still reads nothing but its kind.
    // Read from the whole name: a kind pattern may key on the line the brand names.
    const g = groups.find((x) => x.res.some((re) => re.test(full)));
    if (g) out.kind = `kind:${g.id}`;
    if (r.groupsOnly?.has(conceptId)) return out;
  }
  const localFold = (conceptId && r.variantConceptFold?.get(conceptId)) || null;
  const canonical = (w) => localFold?.get(w) ?? r.variantFold?.get(w) ?? w;
  const exempt = (conceptId && r.variantExempt?.get(conceptId)) || null;
  const conceptWords = (conceptId && r.variantByConcept.get(conceptId)) || [];
  const vocabulary = r.variantVocabulary ?? r.variantWords;
  // The brand and the manufacturer leave the name - whole phrase only, and not a brand that is itself one word of
  // the vocabulary (a tea whose brand field says "יסמין" is still jasmine tea: the two cannot be told apart).
  const brands = (strip ?? []).map((b) => normalizeText(b)).filter((b) => b.length >= 2 && !BRAND_FILLER.test(b) && !vocabulary.includes(b) && !conceptWords.includes(b));
  const unbranded = (t) => brands.reduce((acc, b) => acc.replace(phraseRe(b), ' '), t);
  const text = unbranded(full).replace(/\s+/g, ' ').trim();
  if (!text) return out;

  // The word right after a marker - up to the first number: what follows the flavour at the end of a name is the
  // size and the pack ("קרם עוגיות 500 מ"ל", "בטעם וניל 1 ליטר"; read as flavour, a 500 ml tub refused a 473 ml
  // one of the same flavour on `variant`, 1.10).
  const core = withoutFlavourPhrases(text);
  if (core !== text) {
    const kept = new Set(core.split(' '));
    const tokens = text.split(' ');
    let expecting = false;
    let marker = '';
    for (let i = 0; i < tokens.length; i += 1) {
      const w = tokens[i];
      if (/\d/.test(w)) break;
      // A marker the stripper removed opens a flavour ("קרם" that IS the product - קרם ידיים - stays in the core
      // and opens nothing). The word after it is the flavour even when the name also carries it elsewhere
      // ("חטיף סלמון בטעם סלמון").
      if (VARIANT_MARKER.test(w)) { expecting = !kept.has(w); marker = w; continue; }
      if (!w || !expecting) continue;
      expecting = false;
      if (VARIANT_NOT_A_FLAVOUR.test(w)) continue;
      if (w.length < 2) {
        // One letter at the end of a name is a flavour the till cut off ("בייגלה שטוחים בטעם ת", "רוגלך בטעם ק"):
        // the name SAYS there is a flavour and does not say which. It is no flavour word, and it is not "no
        // flavour" either - dropped (the first cut of 20.11), a Thai-flavour pretzel read as the plain one and
        // stood in for salted pretzels: unknown passing on the candidate's side. Kept as `cut`; sameVariant settles
        // it against the product's other names, and what stays open is unknown.
        // (not after the bare "קרם": "כפיות קרם ב" is a cream-coloured spoon, and the letter is no flavour's.)
        if (i === tokens.length - 1 && marker !== 'קרמ' && /^[א-תa-z]$/.test(w)) out.cut.add(w);
        continue;
      }
      // A vocabulary word is left to the scan below (which also knows phrases and attached prefix letters).
      if (conceptWords.includes(w) || vocabulary.includes(w)) continue;
      // The last word of a name may have been cut by the till ("בטעם ענבי", "בטעם שוקול", "בטעם גבי"). When exactly
      // one flavour of the vocabulary starts with it, it is that flavour; otherwise compatible() gets to match it
      // against the fuller name of the same product (`loose`).
      if (i === tokens.length - 1) {
        // (single words only: a cut word is taken for the plain flavour, never for the start of a two-word one)
        const completions = w.length >= 3 ? new Set([...conceptWords, ...vocabulary].filter((v) => !v.includes(' ') && v.startsWith(w)).map(canonical)) : new Set();
        if (completions.size === 1) {
          const [flavour] = completions;
          if (conceptWords.some((v) => canonical(v) === flavour)) out.identity.add(flavour);
          else if (!exempt?.has(flavour)) out.flavours.add(flavour);
          continue;
        }
        out.loose.add(w);
      }
      if (!exempt?.has(canonical(w))) { out.flavours.add(canonical(w)); out.free.add(canonical(w)); }
      else out.loose.delete(w);
    }
  }
  // The concept's own kind-words (the filling of a boureka, oil vs brine in a tuna can) come before the
  // global flavours, so a longer concept phrase is taken whole. Like the kind they are read from the whole
  // name: the species of a sausage is "עוף" also when the brand is "עוף טוב".
  let scan = ` ${full} `;
  const take = (w) => { const re = wordRe(w); if (!re.test(scan)) return false; scan = scan.replace(re, ' '); return true; };
  for (const w of conceptWords) if (take(w)) out.identity.add(canonical(w));
  for (const phrase of r.variantNeutral ?? []) scan = scan.replace(phraseRe(phrase), ' ');
  // (spaces collapsed: with the brand gone, "שוקולד פרה לבן" is the phrase "שוקולד לבן")
  scan = ` ${unbranded(scan).replace(/\s+/g, ' ').trim()} `;
  for (const w of vocabulary) {
    if (!take(w)) continue;
    if (!exempt?.has(canonical(w))) out.flavours.add(canonical(w));
  }
  // `variant.onlyAlone` (3.12.2026): a word that adds nothing when it is followed by the filling it names - "ממולא" in
  // "קרמוגית ממולא שוקו" / "עוגיות ממולאות שוקולד" is that filling, as "במילוי X" is. At the end of a name, naming none
  // ("שוקולד חלב ממולא", "תמרים ממולאים"), it stays: a filled product against a plain one.
  for (const w of r.variantOnlyAlone ?? []) {
    if (!out.flavours.has(w) || out.flavours.size < 2) continue;
    // (every surface form the fold reads as `w`: "ממולא", "ממולאים", "מילוי", "במילוי")
    const forms = [w, ...(r.variantFoldSources?.get(w) ?? [])].map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    // ("קרם" is skipped like "בטעם": "במילוי קרם חלב" names the milk cream. Ending the name - "במילוי קרם", "ממולא קרם" -
    // it names no flavour, and the filling word stays, so a cream-filled product is never the plain one: backend review
    // of c3ff7ec, 3.12.2026)
    const m = new RegExp(`(?<![א-ת])(?:ב|ו|ה)?(?:${forms}) +(?:(?:עמ|בטעמ|בטעמי|טעמי|טעמ|קרמ) +)*([א-תa-z]+)`, 'u').exec(out.text);
    const next = m ? m[1].replace(/^ב(?=[א-ת]{3})/u, '') : null;
    // (the next word must be one of the flavours the name states - "טופי ממולא טרופי" names no filling)
    const isFlavour = (f) => f !== w && next && (f.startsWith(next) || next.startsWith(f)) && Math.min(f.length, next.length) >= 3;
    if (next && [...out.flavours].some(isFlavour)) out.flavours.delete(w);
  }
  return out;
}

/**
 * The words that make this product a particular variant of its concept: its kind, the concept's kind-words
 * ("בורקס גבינה", "טונה בשמן") and its flavours - a vocabulary word ("דנונה אפרסק") or the word right after
 * "בטעם / במילוי / בניחוח" - each under its canonical spelling. Returned as a sorted, de-duplicated list of
 * normalized words. `strip` (optional) is the product's brand and manufacturer, removed before reading.
 */
export function variantSignature(name, r = rules(), conceptId = null, strip = null) {
  const v = readVariant(name, r, conceptId, strip);
  return [...new Set([...(v.kind ? [v.kind] : []), ...v.identity, ...v.flavours])].sort();
}

/** "A*B" or "A*B*C" in a name (a tray's "5*26*32 ס\"מ", "32*26", "21X27"): the two largest numbers, smaller first, as
 * "26x32" - the footprint, whatever the order the chain writes and with the depth dropped. Null when the name states none. */
const DIMENSIONS_RE = /(?<![\d.])(\d+(?:\.\d+)?)\s*[*xX×]\s*(\d+(?:\.\d+)?)(?:\s*[*xX×]\s*(\d+(?:\.\d+)?))?(?![\d.])/u;
function dimensionsOf(name) {
  const m = DIMENSIONS_RE.exec(String(name ?? ''));
  if (!m) return null;
  const [a, b] = [m[1], m[2], m[3]].filter(Boolean).map(Number).sort((x, y) => y - x);
  return a > 0 && b > 0 ? `${b}x${a}` : null;
}
/** The value one name states on an order axis (rules.json `variant.orderAxes`), or null. */
const orderValue = (axis, name) => (axis.reader === 'dimensions'
  ? dimensionsOf(name)
  : (axis.values.find((v) => v.res.some((re) => re.test(normalizeText(name))))?.id ?? null));
/** The values a side's names state on an order axis, one per name that states one. */
const orderValues = (axis, names) => new Set(names.filter(Boolean).map((n) => orderValue(axis, n)).filter(Boolean));

/**
 * Does the candidate state, on every order axis of the shopper's concept (rules.json `variant.orderAxes`, 27.11.2026,
 * receipt audit 192), the value the shopper's product states - its catalogue name, or the chains' names
 * (`product.names`) when that one states none and they agree? Ordering only (substitutes.js standInOrder): a 26x32 tray
 * before a 19x31 one for a 26x32 line. False when the concept has no order axis, the shopper states no value, or the
 * candidate's names (its catalogue name and `candidateName`, the chain's) state none, another, or two.
 */
export function orderAxisMatch(product, candidate, candidateName = null, r = rules()) {
  const axes = (product?.conceptId && r.orderAxesByConcept?.get(product.conceptId)) || null;
  if (!axes) return false;
  return axes.every((axis) => {
    const own = orderValue(axis, product.name);
    const fromChains = orderValues(axis, product.names ?? []);
    const wanted = own ?? (fromChains.size === 1 ? [...fromChains][0] : null);
    if (!wanted) return false;
    const stated = orderValues(axis, [candidate?.name, candidateName]);
    return stated.size === 1 && stated.has(wanted);
  });
}

/** Whether another kind of this concept is another product by an owner ruling (rules.json variant.exactKinds). */
export const kindsAreExact = (conceptId, r = rules()) => !!(conceptId && r.exactKinds?.has(conceptId));

/** Ruling 5 (rules.json otherPurpose): do the two differ only by a stated purpose of the concept (or one side stating none)? */
function otherPurposeOnly(product, candidate, cNames, r) {
  const list = product.conceptId && r.otherPurpose?.get(product.conceptId);
  if (!list) return false;
  const conceptId = product.conceptId;
  const kindOf = (names) => { const k = new Set(names.map((n) => readVariant(n, r, conceptId).kind).filter(Boolean)); return k.size > 1 ? undefined : ([...k][0] ?? null); };
  const pk = kindOf([product.name]); const ck = kindOf(cNames);
  if (pk === undefined || ck === undefined || pk === ck) return false;
  const purposeOrNone = (k) => k === null || list.has(String(k).replace(/^kind:/, ''));
  if (!purposeOrNone(pk) || !purposeOrNone(ck)) return false;
  const rest = (names) => [...new Set(names.flatMap((n) => variantSignature(n, r, conceptId)).filter((w) => !w.startsWith('kind:')))].sort().join('|');
  return rest([product.name]) === rest(cNames);
}

/** The level one name states on a scale ({ id, stated: true }), else the one its `_default` words give ({ id, stated:
 * false }); null when it gives none or two. An `_axis` scale reads its axis's first value in rule order. */
function scaleReadingOf(axis, name) {
  const text = normalizeText(name);
  const hits = (groups) => groups.filter((v) => v.res.some((re) => re.test(text))).map((v) => v.id);
  const stated = axis.firstMatch ? hits(axis.values).slice(0, 1) : hits(axis.values);
  if (stated.length) return stated.length === 1 ? { id: stated[0], stated: true } : null;
  const byDefault = hits(axis.defaults);
  return byDefault.length === 1 ? { id: byDefault[0], stated: false } : null;
}

/**
 * The level a product's names state on each scale of its concept (rules.json `variant.scales`, 3.12.2026): { axisId:
 * index in `_order` | null }. Every name is read (the catalogue name and the chains'); null when none states a level or
 * they disagree. Ordering only, never a refusal: the caller ranks a stand-in by |shopper level - candidate level|, the
 * same level first, an unknown one after every known one. {} for a concept with no scale.
 */
export function scaleLevels(names, conceptId, r = rules()) {
  const out = {};
  for (const [id, d] of Object.entries(scaleDetail(names, conceptId, r))) out[id] = d.level;
  return out;
}

/**
 * scaleLevels with where each level came from (3.12.2026, main on ruling 7 and Naor's 3.12 ruling on the closest
 * list): { axisId: { level: index | null, stated: boolean } }. `stated` is false when no name states a level and the
 * level comes from `_default` (a Riesling that says nothing ranks as semi-dry): an ordering hint only - it never makes an
 * unknown a match and never removes the "not written" caveat. A level any name states wins over defaults; stated names
 * that disagree give { level: null, stated: false }.
 */
export function scaleDetail(names, conceptId, r = rules()) {
  const axes = (conceptId && r.scalesByConcept?.get(conceptId)) || [];
  const out = {};
  for (const axis of axes) {
    const readings = (names ?? []).filter(Boolean).map((n) => scaleReadingOf(axis, n)).filter(Boolean);
    const stated = new Set(readings.filter((x) => x.stated).map((x) => x.id));
    const defaulted = new Set(readings.filter((x) => !x.stated).map((x) => x.id));
    if (stated.size) out[axis.id] = { level: stated.size === 1 ? axis.order.indexOf([...stated][0]) : null, stated: stated.size === 1 };
    else out[axis.id] = { level: defaulted.size === 1 ? axis.order.indexOf([...defaulted][0]) : null, stated: false };
  }
  return out;
}

/**
 * The measure a name states for its concept's `nearest` rule (rules.json): a cup's volume in millilitres from
 * "9oz", "10 אונז" or '236 סמ"ק'. Null when the concept has no such rule or the name states nothing (or only a
 * number above an entry's `max`).
 */
export function statedMeasure(name, conceptId, r = rules()) {
  const patterns = conceptId && r.nearestByConcept?.get(conceptId);
  if (!patterns) return null;
  const text = normalizeText(name);
  for (const { re, factor, max = Infinity } of patterns) {
    const value = Number(re.exec(text)?.[1]);
    // 27.11.2026 (review of r2-en-kind-leftovers): "כוסות קרטון 506 OZ" is fifty 6 oz cups, not one of 14,962 ml -
    // a number above the entry's `max` is not read, and the next entry (or the size) answers
    if (value > 0 && value <= max) return value * factor;
  }
  return null;
}

/**
 * How far a candidate's stated measure is from the shopper's, as |ln ratio| (half and double alike; 0 = the
 * same), or null when either side states none. `candidateNames` are read in order - the catalogue name, then
 * the chain's own. Only ever a last tie-break between candidates level on price (audit ruling 539: at one
 * price a 9 oz cup answers a 10 oz line before an 8 oz one). It never admits or refuses a candidate.
 */
export function measureGap(productName, candidateNames, conceptId, r = rules()) {
  const mine = statedMeasure(productName, conceptId, r);
  if (mine === null) return null;
  for (const name of candidateNames) {
    const theirs = name ? statedMeasure(name, conceptId, r) : null;
    if (theirs !== null) return Math.abs(Math.log(theirs / mine));
  }
  return null;
}

/**
 * The measure of one piece of `owner` in a concept with a `nearest` rule (a cup's volume, in the rule's unit): the
 * first a name states (statedMeasure), else its own size when that is a volume - in such a concept a millilitre
 * size is the size of one cup, not of the pack (see compatible). Null when neither says.
 */
function pieceMeasure(owner, names, r, conceptId = owner.conceptId) {
  for (const name of names) {
    const m = name ? statedMeasure(name, conceptId ?? null, r) : null;
    if (m !== null) return m;
  }
  return owner.size?.unit === 'ml' && owner.size.value > 0 ? owner.size.value : null;
}

/** Orders two measureGap results: the nearer first, a candidate that states no measure after one that does. */
export function compareMeasureGap(ga, gb) {
  if ((ga === null) !== (gb === null)) return ga === null ? 1 : -1;
  return ga === null || Math.abs(ga - gb) < 1e-9 ? 0 : ga - gb;
}

/**
 * How big one piece of the candidate is against one of the shopper's, in a concept with a `nearest` rule: the
 * candidate's piece measure over the shopper's (pieceMeasure: the first a name states, else a millilitre size,
 * which in such a concept is the volume of one cup). Null when the concept has no such rule or either side states
 * none. `product` is { name, size }, `candidateNames` the catalogue name then the chain's own.
 *
 * 27.11.2026 (receipt audit 1051, r2-en-kind-leftovers): the callers rank a missing line's cups whose piece is
 * outside the size tolerance of the shopper's (pieceOutside) after every cup inside it, before price - a 118 ml
 * cup at 5.00 is not the cheaper 10 oz cup, it is another cup. Inside the tolerance the order is price, and
 * measureGap stays the last tie-break (ruling 539). It never admits or refuses a candidate: compatible() does.
 */
export function pieceMeasureRatio(product, candidateNames, candidateSize, conceptId, r = rules()) {
  if (!conceptId || !r.nearestByConcept?.has(conceptId)) return null;
  // (the shopper's chain names too, when the caller passes them: withChainNames / shopperArgs, 29.11.2026)
  const mine = pieceMeasure({ size: product?.size ?? null }, [product?.name, ...(product?.names ?? [])], r, conceptId);
  const theirs = pieceMeasure({ size: candidateSize ?? null }, candidateNames ?? [], r, conceptId);
  return mine && theirs ? theirs / mine : null;
}

/** A piece measure ratio (pieceMeasureRatio) outside the size tolerance (rules.json sizeTolerance, ±25%): false when
 * either side states none. */
export function pieceOutside(ratio, tolerance = 0.25) {
  if (!(ratio > 0)) return false;
  return ratio < 1 - tolerance - 1e-9 || ratio > 1 + tolerance + 1e-9;
}

/**
 * One brand written in two alphabets? 27.11.2026 (receipt audit 749-753, r2-en-kind-leftovers): one chain files a
 * Sprite Zero under "Sprite" and the next under "ספרייט", a Coca-Cola under "Coca-Cola" and "קוקה קולה", so
 * sameBrand said two makers and ruling 6 ranked the same maker's bottle with every other brand's (a cheaper
 * lemon-lime Zero of another maker led). True when the two brands are stated, one is written in Latin letters and
 * the other in Hebrew, and one side's names state the other side's brand as a whole phrase (normalizeText; a
 * filler or a brand under three letters names nothing). Two Hebrew brands are never joined this way: a brand
 * field that is a product word ("אל סבון", "חמה") is in every name of its shelf. Only ever an order (the
 * shopper's brand first), never an admission.
 *
 * 27.11.2026 (review of r2-en-kind-leftovers): the same failure crossed alphabets - a Hebrew brand field that is
 * a product word is in the Latin side's names too ("דאו" in AXE's and Nivea's deodorants, "פתי בר" in Oylum's
 * biscuits, "גלי" in ROSHEN's jellies, "דובונים" in Haribo's, "אסקימו", "שמיר", "קראנצ'", "טאצ"), and 319
 * brand pairs of the 19.11 catalogue were joined, the false ones ranking another maker in ruling 6's same-brand
 * tier. So the two brands must also be one word in two alphabets (soundAlike: the same consonants, read the
 * way Hebrew writes a Latin brand - Sprite / ספרייט, Haribo / הריבו, Coca-Cola / קוקה קולה). A maker's name
 * against its product line's (BEIERSDORF / ניוואה, P&G / ג'ילט) is not joined either: it stays an order between
 * two brands, which is the conservative side.
 */
export function sameBrandOtherScript(a, aNames, b, bNames) {
  const [x, y] = [normalizeText(String(a ?? '')), normalizeText(String(b ?? ''))];
  const latin = (t) => /[a-z]/.test(t) && !/[א-ת]/.test(t);
  const hebrew = (t) => /[א-ת]/.test(t) && !/[a-z]/.test(t);
  if (!((latin(x) && hebrew(y)) || (hebrew(x) && latin(y)))) return false;
  if (!(latin(x) ? soundAlike(x, y) : soundAlike(y, x))) return false;
  return brandNamed(x, bNames) || brandNamed(y, aNames);
}

const collapseRuns = (s) => s.replace(/(.)\1+/g, '$1');
/** The consonants of a Latin word as Hebrew writes them (vowels, h and y unwritten; v/w either unwritten or ב;
 * ch either צ' or ש): every reading, one letter per sound - b g d z k t l m n s p r and C for צ. */
function latinSkeletons(word) {
  const s = word.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '')
    .replace(/sch/g, 's').replace(/ch|t[sz]/g, 'C').replace(/ph/g, 'p').replace(/th/g, 't').replace(/sh/g, 's').replace(/ck/g, 'k')
    .replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k').replace(/x/g, 'ks').replace(/q/g, 'k').replace(/f/g, 'p').replace(/j/g, 'g')
    .replace(/[aeiouyh]/g, '');
  return [s.replace(/[vw]/g, ''), s.replace(/[vw]/g, 'b')].flatMap((t) => [t, t.replace(/C/g, 's')]).map(collapseRuns);
}
const HEBREW_SOUND = { ב: 'b', ג: 'g', ד: 'd', ז: 'z', ח: 'k', ט: 't', ת: 't', כ: 'k', ך: 'k', ק: 'k', ל: 'l', מ: 'm', ם: 'm', נ: 'n', ן: 'n', ס: 's', ש: 's', פ: 'p', ף: 'p', צ: 'C', ץ: 'C', ר: 'r' };
/** The consonants of a Hebrew word in the same letters (א ה ו י ע unwritten, a double ו either unwritten or ב;
 * צ' ג' ז' as their sounds). */
function hebrewSkeletons(word) {
  const s = word.replace(/[׳`"״]/g, "'").replace(/[^א-ת']/g, '').replace(/[צץ]'/g, 'C').replace(/[גז]'/g, 'g').replace(/'/g, '');
  const read = (t) => collapseRuns([...t].map((c) => (c === 'C' || c === 'g' ? c : HEBREW_SOUND[c] ?? '')).join(''));
  return [read(s), read(s.replace(/וו/g, 'ב'))];
}
function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
/**
 * Is the Latin brand the Hebrew one written in Latin letters (sameBrandOtherScript)? The two consonant readings
 * (latinSkeletons, hebrewSkeletons) agree, exactly or, from three consonants up, but for one. One side may be
 * read whole and the other by one of its words ("Lindt Lindor" / "לינדור", "Solo Soft" / "סופט"), never both by
 * a word, so two brands that only share a word ("Premium X" / "פרמיום Y") stay two.
 */
export function soundAlike(latinBrand, hebrewBrand) {
  const parts = (t, re) => String(t ?? '').split(/[\s\-–]+/).filter((w) => re.test(w));
  const lw = parts(latinBrand, /[a-z]{2,}/i), hw = parts(hebrewBrand, /[א-ת]{2,}/);
  const sk = (list, f) => [...new Set(list.flatMap(f))].filter(Boolean);
  const [lWhole, hWhole] = [sk([lw.join('')], latinSkeletons), sk([hw.join(' ')], hebrewSkeletons)];
  const [lWord, hWord] = [sk(lw, latinSkeletons), sk(hw, hebrewSkeletons)];
  const agree = (as, bs) => as.some((p) => bs.some((q) => p === q || (Math.min(p.length, q.length) >= 3 && editDistance(p, q) <= 1)));
  return agree(lWhole, hWhole) || agree(lWhole, hWord) || agree(lWord, hWhole);
}

function brandNamed(brand, names) {
  const b = normalizeText(String(brand ?? ''));
  if (b.length < 3 || BRAND_FILLER.test(b)) return false;
  const re = new RegExp(`(?<![א-תa-z0-9])${escapeRe(b)}(?![א-תa-z0-9])`, 'u');
  return (names ?? []).some((n) => !!n && re.test(normalizeText(n)));
}

/** A multipack (count > 1) is a different purchase from a single pack of the same total weight: 10×25g lunchbox
 * bags are not a 200g family bag. Both sizes known and only one a multipack -> not a substitute.
 *
 * One exception, in a concept counted in pieces (`sizeUnit: 'unit'`; 22.11, receipt audit): a count that is the
 * inner units of one retail pack is the size itself, already compared by the size rule, and no multipack. That
 * is a count beside a weight or a volume ("20 × 2.25 גרם" tea bags against a box the catalogue sizes "40 גרם",
 * six 75 g rolls against a 450 g bag, cups sized by their volume against "50 יח'"). Two piece counts keep the
 * rule: one toothbrush against a pack of two, one sponge against a pack of three, one box against "2 × 100",
 * are a single against a multipack and refused on 'pack' as they always were - what a pack of two costs for a
 * line of one, or for a quantity of two, is the price ruling's to say. */
const isMultipack = (size) => (size?.count ?? 1) > 1;
function packMismatch(a, b, sizeUnit) {
  if (!a || !b || isMultipack(a) === isMultipack(b)) return false;
  return sizeUnit !== 'unit' || (a.unit === 'unit' && b.unit === 'unit');
}

/**
 * The piece count the shopper's own names state ("כוס שתיה חמה 400 מ"ל (36 יח')", "כוסות קרטון 50 יח"), or null.
 * Read only where the catalogue sized a piece-counted product by a weight or a volume, so the count is not in
 * `size`: before calling the count unknown, compatible() takes the one the name gives - for a missing line only,
 * a cheaper-offer claim is never built on a count read from a name. Only a number followed by the word for
 * pieces counts - "1X12", "2*150" and the like are left to the size parser.
 */
const PIECES_RE = /(?<![0-9.,x*])([0-9]{1,4}) ?(?:יחידות|יחידה|יח)(?![א-ת])/;
function statedPieces(product) {
  for (const name of [product.name, ...(product.names ?? [])]) {
    const m = name ? normalizeText(name).match(PIECES_RE) : null;
    const n = m ? Number(m[1]) : 0;
    if (n >= 1) return n;
  }
  return null;
}

/**
 * The pack count a piece-measured product's names state (rules.json `nearest`, today disposable cups), or null.
 * 27.11.2026 (receipt audit 896, 1053, 1055, 1223; r3-en-cups-per-piece): the catalogue sized "כוסות קרטון 50
 * 10O" by the volume one chain's name gives ("כוסות נייר 300 מ"ל"), so its size is one cup and its count was
 * unknown - and a 300 ml size against the shopper's 50 cups was refused on 'size'. The count is read, in order:
 *   - a number beside the word for pieces in any of the names ("50 יח", statedPieces' pattern);
 *   - else a bare number - digits alone, no letter, unit, "x" or "*" touching them - once every stated measure
 *     (the `nearest` patterns: "10 OZ", "300 מ"ל") is taken out of the name, that is not itself the piece
 *     measure in any of the rule's units (within the size tolerance): "50" in "כוסות קרטון 50 10O" against a 300 ml
 *     cup. Read only when the piece measure is known (a bare number is then told from it), and only when a name
 *     has exactly one such number (two are ambiguous, and nothing is invented).
 * 27.11.2026 (review of r3-en-cups-per-piece): a number glued to the concept's piece word (rules.json
 * `nearestPieces`: "100כוסות", "50כוס") is a stated count too; a bare number is never read as a count of 1 (a
 * chain name cut short, "כוס 180 ספלאש ארוז 1" for the 100-pack); and every name is read, in no order - two
 * names that state different counts give no count, so the result never hangs on which name comes first.
 */
const BARE_NUMBER_RE = /(?<![\p{L}\d.,*/])(\d{1,4})(?![\p{L}\d.,*/%])/gu;
function statedCount(names, measure, conceptId, r, tolerance) {
  const patterns = conceptId ? r.nearestByConcept?.get(conceptId) : null;
  const glued = conceptId ? r.pieceWordsByConcept?.get(conceptId) : null;
  const factors = patterns ? [...new Set([1, ...patterns.map((p) => p.factor)])] : [1];
  const isMeasure = (n) => factors.some((f) => Math.abs((n * f) / measure - 1) <= tolerance + 1e-9);
  // what one name states: beside יח, else glued to the piece word, else its one bare number (never a bare 1)
  const fromName = (name) => {
    const text = normalizeText(name);
    const m = text.match(PIECES_RE);
    if (m && Number(m[1]) >= 1) return Number(m[1]);
    const g = glued ? text.match(glued) : null;
    if (g && Number(g[1]) >= 1) return Number(g[1]);
    if (!patterns || !(measure > 0)) return null;
    let rest = text;
    for (const { re } of patterns) rest = rest.replace(new RegExp(re.source, 'giu'), ' ');
    const found = [...rest.matchAll(BARE_NUMBER_RE)].map((x) => Number(x[1])).filter((n) => n >= 1 && !isMeasure(n));
    return found.length === 1 && found[0] > 1 ? found[0] : null;
  };
  // every name is read, in no order: two names that state different counts state none - but a count that ENDS a
  // name is a name cut short when another name's count starts with its digits and is longer (29.11.2026, receipt
  // audit 892 / X322: osherad cuts its names at 20 characters, "כוסות נייר 240 מ"ל 5" for victory's "(50)"), so it is
  // left out; any other two counts still give none
  const read = names.filter(Boolean).map((name) => ({ name, n: fromName(name) })).filter((x) => x.n !== null);
  const cut = (x) => {
    const digits = String(x.n);
    if (!new RegExp(`(?<![\\d])${digits}\\s*$`, 'u').test(normalizeText(x.name))) return false;
    return read.some((y) => y !== x && String(y.n).length > digits.length && String(y.n).startsWith(digits));
  };
  const counts = new Set(read.filter((x) => !cut(x)).map((x) => x.n));
  return counts.size === 1 ? [...counts][0] : null;
}

/**
 * Both sides of a piece-measured line as counts (statedCount), or null: only when each side's count is known - its
 * size when that is a count, else what its names state - and at least one was read from the names (otherwise the
 * sizes already say it). The candidate's names are its catalogue name, the chain's and (`candidate.names`, the
 * callers add them in such a concept) every chain's name of its barcode. A candidate whose count stays unknown is
 * left to its own size, so against a known count it is refused as before (X534: unknown passes on the shopper's
 * side only).
 */
function pieceCounts(product, candidate, candidateName, r) {
  const conceptId = product.conceptId ?? candidate.conceptId ?? null;
  const asCount = (n) => ({ value: 1, unit: 'unit', count: n });
  const side = (owner, names, measureNames) => {
    // a count beside the weight ("2 × 150") is compared as counts and the names are not read over it (Naor 2.10)
    if (owner.size?.unit === 'unit' || owner.size?.count > 1) return { size: owner.size, read: false };
    const n = statedCount(names, pieceMeasure(owner, measureNames, r, conceptId), conceptId, r, r.sizeTolerance);
    return n ? { size: asCount(n), read: true } : null;
  };
  const shopperNames = [product.name, ...(product.names ?? [])];
  const mine = side(product, shopperNames, shopperNames);
  // (29.11.2026, receipt audit 891/897: the cup's volume is read from every name of the barcode too - carrefour's
  // 'כוסות 8BOZ לשתייה חמ' states none, hazihinam's 'כוסות נייר 240 מ"ל' does)
  const candidateNames = [candidate.name, candidateName, ...(candidate.names ?? [])];
  const theirs = mine && side(candidate, candidateNames, candidateNames);
  return mine && theirs && (mine.read || theirs.read) ? { shopper: mine.size, candidate: theirs.size } : null;
}

/**
 * A piece-measured candidate (rules.json `nearest`: a disposable cup) whose pack count is unknown - its size is no
 * count (null, or the volume of one cup) and its names state none (statedCount over the catalogue name, the chain's and
 * every chain's name of its barcode) - while one cup of it is a stated measure inside the size tolerance of the
 * shopper's (pieceMeasure on both sides; neither may be unknown). 29.11.2026 (receipt audit 741/894/901): compatible()
 * offers such a cup for a missing line as 'size-unconfirmed' + `confirmOnly` instead of refusing it on 'size' - only in
 * a concept rules.json `nearestUnknownCount.concepts` lists (empty as shipped: refuted 538 keeps the 2.10 refusal until
 * the owner decides).
 */
function unknownCountCup(product, candidate, candidateName, r) {
  const conceptId = product.conceptId ?? candidate.conceptId ?? null;
  if (!conceptId || !r.nearestByConcept?.has(conceptId) || !r.unknownCountConcepts?.has(conceptId)) return false;
  if (candidate.isWeighted || candidate.size?.unit === 'unit' || candidate.size?.count > 1) return false;
  const mine = pieceMeasure(product, [product.name, ...(product.names ?? [])], r, conceptId);
  const theirs = pieceMeasure(candidate, [candidate.name, candidateName, ...(candidate.names ?? [])], r, conceptId);
  if (!mine || !theirs || pieceOutside(theirs / mine, r.sizeTolerance)) return false;
  return statedCount([candidate.name, candidateName, ...(candidate.names ?? [])], theirs, conceptId, r, r.sizeTolerance) === null;
}

/** "1 יח'": one piece, the least a size can say. */
const isSinglePiece = (size) => !!size && size.unit === 'unit' && size.value === 1 && (size.count ?? 1) === 1 && !(size.perPack > 1);

/**
 * The physical-form groups a name carries. `strip` (optional) is the product's brand and manufacturer: neither is
 * ever a product word, so they leave the name first - whole phrase only ("גוש חלב" is Tnuva's brand, not a block
 * of cheese: read as one, the sliced pack was [block, sliced] and refused every other sliced pack; 22.11). A
 * brand that is one word and itself a form word ("טרי") stays: the two cannot be told apart.
 */
export function formSignature(name, r = rules(), strip = null) {
  let text = normalizeText(name);
  for (const raw of strip ?? []) {
    const b = normalizeText(raw);
    if (b.length < 2 || BRAND_FILLER.test(b) || !text.includes(b)) continue;
    if (!b.includes(' ') && matchedGroups(b, r.form).length) continue;
    text = text.replace(phraseRe(b), ' ').replace(/\s+/g, ' ').trim();
  }
  return matchedGroups(text, r.form);
}
/**
 * The diets a name states. With a `conceptId`, also the words that state a diet only inside that concept
 * (diet._inConcept, 3.12.2026: a bare "נטול" on coffee is decaf, "קפסולות אספרסו נטול" at yochananof), and
 * without the labels that are no variant in that concept (diet._notADiet) unless `notADiet` is false (the
 * catalogue's attrs.diet keeps every label the name says).
 */
export function dietSignature(name, r = rules(), conceptId = null, { notADiet = true } = {}) {
  const text = normalizeText(name);
  const all = matchedGroups(text, r.diet);
  for (const [id, res] of (conceptId ? r.dietInConcept?.get(conceptId) : null) ?? []) {
    if (!all.includes(id) && res.some((re) => re.test(text))) all.push(id);
  }
  const skip = conceptId && notADiet ? r.dietNotADiet?.get(conceptId) : null;
  return skip ? all.filter((id) => !skip.has(id)) : all;
}
export const requiredSignature = (name, r = rules()) => matchedGroups(normalizeText(name), r.required);

/** The first percentage a name states ("3%", "5 %", "0.5%"), or null. Fat and alcohol are identity. */
export function percentOf(name) {
  const m = normalizeText(name).match(/(\d+(?:[.,]\d+)?) ?%/);
  return m ? Number(m[1].replace(',', '.')) : null;
}

/** The percent a product states: its first name that states one, else the percent its concept stands for
 * (rules.json `percent.concepts`, a concept split by fat - ruling 10), else null (unknown). */
export function statedPercent(names, conceptId, r = rules()) {
  for (const n of names) {
    const v = n ? percentOf(n) : null;
    if (v !== null) return v;
  }
  return (conceptId && r.percentConcepts?.get(conceptId)) ?? null;
}

const sameSet = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const superset = (a, b) => b.every((x) => a.includes(x));

/**
 * Same unit, total (value * count) within ±pct of one another. Either side missing -> false.
 *
 * One exception (Naor, 2.10): a bare count against a measured pack compares the counts. "תה ירוק נענע 50 יחיד"
 * ({unit x50}) and "25 שק*1.5גר" ({1.5 g x25}) are both boxes of tea bags, and the unit test alone said they
 * could never be compared. Only for a real pack (both counts above one): a single "1 יח" says nothing about
 * how much is in it.
 */
export function sizeWithin(a, b, pct) {
  const ratio = sizeRatio(a, b);
  if (ratio === null) return false;
  const eps = 1e-9;
  return ratio >= 1 - pct - eps && ratio <= 1 + pct + eps;
}

/** The pieces of a pack of packs ("5 × 100 יח'": `{ value: 1, unit: 'unit', count: 5, perPack: 100 }`, the shape
 * src/catalog/size.js gives a count of packs since 22.11), or null for any other size. */
const piecesOf = (size) => {
  const pieces = size?.unit === 'unit' && size.perPack > 1 ? (size.count ?? 1) * size.perPack : null;
  return Number.isFinite(pieces) && pieces > 0 ? pieces : null;
};

/**
 * How much of `a` one `b` is: total(b) / total(a) under the same comparison sizeWithin makes (same unit, or a
 * count against a measured pack of more than one). `null` when the two cannot be compared at all - a missing
 * side, different units, a single unit against a measured pack - which is a different answer from "far off".
 *
 * A pack of packs counted in pieces (22.11, `perPack`): two of them compare their pieces, so "5 × 100" against
 * "5 × 70" is 0.7 and not 1. Against a bare count the bare number is either packs ("חמישייה") or pieces
 * ("500 יח'") - the names do not say which - so it is read the way that brings the two nearer: 5 against
 * "5 × 100" is the same five packs, 500 against it the same 500 pieces, and 72 wipes against "4 × 64" is 256
 * against 72, not 4 against 72.
 */
export function sizeRatio(a, b) {
  if (!a || !b) return null;
  if (a.unit !== b.unit) {
    if (a.unit !== 'unit' && b.unit !== 'unit') return null;
    // A pack of packs counted in pieces against a measured pack (27.11.2026, receipt audit 424): the measured pack's
    // count is packs ("4 × 250 גרם" wipes) or pieces ("20 × 2.25 גרם" tea bags) and the sizes do not say which - 8 x 60
    // wipes against four 250 g packs is not 4 against 480. Two measure kinds: no ratio, so the candidate is
    // 'size-unconfirmed' and ranked by line price (compatible, packRatio), never refused as far off nor credited a size.
    if (piecesOf(a) || piecesOf(b)) return null;
    const [ca, cb] = [a.count ?? 1, b.count ?? 1];
    if (!(ca > 1 && cb > 1)) return null;
    return cb / ca;
  }
  if (typeof a.value !== 'number' || typeof b.value !== 'number') return null;
  const [piecesA, piecesB] = [piecesOf(a), piecesOf(b)];
  if (piecesA && piecesB) return piecesB / piecesA;
  if (piecesA || piecesB) {
    const [packs, bare] = piecesA ? [a, b] : [b, a];
    const count = bare.value * (bare.count ?? 1);
    if (!Number.isFinite(count) || count <= 0) return null;
    // packs-of-packs / bare count, under each reading of the bare number; the one nearer 1 is taken.
    const [asPacks, asPieces] = [(packs.count ?? 1) / count, piecesOf(packs) / count];
    const nearer = Math.abs(Math.log(asPacks)) <= Math.abs(Math.log(asPieces)) ? asPacks : asPieces;
    return piecesA ? 1 / nearer : nearer;
  }
  const totalA = a.value * (a.count ?? 1);
  const totalB = b.value * (b.count ?? 1);
  if (!Number.isFinite(totalA) || !Number.isFinite(totalB) || totalA <= 0 || totalB <= 0) return null;
  return totalB / totalA;
}

/**
 * A candidate whose size is a bare count ("2 יח'", no pieces per pack) against a shopper's pack of a measure ("2 × 7.5
 * מטר", "2 × 150 גרם") that sizeRatio compares by the counts (28.11.2026, receipt audit 127): the count may match, the
 * measure is unknown on the candidate's side. compatible() gives it 'size-unconfirmed' in a concept measured in grams,
 * millilitres or metres; the callers rank such an entry after every measured one (no per-unit price).
 */
export function countOnlyMeasure(shopperSize, candidateSize) {
  return !!shopperSize && !!candidateSize && shopperSize.unit !== 'unit' && candidateSize.unit === 'unit'
    && piecesOf(candidateSize) === null && sizeRatio(shopperSize, candidateSize) !== null;
}

/**
 * The widest a known size may differ and still be offered for a line the chain cannot fill (Naor, 11.10, on
 * "מגבות נייר קשת 16 יח": the chain sells 8-roll packs, show them as "גודל שונה"). Up to three times, or a third:
 * a 16-pack against 8 or 6 rolls is the same shelf, a 2-litre tub against 100 ml is not.
 */
export const OTHER_SIZE_SPAN = 3;
/** The concept size units that measure (countOnlyMeasure): a count is no measure there. */
const MEASURED_UNITS = new Set(['g', 'ml', 'm']);

/**
 * How many of the shopper's own packs one accepted candidate is - what a missing line's ranking divides the
 * candidate's line price by (Naor, 14.10: price per gram / millilitre / piece; the two engines'
 * `packEquivalentPrice`). Not for two weighed products (both are priced by the kilo; the callers take the line
 * price as it is). Null when there is no measure to rank by:
 *   - the shopper's own size is unknown: there is no pack of theirs to measure against (see ownMeasurePrices);
 *   - both sizes are known and cannot be compared (a head of lettuce against a 250 g box).
 * A candidate with NO size that the rules accepted counts as one pack for one (22.11, receipt audit). The rules
 * accept one only where a pack is taken as it comes - a concept with no size unit (a bunch of coriander, a
 * head of lettuce), or a single piece in a concept counted in pieces - and there it is offered one for one, so
 * that is what it costs per pack. Ranked after every measured candidate, as it was, a 3.90 head of lettuce sat
 * behind a 7.90 one whose chain happened to publish "1 יח'".
 */
export function packRatio(productSize, candidateSize) {
  if (!productSize) return null;
  if (!candidateSize) return 1;
  const ratio = sizeRatio(productSize, candidateSize);
  return ratio && ratio > 0 ? ratio : null;
}

/**
 * The form of sale of one side of a comparison (ruling 8, Naor 22.11.2026, "כן, כולן"), in a department of rules.json
 * `formOfSale` (produce): 'pack' - sold by the unit (a 460 g box of cherry tomatoes); 'packed' - weighed, but a
 * packed bag or tray sold by the kilo (its names say ארוז / מארז / ברשת ...); 'loose' - weighed and loose. A weighed
 * name that states no packing is loose: that is how a chain names its loose row ("תפוז"). Null outside those
 * departments, or with no `formOfSale` block: there the form of sale is `isWeighted` alone, as before.
 *
 * @param {{ category?: string, isWeighted?: boolean }} side
 * @param {string[]} names  every name of that side (normalized here)
 */
export function saleForm(side, names, r = rules()) {
  if (!r.formOfSale?.departments.has(side?.category)) return null;
  if (!side.isWeighted) return 'pack';
  const texts = names.filter(Boolean).map((n) => normalizeText(n));
  if (texts.some((t) => r.formOfSale.loose.some((re) => re.test(t)))) return 'loose';
  return texts.some((t) => r.formOfSale.packed.some((re) => re.test(t))) ? 'packed' : 'loose';
}

/**
 * Owner ruling 20 (Naor 30.11.2026): may this packed tray answer this counter-weighed line? The shopper's product is
 * weighed, the candidate is sold by the unit, both of one department of rules.json `formOfSale.trays` (meat and poultry),
 * and the shopper's concept is one of its `concepts` (meat and poultry, never fish). The caller holds it to a line the chain cannot
 * fill, inside the concept, and a tray of known weight. Produce keeps ruling 8 (`formOfSale.departments`); nuts and
 * seeds are in no such department (ruling 16).
 */
export function traysStandIn(product, candidate, r = rules()) {
  const t = r.trays;
  if (!t || !product?.isWeighted || candidate?.isWeighted) return false;
  if (!t.departments.has(product.category) || candidate.category !== product.category) return false;
  const id = product.conceptId ?? candidate.conceptId ?? '';
  if (id && t.allConceptsIn?.has(product.category)) return true;
  return !!id && t.concepts.some((c) => id === c || id.startsWith(`${c}-`));
}

/**
 * Owner ruling 16 as amended (Naor 1.12.2026): may this packed bag answer this weighed nut / seed / dried-fruit line?
 * The shopper's product is weighed, the candidate is sold by the unit, both of one department of rules.json
 * `formOfSale.bags`. Only a fallback: the caller holds it to a line the chain cannot fill, inside the concept, a bag of
 * known weight, and evaluateSubstitutes drops it when the chain has an accepted weighed stand-in. One direction only
 * (a packed line against a weighed row is not ruled).
 */
export function bagsStandIn(product, candidate, r = rules()) {
  const b = r.bags;
  if (!b || !product?.isWeighted || candidate?.isWeighted) return false;
  return b.departments.has(product.category) && candidate.category === product.category;
}

/**
 * Owner ruling of 1.12.2026 (Naor, the Victory salmon case: "כן, להציע"): may this weighed row answer this packed meat,
 * poultry or fish line? The shopper's product is sold by the unit, the candidate is weighed, both of one department of
 * rules.json `formOfSale.weighedForPacked`. Only a fallback: the caller holds it to a line the chain cannot fill, inside
 * the concept (fresh and frozen are separate concepts), a shopper's pack of known weight, and evaluateSubstitutes drops
 * it when the chain has an accepted packed stand-in.
 */
export function weighedForPackedStandIn(product, candidate, r = rules()) {
  const w = r.weighedForPacked;
  if (!w || product?.isWeighted || !candidate?.isWeighted) return false;
  return w.departments.has(product.category) && candidate.category === product.category;
}

/**
 * Owner ruling of 2.12.2026 (Naor: a packed single head is "אותו מוצר" as the loose one): are these two rows sold by the
 * unit both one head of a rules.json `formOfSale.singlePiece` concept - no weight or volume stated, no count above one,
 * no `notSingle` word in their names? Then a bag against a loose head is no other form of sale, either way round.
 */
function singlePieceSameForm(product, pNames, candidate, cNames, r) {
  const sp = r.singlePiece;
  if (!sp || !sp.concepts.has(product.conceptId) || candidate.conceptId !== product.conceptId) return false;
  const one = (size, names) => (!size || isSinglePiece(size))
    && !names.filter(Boolean).map((n) => normalizeText(n)).some((t) => sp.notSingle.some((re) => re.test(t)));
  return one(product.size, pNames) && one(candidate.size, cNames);
}

/** Heads in one row of produce sold by the piece: its size's pieces, else 2 for a pair word in its own names, else 1. */
function headsOf(side, names) {
  const size = side?.size;
  if (size?.unit === 'unit') return (size.value || 1) * (size.count ?? 1) * (size.perPack ?? 1);
  return names.filter(Boolean).some((n) => /(?<![א-ת])(צמד|זוג)/u.test(normalizeText(n))) ? 2 : 1;
}

/** Does any of these names state a packed word of rules.json `formOfSale.packed` (a loose word wins: 'תפזורת')? */
function statesPacked(names, r) {
  const texts = names.filter(Boolean).map((n) => normalizeText(n));
  if (texts.some((t) => r.formOfSale.loose.some((re) => re.test(t)))) return false;
  return texts.some((t) => r.formOfSale.packed.some((re) => re.test(t)));
}

/** A size stated as a weight or a volume (g / ml), not a count or unknown. */
function measured(size) {
  return !!size && (size.unit === 'g' || size.unit === 'ml') && size.value > 0;
}

/** Grams in one pack of a size, or null when it is no weight (a count, a volume, unknown). */
export function gramsOf(size) {
  if (!size || size.unit !== 'g' || !(size.value > 0)) return null;
  const grams = size.value * (size.count ?? 1);
  return Number.isFinite(grams) && grams > 0 ? grams : null;
}

/**
 * A stand-in of the other form of sale (ruling 8), weighed against packed, measured per kilo: what its line would
 * cost for exactly the shopper's quantity - `total` scaled by the grams the shopper needs over the grams the line
 * buys. A weighed side is 1000 g per unit of its quantity (kilos), a packed side its pack's grams. `packs` is the
 * candidate's quantity the line is priced for (whole packs, or kilos of a weighed row); null means `qty`. Null when
 * both sides are sold the same way, or a packed side states no weight - nothing to convert.
 */
export function weightEquivalent(product, candidate, total, packs, qty) {
  if (!!product?.isWeighted === !!candidate?.isWeighted || !(qty > 0) || !Number.isFinite(total)) return null;
  const mine = product.isWeighted ? 1000 : gramsOf(product.size);
  const theirs = candidate.isWeighted ? 1000 : gramsOf(candidate.size);
  if (!mine || !theirs) return null;
  const bought = (packs ?? qty) * theirs;
  return bought > 0 ? (total * qty * mine) / bought : null;
}

/**
 * How many packs of an other-size stand-in the shopper's quantity takes (ruling 2, Naor 22.11.2026, "כן, כולן"):
 * one product times whole packs, never a fraction of a pack, and never one pack priced against a need of
 * several. `ratio` is sizeRatio(shopper, candidate) - how many of the shopper's packs one candidate pack is.
 *
 * Whole packs cover the need: the smallest n with n x ratio >= qty (strict ceil; 26.11 review of the step - the
 * earlier reading "within sizeTolerance below the need" under-covered the shopper by up to 25%, e.g. two 1 L
 * shampoos answered by three 500 ml bottles). So 100 tealights take two 50-packs, two 18-egg packs take three
 * 12-packs, two 510 g pizzas take two 960 g pizzas (one would be 960 of 1,020 g), and 100 tealights in 40-packs
 * take three. The epsilon only absorbs float noise (3 x 1/3). Null qty or no ratio: the quantity as it is.
 */
export function wholePacks(ratio, qty) {
  if (!(Number.isFinite(qty) && qty > 0) || !(Number.isFinite(ratio) && ratio > 0)) return qty;
  return Math.max(1, Math.ceil(qty / ratio - 1e-9));
}

/**
 * The whole packs of `grams` each that cover a weighed amount of `kilos` (ruling 8's arithmetic with ruling 2: never a
 * fraction of a pack). A weighed amount off a receipt is never exact, so packs short of it by up to
 * rules.json `weighedShortfall.tolerance` of the amount cover it (main session 6.12.2026, QA R5: 0.202 kg of Parmesan
 * is one 200 g pack, not two at 50.60; 500 g for 0.51 kg). The line still shows the real amounts - the packs may weigh a
 * little less than asked. Never for counted units (wholePacks).
 */
export function packsForKilos(kilos, grams, r = rules()) {
  if (!(Number.isFinite(kilos) && kilos > 0) || !(Number.isFinite(grams) && grams > 0)) return null;
  const need = kilos * 1000;
  const n = Math.max(1, Math.ceil(need / grams - 1e-9));
  const fewer = n - 1;
  return fewer >= 1 && fewer * grams >= need * (1 - (r?.weighedShortfall ?? 0)) - 1e-9 ? fewer : n;
}

/**
 * The single-against-multipack exception of ruling 2 (22.11.2026): in a concept counted in pieces, a line the
 * chain cannot fill takes a pack of another piece count when whole packs of it give the shopper's pieces
 * EXACTLY (two single toothbrushes and one twin pack; one twin pack and two singles). The number of packs, or
 * null when they do not divide (one toothbrush against a twin pack, one sponge against three: still 'pack').
 */
function exactPacks(shopperSize, candidateSize, qty) {
  if (!(Number.isInteger(qty) && qty > 0)) return null;
  const pieces = (size) => piecesOf(size) ?? (size.value ?? 1) * (size.count ?? 1);
  const [mine, theirs] = [pieces(shopperSize) * qty, pieces(candidateSize)];
  if (!(Number.isInteger(mine) && Number.isInteger(theirs) && theirs > 0) || mine % theirs !== 0) return null;
  return mine / theirs;
}

/**
 * Ruling 2 (22.11.2026) in a measured concept (27.11.2026, receipt audit 559): whole packs of the candidate that give
 * the shopper's pieces exactly, when one piece of each is the same measure (2 x 125 ml against 125 ml, 125 ml against
 * 2 x 125 ml) - the number of packs, or null when the measure per piece differs, a count is unknown, or the packs do
 * not divide the shopper's pieces (one tube against a twin pack).
 */
function samePiecePacks(shopperSize, candidateSize, qty) {
  if (!(Number.isInteger(qty) && qty > 0) || !shopperSize || !candidateSize) return null;
  if (shopperSize.unit !== candidateSize.unit || shopperSize.unit === 'unit') return null;
  if (!(shopperSize.value > 0) || Math.abs(shopperSize.value - candidateSize.value) > 1e-9) return null;
  const [mine, theirs] = [(shopperSize.count ?? 1) * qty, candidateSize.count ?? 1];
  if (!(Number.isInteger(mine) && Number.isInteger(theirs) && theirs > 0) || mine % theirs !== 0) return null;
  return mine / theirs;
}

/**
 * The ranking measure when the SHOPPER's size is unknown (every candidate is 'size-unconfirmed', or the concept
 * has no size unit) and every candidate's is known (22.11, receipt audit): each candidate's line price per pack
 * of the cheapest line among them, i.e. the candidates' own price per gram / millilitre / piece - whatever the
 * shopper's pack was, 500 g at 6.90 is more pasta for the money than 400 g at 6.90. Before, such a list was
 * ordered by line price alone.
 *
 * Only among packs of one shelf: the cheapest line is the reference, and a candidate more than OTHER_SIZE_SPAN
 * times bigger or smaller than it gets no measure (null) - the callers rank it after the measured ones, by line
 * price. With no size of the shopper's own there is no size rule to hold a list together, and per measure alone
 * a 2.5 kg catering bag of chips at 35.50 led a 700 g bag at 14.90, and a bottle the data sizes at 16 litres
 * led everything. The span is the same one a known shopper size allows as 'other-size'.
 *
 * `entries` is `[{ size, total }]` (`size` null for a weighed or unsized candidate); returns the prices in the
 * same order (null for a candidate outside the span), or null - the callers then rank by line price as before -
 * when a candidate has no size or two of the sizes cannot be compared.
 */
export function ownMeasurePrices(entries) {
  if (entries.length < 2 || entries.some((e) => !e.size || !(e.total > 0))) return null;
  const reference = entries.reduce((best, e) => (e.total < best.total ? e : best));
  const prices = [];
  for (const e of entries) {
    const ratio = sizeRatio(reference.size, e.size);
    if (!(ratio > 0)) return null;
    prices.push(ratio > OTHER_SIZE_SPAN + 1e-9 || ratio < 1 / OTHER_SIZE_SPAN - 1e-9 ? null : e.total / ratio);
  }
  return prices;
}

/**
 * One key for the rows of a list that the shopper could not tell apart: the chain's own name, the size and the
 * line price. A chain often carries one bottle under two barcodes (an old and a new code of Coca-Cola Zero
 * 2 L, both "קוקה קולה זירו 2 ליט" at 9.20): two such rows took two of a list's five places and pushed the
 * shopper's own size out of it (22.11, receipt audit). Only ever used to keep one row of a list - the two
 * barcodes stay two products everywhere else. Null when the chain gives the row no name.
 *
 * Known limit: a chain that cuts its names short ("... 20 characters") can give two different products one
 * name; at the same size and the same line price they take one row here. The shopper reading the chain's own
 * names could not tell the two apart either, and a brand would not separate them (they are nearly always two
 * flavours of one brand), so nothing more is required of a twin.
 */
export function twinKey(storeName, size, lineTotal) {
  const name = normalizeText(storeName ?? '');
  if (!name) return null;
  const pack = size ? `${size.value}${size.unit}x${size.count ?? 1}x${size.perPack ?? 1}` : '-';
  return `${name}|${pack}|${Number(lineTotal).toFixed(2)}`;
}

/**
 * How many taste words a candidate's names share with the shopper's product's names (27.11.2026, receipt audit
 * 325): the flavours each side states (the vocabulary's words and the concept's own kind-words, canonical, the
 * brand and manufacturer stripped first), counted once. Used only to order the last-resort 'other-flavour'
 * stand-ins of a missing line - mint-lime soda before berry soda for a lemon-lime one - never to admit or
 * refuse anything. The shopper's tastes are its catalogue name's, or the chains' names' (`product.names`) when
 * that one states none.
 */
export function sharedTastes(product, candidate, candidateName = null, r = rules()) {
  const conceptId = product.conceptId ?? null;
  const tastes = (names, owner) => {
    const strip = [owner.brand, owner.manufacturer].filter(Boolean);
    const out = new Set();
    for (const n of names) {
      const v = readVariant(n, r, conceptId, strip);
      for (const w of [...v.flavours, ...v.identity]) out.add(w);
    }
    return out;
  };
  // The shopper's catalogue name speaks first; the chains' names only when it states no taste. One chain's long
  // name can state a base every candidate shares ("חטיף ביסקויט שוקולד חלב" for a Click bag: the chocolate of
  // every Click), and a base is no sign of the shopper's taste.
  let mine = tastes([product.name].filter(Boolean), product);
  if (!mine.size) mine = tastes(product.names ?? [], product);
  if (!mine.size) return 0;
  const theirs = tastes([candidate.name, candidateName].filter(Boolean), candidate);
  return [...theirs].filter((w) => mine.has(w)).length;
}

export function sameBrand(a, b) {
  // (a geresh or quote INSIDE a word is a spelling, not a word break, 27.11.2026 - receipt audit 1160: one chain files
  // Energy as "אנרג'י" and the next as "אנרגי", "בע\"מ" and "בעמ", "ד\"ר" and "דר"; read as a space the same maker
  // was "another brand" and its other flavour was refused)
  const norm = (s) => String(s ?? '').replace(/(?<=\p{L})["'״׳`](?=\p{L})/gu, '').replace(/["'״׳`.,\-]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  const [x, y] = [norm(a), norm(b)];
  return x.length >= 2 && !BRAND_FILLER.test(x) && x === y;
}

/**
 * Do the two products carry the same variant - kind, kind-words and flavours (docs/CONCEPTS.md §4)? Returns
 * 'same', 'assumed' (let through on the shopper's unknown scent, below), 'kind' (another kind of the concept, or
 * another value on one of its axes - a difference no softening may cross), 'kindword' (another of the concept's
 * own kind-words, variant.concepts), 'open' (the candidate's flavour was cut off and no name of it settles it -
 * unknown on the candidate's side) or false (another flavour of the vocabulary's words).
 *
 * The candidate is read strictly, from its catalogue name and the chain's own (`cNames`) together. The shopper's
 * product is read from its catalogue name and from every name the chains give it (`product.names`, 20.11): the
 * catalogue name of "ממרח השחר 500 גרם" names no flavour and a chain's "השחר ממרח שוקולד חלבי" does, and a
 * processed-cheese pack is "משולשים" only at the chain that says so.
 *
 * Unknown passes on the shopper's side only (20.11). For a line the chain cannot fill, a shopper's product whose
 * names state no scent at all accepts a candidate's ("אל סבון 1 ליטר" against "אל סבון בניחוח לבנדר") - only in
 * the departments where an unstated scent is unknown (`variant.unstated`: toiletries, cleaning, household; in food
 * a name with no flavour word is the plain product, 14.10), never a kind or a concept's kind-word, never a taste
 * a name always states (`variant.stated`: not saying "חריף" means not hot, ruling 2.10), never across a family,
 * and never for a cheaper offer on a line the chain sells. A candidate that states less than the shopper's
 * product is still refused.
 */
function sameVariant({ product, candidate, cNames, missing, family }, r, out = null) {
  const conceptId = product.conceptId ?? null;
  const localFold = (conceptId && r.variantConceptFold?.get(conceptId)) || null;
  const canonical = (w) => localFold?.get(w) ?? r.variantFold?.get(w) ?? w;
  const exempt = (conceptId && r.variantExempt?.get(conceptId)) || null;
  const conceptWords = (conceptId && r.variantByConcept.get(conceptId)) || [];
  const vocabulary = r.variantVocabulary ?? r.variantWords;
  // Ruling 6 (Naor 22.11.2026: the brand alone never refuses), 27.11.2026, receipt audit 224/232: both products'
  // brands and manufacturers leave BOTH sides' names. Stripped from its own side only, a brand that one maker writes
  // inside the other's name split a flavour phrase there - Elite's "שוקולד פרה מריר" (brand עלית) kept "פרה" between
  // "שוקולד" and "מריר" and read plain chocolate, against the dark of "פרה"'s own bar: refused on `variant` for the
  // brand alone. A brand that is itself a word of the vocabulary or of the concept is never stripped (readVariant);
  // and the OTHER side's brand only when none of its words is one: "קפה עלית" leaves Elite's own names, but taken out
  // of another maker's "אלדין קפה טורקי" it would cut the coffee word from one side only (measured 27.11 over every
  // pair of every concept: 2 such pairs closed).
  const plain = (b) => !normalizeText(b).split(' ').some((w) => vocabulary.includes(w) || conceptWords.includes(w));
  const makers = (owner) => [owner.brand, owner.manufacturer].filter(Boolean);
  const stripFor = (owner, other) => [...makers(owner), ...makers(other).filter(plain)];
  const read = (names, owner, other) => names.map((n) => readVariant(n, r, conceptId, stripFor(owner, other)));
  const merge = (list) => {
    const out = { kinds: new Set(), identity: new Set(), flavours: new Set(), loose: new Set(), free: new Set(), texts: [], open: new Set() };
    for (const v of list) {
      if (v.kind) out.kinds.add(v.kind);
      for (const key of ['identity', 'flavours', 'loose', 'free']) for (const w of v[key]) out[key].add(w);
      if (v.text) out.texts.push(` ${v.text} `);
    }
    // A flavour cut to one letter ("בטעם ק") is settled by another name of the SAME product, never by the other
    // product: a word there that starts with the letter and is a flavour of the vocabulary (already read), a
    // word that names no flavour ("קלאסי": the product is the plain one), or the word a name writes after a bare
    // "טעם / ניחוח / מילוי" ("טעם תאילנדי": that is the flavour). What no name settles stays `open`.
    list.forEach((v, i) => {
      for (const letter of v.cut) {
        let settled = false;
        for (const [j, other] of list.entries()) {
          if (j === i || settled) continue;
          const tokens = other.text.split(' ');
          for (const [k, t] of tokens.entries()) {
            if (t.length < 2 || /\d/.test(t)) continue;
            // (a flavour may sit behind an attached letter: "יסמין ולבנדר" settles "בניחוח ל")
            const bare = ATTACHED.test(t) && t.slice(1).startsWith(letter) ? t.slice(1) : null;
            if (bare && (vocabulary.includes(bare) || conceptWords.includes(bare))) { settled = true; break; }
            if (!t.startsWith(letter)) continue;
            if (PLAIN_WORD.test(t) || vocabulary.includes(t) || conceptWords.includes(t)) { settled = true; break; }
            if (k > 0 && (VARIANT_MARKER.test(tokens[k - 1]) || BARE_MARKER.test(tokens[k - 1]))) {
              if (!exempt?.has(canonical(t))) { out.flavours.add(canonical(t)); out.free.add(canonical(t)); }
              settled = true;
              break;
            }
          }
        }
        if (!settled) out.open.add(letter);
      }
    });
    return out;
  };
  // The chains' names speak for a line the chain cannot fill only. A cheaper offer on a line the chain sells
  // is judged as before, catalogue name against candidate: what it claims is "the same thing for less".
  // (ruling 8, Naor 6.12.2026, amending X403/X502: with rules.json variant.shopperNamesOnCheaper the cheaper route reads them
  // too - shipped off until the backend's sample is approved)
  // (the narrow form, rules.json variant.shopperNamesFillOnCheaper: on the cheaper route the catalogue name is read alone,
  // as before; only when it states no flavour do the chains' names fill one - and only when every chain name that states a
  // flavour states the same: a chocolate spread whose catalogue name says "ממרח השחר" is the chocolate the chain writes.
  // The kind already follows the same rule below: the catalogue name's, else the chains' when they agree.)
  const fill = !missing && !r.shopperNamesOnCheaper && !!r.shopperNamesFill;
  const [own, ...others] = read([product.name, ...(missing || r.shopperNamesOnCheaper || fill ? product.names ?? [] : [])].filter(Boolean), product, candidate);
  const mine = merge([own ?? readVariant('', r, conceptId), ...(fill ? [] : others)]);
  // (a filled value is never held against a candidate that states nothing on it: that one is judged as before -
  // the chains' names make the shopper's product known, not the candidate's silence a difference. Measured on
  // 6.12.2026: read strictly, the fill refused 20,000 offers - a dry merlot against a merlot whose name says no
  // sweetness, a scented shampoo against one whose name states no scent)
  let filledFlavours = false;
  if (fill && !mine.flavours.size && !mine.open.size) {
    const stating = others.filter((v) => v.flavours.size && !v.cut.size);
    const one = (v) => [...v.flavours].map(canonical).sort().join('|');
    if (stating.length && new Set(stating.map(one)).size === 1) { for (const w of stating[0].flavours) mine.flavours.add(canonical(w)); filledFlavours = true; }
  }
  // The shopper's kind is its catalogue name's. Only when that names none do the chains' names speak, and only
  // when they agree: two chains reading two kinds off their own spellings is no knowledge at all.
  const chainKinds = new Set(others.map((v) => v.kind).filter(Boolean));
  mine.kinds = new Set(own?.kind ? [own.kind] : chainKinds.size === 1 ? [...chainKinds] : []);
  const theirs = merge(read(cNames, candidate, product));
  if (filledFlavours && !theirs.flavours.size) mine.flavours.clear();
  if (fill && !own?.kind && !theirs.kinds.size) mine.kinds.clear();
  // The candidate's kind is also what its catalogue attribute states (rules.json variant.groups.<concept>._attr,
  // 28.11.2026, receipt audit 422), read with its names as one set: attrs.js reads every chain name of the barcode, the
  // engine only two. A Huggies pack the names here call aloe (a scented word) is "ללא בישום" at a third chain: with a
  // scented shopper it is two kinds and refused, as a candidate whose names state two kinds always was. Only for a
  // shopper whose product states a kind: a stated other kind refuses, a candidate that states none is judged as before,
  // and the shopper's own side is never read from the attribute (unknown passes on the shopper's side only).
  const attrKey = mine.kinds.size && conceptId ? r.variantGroupAttr?.get(conceptId) : null;
  const attrKind = attrKey ? candidate.attrs?.[attrKey] : null;
  if (typeof attrKind === 'string' && (r.variantGroupsByConcept?.get(conceptId) ?? []).some((g) => g.id === attrKind)) theirs.kinds.add(`kind:${attrKind}`);
  // A kind the pack's weight states where no name does (`variant.sizeKinds`: a kilo bag of popcorn is kernels).
  const bySize = (owner) => {
    const grams = gramsOf(owner.size);
    return grams ? ((conceptId && r.sizeKinds?.get(conceptId)) || []).find((k) => grams >= k.atLeastGrams)?.kind ?? null : null;
  };
  if (!mine.kinds.size && !chainKinds.size) { const k = bySize(product); if (k) mine.kinds.add(k); }
  if (!theirs.kinds.size) { const k = bySize(candidate); if (k) theirs.kinds.add(k); }

  // A word the till may have cut ("בטעם חמ", "בטעם גבי") is the fuller word that starts with it, wherever that
  // one is written: the other name of the same product first, then the other product.
  const settle = (side, other) => {
    for (const w of side.loose) {
      if (!side.flavours.has(w)) continue;
      const fuller = [...side.flavours, ...side.identity, ...other.flavours, ...other.identity].find((x) => x !== w && x.startsWith(w));
      if (!fuller) continue;
      side.flavours.delete(w);
      if (!side.identity.has(fuller)) side.flavours.add(fuller);
    }
  };
  settle(mine, theirs);
  settle(theirs, mine);
  // A word that is a flavour only because it follows a marker ("מרק בטעם עוף") is carried just the same by a
  // name that writes it without one ("מרק עוף"): the marker is how one chain spells, not a difference.
  const carried = (side, other) => {
    for (const w of side.free) {
      if (!side.flavours.has(w) || other.flavours.has(w) || other.identity.has(w)) continue;
      const re = wordRe(w);
      if (other.texts.some((t) => re.test(t))) other.flavours.add(w);
    }
  };
  carried(mine, theirs);
  carried(theirs, mine);

  // A compound taste (`variant.compounds`, 27.11.2026): the shopper's lemon-lime holds the lemon of a candidate
  // that says lemon ("סודה לימון ליים" for "סודה לימון"). One way only (review of r3-en-kind-taste-brand, the
  // conservative reading of "lemon-lime ⊇ lemon"): a lemon shopper's lemon-lime candidate stays 'other-flavour'.
  // Lime alone, or lemon-mint, is not it.
  for (const { all, covers } of r.variantCompounds ?? []) {
    const whole = (side) => all.every((w) => side.flavours.has(w));
    const part = (side) => covers.every((w) => side.flavours.has(w)) && all.every((w) => covers.includes(w) || !side.flavours.has(w));
    if (whole(mine) && part(theirs)) for (const w of all) theirs.flavours.add(w);
  }
  const equal = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
  // Kinds are exclusive per concept (11.10): another kind is another product, and so is "no kind" - the plain
  // product of the concept - against one that names a kind. Told apart from a flavour mismatch so that
  // compatible() never softens it into 'other-flavour' (20.11: frozen peas were offered for frozen white beans).
  // Where the kinds are tastes (`variant.kindIsFlavour`: mango against strawberry-banana soda) the mismatch is a
  // flavour mismatch and keeps the flavour softening (22.11; ruling 5, decided 22.11.2026) - as long as every kind
  // either side names is one of the listed tastes.
  // Where a name that states no kind is an unknown one (`variant.kindUnstated`, 27.11.2026, receipt audit 1182: an
  // olive oil "קלאסי" is extra virgin or refined), a shopper's product none of whose names states a kind accepts a
  // candidate of one listed kind for a line the chain cannot fill - `assumed`, never the lead, never "the same for
  // less". Unknown passes on the shopper's side only: the reverse (the shopper's kind, a candidate stating none) is
  // still 'kind', and so is a candidate whose names state two kinds or one the list leaves out (spray oil).
  // Owner ruling 12 (Naor 27.11.2026, approved): an axis marked `_asKind` (rules.json variant.axes.olives.cut) is the
  // kind for a line whose names state its value - a cracked olive. A candidate that states the same cut, of one of the
  // listed kinds or none, is the same kind ('זית שבור' for 'זית סורי שבור'); one that states no cut keeps the kind rule,
  // except that, for a line the chain cannot fill only, a candidate whose names state no kind at all ('זיתים' - with
  // `unknownKind: weighed` a weighed counter row against a weighed line only) is
  // `assumed` (unknown on the candidate's side: never the lead, never applied on its own - `out.confirm`), and a whole
  // olive stated as such (`lastResort`) is the last-resort 'other-kind' (`out.otherKind`). A candidate stating the
  // other cut (the Moroccan whole) falls to the axis below and is refused; a whole line is untouched.
  // With `unknownCut: other-kind` (28.11.2026, the ruling's follow-through, receipt audit 138): a candidate that states
  // no cut may be the other kind - unknown passes on the shopper's side only - so one that passed on its kind (the
  // same Syrian kind, 'זית סורי במשקל' for 'זית סורי שבור', or no kind at all) is the last-resort 'other-kind' of a
  // missing line (refused as a cheaper offer and across a family), ranked after every candidate that states the cut;
  // and a candidate that states the cut beside a `mixWords` word (pitted, halves, rings, stuffed: a tray or another
  // product - 'זית מבוקע/חרוזית/יוו') is not the line's kind.
  const candidateReads = read(cNames, candidate, product);
  let cutKind = null;
  for (const { id, asKind } of ((conceptId && r.variantAxesByConcept?.get(conceptId)) || []).filter((a) => a.asKind)) {
    const fromChains = new Set(fill && !candidateReads.some((v) => v.axes[id]) ? [] : others.map((v) => v.axes[id]).filter(Boolean));
    const wanted = own?.axes[id] ?? (fromChains.size === 1 ? [...fromChains][0] : null);
    const within = (kinds) => kinds.size <= 1 && [...kinds].every((k) => asKind.kinds.has(k));
    if (wanted !== asKind.value || !within(mine.kinds)) continue;
    const stated = new Set(candidateReads.map((v) => v.axes[id]).filter(Boolean));
    const says = (res) => theirs.texts.some((t) => res.some((re) => re.test(t)));
    if (stated.size === 1 && stated.has(asKind.value)) {
      if (within(theirs.kinds)) cutKind = asKind.mix.length && says(asKind.mix) ? 'refuse' : 'same';
      continue;
    }
    if (stated.size) continue;
    const late = asKind.unknownCutOtherKind;
    if (equal(mine.kinds, theirs.kinds)) { if (late) cutKind = missing && !family ? 'other-kind' : 'refuse'; continue; }
    if (!missing || family) continue;
    const [k] = theirs.kinds;
    const last = asKind.lastResort;
    if (!theirs.kinds.size) { if (!asKind.unknownWeighedOnly || (product.isWeighted && candidate.isWeighted)) cutKind = late ? 'other-kind' : 'unknown'; }
    else if (theirs.kinds.size === 1 && last && (last.kinds.has(k) || (last.wholeKinds.has(k) && says(last.whole))) && !says(last.not)) cutKind = 'other-kind';
  }
  if (cutKind === 'refuse') return 'kind';
  if (cutKind && cutKind !== 'same' && out) { out.confirm = true; if (cutKind === 'other-kind') out.otherKind = true; }
  let kindAssumed = cutKind === 'unknown' || cutKind === 'other-kind';
  // A candidate that states no kind at all - no name, no attribute (`_attr`), no size kind - against a shopper whose
  // product states one, in a concept whose groups say `_candidateUnknown: assumed` (29.11.2026, receipt audit 422: an
  // unbranded 6 x 72 pack of baby wipes, scent unstated, for a scented Babysitter pack): unknown on the candidate's
  // side - `assumed` and confirmed by the shopper (`out.confirm`) for a line the chain cannot fill; 'kind' otherwise.
  const offerKinds = (!cutKind && conceptId && r.variantGroupCandidateUnknownOffer?.get(conceptId)) || null;
  const groupOffer = !!offerKinds && !family && mine.kinds.size === 1 && offerKinds.has([...mine.kinds][0]) && !theirs.kinds.size;
  const groupUnknown = !groupOffer && !cutKind && !!conceptId && !!r.variantGroupCandidateUnknown?.has(conceptId) && mine.kinds.size === 1 && !theirs.kinds.size;
  if (groupOffer) {
    kindAssumed = true;
    if (out) out.confirm = true;
  }
  if (groupUnknown) {
    if (!missing || family) return 'kind';
    kindAssumed = true;
    if (out) out.confirm = true;
  }
  // Owner ruling of 2.12.2026 (Naor: "יש הבדל בין סוגי החסה ופה צריך הערה", rules.json `_otherKindNote`): between the
  // listed kinds and the plain one (no kind) another kind is the caveat 'other-kind', never a silent stand-in - for a
  // missing line and, offered only and confirmed (main session 2.12.2026: "פה צריך הערה", not "don't offer"; ruling 13's
  // George for Arab lettuce stays an offer), as a cheaper offer too. Never across a family.
  const noteKinds = (!cutKind && !groupUnknown && !groupOffer && conceptId && r.variantGroupOtherKindNote?.get(conceptId)) || null;
  if (noteKinds && !equal(mine.kinds, theirs.kinds) && mine.kinds.size <= 1 && theirs.kinds.size <= 1
    && [...mine.kinds, ...theirs.kinds].every((k) => noteKinds.has(k))) {
    if (family) return 'kind';
    kindAssumed = true;
    if (out) { out.confirm = true; out.otherKind = true; out.kindNote = true; }
  } else if (!cutKind && !groupUnknown && !groupOffer && !equal(mine.kinds, theirs.kinds)) {
    const unstated = (conceptId && r.kindUnstated?.get(conceptId)) || null;
    if (unstated && missing && !family && !mine.kinds.size && !chainKinds.size && theirs.kinds.size === 1 && unstated.has([...theirs.kinds][0])) kindAssumed = true;
    else {
      const tastes = (conceptId && r.kindIsFlavour?.get(conceptId)) || null;
      return tastes && [...mine.kinds, ...theirs.kinds].every((k) => tastes.has(k)) ? false : 'kind';
    }
  }
  // An axis (`variant.axes`): what the shopper's product states - its catalogue name, or the chains' names when
  // that one states nothing and they agree - the candidate must state too. A candidate that states nothing, or
  // whose names state two values, is unknown and refused (let through only on an axis marked `_unknown: pass`);
  // a shopper's product that states nothing accepts any.
  // (an axis marked `_shopperUnknown: refuse` accepts nothing for a shopper's product that states none: ruling 7)
  // (an axis marked `_more: other-size` - a double roll - notes in `out.more` a candidate that states a value the
  // shopper's product does not: compatible() offers it as another size)
  // (a taste axis, `_mismatch: other-flavour`: the candidate's names together state the set of tastes - a chain's
  // short name states fewer than the catalogue's, never another product; a stated conflict is a flavour difference,
  // noted here and returned after the kind-words, so a kind difference still wins)
  let tasteDiffers = false;
  for (const { id, unknownPasses, unknownAssumed, shopperUnknownRefused, more, taste, noneAs, listOnly, mismatchCaveat } of (conceptId && r.variantAxesByConcept?.get(conceptId)) || []) {
    if (listOnly) continue;
    // (a filled value is held against a silent candidate where the axis itself says how one is judged - `_candidateUnknown:
    // assumed`, deodorant gender: main session 6.12.2026, a stated gender never takes a silent candidate as a cheaper offer)
    const fromChains = new Set(fill && !unknownAssumed && !candidateReads.some((v) => v.axes[id]) ? [] : others.map((v) => v.axes[id]).filter(Boolean));
    const wanted = own?.axes[id] ?? (fromChains.size === 1 ? [...fromChains][0] : (noneAs && (!fromChains.size || fill) ? noneAs : null));
    const stated = taste
      ? new Set([[...new Set(candidateReads.flatMap((v) => (v.axes[id] ? v.axes[id].split('+') : [])))].sort().join('+')].filter(Boolean))
      : new Set(candidateReads.map((v) => v.axes[id]).filter(Boolean));
    if (noneAs && !stated.size) stated.add(noneAs);
    if (!wanted) {
      if (shopperUnknownRefused) return 'kind';
      // (the shopper's names state no value: the plain product of a `_more` axis, which a stated value is more of;
      // a candidate whose names state two values is unknown and refused)
      if (more && stated.size > 1) return 'kind';
      if (more && stated.size === 1 && out) out.more = true;
      continue;
    }
    // (`_candidateUnknown: assumed`, 28.11.2026: a silent candidate is unknown on its own side - `assumed` for a line
    // the chain cannot fill, never the same for less, never across a family)
    if (stated.size === 0 && unknownAssumed) {
      if (!missing || family) return 'kind';
      kindAssumed = true;
      continue;
    }
    if (stated.size === 0 && unknownPasses) continue;
    if (stated.size !== 1 || !stated.has(wanted)) {
      if (taste) { tasteDiffers = true; continue; }
      if (mismatchCaveat && stated.size === 1) { if (out) (out.caveatsAxis ??= []).push(mismatchCaveat); continue; }
      return 'kind';
    }
  }
  // ('kindword': the two differ on a concept's own kind-words - variant.concepts, oil against whole walnuts, a
  // Click filling, the vegetable of a salad. compatible() refuses it from every brand (ruling 5: never a kind),
  // except in the concepts whose kind-words are tastes (`variant.kindwordIsFlavour`: a Click filling), where the
  // same brand's is offered as 'other-flavour'. Only the vocabulary's true flavours soften across brands.)
  if (!equal(mine.identity, theirs.identity)) return kindAssumed ? 'kind' : 'kindword';
  // A candidate whose flavour was cut off and that none of its names settles is refused: the candidate's side
  // stays strict, whatever the shopper's product is. ('open': compatible() softens it for the same brand only -
  // another brand's flavour must be KNOWN to differ, rulings 5 and 6.)
  if (theirs.open.size) return kindAssumed ? 'kind' : 'open';
  if (tasteDiffers) return kindAssumed ? 'kind' : false;
  const stated = [...theirs.flavours].some((w) => !mine.flavours.has(w) && r.variantStated?.has(w));
  // (a kind only assumed takes no second unknown with it, nor a flavour softening: the flavours and kind-words must
  // match outright; another size is still offered as 'other-size', receipt audit 1182)
  if (kindAssumed && mine.open.size) return 'kind';
  if (mine.open.size) {
    // The shopper's own flavour is the cut one: unknown, on the shopper's side. For a line the chain cannot fill
    // a candidate that states nothing more, or one more flavour that starts with the cut letter, may be it - let
    // through as `assumed` (it never leads). It can never be claimed as "the same for less".
    if (!missing || family || stated) return false;
    const extra = [...theirs.flavours].filter((w) => !mine.flavours.has(w));
    if ([...mine.flavours].some((w) => !theirs.flavours.has(w)) || extra.length > mine.open.size) return false;
    return extra.every((w) => [...mine.open].some((letter) => w.startsWith(letter))) ? 'assumed' : false;
  }
  if (equal(mine.flavours, theirs.flavours)) return kindAssumed ? 'assumed' : 'same';
  const unknown = missing && !family && !!r.variantUnstated?.has(product.category) && !unstatedExcept(conceptId, r) && mine.flavours.size === 0 && !stated;
  return unknown ? 'assumed' : kindAssumed ? 'kind' : false;
}

/** A concept whose id says its members are frozen: "-frozen" twins, frozen-vegetables, herbs-frozen-basil. */
const FROZEN_CONCEPT = /(?:^|-)frozen(?:-|$)/;

/** The value the catalogue's `attrs` give on each axis of `form._axes` (state -> attrs.state, shape -> attrs.form).
 * Not a value the brand itself spells ("גוש חלב" reads block: src/catalog/attrs.js does not strip the brand), and
 * not one rules.json has no group for (thawed, pickled, cubes, strips, fillet: a name cannot answer those). */
function formAttrs(owner, strip, r) {
  const out = new Map();
  for (const axis of r.formAttrAxes ?? []) {
    const value = owner.attrs?.[FORM_AXIS_ATTR[axis] ?? axis];
    if (typeof value !== 'string' || r.formAxisOf.get(value) !== axis) continue;
    if (strip.some((b) => formSignature(b, r).includes(value))) continue;
    out.set(axis, value);
  }
  return out;
}

/**
 * Do the two products have the same physical form? true, false, or 'assumed' (22.11, receipt audit).
 *
 * Names are read with the brand and the manufacturer stripped. The candidate is also read from the catalogue's
 * `attrs.state` / `attrs.form` - what every chain's name of the barcode says, so it knows what one chain's short
 * name hides (a resealable pack of sliced gouda with no slice word in its name stood in, caveat-free, for a
 * wedge; frozen peas whose name omits the word were refused for frozen peas). Where the candidate's names state
 * the axis differently and do not include the attribute's value, the attribute wins (one chain's "חתוך" against
 * four chains' "פרוסות").
 *
 * Per axis (`form._axes`; a group on no axis is its own) the two sides must state the same groups:
 *   - a candidate that states nothing where the shopper's name states something is unknown and refused, as
 *     before (X105 / X177: an unmarked fillet is never a fresh one);
 *   - a shopper's name that states nothing is unknown. It agrees with a candidate that states what the
 *     catalogue's attribute says of the shopper's product; its attribute alone never refuses a candidate that
 *     is silent (one chain's "חלב טרי" does not make every other milk a different product), but a candidate that
 *     states another value on that axis is refused (known frozen never meets a stated fresh); and for a line the
 *     chain cannot fill (`lenient`) it accepts, as 'assumed', a candidate that states only groups a name may
 *     leave out in this department or concept (`form._unstated`). Every other group is one a name always writes - not
 *     saying grated, smoked or organic means it is not - and is refused as before.
 */
function sameForm({ product, candidate, cNames, frozenByDefinition, lenient, stateTwin = false }, r) {
  const ignored = new Set(r.formNotAForm?.get(product.conceptId) ?? []);
  if (frozenByDefinition) ignored.add('frozen');
  // (the fresh/frozen twin of ruling 6: the state is the caveat, never a form refusal)
  if (stateTwin) { ignored.add('frozen'); ignored.add('fresh'); }
  // A department key of `_notAForm` (27.11.2026, r4-en-produce-unit-offers): a word no name there needs to say. In
  // produce every concept that is not frozen by definition holds fresh products only (the frozen ones are their own
  // twin concepts, frozen-vegetables, herbs-frozen-*), so 'טרי' says nothing: 'בצל ירוק בשקית חסלט כפרי טרי' refused
  // every green onion at yochananof, its own Hasalat bag ('בצל ירוק חסלט') among them. Only the word is dropped - a
  // candidate that says frozen is still another form. In a frozen-by-definition concept the department's 'fresh' is
  // kept: there it names the other twin.
  // Review fix (27.11.2026): the department's words are dropped from what the NAMES say only. A value that comes
  // from the catalogue's attribute (formAttrs, either side) keeps its axis conflict: a shiitake whose attribute is
  // dried and whose name is silent is never offered a fresh one ('פטריות שטאקי מיובשות85גר' took 'פטריות שיטאקי
  // מארז' as a cheaper offer when the department's 'fresh' was dropped after the candidate's attribute was read).
  // The department is the shopper's product's own (product.category), like every other department read of
  // compatible() (FOOD_CATEGORIES, `_unstated`, `formOfSale`): compatible() refuses a candidate of another
  // department outright, so the product's department is the one both sides share. (substitutes.js reads the
  // concept's department for the `unbranded` policy, a question about the concept the line was matched to.)
  const nameOnly = new Set([...(r.formNotAForm?.get(product.category) ?? [])].filter((f) => !ignored.has(f) && !(frozenByDefinition && f === 'fresh')));
  const axisOf = (f) => r.formAxisOf?.get(f) ?? f;
  const stripOf = (owner) => [owner.brand, owner.manufacturer].filter(Boolean);

  const mine = new Set(formSignature(product.name, r, stripOf(product)));
  const mineAttrs = formAttrs(product, stripOf(product), r);
  const theirs = new Set(cNames.flatMap((n) => formSignature(n, r, stripOf(candidate))));
  // what the shopper's name said of a department word: agrees with the same value the candidate's attribute states
  const mineNamed = new Set([...mine].filter((f) => nameOnly.has(f)));
  for (const f of nameOnly) { mine.delete(f); theirs.delete(f); }
  for (const [axis, value] of formAttrs(candidate, stripOf(candidate), r)) {
    if (theirs.has(value)) continue;
    for (const f of [...theirs]) if (axisOf(f) === axis) theirs.delete(f);
    theirs.add(value);
  }
  for (const f of ignored) { mine.delete(f); theirs.delete(f); }
  // The department's word is its default: a candidate there that states nothing on that axis is that value (a silent
  // 'פטריות שיטאקי' in produce is the fresh one). So a shopper's product the catalogue knows is another value on it
  // (attrs dried, frozen) is not offered a silent candidate - the conflict the dropped word would have carried.
  for (const f of nameOnly) {
    const axis = axisOf(f);
    const known = mineAttrs.get(axis);
    if (known && known !== f && !ignored.has(known) && ![...mine, ...theirs].some((g) => axisOf(g) === axis)) return false;
  }

  const unstated = new Set([...(r.formUnstated?.get(product.category) ?? []), ...(r.formUnstated?.get(product.conceptId) ?? [])]);
  let assumed = false;
  for (const axis of new Set([...mine, ...theirs].map(axisOf))) {
    const a = [...mine].filter((f) => axisOf(f) === axis);
    const b = [...theirs].filter((f) => axisOf(f) === axis);
    if (a.length === b.length && a.every((f) => theirs.has(f))) continue;
    if (a.length) return false;
    if (b.length && b.every((f) => mineNamed.has(f))) continue;
    const known = mineAttrs.get(axis);
    if (known && !ignored.has(known)) {
      if (b.length === 1 && b[0] === known) continue;
      // The name is silent but the catalogue knows the value, and the candidate states another one: a conflict,
      // not silence. Never softened by `_unstated` (a drumstick the barcode's other names call frozen is not
      // offered a fresh one - fresh and frozen are separate).
      return false;
    }
    if (lenient && b.every((f) => unstated.has(f))) { assumed = true; continue; }
    return false;
  }
  return assumed ? 'assumed' : true;
}

/**
 * Is `candidate` an acceptable stand-in for `product`? Returns { ok: true, caveats? } or { ok: false, reason }.
 * `reason` is one short token so an audit can count them (docs/CONCEPTS.md §4 lists them).
 *
 * For a line the chain cannot fill (`purpose: 'missing'`) two refusals soften into caveats the shopper sees
 * (Naor, 2.10) - an offer they are asked about, never a cheaper-offer claim:
 *   'size-unconfirmed'  the customer's product has no known size (the chain did not publish it, or cut it off
 *                       the name) - a candidate with no size against a known one is still refused. From 22.11
 *                       (receipt audit), in a concept counted in pieces (`sizeUnit: 'unit'`): a shopper's size
 *                       that is a weight or a volume has no known count (a cup pack sized "240 מ"ל" against
 *                       "50 יח'") unless its own name states one, and a shopper's single piece ("1 יח'") lets an unsized candidate through -
 *                       one piece is all an unsized shelf item claims to be. An unsized candidate against any
 *                       larger known count is still refused (the 3.10 guard). From 28.11.2026 (receipt audit 127),
 *                       in a concept measured in grams, millilitres or metres: a candidate whose size is a bare
 *                       count ("2 יח'") against a shopper's pack of a measure ("2 × 7.5 מטר"), compared by the
 *                       counts, has an unknown measure - offered with this caveat and ranked after every measured
 *                       candidate (countOnlyMeasure); a cheaper offer or a family stand-in so sized is refused;
 *   'percent-unconfirmed' (28.11.2026, receipt audit 224) in a concept of rules.json `percent.unconfirmed` (the
 *                       cocoa share of a chocolate) the shopper's product states a percent and the candidate's
 *                       names state none: offered with `confirmOnly: true`, ranked after every candidate that
 *                       states the shopper's percent, never with 'other-flavour', never a cheaper offer;
 *   'other-flavour'     the flavour differs ("אין עוגיות, יש וניל"), never the kind (ruling 5, Naor 22.11.2026).
 *                       Until 22.11.2026 the brand had to be the same; rulings 5 and 6 lift that in the concepts of
 *                       `variant.crossBrandFlavour` only, and from another brand only as the one difference. No
 *                       other size goes with it, from any brand (11.10, kept). The callers offer it only when the
 *                       chain has no same product, the shopper's brand first.
 *   'other-percent'     (ruling 10, 22.11.2026) in a department of rules.json `percent` (dairy), the fat percent
 *                       differs: offered as the nearest percent of the same product (the callers keep the
 *                       nearest, `percentGap`); across a family only from the same brand. Never with
 *                       'other-flavour'.
 *   'other-size'        both sizes are known and the candidate's is outside the tolerance but within
 *                       OTHER_SIZE_SPAN either way (Naor, 11.10: a 16-roll pack when the chain sells 8).
 *   'other-kind'        (owner ruling 12, Naor 27.11.2026) a whole olive stated as such for a cracked one
 *                       (rules.json variant.axes `_asKind.lastResort`): the last resort of a line the chain cannot
 *                       fill, the one difference, with `confirmOnly: true` - never applied on its own. A candidate
 *                       whose names state no kind for such a line is `assumed` and `confirmOnly` too (no caveat).
 *   'other-family'      the candidate answers another concept of the product's family (Naor, 12.10: "מאותה
 *                       משפחה"). It is the one difference allowed: none of the three softenings above stacks on it,
 *                       the flavour must match, and two leaves whose concepts measure in different units
 *                       (`sameSizeUnit: false`) or sit on opposite sides of a fresh/frozen twin are refused.
 * A cheaper offer on a line the chain does sell stays strict on all of them (and never crosses concepts).
 *
 * The lower side of the price band (owner ruling 15, Naor 27.11.2026): a candidate under it - its pack price below
 * the reference over priceBand, and, where both sizes measure, its price per unit of measure too (ruling 4) - is no
 * longer refused. The verdict is ok with `muchCheaper: true` and `confirmOnly: true`: the callers offer it with the
 * caveat 'much-cheaper' ("much cheaper - check it is the same product"), on a missing line and as a cheaper offer
 * alike, and never apply it on their own or in a take-all. `muchCheaper` is not in `caveats`: the callers rank it in
 * the normal stand-in order (it is not another product) and add the caveat to what they emit. Every kind, flavour,
 * size and form rule above still refuses first. The upper side of the band is still a refusal ('price-band').
 *
 * @param {object} args
 * @param {object} args.product         the customer's product (unified catalog)
 * @param {object} args.candidate       another unified product
 * @param {boolean} args.requireSize    the concept has a size unit (sizeUnit !== null)
 * @param {'g'|'ml'|'m'|'unit'|null} [args.sizeUnit] the candidate's concept's unit, when the caller knows it (22.11).
 *                                      Left out, the size and pack rules read the two sizes alone, as before
 * @param {boolean} [args.sameSizeUnit] the two concepts measure in the same unit - always true within one concept;
 *                                      for a family stand-in false refuses on 'size' (12.10)
 * @param {number|null} args.referencePrice  what the customer pays per unit/kg today (this chain, or basePrice)
 * @param {number|null} args.candidatePrice  the candidate's unit/kg price at the chain
 * @param {string} [args.candidateName] the chain's own name for the candidate (a fuller name than the unified one is common)
 * @param {'cheaper'|'missing'} [args.purpose]
 * @param {number|null} [args.qty]    the shopper's quantity (22.11.2026, ruling 2). Given, the verdict carries `packs`:
 *                                      how many packs of the candidate that quantity takes (wholePacks) - the
 *                                      quantity itself unless the candidate is 'other-size'. Left out, no `packs`
 *                                      and a single against a multipack is refused on 'pack' as before
 */
/** One piece of produce: no size, or a size of exactly one unit ("1 יח'"). */
const onePiece = (size) => !size || (size.unit === 'unit' && (Number(size.value) || 1) * (Number(size.count) || 1) === 1);

/**
 * The one case where compatible() lets a candidate under the LOWER side of the price band through (27.11.2026,
 * receipt-audit phase 2 repair of round 4; findings 22, 43, 76, 94): a cheaper offer of the same produce sold by the
 * piece. R1 line 13: osherad prices the Hasalat lettuce bag at 7.90 and sells the Tkuma head 'חסה ערבית תקומה' at 3.90
 * - the same concept and kind, one head against one bag, both by the unit - and the band (7.9 / 3.9 = 2.03 > 2)
 * removed the head from the cell altogether, leaving a 5.90 head as the offer. The lower side guards against a
 * candidate so cheap it is likely another product or a misread price (Naor's 23.9 band); between two single pieces of
 * one produce concept, with nothing else different, the price is the only difference and it is the shopper's gain.
 * Asymmetric (let it pass on the shopper's side only): flagged `offerOnly` - until 27.11.2026 an offer the shopper
 * confirmed. Owner ruling 13 (Naor 27.11.2026) has the callers apply it into the chain's total by themselves
 * (compare.js applyCheaperPiece, the backend's basket.ts, with `autoSwap`) only where pieceAppliesItself finds positive
 * evidence of one piece of the same product (`cheaperPiece`, review fix 28.11.2026); every other one stays the offer.
 * Never a missing line's stand-in, never a family leaf, never with a caveat (another form of sale,
 * size, flavour), never weighed or sized by measure on either side, and only in a department with no consumer brand
 * (rules.json `unbranded`: produce). The upper side, and the lower side everywhere else (the refuted findings 7, 55,
 * 161, 162, 197, 254, 289, 319, 540 - scrubbers, trays, sponges, plates, cookies, cups - none of them produce), stay.
 */
function pieceOfferBelowBand({ product, candidate, family, crossWeight, missing, requireSize, sizeUnit, caveats, referencePrice, candidatePrice }, r) {
  return !missing && !family && !crossWeight && !product.isWeighted && !candidate.isWeighted && !caveats.length
    && (!requireSize || sizeUnit === 'unit')
    && candidatePrice < referencePrice
    && onePiece(product.size) && onePiece(candidate.size)
    && noConsumerBrand(product.category, r);
}

/** One normalized word and, when it starts with a Hebrew prefix letter and three letters are left, the word without it. */
const PIECE_PREFIX = new Set(['ו', 'ה', 'ל', 'ב', 'מ', 'ש']);
const pieceVariants = (w) => (w.length >= 4 && PIECE_PREFIX.has(w[0]) ? [w, w.slice(1)] : [w]);
/** The same word, or one a chain's file cut short ("מהד" for "מהדרינ"), three letters at least. */
const pieceSameWord = (x, y) => pieceVariants(x).some((a) => pieceVariants(y).some((b) => a === b || (Math.min(a.length, b.length) >= 3 && (a.startsWith(b) || b.startsWith(a)))));

/**
 * Owner ruling 13 (Naor 27.11.2026, decided; review fix 28.11.2026): is a produce piece pieceOfferBelowBand let through
 * also one the callers apply into the chain's total by themselves? Only on positive evidence that both sides are one
 * piece of the same product (rules.json `unbranded.pieces`): the concept is one sold by the head, the bunch or the
 * stalk (where a product with no size, not weighed, is one piece - a pack of mushrooms of unknown weight is not, and
 * no size means no size there); the shopper's unit price is at most `maxRatio` times the piece's (a 34.90 pineapple
 * for a 2.90 pineapple ice pop is another product or a misread price); no name of either side states a digit (a
 * count, a weight, a size class: "שום 12 ראשים") or a pack form (`refuse`: "מארז", "אריזה מוגדלת", "פרנה"); and every
 * word of the shopper's catalogue name, less its brand and manufacturer (a manufacturer's name is never a product
 * word), digits, one-letter words and `ignore` (the bag, the kashrut, the unit), is in the candidate's names - "חסה
 * ג'ורג'יה" is not "חסה ערבית". Anything weaker stays the offer the shopper confirms (`offerOnly`), as before.
 */
function pieceAppliesItself({ product, candidate, candidateName, referencePrice, candidatePrice }, r) {
  const p = r.unbrandedPieces;
  if (!p || !product.conceptId || !p.concepts.has(product.conceptId)) return false;
  if (candidate.conceptId && candidate.conceptId !== product.conceptId) return false;
  if (!(referencePrice <= candidatePrice * p.maxRatio + 1e-9)) return false;
  const mine = [product.name, ...(product.names ?? [])].filter(Boolean).map((n) => normalizeText(n));
  const theirs = [candidate.name, ...(candidate.names ?? []), candidateName].filter(Boolean).map((n) => normalizeText(n));
  if ([...mine, ...theirs].some((n) => /\d/.test(n) || p.refuse.some((re) => re.test(n)))) return false;
  const phrases = [product.brand, product.manufacturer, candidate.brand, candidate.manufacturer]
    .filter((b) => typeof b === 'string').map((b) => normalizeText(b)).filter((b) => b.length >= 2);
  const words = (name) => {
    let text = ` ${name} `;
    for (const b of phrases) text = text.split(` ${b} `).join(' ');
    return text.split(' ').filter((w) => w.length > 1 && !p.ignore.some((x) => pieceSameWord(w, x)));
  };
  const own = words(normalizeText(product.name ?? ''));
  const offered = theirs.flatMap(words);
  return own.length > 0 && own.every((w) => offered.some((t) => pieceSameWord(w, t)));
}

/**
 * Owner ruling 12 (27.11.2026): does the candidate differ from the shopper's product in form only by the whole form a
 * last-resort kind states (rules.json variant.axes `_asKind.lastResort.form`: "ירוקים שלמים" for "זית סורי שבור")? The
 * shopper's names state no form, the candidate's names together state exactly that one. compatible() then waives the
 * form rule only if sameVariant finds the 'other-kind' last resort.
 */
function lastResortForm(product, cNames, r) {
  const form = ((product.conceptId && r.variantAxesByConcept?.get(product.conceptId)) || []).find((a) => a.asKind?.lastResort?.form)?.asKind.lastResort.form;
  if (!form) return false;
  if ([product.name, ...(product.names ?? [])].filter(Boolean).some((n) => formSignature(n, r).length)) return false;
  const theirs = [...new Set(cNames.flatMap((n) => formSignature(n, r)))];
  return theirs.length === 1 && theirs[0] === form;
}

/**
 * compatibleCore with ruling 8's fill-only form (main session 6.12.2026) kept purely additive on the cheaper route: what the
 * catalogue name alone accepts gets exactly that verdict - a value the chains' names fill never refuses it (Victory: other
 * chains' "green tea" refused a cucumber spray the catalogue name accepts, 12.90 -> 18.90) and never re-ranks it; what only
 * the fill accepts carries `filled: true`, which the backend makes confirm-only (caveat 'chain-name'), never plain, never
 * applied. With the switch on, the only change is offers added and marked.
 */
export function compatible(args, r = rules()) {
  if ((args.purpose ?? 'cheaper') === 'missing') return compatibleCore(args, r);
  return kindUnconfirmed(args, cheaperVerdict(args, r), r);
}

function cheaperVerdict(args, r) {
  if (!r?.shopperNamesFill || r.shopperNamesOnCheaper) return compatibleCore(args, r);
  const off = (r._fillOff ??= { ...r, shopperNamesFill: false });
  const alone = compatibleCore(args, off);
  if (alone.ok) return alone;
  const filled = compatibleCore(args, r);
  return filled.ok ? { ...filled, filled: true } : alone;
}

/**
 * Main session 6.12.2026 (QA on production: Jacobs Gold, freeze-dried by its chain names and attrs.state but not by its
 * catalogue name, took plain granulated instant coffee as a cheaper offer at five chains - apply:auto would swap it in):
 * on the cheaper route, a shopper whose kind only the chains' names state (they agree on one; or the catalogue attribute
 * of `variant.groups._attr`) against a candidate stating no kind is offered with the caveat 'kind-unconfirmed' and
 * confirm-only - never plain, never applied. Nothing is refused (a chain-name value never refuses what the catalogue
 * name accepts); a candidate stating another kind is refused as before.
 */
/** The words that name a spirit's line: its name without the brand's words, numbers, units and pack words (14.12.2026). */
const SPIRIT_FILLER = new Set(['מל', 'מ', 'ל', 'ליטר', 'ליטרימ', 'cl', 'ml', 'l', 'סמ', 'בקבוק', 'כשר', 'לפסח', 'כשל', 'פ']);
function spiritLineWords(p) {
  const brand = new Set(normalizeText(String(p.brand ?? '')).split(/\s+/).filter(Boolean));
  return new Set(normalizeText(String(p.name ?? '')).replace(/[0-9.,*×%]+/g, ' ').split(/\s+/)
    .filter((w) => w.length > 1 && !brand.has(w) && !SPIRIT_FILLER.has(w)));
}
/** Same brand and the same line words: another size of the shopper's own spirit (14.12.2026). */
function sameSpiritLine(product, candidate) {
  const [x, y] = [spiritLineWords(product), spiritLineWords(candidate)];
  return x.size > 0 && x.size === y.size && [...x].every((w) => y.has(w));
}

/** 'loaf-for-rolls' / 'rolls-for-loaf' when one side is a pack of rolls and the other a loaf of a bread concept (rules.json breadForm), else null. */
function breadFormSwap(product, candidate, r) {
  const bf = r?.breadForm;
  if (!bf?.concepts?.size || !bf.concepts.has(product.conceptId) || !bf.concepts.has(candidate.conceptId)) return null;
  const form = (s) => {
    if (!s) return null;
    const n = s.count ?? 1;
    if (s.unit === 'unit') return n > 1 || (s.value ?? 1) > 1 ? 'rolls' : null;
    if (s.unit !== 'g') return null;
    if (n > 1 && s.value <= bf.rollMaxGrams) return 'rolls';
    if (n === 1 && s.value > bf.rollMaxGrams) return 'loaf';
    return null;
  };
  const mine = form(product.size), theirs = form(candidate.size);
  if (mine === 'rolls' && theirs === 'loaf') return 'loaf-for-rolls';
  if (mine === 'loaf' && theirs === 'rolls') return 'rolls-for-loaf';
  return null;
}

function kindUnconfirmed({ product, candidate, candidateName = null }, verdict, r) {
  const conceptId = product?.conceptId;
  if (!verdict.ok || !conceptId || !r?.variantGroupsByConcept?.has(conceptId)) return verdict;
  const kindOf = (n) => (n ? variantSignature(n, r, conceptId).find((w) => w.startsWith('kind:')) ?? null : null);
  if (kindOf(product.name)) return verdict;
  const known = new Set((product.names ?? []).map(kindOf).filter(Boolean));
  const attrKey = r.variantGroupAttr?.get(conceptId);
  const attr = attrKey ? product.attrs?.[attrKey] : null;
  if (typeof attr === 'string' && (r.variantGroupsByConcept.get(conceptId) ?? []).some((g) => g.id === attr)) known.add(`kind:${attr}`);
  if (known.size !== 1) return verdict;
  if ([candidate?.name, ...(candidate?.names ?? []), candidateName].some(kindOf)) return verdict;
  return { ...verdict, caveats: [...(verdict.caveats ?? []), 'kind-unconfirmed'], confirmOnly: true };
}

function compatibleCore({ product, candidate, requireSize, sizeUnit = null, sameSizeUnit = true, referencePrice = null, candidatePrice = null, candidateName = null, purpose = 'cheaper', qty = null }, r = rules()) {
  const missing = purpose === 'missing';
  const caveats = [];
  // Ruling 6 (Naor 6.12.2026): the fresh and the frozen twin concepts (X or X-fresh / X-frozen) answer each other on a missing line,
  // confirm-only, with a caveat naming the state the shopper gets - read as one concept from here on (rules.json stateTwins).
  const twinIds = [product.conceptId ?? '', candidate.conceptId ?? ''];
  const stateTwin = !!r.stateTwins && twinIds[0] !== twinIds[1] && twinIds.every(Boolean)
    && twinIds.some((id) => id.endsWith('-frozen')) && new Set(twinIds.map((id) => id.replace(/-(?:frozen|fresh)$/, ''))).size === 1;
  if (stateTwin && !missing) return { ok: false, reason: 'form' };
  // Set when the lower side of the price band was let pass for a produce piece (pieceOfferBelowBand): an offer, never
  // applied on its own - unless `cheaperPiece` below (owner ruling 13, Naor 27.11.2026).
  let offerOnly = false;
  // Owner ruling 13 (review fix 28.11.2026): set on such a piece only on positive evidence that both sides are one piece
  // of the same product (pieceAppliesItself) - the callers apply only that one; any other `offerOnly` stays an offer.
  let cheaperPiece = false;
  // Owner ruling 15 (Naor 27.11.2026): set when the candidate is under the LOWER side of the price band (and not a
  // produce piece above): offered with the caveat 'much-cheaper', confirmed by the shopper, never applied unasked.
  let muchCheaper = false;
  // Ruling 2 (22.11.2026): how many packs of the candidate the shopper's quantity takes - the quantity itself
  // unless the candidate is another size (below). Returned as `packs` when the caller passed `qty`.
  let packs = qty;
  // (a pack of N of the shopper's own piece, whole packs for the quantity: ruling 2, samePiecePacks)
  let exactPieces = false;
  // (more of the product at the shopper's own size: a `_more` axis value the shopper's product does not state - the
  // callers rank it in the shopper's size class, the caveat 'other-size' says so)
  let moreOf = false;
  // (a bigger pack offered as a cheaper offer on a line the chain sells, receipt audit 403: offer only, confirmed)
  let biggerPack = false;
  let inSizeBand = false;
  let otherLineOffer = false;
  let beyondSpan = false;
  let lineAmountRatio = null;
  // The size band applies in the shopper's department only (rules.json sizeBand.departments, main 3.12.2026).
  // In a non-food concept counted in pieces a weight or a volume is one piece's - a cat toy's 200 g, a water bottle's or a
  // trash bag's litres - and no amount the shopper gets: there the band compares two counts (or two roll lengths) only
  // (3.12.2026, main).
  const amount = (z) => z?.unit === 'unit' || z?.unit === 'm';
  const amountsCompare = (a, b) => sizeUnit !== 'unit' || FOOD_CATEGORIES.has(product.category) || (amount(a) && amount(b));
  const bandHere = !!r.sizeBand && (!r.sizeBand.departments || r.sizeBand.departments.has(product.category))
    && !r.sizeBand.excludeGroups?.has(product.conceptGroup?.id ?? product.conceptGroup ?? null)
    && !r.sizeIs?.has(product.conceptId) && !r.sizeBand.excludeConcepts?.has(product.conceptId);
  // (a cup whose pack count is unknown, offered for a missing line only: unknownCountCup, 29.11.2026)
  let countUnknown = false;
  let countOnlyPack = false;
  // (a pack inside OTHER_SIZE_SPAN of the shopper's whole line only, not of one pack: receipt audit 247, 29.11.2026)
  let lineSpan = false;
  // A stand-in from another concept of the family (12.10): only ever looked for on a missing line, after the
  // product's own concept found nothing (the callers' tier order). It is offered with 'other-family' and is
  // otherwise held to every rule below; the softenings that let a same-concept product through with a caveat
  // (another size, an unknown size, another flavour) do not stack on it - one difference at a time.
  const family = !stateTwin && !!(product.conceptId && candidate.conceptId && product.conceptId !== candidate.conceptId);
  // The form of sale (rule 4, 28.9: weighed only against weighed). Ruling 8 (Naor 22.11.2026, "כן, כולן"): in
  // produce (rules.json `formOfSale`) loose and packed forms of the same product stand in for each other - a
  // weighed row and a packed bag sold by the kilo, or a weighed line and a box of known weight - with the price
  // compared per kilo and the caveat 'other-form-of-sale'. Only for a line the chain cannot fill, and only inside
  // the concept (one difference at a time: no family leaf of the other form); a cheaper offer stays the same form.
  // A packed box that states no weight cannot be compared per kilo and is refused, as before. Outside produce
  // (nuts, spices, cheese) the form of sale is isWeighted alone.
  const formP = saleForm(product, [product.name, ...(product.names ?? [])], r);
  const formC = formP === null ? null : saleForm(candidate, [candidate.name, candidateName], r);
  // weighed against a box: the box's weight is what converts
  const crossWeight = !!candidate.isWeighted !== !!product.isWeighted;
  // Owner ruling 20 (Naor 30.11.2026): a counter-weighed meat or poultry line against a packed tray (rules.json
  // `formOfSale.trays`) is the other form of sale too - for a line the chain cannot fill, inside the concept, a tray of
  // known weight, compared per kilo, and only on the shopper's confirm (`confirmOnly`, below). Every kind and cut rule
  // after this still applies (a thigh skewer is no breast tray).
  // Ruling 16 amended (Naor 1.12.2026): a weighed nut line may take a bag, the same way, as a fallback only (bagFallback).
  const bagForm = formP === null && crossWeight && bagsStandIn(product, candidate, r);
  // The same ruling's reverse for meat, poultry and fish (Naor 1.12.2026, Victory salmon): a packed line may take the
  // weighed row, as a fallback only (weighedFallback).
  const weighedForm = formP === null && crossWeight && weighedForPackedStandIn(product, candidate, r);
  const trayForm = formP === null && crossWeight && (traysStandIn(product, candidate, r) || bagForm || weighedForm);
  const otherForm = (formP !== null && formC !== null && formP !== formC) || trayForm;
  if (crossWeight && !otherForm) return { ok: false, reason: 'form-of-sale' };
  // Ruling 3 (Naor 6.12.2026): a sold packed deli or cheese line takes the same product cheaper at the counter by weight as
  // an offer too - confirm-only, the other form of sale (rules.json formOfSale.weighedForPacked.cheaperDepartments)
  const counterOffer = !missing && weighedForm && !family && !!r.weighedForPacked?.cheaperDepartments?.has(product.category);
  if (otherForm && ((!missing && !counterOffer) || family || (crossWeight && !gramsOf(product.isWeighted ? candidate.size : product.size)))) return { ok: false, reason: 'form-of-sale' };
  if (counterOffer) offerOnly = true;
  if (candidate.category !== product.category) return { ok: false, reason: 'category' };
  if (otherForm) caveats.push('other-form-of-sale');
  // Ruling 8 by the piece (review fix, 27.11.2026, r4-en-produce-unit-offers): two rows sold by the unit are one form
  // of sale ('pack'), but when only one side's names state a packed word (a bag of green onion 'בצל ירוק בשקית' against
  // the bunch 'בצל ירוק יח') they are the loose and the packed form of the same produce. For a line the chain cannot
  // fill it is a stand-in priced per piece with the visible caveat 'other-form-of-sale' (and so never applied on its
  // own). A cheaper offer on a line the chain sells is not touched: a head for a bag stays the same form of sale there
  // (the per-piece price is what the shopper pays either way), and a family leaf never takes it. Two packs that both
  // state a weight or a volume are one form whatever their names say (backend, QA R1 COMPARE-27 item 6, 1.12.2026:
  // peeled garlic 170 g against 'שום קלוף 170 גרם ארוז' - the word 'ארוז' adds nothing to a stated 170 g). One head of
  // lettuce, broccoli or cauliflower in a bag is the loose head (Naor 2.12.2026, formOfSale.singlePiece): no caveat.
  else if (missing && !family && formP === 'pack' && formC === 'pack' && !(measured(product.size) && measured(candidate.size))
    && statesPacked([product.name, ...(product.names ?? [])], r) !== statesPacked([candidate.name, ...(candidate.names ?? []), candidateName], r)
    && !singlePieceSameForm(product, [product.name, ...(product.names ?? [])], candidate, [candidate.name, ...(candidate.names ?? []), candidateName], r)) caveats.push('other-form-of-sale');
  // Two weighed products have no package to compare - both are priced by the kilo - so the size check does not
  // apply to them. Before 1.10 it refused them on a null size: 690 weighed products (entrecote, fish by the kilo)
  // in sized concepts could neither get a stand-in nor be one. Nor does it between a weighed line and a box
  // (ruling 8): the box's weight converts, and the shopper's quantity is the kilos.
  const bothWeighed = (!!product.isWeighted && !!candidate.isWeighted) || crossWeight;
  if (crossWeight && qty !== null && Number.isFinite(qty) && qty > 0) {
    // Ruling 2 (22.11.2026) with ruling 8: whole boxes covering the shopper's kilos (1.272 kg of cherry tomatoes
    // takes three 460 g boxes), or the kilos of the weighed row the shopper's boxes weigh (never a fraction of a box).
    packs = product.isWeighted
      ? packsForKilos(qty, gramsOf(candidate.size), r)
      : Math.round(qty * gramsOf(product.size)) / 1000;
  }
  // Two leaves of a family whose concepts measure in different units (or one measures and the other has no size)
  // cannot be compared at all: a 1-litre cream against 250 g of cream cheese is not "the same size" or "another
  // size", it is another purchase. The callers pass `sameSizeUnit` from the two concepts' sizeUnit.
  if (family && !sameSizeUnit) return { ok: false, reason: 'size' };
  const counted = sizeUnit === 'unit';
  // Rulings 2 and 4 (22.11.2026) measure a pack by its size. Not where a concept's names state a measure of ONE
  // piece (rules.json `nearest`: the volume of a disposable cup) - there "240 מ"ל" on a cup pack is how big a cup
  // is, not how much the pack holds, and 210 ml cups are not two packs' worth of 300 ml ones. In such a concept a
  // size that is no count converts nothing and the band reads pack prices. (A pizza's weight in a concept counted
  // in pieces is still its measure: 960 g is 960 g of pizza.)
  const perPiece = counted && !!r.nearestByConcept?.has(candidate.conceptId ?? product.conceptId);
  const measures = (a, b) => !perPiece || (a?.unit === 'unit' && b?.unit === 'unit');
  // Only where the two sizes give no count to compare at all (a count beside the weight - "2 × 150" - is compared
  // as counts, Naor 2.10, and stays so).
  const named = counted && missing && !family && product.size && product.size.unit !== 'unit' && candidate.size?.unit === 'unit' && sizeRatio(product.size, candidate.size) === null ? statedPieces(product) : null;
  // A piece-measured concept (cups) reads the pack count from the names on both sides (pieceCounts, 27.11.2026,
  // r3-en-cups-per-piece): the count is compared with the size tolerance, the cup's volume stays the piece measure
  // (refused below only when the candidate states none; otherwise an order, pieceMeasureRatio). For a missing line
  // only, as `named`: a cheaper-offer claim is never built on a count read from a name.
  const counts = perPiece && missing && !family && !bothWeighed ? pieceCounts(product, candidate, candidateName, r) : null;
  // A length in a concept counted in pieces (27.11.2026, r5-en-size-measures; receipt audit 127/129/173): "7.5 מטר" on a
  // roll of foil in a concept that counts rolls is the measure of one roll, as a cup's volume is of one cup, so the
  // size rule compares the rolls ("2 × 30 מטר" is two). Before the tree read lengths such a roll had no size at all.
  // A concept measured in metres (`sizeUnit: 'm'`) compares the metres like grams or millilitres. The roll count is
  // read only when the OTHER side states no length (a bare count, or no size): two stated lengths are compared as
  // lengths in either concept unit, so a 7.5 m roll is never "the same size" as a 60 m one (review fix, 27.11.2026).
  const shopperRaw = counts ? counts.shopper : named ? { value: 1, unit: 'unit', count: named } : product.size;
  const candidateRaw = counts ? counts.candidate : candidate.size;
  const bothLengths = shopperRaw?.unit === 'm' && candidateRaw?.unit === 'm';
  const rolls = (size) => (counted && !bothLengths && size?.unit === 'm' ? { value: 1, unit: 'unit', count: size.count ?? 1 } : size);
  const shopperSize = rolls(shopperRaw);
  const candidateSize = rolls(candidateRaw);
  // Two stated lengths are packs of a measure whatever the concept counts: the pack rule below reads them as a
  // concept measured in metres would (one 7.5 m roll against "2 × 7.5 מטר" is a single against a multipack).
  const packUnit = bothLengths ? 'm' : sizeUnit;
  // The cheaper route's own same-size tolerance (rules.json sizeBand.sameSize, Naor 3.12.2026); a missing line keeps sizeTolerance.
  const sameSizeTolerance = !missing && bandHere ? r.sizeBand.sameSize : r.sizeTolerance;
  if (requireSize && !bothWeighed && !sizeWithin(shopperSize, candidateSize, sameSizeTolerance)) {
    // Only the shopper's own size may be unknown (Naor, 2.10: "מוצר חסר שהגודל שלו לא ידוע"). An unsized
    // CANDIDATE against a known size matched anything: in production on 3.10 a 2-litre tub of five flavours was
    // offered a 475 ml ricotta ice cream, and a protein ice cream an ice-cream scoop.
    //
    //
    // 22.11 (receipt audit), in a concept counted in pieces (`sizeUnit: 'unit'`): the shopper's count is just as
    // unknown when the size is a weight or a volume that cannot be compared with a candidate's count ("כוסות
    // 240 מ"ל" against "50 יח'": the volume of a cup says nothing of how many there are) - unknown on the
    // shopper's side only; the mirror case, a candidate with a weight against a known count, stays refused. And
    // a shopper's single piece ("1 יח'") accepts an unsized candidate as unconfirmed: a shelf item with no stated
    // count is one piece until a name says otherwise. Against any larger known count the unsized candidate is
    // refused as before (a 6-pack of tablecloths never gets an unsized one). Grams against millilitres in a
    // weighed or poured concept are left as they were (refused).
    //
    // Before the count is called unknown the shopper's own names are read (statedPieces, above): "כוס שתיה חמה
    // 400 מ"ל (36 יח')" is 36 cups, and is then held to the size rule like any known count.
    const ratio = sizeRatio(shopperSize, candidateSize);
    const noCount = counted && !!shopperSize && shopperSize.unit !== 'unit' && candidateSize?.unit === 'unit' && ratio === null;
    const onePiece = counted && isSinglePiece(shopperSize) && !candidateSize;
    // Two measure kinds (27.11.2026, receipt audit 424): a pack of packs counted in pieces against a measured pack,
    // both stating how many packs they are ("8 × 60" wipes and "4 × 250 גרם"), have no ratio (sizeRatio): the
    // candidate is a known pack of another measure, not a far-off size - unconfirmed, ranked by line price. A measured
    // single pack against a known count stays refused (its count is unknown on the candidate's side, 22.11).
    const kinds = !!shopperSize && !!candidateSize && ratio === null && shopperSize.unit !== candidateSize.unit
      && (shopperSize.unit === 'unit' || candidateSize.unit === 'unit')
      && (piecesOf(shopperSize) !== null || piecesOf(candidateSize) !== null)
      && (shopperSize.count ?? 1) > 1 && (candidateSize.count ?? 1) > 1;
    // In a concept measured in metres a shopper's roll that states no length (a count) is unknown on the shopper's
    // side: any length passes, unconfirmed. The mirror - a candidate with no length - stays refused.
    const noLength = sizeUnit === 'm' && !!shopperSize && shopperSize.unit === 'unit' && candidateSize?.unit === 'm' && ratio === null;
    if (missing && !family && (!shopperSize || noCount || onePiece || kinds || noLength)) caveats.push('size-unconfirmed');
    // A piece-measured candidate whose pack COUNT no field or name states (29.11.2026, receipt audit 741/894/901:
    // shufersal's 'כוס שתיה חמה 10OZ', size null, no count in any published record) against the shopper's known count
    // or cup: when its stated cup is inside the size tolerance of the shopper's (unknownCountCup), it is the same cup
    // in a pack of unknown count - offered for a line the chain cannot fill with 'size-unconfirmed' and `confirmOnly`
    // (owner ruling 18: such an offer always needs the shopper's confirm), ranked after every candidate whose count is
    // known (`countUnknown`, statesLess), never applied, never a cheaper offer. A cup that states no volume, or one
    // outside the tolerance, stays refused (X537), and the kind and material rules below still judge it. Only where
    // rules.json `nearestUnknownCount` lists the concept (empty as shipped: an owner decision, see compileRules).
    else if (perPiece && missing && !family && !counts && unknownCountCup(product, candidate, candidateName, r)) {
      caveats.push('size-unconfirmed');
      countUnknown = true;
    }
    // A pack that states only a count (8.12.2026, QA R4 issue 5: Hazi Hinam "מארז לחמניות פרנה 4 יח", no grams in any
    // name, chain field or web source) against a shopper's pack of a measure, in a concept measured in grams,
    // millilitres or metres: how much the pack holds is unknown on the CANDIDATE's side - the 2.12.2026 size-unknown
    // case (Naor: the shopper picks, the catalogue cannot say), not a far-off size. For a line the chain cannot fill
    // only, it passes with caveat 'size-unknown', `countUnknown` and `confirmOnly`: never applied, never in a basket
    // total (the callers drop 'size-unknown' choices from every total), ranked after every candidate whose size is
    // known, no price per unit. A cheaper offer or a family stand-in still refuses it, and the kind, flavour and brand
    // rules below still judge it. (A count beside a measure, "4 × 125 גרם", is a measure and is compared as before.)
    else if (missing && !family && !perPiece && MEASURED_UNITS.has(sizeUnit) && !candidate.isWeighted && ratio === null
      && !!shopperSize && MEASURED_UNITS.has(shopperSize.unit) && candidateSize?.unit === 'unit') {
      caveats.push('size-unknown');
      countUnknown = true;
      countOnlyPack = true;
    }
    else {
      // Both sizes known and apart (11.10): for a missing line a pack up to OTHER_SIZE_SPAN times bigger or
      // smaller is offered as 'other-size'; a family stand-in, or anything further off, is still refused.
      // A cheaper offer on a line the chain sells (29.11.2026, receipt audit 403; rulings 3 and 6, Naor 22.11.2026: the
      // exact size wins when it is cheaper at the till, the bigger pack is the alternative, another brand of the same
      // kind is valid): a BIGGER pack of a measure both sizes state, up to OTHER_SIZE_SPAN times the shopper's, is
      // accepted with 'other-size' and offered only (`biggerPack`: `offerOnly` + `confirmOnly` - never applied on its
      // own, never by a take-all). The callers keep it only when its line is cheaper at the till AND per unit of
      // measure (cheaperForTheQuantity), and rank it after every candidate inside the tolerance (compareCandidates:
      // fewer caveats first). A smaller pack is still refused as a cheaper offer: cheaper only because it is smaller; so
      // is a multipack against a single (or the reverse) - the pack rule below is for a missing line's whole packs.
      // From 3.12.2026 (rules.json sizeBand, Naor: "כן לשניהם"): the whole packs of the candidate that cover the line
      // (wholePacks) holding between sizeBand.min and .max times the LINE's total amount (the shopper's size times the
      // quantity) - smaller packs or a bigger one, a multipack against singles too (two 1.5 L for a 6 x 500 ml pack) - in
      // place of the single bigger pack up to OTHER_SIZE_SPAN. Offer-only and confirm-only as before; the callers keep it
      // only at least sizeBand.minSavingPerUnit cheaper per unit of measure, and at most sizeBand.maxPerLine a line.
      const lineQty = Number.isFinite(qty) && qty > 0 ? qty : 1;
      const bandPacks = ratio !== null ? wholePacks(ratio, lineQty) : null;
      const lineAmount = ratio !== null ? (bandPacks * ratio) / lineQty : null;
      const band = bandHere && !missing && !family && lineAmount !== null && measures(shopperSize, candidateSize) && amountsCompare(shopperSize, candidateSize)
        && lineAmount >= r.sizeBand.min - 1e-9 && lineAmount <= r.sizeBand.max + 1e-9;
      // The single bigger pack up to OTHER_SIZE_SPAN of one shopper pack (29.11.2026) stays where the band does not take it:
      // above twice the line, and outside the band's departments (main 3.12.2026: those pairs are not lost).
      const oneBigger = !missing && !family && ratio !== null && ratio > 1 && ratio <= OTHER_SIZE_SPAN + 1e-9 && measures(shopperSize, candidateSize)
        && !packMismatch(shopperSize, candidateSize, packUnit);
      const bigger = band || oneBigger;
      // The span on a missing line of several packs (29.11.2026, receipt audit 247; ruling 2 - whole packs covering the
      // quantity): a pack beyond OTHER_SIZE_SPAN of ONE of the shopper's packs is still inside it against the whole line
      // the shopper bought - four 80 g bags are 320 g, and one 400 g bag of the same pretzels covers them (1.25 of the
      // line). Only in a concept measured in grams, millilitres or metres (a count of trays or cups is no measure to
      // add up: refuted 65), only where the two sizes are one measure, single packs both, and the candidate the bigger;
      // it stays 'other-size', priced as the whole packs the quantity takes (wholePacks: one bag), and `lineSpan` -
      // the callers rank it after every candidate inside the span of one pack (a last resort: refuted 271, the 80 g
      // crispbread for four 30 g ones before a 135 g pack).
      const within = (x) => x !== null && x <= OTHER_SIZE_SPAN + 1e-9 && x >= 1 / OTHER_SIZE_SPAN - 1e-9;
      const line = missing && !family && MEASURED_UNITS.has(sizeUnit) && !perPiece && ratio !== null && ratio > OTHER_SIZE_SPAN + 1e-9
        && Number.isFinite(qty) && qty > 1 && !product.isWeighted && !candidate.isWeighted
        && !isMultipack(shopperSize) && !isMultipack(candidateSize) ? ratio / qty : null;
      // (an offer inside sizeBand is judged on the line's amount, not on one pack against OTHER_SIZE_SPAN: one 400 g bag for
      // four 80 g ones is 1.25 of the line)
      // Ruling 2 (Naor 6.12.2026): beyond the span, a missing line may still take the size - confirm-only, and the callers keep
      // it only when it is cheaper at the till than every other stand-in (garlic 170 g against a 1 kg bag). Never where the
      // size is a capacity or a dimension (sizeIs), never a family leaf, never a size it cannot measure.
      const beyond = !!r.beyondSpan && missing && !family && ratio !== null && !band && !within(ratio) && !within(line)
        && measures(shopperSize, candidateSize) && !r.sizeIs?.has(product.conceptId);
      if ((!(missing && !family) && !bigger) || ratio === null || (!band && !within(ratio) && !within(line) && !beyond)) return { ok: false, reason: 'size' };
      // (ruling 7: formula keeps its size - another size is no stand-in there)
      if (r.sameSizeOnly?.has(product.conceptId)) return { ok: false, reason: 'size' };
      if (beyond) beyondSpan = true;
      if (!band && !within(ratio)) lineSpan = true;
      caveats.push('other-size');
      if (measures(shopperSize, candidateSize)) packs = wholePacks(ratio, qty);
      if (bigger) biggerPack = true;
      if (band) { inSizeBand = true; lineAmountRatio = lineAmount; }
    }
  }
  // A bare count against the shopper's pack of a measure (28.11.2026, receipt audit 127; the asymmetric rule of 20.11):
  // in a concept measured in grams, millilitres or metres "2 יח'" of foil is compared with "2 × 7.5 מטר" by the counts
  // (sizeRatio; Naor 2.10: a count beside the measure is compared as counts) and passed as the same size with no
  // caveat - but how many metres the two rolls are is unknown on the CANDIDATE's side. For a line the chain cannot
  // fill it is 'size-unconfirmed' (ranked after every measured candidate: countOnlyMeasure); a cheaper offer or a
  // family stand-in claims the size and is refused. The mirror - the shopper's bare count against a measured
  // candidate - is unknown on the shopper's side and passes as before.
  if (requireSize && !bothWeighed && MEASURED_UNITS.has(sizeUnit) && countOnlyMeasure(shopperSize, candidateSize)) {
    if (!missing || family) return { ok: false, reason: 'size' };
    if (!caveats.includes('size-unconfirmed')) caveats.push('size-unconfirmed');
  }
  // Compared as counts, the two cups' volumes are still compared as the two millilitre sizes were (r3-en-cups-per-piece):
  // outside the size tolerance another size ('other-size'; the callers then rank it after the cups inside, `pieceOutside`),
  // beyond OTHER_SIZE_SPAN refused. 210 ml cups for 300 ml ones are 50 cups for 50, and another size of cup.
  // 29.11.2026 (receipt audit 733/891/892/897, after the chains' quantity fields gave the cups their true counts): one
  // comparison whenever both sides are compared as counts - read from the names (pieceCounts) or both sizes counts
  // ("50 יח'" against "50 יח'", which compared no cup at all before) - and the cup's volume is read from every name of
  // the candidate's barcode (carrefour's 'כוסות 8BOZ לשתייה חמ' states none, hazihinam's 'כוסות נייר 240 מ"ל' does).
  // The order is the kind and material (the variant rules below), then the cup's volume inside the tolerance, then the
  // count: another count is 'other-size' priced as whole packs (ruling 2, above). The callers rank by the cup's volume
  // nearest the shopper's (pieceMeasureRatio over every name, audit ruling 539: a 9 oz cup answers a 10 oz line before a cheaper 8 oz one)
  // before brand and price, and a cup outside the tolerance (`pieceOutside`) after every cup inside it. The compared
  // counts go back as `pieceSizes` (when a name stated one) so the callers price per cup from them. A cheaper offer (the
  // line is sold) is never another cup: outside the tolerance it is refused.
  const cupNames = [candidate.name, candidateName, ...(candidate.names ?? [])];
  const myPiece = perPiece ? pieceMeasure(product, [product.name, ...(product.names ?? [])], r) : null;
  const theirPiece = perPiece ? pieceMeasure(candidate, cupNames, r, product.conceptId) : null;
  let pieceOff = false;
  let pieceSizes = null;
  const asCounts = perPiece && !bothWeighed && shopperSize?.unit === 'unit' && candidateSize?.unit === 'unit';
  if (asCounts) {
    const volume = myPiece && theirPiece ? theirPiece / myPiece : null;
    if (volume !== null && (volume > OTHER_SIZE_SPAN + 1e-9 || volume < 1 / OTHER_SIZE_SPAN - 1e-9)) return { ok: false, reason: 'size' };
    if (volume !== null && pieceOutside(volume, r.sizeTolerance)) {
      if (!missing || family) return { ok: false, reason: 'size' };
      pieceOff = true;
      if (!caveats.includes('other-size')) caveats.push('other-size');
    }
    // the same count with the cup inside the tolerance is the shopper's exact size whatever unit the two sizes are
    // published in (`exactPieces`, isExactSize) - only where a count was read from a name: two sizes that are both
    // counts are already compared as such
    else if (counts && volume !== null && missing && !family && !caveats.length && sizeWithin(shopperSize, candidateSize, r.sizeTolerance)) exactPieces = true;
    if (counts) pieceSizes = { shopper: shopperSize, candidate: candidateSize };
  }
  // The measure of one piece (rules.json `nearest`: a cup's volume) is the cup itself, and the count beside it is
  // only how many (26.11.2026, receipt audit X537): when the shopper's cup states its volume - its names, or its
  // own size, which in such a concept is the volume of one cup - a candidate whose names and size state none is
  // unknown on the CANDIDATE's side and is refused, as an unsized candidate is against a known size (3.10). Unknown
  // passes on the shopper's side only: a shopper's cup that states no volume accepts any. A stated volume far
  // from the shopper's is not refused here: that is only an order (measureGap, ruling 539). Every chain's name of the
  // candidate's barcode is read (29.11.2026, receipt audit 891/897).
  if (perPiece && myPiece !== null && theirPiece === null) {
    return { ok: false, reason: 'size' };
  }
  // (a count-only pack, 'size-unknown' above, has no measure to hold to the pack rule: its count is all it says)
  // A count of pieces against a weight in produce (14.12.2026, QA OA10: "שום 4 ראשים" against Carrefour's 250 g bag of
  // garlic, refused as a multipack against a single): the heads or pieces in one bag are not packs, and how much they
  // weigh is unknown - the 2.12.2026 size-unknown case (6103c39). For a line the chain cannot fill, in a produce
  // department (formOfSale.departments) and a concept with no size unit: caveat 'size-unknown', countUnknown and
  // confirmOnly - the shopper's pick, never applied, never in a total. Other departments keep the pack rule (a 3-pack of
  // hair colour is no stand-in for one box).
  const produceCount = missing && !family && !sizeUnit && !crossWeight && !!shopperSize && !!candidateSize
    && r.formOfSale?.departments?.has(product.category) && r.formOfSale.departments.has(candidate.category)
    && ((shopperSize.unit === 'unit' && MEASURED_UNITS.has(candidateSize.unit)) || (candidateSize.unit === 'unit' && MEASURED_UNITS.has(shopperSize.unit)));
  if (produceCount && packMismatch(shopperSize, candidateSize, packUnit)) {
    if (!caveats.includes('size-unknown')) caveats.push('size-unknown');
    countUnknown = true;
  }
  else if (!crossWeight && !inSizeBand && !countOnlyPack && packMismatch(shopperSize, candidateSize, packUnit)) {
    // Ruling 2 (22.11.2026): what a pack of two costs for a quantity of two is now the price ruling's answer -
    // one twin pack. Only on a line the chain cannot fill, only another size already accepted above, and only
    // where whole packs give the shopper's pieces exactly; everything else is refused on 'pack' as before.
    const exact = missing && !family && caveats.includes('other-size') && packUnit === 'unit' ? exactPacks(shopperSize, candidateSize, qty) : null;
    // Ruling 2 in a measured concept (27.11.2026, receipt audit 559): a pack of N of the shopper's own piece - the
    // same measure per piece, 2 x 125 ml against 125 ml - for a quantity whose pieces N divides is the shopper's
    // exact size in whole packs (two tubes, one twin pack), with no caveat; the mirror too (a twin pack's line, two
    // single tubes). Anything else stays refused on 'pack' (one tube against a twin pack; 2 x 100 ml for 125 ml).
    const samePiece = exact === null && missing && !family && caveats.includes('other-size') && packUnit !== 'unit' ? samePiecePacks(shopperSize, candidateSize, qty) : null;
    // A multipack against singles on the cheaper route (rules.json sizeBand, Naor 3.12.2026, "כן לשניהם"): the same
    // band of the line's amount as another size - a 60 m roll for a 2 x 30 m pack, two 1.5 L for a 6 x 500 ml pack - as
    // 'other-size', offer-only and confirm-only.
    // On a missing line the same comparison of amounts, inside the OTHER_SIZE_SPAN of the missing route (main 3.12.2026):
    // 'other-size' like any other size there, never applied on its own.
    const shapeRatio = exact === null && samePiece === null && bandHere && !family && measures(shopperSize, candidateSize) && amountsCompare(shopperSize, candidateSize) ? sizeRatio(shopperSize, candidateSize) : null;
    let shapeAccepted = false;
    if (shapeRatio !== null) {
      const lineQty = Number.isFinite(qty) && qty > 0 ? qty : 1;
      const amount = (wholePacks(shapeRatio, lineQty) * shapeRatio) / lineQty;
      const [lo, hi] = missing ? [1 / OTHER_SIZE_SPAN, OTHER_SIZE_SPAN] : [r.sizeBand.min, r.sizeBand.max];
      if (amount >= lo - 1e-9 && amount <= hi + 1e-9) {
        if (!caveats.includes('other-size')) caveats.push('other-size');
        packs = wholePacks(shapeRatio, qty);
        shapeAccepted = true;
        if (!missing) { biggerPack = true; inSizeBand = true; lineAmountRatio = amount; }
      }
    }
    if (shapeAccepted) { /* accepted on the amounts above */ }
    else if (exact === null && samePiece === null) return { ok: false, reason: 'pack' };
    else {
      if (samePiece !== null) {
        caveats.splice(caveats.indexOf('other-size'), 1);
        exactPieces = true;
      }
      packs = exact ?? samePiece;
    }
  }

  // Two names may describe the candidate; the fuller one knows more. Markers are read from both.
  const cNames = [candidate.name, candidateName].filter(Boolean);
  const union = (fn) => [...new Set(cNames.flatMap((n) => fn(n, r)))].sort();

  // A concept that is frozen by definition (its id says so: kebab-frozen, the meat-fish-frozen twins, and from
  // 22.11 frozen-vegetables, frozen-fruit, herbs-frozen-*, frozen-pizza-ready)
  // holds only frozen products, so a chain's name that omits the word קפוא says nothing - before 11.10 most
  // of kebab-frozen's 93 members refused one another on 'form' for exactly that silence. The marker is
  // dropped on both sides there; fresh-vs-frozen is still decided by which twin concept the product is in.
  const frozenByDefinition = FROZEN_CONCEPT.test(product.conceptId ?? '');
  // Fresh and frozen are two products (Naor 28.9), and their twin concepts share a family (beef-entrecote and
  // beef-entrecote-frozen are both "בקר"). With the marker dropped inside a frozen-by-definition concept, the
  // names alone could not tell them apart - so across a family the twin boundary is read from the concept ids.
  if (family && FROZEN_CONCEPT.test(candidate.conceptId) !== frozenByDefinition) return { ok: false, reason: 'form' };
  if (stateTwin) caveats.push(frozenByDefinition ? 'fresh-not-frozen' : 'frozen-not-fresh');
  let formAssumed = false;
  // (owner ruling 12: the whole form a last-resort whole olive states is the other kind itself - waived here, and
  // refused below on 'variant' unless sameVariant does find the last resort 'other-kind')
  let formWaived = false;
  if (FOOD_CATEGORIES.has(product.category)) {
    const verdict = sameForm({ product, candidate, cNames, frozenByDefinition, lenient: missing && !family, stateTwin }, r);
    if (!verdict && !(missing && !family && lastResortForm(product, cNames, r))) return { ok: false, reason: 'form' };
    formWaived = !verdict;
    formAssumed = verdict === 'assumed';
  }
  // each side is read in its own concept: a label that is no variant there (diet._notADiet) is not compared
  const candidateDiet = [...new Set(cNames.flatMap((n) => dietSignature(n, r, candidate.conceptId ?? product.conceptId)))].sort();
  if (!sameSet(dietSignature(product.name, r, product.conceptId), candidateDiet)) return { ok: false, reason: 'diet' };
  if (!superset(union(requiredSignature), requiredSignature(product.name, r))) return { ok: false, reason: 'required' };

  // A percentage is identity (fat, alcohol). Ruling 10 (Naor 22.11.2026, "כן, כולן"), in the departments of
  // rules.json `percent` (dairy): the percent of a concept split by fat counts as stated (cottage-5 is 5%); a
  // candidate that states none is unknown and refused when the shopper's product states one - unknown passes on
  // the shopper's side only (a weighed Bulgarian card of unknown fat, priced well under the 24% one, was offered for
  // it; a yellow-cheese row cut at "קלאסית 2" for a 28% Emek; a Henri Willig gouda that names no fat, at 30.5, for
  // a 30% Gad wedge while a 28.5% one at 19.9 was refused). Measured 26.11: of the receipts' dairy cells this
  // drops two more - a processed-cheese triangle pack and a cream cheese that name no fat (C367, X10-alt).
  // Another percent is offered only for a line the chain cannot fill, as the nearest percent of the same product,
  // with the caveat 'other-percent': inside the concept any brand (ruling 6 ranks the same brand first), across a
  // family the same brand's line only (another fat-percent leaf is not a substitute source of its own). Which one
  // is the nearest is the callers' (the smallest `percentGap` at the chain). Everywhere else a different percent is
  // refused and an unknown one passes, as before.
  const pctP = statedPercent([product.name], product.conceptId, r);
  const pctC = statedPercent(cNames, candidate.conceptId ?? product.conceptId, r);
  const fatPercent = !!r.percentDepartments?.has(product.category);
  let percentGap = null;
  // (ruling 4, Naor 6.12.2026 - rules.json percent.unconfirmedFat: stated on one side only is 'percent-unconfirmed', below)
  if (pctP !== null && pctC === null && fatPercent && !r.fatUnconfirmed) return { ok: false, reason: 'percent' };
  if (pctP !== null && pctC !== null && Math.abs(pctP - pctC) > 1e-9) {
    if (!(missing && fatPercent) || (family && !sameBrand(product.brand, candidate.brand))) return { ok: false, reason: 'percent' };
    percentGap = Math.abs(pctP - pctC);
    // (one difference at a time: the other form of sale and another fat percent together are two - a 22% packed cheese
    // is not offered the 28% one at the counter, 6.12.2026)
    if (caveats.includes('other-form-of-sale')) return { ok: false, reason: 'percent' };
  }
  // 28.11.2026 (receipt audit 224; the asymmetric rule of 20.11): in a concept of rules.json `percent.unconfirmed` (the
  // cocoa share of a chocolate) a percent the shopper's product states and the candidate's names do not is unknown on
  // the candidate's side and never passes silently - a 60% Pe'er dark bar was offered Elite's "פרה מריר", whose names
  // state no cocoa share, with no caveat. For a line the chain cannot fill it is offered with the caveat
  // 'percent-unconfirmed', `confirmOnly` (shown, entered only when the shopper picks it) and ranked after every
  // candidate that states the percent (the callers); never a cheaper offer, never across a family, and the one
  // difference: no other softening with it (below). Another stated percent is refused above, as before.
  // 6.12.2026 (Naor, QA's stand-in audit: Para dark 60% against a dark bar that states none - "לאישור בלבד"): either side
  // stating the percent and the other none, and a cheaper offer too - always confirm-only, never across a family. Two
  // stated percents that differ stay refused (above).
  const percentUnknown = (pctP === null) !== (pctC === null) && (fatPercent ? !!r.fatUnconfirmed : !!r.percentUnconfirmed?.has(product.conceptId));
  if (percentUnknown) {
    if (family) return { ok: false, reason: 'percent' };
    // (the one difference, backend 6.12.2026: never beside another form of sale - a packed Napoleon cream cheese for
    // the counter's "גבינת שמנת" - nor beside another size on a cheaper offer - a 400 g yellow-cheese pack in the size
    // band for a 200 g 28% one)
    if (caveats.includes('other-form-of-sale') || (!missing && caveats.includes('other-size'))) return { ok: false, reason: 'percent' };
    caveats.push('percent-unconfirmed');
  }

  const axisNote = {};
  const variant = sameVariant({ product, candidate, cNames, missing, family }, r, axisNote);
  // A `_more` axis (rules.json variant.axes, 27.11.2026, receipt audit X41): a double roll for a regular one is the same
  // product, more of it - another size, offered only for a line the chain cannot fill and never across a family, like
  // any other size (11.10). Its price is the pack's (one pack is never less than the shopper's). Refused on 'variant':
  // the axis is read with the variant, and a refusal keeps the engine's order (backend REFUSAL_DEPTH).
  if (axisNote.more && (variant === 'same' || variant === 'assumed')) {
    if (!missing || family) return { ok: false, reason: 'variant' };
    if (!caveats.includes('other-size')) { caveats.push('other-size'); moreOf = true; }
  }
  // Owner ruling 12 (27.11.2026): a whole olive for a cracked one (sameVariant `otherKind`, rules.json variant.axes
  // `_asKind`) is the last resort of a line the chain cannot fill, with the visible caveat 'other-kind' - the ONE
  // difference: with another size, form of sale or an unconfirmed size it is refused. It and a candidate whose names
  // state no kind (`confirm`) are offered only, never applied on their own (`confirmOnly`).
  // (an axis whose two stated values differ by `_mismatchCaveat`: the caveat, confirm-only)
  for (const c of axisNote.caveatsAxis ?? []) if (!caveats.includes(c)) caveats.push(c);
  const confirmOnly = (!!axisNote.confirm && variant === 'assumed') || !!axisNote.caveatsAxis?.length;
  // (refused on 'variant', not 'form': the refusal keeps the engine's order, backend REFUSAL_DEPTH)
  if (formWaived && !(axisNote.otherKind && variant === 'assumed')) return { ok: false, reason: 'variant' };
  if (axisNote.otherKind && variant === 'assumed') {
    if (caveats.length) return { ok: false, reason: 'variant' };
    caveats.push('other-kind');
    // (another lettuce kind, `_otherKindNote`, as a cheaper offer: offered only, like a bigger pack - never applied)
    if (!missing) { if (!axisNote.kindNote) return { ok: false, reason: 'variant' }; offerOnly = true; }
    // (the ONE difference: another lettuce kind of another count - a pair "צמד חסה" for one gambit head - is refused;
    // backend review of bb92e8d)
    if (axisNote.kindNote && headsOf(product, [product.name]) !== headsOf(candidate, [candidate.name, candidateName])) return { ok: false, reason: 'variant' };
  }
  // Ruling 5 (Naor 6.12.2026): in shampoo and conditioner another stated purpose (or one side stating none) is the caveat
  // 'other-purpose', confirm-only - when the purpose is the one difference: the rest of the reading is the same.
  let purposeOffer = false;
  if (variant === 'kind' && !family && !caveats.length && otherPurposeOnly(product, candidate, cNames, r)) { caveats.push('other-purpose'); purposeOffer = true; otherLineOffer = true; }
  if (!purposeOffer && variant !== 'same' && variant !== 'assumed') {
    // Another kind of the concept is never softened (20.11, receipt audit): the same brand's frozen peas are not
    // "another flavour" of its frozen white beans, nor its cauliflower of its peas. Kinds are exclusive (11.10),
    // and ruling 5 (Naor 22.11.2026) keeps it so: the last-resort softening is for a FLAVOUR difference only.
    // Across a family the flavour must match outright (12.10): the other leaf is already the one difference the
    // shopper is asked about. Measured on the 100-basket run, letting the flavour go too tripled the family
    // offers and filled them with tahini cookies for Oreo, guava nectar for orange juice, cinnamon for paprika.
    // Another percent is the one difference of a nearest-percent offer: no other flavour on top of it.
    // In a concept whose flavours are kinds (`variant.flavourIsKind`, ruling 5) another flavour is another kind.
    // (rules.json otherLine, Naor 6.12.2026: in these concepts another line of the same kind - shampoo "שמן מרוקאי משקם"
    // for "קרטין מחזק" - is the caveat 'other-line', confirm-only, on both routes; the one difference: no other caveat
    // with it, never across a family, never a kind, a kind-word or another percent)
    // (on a line the chain cannot fill it may stand beside another size - the one exception to one difference at a time,
    // so a line is never left with a dearer fill than before (backend, 6.12.2026: a kids' toothpaste of another line in a
    // bigger tube); ranked after every single-caveat entry, confirm-only. Never with another form, percent or flavour.)
    const otherLineWith = caveats.length === 0 || (missing && caveats.length === 1 && caveats[0] === 'other-size');
    if (r.otherLine?.has(product.conceptId) && variant !== 'kind' && variant !== 'kindword' && !family && percentGap === null && otherLineWith) {
      caveats.push('other-line');
      otherLineOffer = true;
    } else {
    if (variant === 'kind' || family || !missing || percentGap !== null || r.flavourIsKind?.has(product.conceptId)) return { ok: false, reason: 'variant' };
    // One softening at a time (11.10, from the 100-basket run): a different flavour AND a different pack is no
    // longer the shopper's product - a 4x90 g cucumber Dove was offered a 6-pack of cucumber-and-green-tea, a
    // 500 g peach Yoplait a 6-pack of strawberry tubes. The flavour is what the shopper would notice first.
    // (28.11.2026: nor an unconfirmed percent with it - a flavour the names state differs AND a cocoa share they do not)
    if (caveats.includes('other-size') || caveats.includes('other-form-of-sale') || percentUnknown) return { ok: false, reason: 'variant' };
    // A difference on the concept's own kind-words is a kind in all but name (ruling 5: never a kind, from the same
    // brand too - walnut oil, a walnut pie or mixed nuts are not another flavour of the same brand's walnuts), unless
    // the concept declares its kind-words tastes (`variant.kindwordIsFlavour`: the filling of a Click bag).
    if (variant === 'kindword' && !r.kindwordIsFlavour?.has(product.conceptId)) return { ok: false, reason: 'variant' };
    // Rulings 5 and 6 (Naor 22.11.2026): the brand alone never refuses, so another brand's other flavour is a
    // last-resort stand-in too (the callers rank the shopper's brand first) - but only as the ONE difference, and
    // only a difference the names state:
    //   - no other softening with it: of another brand, a candidate whose size is unconfirmed is refused too
    //     (measured 26.11 on the receipts: a 360 g microwave butter popcorn for an unsized salted one, X139 / X140);
    //   - a flavour cut off the candidate's name is unknown on the candidate's side, never "another flavour";
    //   - a difference on the concept's own kind-words (variant.concepts: walnut oil, mixed nuts or a walnut pie
    //     against walnuts) is a kind in all but name: only the vocabulary's true flavours (variant.words) and the
    //     kinds that are tastes (kindIsFlavour) soften across brands;
    //   - where the vocabulary's words are the product itself (variant.unstatedExcept: a shade of hair dye,
    //     lipstick or nail polish, the scent of a perfume) another brand's word is another product.
    //   - and only in a concept where the flavour is the free dimension of one product (`variant.crossBrandFlavour`,
    //     review of 27.11.2026): in a shelf of named products another brand's "other flavour" is another product
    //     (Cheetos peanut balls for Reese's Nutrageous, Kinder fingers for a Snickers bar). A product with no brand
    //     (produce, an unbranded weighed row) is "another brand" too, so a produce variety is not softened either.
    // The same brand keeps the softening it had before 22.11.2026 (minus the kind-words above).
    if (!sameBrand(product.brand, candidate.brand) && (caveats.length || variant === 'open' || variant === 'kindword' || unstatedExcept(product.conceptId, r) || !r.crossBrandFlavour?.has(product.conceptId))) return { ok: false, reason: 'variant' };
    caveats.push('other-flavour');
    }
  }
  if (percentGap !== null) caveats.push('other-percent');

  if (Number.isFinite(referencePrice) && referencePrice > 0 && Number.isFinite(candidatePrice) && candidatePrice > 0) {
    // Ruling 4 (Naor 22.11.2026, "כן, כולן"): the band is checked on the price per unit of measure - the
    // candidate's price per one of the shopper's packs - so a pack up to OTHER_SIZE_SPAN times the size at the
    // same price per gram is not refused on price (a 1.4 L bottle at 2.8 times a 500 ml one's price). priceBand
    // itself (2) is unchanged. A candidate is refused only when its pack price is outside the band too: per unit
    // alone, a bulk pack that is much cheaper per litre (six 1.5 L sodas against six 500 ml) would now be refused,
    // where ruling 3 wants it shown as the alternative - so the ruling only ever lets more through. Where either
    // size is unknown, or the two cannot be compared, that is the pack-price band as before (conservative).
    const below = (price) => Number.isFinite(price) && price * r.priceBand < referencePrice;
    const outside = (price) => !Number.isFinite(price) || below(price) || price > referencePrice * r.priceBand;
    // Ruling 8: weighed against a box, the band reads the price per kilo on both sides, and only that.
    const perKilo = crossWeight ? weightEquivalent(product, candidate, candidatePrice, 1, 1) : null;
    const measured = bothWeighed || !measures(shopperSize, candidateSize) ? null : sizeRatio(shopperSize, candidateSize);
    const perUnit = measured > 0 ? candidatePrice / measured : null;
    // (an offer inside rules.json sizeBand is another size by design - its pack price is meant to differ: the band reads
    // the price per unit of measure only, and far cheaper per unit is the confirm-only 'much cheaper' of ruling 15 - one
    // 400 g bag at 8.10 for four 80 g at 3.30 is under half a gram's price, not "dearer by the pack"; QA 6.12.2026)
    const bandPerUnit = inSizeBand && perUnit !== null;
    if (crossWeight ? outside(perKilo) : bandPerUnit ? outside(perUnit) : outside(candidatePrice) && (perUnit === null || outside(perUnit))) {
      // Owner ruling 15 (Naor 27.11.2026): the lower side alone is no refusal - the pack price under the band and,
      // where the sizes measure, the price per unit of measure under it too (ruling 4 reads both). A pack under the
      // band whose price per unit is ABOVE it (a tiny pack dear per gram), or the other way round, is outside on the
      // upper side and stays refused, as is everything above the band.
      const lower = crossWeight ? below(perKilo) : bandPerUnit ? below(perUnit) : below(candidatePrice) && (perUnit === null || below(perUnit));
      if (pieceOfferBelowBand({ product, candidate, family, crossWeight, missing, requireSize, sizeUnit, caveats, referencePrice, candidatePrice }, r)) {
        offerOnly = true;
        cheaperPiece = pieceAppliesItself({ product, candidate, candidateName, referencePrice, candidatePrice }, r);
      }
      else if (lower) muchCheaper = true;
      else return { ok: false, reason: 'price-band' };
    }
  }
  // (ruling 6: the fresh/frozen twin is the one difference, with another size at most - never a flavour, line or percent
  // on top of it. Main session 22.12.2026, rules.json stateTwins.withFormOfSale: the other form of sale is the one pair
  // allowed with it - meat's fresh part is weighed and its frozen twin packed, so ruling 6 found nothing for a fat, brain
  // or tongue line. Only a real other form (`otherForm`: weighed against a packed side of stated weight, as the form rules
  // above already demand), both caveats on the offer, confirm-only; any third difference is still refused.)
  const twinForm = stateTwin && otherForm && !!r.stateTwinForm && (!r.stateTwinForm.departments || r.stateTwinForm.departments.has(product.category));
  if (stateTwin && caveats.some((c) => c !== 'other-size' && c !== 'fresh-not-frozen' && c !== 'frozen-not-fresh' && !(twinForm && c === 'other-form-of-sale'))) return { ok: false, reason: 'form' };
  // Rolls and a loaf (Naor 9.12.2026, "כן, בשני הכיוונים"; QA R5 issue 3: Victory filled a 4 x 125 g frena line with a
  // 550 g loaf, plain): in a bread concept (rules.json breadForm) a pack of rolls - more than one piece, each at most
  // rollMaxGrams, or a bare count of pieces - and a loaf - one piece heavier than that - are two forms of the same bread.
  // Either standing in for the other says so ('loaf-for-rolls': the candidate is the loaf) and is confirmOnly on both
  // routes: offered for the shopper's approval, never applied, never in a total until confirmed.
  const breadForm = breadFormSwap(product, candidate, r);
  // Spirits across brands (Naor 9.12.2026, "כן": like beer, only with the shopper's approval; rules.json otherBrandConfirm):
  // a candidate whose brand is not the shopper's - or either brand unknown - says so ('other-line', "סדרה או מותג אחר")
  // and is confirmOnly on both routes.
  // 14.12.2026 (Naor, "Yes, approval too"): another line of the same brand too - Johnnie Walker Red for Black. Only the
  // same line in another size (the two names, without the brand, the size and the unit words, are the same words) is
  // judged as before.
  // 14.12.2026: the same brand in two scripts (Sprite / ספרייט, sameBrandOtherScript) is the same brand; in the
  // brand-only concepts (otherBrandConfirm.brandOnly, sweet soft drinks) another line of the same brand is not asked about.
  const confirmBrand = (r.otherBrandConfirm?.has(product.conceptId) || r.otherBrandOnly?.has(product.conceptId)) && !family
    && (sameBrand(product.brand, candidate.brand) || sameBrandOtherScript(product.brand, [product.name], candidate.brand, cNames));
  if ((r.otherBrandConfirm?.has(product.conceptId) || r.otherBrandOnly?.has(product.conceptId)) && !family
    && (!confirmBrand || (!r.otherBrandOnly?.has(product.conceptId) && !sameSpiritLine(product, candidate)))) {
    if (!caveats.includes('other-line')) caveats.push('other-line');
    otherLineOffer = true;
  }
  if (breadForm) caveats.push(breadForm);
  if (family) caveats.unshift('other-family');
  // `assumed`: the candidate's scent was let through because the shopper's product states none (sameVariant).
  // Not a caveat the shopper reads - the callers only rank such a candidate after every one that matches outright.
  const verdict = caveats.length ? { ok: true, caveats } : { ok: true };
  if (offerOnly || biggerPack) verdict.offerOnly = true;
  if (cheaperPiece) verdict.cheaperPiece = true;
  if (confirmOnly || muchCheaper || percentUnknown || biggerPack || countUnknown || trayForm || otherLineOffer || beyondSpan || stateTwin || breadForm) verdict.confirmOnly = true;
  if (beyondSpan) verdict.beyondSpan = true;
  if (stateTwin) verdict.stateFallback = true;
  if (countUnknown) verdict.countUnknown = true;
  if (bagForm && missing && !family) verdict.bagFallback = true;
  if (weighedForm && missing && !family) verdict.weighedFallback = true;
  if (muchCheaper) verdict.muchCheaper = true;
  if (inSizeBand) { verdict.sizeBand = true; verdict.lineAmountRatio = Math.round(lineAmountRatio * 100) / 100; }
  if (qty !== null) verdict.packs = packs;
  if (exactPieces) verdict.exactPieces = true;
  if (pieceOff) verdict.pieceOutside = true;
  if (lineSpan) verdict.lineSpan = true;
  if (pieceSizes) verdict.pieceSizes = pieceSizes;
  if (moreOf) verdict.moreOf = true;
  if (percentGap !== null) verdict.percentGap = percentGap;
  return variant === 'assumed' || formAssumed ? { ...verdict, assumed: true } : verdict;
}
