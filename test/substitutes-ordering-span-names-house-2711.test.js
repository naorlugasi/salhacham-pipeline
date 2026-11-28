import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { findSubstitute, findSubstitutes, nameCloseness, _setConceptLookup } from '../src/pricing/substitutes.js';

/**
 * Three ordering mechanisms of a missing line's stand-ins (27.11.2026, receipt-audit-2026-11-20/phase2, step
 * r4-en-ranking-span-ties-house; docs/CONCEPTS.md, rulings 3 and 6):
 *   A. a candidate whose stated size is more than OTHER_SIZE_SPAN (3) times the shopper's, or under a third of it,
 *      gets no per-unit key - after every measured candidate, by line price (findings 300, 309);
 *   B. the last tie-break: the candidate whose names share the most words with the shopper's names, size words, the
 *      brand and the manufacturer out (finding 557);
 *   C. a shopper's product with no brand that is a chain's own label: its same-maker tier at another chain is that
 *      chain's own label, and an own label that only assumes a scent may lead inside that tier (finding 874).
 * Names and prices are the chains' own, from the 19.11 catalogs of the receipts. Size units are pinned here; the
 * rules are the live rules.json.
 */
const CONCEPTS = {
  'lip-stick': { id: 'lip-stick', sizeUnit: null },
  'body-wash': { id: 'body-wash', sizeUnit: 'ml' },
  'liquid-hand-soap-general': { id: 'liquid-hand-soap-general', sizeUnit: 'ml' },
};
_setConceptLookup((id) => CONCEPTS[id] ?? null);
test.after(() => _setConceptLookup(null));

const g = (value, count = 1) => ({ value, unit: 'g', count });
const ml = (value, count = 1) => ({ value, unit: 'ml', count });
const product = (id, name, conceptId, category, size, more = {}) => ({ id, gtin: id, name, conceptId, category, size, unit: "יח'", isWeighted: false, aliases: [], privateLabelOf: null, brand: null, ...more });
const row = (p, price, name = p.name, promotions = []) => ({ storeItemId: `S_${p.id}`, gtin: p.gtin, code: p.gtin, name, price, isWeighted: false, unit: "יח'", inStock: true, promotions });
const listAt = (products, items, shopper, { qty = 1, chainId = 'chain', elsewhere = [], ordering = null } = {}) => {
  const mapping = new MappingEngine({ products, catalogs: { [chainId]: { items }, other: { items: elsewhere } }, strictGtin: true });
  const args = { product: shopper, qty, chainId, mapping, policy: 'cheapest', purpose: 'missing', referencePrice: shopper.basePrice ?? null, ordering };
  const list = findSubstitutes(args);
  assert.equal(list[0]?.product.id, findSubstitute(args)?.product.id, 'the head of the list is the single offer');
  return list;
};
const ids = (list) => list.map((e) => e.product.id);
const CARE = 'טיפוח ויופי';
const CLEAN = 'ניקיון וטואלטיקה';

// --- A: beyond the span, no per-unit key -----------------------------------------------------------------------

test('A: R3 line 94, Carrefour - a 48 g Labello is no per-gram comparison for a 10 g lip balm: the chain\'s own at 10.00 leads', () => {
  const shopper = product('7290116532776', 'שפתון לחות וזלין אורגינל', 'lip-stick', CARE, g(10), { brand: 'וזלין', basePrice: 13.9 });
  const labello = product('4005808366392', 'לבלו שפתון לחות כחול קלאסי', 'lip-stick', CARE, g(48), { brand: 'לבלו' });
  const own = product('3560070881253', 'שפתון לחות לשפתיים 2', 'lip-stick', CARE, null, { brand: 'I.D.M', privateLabelOf: 'chain' });
  const list = listAt([shopper, labello, own], [row(labello, 12.9, 'שפתון כחול למניעת יובש'), row(own, 10)], shopper);
  // per gram the 48 g stick was 12.90 x 10/48 = 2.69 for the shopper's 10 g; beyond 3x it has no key
  assert.deepEqual(ids(list), [own.id, labello.id]);
});

test('A: a pack inside the span keeps its per-unit order (ruling 4: up to 3x at the same per-unit price is the same shelf)', () => {
  const shopper = product('7290116532776', 'שפתון לחות וזלין אורגינל', 'lip-stick', CARE, g(10), { brand: 'וזלין', basePrice: 13.9 });
  const triple = product('1000000000301', 'שפתון לחות לשפתיים', 'lip-stick', CARE, g(30), { brand: 'לבלו' });
  const own = product('3560070881253', 'שפתון לחות לשפתיים 2', 'lip-stick', CARE, null, { brand: 'I.D.M', privateLabelOf: 'chain' });
  // 30 g at 12.90 is 4.30 per 10 g, against the unsized own at 10.00 one for one
  assert.deepEqual(ids(listAt([shopper, triple, own], [row(triple, 12.9), row(own, 10)], shopper)), [triple.id, own.id]);
});

test('A: a pack under a third of the shopper\'s size has no key either; two beyond the span rank by line price', () => {
  const shopper = product('7290116532776', 'שפתון לחות וזלין אורגינל', 'lip-stick', CARE, g(20), { brand: 'וזלין', basePrice: 13.9 });
  const tiny = product('1000000000302', 'שפתון לחות לשפתיים', 'lip-stick', CARE, g(4));
  const huge = product('1000000000303', 'שפתון לחות לשפתיים', 'lip-stick', CARE, g(100));
  const own = product('1000000000304', 'שפתון לחות לשפתיים 3', 'lip-stick', CARE, g(15));
  const list = listAt([shopper, tiny, huge, own], [row(tiny, 5), row(huge, 14), row(own, 12)], shopper);
  // per gram the 4 g at 5.00 (25.00 per 20 g) and the 100 g at 14.00 (2.80 per 20 g) would sit either side of 16.00
  assert.deepEqual(ids(list), [own.id, tiny.id, huge.id]);
});

// --- B: the name-closeness tie-break --------------------------------------------------------------------------

test('B: R3 line 89, Osher Ad - four Dove 750 ml washes tie at 17.90: the same deep-nourish line leads', () => {
  const dove = (id, name, chainName) => [product(id, name, 'body-wash', CLEAN, ml(750), { brand: 'דאב', manufacturer: 'דאב' }), chainName];
  const shopper = product('8712561594240', 'דאב תחליב רחצה להזנה עמוקה 500 מ"ל', 'body-wash', CLEAN, ml(500), { brand: 'דאב', manufacturer: 'דאב', basePrice: 18.9 });
  const C = [
    dove('8720181885686', 'תחליב רחצה דאב זוהר', 'תחליב רחצה דאב זוהר'),
    dove('8720181885662', 'דאב תחליב רחצה הזנה עדינה 750 מ"ל', 'תחליב דאב להזנה עדינ'),
    dove('8712561626286', 'דאב תחליב רחצה משי nourishing silk', 'תחליב רחצה דאב זוהר'),
    dove('8712561594608', 'תחליב רחצה דאב להזנה עמוקה 750 מ"ל', 'תחליב דאב להזנה עמוק'),
  ];
  // another chain names the shopper's barcode "הזנה עמוקה" - read name by name, the gentle wash still shares fewer
  const elsewhere = [row(shopper, 18.9, 'דאב תחליב רחצה הזנה עמוקה')];
  const list = listAt([shopper, ...C.map(([p]) => p)], C.map(([p, n]) => row(p, 17.9, n)), shopper, { elsewhere });
  assert.equal(list[0].product.id, '8712561594608');
  assert.equal(list[1].product.id, '8720181885662');
});

test('B: the tie-break orders only what ties - a cheaper per-unit candidate still leads whatever its name', () => {
  const shopper = product('8712561594240', 'דאב תחליב רחצה להזנה עמוקה 500 מ"ל', 'body-wash', CLEAN, ml(500), { brand: 'דאב', basePrice: 18.9 });
  const same = product('8712561594608', 'תחליב רחצה דאב להזנה עמוקה 750 מ"ל', 'body-wash', CLEAN, ml(750), { brand: 'דאב' });
  const other = product('8720181885686', 'תחליב רחצה דאב זוהר', 'body-wash', CLEAN, ml(750), { brand: 'דאב' });
  assert.deepEqual(ids(listAt([shopper, same, other], [row(same, 17.9), row(other, 16.9)], shopper)), [other.id, same.id]);
});

test('B: size words, numbers, the brand and the manufacturer are no words of the product', () => {
  const shopper = { name: 'דאב תחליב רחצה 500 מ"ל', brand: 'דאב', manufacturer: 'יוניליוור' };
  // "750 מ"ל" and "1 ליטר" are not shared; the brand and the manufacturer are not either
  assert.equal(nameCloseness(shopper, { name: 'דאב תחליב 750 מ"ל', brand: 'דאב' }, 'תחליב 1 ליטר'), 1);
  assert.equal(nameCloseness(shopper, { name: 'יוניליוור תחליב', brand: null, manufacturer: 'יוניליוור' }, null), 1);
  // a word a chain's file cut short counts ("רחצ" for "רחצה"); a number glued to a word leaves the word ("6כריות")
  assert.equal(nameCloseness(shopper, { name: 'תחליב רחצ' }, null), 2);
  assert.equal(nameCloseness({ name: 'כריות יפניות 6 יח' }, { name: '6כריות יפניות לכלים' }, null), 2);
  // one name of the shopper's at a time: two chains' names do not add up
  assert.equal(nameCloseness({ name: 'תחליב להזנה עמוקה', names: ['ג\'ל הזנה עדינה'] }, { name: 'תחליב הזנה עדינה' }, null), 2);
});

// --- C: a house brand for a house brand ------------------------------------------------------------------------

const soapAt = (shopperMore) => {
  const shopper = product('7290018282199', 'אל סבון משאבה יוחננו', 'liquid-hand-soap-general', CLEAN, ml(1000), { basePrice: 8.9, ...shopperMore });
  const plain = product('7290011442538', 'אל סבון 1 ליטר', 'liquid-hand-soap-general', CLEAN, ml(1000));
  const sea = product('7290017197630', 'אל סבון בניחוח ים 1 ליטר הפי דייז רמי לוי', 'liquid-hand-soap-general', CLEAN, ml(1000), { brand: 'טרופיקל', privateLabelOf: 'ramilevy' });
  const lavender = product('7290017197623', 'אל סבון בניחוח לבנדר 1 ליטר הפי דייז רמי לוי', 'liquid-hand-soap-general', CLEAN, ml(1000), { brand: 'טרופיקל', privateLabelOf: 'ramilevy' });
  const list = listAt([shopper, plain, sea, lavender], [row(plain, 9.4), row(sea, 7.9), row(lavender, 7.9)], shopper, { chainId: 'ramilevy' });
  return { list, plain, sea, lavender };
};

test('C: R5 line 37, Rami Levy - Yochananof\'s own soap (no brand) stands in first as Rami Levy\'s own, though it only assumes a scent', () => {
  const { list, plain, sea, lavender } = soapAt({ brand: null, privateLabelOf: 'yochananof' });
  assert.deepEqual(ids(list).slice(0, 2).sort(), [sea.id, lavender.id].sort());
  assert.ok(ids(list).includes(plain.id));
});

test('C: never for a shopper with a brand - the soap that names no scent still leads over the assumed own label', () => {
  for (const more of [{ brand: 'קרמה', privateLabelOf: null }, { brand: 'יוחננוף', privateLabelOf: 'yochananof' }, { brand: null, privateLabelOf: null }]) {
    const { list, plain } = soapAt(more);
    assert.equal(list[0].product.id, plain.id, JSON.stringify(more));
  }
});

test('C: another chain\'s own label is not the pricing chain\'s - it stays with the other makers, and an assumed scent does not lead', () => {
  const shopper = product('7290018282199', 'אל סבון משאבה יוחננו', 'liquid-hand-soap-general', CLEAN, ml(1000), { basePrice: 8.9, privateLabelOf: 'yochananof' });
  const plain = product('7290011442538', 'אל סבון 1 ליטר', 'liquid-hand-soap-general', CLEAN, ml(1000));
  const lavender = (owner) => product('7290000000777', 'אל סבון בניחוח לבנדר 1 ליטר', 'liquid-hand-soap-general', CLEAN, ml(1000), { privateLabelOf: owner });
  const at = (label) => ids(listAt([shopper, plain, label], [row(plain, 7.5), row(label, 7.0)], shopper, { chainId: 'ramilevy' }));
  assert.deepEqual(at(lavender('shufersal')), [plain.id, '7290000000777']);
  assert.deepEqual(at(lavender('ramilevy')), ['7290000000777', plain.id]);
});

test('C, conservatively: an own label dearer than another maker\'s line in its size class does not take the tier', () => {
  const shopper = product('7290018282199', 'אל סבון משאבה יוחננו', 'liquid-hand-soap-general', CLEAN, ml(1000), { basePrice: 8.9, privateLabelOf: 'yochananof' });
  const plain = product('7290011442538', 'אל סבון 1 ליטר', 'liquid-hand-soap-general', CLEAN, ml(1000));
  const own = product('7290017197630', 'אל סבון 1 ליטר רמי לוי', 'liquid-hand-soap-general', CLEAN, ml(1000), { privateLabelOf: 'ramilevy' });
  // (as for a shopper with a brand, ruling 6 would put the same maker first whatever its price - not a house brand)
  assert.deepEqual(ids(listAt([shopper, plain, own], [row(plain, 9.4), row(own, 9.9)], shopper, { chainId: 'ramilevy' })), [plain.id, own.id]);
  assert.deepEqual(ids(listAt([shopper, plain, own], [row(plain, 9.4), row(own, 9.4)], shopper, { chainId: 'ramilevy' })), [own.id, plain.id]);
});

// --- review fixes (27.11.2026, r4-en-ranking-span-ties-house.review.md) ------------------------------------------

test('C, per unit too: an own label cheaper at the till only because it is smaller does not take the tier', () => {
  const shopper = product('7290018282199', 'אל סבון משאבה יוחננו', 'liquid-hand-soap-general', CLEAN, ml(1000), { basePrice: 8.9, privateLabelOf: 'yochananof' });
  const plain = product('7290011442538', 'אל סבון 1 ליטר', 'liquid-hand-soap-general', CLEAN, ml(1000));
  const own = product('7290017197630', 'אל סבון 800 מל רמי לוי', 'liquid-hand-soap-general', CLEAN, ml(800), { privateLabelOf: 'ramilevy' });
  const at = (price) => ids(listAt([shopper, plain, own], [row(plain, 9.4), row(own, price)], shopper, { chainId: 'ramilevy' }));
  // 800 ml at 8.00 is 10.00 a litre against 9.40: cheaper at the till, dearer per litre - the 1 L leads
  assert.deepEqual(at(8.0), [plain.id, own.id]);
  // 800 ml at 7.20 is 9.00 a litre: cheaper both ways - the house brand leads
  assert.deepEqual(at(7.2), [own.id, plain.id]);
});

test('B after the shopper\'s own size: at an exact per-unit tie the exact size leads, whatever the names share', () => {
  const shopper = product('8712561594240', 'תחליב רחצה דאב הזנה עמוקה', 'body-wash', CARE, ml(100), { brand: 'דאב', basePrice: 9 });
  const bigger = product('1000000000125', 'תחליב רחצה הזנה עמוקה', 'body-wash', CARE, ml(125), { brand: 'דאב' });
  const exact = product('1000000000100', 'תחליב רחצה', 'body-wash', CARE, ml(100), { brand: 'דאב' });
  // 10.00 for 125 ml and 8.00 for 100 ml are the same 0.08 a millilitre
  assert.deepEqual(ids(listAt([shopper, bigger, exact], [row(bigger, 10), row(exact, 8)], shopper)), [exact.id, bigger.id]);
});

test('B: a Hebrew prefix letter does not hide a shared word ("ושמפו" is "שמפו"); a three-letter word keeps its letter', () => {
  const shopper = { name: 'שמפו וסבון גוף לגבר 3 ב-1' };
  assert.equal(nameCloseness(shopper, { name: 'סבון גוף ושמפו לגבר' }, null), 4);
  assert.equal(nameCloseness(shopper, { name: 'סבון גוף לגבר אנרגטי' }, null), 3);
  assert.equal(nameCloseness({ name: 'שמן זית' }, { name: 'מן זית' }, null), 1);
});

test('B after the size: outside the size tolerance two packs that tie per unit keep their order (refuted 196: 12 and 30 eggs for 18)', () => {
  const shopper = product('8712561594240', 'תחליב רחצה דאב', 'body-wash', CARE, ml(600), { brand: 'דאב', basePrice: 9 });
  const big = product('1000000001000', 'תחליב רחצה', 'body-wash', CARE, ml(1000), { brand: 'דאב' });
  const small = product('1000000000400', 'תחליב רחצה', 'body-wash', CARE, ml(400), { brand: 'דאב' });
  const run = (ordering = null) => ids(listAt([shopper, big, small], [row(big, 10), row(small, 4)], shopper, { ordering }));
  const on = run();
  assert.deepEqual(on, run({ names: false }));
  // (the 400 ml is the nearer, |ln 0.667| < |ln 1.667|, and does not move ahead for it)
  assert.deepEqual(on, [big.id, small.id]);
});
