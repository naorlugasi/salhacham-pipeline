import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync, crc32 } from 'node:zlib';
import { unzipFirstEntry, sourceDateFromName, fillCatalog } from '../scripts/fetch-prices.mjs';

// Builds a single-entry ZIP the way the chains' portals do (deflate, sizes only in the central directory).
function zipOf(name, content) {
  const data = deflateRawSync(content);
  const nameBuf = Buffer.from(name);
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
  local.writeUInt32LE(0, 14); local.writeUInt32LE(0, 18); local.writeUInt32LE(0, 22); local.writeUInt16LE(nameBuf.length, 26); local.writeUInt16LE(0, 28);
  const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(8, 10);
  cd.writeUInt32LE(crc32(content), 16); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(content.length, 24); cd.writeUInt16LE(nameBuf.length, 28); cd.writeUInt32LE(0, 42);
  const cdStart = local.length + nameBuf.length + data.length;
  const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10); eocd.writeUInt32LE(cd.length + nameBuf.length, 12); eocd.writeUInt32LE(cdStart, 16);
  return Buffer.concat([local, nameBuf, data, cd, nameBuf, eocd]);
}

test('unzipFirstEntry reads a deflated single-entry zip whose local header carries no sizes', () => {
  const xml = Buffer.from('<Root><Items><Item><ItemCode>7290000066318</ItemCode><ItemPrice>4.00</ItemPrice></Item></Items></Root>');
  assert.equal(unzipFirstEntry(zipOf('PriceFull7290058140886-039-202609170523.xml', xml)).toString(), xml.toString());
});

test('unzipFirstEntry rejects buffers that are not zip archives', () => {
  assert.throws(() => unzipFirstEntry(Buffer.from('<Root/>')), /end-of-central-directory/);
});

test('sourceDateFromName: the file stamp is the chain\'s own "as of" moment, in Israel time', () => {
  // Two stamp shapes on the portals: "YYYYMMDD-HHMMSS" (most chains) and "YYYYMMDDHHMM" (Keshet, Rami Levy).
  assert.equal(sourceDateFromName('https://x/PriceFull7290027600007-002-413-20260919-034000.gz'), '2026-09-19T03:40:00+03:00');
  assert.equal(sourceDateFromName('pricefull7290058140886-039-202609190520.gz'), '2026-09-19T05:20:00+03:00');
  assert.equal(sourceDateFromName('PriceFull7290785400000-120-202609190010.gz'), '2026-09-19T00:10:00+03:00');
  // Winter time is +02:00 (Israel leaves DST at the end of October).
  assert.equal(sourceDateFromName('PriceFull7290027600007-002-413-20261215-034000.gz'), '2026-12-15T03:40:00+02:00');
  // No stamp = unknown, never a guess (the consumer falls back to generatedAt).
  assert.equal(sourceDateFromName('PriceFull.xml'), null);
  assert.equal(sourceDateFromName(null), null);
});

// 3.10: Hazi Hinam's web file (103) lacks what its site sells; branch 203 fills in only the codes 103 lacks, and a
// filled row says where it came from. The primary's row always wins for a code it has.
test('fillCatalog adds only the codes the primary lacks, marks them, and keeps the primary row on a shared code', () => {
  const primary = { items: [{ code: '1', gtin: '1', price: 5 }, { code: '2', gtin: '2', price: 6 }] };
  const fill = { items: [{ code: '2', gtin: '2', price: 9 }, { code: '3', gtin: '3', price: 7 }] };
  const out = fillCatalog(primary, fill, '203');
  assert.deepEqual(out.items, [{ code: '1', gtin: '1', price: 5 }, { code: '2', gtin: '2', price: 6 }, { code: '3', gtin: '3', price: 7, sourceStore: '203' }]);
  assert.equal(out.filled, 1);
  assert.equal(primary.items.length, 2, 'the primary is not mutated');
});

// 29.11 (receipt audit): the audited receipt's branch is Hazi Hinam 204 מרכבה. It is a fill store behind 103 and 203,
// configured like 203 (same portal, same chain/sub), and listed after it so 103 wins, then 203, then 204.
test('hazihinam fills from 203 and then 204, in that order, each a distinct store of the same portal', async () => {
  const { SOURCES } = await import('../scripts/fetch-prices.mjs');
  const h = SOURCES.hazihinam;
  assert.equal(h.store, '103');
  assert.deepEqual(h.fill.map((f) => f.store), ['203', '204']);
  assert.equal(new Set(h.fill.map((f) => f.store)).size, h.fill.length);
  for (const f of h.fill) assert.ok(f.storeName && f.store !== h.store);
});

test('fillCatalog applied 203 then 204: 103 wins a shared code, 203 wins over 204, 204 adds only what both lack', () => {
  const primary = { items: [{ code: '1', price: 5 }] };
  const f203 = { items: [{ code: '1', price: 8 }, { code: '2', price: 6 }] };
  const f204 = { items: [{ code: '2', price: 9 }, { code: '3', price: 7 }] };
  const out = fillCatalog(fillCatalog(primary, f203, '203'), f204, '204');
  assert.deepEqual(out.items, [{ code: '1', price: 5 }, { code: '2', price: 6, sourceStore: '203' }, { code: '3', price: 7, sourceStore: '204' }]);
  assert.equal(out.filled, 2);
});

// 29.11 (finding 1241): the sliced 100 g salmon is smoked on the evidence of the published yochananof description.
test('7290011987268 is verified as smoked salmon, with the quoted published description as evidence', async () => {
  const { verifiedRecord } = await import('../src/catalog/verified.js');
  const r = verifiedRecord('g7290011987268');
  assert.equal(r.conceptId, 'salmon-smoked');
  assert.ok(r.evidence.some((e) => e.includes('פילה סלמון פרוס בעיש')));
});

// 29.11 (findings 261, 897): the real build sizes these two from the chains' own fields. The published slim catalogs
// carry no quantity/unitQty, which is why a harness reprojection cannot (reproject.mjs --fulls puts them back).
test('real raw rows: popcorn 7290109064222 is 240 g and cups 7290013310576 are a count of 50 from chain fields', async () => {
  const { buildProducts } = await import('../scripts/build-products.mjs');
  const row = (gtin, name, price, extra) => ({ storeItemId: gtin, code: gtin, gtin, name, brand: null, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [], unitOfMeasure: null, unitPrice: 0, ...extra });
  const cat = (chainId, items) => ({ catalog: { chainId, storeId: '1', items }, online: null });
  const out = buildProducts({
    hazihinam: cat('hazihinam', [row('7290109064222', 'פופקורן מלוח מוכן', 9.9, { quantity: 240, unitQty: 'גרם' }), row('7290013310576', 'כוסות נייר 240 מ"ל', 7, { quantity: 50, unitQty: 'יחידות' })]),
    carrefour: cat('carrefour', [row('7290013310576', 'כוסות 8BOZ לשתייה חמ', 7, { quantity: 50, unitQty: 'יחידות', unitOfMeasure: 'יחידות' })]),
  }, { minChains: 1, max: 10 });
  const pop = out.find((p) => p.gtin === '7290109064222'), cups = out.find((p) => p.gtin === '7290013310576');
  assert.deepEqual(pop.size, { value: 240, unit: 'g', count: 1 });
  assert.equal(pop.sizeSource, 'chain');
  assert.deepEqual(cups.size, { value: 1, unit: 'unit', count: 50 });
  assert.equal(cups.sizeSource, 'chain');
});

// 29.11 (finding 846): yochananof's pickup store 050 does not list counter items such as ItemCode 93642; two physical
// stores fill in behind it, like hazihinam 203/204. 050 stays the primary and wins a shared code.
test('yochananof fills from 017 and then 007 behind the pickup store 050', async () => {
  const { SOURCES } = await import('../scripts/fetch-prices.mjs');
  const y = SOURCES.yochananof;
  assert.equal(y.store, '050');
  assert.deepEqual(y.fill.map((f) => f.store), ['017', '007']);
  for (const f of y.fill) assert.ok(f.storeName && f.store !== y.store);
  assert.equal(SOURCES.yochananof_b.fill, undefined, 'the second pickup catalog (015) is not widened');
});

test('a weighed counter code absent from the primary enters the catalog with its sourceStore; the primary row wins a shared code', () => {
  const primary = { items: [{ code: '7290014288713', name: 'כוסות', price: 5.9, isWeighted: false }] };
  const f017 = { items: [{ code: '93642', name: 'תערובת בריאות במשקל', price: 88, isWeighted: true }, { code: '7290014288713', name: 'כוסות', price: 6.5 }] };
  const f007 = { items: [{ code: '93642', price: 90 }, { code: '5', price: 3 }] };
  const out = fillCatalog(fillCatalog(primary, f017, '017'), f007, '007');
  assert.deepEqual(out.items.map((i) => [i.code, i.price, i.sourceStore]), [['7290014288713', 5.9, undefined], ['93642', 88, '017'], ['5', 3, '007']]);
  assert.equal(out.items.find((i) => i.code === '93642').isWeighted, true);
});
