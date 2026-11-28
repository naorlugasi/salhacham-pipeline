import test from 'node:test';
import assert from 'node:assert/strict';
import { extractAttrs, isProductWordBrand, buildBrandLexicon, setBrandLexicon } from '../src/catalog/attrs.js';
import { loadConcepts, assignConcept } from '../src/catalog/concepts.js';

/**
 * 22.11.2026 - receipt audit r4 (tr-cherry-variety-members), Naor's ruling 8: a weighed cherry-tomato row keeps the chain's own name so
 * the variety word (תמר) is readable, and a produce product's "brand" that is only a word of its own concept is no brand.
 * Real chain names (hazihinam, ramilevy, victory); generic mechanism, no gtin is named.
 */
test.afterEach(() => setBrandLexicon(new Set()));

test('the variety rows belong to the weighed cherry card, fresh stays apart from the can', () => {
  const list = loadConcepts();
  for (const name of ['עגבניות שרי תמר', 'עגבניות תמר שרי']) assert.equal(assignConcept(name, list), 'tomato-cherry', name);
  // 27.11.2026: a bare תמר (no שרי) is the flattened sauce tomato, a concept of its own
  for (const name of ['עגבניות תמר', 'עגבניה תמר']) assert.equal(assignConcept(name, list), 'tomato-tamar', name);
  assert.notEqual(assignConcept('עגבניות שרי מרוסקות 400 גרם', list), 'tomato-cherry');
});

test('a name-lexicon "brand" that is the concept word is no brand, the variety stays a flavour', () => {
  // the lexicon holds "שרי" because some chains put it in the brand field of other products (5+ of them)
  setBrandLexicon(buildBrandLexicon(new Array(6).fill('שרי')));
  const { attrs } = extractAttrs(['עגבניות שרי תמר'], { brandField: [null, ''], conceptId: 'tomato-cherry' });
  assert.equal(attrs.brand, undefined);
  assert.deepEqual(attrs.flavour, ['תמר']);
});

test('a brand FIELD that repeats the product word of a produce concept, with no manufacturer, is dropped', () => {
  const potato = extractAttrs(['תפוח אדמה לבן אורגני'], { brandField: ['אדמה', 'אדמה'], conceptId: 'potato-white' });
  assert.equal(potato.attrs.brand, undefined);
  const dill = extractAttrs(['שמיר מהדרין'], { brandField: ['שמיר'], conceptId: 'herb-dill' });
  assert.equal(dill.attrs.brand, undefined);
});

test('a real brand, a known manufacturer, a reviewed brand and another shelf keep the brand', () => {
  assert.equal(extractAttrs(['עגבניות שרי תמר ארוז'], { brandField: ['קטיף'], conceptId: 'tomato-cherry' }).attrs.brand, 'קטיף');
  assert.equal(extractAttrs(['עגבניות שרי'], { brandField: ['שרי'], conceptId: 'tomato-cherry', manufacturer: 'שרי בע"מ' }).attrs.brand, 'שרי');
  assert.equal(extractAttrs(['עגבניות שרי'], { brandField: ['שרי'], conceptId: 'tomato-cherry', reviewedBrand: true }).attrs.brand, 'שרי');
  assert.equal(isProductWordBrand('שרי', 'wine-red', ['יין שרי'], null), false, 'only produce concepts');
  assert.equal(isProductWordBrand('שרי', null, ['עגבניות שרי'], null), false, 'no concept, no judgement');
  assert.equal(isProductWordBrand('אדמה', 'tomato-cherry', ['עגבניות שרי תמר צהוב ארוז'], null), false, 'a word that is not the concept word stays');
});
