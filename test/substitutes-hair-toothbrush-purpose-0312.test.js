import test from 'node:test';
import assert from 'node:assert/strict';
import { compatible, variantSignature, rules } from '../src/pricing/substituteRules.js';

/**
 * 3.12.2026 (Naor: "כן, להמשיך") - after oral care, the stated purpose is the kind in shampoo and hair conditioner too,
 * and the bristle hardness of a toothbrush is an axis. One vocabulary for shampoo and conditioner (oily, dry-hair,
 * normal, damaged, volume, colored, curly, straightened, blond). An ingredient (keratin, argan, castor oil) and a line
 * name ("Hydra", "קולור") state no purpose. "Normal hair" and "all hair types" are the plain bottle, like a name that
 * states nothing. Names are the chains' own.
 */
const r = rules();
const kind = (name, conceptId) => variantSignature(name, r, conceptId).find((w) => w.startsWith('kind:'))?.slice(5) ?? null;
const item = (conceptId, name, size) => ({ name, conceptId, category: 'ניקיון וטואלטיקה', isWeighted: false, size });
const bottle = (conceptId, name) => item(conceptId, name, { value: 700, unit: 'ml', count: 1 });
const brush = (name) => item('toothbrush', name, { value: 1, unit: 'unit', count: 1 });
const offer = (product, candidate, purpose = 'missing') => compatible({ product, candidate, requireSize: false, purpose });

test('shampoo: the stated purpose is the kind; an ingredient or a line name is none', () => {
  for (const [name, k] of [
    ['שמפו למניעת קשקשים הנוסחה הקלאסית', 'anti-dandruff'],
    ['סרקל שמפו לילדים 1 ליטר', 'kids'],
    ['סופטקר שמפו אל דמע לתינוק 1 ליטר', 'kids'],
    ['קמיל בלו שמפו לתינוק סנסיטיב אל דמע ד"ר פישר 1 ליטר', 'kids'],
    ['שמפו לשיער לגבר פנינה רוזנבלום 750 מ"ל', 'men'],
    ['פרמייר שמפו לשיער פגום', 'damaged'],
    ['דאב שמפו שיקום אינטנסיבי 400 מל', 'damaged'],
    ['שמפו פנטן שמן מרוקאי משקם 600 מ"ל', 'damaged'],
    ['פנטן שמפו לחות מוגברת 800 מ"ל', 'dry-hair'],
    ['שמפו עם קרטין לשיער רגיל עד יבש', 'dry-hair'],
    ['שמפו לקרקפת רגישה', 'sensitive'],
    ['שמפו להענקת נפח 275 מ"ל', 'volume'],
    ['שמפו לשיער דק 250 מ"ל', 'volume'],
    ['שמפו לשיער דליל 750 מ"ל', 'hair-loss'],
    ['סיינס שמפו להעצמת הצ', 'colored'],
    // the kinds of before keep their place in the order
    ['שמפו לשורשים וקרקפת שמנים היידרה פיור אלביב 500 מ"ל', 'oily'],
    ['פרל שמפו לשיער מוחלק500מ', 'straightened'],
    // an oil is an ingredient, not oily hair; so are keratin and argan; a line name states nothing
    ['שמפו לשיער שמן ארגן', null],
    ['שמפו פינוק שמן מרוקאי 700 מל', null],
    ['שמפו טיפולי קרטין 1ליטר', null],
    ['אלביב שמפו Hydra Hyaluronic', null],
    ['שמפו פנטן קלאסי 1 לי', null],
    ['שמפו 750 מ"ל', null],
    // normal hair / all hair types is the plain bottle
    ['פינוק שמפו שיער רגיל 700 מל-חדש', null],
    ['בוטני שמפו לכל סוגי השיער 1 ליטר', null],
  ]) assert.equal(kind(name, 'shampoo'), k, name);
});

test('conditioner: the same vocabulary as shampoo', () => {
  for (const [name, k] of [
    ['מרכך לשיער יבש ופגום 700', 'dry-hair'],
    ['פנטן מרכך לחות מוגברת 400 מ"ל', 'dry-hair'],
    ['מרכך לשיער רגיל-יבש 750', 'dry-hair'],
    ['מרכך לשיער רגיל-שמן בוטני 500 מ"ל', 'oily'],
    ['מרכך לשיער שמנוני ארגן', 'oily'],
    ['מרכך לשיער רגיל 700', null],
    ['מרכך לכל סוגי השיער JOY', null],
    ['מרכך לשיקום השיער 275 מל', 'damaged'],
    ['מרכך משקם לאחר החלקה ד"ר פישר 400 מ"ל', 'straightened'],
    ['מרכך לשיער מוחלק 750מל', 'straightened'],
    ['מרכך ד"ר פישר בלונד 400 מ"ל', 'blond'],
    ['מרכך לשיער בהיר סרקל 1 ליטר', 'blond'],
    ['מרכך משקם סילבר 275 מ"ל', 'silver'],
    ['בלוקס מרכך שיער נפח', 'volume'],
    ['מרכך להעצמת הצבע למר', 'colored'],
    ['מרכך לסירוק קל KIDS 700', 'baby'],
    // Moroccan oil is not oily hair; keratin is an ingredient
    ['מרכך לשיער שמן מרוקאי פינוק 700 מ"ל', null],
    ['מרכך קרטין 400 מ"ל סרה', null],
    ['מרכך לשיער 700 מ"ל', null],
  ]) assert.equal(kind(name, 'conditioner-hair'), k, name);
});

test('hair: another stated purpose is refused; normal hair and a silent bottle are the same plain product', () => {
  for (const c of ['shampoo', 'conditioner-hair']) {
    const w = c === 'shampoo' ? 'שמפו' : 'מרכך';
    const dry = bottle(c, `${w} לשיער יבש 700 מ"ל`), normal = bottle(c, `${w} לשיער רגיל 700 מ"ל`), repair = bottle(c, `${w} משקם 700 מ"ל`), silent = bottle(c, `${w} 700 מ"ל`);
    // (6.12.2026, Naor ruling 5: in shampoo and conditioner another stated purpose - or one side stating none - is the
    // caveat other-purpose, confirm-only; toothpaste keeps it hard)
    const purpose = (v) => [v.ok, v.caveats, v.confirmOnly];
    assert.deepEqual(purpose(offer(dry, normal)), [true, ['other-purpose'], true], c);
    assert.deepEqual(purpose(offer(repair, dry)), [true, ['other-purpose'], true], c);
    assert.equal(offer(normal, silent).ok, true, c);
    assert.equal(offer(silent, normal).ok, true, c);
    assert.deepEqual(purpose(offer(repair, silent)), [true, ['other-purpose'], true], `${c}: a stated purpose takes a silent bottle, confirm-only`);
    assert.equal(offer(dry, bottle(c, `${w} לחות מוגברת 700 מ"ל`)).ok, true, `${c}: moisture is for dry hair`);
    assert.deepEqual(purpose(offer(silent, dry)), [true, ['other-purpose'], true], c);
  }
});

test('toothbrush: bristle hardness is an axis - a stated other hardness is refused, a silent brush is unknown', () => {
  const soft = brush('מברשת שיניים קולגייט זיג זג סופט'), softHe = brush('מברשת שיניים 360 סיבים רכים'), gums = brush('מברשת שיניים עדינה לחניכיים רגישות');
  const medium = brush('מברשת שיניים טריפל אקשן ברכות בינונית'), mediumEn = brush('מברשת שיניים פרו קלין מדיום אורל בי'), hard = brush('מברשת שיניים קשיחה'), silent = brush('מברשת שיניים קולגייט');
  assert.equal(offer(soft, softHe).ok, true);
  assert.equal(offer(soft, gums).ok, true, 'a sensitive / gum brush is a soft one');
  assert.equal(offer(medium, mediumEn).ok, true, '"ברכות בינונית" is medium, not soft');
  for (const [a, b] of [[soft, medium], [medium, soft], [gums, hard], [hard, softHe]]) assert.notEqual(offer(a, b).ok, true, `${a.name} / ${b.name}`);
  assert.equal(offer(silent, soft).ok, true, 'unknown passes on the shopper\'s side');
  assert.equal(offer(soft, silent).ok, true, 'and on the candidate\'s side');
  // kids: a baby brush and a flashing brush are kids' brushes
  for (const name of ['סט מברשות שינים רכות לתינוק', 'מברשת שיניים מהבהבת']) assert.equal(kind(name, 'toothbrush'), 'kids', name);
  assert.equal(kind('מברשת שיניים מבוגרים', 'toothbrush'), null);
});
