import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { applyForeignBarcodeRows, loadForeignBarcodeRows } from '../scripts/build-products.mjs';

const chains = () => ({
  hazihinam: { catalog: { items: [{ gtin: '7290000961804', name: 'תבלין עמבה', price: 30 }] }, online: null },
  osherad: { catalog: { items: [{ gtin: '7290000961804', name: 'דלעת', price: 7.9 }] }, online: null },
  yochananof_b: { catalog: { items: [{ gtin: '7290000267616', name: 'ששון הקולה', price: 22.9 }] }, online: null },
  tivtaam: { catalog: { items: [{ gtin: '7290002043645', name: 'אקסטרה טורטיה ציפס ברביקיו', price: 8.9 }] }, online: null },
});
const rows = [
  { gtin: '7290000961804', chain: 'hazihinam', name: 'תבלין עמבה' },
  { gtin: '7290000267616', chain: 'yochananof', name: 'ששון הקולה' },
  { gtin: '7290002043645', chain: 'tivtaam', name: 'תמרין במשקל' },
];

test('14.12: a listed chain family row leaves its barcode; the other chains keep it', () => {
  const c = chains();
  const { dropped, stale } = applyForeignBarcodeRows(c, rows);
  assert.equal(c.hazihinam.catalog.items[0].gtin, null);
  assert.equal(c.hazihinam.catalog.items[0].name, 'תבלין עמבה'); // the row stays in the chain's catalog
  assert.equal(c.osherad.catalog.items[0].gtin, '7290000961804');
  assert.equal(c.yochananof_b.catalog.items[0].gtin, null, 'a family member is the family');
  assert.deepEqual(dropped.map((d) => d.chain), ['hazihinam', 'yochananof_b']);
  // the chain now writes the right name: the barcode stays, and the entry is reported as not in today's files
  assert.equal(c.tivtaam.catalog.items[0].gtin, '7290002043645');
  assert.deepEqual(stale.map((r) => r.chain), ['tivtaam']);
});

test('14.12: the shipped list reads, and a malformed entry is skipped, not fatal', () => {
  assert.ok(loadForeignBarcodeRows().length >= 4);
  const dir = mkdtempSync(path.join(tmpdir(), 'fbr-'));
  const f = path.join(dir, 'x.json');
  writeFileSync(f, JSON.stringify({ rows: [{ gtin: '123', chain: 'x', name: 'y' }, { gtin: 5 }] }));
  const warned = [];
  assert.equal(loadForeignBarcodeRows(f, (m) => warned.push(m)).length, 1);
  assert.equal(warned.length, 1);
});
