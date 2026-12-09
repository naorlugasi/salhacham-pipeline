// Naor 9.12.2026: spirits across brands are confirm-only; a mix is its own kind for a mix line (list-only);
// kids shampoo is not regular shampoo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compatible, rules } from '../src/pricing/substituteRules.js';

const whisky = (gtin, name, brand) => ({ gtin, name, brand, conceptId: 'whiskey', category: 'משקאות', size: { value: 700, unit: 'ml', count: 1 } });
const base = { requireSize: true, sizeUnit: 'ml', sameSizeUnit: true, qty: 1 };

test('spirits across brands are the shopper\'s to confirm, both routes (Naor 9.12.2026)', () => {
  const a = whisky('1', 'וויסקי סקוטי 700 מ"ל', 'גלנפידיך');
  const b = whisky('2', 'וויסקי סקוטי 700 מ"ל', 'ג\'וני ווקר');
  for (const purpose of ['missing', 'cheaper']) {
    const v = compatible({ ...base, product: a, candidate: b, purpose });
    if (!v.ok) continue;
    assert.equal(v.confirmOnly, true, purpose);
    assert.ok(v.caveats.includes('other-line'));
  }
  const unknown = compatible({ ...base, product: a, candidate: { ...b, brand: null }, purpose: 'missing' });
  assert.equal(unknown.ok && unknown.confirmOnly, true, 'an unknown brand is not the same brand');
  const same = compatible({ ...base, product: a, candidate: { ...b, brand: 'גלנפידיך' }, purpose: 'missing' });
  assert.equal(!!same.confirmOnly, false, 'the same brand is judged as before');
});

test('a mix is a list-only kind of a mix line; kids shampoo is out of the shampoo family (Naor 9.12.2026)', () => {
  const r = rules();
  for (const c of ['health-mix', 'nuts-mix']) assert.deepEqual(r.variantAxesByConcept.get(c).map((a) => [a.id, !!a.listOnly]), [['mix', true]]);
  const raw = JSON.parse(readFileSync(new URL('../config/substitutes/rules.json', import.meta.url), 'utf8'));
  assert.ok(raw.families.shampoo.without.includes('shampoo-kids'));
});
