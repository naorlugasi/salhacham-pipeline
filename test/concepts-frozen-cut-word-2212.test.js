// 22.12.2026 (main session, through pipeline): a chain's name width cuts the frozen word. "קפו", "מוקפ" and "מופש"
// at the end of a name are the frozen product, like the "קפ" and "ק" cuts already were: Rami Levy's weighed
// "מוח בקר לא מוכשר קפו" sat in the fresh concept, 12 rows in the published catalogues.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { concepts, assignConcept } from '../src/catalog/concepts.js';

const list = concepts();
const is = (name, id) => assert.equal(assignConcept(name, list), id, name);

test('a frozen word cut at the end of a meat name is the frozen twin', () => {
  is('מוח בקר לא מוכשר קפו', 'beef-brain-frozen');
  is('בשר מס 3 חזה בקר קפו', 'beef-brisket-frozen');
  is('בשר מס 5 צלי כתף קפו', 'beef-shoulder-roast-frozen');
  is('בשר מס 8 חלק חבד קפו', 'beef-shank-frozen');
  is('מחפוד-שוקיים עוף קפו', 'chicken-drumstick-frozen');
  is('בשר בקר טחון חלק קפו', 'beef-ground-frozen');
  is('שוקיים עוף מוקפ', 'chicken-drumstick-frozen');
});

test('the uncut names keep their side, and a non-twin concept is not lost to the cut word', () => {
  is('מוח בקר טרי', 'beef-brain');
  is('שוקיים עוף טרי', 'chicken-drumstick');
  is('מוח בקר קפוא', 'beef-brain-frozen');
  is('אצבעות דג בציפוי שומשום 700 גר מאמעס קפו', 'breaded-fish-fingers');
});

test('frozen produce reads the cut word the same way', () => {
  is('אוכמניות כחולות מוקפ', 'blueberry-frozen');
  is('אפונת גינה קטנה מוקפ', 'frozen-vegetables');
  is('אוכמניות כחולות', 'blueberry');
});
