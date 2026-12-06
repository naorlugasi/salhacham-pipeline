// Naor's rulings of 6.12.2026 on QA's stand-in audit (relayed by the main session), the pipeline's parts. Every name is a
// chain's or the catalogue's own.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSize, regularRolls } from '../src/catalog/size.js';
import { compatible, variantSignature } from '../src/pricing/substituteRules.js';
import { packWordTotals } from '../scripts/build-products.mjs';

const rollHint = { unitHint: 'unit', bareUnit: 'unit', cuts: true, countFirst: true };

test('"גליל כפול = 2 רגילים": a double roll is two regular rolls, a triple three - never the ply', () => {
  assert.equal(parseSize('6מגבות נייר גליל כפול LU', rollHint).count, 12);
  assert.equal(parseSize('מגבות הפלא בגליל כפול, 6 גלילים במארז', rollHint).count, 12);
  assert.equal(parseSize('נייר טואלט גליל כפול 24 יח רמי לוי', rollHint).count, 48);
  assert.equal(parseSize("נייר טואלט ג'מבו גליל כפול 36=18 גלילים", rollHint).count, 36, 'the stated regular count');
  assert.equal(parseSize('לילי לבן מגה רול נייר טואלט 18 גלילים', rollHint).count, 18);
  assert.equal(parseSize('מגבות נייר כפול 6 יח רמילוי', rollHint).count, 6, 'no roll word: may be the ply');
  assert.deepEqual(regularRolls('נייר מגבת פרימיום 12 גליל עובי משולש', { value: 1, unit: 'unit', count: 12 }).count, 12, 'triple ply is no triple roll');
  assert.equal(regularRolls('טואלט גליל כפול פרח סגול', { value: 1, unit: 'unit', count: 24 }).count, 48, 'a count from the chains\' fields too');
});

test('a pack word beside a weight is the pack\'s total when the product\'s price says so (the frena 4-pack is 550 g)', () => {
  const peer = (i) => ({ id: `p${i}`, name: `לחם פרנה ${i}`, conceptId: 'bread-frena', category: 'מאפים ולחם', isWeighted: false, size: { value: 400, unit: 'g', count: 1 }, sizeSource: 'name', basePrice: 12 + i * 0.5 });
  const frena = { id: 'f', name: 'לחם פרנה רביעייה 550 גרם', conceptId: 'bread-frena', category: 'מאפים ולחם', isWeighted: false, size: { value: 550, unit: 'g', count: 4 }, sizeSource: 'name', basePrice: 14.9 };
  const water = { id: 'w', name: 'שישיית מים 1.5 ליטר', conceptId: 'bread-frena', category: 'משקאות', isWeighted: false, size: { value: 1500, unit: 'ml', count: 6 }, sizeSource: 'name', basePrice: 14.9 };
  const list = [...Array.from({ length: 6 }, (_, i) => peer(i)), frena, water];
  const changed = packWordTotals(list);
  assert.deepEqual(changed.map((c) => c.id), ['f']);
  assert.deepEqual(frena.size, { value: 137.5, unit: 'g', count: 4 });
  assert.deepEqual(water.size, { value: 1500, unit: 'ml', count: 6 }, 'a drinks multipack stays per bottle');
});

test('barista and "for coffee" milk is a kind; "מושלם לקפה" is no coffee flavour', () => {
  assert.deepEqual(variantSignature('החלב החדש מושלם לקפה', undefined, 'animal-free-milk'), ['kind:barista']);
  assert.deepEqual(variantSignature('משקה COW FREE יטבתה 1 ליטר', undefined, 'animal-free-milk'), []);
  assert.deepEqual(variantSignature('משקה חלב בטעם קפה', undefined, 'milk-drink-flavored'), ['קפה'], 'a coffee taste is still a taste');
  const milk = (name) => ({ name, conceptId: 'animal-free-milk', category: 'חלב וביצים', isWeighted: false, size: { value: 1000, unit: 'ml', count: 1 } });
  assert.equal(compatible({ product: milk('משקה COW FREE יטבתה 1 ליטר'), candidate: milk('החלב החדש מושלם לקפה 1 ליטר'), requireSize: true, sizeUnit: 'ml', purpose: 'missing', qty: 1 }).reason, 'variant');
});

test('a liquid soap refill for a pump bottle: the caveat refill, confirm-only, on both routes', () => {
  const soap = (name) => ({ name, conceptId: 'liquid-hand-soap-general', category: 'ניקיון וטואלטיקה', isWeighted: false, size: { value: 1000, unit: 'ml', count: 1 } });
  assert.deepEqual(variantSignature('כיף שקית מילוי 1 ליטר אל סבון קטיפתי אצות ים', undefined, 'liquid-hand-soap-general'), [], 'מילוי is no filling here');
  for (const purpose of ['missing', 'cheaper']) {
    const v = compatible({ product: soap('אל סבון ארומטי משאבה 1 ליטר'), candidate: soap('כיף שקית מילוי 1 ליטר אל סבון'), requireSize: true, sizeUnit: 'ml', purpose, qty: 1 });
    assert.deepEqual([v.ok, v.caveats, v.confirmOnly], [true, ['refill'], true], purpose);
  }
});

test('otherLine: another line of the same kind is the caveat other-line, confirm-only - a kind or a stated purpose stays hard', () => {
  const item = (name, conceptId, brand) => ({ name, conceptId, category: 'ניקיון וטואלטיקה', isWeighted: false, size: { value: 500, unit: 'ml', count: 1 }, brand });
  for (const purpose of ['cheaper', 'missing']) {
    const v = compatible({ product: item('שמפו פנטן קוקוס 500 מל', 'shampoo', 'פנטן'), candidate: item('שמפו הוואי אצות ים 500 מל', 'shampoo', 'הוואי'), requireSize: true, sizeUnit: 'ml', purpose, qty: 1 });
    assert.deepEqual([v.ok, v.caveats, v.confirmOnly], [true, ['other-line'], true], purpose);
  }
  assert.equal(compatible({ product: item('שמפו פנטן שמן מרוקאי משקם 500 מל', 'shampoo', 'פנטן'), candidate: item('שמפו הוואי קרטין מחזק 500 מל', 'shampoo', 'הוואי'), requireSize: true, sizeUnit: 'ml', purpose: 'cheaper', qty: 1 }).reason, 'variant', 'a stated purpose kind');
  const yogurt = (name, brand) => ({ name, conceptId: 'yogurt-fruit', category: 'חלב וביצים', isWeighted: false, size: { value: 150, unit: 'g', count: 1 }, brand });
  assert.equal(compatible({ product: yogurt('יוגורט אפרסק 150 גרם', 'דנונה'), candidate: yogurt('יוגורט תות 150 גרם', 'יופלה'), requireSize: true, sizeUnit: 'g', purpose: 'cheaper', qty: 1 }).ok, false, 'outside the list nothing changes');
});

test("QA's 6.12 gaps: canned legumes are cooked, a size-band offer is judged per unit", () => {
  const p = (name, conceptId, category, grams, more = {}) => ({ name, conceptId, category, isWeighted: false, size: { value: grams, unit: 'g', count: 1 }, ...more });
  const ok = (a, b, more = {}) => compatible({ product: a, candidate: b, requireSize: true, sizeUnit: 'g', purpose: 'cheaper', qty: 1, ...more }).ok;
  assert.equal(ok(p('יכין גרגירי חומוס מושרים ומבושלים', 'chickpeas-canned', 'שימורים', 550, { brand: 'יכין', attrs: { state: 'cooked', form: 'whole' } }), p('גרגירי חומוס שלמים במי מלח ויליפוד', 'chickpeas-canned', 'שימורים', 550, { brand: 'ויליפוד', attrs: { form: 'whole' } })), true);
  const v = compatible({ product: p('בייגלה שמיניות קטנות אסם 80 גרם', 'pretzels', 'חטיפים וממתקים', 80), candidate: p('בייגלה שמיניות מלח 400 גר מאיר בייגל', 'pretzels', 'חטיפים וממתקים', 400), requireSize: true, sizeUnit: 'g', purpose: 'cheaper', qty: 4, referencePrice: 3.3, candidatePrice: 8.1 });
  assert.deepEqual([v.ok, v.sizeBand, v.muchCheaper, v.confirmOnly], [true, true, true, true], 'one 400 g bag at 8.10 for four 80 g at 3.30');
});

// 6.12.2026 (Naor to the main session: "כן / צריך לסגור את כל המקרי קצה פה" - the other form of sale when it is cheaper at
// the till): the deli and cheese counters take the weighed fallback for a packed line and a tray for a weighed one;
// one difference at a time - another fat percent with it is refused.
test('deli and cheese: the counter row for a packed line, a tray for a weighed one; never another percent with it', () => {
  const cheese = (name, conceptId, more) => ({ name, conceptId, category: 'חלב וביצים', ...more });
  const packed = cheese('בולגרית 5% מהדרין 250 גרם.', 'bulgarian-cheese-5', { isWeighted: false, size: { value: 250, unit: 'g', count: 1 } });
  const counter = cheese('בולגרית מסורתית5% כ400 א', 'bulgarian-cheese-5', { isWeighted: true, size: null });
  const v = compatible({ product: packed, candidate: counter, requireSize: true, sizeUnit: 'g', purpose: 'missing', qty: 1 });
  assert.deepEqual([v.ok, v.caveats, v.confirmOnly, v.weighedFallback], [true, ['other-form-of-sale'], true, true]);
  const tray = compatible({ product: counter, candidate: packed, requireSize: true, sizeUnit: 'g', purpose: 'missing', qty: 0.5 });
  assert.deepEqual([tray.ok, tray.caveats, tray.confirmOnly], [true, ['other-form-of-sale'], true]);
  assert.equal(compatible({ product: packed, candidate: counter, requireSize: true, sizeUnit: 'g', purpose: 'cheaper', qty: 1 }).ok, false, 'never a cheaper offer');
  const yellow = (name, more) => ({ name, conceptId: 'yellow-cheese-block', category: 'חלב וביצים', ...more });
  assert.equal(compatible({ product: yellow('גבינה חצי קשה, 22%', { isWeighted: false, size: { value: 400, unit: 'g', count: 1 } }), candidate: yellow('גבינה צהובה נעם 28%', { isWeighted: true, size: null }), requireSize: true, sizeUnit: 'g', purpose: 'missing', qty: 1 }).reason, 'percent');
});

// backend, after 77adb70: in an otherLine concept a missing line may take another line in another size - the one
// exception to one difference at a time, so the line is never left with a dearer fill; never as a cheaper offer.
test('otherLine on a missing line stacks with another size only', () => {
  const tp = (name, ml, brand) => ({ name, conceptId: 'toothpaste', category: 'ניקיון וטואלטיקה', isWeighted: false, size: { value: ml, unit: 'ml', count: 1 }, brand });
  const shopper = tp('משחת שיניים לילדים בטעם ענבים טום וג\'רי 50 מ"ל', 50, 'טום וג\'רי');
  const tube = tp('משחת שיניים לילדים בטעם תות אורביטול 145 מ"ל', 145, 'אורביטול');
  const v = compatible({ product: shopper, candidate: tube, requireSize: true, sizeUnit: 'ml', purpose: 'missing', qty: 1 });
  assert.deepEqual([v.ok, v.caveats, v.confirmOnly], [true, ['other-size', 'other-line'], true]);
  assert.equal(compatible({ product: shopper, candidate: tube, requireSize: true, sizeUnit: 'ml', purpose: 'cheaper', qty: 1 }).ok, false);
});
