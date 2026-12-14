import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MappingEngine } from '../src/catalog/mapping.js';
import { findSubstitute, findSubstitutes } from '../src/pricing/substitutes.js';
import { compatible, compileRules, sharedTastes, rules } from '../src/pricing/substituteRules.js';

/**
 * 27.11.2026 - receipt audit, phase 2 (step r3-en-kind-taste-brand). Taste vocabulary that misranked a valid
 * stand-in:
 *
 *  1. Lemon-lime holds lemon (findings 325, 608): `variant.compounds`. A lemon-lime soda of one brand and a lemon
 *     soda of another are the same taste in every concept, not only inside soda-lemon-lime.
 *  2. Among the last resort's other flavours, one that shares a taste word with the shopper's comes first
 *     (`sharedTastes`, lastResortOrder): mint-lime before berries or plain soda for a lemon-lime soda. The maker
 *     tier of ruling 6 stays in front of it.
 *  3. Fine peas and garden peas (finding 336): a `variant.axes` axis of frozen-vegetables.
 * Every name below is a real chain or catalogue name.
 */
const r = rules();
const ml = (value) => ({ value, unit: 'ml', count: 1 });
const g = (value) => ({ value, unit: 'g', count: 1 });
const soda = (id, name, brand, basePrice = 3.9) => ({ id, gtin: id, name, brand, conceptId: 'water-soda', category: 'משקאות', isWeighted: false, size: ml(1500), basePrice, aliases: [] });
const LEMON_LIME = soda('7290000136899', 'סודה לימון ליים 1.5 בודד', null, 3.5);
const LEMON = soda('7290019056126', "שוופס סודה לימון 1.5 ל' בק' בודד", 'שוופס');
const NANA_LIME = soda('7290019056133', 'שוופס סודה נענע ליים', 'שוופס', 3.8);
const PLAIN = soda('7290019056119', 'סודה שוופס 1.5 ליטר', 'שוופס');
const BERRIES = soda('7290019056157', 'שוופס סודה פירות יער', 'שוופס', 3.3);
const missing = (product, candidate) => compatible({ product, candidate, requireSize: true, sizeUnit: 'ml', purpose: 'missing' });

test('variant.compounds: lemon-lime holds lemon, in water-soda too', () => {
  assert.deepEqual(missing(LEMON_LIME, LEMON), { ok: true });
  // one way only (review of r3-en-kind-taste-brand): a lemon shopper's lemon-lime candidate is another flavour
  assert.deepEqual(missing({ ...LEMON, brand: null }, { ...LEMON_LIME, brand: 'מי עדן' }).caveats, ['other-flavour']);
  // lime alone, mint-lime, lemon-mint and plain soda are other flavours, as before
  assert.deepEqual(missing(LEMON_LIME, NANA_LIME).caveats, ['other-flavour']);
  assert.deepEqual(missing(LEMON_LIME, soda('1', 'סודה ליים 1.5 ליטר', 'שוופס')).caveats, ['other-flavour']);
  assert.deepEqual(missing(LEMON_LIME, soda('2', 'סודה לימון נענע 1.5 ליטר', 'שוופס')).caveats, ['other-flavour']);
  assert.deepEqual(missing(LEMON_LIME, PLAIN).caveats, ['other-flavour']);
  // nor is a cheaper lemon-lime bottle the same taste as a lemon line: no caveat-free cheaper offer
  assert.notDeepEqual(compatible({ product: LEMON, candidate: { ...LEMON_LIME, brand: 'שוופס' }, requireSize: true, sizeUnit: 'ml', purpose: 'cheaper' }), { ok: true });
  assert.deepEqual(compatible({ product: { ...LEMON_LIME, brand: 'שוופס' }, candidate: LEMON, requireSize: true, sizeUnit: 'ml', purpose: 'cheaper' }), { ok: true });
});

test('variant.compounds, juices: a lemon juice shopper gets no caveat-free lemon-lime juice; the other way it holds', () => {
  const juice = (id, name, brand) => ({ id, gtin: id, name, brand, conceptId: 'juice-lemon', category: 'משקאות', isWeighted: false, size: ml(250), basePrice: 6, aliases: [] });
  const lemonJuice = juice('1', 'מיץ לימון טבעי יד מרדכי 250', 'יד מרדכי');
  const lemonLimeJuice = juice('2', 'מיץ לימון ליים 250 מל גונץ', 'גונץ');
  assert.notDeepEqual(missing(lemonJuice, lemonLimeJuice), { ok: true });
  assert.deepEqual(missing(lemonLimeJuice, lemonJuice), { ok: true });
});

test('variant.joined: a run-together lemon-mint is lemon and mint, never lemon-lime (review of r3-en-kind-taste-brand)', () => {
  const lemonade = (id, name, brand) => ({ id, gtin: id, name, brand, conceptId: 'soda-lemonade', category: 'משקאות', isWeighted: false, size: ml(400), basePrice: 6, aliases: [] });
  const lemonLime = lemonade('3503780005540', 'נקטר ליים לימון גרני', 'גרני');
  const lemonMint = lemonade('7290001045633', 'מיץ לימונענע 400 מ"ל פרימור', 'פרימור');
  const spaced = lemonade('7290110114916', 'פריגת סחוט לימון נענע 400 מ"ל', 'פריגת');
  // the run-together word reads the two tastes, as the spaced one does
  assert.equal(sharedTastes(spaced, lemonMint, null, r), 2);
  // (another brand: 'other-line', confirm-only since 14.12.2026 - Naor, sweet soft drinks across brands)
  assert.deepEqual(missing(spaced, lemonMint), { ok: true, caveats: ['other-line'], confirmOnly: true });
  // and the compound never lifts it to lemon-lime: another flavour, not a caveat-free stand-in
  assert.notDeepEqual(missing(lemonLime, lemonMint), { ok: true });
  // prefixed, too ("ולימונענע")
  assert.equal(sharedTastes(spaced, lemonade('9', 'משקה קל ולימונענע 400 מ"ל', 'פריגת'), null, r), 2);
});

test('variant.joined: the loader refuses an entry that is not one word of two or more parts', () => {
  const raw = JSON.parse(readFileSync(new URL('../config/substitutes/rules.json', import.meta.url), 'utf8'));
  const withJoined = (joined) => compileRules({ ...raw, variant: { ...raw.variant, joined } });
  assert.throws(() => withJoined({ 'לימון נענע': ['לימון', 'נענע'] }), /variant\.joined/);
  assert.throws(() => withJoined({ 'לימונענע': ['לימון'] }), /variant\.joined/);
  assert.equal(withJoined({}).variantJoined.length, 0);
});

test('variant.compounds: the loader refuses an entry whose covers is not a proper part of all', () => {
  const raw = JSON.parse(readFileSync(new URL('../config/substitutes/rules.json', import.meta.url), 'utf8'));
  const withCompounds = (compounds) => compileRules({ ...raw, variant: { ...raw.variant, compounds } });
  assert.throws(() => withCompounds([{ all: ['לימון'], covers: ['לימון'] }]), /variant\.compounds/);
  assert.throws(() => withCompounds([{ all: ['לימון', 'ליים'], covers: ['תפוז'] }]), /variant\.compounds/);
  assert.throws(() => withCompounds([{ all: ['לימון', 'ליים'], covers: ['לימון', 'ליים'] }]), /variant\.compounds/);
  assert.equal(withCompounds([]).variantCompounds.length, 0);
});

test('sharedTastes: the taste words a candidate shares with the shopper, never the brand', () => {
  assert.equal(sharedTastes(LEMON_LIME, NANA_LIME, null, r), 1);
  assert.equal(sharedTastes(LEMON_LIME, BERRIES, null, r), 0);
  assert.equal(sharedTastes(LEMON_LIME, PLAIN, null, r), 0);
  assert.equal(sharedTastes(PLAIN, NANA_LIME, null, r), 0, 'a shopper that states no taste shares none');
  // the chain's own name counts too
  assert.equal(sharedTastes(LEMON_LIME, { ...PLAIN, name: 'סודה שוופס' }, 'סודה שוופס ליים 1.5 ליטר', r), 1);
  // the shopper's catalogue name speaks first: one chain's long name stating the base of the shelf (the milk
  // chocolate of every Click bag) is no taste of the shopper's (receipt audit C861: Click Oogi stays first)
  const click = { name: 'קליק ביסקוויט 65 גרם', names: ['חטיף ביסקויט שוקולד חלב 65 גר קליק'], brand: 'קליק', conceptId: 'chocolate-filled-snack', category: 'חטיפים וממתקים' };
  assert.equal(sharedTastes(click, { name: 'קליק שקית קוקומן שוקו שוקו 65 גרם', brand: 'קליק' }, 'קליק קוקומן בטעם שוקו שוקו', r), 0);
  // the chains' names speak when the catalogue name states no taste
  assert.equal(sharedTastes({ ...LEMON_LIME, name: 'סודה 1.5 בודד', names: ['סודה לימון ליים 1.5'] }, NANA_LIME, null, r), 1);
});

const item = (p, price) => ({ storeItemId: `C_${p.id}`, gtin: p.gtin, code: p.gtin, name: p.name, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [] });
const ask = (shopper, ...stock) => {
  const mapping = new MappingEngine({ products: [shopper, ...stock.map(([p]) => p)], catalogs: { hazihinam: { items: stock.map(([p, price]) => item(p, price)) } }, strictGtin: true });
  return { product: shopper, qty: 1, chainId: 'hazihinam', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: shopper.basePrice };
};

test('finding 325 (hazihinam): of the other flavours, mint-lime leads for lemon-lime, not the cheaper berries', () => {
  const best = findSubstitute(ask(LEMON_LIME, [PLAIN, 3.6], [BERRIES, 3.3], [NANA_LIME, 3.6]));
  assert.equal(best.product.id, NANA_LIME.id);
  assert.deepEqual(best.caveats, ['other-flavour']);
  // the last resort is no list member (14.10): the list stays the same product only
  assert.deepEqual(findSubstitutes(ask(LEMON_LIME, [PLAIN, 3.6], [BERRIES, 3.3], [NANA_LIME, 3.6])), []);
});

test('finding 325 (carrefour, yochananof): the lemon soda of another brand is the stand-in, caveat-free, before any other flavour', () => {
  const args = ask(LEMON_LIME, [PLAIN, 3.9], [NANA_LIME, 3.9], [LEMON, 3.9], [BERRIES, 3.3]);
  const best = findSubstitute(args);
  assert.equal(best.product.id, LEMON.id);
  assert.equal(best.caveats, undefined);
  assert.deepEqual(findSubstitutes(args).map((e) => e.product.id), [LEMON.id]);
});

test('lastResortOrder: the shopper\'s brand still comes before a shared taste of another brand (ruling 6)', () => {
  const shopper = soda('3', 'שוופס סודה לימון ליים 1.5 ליטר', 'שוופס');
  const otherBrandNanaLime = soda('4', 'סודה נענע ליים 1.5 ליטר מי עדן', 'מי עדן', 3.0);
  const best = findSubstitute(ask(shopper, [BERRIES, 3.3], [otherBrandNanaLime, 3.0]));
  assert.equal(best.product.id, BERRIES.id);
  // inside the shopper's brand, the shared taste first
  assert.equal(findSubstitute(ask(shopper, [BERRIES, 3.3], [NANA_LIME, 3.8], [otherBrandNanaLime, 3.0])).product.id, NANA_LIME.id);
});

const frozen = (id, name, brand, grams, basePrice) => ({ id, gtin: id, name, brand, conceptId: 'frozen-vegetables', category: 'מעדנייה', isWeighted: false, size: g(grams), basePrice, aliases: [] });
const FINE = frozen('7290004537265', 'אפונה עדינה מוקפאת', 'שדה בשקית', 600, 13.9);
const GARDEN = frozen('7290019981695', 'אפונת גינה ערוגות 80', 'הוראפרוסט', 800, 13.9);
const FINE_OTHER = frozen('7290019981688', 'אפונה עדינה ערוגות 6', 'הוראפרוסט', 600, 15.9);
const PLAIN_PEAS = frozen('7290020431035', 'אפונה קפואה 700 גרם יכין', 'יכין', 700, 12.9);
const frozenMissing = (product, candidate) => compatible({ product, candidate, requireSize: true, sizeUnit: 'g', purpose: 'missing' });

test('frozen-vegetables grade axis: fine and garden peas are refused for each other; a bag that states neither passes', () => {
  assert.deepEqual(frozenMissing(FINE, GARDEN), { ok: false, reason: 'variant' });
  assert.deepEqual(frozenMissing(GARDEN, FINE), { ok: false, reason: 'variant' });
  assert.deepEqual(frozenMissing(FINE, FINE_OTHER), { ok: true });
  assert.equal(frozenMissing(FINE, PLAIN_PEAS).ok, true, '_unknown: pass - a silent bag stays a stand-in (20.11)');
  assert.equal(frozenMissing(PLAIN_PEAS, GARDEN).ok, true, 'a shopper that states no grade accepts both');
  // the same word for green beans: one grade never joins two kinds (fine beans are no fine peas)
  assert.equal(frozenMissing(frozen('5', 'שעועית עדינה שלמה 600 גר סנפרוסט', 'סנפרוסט', 600, 12), frozen('6', 'אפונה עדינה סנפרוסט 600 גרם', 'סנפרוסט', 600, 12)).ok, false);
});

test('finding 336 (osherad): the fine peas 600 g lead, not the bigger and cheaper garden peas', () => {
  const mapping = new MappingEngine({ products: [FINE, GARDEN, FINE_OTHER], catalogs: { osherad: { items: [item(GARDEN, 13.9), item(FINE_OTHER, 15.9)] } }, strictGtin: true });
  const args = { product: FINE, qty: 1, chainId: 'osherad', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: 13.9 };
  assert.equal(findSubstitute(args).product.id, FINE_OTHER.id);
  assert.deepEqual(findSubstitutes(args).map((e) => e.product.id), [FINE_OTHER.id]);
});
