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
  assert.deepEqual(compatible({ product: item('שמפו פנטן שמן מרוקאי משקם 500 מל', 'shampoo', 'פנטן'), candidate: item('שמפו הוואי קרטין מחזק 500 מל', 'shampoo', 'הוואי'), requireSize: true, sizeUnit: 'ml', purpose: 'cheaper', qty: 1 }).caveats, ['other-purpose'], 'another stated purpose: confirm-only since ruling 5 (6.12.2026)');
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
  const sold = compatible({ product: packed, candidate: counter, requireSize: true, sizeUnit: 'g', purpose: 'cheaper', qty: 1 });
  assert.deepEqual([sold.ok, sold.offerOnly, sold.confirmOnly], [true, true, true], 'a cheaper offer too since ruling 3 (6.12.2026), confirm-only');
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

// Naor's decisions of 6.12.2026 on the open rulings (to the main session, relayed): rulings 2-8, the engine's parts.
test('6.12 rulings 2-7: beyond the span, the counter on a sold line, a fat percent on one side, another purpose, fresh for frozen, formula', () => {
  const it = (name, conceptId, category, size, more = {}) => ({ name, conceptId, category, isWeighted: false, size, ...more });
  const g = (v) => ({ value: v, unit: 'g', count: 1 }); const ml = (v) => ({ value: v, unit: 'ml', count: 1 });
  const run = (a, b, purpose, unit = 'g') => compatible({ product: a, candidate: b, requireSize: true, sizeUnit: unit, purpose, qty: 1 });
  // 2: beyond the span on a missing line, confirm-only; never a capacity concept
  const garlic = run(it('שום קלוף 170 גרם', 'garlic-peeled', 'ירקות ופירות', g(170)), it('שום קלוף 1 ק"ג', 'garlic-peeled', 'ירקות ופירות', g(1000)), 'missing');
  assert.deepEqual([garlic.ok, garlic.beyondSpan, garlic.confirmOnly], [true, true, true]);
  assert.equal(run(it('שום קלוף 170 גרם', 'garlic-peeled', 'ירקות ופירות', g(170)), it('שום קלוף 1 ק"ג', 'garlic-peeled', 'ירקות ופירות', g(1000)), 'cheaper').ok, false, 'never a cheaper offer');
  // 3: a sold packed cheese line takes the counter row as an offer
  const counter = run(it('בולגרית 5% מהדרין 250 גרם', 'bulgarian-cheese-5', 'חלב וביצים', g(250)), it('בולגרית מסורתית 5% כ400', 'bulgarian-cheese-5', 'חלב וביצים', null, { isWeighted: true }), 'cheaper');
  assert.deepEqual([counter.ok, counter.caveats, counter.offerOnly, counter.confirmOnly], [true, ['other-form-of-sale'], true, true]);
  // 4: a fat percent stated on one side only; two stated percents stay refused
  const yellow = (n) => it(n, 'yellow-cheese-block', 'חלב וביצים', g(200));
  assert.deepEqual(run(yellow('גבינה צהובה 28% 200 גרם'), yellow('גבינה צהובה עמק 200 גרם'), 'cheaper').caveats, ['percent-unconfirmed']);
  assert.equal(run(yellow('גבינה צהובה 28% 200 גרם'), yellow('גבינה צהובה 22% 200 גרם'), 'cheaper').reason, 'percent');
  // 5: another purpose in shampoo; men stays hard; toothpaste purpose stays hard
  const sh = (n) => it(n, 'shampoo', 'ניקיון וטואלטיקה', ml(500));
  assert.deepEqual(run(sh('שמפו פנטן שמן מרוקאי משקם 500 מל'), sh('שמפו הוואי קרטין מחזק 500 מל'), 'cheaper', 'ml').caveats, ['other-purpose']);
  assert.equal(run(sh('שמפו פנטן לגברים 500 מל'), sh('שמפו הוואי 500 מל'), 'cheaper', 'ml').reason, 'variant');
  const tp = (n) => it(n, 'toothpaste', 'ניקיון וטואלטיקה', ml(100));
  assert.equal(run(tp('משחת שיניים להלבנה 100 מל'), tp('משחת שיניים לחניכיים 100 מל'), 'cheaper', 'ml').reason, 'variant');
  // 6: fresh for frozen on a missing line only, the one difference
  const breast = (n, c) => it(n, c, 'בשר ועוף', g(1000));
  const twin = run(breast('חזה עוף קפוא 1 ק"ג', 'chicken-breast-frozen'), breast('חזה עוף טרי 1 ק"ג', 'chicken-breast'), 'missing');
  assert.deepEqual([twin.ok, twin.caveats, twin.confirmOnly, twin.stateFallback], [true, ['fresh-not-frozen'], true, true]);
  assert.deepEqual(run(breast('חזה עוף טרי 1 ק"ג', 'chicken-breast'), breast('חזה עוף קפוא 1 ק"ג', 'chicken-breast-frozen'), 'missing').caveats, ['frozen-not-fresh']);
  assert.equal(run(breast('חזה עוף קפוא 1 ק"ג', 'chicken-breast-frozen'), breast('חזה עוף טרי 1 ק"ג', 'chicken-breast'), 'cheaper').ok, false);
  // 7: formula keeps its size
  const f = (n, s) => it(n, 'baby-formula-stage-1', 'תינוקות', g(s));
  assert.equal(run(f('מטרנה שלב 1 700 גרם', 700), f('סימילאק שלב 1 700 גרם', 700), 'missing').ok, true);
  assert.equal(run(f('מטרנה שלב 1 700 גרם', 700), f('סימילאק שלב 1 900 גרם', 900), 'missing').reason, 'size');
});

test('6.12 ruling 8, the full form, ships off: the cheaper route reads the chains\' names only once rules.json turns it on', async () => {
  const { compileRules, RULES_FILE, rules } = await import('../src/pricing/substituteRules.js');
  const { readFileSync } = await import('node:fs');
  assert.equal(rules().shopperNamesOnCheaper, false);
  // (the narrow form ships on since 6.12.2026, Naor; "off" here is neither form)
  const shipped = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
  const off = compileRules({ ...shipped, variant: { ...shipped.variant, shopperNamesFillOnCheaper: false } });
  const on = compileRules({ ...JSON.parse(readFileSync(RULES_FILE, 'utf8')), variant: { ...JSON.parse(readFileSync(RULES_FILE, 'utf8')).variant, shopperNamesOnCheaper: true } });
  const spread = (name, brand, names) => ({ name, conceptId: 'chocolate-spread', category: 'שימורים', isWeighted: false, size: { value: 500, unit: 'g', count: 1 }, brand, names });
  const args = { product: spread('ממרח השחר 500 גרם', 'השחר', ['השחר ממרח שוקולד חלבי 500 גר']), candidate: spread('ממרח בטעם שוקולד פרה', 'פרה'), requireSize: true, sizeUnit: 'g', purpose: 'cheaper', qty: 1 };
  assert.equal(compatible(args, off).ok, false, 'off: X403/X502 as before');
  assert.equal(compatible(args, on).ok, true, 'on: the chain\'s "שוקולד" speaks');
});

test('6.12 ruling 6: an X-fresh / X-frozen pair is a state twin too (strawberries, cherries)', () => {
  const it = (n, c) => ({ name: n, conceptId: c, category: 'ירקות ופירות', isWeighted: false, size: { value: 800, unit: 'g', count: 1 } });
  const run = (a, b, purpose) => compatible({ product: a, candidate: b, requireSize: true, sizeUnit: 'g', purpose, qty: 1 });
  assert.deepEqual(run(it('תות שדה קפוא 800 גרם', 'strawberry-frozen'), it('תות שדה 800 גרם', 'strawberry-fresh'), 'missing').caveats, ['fresh-not-frozen']);
  assert.deepEqual(run(it('תות שדה 800 גרם', 'strawberry-fresh'), it('תות שדה קפוא 800 גרם', 'strawberry-frozen'), 'missing').caveats, ['frozen-not-fresh']);
  assert.equal(run(it('תות שדה 800 גרם', 'strawberry-fresh'), it('תות שדה קפוא 800 גרם', 'strawberry-frozen'), 'cheaper').ok, false);
  assert.equal(run(it('דובדבן 800 גרם', 'cherry-fresh'), it('עגבניית שרי 800 גרם', 'tomato-cherry'), 'missing').stateFallback, undefined);
});

// Backend 6.12.2026 on 54fd7ba: an unconfirmed percent is a difference of its own - never beside another form of sale,
// never beside another size on a cheaper offer.
test('6.12 ruling 4: percent-unconfirmed stacks with no counter offer and no size-band offer', () => {
  const it = (name, conceptId, size, more = {}) => ({ name, conceptId, category: 'חלב וביצים', isWeighted: false, size, ...more });
  const g = (v) => ({ value: v, unit: 'g', count: 1 });
  const run = (a, b) => compatible({ product: a, candidate: b, requireSize: true, sizeUnit: 'g', purpose: 'cheaper', qty: 1 });
  const yellow = (n, v) => it(n, 'yellow-cheese-block', g(v));
  assert.equal(run(yellow('גבינה צהובה פרוסה 28% 200 גרם', 200), yellow('גבינה צהובה פרוסות 400 גרם', 400)).reason, 'percent');
  assert.deepEqual(run(yellow('גבינה צהובה פרוסה 28% 200 גרם', 200), yellow('גבינה צהובה פרוסות 200 גרם', 200)).caveats, ['percent-unconfirmed']);
  const napoleon = it('נפוליאון גבינת שמנת מוקצפת בטעם טבעי 25% שומן', 'cream-cheese', g(180));
  assert.equal(run(napoleon, it('גבינת שמנת', 'cream-cheese', null, { isWeighted: true })).reason, 'percent');
  assert.deepEqual(run(napoleon, it('גבינת שמנת 25%', 'cream-cheese', null, { isWeighted: true })).caveats, ['other-form-of-sale']);
});

// The ruling-4 measurement (6.12.2026): a matcha Oatly was offered for a plain Alpro oat drink - matcha is a flavour
// (rules.json variant.words), in drinks, chocolate and oats alike.
test('matcha is a flavour word: never a stand-in for the plain product', () => {
  const it = (n) => ({ name: n, conceptId: 'oat-milk-drink', category: 'חלב וביצים', isWeighted: false, size: { value: 1000, unit: 'ml', count: 1 } });
  const run = (a, b) => compatible({ product: it(a), candidate: it(b), requireSize: true, sizeUnit: 'ml', purpose: 'cheaper', qty: 1 });
  assert.equal(run('אלפרו שיבולת שועל 1 ל', 'אוטלי משקה מאצה שיבולת שועל 1 ליטר').reason, 'variant');
  assert.equal(run('אוטלי משקה מאצה שיבולת שועל 1 ליטר', 'משקה שיבולת שועל מאצה 1 ליטר').ok, true);
});

// Main session 6.12.2026, on ruling 6's sample (a plain beef burger answered by a frozen entrecote burger): the state is
// the one difference - the kinds are judged inside the twin, and a twin with no kinds of its own reads its pair's.
test('6.12 ruling 6: kinds are judged across the fresh/frozen twin; burgers, beef cuts and numbered cuts have kinds', () => {
  const b = (n, c) => ({ name: n, conceptId: c, category: 'בשר ועוף', isWeighted: false, size: { value: 400, unit: 'g', count: 1 } });
  const run = (a, ca, c, cc, purpose = 'missing') => compatible({ product: b(a, ca), candidate: b(c, cc), requireSize: true, sizeUnit: 'g', purpose, qty: 1 });
  assert.equal(run('המבורגר מסעדות 400 גרם בלדי', 'burger-beef', 'אנטריקוט בורגר מנתח מובחר קפוא 400 גרם', 'burger-beef-frozen').reason, 'variant');
  assert.deepEqual(run('המבורגר מסעדות 400 גרם בלדי', 'burger-beef', 'המבורגר בלדי קפוא 400 גרם', 'burger-beef-frozen').caveats, ['frozen-not-fresh']);
  assert.deepEqual(run('המבורגר אנטריקוט 400 גרם', 'burger-beef', 'אנטריקוט בורגר מנתח מובחר קפוא 400 גרם', 'burger-beef-frozen').caveats, ['frozen-not-fresh']);
  assert.equal(run('המבורגר בקר 400 גרם', 'burger-beef', 'המבורגר אנגוס 400 גרם', 'burger-beef', 'cheaper').reason, 'variant');
  assert.equal(run('מיני המבורגר עם כבש 400 גרם', 'burger-beef', 'המבורגר בקר 400 גרם', 'burger-beef').reason, 'variant');
  assert.equal(run('המבורגר מסעדות 500 גר מעדני הטלה', 'burger-beef', 'המבורגר בקר 400 גרם', 'burger-beef').ok, true, 'a brand, not lamb');
  assert.equal(run('אונטר ריב בקר טרי', 'beef-cuts', 'טבעות בקר קפוא ארוז', 'beef-cuts-frozen').reason, 'variant');
  assert.deepEqual(run('אונטר ריב בקר טרי', 'beef-cuts', 'מכסה הצלע בקר קפוא חלק', 'beef-cuts-frozen').caveats, ['frozen-not-fresh']);
  assert.equal(run('בשר מס 6 חלק', 'beef-cut-numbered', 'בשר מס 88 חלק קפוא', 'beef-cut-numbered-frozen').reason, 'variant');
  assert.equal(run('שניצל עוף קפוא 400 גרם', 'schnitzel-chicken-frozen', 'שניצל עוף ותירס 400 גרם', 'schnitzel-chicken').reason, 'variant', 'the frozen twin reads the fresh kinds');
});

// Main session 6.12.2026, the narrow form of ruling 8 (variant.shopperNamesFillOnCheaper): on the cheaper route the
// chains' names fill a flavour the catalogue name leaves unstated - never contradict it, never a second value.
test('6.12 ruling 8, the fill-only form: ships on (Naor 6.12.2026, after the backend\'s gate); the chains\' names fill an unstated flavour only', async () => {
  const { compileRules, RULES_FILE, rules } = await import('../src/pricing/substituteRules.js');
  const { readFileSync } = await import('node:fs');
  assert.equal(rules().shopperNamesFill, true);
  const raw = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
  const on = compileRules({ ...raw, variant: { ...raw.variant, shopperNamesFillOnCheaper: true } });
  const off = compileRules({ ...raw, variant: { ...raw.variant, shopperNamesFillOnCheaper: false } });
  const spread = (name, brand, names) => ({ name, conceptId: 'chocolate-spread', category: 'שימורים', isWeighted: false, size: { value: 500, unit: 'g', count: 1 }, brand, names });
  const run = (p, c, r) => compatible({ product: p, candidate: c, requireSize: true, sizeUnit: 'g', purpose: 'cheaper', qty: 1 }, r);
  const parah = spread('ממרח בטעם שוקולד פרה', 'פרה');
  // X403's class: the catalogue name states no flavour, the chain's does - it fills
  assert.equal(run(spread('ממרח השחר 500 גרם', 'השחר', ['השחר ממרח שוקולד 500 גר']), parah, off).ok, false, 'off: as before');
  assert.equal(run(spread('ממרח השחר 500 גרם', 'השחר', ['השחר ממרח שוקולד 500 גר']), parah, on).ok, true, 'on: filled');
  // never contradicts what the catalogue name states
  assert.equal(run(spread('ממרח השחר לוז 500 גרם', 'השחר', ['השחר ממרח שוקולד 500 גר']), parah, on).ok, false);
  // (a white chocolate spread is a kind of its own: rules.json variant.groups.chocolate-spread)
  assert.equal(run(spread('ממרח שוקולד לבן 300 גרם', 'שוקולייק'), parah).reason, 'variant');
  // two chains stating two flavours fill nothing
  assert.equal(run(spread('ממרח השחר 500 גרם', 'השחר', ['השחר ממרח שוקולד 500 גר', 'השחר ממרח לוז 500 גר']), parah, on).ok, false);
  // X502's class: Milka Sensation's catalogue name states no flavour; the chains' say chocolate chips in a chocolate filling
  const pack = (conceptId, name, v, more) => ({ name, conceptId, category: 'חטיפים ומתוקים', isWeighted: false, size: { value: v, unit: 'g', count: 1 }, ...more });
  const milka = pack('cookies-sandwich-filled', 'עוגיות מילקה סנסיישן', 156, { brand: 'מילקה', names: ["עוגיות שוקוצ'יפס במילוי שוקולד סנסיישן"] });
  const same = pack('cookies-sandwich-filled', "עוגיות שוקוצ'יפס במילוי שוקולד 176 גרם", 176, { brand: 'אסם' });
  const vanilla = pack('cookies-sandwich-filled', 'עוגיות סנדביץ במילוי וניל 176 גרם', 176, { brand: 'רמי לוי' });
  const silent = pack('cookies-sandwich-filled', "צ'וקולטה עוגיות סנדביץ 176גר רמי לוי", 176, { brand: 'רמי לוי' });
  assert.equal(run(milka, same, off).ok, false, 'off: as before');
  assert.equal(run(milka, same, on).ok, true, 'on: filled, the same flavour');
  assert.equal(run(milka, vanilla, on).ok, false, 'on: another flavour');
  // a filled value never refuses a candidate that states nothing on it: judged as before
  assert.equal(run(milka, silent, on).ok, run(milka, silent, off).ok);
});

// Main session 6.12.2026 (QA R5: 0.202 kg of Parmesan priced as two 200 g packs, 50.60): whole packs short of a weighed
// amount by up to rules.json weighedShortfall.tolerance (3%) of it cover it. Measured over R1-R5: 11 of 48 weighed lines.
test('a weighed amount: whole packs up to 3% short cover it; counted units are untouched', async () => {
  const { packsForKilos, wholePacks, rules } = await import('../src/pricing/substituteRules.js');
  assert.equal(rules().weighedShortfall, 0.03);
  assert.equal(packsForKilos(0.202, 200), 1);
  assert.equal(packsForKilos(0.51, 500), 1);
  assert.equal(packsForKilos(0.21, 200), 2, '5% short is not covered');
  assert.equal(packsForKilos(1.272, 460), 3);
  assert.equal(packsForKilos(0.1, 200), 1);
  assert.equal(wholePacks(1 / 2, 2.02), 5, 'counted units: no tolerance');
  const parmesan = { name: 'גבינה קשה פרמזן', conceptId: 'parmesan-cheese', category: 'מעדנייה', isWeighted: true, size: null };
  const pack = { name: 'גבינה פרמזן 200 גר', conceptId: 'parmesan-cheese', category: 'מעדנייה', isWeighted: false, size: { value: 200, unit: 'g', count: 1 } };
  const v = compatible({ product: parmesan, candidate: pack, requireSize: true, sizeUnit: 'g', purpose: 'missing', qty: 0.202 });
  if (v.ok) assert.equal(v.packs, 1);
});

// The fill and the gender rule (main session 6.12.2026): a gender the chains' names fill is held against a silent candidate
// as a stated one is - the axis says so (_candidateUnknown: assumed); a filled value elsewhere never refuses a silent one.
// (main session 6.12.2026, after the backend's final sample: the fill is purely additive - what the catalogue name alone
// accepts keeps exactly that verdict, so a filled gender no longer refuses a silent candidate; superseding 1de44f1)
test('ruling 8 fill-only: purely additive - a filled value never refuses what the catalogue name accepts, and only filled passes are marked', async () => {
  const { compileRules, RULES_FILE } = await import('../src/pricing/substituteRules.js');
  const { readFileSync } = await import('node:fs');
  const raw = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
  const on = compileRules({ ...raw, variant: { ...raw.variant, shopperNamesFillOnCheaper: true } });
  const d = (name, names) => ({ name, conceptId: 'deodorant', category: 'טיפוח ויופי', isWeighted: false, size: { value: 150, unit: 'ml', count: 1 }, names });
  const axe = d('אקס דאודורנט ספריי בלאק 150 מל', ['ספריי אקס לגבר בלאק 150 מל']);
  const run = (c) => compatible({ product: axe, candidate: c, requireSize: true, sizeUnit: 'ml', purpose: 'cheaper', qty: 1 }, on);
  assert.deepEqual(run(d('קרליין דאודורנט ספריי 150 מל')), { ok: true, packs: 1 }, 'the catalogue name accepts it: unchanged, unmarked');
  assert.equal(run(d('דאודורנט ספריי לגבר 150 מל')).ok, true);
  // Victory: other chains add "green tea" to a cucumber spray; the cucumber candidate the catalogue name accepts stays plain
  const cucumber = d('דאו ספריי בניחוח מלפפון 150 מל', ['דאו ספריי מלפפון ותה ירוק 150 מל']);
  assert.deepEqual(compatible({ product: cucumber, candidate: d('דאו ספריי מלפפון 150 מל'), requireSize: true, sizeUnit: 'ml', purpose: 'cheaper', qty: 1 }, on), { ok: true, packs: 1 });
});

// Backend 6.12.2026 (main's gate for ruling 8's narrow form): a cheaper offer that passes only because a chain name filled
// a value carries `filled: true` - the backend makes it confirm-only with the caveat 'chain-name'.
test('ruling 8 fill-only: a verdict that passes only through the fill is marked filled', async () => {
  const { compileRules, RULES_FILE } = await import('../src/pricing/substituteRules.js');
  const { readFileSync } = await import('node:fs');
  const raw = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
  const on = compileRules({ ...raw, variant: { ...raw.variant, shopperNamesFillOnCheaper: true } });
  const sp = (name, brand, names) => ({ name, conceptId: 'chocolate-spread', category: 'שימורים', isWeighted: false, size: { value: 500, unit: 'g', count: 1 }, brand, names });
  const args = { product: sp('ממרח השחר 500 גרם', 'השחר', ['השחר ממרח שוקולד 500 גר']), candidate: sp('ממרח בטעם שוקולד פרה', 'פרה'), requireSize: true, sizeUnit: 'g', purpose: 'cheaper', qty: 1 };
  const off = compileRules({ ...raw, variant: { ...raw.variant, shopperNamesFillOnCheaper: false } });
  assert.deepEqual(compatible(args, on), { ok: true, packs: 1, filled: true });
  assert.deepEqual(compatible(args), compatible(args, on), 'the shipped rules have it on (Naor 6.12.2026)');
  assert.equal(compatible(args, off).filled, undefined, 'off: never marked');
  assert.equal(compatible({ ...args, candidate: sp('ממרח השחר 500 גרם', 'השחר') }, on).filled, undefined, 'passes anyway: not marked');
  assert.equal(compatible({ ...args, purpose: 'missing' }, on).filled, undefined, 'the missing route always read the chains\' names');
});

// Main session 6.12.2026 (QA on production, Jacobs Gold 4607001774556): on the cheaper route a kind only the chains' names
// state, against a candidate stating none, is confirm-only with the caveat 'kind-unconfirmed' - never plain, never applied.
test('cheaper route: a chain-known kind against a silent candidate is kind-unconfirmed, confirm-only', () => {
  const c = (n, names) => ({ name: n, conceptId: 'coffee-instant', category: 'משקאות', isWeighted: false, size: { value: 190, unit: 'g', count: 1 }, names });
  const jacobs = c('קפה נמס גייקובס גולד 190 גרם', ["קפה נמס ג'קובס מיובש בהקפאה 190 ג"]);
  const run = (cand, purpose = 'cheaper') => compatible({ product: jacobs, candidate: cand, requireSize: true, sizeUnit: 'g', purpose, qty: 1 });
  assert.deepEqual(run(c('קפה נמס 190 גרם')), { ok: true, packs: 1, caveats: ['kind-unconfirmed'], confirmOnly: true });
  assert.equal(run(c('קפה נמס מגורען 190 גרם')).ok, false, 'a stated other kind is refused');
  assert.equal(run(c('קפה נמס 190 גרם'), 'missing').ok, false, 'the missing route reads the chains\' names: refused as before');
  // a shopper whose catalogue name states its kind, or whose chains disagree, is untouched
  const stated = c('קפה נמס מיובש בהקפאה 190 גרם');
  assert.equal(compatible({ product: stated, candidate: c('קפה נמס מיובש בהקפאה 100 גרם'), requireSize: true, sizeUnit: 'g', purpose: 'cheaper', qty: 1 }).caveats?.includes('kind-unconfirmed') ?? false, false);
});
