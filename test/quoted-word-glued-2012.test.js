// 20.12.2026 (products QA R48 "לחם דואט"): mck glues a quoted word to its neighbour, `לחם"דואט" 550גר`; dropping the marks
// made one word. A pair of quotes around a 2+-letter Hebrew word becomes spaces; abbreviations are untouched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeText } from '../src/catalog/matching.js';

test('a quoted word glued to its neighbour is its own word', () => {
  assert.equal(normalizeText('לחם"דואט" 550גר'), 'לחמ דואט 550גר');
  assert.equal(normalizeText('לחם  שיפון"פטרובסקי" 700גר'), 'לחמ שיפונ פטרובסקי 700גר');
  assert.equal(normalizeText('סרדינים"טעים" בשמן זית 125ג'), 'סרדינימ טעימ בשמנ זית 125ג');
  assert.equal(normalizeText('צלחת   קטנות"שווה"50יח'), 'צלחת קטנות שווה 50יח');
  assert.equal(normalizeText('קוטג\' 5% ״תנובה״ 250 גרם'), 'קוטג 5% תנובה 250 גרמ');
});

test('abbreviations keep their letters together', () => {
  assert.equal(normalizeText('סוכר 1 ק"ג'), 'סוכר 1 קג');
  assert.equal(normalizeText('שמן 1 ל" ק"ג ארוז ק"ג'), 'שמנ 1 ל קג ארוז קג');
  assert.equal(normalizeText('חלב 1 ליטר 9.90 ש"ח'), 'חלב 1 ליטר 9.90 שח');
  assert.equal(normalizeText('שטראוס בע"מ'), 'שטראוס בעמ');
  assert.equal(normalizeText('מוצרי צה"ל "שטראוס"'), 'מוצרי צהל שטראוס');
  assert.equal(normalizeText('מעדן"דני"גדול'), 'מעדנדניגדול', 'closing quote followed by a letter: left as it was');
});
