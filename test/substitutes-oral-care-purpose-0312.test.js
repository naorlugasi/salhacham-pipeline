import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compatible, variantSignature, rules, RULES_FILE } from '../src/pricing/substituteRules.js';

/**
 * 3.12.2026 - oral care: the purpose a name states is the kind. The cheaper-offers list paired "Parodontax gum care
 * mint" with "Sensodyne mint" - same flavour, another purpose - because toothpaste read only kids / sensitive /
 * whitening. variant.groups.toothpaste and .mouthwash now read every purpose the shelves state (first match wins,
 * in the order of the file); a name that states none is the plain paste. The brand never states the purpose
 * ("סנסודיין" is not sensitive, "פרודונטקס" is not gums). Names are the chains' own, from the 3.12 catalogs.
 */
const r = rules();
const raw = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
const kind = (name, conceptId = 'toothpaste') => variantSignature(name, r, conceptId).find((w) => w.startsWith('kind:'))?.slice(5) ?? null;
const paste = (name, more = {}) => ({ name, conceptId: 'toothpaste', category: 'ניקיון וטואלטיקה', isWeighted: false, size: { value: 75, unit: 'ml', count: 1 }, ...more });
const offer = (product, candidate, purpose = 'missing') => compatible({ product, candidate, requireSize: false, purpose });

test('toothpaste: every stated purpose is a kind, and the brand states none', () => {
  for (const [name, k] of [
    ['משחת שיניים פרודונטקס חיזוק והגנה לחניכיים מנטה מרענן', 'gums'],
    ['מרידול משחת שיניים לבעיות חניכיים 75 מ"ל', 'gums'],
    ['מרידול משחת שיניים פרודונט אקספרט 75 מ"ל מארז זוג', 'gums'],
    ['GINGILACERמשחת שיניים75מ', 'gums'],
    ['משחת שיניים לחניכיים רגישות', 'sensitive-gums'],
    ['משחת שיניים סנסודיין רגישות וחניכיים', 'sensitive-gums'],
    ['משחת שיניים אלמקס סנסיטיב 75 מ"ל', 'sensitive'],
    ['מארז קולגייט סנסטיב פרו ריליף אינמאל', 'sensitive'],
    ['משחת שיניים סנסודיין רפיד רליף הלבנה', 'sensitive'],
    ['מרידול משחת שיניים להגנה על החניכיים + הלבנה עדינה', 'gums'],
    ['משחת שיניים פרודונטקס מלבינה 75 מ"ל', 'whitening'],
    ['משחת שיניים קולגייט טוטל אנטי טרטר 75 מ"ל', 'tartar'],
    ['משחת שיניים סנסודיין למניעת אבנית 75 מ"ל', 'tartar'],
    ['משחת שיניים פרודונטקס ללא פלאוריד 75מל', 'fluoride-free'],
    ['הימלאיה משחת שיניים איור-ודית עם פלואוריד טבעי', 'herbal'],
    ['קולגייט משחת שיניים הגנה מקסימלית מפני עששת', 'cavity'],
    ['אלמקס משחת שיניים להגנה מעששת', 'cavity'],
    ['סנסודיין משחת שיניים לשיקום והגנה 75 מ"ל', 'repair'],
    ['משחת שיניים קולגייט טוטל פחם 75 מ"ל', 'charcoal'],
    ['אורביטול משחת שיניים ORTO CARE', 'ortho'],
    ['משחת שיניים מלחית 75', 'salt'],
    ['משחת שיניים קולגייט טוטאל אוריגינל - מארז שלישיה', 'total'],
    ['משחת שיניים סנסודיין הגנה מלאה פלוס', 'total'],
    ['משחת שיניים לשיני חלב 0-5 אקווה פרש 50 ג', 'kids'],
    // the plain paste: no purpose stated, whatever the brand; "פרש" / "נשימה רעננה" is a variety of the plain paste, not a purpose
    ['מארז זוג משחת שיניים קולגייט מקס פרש נשימה רעננה', null],
    ['משחת שיניים פרודונטקס אקסטרה פרש 75מל', null],
    ['משחת שיניים פרודונטקס אוריגינל 75מל', null],
    ['משחת שיניים סנסודיין מנטה 75 מ"ל', null],
    ['אקווה פרש משחת שיניים מנטה מרענן', null],
    ['א.פרש מנטה 100', null],
    ['משחת שיניים אקוהפרש מנטה עדין', null],
    ['משחת שיניים קולגייט 100מ', null],
    // "Plaque Pro Release" is not "Pro Relief"
    ['משחת שיניים קולגייט טוטאל פלאק פרו רליס מנטה מרעננת', 'total'],
  ]) assert.equal(kind(name), k, name);
});

test('mouthwash: the same purposes, and alcohol-free', () => {
  for (const [name, k] of [
    ['מי פה לחניכיים 500מל קולגייט Gum Invigorate', 'gums'],
    ['GINGI LACER מי פה 500מל', 'gums'],
    ['ליסטרין שטיפת פה להגנה על השיניים והחניכיים', 'gums'],
    ['מי פה לחניכיים רגישות', 'sensitive-gums'],
    ['מי פה להגנה מפני עששת אלמקס 400 מ"ל', 'cavity'],
    ['מי פה תיאדנט עם פלאוריד 150 מ"ל', 'cavity'],
    ['מי פה קולגייט טוטאל אנטי טרטר 500 מ"ל', 'tartar'],
    ['ליסטרין TOTAL CARE שטיפת פה 500 מ"ל', 'total'],
    ['מי פה ליסטרין זירו 2', 'alcohol-free'],
    ['LASER BLANC מי פה500מל', 'whitening'],
    ['אורתו לייסר מי פה 500מל', 'ortho'],
    ['מי פה ליסטרין פרש 500מ"ל', null],
    ['ליסטרין מי פה קולמינט 750 מל', null],
    ['אקווה פרש מי פה מנטה 500 מ"ל', null],
  ]) assert.equal(kind(name, 'mouthwash'), k, name);
});

test('the reported pair: a gum-care paste and a plain mint paste are not one product, in either direction and for either purpose', () => {
  const gums = paste('משחת שיניים פרודונטקס חיזוק והגנה לחניכיים מנטה מרענן', { brand: 'פרודונטקס' });
  const plain = paste('משחת שיניים סנסודיין מנטה 75 מ"ל', { brand: 'סנסודיין' });
  const otherGums = paste('פרודונטקס שיקום חניכיים אקטיבי מנטה מרענן', { brand: 'פרודונטקס' });
  for (const purpose of ['missing', 'cheaper']) {
    assert.equal(offer(gums, plain, purpose).ok, false, purpose);
    assert.equal(offer(gums, plain, purpose).reason, 'variant', purpose);
    assert.equal(offer(gums, paste('משחת שיניים סנסודיין רגישות 75 מ"ל', { brand: 'סנסודיין' }), purpose).reason, 'variant', purpose);
  }
  // another gum-care paste of the same flavour still stands in for a line the chain cannot fill
  assert.equal(offer(gums, otherGums).ok, true);
});

test('toothpaste and mouthwash keep one vocabulary: the same kind ids in the same order (mouthwash adds alcohol-free)', () => {
  const ids = (id) => Object.keys(raw.variant.groups[id]);
  assert.deepEqual(ids('mouthwash').filter((k) => k !== 'alcohol-free'), ids('toothpaste'));
  assert.equal(ids('toothpaste')[0], 'kids');
});
