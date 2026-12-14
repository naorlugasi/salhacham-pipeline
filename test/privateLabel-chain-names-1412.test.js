// 14.12.2026 (products session): a barcode two or more chain families sell is no chain's product - the shown name drops a
// chain's own name (the own-label signal itself is unchanged: receipt audit 22.11 keeps a word in the row's own name as evidence).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withoutChainNames } from '../src/catalog/privateLabel.js';

test('withoutChainNames: a chain name leaves the shown name', () => {
  assert.equal(withoutChainNames('שום יבש יבוא רמי לוי'), 'שום יבש יבוא');
  assert.equal(withoutChainNames('קמח תופח מנופה 1 קג רמי לוי'), 'קמח תופח מנופה 1 קג');
  assert.equal(withoutChainNames('חטיף - קרפור'), 'חטיף');
  // an exclude phrase keeps its word; a name that is only a chain name stays
  assert.equal(withoutChainNames('מארז חסכון נייר'), 'מארז חסכון נייר');
  assert.equal(withoutChainNames('פרינגלס יבוא מקביל ויקטורי'), 'פרינגלס יבוא מקביל ויקטורי');
  assert.equal(withoutChainNames('רמי לוי'), 'רמי לוי');
});
