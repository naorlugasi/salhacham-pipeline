// 3.12.2026 (main, checking the size band in baby): a diaper's size number - a plus size of its own - its time (night) and
// its shape (pants) are another product on every route; infant formula is out of the size band, and its special kinds
// (A.R, comfort, soy, lactose-free, HA) are kinds on every stage. Every name is a chain's own.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compatible, variantSignature, rules } from '../src/pricing/substituteRules.js';

const diaper = (name, count) => ({ name, conceptId: 'diapers', category: 'תינוקות', isWeighted: false, size: { value: 1, unit: 'unit', count } });
const judge = (a, b, purpose = 'missing') => compatible({ product: a, candidate: b, requireSize: true, sizeUnit: 'unit', purpose, qty: 1 });

test('diapers: 5+ is not 5, night is not day, pants are not tape; the same size of another brand still answers', () => {
  const babysitter5plus = diaper('חיתולי בייביסיטר סטנדרט מידה 5+ 30 יח', 30);
  assert.equal(judge(babysitter5plus, diaper('חיתולים בייבי סופרים מידה 5 רמי לוי', 34)).reason, 'variant');
  assert.equal(judge(babysitter5plus, diaper('חיתולים בייבי סופרים מידה 5+ רמי לוי', 32)).ok, true);
  assert.equal(judge(diaper('האגיס חיתולי לילה מידה 3 6-10ק"ג', 30), diaper('חיתולי בייביסיטר מידה 3 , 5-9 ק"ג', 34)).reason, 'variant');
  assert.equal(judge(diaper('האגיס פרידום דריי PANTS מידה 4 36 יח', 36), diaper('חיתולי בייביסיטר סטנדרט מידה 4 40 יח', 40)).reason, 'variant');
  assert.equal(judge(diaper('חיתולי פמפרס פרימיום מידה 3 32 יח', 32), diaper('חיתולי בייביסיטר סטנדרט מידה 5 34 יח', 34), 'cheaper').reason, 'variant');
  // newborn is its own size, and a candidate that states no size is no answer to a stated one
  assert.equal(judge(diaper('חיתולי במבינו 30יח מידה6', 30), diaper('חיתולים ניו בורן עד 4 קילו האגיס אקסטרה קר 36 יחידות', 36), 'cheaper').reason, 'variant');
  assert.equal(judge(diaper('חיתולי במבינו 30יח מידה6', 30), diaper('חיתולים האגיס 36 יחידות', 36)).reason, 'variant');
  assert.equal(judge(diaper('חיתולים האגיס 36 יחידות', 36), diaper('חיתולי במבינו 30יח מידה6', 30)).ok, true, 'the shopper states none: any');
  // a "+" between two numbers is a sum, never a plus size
  assert.ok(!variantSignature('מבצע 1+1 חיתולים מידה 4', undefined, 'diapers').some((w) => w.includes('+')));
});

test('infant formula: out of the size band; the special formulas are kinds on every stage', () => {
  assert.ok(['baby-formula', 'baby-formula-stage-1', 'baby-formula-stage-2', 'baby-formula-stage-3'].every((c) => rules().sizeBand.excludeConcepts.has(c)));
  const tin = (name, conceptId, grams) => ({ name, conceptId, category: 'תינוקות', isWeighted: false, size: { value: grams, unit: 'g', count: 1 } });
  const band = compatible({ product: tin('נוטרילון שלב 1', 'baby-formula-stage-1', 400), candidate: tin('סימילאק שלב 1', 'baby-formula-stage-1', 800), requireSize: true, sizeUnit: 'g', purpose: 'cheaper', qty: 1 });
  assert.notEqual(band.sizeBand, true, 'twice the line: no band offer for formula');
  for (const c of ['baby-formula-stage-1', 'baby-formula-stage-2', 'baby-formula-stage-3']) {
    assert.deepEqual(variantSignature('סימילאק A.R 800 גר', undefined, c), ['kind:anti-reflux'], c);
    assert.deepEqual(variantSignature('מטרנה HA שלב 2', undefined, c), ['kind:hypoallergenic'], c);
  }
  assert.equal(compatible({ product: tin('סימילאק A.R שלב 1', 'baby-formula-stage-1', 800), candidate: tin('סימילאק שלב 1', 'baby-formula-stage-1', 800), requireSize: true, sizeUnit: 'g', purpose: 'missing', qty: 1 }).reason, 'variant');
});
