import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts, assignConcept, conceptById } from '../src/catalog/concepts.js';
import { buildProducts, rowConcept, weighedForm } from '../scripts/build-products.mjs';

/**
 * 26.11.2026, receipt audit repair r1 (tree track, X176 / C661). A kind that only a pack can be - yellow cheese
 * sliced and sealed in a 200 g pack - is a service at the deli counter: Shufersal's weighed "עמק 28% פרוס כ 400ג א"
 * is the same Emek 28% as the weighed block beside it, at the same 52.85 a kilo. Filed under yellow-cheese-sliced,
 * whose members are packed at every other chain, the weighed receipt line "גבינה עמק פרוס ק"" was offered at
 * Shufersal only and went missing (form-of-sale) at the five chains that sell the weighed block or its card.
 * The packed kind names the concept its weighed products are (`weighedAs`); packed products keep the kind their
 * names state (the round-1 vote moves block -> sliced stay). Every name is a real chain name of the 19.11 publish.
 */
const concepts = loadConcepts();
const row = (gtin, name, price, isWeighted) => ({ storeItemId: gtin, code: gtin, gtin, name, brand: 'לא ידוע', price, isWeighted, unit: isWeighted ? 'ק"ג' : "יח'", inStock: true, promotions: [] });
const chain = (chainId, items) => ({ catalog: { chainId, storeId: '1', items }, online: null });
const productOf = (gtin, rows) => {
  const chains = Object.fromEntries(Object.entries(rows).map(([chainId, [name, price, weighed]]) => [chainId, chain(chainId, [row(gtin, name, price, weighed)])]));
  return buildProducts(chains, { minChains: 1, concepts }).find((p) => p.gtin === gtin);
};

test('every weighedAs names an existing concept of the same department that does not redirect again', () => {
  const redirecting = concepts.filter((c) => c.weighedAs);
  assert.ok(redirecting.some((c) => c.id === 'yellow-cheese-sliced'));
  for (const c of redirecting) {
    const target = conceptById(c.weighedAs, concepts);
    assert.ok(target, `${c.id}.weighedAs ${c.weighedAs} exists`);
    assert.equal(target.category, c.category, `${c.id} -> ${c.weighedAs} stays on its shelf`);
    assert.equal(target.weighedAs, undefined, `${c.weighedAs} does not redirect again`);
  }
});

test('weighedForm: only a weighed product of a packed-only kind moves', () => {
  assert.equal(weighedForm('yellow-cheese-sliced', true, concepts), 'yellow-cheese-block');
  assert.equal(weighedForm('yellow-cheese-sliced', false, concepts), 'yellow-cheese-sliced');
  assert.equal(weighedForm('yellow-cheese-block', true, concepts), 'yellow-cheese-block');
  assert.equal(weighedForm('yellow-cheese-shredded', true, concepts), 'yellow-cheese-shredded');
  assert.equal(weighedForm(null, true, concepts), null);
});

test('a weighed sliced counter cheese is the block concept (X176, C661)', () => {
  // the name alone still reads as the sliced kind; the product fact isWeighted decides the concept
  assert.equal(assignConcept('עמק 28% פרוס כ 400ג א', concepts), 'yellow-cheese-sliced');
  assert.equal(productOf('7296073453444', { shufersal: ['עמק 28% פרוס כ 400ג א', 52.85, true] }).conceptId, 'yellow-cheese-block');
  assert.equal(productOf('7296073453512', { shufersal: ['סקנדינבית31%פרוס כ-300 א', 56.9, true] }).conceptId, 'yellow-cheese-block');
  // a weighed row is tagged the same way, so it prices the block card and not a sliced one
  assert.equal(rowConcept(row('7296073453444', 'עמק 28% פרוס כ 400ג א', 52.85, true), concepts), 'yellow-cheese-block');
});

test('packed sliced yellow cheese keeps its sliced kind (the round-1 vote moves stay)', () => {
  assert.equal(productOf('7290000056760', {
    ramilevy: ['עמק פרוס 28% בד"צ 40', 22.9, false], hazihinam: ['עמק 28% 400 גר\' בדצ', 22.9, false],
  }).conceptId, 'yellow-cheese-sliced');
  assert.equal(productOf('7290102394821', {
    ramilevy: ['פרוסות גבינת נעם קלאסית 28%', 14.9, false], shufersal: ['נעם גבינה צהובה פרוסה 28% טרה 200 גרם', 14.9, false],
    victory: ['גבינה צהובה 28%', 14.9, false],
  }).conceptId, 'yellow-cheese-sliced');
  // weighed at one chain of three is still a pack: the chains' majority is the product fact
  assert.equal(productOf('7290004122195', {
    hazihinam: ['גוש חלב פרוסות גבינה צהובה 28% שומן', 15.9, true], shukcity: ['גוש חלב גבינה צהובה פרוסה 28% תנובה 200 גרם', 15.9, false],
    mck: ['פרוסות גבינה חצי קשה, 28% שומן', 15.9, false],
  }).conceptId, 'yellow-cheese-sliced');
});
