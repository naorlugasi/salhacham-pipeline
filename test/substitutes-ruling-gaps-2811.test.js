import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MappingEngine } from '../src/catalog/mapping.js';
import { compareCart, LINE_STATUS } from '../src/pricing/compare.js';
import { findSubstitute, findSubstitutes } from '../src/pricing/substitutes.js';
import { compatible, compileRules, conceptPolicy, variantSignature, rules, RULES_FILE } from '../src/pricing/substituteRules.js';

/**
 * 28.11.2026, receipt audit round 9 (receipt-audit-2026-11-20/phase2, step r9-en-ruling-gaps): three gaps in decided
 * owner rulings, each closed in rules.json and, for the olives, in sameVariant.
 *   (a) Ruling 7 (Naor 22.11.2026: wine and capsules - an exact-kind stand-in, always an offer the shopper confirms):
 *       wine-sparkling was in neither `confirmOnly` nor conceptPolicy 'none', so its stand-ins arrived without
 *       confirmOnly and an apply-all took them. It joins, with its type groups and a sweetness axis.
 *   (b) Ruling 5 (Naor 22.11.2026: the last resort softens a flavour, never a kind): tea-green read no taste in
 *       Earl Grey, so Wissotzky's Earl Grey green tea stood in for its classic Chinese one with no caveat. It gets the
 *       r6 taste axis; tea-green being in variant.flavourIsKind, a stated other taste is refused for every purpose.
 *   (c) Ruling 12 (Naor 27.11.2026: cracked and whole olives are different kinds; whole only as a last resort with a
 *       visible other-kind caveat), finding 138: for a line that states cracked, a candidate that states no cut may be
 *       whole (unknown passes on the shopper's side only) - rules.json `_asKind.unknownCut: other-kind`.
 * Every product name below is a real catalogue or chain name of the 19.11 snapshot.
 */
const r = rules();
const raw = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
const ml = (value, count = 1) => ({ value, unit: 'ml', count });
const units = (count) => ({ value: 1, unit: 'unit', count });
const judge = (sizeUnit, purpose) => (product, candidate, more = {}) => compatible({ product, candidate, requireSize: true, sizeUnit, purpose, qty: 1, ...more }, more.rules ?? r);
const kind = (name, conceptId) => variantSignature(name, r, conceptId).find((w) => w.startsWith('kind:'))?.slice(5) ?? null;

// --- (a) sparkling wine: ruling 7 --------------------------------------------------------------------------------

const DRINKS = 'משקאות';
const fizz = (name, brand = null, size = ml(750)) => ({ name, brand, conceptId: 'wine-sparkling', category: DRINKS, isWeighted: false, size });
const fizzMissing = judge('ml', 'missing');
const fizzCheaper = judge('ml', 'cheaper');

test('ruling 7 gap: sparkling wine is confirmOnly, kept at "none" in the file; vermouth, arak, cider and whiskey are not wine', () => {
  assert.equal(raw.confirmOnly['wine-sparkling'], true);
  assert.equal(raw.conceptPolicy['wine-sparkling'], 'none', 'an older engine must offer nothing');
  assert.equal(conceptPolicy('wine-sparkling', r), 'confirm');
  for (const id of ['wine-red', 'wine-white', 'wine-rose']) assert.equal(conceptPolicy(id, r), 'confirm', id);
  assert.equal(conceptPolicy('arak', r), 'none');
  assert.equal(conceptPolicy('cider', r), 'none');
  for (const id of ['whiskey', 'vermouth', 'liqueur', 'juice-grape']) assert.equal(raw.confirmOnly[id], undefined, id);
  assert.ok(r.variantAxesByConcept.get('wine-sparkling').some((a) => a.id === 'sweetness'));
});

test('ruling 7 gap: the kinds of a sparkling wine - type and colour read before anything else', () => {
  for (const [name, k] of [
    ['מארז אפרול שפריץ + פרוסקו צינזנו כשר', 'gift-set'],
    ['קודורניו זירו מבעבע ללא אלכוהול 750 מל', 'alcohol-free'],
    ['תירוש אדום מבעבע יקבי כרמל', 'grape-juice'],
    ['יין באזז אננס יקבי כרמל', 'cooler'],
    ['משקה מוגז מבוסס יין לבן מתוק BUZZ מנגו', 'cooler'],
    ['אלגרו למברוסקו רוזה 750מ"ל מבעבע', 'lambrusco-rose'],
    ["יין למברוסקו די לואיג'י רוסו דולצ'ה", 'lambrusco'],
    ['מוסקטו ורוד יין רוזה מתוק מבעבע', 'moscato-rose'],
    ['סלקטד מוסקטו לבן מבעבע 750 מל 2016', 'moscato'],
    ['פיזארו רוזה יין מבעבע 750 מ"ל', 'rose'],
    ["קאווה צ'ילינג חצי יבש מבעבע", null],
    ['יין לבן חצי יבש מבעבע גוטה דה מרוויה', null],
  ]) assert.equal(kind(name, 'wine-sparkling'), k, name);
});

test('ruling 7 gap: a sparkling wine that states its sweetness is offered only one that states the same; unknown passes on the shopper side only', () => {
  const gota = fizz('יין לבן חצי יבש מבעבע גוטה דה מרוויה', null, ml(700));
  // the integrate-r8 pair: the same kind (semi-dry white cava) - still offered, now confirm-only through the policy
  assert.deepEqual(fizzMissing(gota, fizz("קאווה צ'ילינג חצי יבש מבעבע"), { rules: r }).ok, true);
  assert.equal(fizzMissing(gota, fizz("קאווה צ'ילינג יבש מבעבע")).reason, 'variant', 'dry is not semi-dry');
  assert.equal(fizzMissing(gota, fizz('בלו ווין מבעבע זהב 750מל')).reason, 'variant', 'a candidate that states no sweetness is unknown');
  assert.equal(fizzMissing(gota, fizz('ארטמיבסקה יין מבעבע לבן חצי מתוק 750 מ"ל')).reason, 'variant');
  // brut is dry; 'חצי ברוט' states neither
  assert.equal(fizzMissing(fizz('קאווה איבריקה לבן יבש750'), fizz('יין מבעבע קודורניו קלאסיקו ברוט 750 מל')).ok, true);
  assert.equal(fizzMissing(fizz('קאווה איבריקה לבן יבש750'), fizz('יין מבעבע חצי ברוט ע')).reason, 'variant');
  assert.equal(fizzMissing(fizz('יין לבן מתוק מבעבע 7'), fizz('ארטמיבסקה יין מבעבע לבן מתוק 750 מ"ל')).ok, true);
  // a shopper's wine that states no sweetness accepts any the kinds allow
  assert.equal(fizzMissing(fizz('יין פאבולינו פרוסקו 750 מ"ל'), fizz('יין פרוסקו ברוט 750 מל')).ok, true);
  // colour and type: never a red lambrusco for a rosé one, never a gift set, an alcohol-free drink or a tirosh
  assert.equal(fizzMissing(fizz('אלגרו למברוסקו רוזה 750מ"ל מבעבע'), fizz("יין למברוסקו די לואיג'י רוסו דולצ'ה")).reason, 'variant');
  assert.equal(fizzMissing(fizz('יין פרוסקו ברוט 750 מל'), fizz('מארז אפרול שפריץ + פרוסקו צינזנו כשר')).reason, 'variant');
  assert.equal(fizzMissing(fizz('יין מבעבע קודורניו קלאסיקו ברוט 750 מל'), fizz('קודורניו זירו מבעבע ללא אלכוהול 750 מל')).ok, false, 'the diet rules refuse it too');
  assert.equal(fizzMissing(fizz('יין לבן מתוק מבעבע 7'), fizz('תירוש אדום מבעבע יקבי כרמל')).reason, 'variant');
  // an engine that predates the axis read no sweetness at all
  const before = structuredClone(raw);
  delete before.variant.axes['wine-sparkling'];
  assert.equal(fizzCheaper(gota, fizz("קאווה צ'ילינג יבש מבעבע"), { rules: compileRules(before) }).ok, true);
});

let code = 7100000028001;
const product = (o) => ({ unit: "יח'", isWeighted: false, aliases: [], privateLabelOf: null, basePrice: 45, brand: null, gtin: String(code++), category: DRINKS, ...o });
const row = (p, price) => ({ storeItemId: `S_${p.id}`, gtin: p.gtin, code: p.gtin, name: p.name, price, isWeighted: p.isWeighted, unit: p.unit, inStock: true, promotions: [] });
const chains = [{ id: 'chainW', name: 'W', branches: [{ id: 'w1', name: 'Branch', city: 'תל אביב' }] }];
const F = {
  gota: product({ id: 'gota', name: 'יין לבן חצי יבש מבעבע גוטה דה מרוויה', conceptId: 'wine-sparkling', size: ml(700) }),
  chilling: product({ id: 'chilling', name: "קאווה צ'ילינג חצי יבש מבעבע", conceptId: 'wine-sparkling', size: ml(750) }),
  chillingDry: product({ id: 'chilling-dry', name: "קאווה צ'ילינג יבש מבעבע", conceptId: 'wine-sparkling', size: ml(750) }),
};

test('ruling 7 gap: a missing sparkling wine is offered the same kind for the shopper to confirm, never applied; no cheaper offer', () => {
  const products = Object.values(F);
  const mapping = new MappingEngine({ products, catalogs: { chainW: { items: [row(F.chilling, 39.9), row(F.chillingDry, 34.9)] } }, strictGtin: true });
  const args = { product: F.gota, qty: 1, chainId: 'chainW', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: 45 };
  assert.deepEqual(findSubstitutes(args).map((e) => e.product.id), ['chilling'], 'the semi-dry cava only - not the dry one');
  for (const apply of ['ask', 'auto']) {
    const line = compareCart({ cart: { lines: [{ productId: F.gota.id, qty: 1 }] }, chains, mapping, substitutes: { policy: 'cheapest', apply } }).rows[0].lines[0];
    assert.equal(line.status, LINE_STATUS.MISSING, `apply ${apply}: never filled in on its own`);
    assert.equal(line.lineTotal, 0);
    assert.equal(line.alternative?.productId, 'chilling');
    assert.equal(line.alternative.confirmOnly, true);
  }
  const sold = new MappingEngine({ products, catalogs: { chainW: { items: [row(F.gota, 45), row(F.chilling, 29.9)] } }, strictGtin: true });
  assert.equal(findSubstitute({ ...args, mapping: sold, purpose: 'cheaper' }), null, 'a sparkling wine the chain sells gets no cheaper offer');
});

// --- (b) green tea: ruling 5 -------------------------------------------------------------------------------------

const tea = (name, brand, count) => ({ name, brand, conceptId: 'tea-green', category: DRINKS, isWeighted: false, size: units(count) });
const teaMissing = judge('unit', 'missing');
const teaCheaper = judge('unit', 'cheaper');
const classic = tea('תה ירוק סיני קלאסי ויסוצקי 25 יחידות', 'ויסוצקי', 25);

test('ruling 5 gap: tea-green reads its taste as one set; "classic" is a taste of its own, the origin and the pack are not', () => {
  const axis = r.variantAxesByConcept.get('tea-green').find((a) => a.id === 'taste');
  assert.equal(axis.taste, true);
  assert.equal(axis.unknownPasses, true);
  assert.equal(raw.variant.flavourIsKind.concepts.includes('tea-green'), true, 'the taste of a green tea is its kind (ruling 5 as built)');
});

test('ruling 5 gap: Earl Grey is never the classic green tea - not for a missing line, not as a cheaper offer, not from the same brand', () => {
  const earlGrey = tea('תה ירוק ארל גריי ויסוצקי 25 יחידות', 'ויסוצקי', 25);
  assert.equal(teaMissing(classic, earlGrey).reason, 'variant');
  assert.equal(teaCheaper(classic, earlGrey).reason, 'variant');
  assert.equal(teaMissing(earlGrey, classic).reason, 'variant', 'and back');
  assert.equal(teaMissing(classic, tea('תה ירוק צאי מסאלה 25 שקיקים 1.5 גרם', 'ויסוצקי', 25)).reason, 'variant');
  // the plain tea of another name, and a tea that states no taste, still stand in (unknown passes on both sides)
  assert.equal(teaMissing(classic, tea('תה ירוק קלאסי 25 יח רמי לוי', null, 25)).ok, true);
  assert.equal(teaMissing(classic, tea('תה ירוק 20 שקיקים', null, 25)).ok, true);
  // (one way: a shopper's tea that states no taste accepts the Earl Grey, as before - unknown passes on the shopper side)
  assert.equal(teaMissing(tea('תה ירוק 20 שקיקים', null, 25), earlGrey).ok, true);
  // an engine that predates the axis: the Earl Grey was the same product
  const before = structuredClone(raw);
  delete before.variant.axes['tea-green'];
  assert.equal(teaCheaper(classic, earlGrey, { rules: compileRules(before) }).ok, true);
});

test('ruling 5 gap: lemon and lemongrass are two tastes; the same blend under a shorter chain name still matches', () => {
  const verbena = tea('תה ירוק לימונית ולואיזה ויסוצקי 25 יחידות', 'ויסוצקי', 25);
  assert.equal(teaMissing(verbena, tea('תה ירוק עם לימון 25 שק TWININGS', 'טווינינגס', 25)).reason, 'variant');
  assert.equal(teaMissing(verbena, tea('תה ירוק לימונית ולואיזה 25 יח רמי לוי', null, 25)).ok, true);
  // a blend is its whole set: mint-and-melissa is not mint
  assert.equal(teaMissing(tea('תה גרינפילד ירוק נענע ומליסה 25 שקי 37.5 גר', 'גרינפילד', 25), tea('תה ירוק נענע ויסוצקי 25 יחידות', 'ויסוצקי', 25)).reason, 'variant');
});

// --- (c) olives: ruling 12, a candidate that states no cut -------------------------------------------------------

const PANTRY = 'שימורים';
const weighed = (name, brand = null) => ({ name, brand, conceptId: 'olives', category: PANTRY, isWeighted: true, size: null });
const oliveMissing = (p, c, more = {}) => compatible({ product: p, candidate: c, requireSize: true, sizeUnit: 'g', purpose: 'missing', qty: 1, ...more }, more.rules ?? r);
const oliveCheaper = (p, c, more = {}) => compatible({ product: p, candidate: c, requireSize: true, sizeUnit: 'g', purpose: 'cheaper', qty: 1, ...more }, more.rules ?? r);
const syrianCracked = weighed('זית סורי שבור');
const card = weighed('זיתים');
const lastResort = { ok: true, caveats: ['other-kind'], assumed: true, confirmOnly: true, packs: 1 };

test('ruling 12 gap: the key compiles, and a bad one is refused', () => {
  const asKind = r.variantAxesByConcept.get('olives').find((a) => a.id === 'cut').asKind;
  assert.equal(asKind.unknownCutOtherKind, true);
  assert.ok(asKind.mix.length >= 4);
  const bad = (edit) => { const copy = structuredClone(raw); edit(copy.variant.axes.olives.cut._asKind); return () => compileRules(copy); };
  assert.throws(bad((k) => { k.unknownCut = 'assumed'; }), /unknownCut/);
  assert.throws(bad((k) => { k.mixWords = 'חרוז'; }), /mixWords/);
});

test('ruling 12 gap (finding 138): for a cracked line a candidate that states no cut is the last resort other-kind, never a cheaper offer', () => {
  // shufersal's card row, yochananof's Syrian/Moroccan row, the counter row that names no kind
  assert.deepEqual(oliveMissing(syrianCracked, card, { candidateName: 'זית סורי במשקל' }), lastResort);
  assert.deepEqual(oliveMissing(syrianCracked, weighed('זית סורי/מרוקאי במשק')), lastResort);
  assert.deepEqual(oliveMissing(syrianCracked, weighed('זית סופר ממוט במשקל')), lastResort);
  assert.equal(oliveCheaper(syrianCracked, card, { candidateName: 'זית סורי במשקל' }).reason, 'variant');
  assert.equal(oliveCheaper(syrianCracked, weighed('זית סורי/מרוקאי במשק')).reason, 'variant');
  // the one difference: with another softening it is refused
  assert.equal(oliveMissing({ ...syrianCracked, isWeighted: false, size: { value: 215, unit: 'g', count: 1 } }, { ...weighed('זיתים סורי 560 גרם'), isWeighted: false, size: { value: 560, unit: 'g', count: 1 } }).ok, false);
  // a candidate that states cracked is still the same kind; one that states it beside pitted is not (a tray)
  assert.deepEqual(oliveMissing(syrianCracked, card, { candidateName: 'זית שבור' }), { ok: true, packs: 1 });
  assert.equal(oliveMissing(syrianCracked, weighed('זית מבוקע/חרוזית/יוו')).reason, 'variant');
  assert.equal(oliveCheaper(syrianCracked, weighed('זית מבוקע/חרוזית/יוו')).reason, 'variant');
  // a line that states no cut is unchanged: the Syrian olive is the same kind as before
  assert.deepEqual(oliveMissing(weighed('זית סורי'), card, { candidateName: 'זית סורי במשקל' }), { ok: true, packs: 1 });
  assert.deepEqual(oliveCheaper(weighed('זית סורי'), weighed('זית סורי/מרוקאי במשק')), { ok: true, packs: 1 });
  // an engine without the key: judged by the kind, as on 27.11
  const before = structuredClone(raw);
  delete before.variant.axes.olives.cut._asKind.unknownCut;
  delete before.variant.axes.olives.cut._asKind.mixWords;
  assert.deepEqual(oliveMissing(syrianCracked, weighed('זית סורי/מרוקאי במשק'), { rules: compileRules(before) }), { ok: true, packs: 1 });
});

let oliveCode = 7100000028101;
const olive = (o) => ({ unit: 'ק"ג', isWeighted: true, aliases: [], privateLabelOf: null, basePrice: 70, brand: null, gtin: String(oliveCode++), category: PANTRY, conceptId: 'olives', size: null, ...o });
const O = {
  syrian: olive({ id: 'syrian-cracked', name: 'זית סורי שבור' }),
  cracked: olive({ id: 'cracked', name: 'זית שבור' }),
  // (yochananof's row; shufersal's 'זית סורי במשקל' would be taken by the legacy mapping's fuzzy name match itself)
  syrianPlain: olive({ id: 'syrian-plain', name: 'זית סורי/מרוקאי במשק' }),
  mix: olive({ id: 'mix', name: 'זית מבוקע/חרוזית/יוו' }),
};
const oliveItem = (p, price) => ({ storeItemId: `S_${p.id}`, gtin: p.gtin, code: p.gtin, name: p.name, price, isWeighted: true, unit: 'ק"ג', inStock: true, promotions: [] });
const oliveMapping = (items) => new MappingEngine({ products: Object.values(O), catalogs: { chainW: { items: items.map(([p, price]) => oliveItem(p, price)) } }, strictGtin: true });
const oliveLine = (mapping, apply) => compareCart({ cart: { lines: [{ productId: O.syrian.id, qty: 1 }] }, chains, mapping, substitutes: { policy: 'cheapest', apply } }).rows[0].lines[0];
const oliveArgs = (mapping) => ({ product: O.syrian, qty: 1, chainId: 'chainW', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: 70 });

test('ruling 12 gap engine: a stated cracked olive leads over a cheaper Syrian one that states no cut', () => {
  const mapping = oliveMapping([[O.syrianPlain, 58], [O.cracked, 69], [O.mix, 69]]);
  assert.deepEqual(findSubstitutes(oliveArgs(mapping)).map((e) => e.product.id), ['cracked'], 'the last resort and the tray are not list members');
  const pick = findSubstitute({ ...oliveArgs(mapping), scope: 'concept' });
  assert.equal(pick.product.id, 'cracked');
  assert.equal(pick.caveats, undefined);
});

test('ruling 12 gap engine: with no stated cracked olive the Syrian one is offered with other-kind for the shopper to confirm, never applied', () => {
  const mapping = oliveMapping([[O.syrianPlain, 58], [O.mix, 69]]);
  for (const apply of ['ask', 'auto']) {
    const line = oliveLine(mapping, apply);
    assert.equal(line.status, LINE_STATUS.MISSING, apply);
    assert.equal(line.lineTotal, 0, apply);
    assert.equal(line.alternative?.productId, 'syrian-plain', apply);
    assert.deepEqual(line.alternative.caveats, ['other-kind'], apply);
    assert.equal(line.alternative.confirmOnly, true, apply);
  }
});
