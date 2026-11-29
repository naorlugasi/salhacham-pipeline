import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts, assignConcept, matchingConcepts } from '../src/catalog/concepts.js';
import { verifiedRecord } from '../src/catalog/verified.js';

/**
 * 29.11.2026 - receipt audit, final closure, track tree (findings 98, 865, 1241). Every name is a real chain name of
 * the 19.11 publish. The truffle word is a type word (config/concepts/type-words.json `processed`): a fresh concept
 * never admits it, whatever flavour the chocolate truffle carries.
 */
const concepts = loadConcepts();
const isNot = (name, id) => assert.ok(!matchingConcepts(name, concepts).some((c) => c.id === id), `${name} is not ${id}`);
const is = (name, id) => assert.equal(assignConcept(name, concepts), id, `${name} -> ${id}`);

test('98: a Belgian chocolate truffle with an orange flavour is not fresh orange, in either spelling', () => {
  isNot('טראפל בלגי תפוז 150 גרם', 'orange-fresh');
  isNot('טרופל בלגי תפוז 150', 'orange-fresh');
  is('תפוזים', 'orange-fresh');
});

test('98 family: the same truffle in a fresh-fruit or coffee concept (any flavour) is refused by the one type word', () => {
  for (const flavour of ['תות', 'לימון', 'בננה', 'תפוח', 'אפרסק']) {
    for (const spelling of ['טראפל', 'טרופל']) {
      const name = `${spelling} בלגי ${flavour} 150 גרם`;
      for (const c of matchingConcepts(name, concepts)) assert.notEqual(c.category, 'ירקות ופירות', `${name} -> ${c.id}`);
    }
  }
  isNot('טרופל בלגי קפה 150 גרם', 'coffee-roasted-other');
  isNot('טראפל בלגי קפה 150 גרם', 'coffee-roasted-other');
});

test('865: a rice seasoning mix, plural or singular, is not white rice; real rice is kept', () => {
  for (const name of ['תערובות לאורז - תערו', 'תערובת הבית במשקל', 'תבלינים בקבוצה 2 במש', 'תערובת לאורז במשקל', 'תבלין לאורז 100 גרם']) isNot(name, 'rice-white');
  for (const name of ['אורז לבן 1 ק"ג', 'אורז פתוח במשקל', 'אורז עגול']) is(name, 'rice-white');
});

test('1241: the pet skewer and the smoked salmon are pinned with a quoted published source', () => {
  const skewer = verifiedRecord('g7290113302389');
  assert.equal(skewer.category, 'בעלי חיים');
  assert.equal(skewer.conceptId, null);
  assert.ok(skewer.evidence.some((e) => e.includes('QINGDAO SHINEYEA PET')));
  const salmon = verifiedRecord('g7290014973060');
  assert.equal(salmon.conceptId, 'salmon-smoked');
  assert.ok(salmon.evidence.some((e) => e.includes('הרמס סלמון מעושן קר 100ג')));
});
