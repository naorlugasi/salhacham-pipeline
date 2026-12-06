import test from 'node:test';
import assert from 'node:assert/strict';
import { compatible, rules } from '../src/pricing/substituteRules.js';

/** 29.11.2026 (fin-engine): receipt audit 389 (shelled seeds are another kind) and 247 (the span of a missing line of
 * several packs is measured against the whole line). The names are the published ones (frozen-2026-11-19-r11). */
const r = rules();
const g = (value) => ({ value, unit: 'g', count: 1 });
const food = (conceptId, name, size, more = {}) => ({ name, conceptId, category: conceptId.startsWith('seeds-') ? 'פיצוחים ופירות יבשים' : 'חטיפים וממתקים', isWeighted: false, size, ...more });
const missing = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: true, sizeUnit: 'g', sameSizeUnit: true, referencePrice: null, candidatePrice: null, candidateName: candidate.name, purpose: 'missing', ...more }, r);

test('389: shelled sunflower and pumpkin kernels are another kind than the seeds in their shell; a name that states neither is in-shell', () => {
  const black = food('seeds-sunflower', 'גרעינים שחורים קלויים', null, { isWeighted: true });
  const kernels = food('seeds-sunflower', 'חמניות קלופות טבעי', null, { isWeighted: true });
  // R3 line 1 (shufersal, yochananof): the weighed kernels were offered for roasted black seeds with no caveat
  assert.equal(missing(black, kernels, { qty: 0.128 }).reason, 'variant', 'roasted black seeds do not take shelled kernels');
  assert.equal(missing(kernels, black, { qty: 0.128 }).reason, 'variant', 'nor the other way round');
  assert.equal(missing(food('seeds-sunflower', 'גרעיני חמניות עם מלח 200 גרם', g(200)), food('seeds-sunflower', 'גרעיני חמניה קלופים עם מלח 200 גרם', g(200))).reason, 'variant', 'packed too');
  assert.equal(missing(food('seeds-sunflower', 'גרעיני חמניות קלוף אורגני 300 גרם', g(300)), food('seeds-sunflower', 'גרעיני חמניה מקולף 300 גרם', g(300))).ok, true, 'קלוף and מקולף are one kind');
  assert.equal(missing(food('seeds-sunflower', 'גרעיני חמניה קלויים 350 גרם', g(350)), food('seeds-sunflower', 'גרעיני חמניה קלויים 400 גרם', g(400))).ok, true);
  const white = food('seeds-pumpkin', 'גרעינים לבנים קלויים', null, { isWeighted: true });
  assert.equal(missing(white, food('seeds-pumpkin', 'גרעין דלעת מקולפת במ', null, { isWeighted: true }), { qty: 0.156 }).reason, 'variant');
  assert.equal(missing(white, food('seeds-pumpkin', 'גרעין דלעת לבן קלוי שקיל', null, { isWeighted: true }), { qty: 0.156 }).ok, true);
  assert.equal(missing(food('seeds-pumpkin', 'גרעיני דלעת בקליפה', null, { isWeighted: true }), white, { qty: 0.156 }).ok, true, '"בקליפה" is the in-shell default, no kind of its own');
});

test('247: four 80 g bags are a 320 g line - one 400 g bag of the same pretzels covers it, other-size, one pack', () => {
  const small = food('pretzels', 'בייגלה שמיניות קטנות אסם 80 גרם', g(80));
  const big = food('pretzels', 'בייגלה שמיניות קטנות עם מלח אסם 400 גרם', g(400));
  // (`lineSpan`: inside the span of the line only - the callers rank it after every candidate inside the span of one pack)
  assert.deepEqual(missing(small, big, { qty: 4 }), { ok: true, caveats: ['other-size'], packs: 1, lineSpan: true });
  assert.equal(missing(small, big, { qty: 1 }).confirmOnly, true, 'for one bag 400 g is still beyond the span'); // (6.12.2026, Naor ruling 2: beyond the span a missing line takes it, confirm-only)
  assert.equal(missing(small, big).confirmOnly, true, 'no quantity, no line'); // (6.12.2026, Naor ruling 2: beyond the span a missing line takes it, confirm-only)
  assert.deepEqual(missing(small, food('pretzels', 'בייגלה שמיניות מלך 300 גרם', g(300)), { qty: 4 }), { ok: true, caveats: ['other-size'], packs: 2, lineSpan: true }, 'whole packs cover the line (ruling 2)');
  assert.deepEqual(missing(small, food('pretzels', 'בייגלה שמיניות קטנות 200 גרם', g(200)), { qty: 4 }), { ok: true, caveats: ['other-size'], packs: 2 }, 'inside the span of one pack: as before');
  // a count is no measure to add up (refuted 65: two 4-packs of trays take no 20-pack)
  const trays = (name, n) => ({ name, conceptId: 'disposable-aluminum-trays', category: 'בית וכלים', isWeighted: false, size: { value: 1, unit: 'unit', count: n } });
  assert.equal(compatible({ product: trays('תבניות אלומיניום 4 במארז', 4), candidate: trays('תבניות אלומניום 20 יח', 20), requireSize: true, sizeUnit: 'unit', sameSizeUnit: true, referencePrice: null, candidatePrice: null, purpose: 'missing', qty: 2 }, r).confirmOnly, true); // (6.12.2026, Naor ruling 2: beyond the span, confirm-only)
  assert.equal(missing(small, food('pretzels', 'בייגלה שמיניות 1.5 ק"ג', { value: 1500, unit: 'g', count: 1 }), { qty: 4 }).confirmOnly, true, 'beyond the span of the line too'); // (6.12.2026, Naor ruling 2: beyond the span, confirm-only)
  // a cheaper offer is measured on the line too since 3.12.2026 (rules.json sizeBand, Naor; the backend's R3#12): one 400 g
  // bag for four 80 g is 1.25 of the line - another size, offer-only and confirm-only
  const offer = compatible({ product: small, candidate: big, requireSize: true, sizeUnit: 'g', sameSizeUnit: true, referencePrice: null, candidatePrice: null, candidateName: big.name, purpose: 'cheaper', qty: 4 }, r);
  assert.deepEqual([offer.caveats, offer.sizeBand, offer.confirmOnly, offer.packs], [['other-size'], true, true, 1]);
  assert.equal(missing(small, food('pretzels', 'בייגלה שטוחים מלוח 400 גרם', g(400)), { qty: 4 }).reason, 'variant', 'the shape is still the product');
});
