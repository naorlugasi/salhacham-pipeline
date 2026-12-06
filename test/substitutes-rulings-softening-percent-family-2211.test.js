import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { findSubstitute, findSubstitutes, familyOf, _setConceptLookup, _setFamilyTree } from '../src/pricing/substitutes.js';
import { compatible, compileRules, rules, statedPercent, variantSignature } from '../src/pricing/substituteRules.js';

/**
 * Rulings 5 and 10 of the receipt audit (Naor, 22.11.2026, "כן, כולן"; receipt-audit-2026-11-20/phase2, step
 * r2-en-softening-percent-family):
 *   5. other-flavour softening, as a last resort, softens a FLAVOUR difference only, never a KIND difference (no Earl
 *      Grey for mint tea when they are kinds; no other vegetable). With ruling 6 (the brand alone never refuses) it is
 *      offered from another brand too - as the one difference - and the shopper's brand ranks first.
 *  10. a vegetable family or a fat-percent neighbour is not a substitute source across kinds: another vegetable is
 *      never offered; a dairy product of another fat percent is offered only as the nearest percent of the same
 *      product, with a caveat ('other-percent'); an unknown percent never qualifies.
 * Names and prices are the chains' own, from the 19.11 catalogs of the five receipts. The concepts' size units are
 * pinned here (the concept config belongs to another track); the rules are the live rules.json.
 */
const CONCEPTS = {
  'pickled-peppers': { id: 'pickled-peppers', sizeUnit: 'g' },
  'tahini-salad': { id: 'tahini-salad', sizeUnit: 'g' },
  'chocolate-filled-snack': { id: 'chocolate-filled-snack', sizeUnit: 'g' },
  'gouda-cheese': { id: 'gouda-cheese', sizeUnit: 'g' },
  'bulgarian-cheese': { id: 'bulgarian-cheese', sizeUnit: 'g' },
  'bulgarian-cheese-16': { id: 'bulgarian-cheese-16', sizeUnit: 'g' },
  'bulgarian-cheese-24': { id: 'bulgarian-cheese-24', sizeUnit: 'g' },
};
_setConceptLookup((id) => CONCEPTS[id] ?? null);
test.after(() => { _setConceptLookup(null); _setFamilyTree(null); });

const r = rules();
const g = (value, count = 1) => ({ value, unit: 'g', count });
const ml = (value, count = 1) => ({ value, unit: 'ml', count });
const pack = (conceptId, category, name, size, more = {}) => ({ name, conceptId, category, isWeighted: false, size, ...more });
const missing = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: true, purpose: 'missing', ...more });
const cheaper = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: true, purpose: 'cheaper', ...more });
const OTHER_FLAVOUR = { ok: true, caveats: ['other-flavour'] };
const product = (id, name, conceptId, category, size, more = {}) => ({ id, gtin: id, name, conceptId, category, size, unit: "יח'", isWeighted: false, aliases: [], privateLabelOf: null, brand: null, ...more });
const row = (p, price, name = p.name, promotions = []) => ({ storeItemId: `S_${p.id}`, gtin: p.gtin, code: p.gtin, name, price, isWeighted: p.isWeighted, unit: "יח'", inStock: true, promotions });
const argsAt = (products, items, shopper, qty = 1) => ({ product: shopper, qty, chainId: 'chain', mapping: new MappingEngine({ products, catalogs: { chain: { items } }, strictGtin: true }), policy: 'cheapest', purpose: 'missing', referencePrice: shopper.basePrice ?? null });
const PANTRY = 'שימורים';
const SNACKS = 'חטיפים וממתקים';
const DELI = 'מעדנייה';
const DAIRY = 'חלב וביצים';
const DRINKS = 'משקאות';

// --- ruling 5: a flavour, never a kind ------------------------------------------------------------------------

test('ruling 5 + 6: another brand\'s other flavour is the last resort, as the one difference (R3 line 11, sliced jalapeno)', () => {
  const tomer = pack('pickled-peppers', PANTRY, 'פרוסות פלפל חלפיניו בצנצנת 190גר', g(190), { brand: 'תומר' });
  const sweet = pack('pickled-peppers', PANTRY, 'פרוסות פלפל חלפיניו חריף בחומץ בטעם חמוץ מתוק', g(190), { brand: 'שקדיה' });
  assert.deepEqual(missing(tomer, sweet), OTHER_FLAVOUR);
  assert.equal(cheaper(tomer, sweet).reason, 'variant', 'never "the same for less"');
  // one difference only: of another brand, another size or an unconfirmed size with it is two
  assert.equal(missing(tomer, { ...sweet, size: g(440) }).reason, 'variant');
  assert.equal(missing({ ...tomer, size: null }, sweet).reason, 'variant');
  // the same brand keeps what it had: an unconfirmed size with another flavour, never another size with it (11.10)
  assert.deepEqual(missing({ ...tomer, size: null }, { ...sweet, brand: 'תומר' }), { ok: true, caveats: ['size-unconfirmed', 'other-flavour'] });
  assert.equal(missing(tomer, { ...sweet, brand: 'תומר', size: g(440) }).reason, 'variant');
});

test('ruling 5: a flavour cut off another brand\'s name is unknown, never "another flavour"; the same brand keeps it', () => {
  const pretzel = (name, brand) => pack('pretzels', SNACKS, name, g(300), { brand });
  const salted = pretzel('בייגלה שטוחים עם מלח', 'מאיר בייגל');
  assert.equal(missing(salted, pretzel('בייגלה שטוחים בטעם ת', 'אסם')).reason, 'variant');
  assert.deepEqual(missing(salted, pretzel('בייגלה שטוחים בטעם ת', 'מאיר בייגל')), OTHER_FLAVOUR);
});

test('ruling 5: a concept\'s own kind-words are kinds from another brand (walnut oil, a Click filling)', () => {
  const walnut = (name, brand) => pack('walnuts', PANTRY, name, null, { brand });
  const whole = walnut('אגוזי מלך 150 גר', 'מיה');
  assert.equal(missing(whole, walnut('שמן אגוזי מלך 1 ליטר', 'אחר'), { requireSize: false }).reason, 'variant');
  assert.equal(missing(whole, walnut('פאי אגוזים', 'אחר'), { requireSize: false }).reason, 'variant');
  // ...and from the same brand (review 27.11.2026): a kind-word is a kind, never 'other-flavour' - outside the
  // concepts that declare their kind-words tastes (variant.kindwordIsFlavour)
  for (const name of ['שמן אגוזי מלך 1 ליטר', 'פאי אגוזים', 'מיקס אגוזים']) {
    assert.equal(missing(whole, walnut(name, 'מיה'), { requireSize: false }).reason, 'variant', name);
  }
  // a chocolate bar's inclusion is a taste (variant.kindwordIsFlavour): cornflakes against rice crisps, the same brand (225)
  const para = (name) => pack('chocolate-bar-milk', SNACKS, name, g(100), { brand: 'פרה' });
  assert.deepEqual(missing(para('שוקולד פרה חלב קורנפלקס 100 גרם'), para('שוקולד חלב עם פצפוצי אורז פרה 100 גרם')), OTHER_FLAVOUR);
  // tastes: a Click filling, a chocolate bar's inclusion, a Bamba filling, a pizza topping, a pet food's taste;
  // kinds: walnut oil, a boureka's filling, tuna in oil or brine, a quinoa's colour
  for (const id of ['chocolate-filled-snack', 'chocolate-bar-milk', 'bamba', 'frozen-pizza-ready', 'cat-food-wet']) assert.ok(r.kindwordIsFlavour.has(id), id);
  for (const id of ['walnuts', 'bourekas-frozen', 'tuna-canned', 'quinoa', 'dates']) assert.ok(!r.kindwordIsFlavour.has(id), id);
  const boureka = (name) => pack('bourekas-frozen', 'קפואים', name, g(800), { brand: 'מעדנות' });
  assert.equal(missing(boureka('מיני בורקס גבינה מעדנות 800 גרם'), boureka('בורקס תפוחי אדמה מעדנות 800 גרם')).reason, 'variant', 'another filling of the same brand is another boureka');
  // Click: the filling of a 65 g bag is its flavour (variant.concepts, form._notAForm) - the same brand's other filling
  // is offered (receipt audit 861; ruling X513 replaced), another brand's is not
  const click = (name, brand = 'קליק') => pack('chocolate-filled-snack', SNACKS, name, g(65), { brand });
  assert.deepEqual(variantSignature('קליק ביסקוויט 65 גרם', r, 'chocolate-filled-snack'), ['kind:click', 'ביסקוויט']);
  assert.deepEqual(variantSignature('חטיף ביסקויט שוקולד חלב 65 גר קליק', r, 'chocolate-filled-snack'), ['kind:click', 'ביסקוויט', 'שוקולד'], 'one filling, two spellings (variant.fold)');
  assert.deepEqual(missing(click('קליק ביסקוויט 65 גרם'), click('קליק עוגי 65 גרם')), OTHER_FLAVOUR);
  assert.deepEqual(missing(click('קליק ביסקוויט 65 גרם'), click('קליק מיקס 65 גרם', 'קליק')), OTHER_FLAVOUR);
  assert.equal(missing(click('קליק ביסקוויט 65 גרם'), click('קליק עוגי 65 גרם', 'אחר')).reason, 'variant');
  // a Click bar is another kind than the bag of bites, from the same brand too
  for (const bar of ['חטיף קליק אין קרם נוגט 38 גרם', 'קליק אוקיי נוגט בציפוי שוקולד חלב 35 גרם', 'קליק Cream – חטיף שוקולד קרם חלבי ועוגיות', 'קליק טבלת שוקו קראנץ 85 גרם']) {
    assert.deepEqual(variantSignature(bar, r, 'chocolate-filled-snack').filter((w) => w.startsWith('kind:')), ['kind:click-bar'], bar);
    assert.equal(missing(click('קליק ביסקוויט 65 גרם'), { ...click(bar), size: g(65) }).reason, 'variant', bar);
  }
});

test('ruling 5: a concept\'s kind-words soften only where they are tastes (variant.kindwordIsFlavour), the same brand only', () => {
  const words = { words: ['שוקולד'], concepts: { snack: ['ביסקוויט', 'עוגי'] } };
  const bag = { name: 'קליק ביסקוויט', conceptId: 'snack', category: SNACKS, isWeighted: false, size: g(65), brand: 'קליק' };
  const oogi = { ...bag, name: 'קליק עוגי' };
  const strict = compileRules({ variant: words });
  assert.equal(compatible({ product: bag, candidate: oogi, requireSize: true, purpose: 'missing' }, strict).reason, 'variant', 'an engine given no list refuses every kind-word');
  const tastes = compileRules({ variant: { ...words, kindwordIsFlavour: { concepts: ['snack'] } } });
  assert.deepEqual(compatible({ product: bag, candidate: oogi, requireSize: true, purpose: 'missing' }, tastes), OTHER_FLAVOUR);
  assert.equal(compatible({ product: bag, candidate: { ...oogi, brand: 'אחר' }, requireSize: true, purpose: 'missing' }, tastes).reason, 'variant', 'another brand\'s kind-word: never');
  assert.equal(compatible({ product: bag, candidate: oogi, requireSize: true, purpose: 'cheaper' }, tastes).reason, 'variant');
});

test('ruling 5 + 6: another brand softens only where the flavour is the free dimension of one product (variant.crossBrandFlavour)', () => {
  // review 27.11.2026, measured on the 19.11 snapshot: in a shelf of named products another brand's "other flavour"
  // is another product - Cheetos peanut balls for Reese's Nutrageous, a Mars 5-pack for a Snickers peanut 5-pack
  const reeses = pack('peanut-snack-bar', SNACKS, "ריסס נוטרג'ס חטיף שוקולד 47 גרם", g(47), { brand: 'ריסס' });
  assert.equal(missing(reeses, pack('peanut-snack-bar', SNACKS, "צ'יטוס פאפס כדורי בוטנים 45 גרם", g(45), { brand: "צ'יטוס" })).reason, 'variant');
  const snickers = pack('chocolate-filled-snack', SNACKS, 'סניקרס חטיף שוקולד עם חמאת בוטנים חמישייה', g(225), { brand: 'סניקרס' });
  assert.equal(missing(snickers, pack('chocolate-filled-snack', SNACKS, 'חטיף מארס מארז חמישייה 225 גרם', g(225), { brand: 'מארס' })).reason, 'variant');
  for (const id of ['pickled-peppers', 'tahini-salad', 'water-soda']) assert.ok(r.crossBrandFlavour.has(id), id);
  assert.ok(!r.crossBrandFlavour.has('peanut-snack-bar') && !r.crossBrandFlavour.has('chocolate-filled-snack'));
  // a listed concept: another brand's other flavour is the last resort (R3 line 101, soda water lemon-lime)
  const lemonLime = pack('water-soda', DRINKS, 'סודה לימון ליים 1.5 ליטר', ml(1500));
  assert.deepEqual(missing(lemonLime, pack('water-soda', DRINKS, 'מי סודה 1.5 ליטר', ml(1500), { brand: 'שוופס' })), OTHER_FLAVOUR);
  // produce has no brand: a variety is softened only where the concept is listed - cherry tomatoes (receipt audit
  // 836: plain cherries for date-shaped ones), never a plain pear for a nashi ("אגס תפוח")
  assert.ok(r.crossBrandFlavour.has('tomato-cherry'));
  const fruit = (conceptId, name) => pack(conceptId, 'ירקות ופירות', name, null, { isWeighted: true });
  assert.equal(missing(fruit('pear', 'אגס'), fruit('pear', 'אגס תפוח'), { requireSize: false }).reason, 'variant');
  assert.equal(missing(fruit('pear', 'אגס תפוח'), fruit('pear', 'אגס'), { requireSize: false }).reason, 'variant');
  // the switch is per concept: an engine given no list softens across brands nowhere, the same brand as before
  const bare = compileRules({ variant: { words: ['לימונ', 'תות'] } });
  const soda = { name: 'סודה לימון', conceptId: 'water-soda', category: DRINKS, isWeighted: false, size: null, brand: 'טמפו' };
  assert.equal(compatible({ product: soda, candidate: { ...soda, name: 'סודה תות', brand: 'שוופס' }, requireSize: false, purpose: 'missing' }, bare).reason, 'variant');
  assert.deepEqual(compatible({ product: soda, candidate: { ...soda, name: 'סודה תות' }, requireSize: false, purpose: 'missing' }, bare), OTHER_FLAVOUR);
});

test('ruling 5: where the flavour is the kind it is never softened - tea, a ready salad (variant.flavourIsKind)', () => {
  const tea = (name, brand = 'ויסוצקי') => pack('tea-black', DRINKS, name, g(1.5, 25), { brand });
  assert.equal(missing(tea('תה נענע ויסוצקי 25 יחידות'), tea('תה ארל גריי ויסוצקי 25 יחידות')).reason, 'variant', 'no Earl Grey for mint tea');
  const herbal = (name, brand) => pack('tea-herbal', DRINKS, name, g(1.5, 25), { brand });
  assert.equal(missing(herbal('הגן הקסום תה טעם תפוח וקינמון סיידר ויסוצקי 25 יח', 'הגן הקסום'), herbal('חליטת צמחים קמומיל 25 יח', 'פומפדור')).reason, 'variant');
  const salad = (name) => pack('deli-salad-other', DELI, name, g(400));
  assert.equal(missing(salad('סלט גזר בלימון 400 גרם'), salad('סלט תפוח אדמה אסלי 400 גרם')).reason, 'variant', 'no other vegetable');
  for (const id of ['tea-herbal', 'tea-black', 'tea-black-other', 'tea-green', 'deli-salad-other']) assert.ok(r.flavourIsKind.has(id), id);
  // the switch is per concept: an engine given none softens as before
  const bare = compileRules({ variant: { words: ['נענע', 'לימונ'] } });
  const t = { name: 'תה נענע', conceptId: 'tea-black', category: DRINKS, isWeighted: false, size: null, brand: 'ויסוצקי' };
  assert.deepEqual(compatible({ product: t, candidate: { ...t, name: 'תה לימון' }, requireSize: false, purpose: 'missing' }, bare), OTHER_FLAVOUR);
});

test('ruling 5, wording choice: green (parsley) tahini salad against the plain one is a flavour difference (R4 line 13, R5 line 56)', () => {
  const green = pack('tahini-salad', DELI, 'סלט טחינה ירוקה עם פטרוזיליה', g(300), { brand: 'סלטי משני' });
  assert.ok(variantSignature(green.name, r, 'tahini-salad').includes('kind:green'));
  assert.deepEqual(missing(green, pack('tahini-salad', DELI, 'טחינה אמיתית 225 גרם', g(225), { brand: 'צבר' })), OTHER_FLAVOUR);
  assert.equal(missing(green, pack('tahini-salad', DELI, 'סלט טחינה 500 גרם', g(500), { brand: 'אחלה' })).reason, 'variant', 'another brand, flavour and size: two differences');
  assert.equal(cheaper(green, pack('tahini-salad', DELI, 'טחינה אמיתית 225 גרם', g(225), { brand: 'צבר' })).reason, 'variant');
});

test('ruling 5 + 6: the last resort ranks the shopper\'s brand first, then the same-product order (R5 line 21, Click at hazihinam)', () => {
  const S = SNACKS;
  const shopper = product('7290112494221', 'קליק ביסקוויט 65 גרם', 'chocolate-filled-snack', S, g(65), { brand: 'קליק', basePrice: 7.9 });
  const oogi = product('7290112494290', 'קליק עוגי 65 גרם', 'chocolate-filled-snack', S, g(65), { brand: 'קליק' });
  const mix = product('7290116538945', 'קליק מיקס 65 גרם', 'chocolate-filled-snack', S, g(65), { brand: 'קליק' });
  const bar = product('7290116536774', 'חטיף קליק אין קרם נוגט 38 גרם', 'chocolate-filled-snack', S, g(38), { brand: 'קליק' });
  const items = [row(oogi, 8.9), row(mix, 8.5), row(bar, 6.5, 'חטיף קליק אין קרם נוגט', [{ type: 'unit', minQty: 1, unitPrice: 3.2, maxQty: 4, club: false }])];
  const args = argsAt([shopper, oogi, mix, bar], items, shopper);
  assert.deepEqual(findSubstitutes(args), [], 'a softened offer is never a list member');
  const best = findSubstitute(args);
  assert.equal(best.product.id, mix.id, 'the cheaper of the same brand\'s bags; the 38 g bar on a 3.20 promotion is another kind');
  assert.deepEqual(best.caveats, ['other-flavour']);

  // another brand's other flavour ranks after the shopper's brand, even when it is cheaper
  const P = PANTRY;
  const tomer = product('7290017058573', 'פרוסות פלפל חלפיניו בצנצנת 190גר', 'pickled-peppers', P, g(190), { brand: 'תומר', basePrice: 8.1 });
  const sweet = product('7290117905456', 'פרוסות פלפל חלפיניו חריף בחומץ בטעם חמוץ מתוק', 'pickled-peppers', P, g(190), { brand: 'שקדיה' });
  const own = product('7290017058999', 'פרוסות פלפל חלפיניו חריף בטעם חמוץ מתוק 190 גרם', 'pickled-peppers', P, g(190), { brand: 'תומר' });
  assert.equal(findSubstitute(argsAt([tomer, sweet, own], [row(sweet, 7.9), row(own, 9.9)], tomer)).product.id, own.id);
  assert.equal(findSubstitute(argsAt([tomer, sweet], [row(sweet, 9.9)], tomer)).product.id, sweet.id, 'alone, another brand\'s is offered');
  // and only when the chain has no same product at all
  const plain = product('7290000000190', 'פלפל חלפיניו פרוס 190 גרם', 'pickled-peppers', P, g(190), { brand: 'יכין' });
  const head = findSubstitute(argsAt([tomer, sweet, plain], [row(sweet, 7.9), row(plain, 9.9)], tomer));
  assert.equal(head.product.id, plain.id);
  assert.equal(head.caveats, undefined);
});

// --- ruling 10: no vegetable family; the nearest fat percent of the same product ---------------------------------

test('ruling 10: a vegetable family is no substitute source - another vegetable is never offered (R5 line 94, cherry tomatoes)', () => {
  const P = 'ירקות ופירות';
  const entries = [
    ...['tomato-cherry', 'tomato', 'tomato-magi'].map((conceptId) => ({ conceptId, family: { id: 'tomato', name: 'עגבניות' }, category: P })),
    ...['onion-yellow', 'onion-red'].map((conceptId) => ({ conceptId, family: { id: 'onion', name: 'בצל' }, category: P })),
    ...['apple-golden', 'apple-granny'].map((conceptId) => ({ conceptId, family: { id: 'apple', name: 'תפוחים' }, category: P })),
    ...['tomato-crushed', 'tomato-diced'].map((conceptId) => ({ conceptId, family: { id: 'tomato', name: 'עגבניות' }, category: PANTRY })),
  ];
  _setFamilyTree(entries);
  try {
    assert.equal(familyOf('tomato-cherry'), null);
    assert.equal(familyOf('onion-red'), null);
    assert.deepEqual(familyOf('apple-golden')?.concepts, ['apple-golden', 'apple-granny'], 'a fruit family is no vegetable (wording choice)');
    assert.deepEqual(familyOf('tomato-crushed')?.concepts, ['tomato-crushed', 'tomato-diced'], 'the canned tomato family is another department');
  } finally { _setFamilyTree(null); }
  for (const id of ['sprout', 'pepper', 'garlic', 'tomato', 'zucchini', 'pumpkin', 'mushroom', 'potato', 'onion']) assert.ok(r.familiesOff.has(`${id}@ירקות ופירות`), id);
});

test('ruling 10: in dairy an unknown percent never qualifies; another percent is the nearest-percent offer (R3 lines 119, 120, 127)', () => {
  const gad = pack('gouda-cheese', DAIRY, 'משולש גאודה בקר 30% שומן 160 גר', g(160), { brand: 'גד' });
  const president = pack('gouda-cheese', DAIRY, 'גבינה קשה למחצה גאודה 28.5% 160 גר` PRES', g(160), { brand: 'PRESIDENT' });
  assert.deepEqual(missing(gad, president), { ok: true, caveats: ['other-percent'], percentGap: 1.5 });
  assert.equal(cheaper(gad, president).reason, 'percent', 'never "the same for less"');
  assert.equal(missing(gad, pack('gouda-cheese', DAIRY, 'גבינת גאודה 200 גרם.', g(200), { brand: 'הנרי ויליך' })).caveats?.[0], 'percent-unconfirmed', 'a candidate that names no fat is unknown'); // (6.12.2026, Naor ruling 4: a fat percent stated on one side only is percent-unconfirmed, confirm-only)
  assert.deepEqual(missing({ ...gad, name: 'משולש גאודה בקר 160 גר' }, president), { ok: true, caveats: ['percent-unconfirmed'], confirmOnly: true }, 'unknown passes on the shopper\'s side'); // (6.12.2026, Naor ruling 4: a fat percent stated on one side only is percent-unconfirmed, confirm-only)
  // never stacked with another flavour; another size goes with it as with the same product
  assert.equal(missing(gad, { ...president, name: 'גבינה גאודה 28% עם שום 160 גרם' }).reason, 'variant');
  assert.deepEqual(missing(gad, { ...president, size: g(250) }), { ok: true, caveats: ['other-size', 'other-percent'], percentGap: 1.5 });
  // a weighed row known only by its name: a yellow cheese cut at "קלאסית 2" is no 28% Emek
  const emek = { ...pack('yellow-cheese-block', DAIRY, 'גבינת עמק 28%', null, { brand: 'עמק' }), isWeighted: true };
  assert.equal(missing(emek, { ...emek, name: 'גבינה צהובה', brand: null }, { candidateName: 'גבינה צהובה קלאסית 2' }).caveats?.[0], 'percent-unconfirmed'); // (6.12.2026, Naor ruling 4: confirm-only now)
  // outside dairy a percent stays as it was: another refused, an unknown one passes
  const beer = (name) => pack('beer', DRINKS, name, ml(500));
  assert.equal(missing(beer('בירה 4.9% 500 מ"ל'), beer('בירה 6% 500 מ"ל')).reason, 'percent');
  assert.deepEqual(missing(beer('בירה 4.9% 500 מ"ל'), beer('בירה 500 מ"ל')), { ok: true });
});

test('ruling 10: a concept split by fat stands for its percent; across the family only the same brand, the nearest one', () => {
  assert.equal(statedPercent(['בולגרית מעודנת במשקל'], 'bulgarian-cheese-24', r), 24);
  assert.equal(statedPercent(['בולגרית 5% במשקל'], 'bulgarian-cheese-24', r), 5, 'a name that states one wins');
  assert.equal(statedPercent(['בולגרית מעודנת במשקל'], 'bulgarian-cheese', r), null);
  const B = (name, conceptId, brand) => ({ ...pack(conceptId, DAIRY, name, null, { brand }), isWeighted: true });
  const shopper = B('בולגרית מעודנת 24% במשקל', 'bulgarian-cheese-24', 'פיראוס');
  // the plain card names no fat (receipt audit 348 / 660: 44.10 against 59-72 for 24%): never
  assert.equal(missing(shopper, B('בולגרית מעודנת במשקל', 'bulgarian-cheese', null)).reason, 'percent');
  assert.equal(missing(shopper, B('בולגרית 16% במשקל', 'bulgarian-cheese-16', 'גד')).reason, 'percent', 'another brand\'s fat-percent leaf is no source');
  assert.deepEqual(missing(shopper, B('בולגרית 16% במשקל', 'bulgarian-cheese-16', 'פיראוס')), { ok: true, caveats: ['other-family', 'other-percent'], percentGap: 8 });

  // the callers keep the nearest only
  _setFamilyTree(['bulgarian-cheese', 'bulgarian-cheese-5', 'bulgarian-cheese-16', 'bulgarian-cheese-24'].map((conceptId) => ({ conceptId, family: { id: 'bulgarian-cheese', name: 'בולגרית' }, category: DAIRY })));
  try {
    const p = (id, name, conceptId) => product(id, name, conceptId, DAIRY, null, { brand: 'פיראוס', isWeighted: true, unit: 'ק"ג' });
    const mine = { ...p('7290002385455', 'בולגרית מעודנת 24% במשקל', 'bulgarian-cheese-24'), basePrice: 69.9 };
    const sixteen = p('7290002385400', 'בולגרית 16% במשקל', 'bulgarian-cheese-16');
    const five = p('7290002385401', 'בולגרית 5% במשקל', 'bulgarian-cheese-5');
    const args = { ...argsAt([mine, sixteen, five], [row(sixteen, 66.9), row(five, 49.9)], mine, 0.5), scope: 'family' };
    const best = findSubstitute(args);
    assert.equal(best.product.id, sixteen.id, '16% is nearer to 24% than the cheaper 5%');
    assert.deepEqual(best.caveats, ['other-family', 'other-percent']);
    assert.equal(findSubstitute({ ...args, scope: 'concept' }), null, 'nothing in the leaf itself');
  } finally { _setFamilyTree(null); }

  // inside the concept the nearest too: 28.5% before 28% and 22% for a 30% gouda, whatever the price
  const shopper2 = product('7290019635697', 'משולש גאודה בקר 30% שומן 160 גר', 'gouda-cheese', DAIRY, g(160), { brand: 'גד', basePrice: 21.9 });
  const pres = product('4823065731865', 'גבינה קשה למחצה גאודה 28.5% 160 גר` PRES', 'gouda-cheese', DAIRY, g(160), { brand: 'PRESIDENT' });
  const light = product('7290000000222', 'גאודה 22% 160 גרם', 'gouda-cheese', DAIRY, g(160), { brand: 'גד' });
  const best2 = findSubstitute(argsAt([shopper2, pres, light], [row(pres, 19.9), row(light, 14.9)], shopper2));
  assert.equal(best2.product.id, pres.id, 'the nearest percent; the same brand ranks first only among the nearest');
  assert.deepEqual(best2.caveats, ['other-percent']);
});
