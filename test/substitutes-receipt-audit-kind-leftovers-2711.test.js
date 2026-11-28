import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { findSubstitute, findSubstitutes } from '../src/pricing/substitutes.js';
import { compatible, dietSignature, variantSignature, sameBrandOtherScript, soundAlike, rules } from '../src/pricing/substituteRules.js';

/**
 * 27.11.2026 - receipt audit, phase 2 (step r2-en-kind-leftovers). Kind and diet leftovers no ruling decides:
 *
 *  1. Sprite Zero (findings 749-753). The shopper's "ספרייט לימון- ליים דל קלוריות 1.5 ליטר" got a 500 ml diet
 *     7Up, or a lemon-mint Zero as "another flavour", at five chains that sell Sprite Zero 1.5 L as
 *     "ספרייט זירו 1.5 ליטר". Two reasons: lemon-lime is soda-lemon-lime's own taste (variant.exempt), and the
 *     chain files the same maker under "Sprite" where the shopper's is "ספרייט" (ruling 6 ranked it with every
 *     other brand: sameBrandOtherScript). The diet groups still keep a Zero from the sugared Sprite.
 *  2. Cheetos Puffs against Crunch (finding 260): a form, read on a `variant.axes` axis of corn-snack-other.
 * Every name below is a real chain or catalogue name.
 */
const r = rules();
const ml = (value) => ({ value, unit: 'ml', count: 1 });
const g = (value) => ({ value, unit: 'g', count: 1 });
const soda = (id, name, brand, size, basePrice) => ({ id, gtin: id, name, brand, conceptId: 'soda-lemon-lime', category: 'משקאות', isWeighted: false, size, basePrice, aliases: [] });
const SHOPPER = soda('7290110115838', 'ספרייט לימון- ליים דל קלוריות 1.5 ליטר', 'ספרייט', ml(1500), 8.3);
const ZERO = soda('7290110115272', 'ספרייט זירו 1.5 ליטר', 'Sprite', ml(1500), 8.3);
const SCHWEPPES_ZERO = soda('7290119770731', 'שוופס למון ליים זירו 1.5 ל', 'שוופס', ml(1500), 5.9);
const SEVEN_UP_DIET = soda('7290010237586', 'גזוז בטעם לימון ליים דיאט סבן אפ 500 בקבוק', '7 אפ', ml(500), 4.5);
const SPRITE = soda('7290110115265', 'ספרייט 1.5 ליטר', 'ספרייט', ml(1500), 8.3);
const LEMON_MINT = soda('7290110117689', 'ספרייט זירו בטעם לימון נענע 1.5 ליטר', 'ספרייט', ml(1500), 8.3);
const missing = (product, candidate) => compatible({ product, candidate, requireSize: true, purpose: 'missing' });

test('soda-lemon-lime: lemon-lime is the concept\'s own taste, so a Zero that does not write it is the same flavour', () => {
  assert.deepEqual(variantSignature(SHOPPER.name, r, 'soda-lemon-lime'), []);
  assert.deepEqual(variantSignature('שוופס למון ליים זירו 1.5 ל', r, 'soda-lemon-lime'), []);
  assert.deepEqual(variantSignature('ספרייט LIME קלאסי 350 מ"ל', r, 'soda-lemon-lime'), []);
  assert.deepEqual(missing(SHOPPER, ZERO), { ok: true });
  // lemon-mint and pink lemonade are flavours of their own
  assert.deepEqual(variantSignature(LEMON_MINT.name, r, 'soda-lemon-lime'), ['נענע']);
  assert.deepEqual(missing(SHOPPER, LEMON_MINT).caveats, ['other-flavour']);
  assert.ok(variantSignature('סבן אפ משקה מוגז לימונדה ורודה ל.ס 330 מ', r, 'soda-lemon-lime').length > 0);
  // the words are still flavours in other concepts
  assert.ok(variantSignature('מים בטעם לימון 1.5 ליטר', r, 'flavoured-water').length > 0);
});

test('soda-lemon-lime: the diet groups still keep a Zero from the sugared soda, both ways', () => {
  assert.deepEqual(dietSignature(SHOPPER.name, r, 'soda-lemon-lime'), ['sugar-free']);
  assert.deepEqual(dietSignature('ספרייט ZERO 1.5 ל', r, 'soda-lemon-lime'), ['sugar-free']);
  assert.deepEqual(missing(SHOPPER, SPRITE), { ok: false, reason: 'diet' });
  assert.deepEqual(missing(SPRITE, ZERO), { ok: false, reason: 'diet' });
});

test('sameBrandOtherScript: one brand in Latin and in Hebrew letters, read from the other side\'s names', () => {
  assert.equal(sameBrandOtherScript('ספרייט', [SHOPPER.name], 'Sprite', [ZERO.name]), true);
  assert.equal(sameBrandOtherScript('Coca-Cola', ['קוקה קולה 1 ליטר'], 'קוקה קולה', ['קוקה קולה 2 ליטר']), true, 'the Hebrew brand in the Latin side\'s name');
  assert.equal(sameBrandOtherScript('ספרייט', [SHOPPER.name], 'RC', ['אר.סי קולה 1.5 ליטר']), false, 'another brand names nothing');
  // two Hebrew brands are never joined: a brand field that is a product word is in every name of its shelf
  assert.equal(sameBrandOtherScript('יוחננוף', ['אל סבון משאבה יוחננו'], 'אל סבון', ['אל סבון היגייני לניקוי מועשר בתמצית לבנדר']), false);
  assert.equal(sameBrandOtherScript(null, ['ספרייט זירו'], 'Sprite', ['ספרייט זירו']), false, 'no brand, no maker');
  assert.equal(sameBrandOtherScript('ספרייט', ['ספרייט זירו'], 'Sp', ['Sp zero 330']), false, 'a brand under three letters names nothing');
});

test('sameBrandOtherScript: a Hebrew brand field that is a product word joins no Latin brand (review 27.11)', () => {
  // the shelf word is in the Latin side's names, but it is not that brand in Hebrew letters
  assert.equal(sameBrandOtherScript('AXE', ['דאו אקס ספריי גוף לגבר גולד 150 מ"ל'], 'דאו', ['גרניה דאו ספרי מגנזיום אולטרה יבש']), false, 'deodorant');
  assert.equal(sameBrandOtherScript('Nivea', ['ניוואה דאודורנט רול און דריי אימפקט לגבר'], 'דאו', ['דאב דאודורנט סטיק בניחוח אגס ואלוורה']), false);
  assert.equal(sameBrandOtherScript('Oylum', ['ביסקוויט פתי בר 400'], 'פתי בר', ['ביסקוויט פתי בר 500 גר']), false, 'petit-beurre');
  assert.equal(sameBrandOtherScript('Haribo', ['הריבו סוכריות גומי דובונים 70 גרם'], 'דובונים', ['סוכריות גומי דובונים 150']), false, 'gummy bears');
  // the same maker in two alphabets still joins
  assert.equal(sameBrandOtherScript('Nivea', ['ניוואה דאודורנט רול און דריי אימפקט לגבר'], 'ניוואה', ['דאו ניוואה ספריי לגבר דיפ ביט 150 מ"ל']), true);
  assert.equal(sameBrandOtherScript('Haribo', ['הריבו סוכריות גומי דובונים 70 גרם'], 'הריבו', ['הריבו גולדברן 100 גרם']), true);
});

test('soundAlike: the consonants of a Latin brand as Hebrew writes them', () => {
  for (const [latin, hebrew] of [['Sprite', 'ספרייט'], ['Coca-Cola', 'קוקה קולה'], ['Oreo', 'אוראו'], ['Nivea', 'ניוואה'], ['Lindt Lindor', 'לינדור'], ['Garnier', 'גרנייה'], ['Schick', 'שיק'], ['Jacobs', "ג'ייקובס"]]) {
    assert.equal(soundAlike(latin, hebrew), true, `${latin} / ${hebrew}`);
  }
  for (const [latin, hebrew] of [['AXE', 'דאו'], ['ROSHEN', 'גלי'], ['Santa Bremor', 'אסקימו'], ['Terra Mia', 'שמיר'], ['WIN', "קראנצ'"], ['TNX', "טאצ'"], ['BEIERSDORF', 'ניוואה']]) {
    assert.equal(soundAlike(latin, hebrew), false, `${latin} / ${hebrew}`);
  }
});

const item = (p, price) => ({ storeItemId: `C_${p.id}`, gtin: p.gtin, code: p.gtin, name: p.name, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [] });
const ask = (...stock) => {
  const mapping = new MappingEngine({ products: [SHOPPER, ...stock.map(([p]) => p)], catalogs: { ramilevy: { items: stock.map(([p, price]) => item(p, price)) } }, strictGtin: true });
  return { product: SHOPPER, qty: 1, chainId: 'ramilevy', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: 8.3 };
};

test('finding 749: the same maker\'s Zero 1.5 L stands in, caveat-free, before a cheaper Zero of another maker', () => {
  const args = ask([ZERO, 8.3], [SCHWEPPES_ZERO, 5.9], [SEVEN_UP_DIET, 4.5], [SPRITE, 8.3], [LEMON_MINT, 8.3]);
  const best = findSubstitute(args);
  assert.equal(best.product.id, ZERO.id);
  assert.equal(best.caveats, undefined);
  const list = findSubstitutes(args).map((e) => e.product.id);
  assert.equal(list[0], ZERO.id);
  assert.ok(list.includes(SCHWEPPES_ZERO.id), 'another brand of the same kind, flavour and size class stays listed (ruling 6)');
  assert.ok(!list.includes(SPRITE.id), 'never the sugared Sprite');
  assert.ok(!list.includes(LEMON_MINT.id), 'lemon-mint is another flavour: not a list member');
});

test('finding 749: without the same maker, the cheaper diet lemon-lime of another brand leads; never the sugared soda', () => {
  const args = ask([SCHWEPPES_ZERO, 5.9], [SPRITE, 8.3], [SEVEN_UP_DIET, 4.5]);
  assert.equal(findSubstitute(args).product.id, SCHWEPPES_ZERO.id);
  assert.ok(!findSubstitutes(args).some((e) => e.product.id === SPRITE.id));
});

const snack = (name, brand, size) => ({ name, brand, conceptId: 'corn-snack-other', category: 'חטיפים', isWeighted: false, size });
const CRUNCH_CHEESE = snack("צ'יטוס קראנצ' גבינה 70 גר", "צ'יטוס", g(70));

test('corn-snack-other: Puffs and Crunch are two forms; the same brand and flavour in the other form is not offered', () => {
  assert.deepEqual(missing(CRUNCH_CHEESE, snack("צ'יטוס בטעם גבינה PUFFS 55 גרם", "צ'יטוס", g(55))), { ok: false, reason: 'variant' });
  assert.deepEqual(missing(CRUNCH_CHEESE, snack('מארז חטיפי צ\'יטוס פאפס בטעם גבינה - 10 יחידות', "צ'יטוס", g(70))), { ok: false, reason: 'variant' });
  // the same form of another flavour is still the last-resort softening of the same brand
  assert.deepEqual(missing(CRUNCH_CHEESE, snack("חטיף צ'יטוס קראנצ'י בטעם שמנת ובצל - פרווה", "צ'יטוס", g(70))).caveats, ['other-flavour']);
  assert.deepEqual(missing(CRUNCH_CHEESE, snack('ציטוס קראנצ גבינה 65ג', "צ'יטוס", g(65))), { ok: true });
});

test('corn-snack-other: the form is an axis - unknown passes on the shopper\'s side only', () => {
  // a candidate that states no form is unknown and refused for a line that states one
  assert.deepEqual(missing(CRUNCH_CHEESE, snack('חטיף תירס בטעם גבינה 80 גר צ`יטוס', "צ'יטוס", g(80))), { ok: false, reason: 'variant' });
  // a line that states none accepts either form
  const plain = snack('חטיף תירס בטעם גבינה 80 גר צ`יטוס', "צ'יטוס", g(80));
  assert.equal(missing(plain, snack("צ'יטוס puffs בטעם גבינה 160 גרם", "צ'יטוס", g(160))).ok, true);
  // Krancheros is a brand, not the form: the whole word only
  assert.deepEqual(variantSignature('קראנצוס ברביקיו 55 גרם', r, 'corn-snack-other'), ['ברביקיו']);
});
