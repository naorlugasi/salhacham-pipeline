import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts, assignConcept } from '../src/catalog/concepts.js';
import { mkdtempSync, cpSync, writeFileSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CONCEPTS_DIR } from '../src/catalog/concepts.js';
import { buildProducts, slimCatalog } from '../scripts/build-products.mjs';

/**
 * 29.11.2026 - receipt audit, last concepts (findings 846 and 917). Both are gtin-less chain PLUs of yochananof
 * (93642 'תערובת בריאות במשקל' 88/kg, 502113 'בר ים טרי' 124.90/kg). They stay unpriced, and these tests pin WHY, so the
 * next person does not repeat the attempt (report: receipt-audit-2026-11-20/phase2/last-concepts.md).
 */
const concepts = loadConcepts();

test('846: a weighed concept for a one-family name publishes nothing (a card needs 3 families and a null sizeUnit)', () => {
  // Add a concept for the name, give it the weighed card's sizeUnit (null), and one family still cannot emit it:
  // buildConceptProducts needs >= 3 agreeing family heads, slimCatalog's conceptExtras needs the card's price.
  const dir = mkdtempSync(path.join(os.tmpdir(), 'concepts-probe-'));
  cpSync(CONCEPTS_DIR, dir, { recursive: true });
  writeFileSync(path.join(dir, 'probe.json'), JSON.stringify({ concepts: [{ id: 'health-mix-probe', name: 'תערובת בריאות במשקל', category: 'פיצוחים ופירות יבשים', sizeUnit: null, synonyms: [], match: { all: ['תערובת בריאות'], none: ['גביע', '[0-9]'] } }] }));
  const idx = JSON.parse(readFileSync(path.join(dir, 'index.json'), 'utf8'));
  writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ ...idx, files: [...idx.files, 'probe.json'] }));
  const list = loadConcepts(dir);
  assert.equal(assignConcept('תערובת בריאות במשקל', list), 'health-mix-probe');
  const row = (code, name, price) => ({ storeItemId: code, code, gtin: null, name, brand: 'לא ידוע', price, isWeighted: true, unit: 'ק"ג', inStock: true, promotions: [] });
  const chains = { yochananof: { catalog: { chainId: 'yochananof', storeId: '1', items: [row('93642', 'תערובת בריאות במשקל', 88)] }, online: null }, yochananof_b: { catalog: { chainId: 'yochananof_b', storeId: '2', items: [row('93642', 'תערובת בריאות במשקל', 95)] }, online: null } };
  const products = buildProducts(chains, { minChains: 1, concepts: list });
  assert.ok(!products.some((p) => p.conceptId === 'health-mix-probe'), 'no card: yochananof and yochananof_b are one family');
  const conceptPrices = new Map(products.filter((p) => p.kind === 'concept').map((p) => [p.conceptId, p.basePrice]));
  const slim = slimCatalog('yochananof', chains.yochananof, new Set(products.map((p) => p.gtin)), { conceptPrices, conceptList: list });
  assert.ok(!slim.items.some((i) => i.code === '93642'), 'so the row is not published through conceptExtras');
});

test('917: sea bream (בר ים) has no concept on purpose: a one-member card settles text line #60 (X325-text-choice)', () => {
  // Measured 29.11 (harness phase2-lc vs phase2-r12-final, bar-yam match 'בר[- ]ים'): R5 text #60 goes choice -> picked and
  // X325-text-choice, C1071-outcome, C1077-resolved fail. Folding into lavrak stays wrong (hazihinam sells both, 99 and 79.9).
  for (const n of ['בר ים טרי', 'דג בר-ים טרי']) assert.equal(assignConcept(n, concepts), null, n);
  assert.equal(assignConcept('לברק טרי במשקל', concepts), 'lavrak-whole');
});
