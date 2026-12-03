import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts, assignConcept, matchingConcepts } from '../src/catalog/concepts.js';
import { conceptVote, yieldToStatedKind } from '../scripts/build-products.mjs';
import { compatible, variantSignature, rules } from '../src/pricing/substituteRules.js';

/**
 * 3.12.2026 - two classes from the backend's size-band sample, as whole-family rounds.
 * Laundry: a stain remover or wash additive (Vanish) is not a washing powder or gel, whatever one chain calls it
 * ("אבקת כביסה וניש"); a washing-machine cleaner / limescale preventer (Calgon) is its own concept; inside the gel
 * shelf a delicate-wash liquid and a gel with softener are kinds; a stain remover states how it is used (pre-treatment
 * spray / additive powder / gel). Pizza: the topping is a flavour word of the ready pizza, a mini pizza is a kind, and
 * a thing FOR pizza (cheese, spice, cutter, net) is not a pizza. Names are the chains' own.
 */
const concepts = loadConcepts();
const r = rules();
const is = (name, id) => assert.equal(assignConcept(name, concepts), id, `${name} -> ${id}`);
const isNot = (name, id) => assert.ok(!matchingConcepts(name, concepts).some((c) => c.id === id), `${name} is not ${id}`);
const vote = (...names) => {
  const v = conceptVote(names.map((name) => ({ name, brand: null })), concepts);
  return v.winner ? yieldToStatedKind(v.winner, v.stated, concepts, v.against) : null;
};
const kind = (name, conceptId) => variantSignature(name, r, conceptId).find((w) => w.startsWith('kind:'))?.slice(5) ?? null;
const item = (conceptId, name, category = 'ניקיון וטואלטיקה') => ({ name, conceptId, category, isWeighted: false, size: { value: 400, unit: 'g', count: 1 } });
const offer = (conceptId, a, b, purpose = 'missing', category) => compatible({ product: item(conceptId, a, category), candidate: item(conceptId, b, category), requireSize: false, purpose });

test('stain remover: an additive or a stain-removing powder is a stain remover even when one chain names it a washing powder', () => {
  for (const name of ['וניש תוסף כביסה רב תכליתי לכביסה צבעונית', "אוקסיג'ן תוסף להסרת כתמים קשים מכביסה לבנה", 'אבקת וניש מסיר כתמים', 'TNX מסיר כתמים 500 מ"ל']) is(name, 'stain-remover');
  assert.equal(vote('וניש אבקה לכביסה לבנה', 'וניש תוסף כביסה אבקה לבנה', 'וניש אבקה מסיר כתמים לבן'), 'stain-remover');
  assert.equal(vote("וניש ג'ל כביסה", "וניש ג'ל מסיר כתמים לכביסה לבנה"), 'stain-remover');
  // real detergents stay
  is('אריאל אבקת כביסה שושן צחור 4.5 קג', 'laundry-detergent-powder');
  is("פרסיל ג'ל כביסה 2.5 ליטר", 'laundry-detergent-liquid');
  assert.equal(vote('אריאל אבקת כביסה שושן צחור 4.5 קג', 'אבקת כביסה אריאל 4.5'), 'laundry-detergent-powder');
});

test('washing-machine cleaner and limescale preventer: its own concept, not a detergent', () => {
  for (const name of ['קלגון אבקה למניעת אבנית 1 ק"ג', 'דורגול לניקוי מכונת כביסה 500 מל', 'גל לשמירה על חיי מכונת הכביסה קלגון']) is(name, 'washing-machine-cleaner');
  for (const name of ['מלח למדיח כלים מונע אבנית', 'מסיר אבנית לקומקום']) isNot(name, 'washing-machine-cleaner');
  assert.equal(kind('קלגון אבקה למניעת אבנית 1 ק"ג', 'washing-machine-cleaner'), 'anti-scale');
  assert.equal(kind('דורגול לניקוי מכונת כביסה 500 מל', 'washing-machine-cleaner'), 'cleaner');
});

test('laundry gel: delicate wash and gel-with-softener are kinds; a softener scent is not', () => {
  for (const [name, k] of [
    ["ג'ל כביסה+מרכך 2 ליטר TNX No.04", 'with-softener'],
    ["סוד 5 ב-1 ג'ל ומרכך כביסה בניחוח Soft Blossom", 'with-softener'],
    ['בדין שמפו לכביסה עדינה 2 ליטר', 'delicate'],
    ['גל כביסה הפי מיוחד לכביסה ביד צמר ומשי', 'delicate'],
    ["ג'ל כביסה מרוכז פי 2 בניחוח מרכך soft silk", null],
    ["ג'ל כביסה ירוק 5לי רמילוי", null],
  ]) assert.equal(kind(name, 'laundry-detergent-liquid'), k, name);
  assert.equal(offer('laundry-detergent-liquid', "ג'ל כביסה ירוק 5לי רמילוי", "ג'ל כביסה+מרכך 2 ליטר TNX No.04").ok, false);
  assert.equal(offer('laundry-detergent-liquid', "ג'ל כביסה ירוק 5לי רמילוי", 'נוזל לכביסה עדינה פרפקט 1 ליטר').ok, false);
});

test('stain remover form: a stated pre-treatment spray and a stated additive do not replace each other; a silent name passes', () => {
  const additive = 'וניש תוסף כביסה רב תכליתי לכביסה צבעונית';
  assert.equal(offer('stain-remover', additive, 'וניש קליה ספריי להסרת כתמים 750 מ"ל').ok, false);
  assert.equal(offer('stain-remover', additive, 'סנו אוקסינ\'ן אבקה להסרת כתמים קשים 1.4 ק"ג').ok, true);
  assert.equal(offer('stain-remover', 'TNX מסיר כתמים 500 מ"ל', 'תרסיס מסיר כתמים750מ XPO').ok, true);
});

test('pizza: a thing for pizza is not a pizza', () => {
  for (const name of ['גלגלת פיצה', 'חותך פיצה נירוסטה', 'רשת לפיצה 30 סמ', 'תערובת לפיצה 320 גרם']) isNot(name, 'frozen-pizza-ready');
  is('מוצרלה מגורדת לפיצה 500 גרם', 'mozzarella');
  for (const name of ['פיצה משפחתית עם גבינת מוצרלה וגאודה', 'פיצת השף מאיטליה פסטו ועגבניות 256 גרם', 'מיני פיצה מרגריטה 290 גרם']) is(name, 'frozen-pizza-ready');
});

test('pizza: the topping is a flavour word and a mini pizza is a kind', () => {
  const sig = (name) => variantSignature(name, r, 'frozen-pizza-ready');
  assert.deepEqual(sig('פיצה משפחתית עם גבינת מוצרלה וגאודה'), []);
  assert.ok(sig('פיצת השף מאיטליה פסטו ועגבניות 256 גרם').includes('פסטו'));
  assert.equal(kind('מיני פיצה מרגריטה 290 גרם', 'frozen-pizza-ready'), 'mini');
  const cat = 'מאפים ולחם';
  for (const purpose of ['missing', 'cheaper']) {
    assert.equal(offer('frozen-pizza-ready', 'פיצת השף מאיטליה פסטו ועגבניות 256 גרם', 'פיצה משפחתית עם גבינת מוצרלה וגאודה', purpose, cat).ok, false);
  }
  assert.equal(offer('frozen-pizza-ready', 'פיצה מרגריטה 320 גרם', 'מיני פיצה מרגריטה 290 גרם', 'missing', cat).ok, false);
  assert.equal(offer('frozen-pizza-ready', 'פיצה מרגריטה 320 גרם', 'פיצה איטלקית דקה 320 גרם', 'missing', cat).ok, true);
});
