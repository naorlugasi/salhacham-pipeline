import test from 'node:test';
import assert from 'node:assert/strict';
import { compatible, rules, conceptPolicy } from '../src/pricing/substituteRules.js';

/**
 * Owner ruling of 1.12.2026 (Naor, to QA, who passes it on at his word "תכתוב אתה לצינור הנתונים"): asked whether
 * Yakhin or Achva grape syrup should be offered as a cheaper option for Vitaminchik grape (7290115208009), "כן, להציע".
 * rules.json conceptPolicy flavored-syrup: missingOnly -> full. The cheaper offer stays the same flavour (compatible()
 * never softens the flavour for a cheaper offer), and ruling 2 compares it on what the shopper's quantity costs.
 * Names and sizes are the chains' own.
 */
const r = rules();
const ml = (value) => ({ value, unit: 'ml', count: 1 });
const syrup = (gtin, name, size = ml(1000)) => ({ id: gtin, gtin, name, conceptId: 'flavored-syrup', category: 'משקאות', isWeighted: false, size, brand: null });
const VITAMINCHIK = syrup('7290115208009', "ויטמינצ'יק ענבים 1 ליטר אסם");
const cheaper = (candidate) => compatible({ product: VITAMINCHIK, candidate, requireSize: true, sizeUnit: 'ml', referencePrice: 19.9, candidatePrice: 12.9, candidateName: candidate.name, purpose: 'cheaper' }, r);

test('flavored syrup takes a cheaper offer now (conceptPolicy full)', () => {
  assert.equal(conceptPolicy('flavored-syrup', r), 'full');
});

test('the cheaper offer is the same flavour: Yakhin and Achva grape pass, another flavour does not', () => {
  assert.deepEqual(cheaper(syrup('7290018989128', 'סירופ בטעם ענבים יכין 1 ליטר')), { ok: true });
  assert.deepEqual(cheaper(syrup('7290020030047', 'סירופ בטעם ענבים 1 ליטר אחוה')), { ok: true });
  assert.equal(cheaper(syrup('7290018989111', 'סירופ בטעם תות יכין 1 ליטר')).ok, false, 'strawberry is no grape');
});
