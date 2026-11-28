import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadConcepts } from '../src/catalog/concepts.js';
import { compatible, compileRules, sameBrand, rules, RULES_FILE } from '../src/pricing/substituteRules.js';

/**
 * 27.11.2026, receipt audit round 6 (receipt-audit-2026-11-20/phase2, step r6-en-crispbread-flavours), findings 858 and
 * 1160; ruling 5 (Naor 22.11.2026, "כן, כולן"): the last-resort other-flavour softening is for a FLAVOUR difference
 * only, never a KIND difference.
 *   - A taste axis (`variant.axes.<concept>.<axis>._mismatch: "other-flavour"`): the taste of a crispbread - the
 *     vegetable, the seasoning, the salt, the plain one - that the names state only sometimes. Read only when both sides
 *     state one (`_unknown: pass`); a stated conflict is a flavour difference: refused as a cheaper offer, offered as
 *     'other-flavour' for a missing line under the flavour rules (the same brand only, no other softening with it).
 *     Every taste a name states is read, as one set (potato AND beet).
 *   - sameBrand: a geresh or quote inside a word is a spelling ("אנרג'י" / "אנרגי"), so the same maker's other taste is
 *     the same brand's.
 * Every product name below is a real catalogue or chain name of the 19.11 snapshot.
 */
const r = rules();
const raw = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
const BREAD = 'לחם ומאפים';
const g = (value, count = 1) => ({ value, unit: 'g', count });
const crisp = (name, brand, grams, more = {}) => ({ name, brand, conceptId: 'crispbread-mixed-grain', category: BREAD, isWeighted: false, size: g(grams), ...more });
const missing = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: true, sizeUnit: 'g', purpose: 'missing', ...more });
const cheaper = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: true, sizeUnit: 'g', purpose: 'cheaper', ...more });

// The shopper's line of R5 rows 8, 9, 12 and 13 (basket qty 4), with the names the chains give its barcode.
const potatoBeet = crisp('פריכיות משולשות-תפו"א וסלק אנרג\'י 30 גרם', "אנרג'י", 30, { manufacturer: 'פרח', names: ['פריכיות תפוחי אדמה', 'פריכיות תפוח אדמה, אורז, סלק ומלח ים', 'פריכיות משולשות תפוא וסלק 30 גר'] });
const seaSalt = crisp('פריכיות חומוס, אורז, קינואה, עדשים שחורות ומלח ים', 'אנרגי', 30, { manufacturer: 'פרח' });
const ardoPlain = crisp('חטיף פריכיות טבעיARDO 30', 'פרח תעשיות מזון בע"מ', 30);
const fitnessGrains = crisp('פיטנס פריכיות דקות מיקס שלושה דגנים וקינואה', 'פיטנס', 80, { manufacturer: 'פרח' });
const fitnessBeetPea = crisp('פיטנס פריכיות דקות מיקס דגנים, אפונה וסלק', 'פיטנס', 80, { manufacturer: 'פרח' });

test('rules.json: a taste axis lets an unknown candidate pass, and every concept it names exists', () => {
  const ids = new Set(loadConcepts().map((c) => c.id));
  let tasteAxes = 0;
  for (const [id, axes] of Object.entries(raw.variant.axes)) {
    if (id.startsWith('_')) continue;
    for (const [axisId, values] of Object.entries(axes)) {
      if (axisId.startsWith('_') || values._mismatch === undefined) continue;
      tasteAxes += 1;
      assert.ok(ids.has(id), `variant.axes.${id} is not a concept`);
      assert.equal(values._mismatch, 'other-flavour', `variant.axes.${id}.${axisId}`);
      assert.equal(values._unknown, 'pass', `variant.axes.${id}.${axisId}`);
    }
  }
  assert.ok(raw.variant.axes['crispbread-mixed-grain'].taste, 'crispbread-mixed-grain has its taste axis');
  assert.ok(tasteAxes >= 1);
});

test('compileRules: `_mismatch` takes other-flavour only, and only on an axis whose unknown candidate passes', () => {
  assert.throws(() => compileRules({ variant: { axes: { x: { t: { _unknown: 'pass', _mismatch: 'kind', a: ['א'] } } } } }), /_mismatch/);
  assert.throws(() => compileRules({ variant: { axes: { x: { t: { _mismatch: 'other-flavour', a: ['א'] } } } } }), /_unknown: pass/);
  assert.throws(() => compileRules({ variant: { axes: { x: { t: { _unknown: 'pass', _shopperUnknown: 'refuse', _mismatch: 'other-flavour', a: ['א'] } } } } }), /refuses an unknown shopper|_mismatch/);
  const compiled = compileRules({ variant: { axes: { x: { t: { _unknown: 'pass', _mismatch: 'other-flavour', a: ['א'] } } } } });
  assert.equal(compiled.variantAxesByConcept.get('x')[0].taste, true);
});

test('finding 1160: the same brand\'s sea-salt triangle stands in for the potato-and-beet one as other-flavour, never as the same', () => {
  // Victory's name for the candidate: "אנרג'י פריכיות משולשות מלח". The brand field is spelled "אנרגי" there.
  const v = missing(potatoBeet, seaSalt, { candidateName: "אנרג'י פריכיות משולשות מלח", qty: 4 });
  assert.deepEqual(v, { ok: true, caveats: ['other-flavour'], packs: 4 });
  // never claimed as the same thing for less
  assert.deepEqual(cheaper(potatoBeet, seaSalt), { ok: false, reason: 'variant' });
  // the same brand's potato-pea-sea-salt one: potato is shared, the set of tastes is not
  const potatoPea = crisp('פריכיות תפוחי אדמה, אורז, אפונה ירוקה בתיבול מלח ים', "אנרג'י", 30);
  assert.deepEqual(missing(potatoBeet, potatoPea), { ok: true, caveats: ['other-flavour'] });
});

test('finding 858: the plain ARDO triangle is not a cheaper offer for the potato-and-beet line, nor another maker\'s stand-in', () => {
  assert.deepEqual(cheaper(potatoBeet, ardoPlain, { candidateName: 'חטיף פריכיות טבעיARDO 30' }), { ok: false, reason: 'variant' });
  // another brand's other taste: crispbread is not a crossBrandFlavour concept
  assert.deepEqual(missing(potatoBeet, ardoPlain), { ok: false, reason: 'variant' });
  // "טבעי" is the plain taste of a line that has others: ARDO's sea-salt one is its other flavour
  const ardoSalt = crisp('פריכיות משולש מלח ים30גר', 'פרח תעשיות מזון בע"מ', 30);
  assert.deepEqual(missing(ardoPlain, ardoSalt), { ok: true, caveats: ['other-flavour'] });
  assert.deepEqual(cheaper(ardoPlain, ardoSalt), { ok: false, reason: 'variant' });
});

test('a name that states no taste is unknown on either side: the Fitness grain crispbread stays the osherad stand-in (X288, X292, X499)', () => {
  assert.deepEqual(missing(potatoBeet, fitnessGrains, { candidateName: 'פריכיות דקות מיקס 3', qty: 4 }), { ok: true, caveats: ['other-size'], packs: 2 });
  // its sibling states pea and beet: another taste of another brand, refused
  assert.deepEqual(missing(potatoBeet, fitnessBeetPea, { candidateName: 'פריכיות דקות דגנים א' }), { ok: false, reason: 'variant' });
  // the shopper's side: a crispbread whose names state no taste accepts the sea-salt one, as before
  const plainGrains = crisp('פריכיות דגנים פרח תעשיות מזון 120 גרם', 'פרח', 120);
  const salt120 = crisp('פריכיות משולש מלח ים 120 גרם', 'פרח', 120);
  assert.deepEqual(missing(plainGrains, salt120), { ok: true });
  // the grains, legumes and seeds are the concept, not a taste: quinoa against none is no conflict
  assert.deepEqual(cheaper(crisp('פריכיות דקות ונימוחות 3 דגנים פיטנס Fitness', 'פיטנס', 120), crisp('פריכיות דקות ונימוחות 3 דגנים וקינואה פיטנס Fitness', 'פיטנס', 120)), { ok: true });
});

test('one softening at a time, and never a kind: another taste of another size, or a coated one, is refused', () => {
  const salt80 = crisp('פריכיות משולשות מלח ים 80 גרם', "אנרג'י", 80);
  assert.deepEqual(missing(potatoBeet, salt80), { ok: false, reason: 'variant' });
  // the coated kind (variant.groups) stays a kind whatever the taste axis says
  const coated = crisp('פריכיות אורז חום מלא מצופה שוקולד מריר 30 גרם', "אנרג'י", 30);
  assert.equal(missing(potatoBeet, coated).ok, false);
  // (the kind alone, with the diet kept equal: the plain taste-less triangle against a coated one of the same maker)
  const plainTriangle = crisp('פריכיות משולשות אנרג\'י 30 גרם', "אנרג'י", 30);
  assert.deepEqual(missing(plainTriangle, crisp('פריכיות משולשות מצופות 30 גרם', "אנרג'י", 30)), { ok: false, reason: 'variant' });
});

test('salt after ללא / לל"ת / דל is not the salt taste', () => {
  const salted = crisp('פריכיות משולש מלח ים 30 גרם', 'פרח', 30);
  const unsalted = crisp('פריכיות דקות ללא מלח 30 גרם', 'פרח', 30);
  // the unsalted one states no taste on the axis (the diet rules read its low sodium)
  const v = missing(salted, unsalted);
  assert.notEqual(v.caveats?.includes('other-flavour'), true);
});

test('a taste axis reads every taste a name states, as one set, from the candidate\'s names together (synthetic rules)', () => {
  const custom = compileRules({ variant: { axes: { 't-crisp': { taste: { _unknown: 'pass', _mismatch: 'other-flavour', potato: ['תפוא'], beet: ['סלק'], salt: ['מלח'] } } } } });
  const p = (name, brand = 'קרנצי') => ({ name, brand, conceptId: 't-crisp', category: BREAD, isWeighted: false, size: g(30) });
  const run = (a, b, purpose, candidateName = null) => compatible({ product: a, candidate: b, requireSize: true, purpose, candidateName }, custom);
  assert.deepEqual(run(p('פריכיות תפוא סלק'), p('פריכיות סלק תפוא'), 'cheaper'), { ok: true });
  assert.deepEqual(run(p('פריכיות תפוא סלק'), p('פריכיות תפוא'), 'cheaper'), { ok: false, reason: 'variant' });
  // the chain's short name states less than the catalogue's: the candidate states the union
  assert.deepEqual(run(p('פריכיות תפוא סלק'), p('פריכיות תפוא סלק'), 'cheaper', 'פריכיות תפוא'), { ok: true });
  assert.deepEqual(run(p('פריכיות תפוא סלק'), p('פריכיות תפוא'), 'missing', 'פריכיות מלח'), { ok: true, caveats: ['other-flavour'] });
  // another brand's other taste is refused; a silent candidate passes
  assert.deepEqual(run(p('פריכיות תפוא סלק'), p('פריכיות מלח', 'פריכי'), 'missing'), { ok: false, reason: 'variant' });
  assert.deepEqual(run(p('פריכיות תפוא סלק'), p('פריכיות דגנים', 'פריכי'), 'cheaper'), { ok: true });
});

test('sameBrand: a geresh or quote inside a word is a spelling, a mark between words is still a break', () => {
  assert.equal(sameBrand("אנרג'י", 'אנרגי'), true);
  assert.equal(sameBrand('תנובה בע"מ', 'תנובה בעמ'), true);
  assert.equal(sameBrand('ד"ר פישר', 'דר פישר'), true);
  assert.equal(sameBrand("ג'ילט", 'גילט'), true);
  assert.equal(sameBrand('אנרגי', 'פיטנס'), false);
  assert.equal(sameBrand('עלית - שטראוס', 'עלית שטראוס'), true);
});
