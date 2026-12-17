// Owner ruling, Naor 17.12.2026 (to the main session, asked "דלעת רגילה מול זן אחר. רק באישור הקונה עם "סוג אחר", או
// להחליף לבד כמו היום?"): "רק באישור הקונה עם סוג אחר". A general rule for produce with named varieties
// (rules.json variant.groups, `_otherKindNote`; variant._groups_1712_produce). Names are the chains' own, catalogue of 15.12.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compatible, rules, variantSignature, RULES_FILE } from '../src/pricing/substituteRules.js';

const PRODUCE = 'ירקות ופירות';
const weighed = (conceptId, name) => ({ name, conceptId, category: PRODUCE, isWeighted: true, size: null, brand: null });
const missing = (product, candidate) => compatible({ product, candidate, requireSize: false, purpose: 'missing', qty: 1, referencePrice: 6.9, candidatePrice: 5.9 });
const cheaper = (product, candidate) => compatible({ product, candidate, requireSize: false, purpose: 'cheaper', referencePrice: 6.9, candidatePrice: 5.9 });
const kind = (conceptId, name) => variantSignature(name, rules(), conceptId).filter((w) => w.startsWith('kind:'));

test('a plain line and a named variety answer each other only as other-kind, confirmed, either way round', () => {
  const pairs = [
    ['pumpkin', 'דלעת', 'דלעת ערמונים'],
    ['pumpkin', 'דלעת מיני', 'דלעת ברכת קטיף'],
    ['pumpkin', 'דלעת ערמונים', 'דלעת אקזוטית'],
    ['cucumber', 'מלפפון', 'מלפפון בייבי'],
    ['eggplant-fresh', 'חציל', 'חציל בלאדי'],
    ['sweet-potato', 'בטטה', 'בטטה סגולה'],
    ['potato-white', 'תפוח אדמה לבן', 'תפוח אדמה בייבי תקומ'],
    ['spinach', 'תרד עלים', 'תרד ניו זילנדי'],
    ['avocado', 'אבוקדו', 'אבוקדו האס בשל'],
    ['melon', 'מלון', 'מלון ספרדי'],
  ];
  for (const [id, a, b] of pairs) {
    for (const [shopper, candidate] of [[a, b], [b, a]]) {
      const v = missing(weighed(id, shopper), weighed(id, candidate));
      assert.deepEqual([v.ok, v.caveats, v.confirmOnly], [true, ['other-kind'], true], `${shopper} <- ${candidate}`);
      const c = cheaper(weighed(id, shopper), weighed(id, candidate));
      assert.deepEqual([c.ok, c.caveats, c.offerOnly, c.confirmOnly], [true, ['other-kind'], true, true], `${shopper} <- ${candidate}, as a cheaper offer`);
    }
  }
});

test('the same variety, and plain against plain, stay the same product', () => {
  const same = [
    ['pumpkin', 'דלעת', 'דלעת ברכת דוד'],
    ['pumpkin', 'דלעת ערמונים', 'דלעת ערמונים ישראל'],
    ['cucumber', 'מלפפון בייבי', 'מלפפון מיני הקסם הירוק'],
    ['potato-white', 'תפו"א בייבי גורמה', 'תפו"א לבן בייבי יפרו'],
    ['potato-white', 'תפוח אדמה לבן', 'תפוח אדמה גורמה'],
  ];
  for (const [id, a, b] of same) assert.deepEqual(missing(weighed(id, a), weighed(id, b)).caveats ?? [], [], `${a} <- ${b}`);
});

test('what is no variety: origin, pack, grower, use, and the word that names the plain product', () => {
  const plain = [
    ['pumpkin', 'דלעת ארוזה במשקל- בר'], ['pumpkin', 'דלעת מרינה'],
    ['hot-pepper', 'פלפל צ`ילי'], ['hot-pepper', 'פלפל חריף ירוק'],
    ['zucchini', 'מארז קישוא בהיר אורגני'],
    ['potato-white', 'תפוח אדמה למיקרו 700'], ['potato-white', 'תפוח אדמה גורמה ציפס'], ['zucchini', 'קישואים למילוי'], ['potato-white', 'תפו"א לאפיה'], ['potato-white', 'תפוח אדמה צ\'יפס הולנדי'],
    ['cabbage-white', 'כרוב לבן'], ['onion-yellow', 'בצל יבש'], ['avocado', 'אבוקדו ישראל'],
    ['mushroom-portobello', 'פטריות פורטובלה למיל'],
  ];
  for (const [id, n] of plain) assert.deepEqual(kind(id, n), [], n);
  assert.deepEqual(kind('avocado', 'אבוקדו אס ארוז יחידה'), ['kind:hass']);
  assert.deepEqual(kind('eggplant-fresh', 'חצילון לבן מהדרין'), ['kind:white']);
  assert.deepEqual(kind('onion-yellow', 'בצל יבש לבן'), ['kind:white']);
  assert.deepEqual(kind('potato-white', 'תפוחוני אדמה למיקרוגל'), ['kind:baby']);
});

test('every kind of these produce concepts is listed in _otherKindNote: none is refused outright', () => {
  const groups = JSON.parse(readFileSync(RULES_FILE, 'utf8')).variant.groups;
  for (const id of ['pumpkin', 'sweet-potato', 'tomato', 'cucumber', 'eggplant-fresh', 'zucchini', 'potato-white', 'potato-red', 'carrot', 'melon', 'pear', 'spinach', 'broccoli', 'cauliflower']) {
    const ids = Object.keys(groups[id]).filter((k) => !k.startsWith('_'));
    assert.deepEqual([...groups[id]._otherKindNote].sort(), [...ids].sort(), id);
  }
  // still held (17.12): apple-red waits on Naor, garlic on pipeline's test
  for (const id of ['apple-red', 'garlic']) assert.equal(groups[id], undefined, id);
});

// 17.12.2026 (backend, QA recheck 37): "שקיל" is "sold by weight", not "loose" - rules.json formOfSale._doc_1712_weighed.
test('a weighed packed bag named "שקיל" is packed: the loose card and it differ in form of sale', () => {
  const packed = weighed('pumpkin', 'דלעת ארוזה שקיל');
  const loose = weighed('pumpkin', 'דלעת');
  for (const [a, b] of [[loose, packed], [packed, loose]]) assert.ok((missing(a, b).caveats ?? []).includes('other-form-of-sale'), `${a.name} <- ${b.name}`);
  // a weighed name with no packed word is loose, with or without the word
  assert.deepEqual(missing(weighed('tomato-cherry', 'עגבניות שרי'), weighed('tomato-cherry', 'עגבניות שרי שקיל')).caveats ?? [], []);
});

// Main session 17.12.2026: where most names state a colour, the colour is an axis - stated against stated only.
test('two stated colours are other-kind, confirm-only; a name with no colour takes both', () => {
  const pairs = [['grapefruit', 'אשכולית אדומה', 'אשכולית לבנה'], ['kiwi', 'קיווי ירוק', 'קיווי סאן גולד'], ['pomelo', 'פומלה אדומה', 'פומלה לבנה'],
    ['pepper-green', 'פלפל ירוק בהיר', 'פלפל ירוק כהה'], ['tomato-cherry', 'עגבניות שרי צהוב', 'עגבניות שרי כתום'], ['hot-pepper', 'פלפל חריף ירוק', 'פלפל חריף אדום']];
  for (const [id, a, b] of pairs) {
    const v = missing(weighed(id, a), weighed(id, b));
    assert.deepEqual([v.ok, v.caveats, v.confirmOnly], [true, ['other-kind'], true], `${a} <- ${b}`);
  }
  const plain = [['grapefruit', 'אשכולית', 'אשכולית לבנה'], ['grapefruit', 'אשכולית אדומה', 'אשכולית'], ['kiwi', 'קיווי', 'קיווי ירוק'],
    ['tomato-cherry', 'עגבניות שרי', 'עגבניות שרי צהוב'], ['tomato-cherry', 'עגבניות שרי לובלו', 'עגבניות שרי ליקופן'], ['grapefruit', 'אשכולית אדומה', 'אשכולית אדומה ישראל']];
  for (const [id, a, b] of plain) assert.deepEqual(missing(weighed(id, a), weighed(id, b)).caveats ?? [], [], `${a} <- ${b}`);
});

test('baby spinach, mini and baladi okra, the Sagiv plum are kinds (main session 17.12.2026)', () => {
  for (const [id, a, b] of [['spinach', 'תרד עלים', 'תרד בייבי'], ['okra', 'במיה', 'במיה בלדי'], ['plum-black', 'שזיף שחור', 'שזיף שגיב']]) {
    const v = missing(weighed(id, a), weighed(id, b));
    assert.deepEqual([v.ok, v.caveats, v.confirmOnly], [true, ['other-kind'], true], `${a} <- ${b}`);
  }
});
