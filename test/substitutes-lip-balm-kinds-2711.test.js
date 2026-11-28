import test from 'node:test';
import assert from 'node:assert/strict';
import { MappingEngine } from '../src/catalog/mapping.js';
import { compatible, variantSignature, rules } from '../src/pricing/substituteRules.js';
import { findSubstitute, findSubstitutes, _setConceptLookup } from '../src/pricing/substitutes.js';

/**
 * 27.11.2026 - the lip care sticks moved from concept lip-stick to lip-balm (receipt-audit-2026-11-20/phase2, step
 * r5-tr-nonfood-membership), and a concept rename is followed through rules.json: variant.groups.lip-balm carries
 * the scrub / balm kinds lip-stick had, and lip-balm is in variant.unstatedExcept (its flavour words are the
 * product). Without them a Labello lip scrub was the same product as a plain care stick and won on price
 * (confirmed 299, 309: at ramilevy the classic Labello, not the scrub, is the offer for Vaseline lip care).
 * Names and prices are the chains' own, from the 19.11 catalogs of R3 line 94.
 */
const r = rules();
const kind = (name, conceptId) => variantSignature(name, r, conceptId).find((w) => w.startsWith('kind:'))?.slice(5) ?? null;
const CARE = 'טיפוח ויופי';
const g = (value, count = 1) => ({ value, unit: 'g', count });
const product = (id, name, size, more = {}) => ({ id, gtin: id, name, conceptId: 'lip-balm', category: CARE, size, unit: "יח'", isWeighted: false, aliases: [], privateLabelOf: null, brand: null, ...more });
const row = (p, price) => ({ storeItemId: `S_${p.id}`, gtin: p.gtin, code: p.gtin, name: p.name, price, isWeighted: false, unit: "יח'", inStock: true, promotions: [] });

const shopper = product('7290116532776', 'שפתון לחות וזלין אורגינל', g(10), { brand: 'וזלין', basePrice: 13.9 });
const classic = product('4005808366392', 'לבלו שפתון לחות כחול קלאסי', null, { brand: 'לבלו' });
const scrub = product('4005900683908', 'שפתון לבלו סקראב רוז פראי 48 גרם', g(4.8), { brand: 'לבלו' });

test('lip-balm keeps the kinds lip-stick had: a scrub is its own kind, a care stick is the balm', () => {
  for (const [name, k] of [['וזלין מיני לשפתיים אורגינל', 'balm'], ['שפתון ליובש אוכמניות לבלו 48 גרם', 'balm'], [scrub.name, 'scrub'], [shopper.name, 'balm'], [classic.name, 'balm']]) {
    assert.equal(kind(name, 'lip-balm'), k, name);
  }
});

test('lip-balm: a lip scrub is not offered for a plain care stick; the plain care stick still is', () => {
  const missing = (candidate) => compatible({ product: shopper, candidate, requireSize: false, purpose: 'missing' });
  assert.equal(missing(scrub).ok, false);
  assert.equal(missing(scrub).reason, 'variant');
  assert.deepEqual(missing(classic), { ok: true });
  // lip-balm is in variant.unstatedExcept: a name with no flavour word is the plain stick, not "any flavour"
  assert.ok(r.variantUnstatedExcept.ids.has('lip-balm'));
  assert.equal(missing(product('4005900000001', 'שפתון ליובש אוכמניות לבלו 48 גרם', null, { brand: 'לבלו' })).reason, 'variant');
});

test('R3 line 94 at ramilevy: the classic Labello at 13.10 beats the cheaper scrub at 12.70', () => {
  _setConceptLookup((id) => (id === 'lip-balm' ? { id, sizeUnit: null } : null));
  try {
    const products = [shopper, classic, scrub];
    const mapping = new MappingEngine({ products, catalogs: { ramilevy: { items: [row(classic, 13.1), row(scrub, 12.7)] }, other: { items: [] } }, strictGtin: true });
    const args = { product: shopper, qty: 1, chainId: 'ramilevy', mapping, policy: 'cheapest', purpose: 'missing', referencePrice: shopper.basePrice };
    const list = findSubstitutes(args);
    assert.equal(list[0]?.product.id, classic.id);
    assert.equal(findSubstitute(args)?.product.id, classic.id);
    assert.ok(!list.some((e) => e.product.id === scrub.id), 'the scrub is another kind, not a stand-in');
  } finally { _setConceptLookup(null); }
});
