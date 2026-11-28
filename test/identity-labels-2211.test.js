import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isCodeBrand } from '../src/catalog/brands.js';
import { normalizeBrandField, extractAttrs, setBrandLexicon } from '../src/catalog/attrs.js';
import { privateLabelSignal } from '../src/catalog/privateLabel.js';
import { attachProductAttrs } from '../scripts/build-products.mjs';
import { loadVerified } from '../src/catalog/verified.js';

/**
 * 22.11.2026 - receipt audit r5 (tr-identity-labels): a lot code is no brand, Yochananof's 20-character name cut may
 * leave two letters of the label, and a chain's mislabelled name must not feed an attribute of another product.
 */
test.afterEach(() => setBrandLexicon(new Set()));

test('a brand value that is a code (Latin letters and digits, no word) is no brand', () => {
  for (const code of ['NL217794EG', 'nl217794eg', 'IL 4401 BR', 'AB-12345']) assert.equal(isCodeBrand(code), true, code);
  // real brands that mix letters and digits stay
  for (const brand of ['SKIN1004', 'BRAND501', '3M', '7UP', 'A1', '99', 'L.A.GEAR', 'תנובה', 'Dr. Oetker']) assert.equal(isCodeBrand(brand), false, brand);
  assert.equal(normalizeBrandField('NL217794EG'), null);
  assert.equal(normalizeBrandField('SKIN1004'), 'SKIN1004');
  const { attrs } = extractAttrs(['נתחי פילה סלמון ע.ע קפוא'], { brandField: ['NL217794EG', 'NL217794EG'] });
  assert.equal(attrs.brand, undefined);
});

test('Yochananof name cut at 20 characters may leave two letters of its label, only as a weak signal', () => {
  // the file keeps a double space ("ליטר  יו"); the collapsed name is 19 characters
  for (const name of ['שמן קנולה 1 ליטר  יו', 'שמן חמניות 1 ליטר יו', 'מטליות מיקרופייבר יו', 'חרדל דיזון צרפתי יו']) {
    for (const chain of ['yochananof', 'yochananof_b']) assert.equal(privateLabelSignal({ gtin: '1', name, brand: 'לא ידוע' }, chain), 'cut-short', `${chain} ${name}`);
  }
  assert.equal(privateLabelSignal({ gtin: '1', name: 'אורז פרסי 1 ק"ג יוח' }, 'yochananof'), 'cut', 'three letters stay the strong signal');
  // not at the cut length, not at the end, not at a word start, not another chain
  assert.equal(privateLabelSignal({ gtin: '1', name: 'אורז פרסי יו' }, 'yochananof'), null, 'a short name was not cut');
  assert.equal(privateLabelSignal({ gtin: '1', name: 'יו שמן קנולה 1 ליטר ושמן' }, 'yochananof'), null);
  assert.equal(privateLabelSignal({ gtin: '1', name: 'שמן קנולה 1 ליטר בריו' }, 'yochananof'), null, 'two letters inside a word are not a word start');
  assert.equal(privateLabelSignal({ gtin: '1', name: 'שמן קנולה 1 ליטר  יו' }, 'carrefour'), null);
  assert.equal(privateLabelSignal({ gtin: '1', name: 'שמן קנולה 1 ליטר  י' }, 'yochananof'), null, 'one letter never counts');
});

test('a verified record can drop an attribute read off a mislabelled chain name', () => {
  const products = [{ id: 'g1', gtin: '1', name: 'עמבה הודית סלטי משני', brand: 'סלטי משני', conceptId: 'amba', chains: 2 }];
  const namesByGtin = new Map([['1', [{ chain: 'hazihinam', name: 'עמבה הודית סלטי משני' }, { chain: 'yochananof', name: 'טחינה ירוקה 300 גרם' }]]]);
  attachProductAttrs(products, { namesByGtin });
  const before = products[0].attrs?.flavour;
  assert.deepEqual(before, ['טחינה'], 'the mislabelled name feeds the flavour');
  const p2 = [{ ...products[0], attrs: undefined }];
  attachProductAttrs(p2, { namesByGtin, verifiedOf: () => ({ attrs: { flavour: null } }) });
  assert.equal(p2[0].attrs?.flavour, undefined, `flavour was ${JSON.stringify(before)} before the record`);
});

test('the audited barcode is pinned to its concept by the chp page', () => {
  const rec = loadVerified().get('g7290004977009');
  assert.equal(rec.conceptId, 'amba');
  assert.equal(rec.attrs.flavour, null);
  assert.equal(rec.verifiedBy, 'review');
});

test('a brand read off the name that is a state word is no brand, a chain-field brand is kept', () => {
  setBrandLexicon(new Set(['קפוא', 'תנובה']));
  assert.equal(extractAttrs(['נתחי פילה סלמון ע.ע קפוא'], { brandField: ['NL217794EG'] }).attrs.brand, undefined);
  assert.equal(extractAttrs(['נתחי פילה סלמון ע.ע קפוא'], { brandField: [',' ] }).attrs.brand, undefined);
  assert.equal(extractAttrs(['שמנת מתוקה תנובה 250 מל'], { brandField: [] }).attrs.brand, 'תנובה', 'a real lexicon brand still fills a gap');
});

test('the name-brand screen reads state and container words only: Sprite and Aroma stay brands', () => {
  setBrandLexicon(new Set(['ספרייט', 'ארומה', 'טרי', 'בשקית']));
  assert.equal(extractAttrs(['ספרייט LIME קלאסי 350 מל'], { brandField: [] }).attrs.brand, 'ספרייט');
  assert.equal(extractAttrs(['קרקר עם מלח ארומה 300 גרם'], { brandField: [] }).attrs.brand, 'ארומה');
  assert.equal(extractAttrs(['פילה בקר טרי חלק'], { brandField: [] }).attrs.brand, undefined);
  assert.equal(extractAttrs(['תפוחי אדמה בשקית 2 קילו'], { brandField: [] }).attrs.brand, undefined);
});
