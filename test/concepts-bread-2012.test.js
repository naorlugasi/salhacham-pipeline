// QA R48, 20.12.2026: bread products left without a concept. Four general causes, none a pin:
//  - "לחם טוסט" had no concept (the word only blocked bread-other)                      -> bread-toast
//  - any bread that names its flour ("לחם קמח טף") was blocked as if it were bread flour -> flour says קמח BEFORE לחם
//  - "לחם שיפון מועשר בכוסמין" read rye AND spelt, so neither                            -> an enriched-with word is an addition
//  - a verified "conceptId: null" from September, set when the rules read a wrong concept, kept blocking the right
//    one after the rules were fixed                                                      -> the stale mark is lifted
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { concepts, assignConcept } from '../src/catalog/concepts.js';

const list = concepts();
const is = (name, id) => assert.equal(assignConcept(name, list), id, name);

test('a toast loaf is its own bread; toast cheese, sauce, bagel and a French-toast loaf are not', () => {
  is('לחם טוסט אמריקה 500 גר', 'bread-toast');
  is('לחם טוסטים 700 גרם ללא תוספת סוכר.', 'bread-toast');
  is('לחם טוסט לבן 500 גר', 'bread-toast');
  is('לחם רך לפרנץ טוסט 750 גר', 'bread-other');
  is('גאודה טוסט פרוסות 500גר', 'gouda-cheese');
  assert.notEqual(assignConcept('רוטב טוסט לילדים 240גר', list), 'bread-toast');
  assert.notEqual(assignConcept('בייגל טוסט לבן', list), 'bread-toast');
  is('טוסטעים פת קלויה אסם 100 גרם', 'rusks');
});

test('a bread that names its flour is a bread; flour for bread stays flour', () => {
  is('לחם קמח טף טבעוני 500 גר', 'bread-other');
  is('לחם פרוס על בסיס קמח', 'bread-other');
  is('לחם קמח מלא', 'bread-whole-wheat');
  is('לחם מקמח כוסמין מלא 750 גרם', 'bread-spelt');
  is('קמח לחם 1 קג', 'flour-white');
  is('נפלאות קמח לחם לבן מנופה 1 ק"ג', 'flour-white');
  assert.notEqual(assignConcept('קמח שף 00 פיצה/לחם אדום', list), 'bread-other');
  assert.notEqual(assignConcept('תערובת קמח להכנת לחם', list), 'bread-other');
});

test('rye bread enriched with spelt is rye; a spelt bread is still spelt', () => {
  is('לחם שיפון מועשר בכוסמין', 'bread-rye');
  is('לחם כוסמין מלא', 'bread-spelt');
});

test('a toast loaf follows the loaf-versus-rolls rule of every bread concept', () => {
  const rules = JSON.parse(readFileSync(new URL('../config/substitutes/rules.json', import.meta.url), 'utf8'));
  assert.ok(rules.breadForm.concepts.includes('bread-toast'));
});

test('the stale "no concept" marks are lifted, and the two sourdough loaves read as sourdough', () => {
  const { records } = JSON.parse(readFileSync(new URL('../config/products/verified.json', import.meta.url), 'utf8'));
  for (const id of ['g7296073641599', 'g7290001598276', 'g7290013677679', 'g7290015994095']) assert.ok(!('conceptId' in records[id]), id);
  is(records.g7296073641599.name, 'bread-sourdough');
  is(records.g7290001598276.name, 'bread-sourdough');
  // marks that were right stay: a hair mask is not a face mask, a white-chocolate cookie is not a chocolate bar
  for (const id of ['g3560070627745', 'g7296073453857', 'g8700216057417']) assert.equal(records[id].conceptId, null, id);
});
