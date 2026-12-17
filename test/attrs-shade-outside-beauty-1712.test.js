// "מס N" is a shade on make-up only (products' QA finding, 17.12.2026: 168 of 337 shade tags were not cosmetics -
// beef cuts, pasta numbers, baking cups). "גוון N" stays a shade in every department; no category = as before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractAttrs } from '../src/catalog/attrs.js';

const shade = (name, category) => extractAttrs([name], { category }).attrs.code?.find((c) => c.kind === 'shade')?.value ?? null;

test('מס N outside טיפוח ויופי is no shade', () => {
  assert.equal(shade('בשר מס 9 פלאנקען קפוא', 'בשר ועוף'), null);
  assert.equal(shade('ברילה בוקטיני מס9 500 גרם', 'שימורים'), null);
  assert.equal(shade('גביעי נייר מס 4 לאפיה כסף/זהב', 'ניקיון וטואלטיקה'), null);
  assert.equal(shade('מים מינרלים יסנטוקי מס 17 1.5 ליטר', 'משקאות'), null);
});

test('מס N on make-up and גוון N anywhere are shades', () => {
  assert.equal(shade('אייליינר EPIC INK מס 10', 'טיפוח ויופי'), '10');
  assert.equal(shade('אססי אקספרסי לק גוון 545', 'טיפוח ויופי'), '545');
  assert.equal(shade('אינדולה פרוטאין צבע לשיער גוון 6 60 מל', 'כללי'), '6');
  assert.equal(shade('גל לעיצוב הגבות גוון05', 'ניקיון וטואלטיקה'), '05');
});

test('no department given: the generic pattern, as before', () => {
  assert.equal(shade('בשר מס 9 פלאנקען קפוא', null), '9');
});
