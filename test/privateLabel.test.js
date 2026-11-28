import test from 'node:test';
import assert from 'node:assert/strict';
import { privateLabelSignal, isPrivateLabel, loadPrivateLabelConfig, WEAK_OWN_LABEL } from '../src/catalog/privateLabel.js';

test('private label by GS1 prefix (Shufersal 7296073, Carrefour 3560070/1)', () => {
  assert.equal(privateLabelSignal({ gtin: '7296073752929', name: 'סוכריות גומי דובונים 180' }, 'shufersal'), 'prefix');
  assert.equal(privateLabelSignal({ gtin: '3560070720859', name: 'שוקולד מריר מעולה 72' }, 'carrefour'), 'prefix');
  assert.equal(privateLabelSignal({ gtin: '3560070720859', name: 'שוקולד מריר מעולה 72' }, 'ybitan'), 'prefix', 'Carrefour group shares the brand');
  assert.equal(privateLabelSignal({ gtin: '7296073752929', name: 'x' }, 'ramilevy'), null, 'another chain\'s prefix means nothing here');
});

test('private label by brand word in the name, whole words only, with exclusions', () => {
  assert.equal(privateLabelSignal({ gtin: '7290015835510', name: 'קנלוני רמי לוי 250 גרם' }, 'ramilevy'), 'name');
  assert.equal(privateLabelSignal({ gtin: '7290003060283', name: 'קמח תופח מנופה 1 קג רמי לוי' }, 'ramilevy'), 'name');
  assert.equal(privateLabelSignal({ gtin: '1', name: 'פריכיות מארז חסכון 3' }, 'ramilevy'), null, '"מארז חסכון" is a value pack');
  assert.equal(privateLabelSignal({ gtin: '1', name: 'שוקו 400 גר חסכון' }, 'ramilevy'), 'name');
  assert.equal(privateLabelSignal({ gtin: '7290019308706', name: 'במיה 600 גרם יוחננוף' }, 'yochananof'), 'name');
  assert.equal(privateLabelSignal({ gtin: '1', name: 'קשת חגיגית לשיער' }, 'keshet'), null, 'a hair bow is not Keshet Teamim');
  assert.equal(privateLabelSignal({ gtin: '1', name: 'אטריות קשתות 400 גר' }, 'keshet'), null);
  assert.equal(privateLabelSignal({ gtin: '1', name: 'קמח 1 ק"ג', brand: 'קשת טעמים' }, 'keshet'), 'name', 'manufacturer field counts too');
  assert.equal(privateLabelSignal({ gtin: '7290002685043', name: 'ירכיים עוף טרי שופרסל' }, 'shufersal'), 'name');
  assert.equal(isPrivateLabel({ gtin: '7290004127336', name: 'חלב תנובה 3%' }, 'shufersal'), false);
  assert.equal(isPrivateLabel({ gtin: '1', name: 'x' }, 'no-such-chain'), false);
});

test('config loads for every chain in chains.json family', () => {
  const cfg = loadPrivateLabelConfig();
  for (const c of ['shufersal', 'ramilevy', 'carrefour', 'yochananof', 'victory', 'tivtaam', 'hazihinam', 'keshet', 'osherad', 'mck', 'shukcity', 'ybitan', 'quik', 'yochananof_b']) assert.ok(cfg[c], c);
  assert.ok(!cfg._doc);
});

// Receipt audit 20.11 (r1-tr-identity): the spellings and the cut names the whole-word rule missed.
test('private label by the chain\'s other spellings: "רמילוי" run together, Shufersal\'s XPO household label', () => {
  assert.equal(privateLabelSignal({ gtin: '7290020505538', name: 'אורז פרסי 1קג רמילוי', brand: 'לא ידוע' }, 'ramilevy'), 'name');
  assert.equal(privateLabelSignal({ gtin: '7290103706234', name: 'מגבות נייר 6 גלילים XPO', brand: 'שניב תעשיות נייר' }, 'shufersal'), 'name');
  assert.equal(privateLabelSignal({ gtin: '1', name: 'עלי גפן ממולאים באורז', brand: 'הזה פלאקספו פוד קו בעמ' }, 'shufersal'), null, 'XPO inside another word is not the label');
  assert.equal(privateLabelSignal({ gtin: '1', name: 'תה ירוק 100 שקיקים', brand: 'IMPERIAL TEA EXPORT' }, 'shufersal'), null);
  assert.equal(privateLabelSignal({ gtin: '7290103706234', name: 'מגבות נייר 6 גלילים XPO' }, 'ramilevy'), null, 'another chain\'s label means nothing here');
});

test('private label by a brand word the chain\'s name field cut short', () => {
  // Yochananof publishes 20 characters: the brand is whatever is left of it at the end.
  for (const name of ['*מבצע* אורז פרסי יוח', 'חליטת פירות יער יוחנ', 'בצק עלים מרודד יוחננ', 'תה צאי מסאלה יוחננו', 'שקיות ריץ רץ יוחננ']) {
    assert.equal(privateLabelSignal({ gtin: '1', name, brand: 'רייסלנד פודס לימיטד' }, 'yochananof'), 'cut', name);
    assert.equal(privateLabelSignal({ gtin: '1', name }, 'yochananof_b'), 'cut', name);
  }
  assert.equal(privateLabelSignal({ gtin: '1', name: 'במיה 600 גרם יוחננוף' }, 'yochananof'), 'name', 'the whole word is still the name signal');
  assert.equal(privateLabelSignal({ gtin: '1', name: 'תבליני יוחאי ביטון' }, 'yochananof'), null, '"יוחאי" does not begin "יוחננוף"');
  assert.equal(privateLabelSignal({ gtin: '1', name: 'יוח אורז פרסי 1 ק"ג' }, 'yochananof'), null, 'only the END of a name is a cut');
  assert.equal(privateLabelSignal({ gtin: '1', name: 'אורז פרסי יו' }, 'yochananof'), null, 'two letters name nothing');
  assert.equal(privateLabelSignal({ gtin: '1', name: 'אורז פרסי 1 ק"ג', brand: 'יוח' }, 'yochananof'), null, 'a manufacturer field is not a cut name');
  // Carrefour writes "<product> - קרפור <line>": after the dash two letters are enough, elsewhere "קר" is cold.
  for (const name of ['קמח לבן 1 קילו - קרפ', 'שואב אבק ידני - קרפו', 'אבוקדו בשל מארז קרפו', 'אורז פרסי 1 ק"ג - קר', 'דבש בצנצנת 1 ק"ג- קר', 'סוכר לבן 1 ק"ג – קרפ']) {
    for (const chainId of ['carrefour', 'ybitan', 'quik']) assert.equal(privateLabelSignal({ gtin: '1', name, brand: ',' }, chainId), 'cut', `${chainId} ${name}`);
  }
  for (const name of ['שמן שומשום בכבישה קר', 'חלב תנובה עמיד 3% קר', 'וופל לואקר במילוי קר', 'קרם ידיים אפקטיב קר', 'אורז פרסי 1 ק"ג - ק']) {
    assert.equal(privateLabelSignal({ gtin: '1', name, brand: ',' }, 'carrefour'), null, name);
  }
  assert.equal(privateLabelSignal({ gtin: '1', name: 'קמח לבן 1 קילו - קרפ' }, 'shufersal'), null, 'a chain with no cut list reads no cut');
  // Victory cuts at 40 characters; what it imports itself is not its own label.
  assert.equal(privateLabelSignal({ gtin: '1', name: 'שמן זית אורגני 0.5% חמיצות 750 מל ויקט' }, 'victory'), 'cut');
  assert.equal(privateLabelSignal({ gtin: '1', name: 'פרינגלס שמנת בצל 158 גר יבוא מקביל ויקטו' }, 'victory'), null);
  assert.equal(privateLabelSignal({ gtin: '1', name: 'פרינגלס 158 גר יבוא מקביל ויקטורי' }, 'victory'), null, 'the exclusion voids the whole word too');
});

test('private label by the catalogue brand of the barcode, for the chain\'s own rows only', () => {
  const rice = { gtin: '7290118520009', name: 'אורז פרסי 1 ק"ג -', brand: 'יותאי פרודוס קו.אל.ט', catalogBrand: 'קרפור' };
  assert.equal(privateLabelSignal(rice, 'carrefour'), 'brand');
  assert.equal(privateLabelSignal(rice, 'quik'), 'brand');
  assert.equal(privateLabelSignal(rice, 'shufersal'), null, 'a brand record never marks another chain\'s row');
  assert.equal(privateLabelSignal({ ...rice, catalogBrand: 'סוגת' }, 'carrefour'), null);
  assert.equal(privateLabelSignal({ ...rice, catalogBrand: null }, 'carrefour'), null);
  assert.equal(privateLabelSignal({ gtin: '1', name: 'קצביה קרפור אנטריקוט', catalogBrand: 'קרפור' }, 'carrefour'), null, 'an excluded name stays excluded');
  assert.equal(privateLabelSignal({ gtin: '1', name: 'שוקו 400 גר', catalogBrand: 'רמי לוי' }, 'ramilevy'), 'brand');
  assert.equal(privateLabelSignal({ gtin: '1', name: 'שוקו 400 גר', catalogBrand: 'קרפורית' }, 'carrefour'), null, 'whole words, as in a name');
});

// 28.11.2026: a weak signal needs the build's one-family gate, which a single row cannot apply.
test('isPrivateLabel: the weak signals (cut-short, brand) are not a private label unless the caller opts in', () => {
  const cut = { gtin: '1', name: 'שמן קנולה 1 ליטר יו', brand: 'לא ידוע' };
  assert.equal(privateLabelSignal(cut, 'yochananof'), 'cut-short');
  assert.equal(isPrivateLabel(cut, 'yochananof'), false);
  assert.equal(isPrivateLabel(cut, 'yochananof', undefined, { includeWeak: true }), true);
  assert.equal(isPrivateLabel({ gtin: '1', name: 'אורז פרסי 1 ק"ג יוח' }, 'yochananof'), true, 'a strong signal still counts');
  assert.equal(WEAK_OWN_LABEL.has('cut-short') && WEAK_OWN_LABEL.has('brand'), true);
});
