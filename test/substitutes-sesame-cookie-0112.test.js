import test from 'node:test';
import assert from 'node:assert/strict';
import { compatible, rules } from '../src/pricing/substituteRules.js';

/**
 * Owner ruling of 1.12.2026 (Naor, to QA, who passes it on at his word "תכתוב אתה לצינור הנתונים"): asked whether a
 * 'classic' oriental cookie should be offered as a cheaper option for one 'with sesame', "כן, להציע". rules.json
 * variant.groups.cookies-savory._candidateUnknownOffer: a sesame line accepts a candidate that states no kind, as a
 * cheaper offer and for a missing line, assumed and confirmOnly. Names and sizes are the chains' own.
 */
const r = rules();
const g = (value) => ({ value, unit: 'g', count: 1 });
const cookie = (gtin, name) => ({ id: gtin, gtin, name, conceptId: 'cookies-savory', category: 'חטיפים ועוגיות', isWeighted: false, size: g(400), brand: null });
const SESAME = cookie('7290002132011', 'עוגיות מזרחיות עם שומשום 400 גר עבאדי');
const CLASSIC = cookie('7290020030207', 'עוגיות מזרחיות קלאסי');
const HAMSA = cookie('7290123331287', 'עוגיות מזרחיות חמסה 400 גרם רמי לוי');
const judge = (product, candidate, purpose) => compatible({ product, candidate, requireSize: true, sizeUnit: 'g', referencePrice: 16.9, candidatePrice: 12.9, candidateName: candidate.name, purpose }, r);

test('a sesame cookie line is offered a classic one - cheaper and missing, assumed, confirmOnly', () => {
  for (const purpose of ['cheaper', 'missing']) for (const c of [CLASSIC, HAMSA]) {
    const v = judge(SESAME, c, purpose);
    assert.deepEqual([v.ok, v.assumed, v.confirmOnly], [true, true, true], `${purpose}: ${c.name}`);
  }
});

test('nothing else opens: cheese and nigella stay other kinds, and a classic line is not offered a sesame one', () => {
  assert.equal(judge(SESAME, cookie('7290000000123', 'עוגיות מזרחיות עם גבינה 400 גרם'), 'cheaper').ok, false);
  assert.equal(judge(SESAME, cookie('7290000000124', 'עוגיות מזרחיות עם קצח 400 גרם'), 'cheaper').ok, false);
  assert.equal(judge(CLASSIC, SESAME, 'cheaper').ok, false, 'the ruling is one way');
});
