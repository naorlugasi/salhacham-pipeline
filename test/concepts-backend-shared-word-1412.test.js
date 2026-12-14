// Backend A/B 14.12.2026: the new confirm-only list exposed products filed under a shared word.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { concepts, assignConcept } from '../src/catalog/concepts.js';

const list = concepts();
const is = (name, id) => assert.equal(assignConcept(name, list), id, name);
const not = (name, id) => assert.notEqual(assignConcept(name, list), id, name);

test('a spirit named as a flavour or an ingredient of a food is not the spirit', () => {
  not('פיאצלי צלפים במים וחומץ ברנדי 95 גר', 'brandy');
  not('בונבוניירה שוטרס ברנדי ליקר 150 גר', 'brandy');
  not('רוטב פסטה וודקה  גפן', 'vodka');
  is('ברנדי סטוק 84 700 מל', 'brandy');
});

test('a brand word matches as a whole word: herbs of the grower "שדות בעמק" are herbs, not the cheese "עמק"', () => {
  is('רוזמרין שדות בעמק', 'herb-rosemary');
  is('בזיליקום שדות בעמק', 'herb-basil');
  is('נענע שדות בעמק', 'herb-mint');
  is('גבינת טל העמק 32% שומן 200 ג\'', 'yellow-cheese-block');
  is('גבינת עמק28%', 'yellow-cheese-block');
  for (const c of list) assert.ok(!(c.match?.none ?? []).includes('שדות בעמק'), `${c.id}: a grower brand is not a refusal`);
});

test('pull-up pants are not fava beans; a whitening toothpaste is not a stain remover', () => {
  not('האגיס פול אפס יום יוניסקס שלב6 15קג', 'fava-beans-canned');
  not('פול אפס בנים יום 20 יח', 'fava-beans-canned');
  is('פול ירוק 600 גר', 'fava-beans-canned');
  is('משחת שיניים מלבינה בטעם מנטה עם פחם פעיל להסרת כתמים ווייט גלו', 'toothpaste');
  is('משחת שינים קולגייט אופטיק וויט פחם 75 מ"ל כשל"פ', 'toothpaste');
  is('פחמים 2 ק"ג רמי לוי', 'charcoal');
});
