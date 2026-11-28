import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MappingEngine } from '../src/catalog/mapping.js';
import { findSubstitutes, _setConceptLookup } from '../src/pricing/substitutes.js';
import { compatible, compileRules, variantSignature, rules, RULES_FILE } from '../src/pricing/substituteRules.js';

/**
 * 27.11.2026, receipt audit round 6 (receipt-audit-2026-11-20/phase2, step r6-en-ruling-followthrough): a concept
 * rename is followed through rules.json, and the order of rulings 3 and 6 reads the same names in the pipeline as in
 * the backend.
 *   - The tree (r5-tr-food-membership) moved the tea salamis from `salami` to `sausage-tea` (finding 1133). rules.json
 *     named `salami` in one key only, `form._unstated` (an unmarked salami accepts a smoked or sliced one for a missing
 *     line, as `assumed`); `sausage-tea` now has the same entry. The tea sausages include a peppered one
 *     ("סלמי תה מפולפל"), which nothing told apart from the plain one: `variant.concepts.sausage-tea` makes peppered a
 *     kind (refused from every brand, both ways), "בציפוי פלפל" folded into it (`variant.conceptFold`).
 *   - standInOrder reads the shopper's order axis (a tray's footprint) from the chains' names of its barcode too, as
 *     the backend does (shopperArgs).
 * Every name is a real catalogue or chain name of the 19.11 snapshot.
 */
const r = rules();
const raw = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
const DELI = 'מעדנייה';
const g = (value, count = 1) => ({ value, unit: 'g', count });
const tea = (name, more = {}) => ({ name, conceptId: 'sausage-tea', category: DELI, isWeighted: false, size: null, ...more });
const missing = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: false, purpose: 'missing', ...more });
const cheaper = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: false, purpose: 'cheaper', ...more });

// --- the rename: sausage-tea follows salami ---------------------------------------------------------------------

test('rules.json: every key that named salami for the tea salamis names sausage-tea too (rename follow-through)', () => {
  assert.deepEqual(raw.form._unstated['sausage-tea'], raw.form._unstated.salami);
  assert.deepEqual(raw.form._unstated['sausage-tea'], ['smoked', 'sliced']);
  // salami itself keeps its entry: the other salamis are still salami
  assert.deepEqual(raw.form._unstated.salami, ['smoked', 'sliced']);
});

test('an unmarked tea salami accepts a smoked one of another maker for a missing line, assumed (finding 1133)', () => {
  const yechiam = tea('סלמי תה 300 גרם יחיעם', { brand: 'יחיעם', size: g(300) });
  const smoked = tea('סלמי תה מעושן זוגלוב', { brand: 'זוגלובק' });
  assert.deepEqual(missing(yechiam, smoked), { ok: true, assumed: true });
  // the same answer it had as salami before the tree moved it
  assert.deepEqual(missing({ ...yechiam, conceptId: 'salami' }, { ...smoked, conceptId: 'salami' }), { ok: true, assumed: true });
  // and a sliced one
  assert.deepEqual(missing(yechiam, tea('נקניק סלמי תה פרוס 500 ג', { brand: 'מוצרי עוף טוב', size: g(500) })), { ok: true, assumed: true });
  // never for a cheaper offer on a line the chain sells
  assert.equal(cheaper(yechiam, smoked).ok, false);
});

test('a smoked tea salami is never offered an unmarked one (unknown passes on the shopper\'s side only)', () => {
  const smoked = tea('סלמי תה מעושן זוגלוב', { brand: 'זוגלובק' });
  assert.deepEqual(missing(smoked, tea('סלמי תה 300 גרם יחיעם', { brand: 'יחיעם', size: g(300) })), { ok: false, reason: 'form' });
});

// --- peppered is its own kind ------------------------------------------------------------------------------------

test('variantSignature: peppered is a kind of sausage-tea, "בציפוי פלפל" the same kind; plain and smoked state none', () => {
  assert.deepEqual(variantSignature('סלמי תה מפולפל', r, 'sausage-tea'), ['מפולפל']);
  assert.deepEqual(variantSignature('סלמי תה בציפוי פלפל', r, 'sausage-tea'), ['מפולפל']);
  assert.deepEqual(variantSignature('נקניק תה מעושן רחב במשקל', r, 'sausage-tea'), []);
  assert.deepEqual(variantSignature('נקניק סלמי תה יחיעם', r, 'sausage-tea'), []);
});

test('the peppered tea salami never stands in for a plain or smoked one, nor the other way, from any brand (refuted R5 #88, yochananof)', () => {
  const peppered = tea('סלמי תה מפולפל', { isWeighted: true, brand: 'מעדני יחיעם' });
  const plain = tea('נקניק סלמי תה יחיעם', { isWeighted: true, brand: 'יחיעם' });
  const smoked = tea('נקניק תה מעושן רחב במשקל', { isWeighted: true, brand: 'זוגלובק' });
  // the receipt's smoked tea sausage (code 530024) at yochananof, whose file has only the peppered one: stays missing
  assert.equal(missing(smoked, peppered).ok, false);
  // (a smoked candidate for the peppered line is refused on its form first: one softening at a time)
  assert.equal(missing(peppered, smoked).ok, false);
  assert.equal(cheaper(peppered, smoked).ok, false);
  for (const [a, b] of [[plain, peppered], [peppered, plain]]) {
    assert.deepEqual(missing(a, b), { ok: false, reason: 'variant' }, `${a.name} <= ${b.name}`);
    assert.deepEqual(cheaper(a, b), { ok: false, reason: 'variant' }, `${a.name} <= ${b.name}`);
    // the same maker does not soften it: sausage-tea is not in variant.kindwordIsFlavour
    assert.equal(missing(a, { ...b, brand: a.brand }).ok, false);
  }
  // two peppered spellings are one kind
  assert.equal(missing(peppered, tea('סלמי תה בציפוי פלפל', { isWeighted: true, brand: 'יחיעם' })).ok, true);
  // plain against plain is untouched
  assert.equal(missing(plain, tea('נקניק תה טירת צבי במשקל', { isWeighted: true, brand: 'טירת צבי' })).ok, true);
});

test('rules.json: sausage-tea is not a concept whose kind-words are flavours', () => {
  assert.equal(raw.variant.kindwordIsFlavour.concepts.includes('sausage-tea'), false);
  assert.equal(r.kindwordIsFlavour.has('sausage-tea'), false);
  assert.doesNotThrow(() => compileRules(raw));
});

// --- standInOrder reads the shopper's chain names on an order axis (backend parity) ------------------------------

const CONCEPTS = { 'disposable-aluminum-trays': { id: 'disposable-aluminum-trays', sizeUnit: 'unit' } };
const HOME = 'ניקיון וטואלטיקה';
const units = (count) => ({ value: 1, unit: 'unit', count });
const product = (id, name, size, more = {}) => ({ id, gtin: id, name, conceptId: 'disposable-aluminum-trays', category: HOME, size, unit: "יח'", isWeighted: false, aliases: [], privateLabelOf: null, brand: null, ...more });
const row = (p, price, name = p.name) => ({ storeItemId: `S_${p.id}`, gtin: p.gtin, code: p.gtin, name, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [] });

test('standInOrder: the tray footprint is read from the chains\' names of the shopper\'s barcode too, as the backend does (review of r5-en-ruling-orders)', () => {
  _setConceptLookup((id) => CONCEPTS[id] ?? null);
  try {
    const shopper = product('7290015641487', 'תבניות אלומיניום - 4 במארז', units(4), { basePrice: 9.9 });
    const large = product('835811001676', 'תבנית אלומיניום גדולה 32*26 ס"מ - 9 יח', units(9));
    const medium = product('7290104859816', 'תבנית אלומניום בינונית R2 7 יח פאלאס', units(7));
    const list = (catalogs) => {
      const mapping = new MappingEngine({ products: [shopper, large, medium], catalogs, strictGtin: true });
      return findSubstitutes({ product: shopper, qty: 2, chainId: 'chain', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: 9.9 }).map((e) => e.product.id);
    };
    const shelf = { items: [row(large, 10.9), row(medium, 8)] };
    // the catalogue name states no footprint and no chain names one: per unit, the 7-pack first
    assert.deepEqual(list({ chain: shelf }), [medium.id, large.id]);
    // another chain's name of the shopper's barcode states 26x32: the 26x32 9-pack goes ahead
    assert.deepEqual(list({ chain: shelf, other: { items: [row(shopper, 9.9, 'תבניות אלומיניום 5*26*32 ס"מ - 4 במארז')] } }), [large.id, medium.id]);
  } finally { _setConceptLookup(null); }
});
