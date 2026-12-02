import test from 'node:test';
import assert from 'node:assert/strict';
import { compatible, rules, conceptPolicy } from '../src/pricing/substituteRules.js';

/**
 * Two owner rulings of 1.12.2026 (Naor, to QA, who passes them on at his word "תכתוב אתה לצינור הנתונים"):
 *  (1) shown the 42 missingOnly concepts: "אוקי בוא נוציא את הבאים: פסטה, שונות / פסטה בצורות לילדים / רוטב עגבניות לפסטה /
 *      חומוס מוכן / סלטים מוכנים, שונות / פסטרמה, שונות / נקניקיות, שונות / גבינת עיזים, שונות / גבינה לבנה, שונות / יוגורט
 *      בטעמים, שונות / ירקות ופירות קפואים" - these 11 take a cheaper offer now (conceptPolicy full); every other rule stays;
 *  (2) "כריות ניקוי לשבת הם לא מוצר אחר" - the Shabbat pad is no kind of its own (variant.groups.scouring-pad.shabbat removed).
 */
const r = rules();
const OUT = ['pasta-other', 'pasta-kids-shapes', 'pasta-sauce-tomato', 'hummus-prepared', 'deli-salad-other', 'pastrami-other', 'sausage-other', 'goat-cheese-other', 'white-cheese-other', 'yogurt-flavored-other', 'frozen-vegetables'];

test('ruling (1): the 11 concepts take a cheaper offer; the rest of missingOnly stays (wafers, cookies)', () => {
  for (const c of OUT) assert.equal(conceptPolicy(c, r), 'full', c);
  for (const c of ['cookies', 'noodles']) assert.equal(conceptPolicy(c, r), 'missingOnly', c);
});

test('ruling (2): a Shabbat pad stands in for Japanese pads on a missing line (Osher Ad, 7290108359060 for 7290103706555)', () => {
  const unit4 = { value: 1, unit: 'unit', count: 4 };
  const pad = (gtin, name) => ({ id: gtin, gtin, name, conceptId: 'scouring-pad', category: 'ניקיון וטואלטיקה', isWeighted: false, size: unit4, brand: null });
  const japanese = pad('7290103706555', 'כריות יפניות XPO 4 יחידו');
  const shabbat = pad('7290108359060', 'כריות ניקוי לשבת 4 יחידות, ללא חשש סחיטה');
  const judge = (purpose) => compatible({ product: japanese, candidate: shabbat, requireSize: false, referencePrice: 10, candidatePrice: 8, candidateName: shabbat.name, purpose }, r);
  // its name does not say 'יפני': the Japanese axis (28.11, receipt audit 101) lets it through as assumed for a missing line
  assert.deepEqual(judge('missing'), { ok: true, assumed: true });
  // and, as before, not as "the same for less" - the Shabbat word is no longer the reason
  assert.equal(judge('cheaper').reason, 'variant');
});
