import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { compareCart } from '../src/pricing/compare.js';
import { findSubstitutes, _setConceptLookup } from '../src/pricing/substitutes.js';
import { compatible, rules, traysStandIn } from '../src/pricing/substituteRules.js';
import { concepts } from '../src/catalog/concepts.js';

/**
 * Owner rulings 20 and 22 (Naor 30.11.2026, decided; receipt-audit-2026-11-20 phase2 r14-engine).
 *   20: a counter-weighed meat or poultry line ('שיפודי פרגית' by weight) at a chain that sells only a packed tray of the
 *       same product is OFFERED the tray - per kilo, caveat 'other-form-of-sale', confirmOnly (entered only when the
 *       shopper confirms). Rules.json formOfSale.trays. Produce keeps ruling 8; nuts and seeds stay refused (ruling 16);
 *       the kind and cut rules apply first; an unsized tray stays refused; never a cheaper offer, never a family leaf.
 *   22: the cheaper offer on a line the chain sells shows every brand by default (compare.js DEFAULT_SUBSTITUTES); the
 *       shopper's own brand first (ruling 6). Covered in substitutes.test.js and substitutes-rulings-standin-order-2211.
 */
const CONCEPTS = {
  'chicken-thigh-fillet': { id: 'chicken-thigh-fillet', sizeUnit: 'g', category: 'בשר ועוף' },
  'chicken-breast': { id: 'chicken-breast', sizeUnit: 'g', category: 'בשר ועוף' },
  salmon: { id: 'salmon', sizeUnit: 'g', category: 'בשר ועוף' },
  'nuts-mix': { id: 'nuts-mix', sizeUnit: 'g', category: 'פיצוחים ופירות יבשים' },
};
_setConceptLookup((id) => CONCEPTS[id] ?? null);
test.after(() => _setConceptLookup(null));

const r = rules();
const MEAT = 'בשר ועוף';
const g = (value) => ({ value, unit: 'g', count: 1 });
const product = (id, name, conceptId, category, size, more = {}) => ({ id, gtin: id, name, conceptId, category, size, unit: more.isWeighted ? 'ק"ג' : "יח'", isWeighted: false, aliases: [], privateLabelOf: null, brand: null, ...more });
const SKEWERS = product('yochananof:400130', 'שיפודי פרגיות טרי', 'chicken-thigh-fillet', MEAT, null, { isWeighted: true, basePrice: 69.9 });
const TRAY = product('7290000029999', 'שיפודי פרגית טרי מגש 500 גרם', 'chicken-thigh-fillet', MEAT, g(500), { brand: 'עוף טוב' });
const judge = (shopper, candidate, more = {}) => compatible({ product: shopper, candidate, requireSize: true, sizeUnit: 'g', referencePrice: 69.9, candidatePrice: 36.9, candidateName: candidate.name, purpose: 'missing', qty: 1.2, ...more }, r);

test('ruling 20: a packed pargit tray of known weight answers a counter-weighed pargit line - other form of sale, confirmOnly', () => {
  assert.deepEqual(judge(SKEWERS, TRAY), { ok: true, caveats: ['other-form-of-sale'], confirmOnly: true, packs: 3 }, '1.2 kg takes three 500 g trays');
  assert.equal(traysStandIn(SKEWERS, TRAY, r), true);
});

test('ruling 20: nothing else is relaxed - a cheaper offer, an unsized tray, the other direction, a family leaf, fish and nuts stay refused', () => {
  assert.equal(judge(SKEWERS, TRAY, { purpose: 'cheaper' }).reason, 'form-of-sale', 'a cheaper offer stays the same form of sale');
  assert.equal(judge(SKEWERS, { ...TRAY, size: null }).reason, 'form-of-sale', 'an unsized tray cannot be compared per kilo');
  // (the reverse - a packed line, the weighed row - is its own ruling since 1.12.2026: test/substitutes-weighed-for-packed-0112)
  assert.equal(judge({ ...TRAY, basePrice: 36.9 }, SKEWERS, { referencePrice: 36.9, candidatePrice: 69.9 }).weighedFallback, true, 'the reverse is weighedForPacked, not a tray');
  assert.equal(judge(SKEWERS, { ...TRAY, conceptId: 'chicken-breast', name: 'חזה עוף טרי מגש 500 גרם' }).ok, false, 'a breast tray is no thigh skewer');
  const salmon = product('yochananof:502311', 'פילה סלמון טרי', 'salmon', MEAT, null, { isWeighted: true });
  assert.equal(judge(salmon, product('7290000000501', 'פילה סלמון 500 גרם', 'salmon', MEAT, g(500)), { referencePrice: 120, candidatePrice: 55 }).reason, 'form-of-sale', 'fish is not in the ruling');
  const NUTS = 'פיצוחים ופירות יבשים';
  const mix = product('yochananof:93642', 'תערובת בריאות במשקל', 'nuts-mix', NUTS, null, { isWeighted: true });
  // ruling 16 as amended 1.12.2026: a nut bag is its own fallback (formOfSale.bags), never a tray of ruling 20
  assert.equal(traysStandIn(mix, product('7290000000502', 'תערובת בריאות 400 גרם', 'nuts-mix', NUTS, g(400)), r), false, 'ruling 16');
});

test('ruling 20: the per-kilo band still holds - a tray far dearer per kilo is refused', () => {
  assert.equal(judge(SKEWERS, TRAY, { candidatePrice: 90 }).reason, 'price-band', '180/kg against 69.90/kg');
});

test('ruling 20: compareCart lists the tray for the missing line and never applies it, also under auto', () => {
  const item = (p, price) => ({ storeItemId: `S_${p.id}`, gtin: p.gtin, code: p.gtin, name: p.name, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [] });
  const mapping = new MappingEngine({ products: [SKEWERS, TRAY], catalogs: { chain: { items: [item(TRAY, 36.9)] } }, strictGtin: true });
  const listed = findSubstitutes({ product: SKEWERS, qty: 1.2, chainId: 'chain', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: 69.9 });
  assert.deepEqual(listed.map((s) => [s.product.id, s.caveats, s.confirmOnly, s.packs, s.lineTotal]), [[TRAY.id, ['other-form-of-sale'], true, 3, 110.7]]);
  const chains = [{ id: 'chain', name: 'Chain', branches: [{ id: 'chain-b1', name: 'Branch', city: 'תל אביב' }] }];
  for (const apply of ['ask', 'auto']) {
    const line = compareCart({ cart: { lines: [{ productId: SKEWERS.id, qty: 1.2 }] }, chains, mapping, substitutes: { policy: 'cheapest', apply } }).rows[0].lines[0];
    assert.notEqual(line.status, 'substituted', apply);
    assert.equal(line.lineTotal, 0, apply);
    assert.deepEqual([line.alternative?.productId, line.alternative?.caveats, line.alternative?.confirmOnly], [TRAY.id, ['other-form-of-sale'], true], apply);
  }
});

test('ruling 20: rules.json formOfSale.trays covers meat and poultry concepts and no fish', () => {
  const t = r.trays;
  // (6.12.2026: the deli and cheese counters too, every concept there - formOfSale.trays.allConceptsIn)
  assert.deepEqual([...t.departments], [MEAT, 'מעדנייה', 'חלב וביצים']);
  assert.deepEqual([...t.allConceptsIn], ['מעדנייה', 'חלב וביצים']);
  const meat = concepts().filter((c) => c.category === MEAT);
  for (const prefix of t.concepts) assert.ok(meat.some((c) => c.id === prefix || c.id.startsWith(`${prefix}-`)), `${prefix} names a meat concept`);
  const covered = (id) => t.concepts.some((p) => id === p || id.startsWith(`${p}-`));
  for (const fish of ['salmon', 'salmon-portions', 'amnon-fillet', 'denis-whole', 'lavrak-fillet', 'bass-whole', 'mockfish-fillet', 'schnitzel-fish', 'tuna-fish', 'cod', 'bar-yam']) assert.equal(covered(fish), false, fish);
  for (const bird of ['chicken-thigh-fillet', 'chicken-breast', 'turkey-breast', 'beef-entrecote', 'lamb-shoulder', 'schnitzel-chicken', 'kebab-frozen']) assert.equal(covered(bird), true, bird);
});
