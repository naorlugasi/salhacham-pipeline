/**
 * Size parser, receipt audit step r5-tr-size-parser (27.11.2026): a capacity is not the content, a roll count in the till's cut,
 * a digit fused to a size-class word, and a LENGTH as the size of foil / cling wrap / baking paper (`unitHint: 'm'`).
 * Names are the chains' own, from the 19.11 catalogs.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSize, describeSize } from '../src/catalog/size.js';

const M = { unitHint: 'm', bareUnit: 'm', cuts: true };
const UNIT = { unitHint: 'unit', bareUnit: 'unit', cuts: true };

test('a gas cylinder\'s litres are its capacity, not a volume (finding 19)', () => {
  for (const name of ['בלון מילוי מיכל גז עד 60 ליטר CQC ורוד סודהסטרים', 'מילוי גז וורוד 60 לי', 'מילוי מיכל גז CQC עד 60 ליטר', 'בלון גז עד 60לי באריזה ורוד', 'סודה לייצור 60 ליטר']) {
    assert.equal(parseSize(name), null, name);
  }
  // the chain's cut of the litre word: the number straight after the singular "בלון" is the capacity, never a count
  assert.equal(parseSize('בלון 60 באריזה'), null);
  assert.equal(parseSize('בלון CQC 60 באריזה'), null);
});

test('only a capacity is dropped: gas by weight, "gas-free", balloons and bottles keep what they state', () => {
  assert.deepEqual(parseSize('גז בישול 12 ק"ג'), { value: 12000, unit: 'g', count: 1 });
  assert.deepEqual(parseSize('מבשם נטול גז אושיין 350מל רמילוי'), { value: 350, unit: 'ml', count: 1 });
  assert.deepEqual(parseSize('מים מוגזים 1.5 ליטר'), { value: 1500, unit: 'ml', count: 1 });
  assert.deepEqual(parseSize('בלונים 50 במארז'), { value: 1, unit: 'unit', count: 50 });
  assert.deepEqual(parseSize('משקה מוגז 6*1.5 ליטר'), { value: 1500, unit: 'ml', count: 6 });
});

test('paper towels: "8 גלי" is eight rolls in the till\'s cut, a digit fused to a size-class word is no grams (finding 60)', () => {
  assert.deepEqual(parseSize('מגבות נייר קשת 8 גלי', UNIT), { value: 1, unit: 'unit', count: 8 });
  assert.equal(parseSize('מגבות נייר 3 שכבות ענק3ג', UNIT), null, 'no grams, and no count the name does not state');
  assert.equal(parseSize('מגבות נייר 3 שכבות ענק3ג'), null);
  // a real weight beside a size-class word, and a roll noun in full, are untouched
  assert.deepEqual(parseSize('צילי גרוס במיכל גדול70ג'), { value: 70, unit: 'g', count: 1 });
  assert.deepEqual(parseSize('מגבות נייר 3 שכבות גדולות וחזקות XXLי 3 גלילים', UNIT), { value: 1, unit: 'unit', count: 3 });
  // "גלי" is a count only on a product counted in pieces, and only behind a number
  assert.equal(parseSize('אטריות גלי'), null);
  assert.equal(parseSize('שמפו 8 גלי'), null, 'no piece-counted concept, no count');
});

test('foil, cling wrap and baking paper: the length is the size, the width is not (findings 127, 129, 173)', () => {
  assert.deepEqual(parseSize('2 XPOרדיד אלומיניום 7.5מ', M), { value: 7.5, unit: 'm', count: 2 }, 'a count stuck to the private-label brand');
  assert.deepEqual(parseSize('2 XPOרדיד אלומי30סמ*7.5מ', M), { value: 7.5, unit: 'm', count: 2 });
  assert.deepEqual(parseSize('XPO רדיד אלומינ30ס"מ*60מ', M), { value: 60, unit: 'm', count: 1 }, '30 cm is the width');
  assert.deepEqual(parseSize('XPO 2ניילון נצמד30סמ*30מ', M), { value: 30, unit: 'm', count: 2 });
  assert.deepEqual(parseSize('ניילון נצמד 3*30 מטר', M), { value: 30, unit: 'm', count: 3 });
  assert.deepEqual(parseSize('ניילון נצמד 60 מ X 2', M), { value: 60, unit: 'm', count: 2 });
  assert.deepEqual(parseSize('נייר אפיה גליל 25מ*3', M), { value: 25, unit: 'm', count: 3 });
  assert.deepEqual(parseSize('ניילון נצמד 150 מטר 30 ס"מ + סכין חיתוך', M), { value: 150, unit: 'm', count: 1 });
  assert.deepEqual(parseSize('נייר אלומניום 7.5 מטר זוגי', M), { value: 7.5, unit: 'm', count: 2 }, 'a pair word');
  assert.deepEqual(parseSize('צמד רדידי אלומיניום 18 מיקרון, 0.30*7.5 מטר', M), { value: 7.5, unit: 'm', count: 2 });
  assert.deepEqual(parseSize('צמד רדידי אלומיניום 18 מיקרון, 7.5*0.45 מטר', M), { value: 7.5, unit: 'm', count: 2 }, 'the width in metres is the shorter side');
  assert.deepEqual(parseSize('נייר כסף 3 גלילים 7.5 מ', M), { value: 7.5, unit: 'm', count: 3 });
});

test('a bare "2*30" on cling wrap is two rolls of 30 metres (Rami Levy 7290108273410)', () => {
  assert.deepEqual(parseSize('ניילון נצמד זוגות 2*30 רמי לוי', M), { value: 30, unit: 'm', count: 2 });
  // the same name in a concept counted in pieces stays a pack of packs, as before
  assert.deepEqual(parseSize('ניילון נצמד זוגות 2*30 רמי לוי', UNIT), { value: 1, unit: 'unit', count: 2, perPack: 30 });
});

test('a length nobody states is not invented; a sum and a lone count stay out; other concepts still drop the length', () => {
  assert.equal(parseSize('ניילון נצמד 91 +30 מטר דיימונד', M), null, '"91 +30" states no single length');
  assert.equal(parseSize('רדיד אלומיניום עבה', M), null);
  assert.deepEqual(parseSize('נייר אפייה 37*4 50 יח', M), { value: 1, unit: 'unit', count: 50 }, 'sheets are counted, their sides are not a length');
  // no 'm' hint: a length is still no size (a tablecloth roll, a cable)
  assert.equal(parseSize('מפה אלבד 12 מטר'), null);
  assert.deepEqual(parseSize('נייר אפיה 3 גלילים 10 מטר', UNIT), { value: 1, unit: 'unit', count: 3 });
});

test('describeSize prints a length', () => {
  assert.equal(describeSize({ value: 30, unit: 'm', count: 2 }), '2 × 30 מטר');
  assert.equal(describeSize({ value: 7.5, unit: 'm', count: 1 }), '7.5 מטר');
});
