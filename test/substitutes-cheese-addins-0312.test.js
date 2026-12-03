// 3.12.2026 (backend, from QA): "בולגרית מעודנת חלפיניו 16% שומן משק צוריאל" read as plain Bulgarian and stood in for a
// plain 16% card with no caveat. The add-in words of the soft cheeses are one list, in every Bulgarian concept's
// with-addition group and in cream-cheese's seasoned group. Every name below is a real catalogue name.
import test from 'node:test';
import assert from 'node:assert/strict';
import { variantSignature } from '../src/pricing/substituteRules.js';

const kind = (name, c) => variantSignature(name, undefined, c).filter((w) => w.startsWith('kind:'));

test('an add-in makes another kind of Bulgarian, in every fat level', () => {
  for (const c of ['bulgarian-cheese', 'bulgarian-cheese-5', 'bulgarian-cheese-16', 'bulgarian-cheese-24']) {
    assert.deepEqual(kind('בולגרית מעודנת חלפיניו 16% שומן משק צוריאל', c), ['kind:with-addition'], c);
    assert.deepEqual(kind('בולגרית 16% עם זעתר', c), ['kind:with-addition'], c);
  }
  assert.deepEqual(kind('גבינה בולגרית מעודנת 16% פיראוס', 'bulgarian-cheese-16'), []);
  assert.deepEqual(kind('בולגרית אורגנית 5%', 'bulgarian-cheese-5'), [], 'organic is no oregano');
});

test('cream cheese: vegetables, truffle, olives, pesto and jalapeño are seasoned', () => {
  for (const n of ['גבינת שמנת ירקות 30%משקל', 'גבינת שמנת ניו יורק 30% עם כמהין 200 גר', 'גבינת שמנת עם זיתי קלמטה 24% 200 גרם',
    'מעדן גבינת שמנת פסטו', 'נפוליאון 24% חלפיניו גביע 225 גרם', 'מעדן גבינת שמנת מתובלת']) {
    assert.deepEqual(kind(n, 'cream-cheese'), ['kind:seasoned'], n);
  }
  assert.deepEqual(kind('גבינת שמנת 30% 250 גרם', 'cream-cheese'), []);
});
