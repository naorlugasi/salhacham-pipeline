import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts, assignConcept, matchingConcepts, typeWords } from '../src/catalog/concepts.js';
import { normalizeText } from '../src/catalog/matching.js';
import { conceptVote, yieldToStatedKind, projectProduct, namesForAnimal } from '../scripts/build-products.mjs';
import { conceptAssignment } from '../src/catalog/conceptAssignments.js';
import { categorize } from '../src/catalog/categorize.js';

/**
 * 27.11.2026 - receipt audit round 5, step r5-tr-nonfood-membership (findings 197, 425, 432, 727, 921, 866, 881, 570, 1241).
 * Every name is a real chain name of the 19.11 publish; each fix carries the capture and the near-miss that must stay.
 */
const concepts = loadConcepts();
const is = (name, id) => assert.equal(assignConcept(name, concepts), id, `${name} -> ${id}`);
const isNot = (name, id) => assert.ok(!matchingConcepts(name, concepts).some((c) => c.id === id), `${name} is not ${id}`);
const vote = (...names) => {
  const v = conceptVote(names.map((name) => ({ name, brand: null })), concepts);
  return v.winner ? yieldToStatedKind(v.winner, v.stated, concepts, v.against) : null;
};

test('baby-wipes: the product-level veto - one chain names the barcode a tissue, three chains misname it wipes', () => {
  // 7290000191546 (Lily coloured tissue): ramilevy says "טישו", the baby-wipes `none` word, in a name with no "מגבוני"
  assert.equal(vote('מגבונים שלישיה צבעוני', 'טישו צבעוני שלשיות 3*100 יחידות', 'מגבוני לילי צבעוני 3*90י', 'מגבוני צבעוני שלישייה לילי'), 'facial-tissue');
  // the same names without the tissue name stay wipes
  assert.equal(vote('מגבונים שלישיה צבעוני', 'מגבוני לילי צבעוני 3*90י', 'מגבוני צבעוני שלישייה לילי'), 'baby-wipes');
  // quick cleaning wipes: one chain says "ניקוי" and reads as a cleaning wipe
  assert.equal(vote('קוויק מגבוני ניקוי שלישייה', 'מגבונים לנ.כללי בריח לימון קוויק 3*50 יח', 'קוויק ניקוי וחיטוי'), 'cleaning-wipes');
  // a name that reads as NOTHING vetoes nothing: baby face wipes keep their concept although one chain's "לפנים" is a none word
  assert.equal(vote('מגבוני פנים לתינוק קמיל בלו סנסיטיב', 'מגבונים to go לפנים'), 'baby-wipes');
  // real baby wipes
  for (const name of ['מגבונים לחים לתינוק 72 יח', 'מגבוני תינוקות פרש וואנס 3*72']) is(name, 'baby-wipes');
});

test('baby-wipes: eye-care wipes are not baby wipes', () => {
  for (const name of ['מגבוני פורטה CARE EYE 40', 'Eye-care Extra מגבונים']) isNot(name, 'baby-wipes');
});

test('noneAnyName: only the concepts that declare it are vetoed by a name that does not name them', () => {
  // 3.12.2026: the washing powder and gel join - a barcode one chain names a stain remover or a wash additive (Vanish) is not a detergent
  assert.deepEqual(concepts.filter((c) => c.noneAnyName).map((c) => c.id).sort(), ['baby-wipes', 'laundry-detergent-liquid', 'laundry-detergent-powder']);
  // M&M candy is "chocolate" in some chains' names; the veto is opt-in, so a none word in one name never moves it
  assert.equal(vote("סוכריות אם אנד אמס M&M מיני'ס שוקולד חלב", 'סוכריות ממ&ס מיניס ש', 'M&M Minis שוקולד 135 גרם', 'אמ אנד אמ מיניס 135 גר', 'שוקולד מיניס 135 גר M&M', 'אם אנד אמס מיניס 135'), 'candy-mm');
});

test('disposable-plates: a set with no word of disposability is not a disposable plate; plastic, carton and fancy single-sized plates stay', () => {
  for (const name of ['סט 16צלחות פלטינה זהב', 'סט צלחות bella faenza 18', 'סט צלחות קלאסיק לבן', 'סט צלחות 20 חלקים בר', 'סט צלחות ספירלה שקוף', 'סט16צלחות נוגה8+10 בראבו', 'סט אירוח צלחות ונציה'])
    isNot(name, 'disposable-plates');
  for (const name of ['צלחות פלסטיק 100 יחי', 'צלחות חד פעמי 100 יחידות', 'צלחות קרטון חג דגם ח', 'סט צלחות מקרטון', 'סט צלחות פלסטיק 20 יח', 'WIZ צלחות מהודרות קט', '16סט צלחות מהודרות קרם', 'WIZ סט צלחות מהודרות']) is(name, 'disposable-plates');
});

test('disposable-plates: a fancy ("מהודרות") disposable set stays; a set that names no disposability still leaves', () => {
  for (const name of ['סט צלחות מהודרות 12 יחידות', '16סט צלחות מהודרות זהב']) is(name, 'disposable-plates');
  isNot('סט צלחות קלאסיק לבן', 'disposable-plates');
});

test('categorize: a plate set called "גלוס" is tableware, not make-up; a Hanukkah oil kit is a lighting kit', () => {
  assert.notEqual(categorize('16סט צלחות גלוס גרז'), 'טיפוח ויופי');
  assert.equal(categorize('ערכת חנוכה שמן זית'), 'בית וכלים');
  assert.equal(categorize('שפתון גלוס'), 'טיפוח ויופי');
});

test('disposable-bowls: a salad cup ("סלטינה") is a bowl, not a plate; a salad bowl stays out', () => {
  for (const name of ['סלטינה אמריקאית שקוף', 'צלחות סלטינה אמריקאי', 'סלטינות פלסטיק אוולי', 'סלטינות אובלי 25 יח']) is(name, 'disposable-bowls');
  assert.equal(vote('סלטינה אמרקאית 100 יח`*שקוף*', 'צלחות סלטינה אמריקאי', 'צלחות פלסטיק 5 אונז שקוף'), 'disposable-bowls');
  for (const name of ['קערת סלט חד פעמית 10 יח', 'קערות סלט גדולות']) isNot(name, 'disposable-bowls');
});

test('disposable-aluminum-trays: lids alone and muffin cups are not trays; trays sold with lids stay', () => {
  for (const name of ['מכסים לתבניות אלומינ', 'מכסה לתבנית אלומיניום', 'תבנית מאפין אישית 7 ס"מ (50 יח\') אלומיניום חגיגית']) isNot(name, 'disposable-aluminum-trays');
  for (const name of ['תבנית אלומיניום גדולה +מכסים - 8 יח\'', 'תבניות אלומיניום + מכסים 3*17.7*22.7 ס"מ - 10 במארז', 'תבניות אלומיניום עגולות בקוטר 28 ס"מ - 4 במארז']) is(name, 'disposable-aluminum-trays');
  // the two reviewed assignments that pinned a lid and a Bravo set to these concepts are gone
  assert.equal(conceptAssignment('g835811004844'), null);
  assert.equal(conceptAssignment('g611108803747'), null);
});

test('oil-olive: a Hanukkah kit is not olive oil; the lighting cups and the plain gift kit are as before', () => {
  for (const name of ['ערכת חנוכה שמן זית', 'ערכת חנוכה שמן זית נ', 'כוסיות שמן זית מוצק בד"ץ']) isNot(name, 'oil-olive');
  assert.equal(vote('כוסיות שמן זית מוצק בד"ץ', 'ערכת שלהבת מוצק', 'ערכת חנוכה שמן זית'), null);
  for (const name of ['שמן זית כתית מעולה ערכת מתנה', 'שמן זית כתית מעולה 750 מ"ל']) is(name, 'oil-olive');
});

test('soap-bar: a solid "אל סבון" bar is a bar soap, a liquid one is not', () => {
  for (const name of ['דאב אל סבון מוצק בניחוח קלאסי - מארז שישייה', 'אל סבון מוצק קלאסי', 'אלסבון מוצק 3ב1 דאב90*6ג', 'סבון מוצק קלאסי דאב']) is(name, 'soap-bar');
  assert.equal(vote('סבון מוצק קלאסי דאב', 'דאב אל סבון מוצק בניחוח קלאסי - מארז שישייה', 'שישיית סבון מוצק דאב קלאסי 540 גרם', 'אל סבון מוצק קלאסי'), 'soap-bar');
  for (const name of ['אל סבון נוזלי ורוד 1 ליטר', 'אל סבון 1 ליטר']) isNot(name, 'soap-bar');
  for (const name of ['סבון מוצק אסלה', 'סבון זית מוצק']) isNot(name, 'soap-bar');
});

test('lip-balm: a care stick ("שפתון לחות", Labello, Vaseline for the lips) is a lip balm; a coloured lipstick stays a lip stick', () => {
  for (const name of ['לבלו שפתון לחות כחול קלאסי', 'שפתון לבלו כחול', 'שפתון ליובש כחול לבלו', 'שפתון לחות וזלין אורגינל', 'שפתון לחות אוריגינל 10 ג', 'וזלין מיני לשפתיים אורגינל', 'וזלין אוריגינל לשפתיים7ג', 'שפתון לשפתיים יבשות', 'באלם לחות לשפתיים 28', 'שפתון לחות לשפתיים 2'])
    is(name, 'lip-balm');
  for (const name of ['שפתון 20', 'שפתון קרמי מאט - 503', 'צאבי שפתון לחות בגוון', 'שפתון 27 חציל סגול לוונד', 'שפתון טינט באלם 211']) is(name, 'lip-stick');
  // review 27.11: a coloured make-up stick that calls itself "לחות" carries a shade number (3 digits, or a Latin line name and a code): it stays a lip stick
  for (const name of ['גלוגלם שפתון לחות 300 יח', 'גלוגלם שפתון לחות 302 יח', 'שפתון לחות LOVESHINE 12', 'שפתון לחות LOVESHINE 202']) { is(name, 'lip-stick'); isNot(name, 'lip-balm'); }
  // a count or a weight after the care stick is not a shade
  for (const name of ['שפתון לחות לשפתיים 2', 'שפתון לחות מעניק טבעי 2 יחדות', 'לבלו שפתון לחות אורגינל 4.8 גרם', 'שפתון לחות וזלין אורגינל 10 ג']) is(name, 'lip-balm');
  // lip care with a sun factor or a word of protection is not read as a care balm (unsure -> as before: sunscreen when it says SPF, else no concept)
  for (const name of ['אולטרסול שפתון לחות והגנה מהשמש SPF50 בריח מנטה', 'אולטרסול שפתון לחות והגנה מהשמש SPF50 בגוון תות עדין', 'ניוטרוג\'ינה שפתון לחות 20 SPF חדש']) { isNot(name, 'lip-balm'); isNot(name, 'lip-stick'); is(name, 'sunscreen'); }
  assert.equal(assignConcept('לבלו סאן שפתון הגנה', concepts), null);
  isNot('וזלין קרם גוף אלוורה 400 מ"ל', 'lip-balm');
  // the brand alone, with no word of a lip product, is not read (a themed Labello with no "שפתון" stays without a concept, as before)
  for (const name of ['לבלו דיסני נסיכות בל', 'לבלו דיסני נסיכות מואנה']) assert.equal(assignConcept(name, concepts), null, name);
});

test('lip-stick and lip-balm never both accept a name', () => {
  for (const name of ['לבלו שפתון לחות כחול קלאסי', 'שפתון 20', 'שפתון לחות וזלין אורגינל', 'צאבי שפתון לחות בגוון', 'באלם לחות לשפתיים 28', 'שפתון טינט באלם 211', 'שפתון ליובש אוכמניות לבלו 48 גרם', 'וזלין מיני לשפתיים ורוד עדין', 'ליפסטיק קרמי - 901']) {
    const ids = matchingConcepts(name, concepts).map((c) => c.id).filter((id) => id === 'lip-stick' || id === 'lip-balm');
    assert.ok(ids.length <= 1, `${name} -> ${ids}`);
  }
});

const gOf = (names, brands = names.map(() => null)) => ({
  chains: new Set(names.map((_, i) => `c${i}`)), names, named: names.map((name, i) => ({ chain: `c${i}`, name, brand: brands[i] })),
  brands, prices: names.map(() => 10), weighted: 0, plFamilies: new Map(), chainFields: [], promoDescriptions: [],
});

test('pet shelf: a pet word in ANY chain\'s name puts the barcode in בעלי חיים; the manufacturer field is never read', () => {
  // 7613287070722: two chains say nothing about the animal, one says "פנסי רבולושין"; the name said to the shelf vote is another one
  const names = ['גורמה רווליישן פטה סלמון 2*57גרם', 'פנסי רבולושין פטה סלמון 114 גר'];
  assert.equal(namesForAnimal(gOf(names).named), true);
  assert.equal(projectProduct('7613287070722', gOf(names), concepts).category, 'בעלי חיים');
  assert.equal(projectProduct('7613287070722', gOf(['גורמה REVELATIONS פי']), concepts).category, 'בעלי חיים');
  // the same words for people stay on the human shelf
  assert.notEqual(projectProduct('7290000000001', gOf(['פטה סלמון מעושן 100 גר', 'פטה סלמון 100 גר']), concepts).category, 'בעלי חיים');
  // a pet manufacturer in the brand field is no word of the name: "שיפוד סלמון ודג בקלה" says nothing about an animal
  const skewer = gOf(['שיפוד סלמון ודג בקלה', 'שיפוד סלמון ודג בקלה 80 גר'], ['QINGDAO SHINEYEA PET', 'לא ידוע']);
  assert.equal(namesForAnimal(skewer.named), false);
  // (the rule is tested on a synthetic barcode: the real 7290113302389 is pinned to בעלי חיים in verified.json since 29.11,
  // finding 1241, with the published brand quoted as evidence - a pin, not a reading of the brand field by the rule)
  assert.notEqual(projectProduct('7290000000002', skewer, concepts).category, 'בעלי חיים');
});

test('the pet vocabulary names the Gourmet Revelations line', () => {
  const { _pet } = typeWords();
  for (const name of ['גורמה רווליישן פטה עוף 2*57גרם', 'גורמה REVELATIONS פי', 'פנסי רבולושין פטה סלמון 114 גר']) assert.ok(_pet.test(normalizeText(name)), name);
  assert.ok(!_pet.test(normalizeText('פטה סלמון גורמה 100 גרם')));
});
