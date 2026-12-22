// 22.12.2026 (main session): "פלטת נסיכת הנילוס 15" of a salad maker (150 g by the chain's size field, ₪34.90) sat
// in the raw fillet concept and was offered against frozen fillets by the kilo. A platter ("פלטת", "פלטה") is a
// served or made-up product - or a hotplate, or a make-up palette - never the raw fresh product it names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { concepts, assignConcept } from '../src/catalog/concepts.js';

const list = concepts();

test('a platter is not the raw product it names', () => {
  assert.notEqual(assignConcept('פלטת נסיכת הנילוס 15', list), 'nile-perch');
  assert.notEqual(assignConcept('פלטת סלמון 200 גרם', list), 'salmon');
  assert.equal(assignConcept('פילה נסיכת הנילוס טרי', list), 'nile-perch');
  assert.equal(assignConcept('פלטת צלליות MINI ROSE', list), 'eye-shadow');
});
