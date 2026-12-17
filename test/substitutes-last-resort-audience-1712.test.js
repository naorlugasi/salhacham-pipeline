// 17.12.2026 (main session): closestHardKinds.lastResort - rules.json closestHardKinds._doc_lastResort.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileRules } from '../src/pricing/substituteRules.js';

const raw = JSON.parse(readFileSync(new URL('../config/substitutes/rules.json', import.meta.url)));

test('lastResort is the agreed list, every id a hard-kind concept, and the rules still compile', () => {
  const h = raw.closestHardKinds;
  assert.deepEqual(h.lastResort, ['toothbrush', 'toothbrush-electric', 'toothbrush-head', 'mouthwash', 'razor-blades', 'shampoo', 'hair-removal-cream']);
  for (const id of h.lastResort) assert.ok(Array.isArray(h.concepts[id]) && h.concepts[id].length, id);
  for (const id of ['sunscreen', 'diapers', 'vitamin-multi', 'perfume', 'boxer-shorts']) assert.ok(!h.lastResort.includes(id), id);
  assert.doesNotThrow(() => compileRules(raw));
});

// 17.12.2026 (main session, QA R46): a product line sold to one audience states it - rules.json closestHardKinds._doc_audienceLines.
import { compatible } from '../src/pricing/substituteRules.js';

const item = (conceptId, name) => ({ name, conceptId, category: 'ניקיון וטואלטיקה', size: null, brand: null });
const verdict = (conceptId, a, b) => compatible({ product: item(conceptId, a), candidate: item(conceptId, b), requireSize: false, purpose: 'missing', qty: 1, referencePrice: 40, candidatePrice: 35 });

test('a razor line states its audience: Venus and Intuition are women, Fusion and Mach 3 men', () => {
  for (const [a, b] of [['סכיני גילוח ונוס 3 יח', 'סכיני גילוח פיוזן ידני 4 יח'], ['שיק אינטואישן 3 סכינים', 'סכיני גילוח ג\'ילט מאך 3 - 8 במארז'], ['סכיני גילוח ונוס 3 יח', 'סכיני גילוח 5 להבים'], ['סקינגארד אלוורה מארז ידית+4 סכינים', 'גילט בלו 2 חמישיה  לאשה']]) {
    assert.equal(verdict('razor-blades', a, b).ok, false, `${a} <- ${b}`);
  }
  // the same audience is not refused on the kind: by its line, or line against word
  for (const [a, b] of [['סכיני גילוח ונוס 3 יח', 'שיק אינטואישן 3 סכינים'], ['סכיני גילוח ונוס 3 יח', 'סכיני גילוח לנשים חמישייה'], ['סכיני גילוח פיוזן ידני 4 יח', 'סכיני גילוח לגבר 4 יח']]) {
    assert.notEqual(verdict('razor-blades', a, b).reason, 'variant', `${a} <- ${b}`);
  }
  // sold to both, or a label: no audience
  for (const [a, b] of [['סכיני גילוח בלו 2 פלוס 10 יח', 'סכיני גילוח חד פעמי עשיריה LA BELLE'], ['שיק אקזקטה2 חד פעמי', 'סכיני גילוח חד פעמי']]) assert.notEqual(verdict('razor-blades', a, b).reason, 'variant', `${a} <- ${b}`);
});

test('an age band or a kids\' character on a toothbrush is a kids\' brush', () => {
  for (const kid of ['מברשת שיניים 0-2 קולגייט', 'מארז4מברשת קולגייט מגיל2', 'מברשת שיניים לגיל 7+', 'מארז 3 מברשות שיניים הלו קיטי', 'מברשת שיניים 3-5 ג\'ורדן מארז זוג']) {
    assert.equal(verdict('toothbrush', kid, 'מברשת שיניים סנסודיין רכה').ok, false, kid);
    assert.equal(verdict('toothbrush', 'מברשת שיניים סנסודיין רכה', kid).ok, false, kid);
    assert.notEqual(verdict('toothbrush', kid, 'מברשת שיניים לילדים').reason, 'variant', kid);
  }
});

test('unstatedUnknown is razor-blades only: the one concept with two named audiences and no plain one', () => {
  const h = raw.closestHardKinds;
  assert.deepEqual(h.unstatedUnknown, ['razor-blades']);
  for (const id of h.unstatedUnknown) assert.ok(h.concepts[id].length >= 2, id);
  assert.doesNotThrow(() => compileRules(raw));
});

// 17.12.2026 (main session, following Naor's 6.12 ruling): rules.json otherLine._doc_1712, otherBrandConfirm._doc_1712.
test('another brand of razor blade is the shopper\'s choice; the audience stays hard', () => {
  const razor = (name, brand) => ({ name, conceptId: 'razor-blades', category: 'ניקיון וטואלטיקה', size: null, brand });
  const v = compatible({ product: razor('שיק אקסטרים 3 נשים 4 יח', 'שיק'), candidate: razor('סכין גילוח סימפלי ונוס 4 יח', 'ג\'ילט'), requireSize: false, purpose: 'missing', qty: 1, referencePrice: 30, candidatePrice: 28 });
  assert.deepEqual([v.ok, v.confirmOnly, (v.caveats ?? []).includes('other-line')], [true, true, true]);
  const men = compatible({ product: razor('שיק אקסטרים 3 נשים 4 יח', 'שיק'), candidate: razor('שיק אקסטרים 3 לגבר 4 יח', 'שיק'), requireSize: false, purpose: 'missing', qty: 1, referencePrice: 30, candidatePrice: 28 });
  assert.equal(men.ok, false);
  assert.ok(raw.otherBrandConfirm.concepts.includes('razor-blades'));
});

test('the personal-care concepts of 17.12 are other-line concepts; the commodities are not', () => {
  for (const id of ['mouthwash', 'face-wash', 'shaving-gel', 'shaving-foam', 'aftershave', 'hair-removal-cream', 'waxing-strips', 'hair-spray']) assert.ok(raw.otherLine.concepts.includes(id), id);
  for (const id of ['hand-soap', 'soap-liquid', 'soap-bar', 'cotton-pads', 'hand-sanitizer-gel', 'deodorant', 'sunscreen', 'tampons']) assert.ok(!raw.otherLine.concepts.includes(id), id);
});
