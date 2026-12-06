import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { findSubstitute, findSubstitutes, _setConceptLookup } from '../src/pricing/substitutes.js';
import { _setRules, RULES_FILE } from '../src/pricing/substituteRules.js';
import { readFileSync } from 'node:fs';

/**
 * 27.11.2026 - one listed place for the candidate that carries the shopper's distinguishing name word (receipt audit
 * 721/960, phase 2 step r6-en-name-word-listing; receipt-audit-2026-11-20/phase2/r6-en-name-word-listing.md). A
 * Yemenite round pita at a chain whose only Yemenite pita is a 5-pack: ranked per unit, five regular 10-packs filled
 * the list and the one pita that says "תימנית" was never shown (listWithOwnSize, nameWordPlace). Pita style is not a
 * kind (QUESTIONS-FOR-NAOR P4 q1 is open): nothing here refuses, admits or leads - the list's members only. Names and
 * prices are the chains' own, from the 19.11 catalogs; the concept is pinned here (the concept config is edited by
 * another track); the rules are the live config/substitutes/rules.json.
 */
const CONCEPTS = {
  pita: { id: 'pita', name: 'פיתות', sizeUnit: 'unit', synonyms: ['פיתה', 'פיתות'], match: { all: ['(^| )פית'], none: ['רוטב', 'פיתיונ'] } },
  deodorant: { id: 'deodorant', name: 'דאודורנט', sizeUnit: 'ml', synonyms: ['דאודורנט', 'דיאודורנט'], match: { all: ['(די?אודורנט)'] } },
};
_setConceptLookup((id) => CONCEPTS[id] ?? null);
test.after(() => _setConceptLookup(null));

const g = (value, count = 1) => ({ value, unit: 'g', count });
const units = (count) => ({ value: 1, unit: 'unit', count });
const P = 'מאפים ולחם';
const pita = (id, name, size, more = {}) => ({ id, gtin: id, name, conceptId: 'pita', category: P, size, unit: "יח'", isWeighted: false, aliases: [], privateLabelOf: null, brand: null, ...more });
const row = (p, price, name = p.name) => ({ storeItemId: `S_${p.id}`, gtin: p.gtin, code: p.gtin, name, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [] });
const ids = (list) => list.map((e) => e.product.id);
const listAt = (products, items, shopper, { qty = 1, limit = 5 } = {}) => {
  const mapping = new MappingEngine({ products, catalogs: { chain: { items } }, strictGtin: true });
  const args = { product: shopper, qty, chainId: 'chain', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: shopper.basePrice ?? null, ordering: switches };
  const list = findSubstitutes(args, { limit });
  assert.equal(list[0]?.product.id, findSubstitute(args)?.product.id, 'the head of the list is the single offer');
  return list;
};
// The list without nameWordPlace, for one call (`args.ordering`, substitutes.js withOrdering): the test-local switch is
// restored however fn ends.
let switches = null;
const off = (fn) => { switches = { nameWord: false }; try { return fn(); } finally { switches = null; } };

const shopper = pita('7290010777242', 'פיתה תימניתעגולה 10יח מגוון שיווק והפצת', units(10), { brand: 'Pita Express', basePrice: 16.9 });
const regular = [
  pita('7290000481029', 'פיתות ביתי 10*100ג דגנית', g(100, 10), { brand: 'מעדני תנעמי' }),
  pita('7290010777099', 'פיתות במרקם מיוחד פיתה אקספרס מגוון שיוו', units(8), { brand: 'פיתה אקספרס' }),
  pita('7296073564560', 'פיתות אסלי10*100ג שופרסל', g(100, 10)),
  pita('7296073708315', 'פיתות אסליות 10*100 גרם', g(100, 10)),
  pita('7290018540329', "פיתה פיתה אנג'ל בלאדי מאפיית אנג'ל 8 * 110 גרם", g(110, 8), { brand: "מאפיית אנג'ל" }),
  pita('7290004033057', 'מארז פיתות עננים רכות במיוחד מאפית ברמן 8 * 105 גרם', g(105, 8), { brand: 'ברמן' }),
];
const prices = [12.9, 12.5, 16.9, 16.9, 14.9, 15.9];
const yemenite = pita('7290012244643', 'מארז פיתה תימנית5יח*100ג', g(100, 5), { brand: 'מאפיית שלמה א. אנגל', manufacturer: 'מאפיית שלמה א. אנגל' });
const items = [...regular.map((p, i) => row(p, prices[i])), row(yemenite, 15.5)];
const all = [shopper, ...regular, yemenite];

// Precommit review 28.11.2026: the audit's module switch `_setOrdering` is gone - `args.ordering` holds for one call only,
// so a call that switches a mechanism off, even one that throws, leaves every later call with all mechanisms on.
test('args.ordering is one call\'s: it neither leaks into the next call nor survives a throw', () => {
  const on = ids(listAt(all, items, shopper));
  assert.notDeepEqual(ids(off(() => listAt(all, items, shopper))), on, 'the switch does something in that call');
  assert.deepEqual(ids(listAt(all, items, shopper)), on, 'the next call has every mechanism on');
  const throwing = { ordering: { nameWord: false }, get product() { throw new Error('mid-call'); } };
  assert.throws(() => findSubstitutes(throwing), /mid-call/);
  assert.throws(() => findSubstitute(throwing), /mid-call/);
  assert.deepEqual(ids(listAt(all, items, shopper)), on, 'after a throw too');
});

test('R4/R5 Shufersal: the only Yemenite pita takes the last listed place; the leader and the order above it stay', () => {
  const before = off(() => listAt(all, items, shopper));
  assert.ok(!ids(before).includes(yemenite.id), 'before: five regular packs fill the list');
  const list = listAt(all, items, shopper);
  assert.equal(list.length, 5);
  assert.equal(list[0].product.id, before[0].product.id, 'who leads never changes');
  assert.deepEqual(ids(list).slice(0, 4), ids(before).slice(0, 4), 'the four places above it are untouched');
  assert.equal(list[4].product.id, yemenite.id);
  assert.deepEqual(list[4].caveats, ['other-size'], 'it is still another size, two packs of five');
  assert.equal(list[4].packs, 2);
  // the same for two lines' worth
  assert.equal(ids(listAt(all, items, shopper, { qty: 2 })).at(-1), yemenite.id);
});

test('the concept\'s own word is no distinguishing word: "פיתה" alone reserves nothing', () => {
  const plain = pita('7290000000017', 'פיתה 10יח', units(10), { basePrice: 16.9 });
  const loner = pita('7290000000024', 'פיתות פיתה 5 יח', units(5));
  const list = listAt([plain, ...regular, loner], [...regular.map((p, i) => row(p, prices[i])), row(loner, 15.5)], plain);
  assert.ok(!ids(list).includes(loner.id));
  assert.deepEqual(ids(list), ids(off(() => listAt([plain, ...regular, loner], [...regular.map((p, i) => row(p, prices[i])), row(loner, 15.5)], plain))));
});

test('a maker\'s word, a degree word or a pack word in the shopper\'s name reserves nothing', () => {
  // "ברמן" is a brand filed in the concept, "מעולה" and "במיוחד" say nothing of the product, "במארז" is a pack word with a prefix
  for (const name of ['פיתה ברמן 10 יח', 'פיתה מעולה במיוחד 10 יח', 'פיתה במארז 10 יח']) {
    const s = pita('7290000000031', name, units(10), { basePrice: 16.9 });
    const lower = pita('7290000000048', name.replace('10 יח', '5 יח'), units(5));
    const its = [...regular.slice(0, 5).map((p, i) => row(p, prices[i])), row(lower, 15.5)];
    // (Berman's pita is in the catalogue, so its brand is a maker of the concept, though this chain does not sell it)
    const products = [s, ...regular, lower];
    assert.deepEqual(ids(listAt(products, its, s)), ids(off(() => listAt(products, its, s))), name);
  }
});

test('a listed candidate that already carries the word: nothing moves', () => {
  const listedYemenite = pita('7290000000055', 'פיתה תימנית 10 יח', units(10));
  const products = [shopper, ...regular, listedYemenite, yemenite];
  const its = [...items, row(listedYemenite, 12.0)];
  const list = listAt(products, its, shopper);
  assert.ok(ids(list).includes(listedYemenite.id));
  assert.ok(!ids(list).includes(yemenite.id), 'one Yemenite pita listed is enough');
  assert.deepEqual(ids(list), ids(off(() => listAt(products, its, shopper))));
});

test('the reserved places stay: the own size the list kept a place for is never the place taken', () => {
  // five 20-packs cheaper at the till and per pita fill the list; the own-size 10-pack at 12.90 has its reserved last
  // place (listWithOwnSize); the Yemenite 5-pack takes the place before it, and the cheapest per pita still leads
  const big = [0, 1, 2, 3, 4].map((i) => pita(`729000000010${i}`, `פיתות לבנות 20 יח ${i}`, units(20)));
  const own = pita('7290000000200', 'פיתות לבנות 10 יח', units(10));
  const products = [shopper, ...big, own, yemenite];
  const its = [...big.map((p, i) => row(p, 12 + i * 0.1)), row(own, 12.9), row(yemenite, 15.5)];
  assert.deepEqual(ids(off(() => listAt(products, its, shopper))), [big[0].id, big[1].id, big[2].id, big[3].id, own.id]);
  assert.deepEqual(ids(listAt(products, its, shopper)), [big[0].id, big[1].id, big[2].id, own.id, yemenite.id]);
});

test('a limit of one is the single offer, untouched', () => {
  assert.deepEqual(ids(listAt(all, items, shopper, { limit: 1 })), ids(off(() => listAt(all, items, shopper, { limit: 1 }))));
});

/**
 * r6 review fix (27.11.2026, phase2/r6-en-name-word-listing.review.md): a second domain, and the places the reservation
 * never takes. A women's spray deodorant at a chain whose listed sprays are all men's; the names are made up in the
 * chains' manner (the deodorant concept had no gender axis in rules.json: list membership only).
 * 6.12.2026: it has one now (rules.json variant.axes.deodorant.gender - a men's spray is no longer offered for a women's),
 * so these tests of the reservation itself run on the rules without that axis.
 */
const ml = (value) => ({ value, unit: 'ml', count: 1 });
const deo = (id, name, size, more = {}) => ({ id, gtin: id, name, conceptId: 'deodorant', category: 'ניקיון וטואלטיקה', size, unit: 'מל', isWeighted: false, aliases: [], privateLabelOf: null, brand: null, ...more });
const woman = deo('7290000000901', 'דאודורנט ספריי לאישה פרש 150 מל', ml(150), { basePrice: 14.9 });
const men = ['ספורט', 'אקטיב', 'מאסק', 'אושן', 'וודי'].map((w, i) => deo(`72900000010${i}0`, `דאודורנט ספריי לגבר ${w} 150 מל`, ml(150)));
const womens = deo('7290000001600', 'דאודורנט ספריי לאישה 150 מל', ml(150));
const withoutGender = (fn) => { const raw = JSON.parse(readFileSync(RULES_FILE, 'utf8')); delete raw.variant.axes.deodorant; _setRules(raw); try { return fn(); } finally { _setRules(null); } };
const sprays = (products, items, shopperP = woman, limit = 5) => withoutGender(() => listAt(products, items, shopperP, { limit }));

test('second domain: the women\'s spray below five men\'s takes the last place; the four above it stay', () => {
  const products = [woman, ...men, womens];
  const its = [...men.map((p, i) => row(p, 10 + i * 0.1)), row(womens, 14.9)];
  assert.deepEqual(ids(off(() => sprays(products, its))), men.map((p) => p.id));
  assert.deepEqual(ids(sprays(products, its)), [...men.slice(0, 4).map((p) => p.id), womens.id]);
});

test('the only listed carrier of another shopper word keeps its place; with no place left nothing is reserved', () => {
  // "פרש" is carried by one listed men's spray only: the women's spray takes the place above it, never its place
  const fresh = deo('7290000001500', 'דאודורנט ספריי לגבר פרש 150 מל', ml(150));
  const products = [woman, ...men.slice(0, 4), fresh, womens];
  const its = [...men.slice(0, 4).map((p, i) => row(p, 10 + i * 0.1)), row(fresh, 10.5), row(womens, 14.9)];
  assert.deepEqual(ids(off(() => sprays(products, its))), [...men.slice(0, 4).map((p) => p.id), fresh.id]);
  assert.deepEqual(ids(sprays(products, its)), [men[0].id, men[1].id, men[2].id, fresh.id, womens.id]);
  // a list of two: the leader and the only "פרש" - no place to take, so the list stays as ranked
  assert.deepEqual(ids(sprays(products, its, woman, 2)), [men[0].id, fresh.id]);
});

test('the list\'s cheapest line at the till keeps its place', () => {
  // a 140 ml spray at 9.50 is ranked fifth per ml but is the cheapest line: the women's spray takes the place before it
  const small = deo('7290000001800', 'דאודורנט ספריי לגבר קלאסי 140 מל', ml(140));
  const products = [woman, ...men.slice(0, 4), small, womens];
  const its = [...men.slice(0, 4).map((p, i) => row(p, 10 + i * 0.05)), row(small, 9.5), row(womens, 14.9)];
  assert.deepEqual(ids(off(() => sprays(products, its))), [...men.slice(0, 4).map((p) => p.id), small.id]);
  assert.deepEqual(ids(sprays(products, its)), [men[0].id, men[1].id, men[2].id, small.id, womens.id]);
});

test('a three-letter shopper word is read whole: "פרי" is not "פריחה"', () => {
  const fruit = deo('7290000000918', 'דאודורנט ספריי פרי 150 מל', ml(150), { basePrice: 14.9 });
  const blossom = deo('7290000001907', 'דאודורנט ספריי פריחה 150 מל', ml(150));
  const products = [fruit, ...men, blossom];
  const its = [...men.map((p, i) => row(p, 10 + i * 0.1)), row(blossom, 14.9)];
  assert.deepEqual(ids(sprays(products, its, fruit)), men.map((p) => p.id));
  // the whole word is still met
  const same = deo('7290000001914', 'דאודורנט ספריי פרי יער 150 מל', ml(150));
  const withSame = [fruit, ...men, same];
  assert.equal(ids(sprays(withSame, [...men.map((p, i) => row(p, 10 + i * 0.1)), row(same, 14.9)], fruit)).at(-1), same.id);
});

test('a listed carrier keeps its place on the loose reading too: "ספו" cut short of "ספורט" is not traded away', () => {
  // a place is TAKEN for a whole word or one of four letters; a listed place is KEPT for a word nameCloseness meets
  const shortened = deo('7290000000925', 'דאודורנט ספריי לאישה ספו 150 מל', ml(150), { basePrice: 14.9 });
  const order = [men[1], men[2], men[3], men[4], men[0]];
  const products = [shortened, ...order, womens];
  const its = [...order.map((p, i) => row(p, 10 + i * 0.1)), row(womens, 14.9)];
  assert.deepEqual(ids(off(() => sprays(products, its, shortened))), order.map((p) => p.id));
  assert.deepEqual(ids(sprays(products, its, shortened)), [men[1].id, men[2].id, men[3].id, men[0].id, womens.id]);
});
