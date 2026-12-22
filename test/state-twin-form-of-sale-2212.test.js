// Main session 22.12.2026 under Naor's delegation (his 6.12 rulings: fresh-for-frozen confirm-only; packed against the
// counter allowed): a fresh/frozen twin that is also the other form of sale (meat's weighed fresh part against its packed
// frozen twin, or the reverse) is one allowed pair of differences on a missing line - both caveats, confirm-only. Backend
// docs/meat-empty-cells-22.12.md: lamb fat, beef brain and tongue lines came back empty at chains that sell the twin.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compatible, compileRules, RULES_FILE } from '../src/pricing/substituteRules.js';

const raw = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
const on = compileRules(raw);
const off = compileRules({ ...raw, stateTwins: { ...raw.stateTwins, withFormOfSale: { enabled: false } } });
const meat = (name, conceptId, isWeighted, grams = null, brand = null) => ({ name, conceptId, category: 'בשר ועוף', isWeighted, size: grams ? { value: grams, unit: 'g', count: 1 } : null, brand });
const run = (product, candidate, r = on, purpose = 'missing') => compatible({ product, candidate, requireSize: true, sizeUnit: 'g', purpose, qty: 1 }, r);

test('22.12 a weighed fresh line takes its packed frozen twin: both caveats, confirm-only, priced by the pack weight', () => {
  const v = run(meat('שומן כבש', 'lamb-fat', true), meat('שומן כבש 200 גרם קפוא בלדי', 'lamb-fat-frozen', false, 200));
  assert.equal(v.ok, true);
  assert.deepEqual([...v.caveats].sort(), ['frozen-not-fresh', 'other-form-of-sale']);
  assert.equal(v.confirmOnly, true);
  assert.equal(v.stateFallback, true);
  assert.equal(v.packs, 5, 'a kilo of the weighed line is five 200 g packs');
  assert.equal(run(meat('שומן כבש', 'lamb-fat', true), meat('שומן כבש 200 גרם קפוא בלדי', 'lamb-fat-frozen', false, 200), off).reason, 'form', 'switch off: ruling 6 as before');
});

test('22.12 the reverse: a packed frozen line takes the weighed fresh twin, and a packed fresh line the weighed frozen one', () => {
  const v = run(meat('שומן כבש 200 גרם קפוא בלדי', 'lamb-fat-frozen', false, 200), meat('שומן כבש טרי (ליה כבש)', 'lamb-fat', true));
  assert.equal(v.ok, true);
  assert.deepEqual([...v.caveats].sort(), ['fresh-not-frozen', 'other-form-of-sale']);
  assert.equal(v.confirmOnly, true);
  assert.equal(v.packs, 0.2, 'the shopper\'s 200 g pack is 0.2 kg of the weighed row');
  const t = run(meat('לשון בקר 400 גר', 'beef-tongue', false, 400), meat('לשון בקר קפוא חלק', 'beef-tongue-frozen', true));
  assert.deepEqual([t.ok, [...t.caveats].sort(), t.confirmOnly], [true, ['frozen-not-fresh', 'other-form-of-sale'], true]);
});

test('22.12 a pack of unknown weight stays out, a cheaper offer never crosses', () => {
  assert.equal(run(meat('שומן כבש', 'lamb-fat', true), meat('שומן כבש קפוא', 'lamb-fat-frozen', false)).ok, false);
  assert.equal(run(meat('שומן כבש קפוא', 'lamb-fat-frozen', false), meat('שומן כבש טרי', 'lamb-fat', true)).ok, false);
  assert.equal(run(meat('שומן כבש', 'lamb-fat', true), meat('שומן כבש 200 גרם קפוא', 'lamb-fat-frozen', false, 200), on, 'cheaper').ok, false);
});

test('22.12 a third difference on top of state and form is still refused', () => {
  // (a test-only axis that turns two stated cuts into a caveat, so a third soft difference reaches the gate)
  const axes = { ...raw.variant.axes, 'lamb-fat': { cut: { _unknown: 'pass', _mismatchCaveat: 'other-cut', tail: ['אליה', 'ליה'], kidney: ['כליות'] } } };
  const withAxis = compileRules({ ...raw, variant: { ...raw.variant, axes } });
  const same = run(meat('שומן כבש ליה', 'lamb-fat', false, 200), meat('שומן כבש כליות 200 גרם קפוא', 'lamb-fat-frozen', false, 200), withAxis);
  assert.equal(same.ok, false, 'state + another cut: two differences, as before');
  const three = run(meat('שומן כבש ליה', 'lamb-fat', true), meat('שומן כבש כליות 200 גרם קפוא', 'lamb-fat-frozen', false, 200), withAxis);
  assert.deepEqual([three.ok, three.reason], [false, 'form']);
  const two = run(meat('שומן כבש ליה', 'lamb-fat', true), meat('שומן כבש ליה 200 גרם קפוא', 'lamb-fat-frozen', false, 200), withAxis);
  assert.equal(two.ok, true, 'the same cut: state and form only');
});

test('22.12 departments limit the pair when rules.json lists them', () => {
  const limited = compileRules({ ...raw, stateTwins: { ...raw.stateTwins, withFormOfSale: { enabled: true, departments: ['מעדנייה'] } } });
  assert.equal(run(meat('שומן כבש', 'lamb-fat', true), meat('שומן כבש 200 גרם קפוא', 'lamb-fat-frozen', false, 200), limited).reason, 'form');
});
