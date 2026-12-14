import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts, assignConcept, familyKey } from '../src/catalog/concepts.js';

/**
 * 27.11.2026 - receipt audit, cause weighed-flag-only-for-fractional-qty (findings 762, 779, R4 text #2 "טימין").
 * `thyme` was one concept for three different things: the fresh herb bunch (קורנית, 4.9-9.9 a bunch, and a loose
 * weighed card at 31-130 a kilo), the dried spice jar ("טימין 20 גרם", "תבלין טימין הררי") and the frozen cubes
 * (Yachin "טימין בריאבוע 80 גרם", at six chains). A shopper writing "טימין 1 unit" got the kilo card or the jar.
 * It is now the pair every other herb already is (docs/CONCEPTS.md): herb-thyme (fresh, ירקות ופירות, kind any, the
 * weighed card lives here), herbs-frozen-thyme (frozen cubes, מעדנייה) and thyme (the dried jar, שימורים).
 * Every name below is a real chain name from the 19.11 catalogs; the three concepts are disjoint by their rules,
 * so no name is a conflict. A gram size in the name is the jar's marker (a fresh bunch is a unit), unless the name
 * also says it is fresh.
 */
const concepts = loadConcepts();
const is = (name, id) => assert.equal(assignConcept(name, concepts), id, `${name} -> ${id}`);

test('herb-thyme: the fresh bunch, the weighed row and the bare names are the fresh herb', () => {
  for (const name of ['טימין', 'קורנית', 'טימין יח', 'טימין יחידה', 'טימין ארוז', 'טימין - קורנית יח', 'טימין / קורנית', 'קורנית- טימין',
    'קורנית (טימין) (ק)', 'קורנית טרי מהשורש אר', 'טימין רמי לוי', 'טימין (קורנית)', 'טימין במשקל']) is(name, 'herb-thyme');
});

test('thyme: a jar of dried thyme says so, by a gram size or a jar word', () => {
  for (const name of ['טימין 20 גרם', 'טימין 50 גר', 'טימין 18 גרם - קרפור', 'טימין אורגני 15 גר קנהמלה', 'טימין פרג 80 גרם', 'טימין בצנצנת 50 גרם',
    'מיכל גדול טימין (קורנית)', 'מיכל קטן טימין 20 גרם', 'תבלין טימין הררי תבליני מימון 40', 'מימון טימין הררי במי', 'עלי טימין']) is(name, 'thyme');
});

test('herbs-frozen-thyme: the frozen cubes are their own product, whatever the gram size says', () => {
  for (const name of ['יכין טימין בריאבוע 80 גרם-קוביות טימין מוקפא', "טימין בריאבוע 80 ג'", 'טימין בריאבוע 80 גר', 'טימין קצוץ מוקפא']) is(name, 'herbs-frozen-thyme');
});

test('a fresh word beats the gram size: a fresh pack that states its weight is still the fresh herb', () => {
  is('טימין טרי 20 גרם', 'herb-thyme');
  is('טימין מגש 20 גרם', 'herb-thyme');
});

test('near-miss: tea, a cheese brand and a cracker are not thyme, and the rosemary grinder stays rosemary', () => {
  assert.equal(assignConcept('קורנית שדות בעמק', concepts), 'herb-thyme'); // a grower's fresh herb pack, not a cheese (corrected 14.12.2026)
  for (const name of ['תה שחור עם טימין 25 שק אזרצאי', 'חליטת צמחים טימין 20', 'קרקר דק קרנצי פיקנטי עם פלפל קלוי וטימין', 'מטחנת מלח טימין רוזמרין']) {
    assert.ok(!['herb-thyme', 'thyme', 'herbs-frozen-thyme'].includes(assignConcept(name, concepts)), name);
  }
});

test('the three concepts sit in the right departments and families', () => {
  const by = Object.fromEntries(concepts.filter((c) => /thyme/.test(c.id)).map((c) => [c.id, c]));
  assert.deepEqual(Object.keys(by).sort(), ['herb-thyme', 'herbs-frozen-thyme', 'thyme']);
  assert.equal(by['herb-thyme'].category, 'ירקות ופירות');
  assert.equal(by['herbs-frozen-thyme'].category, 'מעדנייה');
  assert.equal(by.thyme.category, 'שימורים');
  assert.deepEqual(['herb-thyme', 'herbs-frozen-thyme', 'thyme'].map(familyKey), ['herb', 'herbs', 'thyme']);
});

const row = (gtin, name, price, extra = {}) => ({ storeItemId: gtin, code: gtin, gtin, name, brand: 'כללי', price, isWeighted: false, unit: "יח'", inStock: true, promotions: [], ...extra });
const chain = (id, items) => [id, { catalog: { chainId: id, storeId: '1', items }, online: null }];

test('a weighed thyme row lands on the fresh herb through weighedForm and isWeighted, not through an id shape', async () => {
  const { buildProducts } = await import('../scripts/build-products.mjs');
  const kilo = (gtin, price) => row(gtin, 'טימין (קורנית)', price, { isWeighted: true, unit: 'ק"ג' });
  const chains = Object.fromEntries([chain('a', [kilo('7290000940175', 31)]), chain('b', [kilo('7290000940175', 33)]), chain('c', [kilo('7290000940175', 35)])]);
  const p = buildProducts(chains, { minChains: 1, max: 50 }).find((x) => x.gtin === '7290000940175');
  assert.equal(p.isWeighted, true);
  assert.equal(p.conceptId, 'herb-thyme');
});

test('the per-barcode name vote keeps a jar a jar when one chain prints it as a bare "טימין (קורנית)"', async () => {
  const { buildProducts } = await import('../scripts/build-products.mjs');
  const jar = '7290000134994';
  const chains = Object.fromEntries([
    chain('a', [row(jar, 'טימין 20 גרם', 7.9)]),
    chain('b', [row(jar, 'טימין 20 גר', 8.9)]),
    chain('c', [row(jar, 'טימין 20 גרם - קרפור', 8.5)]),
    chain('hazihinam', [row(jar, 'טימין (קורנית)', 5.9)]),
  ]);
  const p = buildProducts(chains, { minChains: 1, max: 50 }).find((x) => x.gtin === jar);
  assert.equal(p.conceptId, 'thyme');
  assert.equal(assignConcept('טימין (קורנית)', concepts), 'herb-thyme', 'the bare name alone reads fresh: it is the vote that holds the jar');
});

test('herbFormWarnings: a gram-sized fresh herb and a size-less dried one are warned, a weighed row never is', async () => {
  const { herbFormWarnings } = await import('../src/catalog/herbForm.js');
  const g = (value) => ({ value, unit: 'g', count: 1 });
  const w = herbFormWarnings([
    { id: 'a', name: 'טימין (קורנית)', conceptId: 'herb-thyme', size: g(20) },
    { id: 'b', name: 'טימין 20 גרם', conceptId: 'thyme', size: null },
    { id: 'c', name: 'טימין (קורנית)', conceptId: 'herb-thyme', size: g(20), isWeighted: true },
    { id: 'd', name: 'טימין', conceptId: 'herb-thyme', size: null },
    { id: 'e', name: 'טימין 20 גרם', conceptId: 'thyme', size: g(20) },
  ], concepts);
  assert.equal(w.length, 2);
  assert.match(w[0], /herb-thyme.*gram-sized.*a/);
  assert.match(w[1], /thyme.*no size.*b/);
});
