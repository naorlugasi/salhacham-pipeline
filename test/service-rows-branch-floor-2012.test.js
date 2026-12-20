// 20.12.2026 (products session, QA): till rows reached the catalogue through branch-fill, which skipped the 0.20 floor,
// and service words missed a cut deposit name and a till's catch-all row. Real drinks ending with the deposit word stay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SERVICE_ITEM_RE, isRealPrice } from '../scripts/build-products.mjs';

test('service rows: deposits, till catch-alls and return codes; real drinks and bags are products', () => {
  for (const n of ['בקבוק חוזר 500מל פקד', 'פקדון בקבוק בירה ריק', 'פקדון בקבוק חוזר 500', 'פיקדון חוזר 1.2 ש"ח בק 500 מ"ל', 'פריט כללי קנייה מהיר', 'דנונה טבעי 1.7% מקט להחזרות ממארז 6664990.'])
    assert.ok(SERVICE_ITEM_RE.test(n), n);
  for (const n of ['טובורג רד פחית פקדון', 'נשר מאלט בקבוק פקדון', 'נביעות + תפוח 1.5 ליטר פיקדון', 'בקבוק חוזר טובורג רד', 'הייניקן בקבוק חוזר 500', 'שקיות גופייה 50/70 רמי לוי 40 יח', 'שקיות אשפה 50 יח'])
    assert.ok(!SERVICE_ITEM_RE.test(n), n);
});

test('the 0.20 floor: below it is not a price; branch-fill rows meet it too', () => {
  assert.equal(isRealPrice({ price: 0.01 }), false);
  assert.equal(isRealPrice({ price: 0.1 }), false);
  assert.equal(isRealPrice({ price: 0.2 }), true);
  assert.equal(isRealPrice({ price: 14.9 }), true);
  assert.equal(isRealPrice({ price: null }), true, 'a missing price is not this rule');
  const s = readFileSync(new URL('../scripts/build-products.mjs', import.meta.url), 'utf8');
  assert.match(s, /const fill = branchFillRows\(chainId, catalog\.items, aliases\)\.filter\(isRealPrice\);/);
});
