import test from 'node:test';
import assert from 'node:assert/strict';
import { conceptById } from '../src/catalog/concepts.js';
import { compatible } from '../src/pricing/substituteRules.js';

/**
 * 20.11.2026 - a concept with sizeUnit null runs no size check (receipt-audit-2026-11-20/PLAN.md stage 1, step P5).
 * evaluateSubstitutes derives requireSize from the concept's sizeUnit, so a measurable concept left at null lets
 * any pack stand in with no caveat: on receipt R1 a 250 g eggplant-in-mayonnaise got 400 / 500 / 600 g tubs at six
 * chains with caveats []. eggplant-salad measures in grams (74 of its 75 packed products carry a gram size; 250 g
 * is the most common). garlic-peeled got its unit in step P1 (test/concepts-receipt-audit-named-2011.test.js).
 * The names below are the chains' own.
 */
const requireSize = (id) => conceptById(id).sizeUnit !== null; // what evaluateSubstitutes derives
const tub = (name, grams) => ({ name, category: 'מעדנייה', conceptId: 'eggplant-salad', isWeighted: false, size: { value: grams, unit: 'g', count: 1 } });
const check = (product, candidate, purpose, prices = {}) => compatible({ product, candidate, requireSize: requireSize('eggplant-salad'), purpose, ...prices });

test('eggplant-salad measures in grams', () => {
  assert.equal(conceptById('eggplant-salad').sizeUnit, 'g');
  assert.equal(conceptById('eggplant-salad').defaultSize, 250);
});

test('eggplant-salad: a bigger tub for a missing 250 g line is offered as another size, never silently', () => {
  const shamir = tub('חציל במיונז 250 גרם', 250);
  assert.deepEqual(check(shamir, tub('חציל במיונז אסלי 250 גרם', 250), 'missing'), { ok: true }, 'the same size carries no caveat');
  for (const [name, grams] of [['סלט חצילים במיונז 500 גרם', 500], ['חצילים במיונז 600 גרם מהמטבח של אמא', 600], ['חציל במיונז אסלי 400גר', 400]]) {
    assert.deepEqual(check(shamir, tub(name, grams), 'missing'), { ok: true, caveats: ['other-size'] }, `${grams} g`);
  }
  assert.equal(check(shamir, tub('חציל במיונז שמיר 3 ק"ג', 3000), 'missing').confirmOnly, true, '12 times the size'); // (6.12.2026, Naor ruling 2: beyond the span a missing line takes it, confirm-only)
  assert.equal(check(shamir, { ...tub('חציל במיונז', 0), size: null }, 'missing').reason, 'size', 'an unsized tub against a known size');
});

test('eggplant-salad: another size is a cheaper offer only inside the size band, the same size still is', () => {
  const ahla = tub('סלט חצילים במיונז 500 גרם', 500);
  // since 3.12.2026 (rules.json sizeBand): two 250 g tubs cover the line - another size, offer-only and confirm-only
  assert.deepEqual(check(ahla, tub('חציל במיונז אסלי 250 גרם', 250), 'cheaper', { referencePrice: 16.8, candidatePrice: 8.9 }).caveats, ['other-size']);
  assert.equal(check(ahla, tub('חציל במיונז אסלי 2 ק"ג', 2000), 'cheaper', { referencePrice: 16.8, candidatePrice: 40 }).reason, 'size', 'four times the line: outside the band');
  assert.equal(check(ahla, tub('חציל במיונז 500 גרם שמיר', 500), 'cheaper', { referencePrice: 16.8, candidatePrice: 12.9 }).ok, true);
});
