// 3.12.2026 (backend from QA's cheaper-offer audit): Victory's "בורקס במילוי גבינה" read ["גבינה","ממולא"] and was refused on
// 'variant' against Ma'adanot's "בורקס גבינה". A filling word followed by the filling it names adds nothing (rules.json
// variant.onlyAlone); naming no filling it is still a filled product against a plain one. Every name is a chain's own.
import test from 'node:test';
import assert from 'node:assert/strict';
import { variantSignature } from '../src/pricing/substituteRules.js';

const sig = (name, conceptId) => variantSignature(name, undefined, conceptId);

test('"במילוי X" and "ממולא X" are the filling X', () => {
  assert.deepEqual(sig('בורקס במילוי גבינה', 'bourekas-frozen'), sig('בורקס גבינה 800 גרם', 'bourekas-frozen'));
  assert.deepEqual(sig('קרמוגית ממולא שוקו.200גר', 'wafers-kremugit'), ['שוקולד']);
  assert.deepEqual(sig('חטיף שוקולד חלב במילוי קרמל', 'chocolate-bar-milk'), sig('חטיף שוקולד חלב ממולא קרמל', 'chocolate-bar-milk'));
  assert.deepEqual(sig('חמצוצים ממולא בטעם תות שדה fiddlestix', 'candy-sour-sticks'), sig('חמצוצים ממולא תות שדה פשקס 125 גר', 'candy-sour-sticks'));
});

test('naming no filling, a filled product is still not the plain one', () => {
  assert.ok(sig('שוקולד חלב ממולא', 'chocolate-bar-milk').includes('ממולא'));
  assert.ok(!sig('שוקולד חלב', 'chocolate-bar-milk').includes('ממולא'));
  assert.ok(sig('שוקולד מריר עם מילוי', 'chocolate-bar-dark').includes('ממולא'), 'a filling word naming nothing');
  assert.ok(sig('תמרים ממולאים', 'dates').includes('ממולא'));
  assert.ok(sig('טופי ממולא טרופי 450', 'candy-toffee').includes('ממולא'), 'the word after is no flavour the name states');
});

test('in a concept filled by definition the word says nothing', () => {
  assert.deepEqual(sig('עלי גפן ממולאים', 'stuffed-grape-leaves'), []);
  assert.deepEqual(sig('האופה - עוגיות ממולא', 'cookies-sandwich-filled'), []);
});

// backend's regression check (old engine 2d73165 against the band work, missing route): a cream filling named as "קרם"
// on one side and with its taste on the other was read as two variants; kreplach are filled by definition.
test('a cream filling: named with its taste it is that taste, alone it is still filled; kreplach are filled by definition', () => {
  assert.ok(!sig('שוקולד במילוי קרם חלב 100 גרם.', 'chocolate-bar-milk').includes('ממולא'));
  // backend's review of c3ff7ec: "קרם" ending the name names no taste - never the plain product
  for (const [filled, plain] of [['עוגיות שוקולד במילוי קרם', 'עוגיות שוקולד'], ['חטיף שוקולד ממולא קרם', 'חטיף שוקולד']]) {
    assert.deepEqual(sig(filled, 'cookies'), ['ממולא', 'שוקולד'], filled);
    assert.notDeepEqual(sig(filled, 'cookies'), sig(plain, 'cookies'), plain);
  }
  assert.deepEqual(sig('צ\'וקטה עוגות אישיות במילוי קרם קרמל בציפוי בטעם שוקולד', 'cake-individual'), ['קרמל', 'שוקולד']);
  assert.deepEqual(sig('כיסונים ממולאים קפואים', 'kreplach'), []);
});
