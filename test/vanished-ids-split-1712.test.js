// The vanished-ids warn only for config-caused vanishings; store churn is one count line (main session, 17.12.2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classifyVanishedIds } from '../scripts/build-products.mjs';

const chains = {
  ramilevy: { catalog: { items: [{ gtin: '7290000000001', code: '7290000000001' }, { gtin: null, code: '7290000000002' }] } },
  shufersal: { catalog: { items: [{ gtin: null, code: 'P1', foldedGtin: '7290000000003' }] } },
};
const conceptExists = (id) => id === 'turkey-whole';

test('a barcode no chain lists today and a card under threshold are churn', () => {
  const r = classifyVanishedIds(['g7290000000099', 'c-turkey-whole'], { chains, conceptExists });
  assert.deepEqual(r, { config: [], churn: ['g7290000000099', 'c-turkey-whole'] });
});

test('a gone concept and a barcode still on a row (gtin, code or folded) are config', () => {
  const r = classifyVanishedIds(['c-old-concept', 'g7290000000001', 'g7290000000002', 'g7290000000003'], { chains, conceptExists });
  assert.deepEqual(r.config, ['c-old-concept', 'g7290000000001', 'g7290000000002', 'g7290000000003']);
  assert.deepEqual(r.churn, []);
});

test('the build no longer tells people to add churn to retired-ids, and the report keeps the churn line', () => {
  const s = readFileSync(new URL('../scripts/build-products.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(s, /vanished with no successor \(add them to config\/products\/retired-ids\.json/);
  assert.match(s, /classifyVanishedIds\(formerResult\.unaccounted/);
  assert.match(readFileSync(new URL('../scripts/daily-refresh.sh', import.meta.url), 'utf8'), /store churn: \[0-9\]/);
});
