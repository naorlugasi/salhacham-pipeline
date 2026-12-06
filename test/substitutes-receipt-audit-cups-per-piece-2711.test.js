import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { findSubstitute, findSubstitutes } from '../src/pricing/substitutes.js';
import { readFileSync } from 'node:fs';
import { compatible, compileRules, rules, _setRules, RULES_FILE } from '../src/pricing/substituteRules.js';

/**
 * 27.11.2026 - receipt audit 896, 1053, 1055, 1223 (R5 line 49, "כוסות קרטון OZ 10 אי", fifty 10 oz hot cups),
 * r3-en-cups-per-piece. osherad sells barcode 835811008996 as 'כוסות נייר 300 מ"ל ה', carrefour and yochananof as
 * "כוסות קרטון  50  10O", victory as "כוסות קרטון 50 יח OZ הנמל". The catalogue sized it by osherad's volume
 * (300 ml, one cup), so its count was unknown and the 300 ml size against the shopper's 50 cups was refused on
 * 'size'. In a concept whose names state a per-piece measure (rules.json `nearest`) the pack count is now read
 * from any name of the barcode - beside "יח", or a bare number that is not the cup's volume - and compared with
 * the size tolerance; the volume stays the piece measure. Real chain names throughout.
 */
// These tests pin how a pack COUNT is read from the names. Owner ruling 21 (Naor 30.11.2026) turned on rules.json
// `nearestUnknownCount` for disposable-cups, which offers a cup whose count no name states (size-unconfirmed, confirmOnly)
// instead of refusing it on 'size'; the reading itself is pinned here with that switch off, and the shipped answer for
// the same cups is pinned in the last test of this file.
const RAW = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
_setRules({ ...RAW, nearestUnknownCount: { concepts: [] } });
test.after(() => _setRules(null));
const r = rules();
const SHIPPED = compileRules(RAW);
const CAT = 'ניקיון וטואלטיקה';
const cup = (id, name, size, basePrice = 13.9, brand = null) => ({ id, gtin: id, name, brand, conceptId: 'disposable-cups', category: CAT, isWeighted: false, size, basePrice, aliases: [] });
const COUNT50 = { value: 1, unit: 'unit', count: 50 };
const TEN = cup('7290011431020', 'כוסות שתיה חמה 10 OZ שמאי 50 יח', COUNT50, 13.9, 'שמאי');
const HANAMAL = cup('835811008996', 'כוסות קרטון 50 10O', { value: 300, unit: 'ml', count: 1 }, 12.9, 'הנמל');
const judge = (candidate, candidateName, extra = {}) => compatible({ product: TEN, candidate, requireSize: true, sizeUnit: 'unit', referencePrice: 13.9, candidatePrice: 9.9, candidateName, purpose: 'missing', qty: 1, ...extra }, r);

test('cups per piece: a bare count beside a cut-off volume is the pack count; the ml size is one cup', () => {
  assert.equal(judge(HANAMAL, 'כוסות נייר 300 מ"ל ה').ok, true, "osherad's own name states no count; the catalogue name's 50 does");
  assert.equal(judge(HANAMAL, 'כוסות נייר 300 מ"ל ה').caveats, undefined, '50 cups against 50 cups is the same size');
  const hundred = judge({ ...HANAMAL, name: 'כוסות קרטון 100 10O' }, 'כוסות נייר 300 מ"ל ה');
  assert.deepEqual([hundred.ok, hundred.caveats], [true, ['other-size']], 'another count is another size, held to the span');
  assert.equal(judge({ ...HANAMAL, name: 'כוסות קרטון 500 10O' }, 'כוסות נייר 300 מ"ל ה').confirmOnly, true, 'ten times the count is beyond the span'); // (6.12.2026, Naor ruling 2: beyond the span a missing line takes it, confirm-only)
});

test('cups per piece: compared as counts, the cup volumes still compare as the two ml sizes did', () => {
  const at = (value) => judge({ ...HANAMAL, size: { value, unit: 'ml', count: 1 } }, 'כוסות נייר מ"ל ה');
  assert.equal(at(240).caveats, undefined, '240 ml against 10 oz (295.7 ml) is within the tolerance');
  assert.deepEqual(at(118).caveats, ['other-size'], 'a 118 ml cup is another size of cup');
  assert.equal(at(90).reason, 'size', 'beyond the span of three');
});

test('cups per piece: the count may come from another chain\'s name of the barcode only', () => {
  const silent = { ...HANAMAL, name: 'כוסות קרטון 10O' };
  assert.equal(judge(silent, 'כוסות נייר 300 מ"ל ה').reason, 'size', 'no name states a count: unknown on the candidate\'s side is refused (X534)');
  assert.equal(judge({ ...silent, names: ['כוסות קרטון 50 יח OZ הנמל'] }, 'כוסות נייר 300 מ"ל ה').ok, true);
});

test('cups per piece: a count is never invented - a volume, an ounce run-on or two bare numbers are no count', () => {
  for (const name of ['כוסות קרטון 300 10O', 'כוסות קרטון 10O 295', 'כוסות קרטון 506 OZ', 'כוסות קרטון 50 40 10O', 'כוס שתיה חמה 10OZ']) {
    assert.equal(judge({ ...HANAMAL, name }, 'כוסות נייר 300 מ"ל ה').reason, 'size', name);
  }
  // the count is read only when the cup's own volume is known, so a bare number can be told from it
  assert.equal(judge({ ...HANAMAL, name: 'כוסות קרטון 50', size: null }, 'כוסות קרטון 50').ok, false);
});

test('cups per piece: only for a missing line - a cheaper offer is never built on a count read from a name', () => {
  assert.equal(judge(HANAMAL, 'כוסות נייר 300 מ"ל ה', { purpose: 'cheaper' }).reason, 'size');
});

test('cups per piece: another concept is untouched - a millilitre size is still the pack', () => {
  const juice = { ...TEN, conceptId: 'juice-orange', name: 'מיץ תפוזים 50 1 ליטר', size: { value: 1000, unit: 'ml', count: 1 } };
  const verdict = compatible({ product: { ...TEN, conceptId: 'juice-orange' }, candidate: juice, requireSize: true, sizeUnit: 'unit', candidateName: juice.name, purpose: 'missing', qty: 1 }, r);
  assert.equal(verdict.reason, 'size');
});

test('finding 1053: at osherad the 300 ml cups of 835811008996 answer the 10 oz line, the count read from victory\'s name', () => {
  const SILENT = { ...HANAMAL, name: 'כוסות קרטון 10O' };
  const item = (p, price, name = p.name) => ({ storeItemId: `O_${p.id}`, gtin: p.gtin, code: p.gtin, name, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [] });
  const mapping = new MappingEngine({
    products: [TEN, SILENT],
    catalogs: { osherad: { items: [item(SILENT, 9.9, 'כוסות נייר 300 מ"ל ה')] }, victory: { items: [item(SILENT, 12.9, 'כוסות קרטון 50 יח OZ הנמל')] } },
    strictGtin: true,
  });
  const args = { product: TEN, qty: 1, chainId: 'osherad', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: 13.9 };
  assert.equal(findSubstitute(args)?.product.id, SILENT.id);
  assert.equal(findSubstitutes(args)[0].lineTotal, 9.9);
  // without victory's row nothing states the count, and the cups stay refused
  const alone = new MappingEngine({ products: [TEN, SILENT], catalogs: { osherad: { items: [item(SILENT, 9.9, 'כוסות נייר 300 מ"ל ה')] } }, strictGtin: true });
  assert.equal(findSubstitute({ ...args, mapping: alone }), null);
});

// 27.11.2026, review of r3-en-cups-per-piece: chain names are cut at their width. 7290014731264 is named
// "100כוסות לשתיה קרה 180מל" and, cut after its first digit, "כוס 180 ספלאש ארוז 1"; read first-name-wins, the trailing
// "1" made the 100-pack one cup and refused the identical 180 ml 100-packs on 'size'.
const COLD = (names) => cup('7290014731264', names[0], { value: 180, unit: 'ml', count: 1 }, 10, null);
const PLASTIC100 = cup('835811008194', 'כוסות פלסטיק 180 מ"ל 100', { value: 180, unit: 'ml', count: 1 }, 10);
const verdict = (product, candidate, candidateName) => compatible({ product, candidate, requireSize: true, sizeUnit: 'unit', referencePrice: 10, candidatePrice: 10, candidateName, purpose: 'missing', qty: 1 }, r);

const counted = (mine, theirs) => ({ shopper: { value: 1, unit: 'unit', count: mine }, candidate: { value: 1, unit: 'unit', count: theirs } });
// 29.11.2026 (receipt audit 733/891/892/897): counts read from the names with the cup inside the tolerance are the
// shopper's exact size (`exactPieces`), and the compared counts go back (`pieceSizes`)
test('cups per piece: a number glued to the piece word is the count; a cut trailing 1 is never read', () => {
  const shopper = { ...COLD(['100כוסות לשתיה קרה 180מל']), names: ['כוס 180 ספלאש ארוז 1'] };
  assert.deepEqual(verdict(shopper, PLASTIC100, PLASTIC100.name), { ok: true, packs: 1, exactPieces: true, pieceSizes: counted(100, 100) }, 'the 100-pack as the missing line');
  assert.deepEqual(verdict(PLASTIC100, shopper, 'כוס 180 ספלאש ארוז 1'), { ok: true, packs: 1, exactPieces: true, pieceSizes: counted(100, 100) }, 'and as the candidate, under the cut name');
  // the cut name alone states nothing: a bare 1 is no count. Read as one cup it was refused 1 against 100; unread,
  // it is judged exactly as the same name without the 1 (the two volumes, as before)
  const cutOnly = cup('7290000000181', 'כוסות פלסטיק 180 מ"ל 1', { value: 180, unit: 'ml', count: 1 }, 10);
  assert.deepEqual(verdict(PLASTIC100, cutOnly, cutOnly.name), verdict(PLASTIC100, { ...cutOnly, name: 'כוסות פלסטיק 180 מ"ל' }, 'כוסות פלסטיק 180 מ"ל'));
  // against a count the catalogue states, a candidate with no count stays refused (X534)
  assert.equal(verdict({ ...PLASTIC100, size: { value: 1, unit: 'unit', count: 100 } }, cutOnly, cutOnly.name).reason, 'size');
  assert.equal(verdict({ ...PLASTIC100, name: '50כוס פלסטיק 180 מל' }, shopper, shopper.name).caveats?.includes('other-size'), true, '50 glued to כוס against 100');
});

test('cups per piece: two names that state different counts state none, whatever their order', () => {
  const whole = 'כוסות נייר 240 מ"ל 50', other40 = 'כוסות נייר 240 מ"ל 40';
  const shopper = cup('7290011431021', 'כוסות נייר 240 מ"ל 50 יח', { value: 1, unit: 'unit', count: 50 }, 10);
  for (const [name, other] of [[whole, other40], [other40, whole]]) {
    const candidate = { ...cup('7290000000240', name, { value: 240, unit: 'ml', count: 1 }, 10), names: [other] };
    assert.equal(verdict(shopper, candidate, name).reason, 'size', `${name} / ${other}: no count, unknown on the candidate's side`);
    assert.equal(verdict(shopper, candidate, other).reason, 'size', 'the chain name in either place');
  }
  // 29.11.2026 (receipt audit 892 / X322): a count that ends a name is a name cut short when another name's count
  // starts with its digits - osherad's 'כוסות נייר 240 מ"ל 5' (20 characters) for victory's '(50)' - and is left out
  const cut = 'כוסות נייר 240 מ"ל 5';
  for (const [name, other] of [[whole, cut], [cut, whole], [cut, 'כוסות נייר b8 פאלאס (50)']]) {
    const candidate = { ...cup('7290000000240', name, { value: 240, unit: 'ml', count: 1 }, 10), names: [other] };
    assert.deepEqual(verdict(shopper, candidate, name), { ok: true, packs: 1, exactPieces: true, pieceSizes: counted(50, 50) }, `${name} / ${other}: fifty cups`);
  }
  // the cut name alone is no count of 5 against 50 either way: with no other name it is still read as 5
  const alone = cup('7290000000240', cut, { value: 240, unit: 'ml', count: 1 }, 10);
  assert.equal(verdict(shopper, alone, cut).confirmOnly, true, 'a 5 no other name explains stays a count of 5'); // (6.12.2026, Naor ruling 2: beyond the span a missing line takes it, confirm-only)
  // a count in the middle of a name is not a cut one: '5 כוסות נייר 240' against '50' still gives none
  const mid = { ...cup('7290000000240', '5 כוסות נייר 240 מ"ל', { value: 240, unit: 'ml', count: 1 }, 10), names: [whole] };
  assert.equal(verdict(shopper, mid, mid.name).reason, 'size');
  // the same count in both names is read once
  const agreed = { ...cup('7290000000240', whole, { value: 240, unit: 'ml', count: 1 }, 10), names: ['כוסות נייר 50 יח 240 מל'] };
  assert.equal(verdict(shopper, agreed, whole).ok, true);
});

test('owner ruling 21 (30.11.2026): with the shipped rules a cup whose names state no count is offered, size-unconfirmed and confirmOnly', () => {
  const silent = { ...HANAMAL, name: 'כוסות קרטון 10O' };
  const shipped = compatible({ product: TEN, candidate: silent, requireSize: true, sizeUnit: 'unit', referencePrice: 13.9, candidatePrice: 9.9, candidateName: 'כוסות נייר 300 מ"ל ה', purpose: 'missing', qty: 1 }, SHIPPED);
  assert.deepEqual(shipped, { ok: true, caveats: ['size-unconfirmed'], confirmOnly: true, countUnknown: true, packs: 1 }, 'no count is invented: countUnknown');
  // a cheaper offer is still never built on it
  assert.equal(compatible({ product: TEN, candidate: silent, requireSize: true, sizeUnit: 'unit', referencePrice: 13.9, candidatePrice: 9.9, candidateName: 'כוסות נייר 300 מ"ל ה', purpose: 'cheaper', qty: 1 }, SHIPPED).reason, 'size');
});
