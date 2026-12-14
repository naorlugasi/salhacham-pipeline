import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { findSubstitute, findSubstitutes, _setConceptLookup } from '../src/pricing/substitutes.js';
import { compatible, variantSignature, rules } from '../src/pricing/substituteRules.js';

/**
 * Rulings 3 and 6 of the receipt audit (Naor, 22.11.2026, "כן, כולן"; receipt-audit-2026-11-20/phase2,
 * step r2-en-standin-order), the order of a missing line's stand-ins:
 *   3. the exact-size product wins when it is cheaper at the till for the shopper's quantity (a tie goes to it);
 *      the bigger pack that is cheaper per unit of measure is shown as the alternative, not the default - and a
 *      bigger pack that is ALSO cheaper at the till stays the default;
 *   6. another brand with the same kind, flavour and size class is a valid stand-in (brand alone never refuses),
 *      ranked after the same brand.
 * Plus the two guards round 1 had let through (X534, X537): a non-woven tablecloth is another kind than a nylon
 * one, and a cup of unknown volume is refused for a cup that states its volume.
 * Names and prices are the chains' own, from the 19.11 catalogs of the five receipts. The concepts' size units
 * are pinned here (the concept config belongs to another track); the rules are the live rules.json.
 */
const CONCEPTS = {
  'water-soda': { id: 'water-soda', sizeUnit: 'ml' },
  'soda-cola-diet': { id: 'soda-cola-diet', sizeUnit: 'ml' },
  'garlic-peeled': { id: 'garlic-peeled', sizeUnit: 'g' },
  'scouring-pads': { id: 'scouring-pads', sizeUnit: 'unit' },
  'pita': { id: 'pita', sizeUnit: 'unit' },
  'hand-soap': { id: 'hand-soap', sizeUnit: 'ml' },
  'tuna-canned': { id: 'tuna-canned', sizeUnit: 'g' },
  'syrup': { id: 'syrup', sizeUnit: 'ml' },
  'body-wash': { id: 'body-wash', sizeUnit: 'ml' },
  'tablecloth-disposable': { id: 'tablecloth-disposable', sizeUnit: 'unit' },
};
_setConceptLookup((id) => CONCEPTS[id] ?? null);
test.after(() => _setConceptLookup(null));

const g = (value, count = 1) => ({ value, unit: 'g', count });
const ml = (value, count = 1) => ({ value, unit: 'ml', count });
const units = (count) => ({ value: 1, unit: 'unit', count });
const product = (id, name, conceptId, category, size, more = {}) => ({ id, gtin: id, name, conceptId, category, size, unit: "יח'", isWeighted: false, aliases: [], privateLabelOf: null, brand: null, ...more });
const row = (p, price, name = p.name, promotions = []) => ({ storeItemId: `S_${p.id}`, gtin: p.gtin, code: p.gtin, name, price, isWeighted: false, unit: "יח'", inStock: true, promotions });
const listAt = (products, items, shopper, qty = 1) => {
  const mapping = new MappingEngine({ products, catalogs: { chain: { items } }, strictGtin: true });
  const args = { product: shopper, qty, chainId: 'chain', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: shopper.basePrice ?? null };
  const list = findSubstitutes(args);
  assert.equal(list[0]?.product.id, findSubstitute(args)?.product.id, 'the head of the list is the single offer');
  return list;
};
const ids = (list) => list.map((e) => e.product.id);
const DRINKS = 'משקאות';
const HOME = 'בית וכלים';

// --- ruling 3: the exact size against a bigger pack ----------------------------------------------------------

test('ruling 3: the exact size leads when it is cheaper at the till; the pack cheaper per gram is the alternative (R1 line 16, peeled garlic)', () => {
  const P = 'ירקות ופירות';
  const shopper = product('7290000000170', 'שום קלוף 170 גרם', 'garlic-peeled', P, g(170), { basePrice: 9.9 });
  const big = product('7290118669203', 'שום ארוז קלוף 500 גר', 'garlic-peeled', P, g(500));
  const big2 = product('649584734994', 'שום ארוז קלוף 500 גרם', 'garlic-peeled', P, g(500));
  const own = product('6807452794426', 'שיני שום קלוף 170 גרם', 'garlic-peeled', P, g(170));
  const list = listAt([shopper, big, big2, own], [row(big, 16.9), row(big2, 16.9), row(own, 9.9)], shopper);
  // per gram the 500 g packs are cheaper (3.38 against 5.82 per 100 g), at the till the 170 g is (9.90 against 16.90)
  assert.deepEqual(ids(list), [own.id, big.id, big2.id]);
  assert.deepEqual(list[0].caveats ?? [], []);
});

test('ruling 3: a tie at the till goes to the exact size (R3 line 19, aluminium trays at 13.50)', () => {
  const shopper = product('7290015641517', "תבניות אלומיניום 7 יח'", 'scouring-pads', HOME, units(7), { basePrice: 13.5 });
  const fifteen = product('7296073692850', '15תב.אלומיניום קטנותXPO', 'scouring-pads', HOME, units(15));
  const ten = product('7296073692843', '10ת.אלומיניום בינוני XPO', 'scouring-pads', HOME, units(10));
  const seven = product('7296073692812', '7תבנית אלומיניום גדולXPO', 'scouring-pads', HOME, units(7));
  const list = listAt([shopper, fifteen, ten, seven], [row(fifteen, 13.5), row(ten, 13.5), row(seven, 13.5)], shopper);
  assert.deepEqual(ids(list), [seven.id, fifteen.id, ten.id], 'level at 13.50: the 7-pack, then the rest per tray');
});

test('ruling 3: a bigger pack that is ALSO cheaper at the till stays the default (R4 line 29, pita: the 13-pack at 11.50)', () => {
  const P = 'לחם ומאפים';
  const shopper = product('7290000000100', 'מארז פיתות קריצה 10 יח', 'pita', P, units(10), { basePrice: 12.9 });
  const thirteen = product('7290003222070', 'פיתות המכבים 13 יח', 'pita', P, units(13));
  const ten = product('7290000497198', 'פיתות "ברמן אסלי" 10 יח', 'pita', P, units(10));
  const five = product('7290003222568', 'פיתות חמישייה מכבים', 'pita', P, units(5));
  const list = listAt([shopper, thirteen, ten, five], [row(thirteen, 11.5), row(ten, 11.9), row(five, 6)], shopper);
  // 11.50 < 11.90 at the till and per pita: the 13-pack stays first. The two 5-packs (12.00, ruling 2) are dearer
  // at the till than the exact 10-pack, so they go behind it.
  assert.deepEqual(ids(list), [thirteen.id, ten.id, five.id]);
  assert.deepEqual(list[2].packs, 2);
  // the same at hazihinam (R5 line 84): the 13-pack at 12.10 and two 5-packs at 12.00 against a 10-pack at 14.90 -
  // both are cheaper at the till; per pita the 13-pack leads (X357, X611)
  const hz = listAt([shopper, thirteen, ten, five], [row(thirteen, 12.1), row(ten, 14.9), row(five, 6)], shopper);
  assert.deepEqual(ids(hz), [thirteen.id, five.id, ten.id]);
});

test('ruling 3: inside the size tolerance the order stays per unit - a pack cheaper only because it is smaller does not lead', () => {
  const shopper = product('7290103706555', 'כריות יפניות 4 XPO', 'scouring-pads', HOME, units(4), { basePrice: 11.9 });
  const three = product('7290019393689', 'שלישיית כריות קרצוף', 'scouring-pads', HOME, units(3));
  const four = product('7290000295299', 'כריות הפלא לניקוי כלים, 4 יח', 'scouring-pads', HOME, units(4));
  const six = product('7290019926771', 'שישיית כריות יפניות', 'scouring-pads', HOME, units(6));
  const list = listAt([shopper, three, four, six], [row(three, 10.9), row(four, 11.9), row(six, 10.9)], shopper);
  // the 6-pack is cheaper at the till (10.90) AND per pad than the 4-pack, so it leads; inside the tolerance the
  // 4-pack (2.98 a pad) is before the 3-pack (3.63 a pad) although the 3-pack costs less at the till
  assert.deepEqual(ids(list), [six.id, four.id, three.id]);  // the 3-pack alone at the chain: the 6-pack is not cheaper at the till than it, so the exact size leads
  assert.deepEqual(ids(listAt([shopper, three, six], [row(three, 10.9), row(six, 10.9)], shopper)), [three.id, six.id]);
});

test('ruling 3: the exact size is the same size AND packed the same way - a multipack of three tins is the size class of four', () => {
  const P = 'שימורים';
  const shopper = product('8004030000001', 'טונה בשמן זית ריו מארה 4*80', 'tuna-canned', P, g(80, 4), { basePrice: 34.9, brand: 'ריו מרה' });
  const three = product('8004030344938', 'ריו מארה טונה בשמן זית שלישי', 'tuna-canned', P, g(80, 3), { brand: 'ריו מרה' });
  const starkist = product('7290017617046', 'טונה סטארקיסט בשמן זית', 'tuna-canned', P, g(140, 4), { brand: 'סטארקיסט' });
  const six = product('8004030005044', 'נתחי טונה בהירה בשמן זית ריו', 'tuna-canned', P, g(80, 6), { brand: 'ריו מרה' });
  const list = listAt([shopper, three, starkist, six], [row(three, 28.9), row(starkist, 29.9), row(six, 39.9)], shopper);
  // the 3 x 80 g is the exact size class (240 of 320 g, both multipacks) and cheaper at the till than both bigger
  // packs; ruling 6 then puts Rio Mare's own 6-pack before Starkist's 4 x 140 g in the other-size class
  assert.deepEqual(ids(list), [three.id, six.id, starkist.id]);
});

test('ruling 3: with five bigger packs the pack cheapest per unit of measure is still listed', () => {
  const shopper = product('7290016006346', 'שישיית שרינק 500 מל סודה', 'water-soda', DRINKS, ml(500, 6), { basePrice: 15.9 });
  const own = product('7290000135335', 'סודה טמפו 500 מ"ל שישייה', 'water-soda', DRINKS, ml(500, 6));
  const C = [1, 2, 3, 4, 5, 6].map((i) => product(`72900191535${i}0`, `סודה מארז ${i}`, 'water-soda', DRINKS, ml(1000, 4)));
  const cheapest = product('7290019153504', 'שישיית מי עדן סודה 1.5 ליטר', 'water-soda', DRINKS, ml(1500, 6));
  // six 4 x 1 L packs dearer at the till than the own size, and the 6 x 1.5 L at 16.90, cheapest per litre
  const items = [row(own, 16), row(cheapest, 16.9), ...C.map((p, i) => row(p, 16.1 + i * 0.1))];
  const list = listAt([shopper, own, cheapest, ...C], items, shopper);
  assert.equal(list[0].product.id, own.id, 'the exact size is cheaper at the till than every other pack');
  assert.equal(list.length, 5);
  assert.ok(ids(list).includes(cheapest.id), 'the per-litre leader stays listed');
});

// --- ruling 6: the shopper's brand first ---------------------------------------------------------------------

test('ruling 6: the same brand leads its size class, another brand of the same kind and size follows (R1 line 4, grape syrup)', () => {
  const shopper = product('7290000000004', "ויטמינצ'יק ענבים 1 ליטר", 'syrup', DRINKS, ml(1000), { basePrice: 12.9, brand: "ויטמינצ'יק" });
  const yachin = product('7290018989128', 'סירופ בטעם ענבים יכין 1 ליטר', 'syrup', DRINKS, ml(1000), { brand: 'יכין' });
  const own = product('7290118428220', "סירופ בטעם ענבים 1 ליטר ויטמינצ'יק", 'syrup', DRINKS, ml(1000), { brand: "ויטמינצ'יק" });
  const list = listAt([shopper, yachin, own], [row(yachin, 10.9), row(own, 12.9)], shopper);
  assert.deepEqual(ids(list), [own.id, yachin.id], 'Yachin is a valid stand-in (brand never refuses), after the same brand');
  // a shopper whose brand is unknown ranks every candidate together, per litre
  const unbranded = { ...shopper, id: '7290000000005', gtin: '7290000000005', brand: null };
  assert.deepEqual(ids(listAt([unbranded, yachin, own], [row(yachin, 10.9), row(own, 12.9)], unbranded)), [yachin.id, own.id]);
  // a candidate with no brand is another brand
  const noBrand = { ...yachin, id: '7290018989135', gtin: '7290018989135', brand: null };
  assert.deepEqual(ids(listAt([shopper, noBrand, own], [row(noBrand, 10.9), row(own, 12.9)], shopper)), [own.id, noBrand.id]);
});

test('ruling 6: a same-brand pack of another size does not pass an exact size of another brand that is cheaper at the till', () => {
  const shopper = product('8712561594240', 'דאב תחליב רחצה להזנה עמוקה 500 מ"ל', 'body-wash', 'טיפוח ויופי', ml(500), { basePrice: 13.9, brand: 'דאב' });
  const dove750 = product('8712561594608', 'תחליב רחצה דאב להזנה עמוקה 750 מ"ל', 'body-wash', 'טיפוח ויופי', ml(750), { brand: 'דאב' });
  const krema = product('7290108357523', 'קרמה תחליב רחצה לניקוי וטיפוח 500 מ"ל', 'body-wash', 'טיפוח ויופי', ml(500), { brand: 'קרמה' });
  const list = listAt([shopper, dove750, krema], [row(dove750, 25.9), row(krema, 13.2)], shopper);
  assert.deepEqual(ids(list), [krema.id, dove750.id], 'ruling 3 settles another size against the exact size');
  // with no exact size at the chain the same brand leads the other-size class, whatever another brand costs
  const pinuk = product('7290112492593', 'פינוק תחליב רחצה קלאסי 700 מ"ל', 'body-wash', 'טיפוח ויופי', ml(700), { brand: 'פינוק' });
  assert.deepEqual(ids(listAt([shopper, dove750, pinuk], [row(dove750, 17.9), row(pinuk, 7.9)], shopper)), [dove750.id, pinuk.id]);
});

test('ruling 3 (review 26.11): a bigger pack passes an exact size only when it beats every exact size behind it', () => {
  // two exact sizes: the first (cheaper per litre) is dearer at the till than the 2 L, the second is cheaper
  const shopper = product('7290000001000', 'סודה 1 ליטר', 'water-soda', DRINKS, ml(1000), { basePrice: 12 });
  const a = product('7290000001200', 'סודה 1.2 ליטר', 'water-soda', DRINKS, ml(1200));
  const b = product('7290000001001', 'סודה ליטר', 'water-soda', DRINKS, ml(1000));
  const two = product('7290000002000', 'סודה 2 ליטר', 'water-soda', DRINKS, ml(2000));
  const list = listAt([shopper, a, b, two], [row(a, 13), row(b, 12), row(two, 12.5)], shopper);
  assert.deepEqual(ids(list), [a.id, b.id, two.id], 'the 2 L at 12.50 is dearer at the till than the exact 1 L at 12');
  // the 2 L also cheaper at the till than both exact sizes: it stays the default
  assert.deepEqual(ids(listAt([shopper, a, b, two], [row(a, 13), row(b, 12), row(two, 11.5)], shopper)), [two.id, a.id, b.id]);
});

test('ruling 3 with ruling 6 (review 26.11): a dear exact size of the shopper brand does not let a bigger pack pass a cheaper exact size of another brand', () => {
  const shopper = product('7290000003000', 'סבון ידיים 1 ליטר', 'hand-soap', HOME, ml(1000), { basePrice: 20, brand: 'מותג א' });
  const own = product('7290000003001', 'סבון ידיים נוזלי 1 ליטר', 'hand-soap', HOME, ml(1000), { brand: 'מותג א' });
  const other = product('7290000003002', 'סבון ידיים 1 ליטר ב', 'hand-soap', HOME, ml(1000), { brand: 'מותג ב' });
  const big = product('7290000003003', 'סבון ידיים 2 ליטר', 'hand-soap', HOME, ml(2000), { brand: 'מותג ג' });
  // without the shopper's brand: the other brand's 1 L at 10 leads the 2 L at 15
  assert.deepEqual(ids(listAt([shopper, other, big], [row(other, 10), row(big, 15)], shopper)), [other.id, big.id]);
  // adding the shopper's brand at 20 puts it first (ruling 6) and the 2 L stays behind the cheaper exact size
  const list = listAt([shopper, own, other, big], [row(own, 20), row(other, 10), row(big, 15)], shopper);
  assert.deepEqual(ids(list), [own.id, other.id, big.id]);
  assert.deepEqual(list[0].caveats ?? [], []);
});

test('ruling 6: the brand is never a refusal - another brand of the same kind passes compatible() on a missing line', () => {
  const shopper = product('7290013585387', 'קוקה קולה זירו 1 ליטר', 'soda-cola-diet', DRINKS, ml(1000), { brand: 'קוקה קולה' });
  const pepsi = product('7290000136158', 'פפסי זירו 1 ליטר', 'soda-cola-diet', DRINKS, ml(1000), { brand: 'Pepsi' });
  // still never a refusal; since 14.12.2026 (Naor, "Yes, as recommended") another brand of a sweet soft drink is
  // offered for the shopper's approval ('other-line', confirm-only), QA OA10
  assert.deepEqual(compatible({ product: shopper, candidate: pepsi, requireSize: true, sizeUnit: 'ml', purpose: 'missing' }), { ok: true, caveats: ['other-line'], confirmOnly: true });
});

// Owner ruling 22 (Naor 30.11.2026): the cheaper offer may be of any brand, and ruling 6's order holds there too - the
// shopper's own brand first (it led the cheaper offer by line price alone before 30.11), then the other brands by line price.
test('ruling 22 with ruling 6: a cheaper offer on a line the chain sells is the shopper\'s brand first, then any brand by line price', () => {
  const shopper = product('7290000000004', "ויטמינצ'יק ענבים 1 ליטר", 'syrup', DRINKS, ml(1000), { brand: "ויטמינצ'יק" });
  const yachin = product('7290018989128', 'סירופ בטעם ענבים יכין 1 ליטר', 'syrup', DRINKS, ml(1000), { brand: 'יכין' });
  const own = product('7290118428220', "סירופ בטעם ענבים 1 ליטר ויטמינצ'יק", 'syrup', DRINKS, ml(1000), { brand: "ויטמינצ'יק" });
  const mapping = new MappingEngine({ products: [shopper, yachin, own], catalogs: { chain: { items: [row(shopper, 14.9), row(yachin, 10.9), row(own, 12.9)] } }, strictGtin: true });
  const offer = findSubstitute({ product: shopper, qty: 1, chainId: 'chain', mapping, policy: 'cheapest', purpose: 'cheaper', referencePrice: 14.9, referenceLine: 14.9 });
  assert.equal(offer.product.id, own.id, 'the same brand at 12.90 before the other brand at 10.90');
  // without a cheaper line of the shopper's brand, the cheapest other brand
  const others = new MappingEngine({ products: [shopper, yachin, own], catalogs: { chain: { items: [row(shopper, 14.9), row(yachin, 10.9), row(own, 14.9)] } }, strictGtin: true });
  assert.equal(findSubstitute({ product: shopper, qty: 1, chainId: 'chain', mapping: others, policy: 'cheapest', purpose: 'cheaper', referencePrice: 14.9, referenceLine: 14.9 }).product.id, yachin.id);
});

// --- the two guards round 1 had let through -------------------------------------------------------------------

test('X534: a non-woven (אלבד) or PVC tablecloth is another kind than the plain nylon one', () => {
  const r = rules();
  const kind = (name) => variantSignature(name, r, 'tablecloth-disposable').find((w) => w.startsWith('kind:'))?.slice(5) ?? null;
  assert.equal(kind('3מפות שולחן אלבד 120*180'), 'non-woven');
  assert.equal(kind('2מפות אל בד מודפס120*270'), 'non-woven');
  assert.equal(kind('מפה אל-בד 15 מ מוטבע'), 'non-woven');
  assert.equal(kind('מפה PVC לשולחן 137*240 ס"מ'), 'pvc');
  assert.equal(kind('מפה פי וי סי לשולחן 137*240'), 'pvc', 'the Hebrew spelling too');
  assert.equal(kind('מפת שולחן 6 יח עבה ניילון הנמל'), null, 'nylon is the plain product of the concept');
  assert.equal(kind('מפות שולחן עבות 8-6 יח'), null);
  const cloth = (name, size) => ({ name, conceptId: 'tablecloth-disposable', category: HOME, isWeighted: false, size });
  const nylon = cloth('מפת שולחן 6 יח עבה ניילון הנמל', units(6));
  assert.equal(compatible({ product: nylon, candidate: cloth('3מפות שולחן אלבד 120*180', units(3)), requireSize: true, sizeUnit: 'unit', purpose: 'missing' }).reason, 'variant');
  assert.deepEqual(compatible({ product: nylon, candidate: cloth('מפות שולחן עבות 8-6 יח', units(6)), requireSize: true, sizeUnit: 'unit', purpose: 'missing' }), { ok: true });
  // the 3.10 guard is unchanged: an unsized cloth against a known 6-pack is refused
  assert.equal(compatible({ product: nylon, candidate: cloth('מפות שולחן עבות מניילון', null), requireSize: true, sizeUnit: 'unit', purpose: 'missing' }).reason, 'size');
});
