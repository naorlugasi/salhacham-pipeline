// Main session 17.12.2026, applied 20.12.2026 (QA R48: a cauliflower head filled in as florets at Shufersal):
// whole produce against a prepared cut of it is another kind, confirm-only - rules.json variant.axes._doc_1812_cut.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compatible, compileRules } from '../src/pricing/substituteRules.js';

const raw = JSON.parse(readFileSync(new URL('../config/substitutes/rules.json', import.meta.url)));
const item = (conceptId, name) => ({ name, conceptId, category: 'ירקות ופירות', size: null, brand: null });
const verdict = (conceptId, a, b) => compatible({ product: item(conceptId, a), candidate: item(conceptId, b), requireSize: false, purpose: 'missing', qty: 1, referencePrice: 40, candidatePrice: 35 });

test('a head and its florets, a head of celery and sticks, a pomegranate and its seeds: confirm-only, another kind, both ways', () => {
  for (const [c, a, b] of [['cauliflower', 'כרובית', 'פרחי כרובית ארוז'], ['cauliflower', 'פרחי כרובית ארוז', 'כרובית ארוזה יחידה'], ['broccoli', 'ברוקולי ארוז יחידה', 'פרחי ברוקולי שטופים'],
    ['celery', 'סלרי ראש', 'מקלות סלרי ארוז'], ['pomegranate', 'רימון', 'גרגירי רימון 200 גרם'], ['pomegranate', 'גרגירי רימון 200 גרם', 'רימון']]) {
    const v = verdict(c, a, b);
    assert.equal(v.ok, true, `${a} <- ${b}`);
    assert.equal(v.confirmOnly, true, `${a} <- ${b}`);
    assert.ok(v.caveats.includes('other-kind'), `${a} <- ${b}`);
  }
});

test('whole for whole and cut for cut stay automatic', () => {
  for (const [c, a, b] of [['cauliflower', 'כרובית', 'כרובית ארוזה יחידה'], ['cauliflower', 'פרחי כרובית', 'פרחי כרובית שטופים'], ['tomato', 'עגבניה', 'עגבניות ארוז']]) {
    const v = verdict(c, a, b);
    assert.equal(v.ok, true, `${a} <- ${b}`);
    assert.ok(!(v.caveats ?? []).includes('other-kind'), `${a} <- ${b}`);
  }
});

test('the axis is on fresh produce only, the six concepts where a cut is the product itself are left out, and the rules compile', () => {
  const axes = raw.variant.axes;
  for (const id of ['cauliflower', 'broccoli', 'carrot', 'celery', 'cabbage-white', 'pomegranate', 'pumpkin']) assert.deepEqual([axes[id].cut._none, axes[id].cut._mismatchCaveat, axes[id].cut._unknown], ['whole', 'other-kind', 'pass'], id);
  for (const id of ['lettuce', 'garlic-peeled', 'beet-cooked', 'corn-canned', 'spaghetti-squash', 'salad-mix', 'bread-rye', 'chicken-breast']) assert.equal(axes[id]?.cut, undefined, id);
  assert.doesNotThrow(() => compileRules(raw));
});
