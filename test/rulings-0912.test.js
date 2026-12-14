// Naor 9.12.2026: spirits across brands are confirm-only; a mix is its own kind for a mix line (list-only);
// kids shampoo is not regular shampoo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compatible, rules } from '../src/pricing/substituteRules.js';

const whisky = (gtin, name, brand) => ({ gtin, name, brand, conceptId: 'whiskey', category: 'משקאות', size: { value: 700, unit: 'ml', count: 1 } });
const base = { requireSize: true, sizeUnit: 'ml', sameSizeUnit: true, qty: 1 };

test('spirits across brands are the shopper\'s to confirm, both routes (Naor 9.12.2026)', () => {
  const a = whisky('1', 'וויסקי סקוטי 700 מ"ל', 'גלנפידיך');
  const b = whisky('2', 'וויסקי סקוטי 700 מ"ל', 'ג\'וני ווקר');
  for (const purpose of ['missing', 'cheaper']) {
    const v = compatible({ ...base, product: a, candidate: b, purpose });
    if (!v.ok) continue;
    assert.equal(v.confirmOnly, true, purpose);
    assert.ok(v.caveats.includes('other-line'));
  }
  const unknown = compatible({ ...base, product: a, candidate: { ...b, brand: null }, purpose: 'missing' });
  assert.equal(unknown.ok && unknown.confirmOnly, true, 'an unknown brand is not the same brand');
  const same = compatible({ ...base, product: a, candidate: { ...b, brand: 'גלנפידיך' }, purpose: 'missing' });
  assert.equal(!!same.confirmOnly, false, 'the same brand is judged as before');
});

test('a mix is a list-only kind of a mix line; kids shampoo is out of the shampoo family (Naor 9.12.2026)', () => {
  const r = rules();
  for (const c of ['health-mix', 'nuts-mix']) assert.deepEqual(r.variantAxesByConcept.get(c).map((a) => [a.id, !!a.listOnly]), [['mix', true]]);
  const raw = JSON.parse(readFileSync(new URL('../config/substitutes/rules.json', import.meta.url), 'utf8'));
  assert.ok(raw.families.shampoo.without.includes('shampoo-kids'));
});

test('another line of the same spirits brand needs approval too; the same line in another size does not (Naor 14.12.2026)', () => {
  const black = whisky('3', 'ג\'וני ווקר בלאק לייבל ויסקי סקוטי 700 מ"ל', 'ג\'וני ווקר');
  const red = whisky('4', 'ג\'וני ווקר רד לייבל ויסקי סקוטי 700 מ"ל', 'ג\'וני ווקר');
  const v = compatible({ ...base, product: black, candidate: red, purpose: 'missing' });
  assert.equal(v.ok && v.confirmOnly, true);
  assert.ok(v.caveats.includes('other-line'));
  const litre = { ...black, gtin: '5', name: 'ג\'וני ווקר בלאק לייבל ויסקי סקוטי 1 ליטר', size: { value: 1000, unit: 'ml', count: 1 } };
  const s = compatible({ ...base, product: black, candidate: litre, purpose: 'missing' });
  assert.equal(s.ok, true);
  assert.equal((s.caveats ?? []).includes('other-line'), false, 'the same line in another size is judged as before');
});

test('produce: a count of pieces against a weighed bag is the shopper\'s pick, not a multipack (14.12.2026, QA OA10)', () => {
  const heads = { gtin: '5827076685376', name: 'שום יבש יחידה', conceptId: 'garlic', category: 'ירקות ופירות', size: { value: 1, unit: 'unit', count: 4 } };
  const bag = { gtin: '7293556389962', name: 'שום לבן (סולו) ארוז', conceptId: 'garlic', category: 'ירקות ופירות', size: { value: 250, unit: 'g', count: 1 } };
  const v = compatible({ product: heads, candidate: bag, requireSize: false, sizeUnit: null, purpose: 'missing', qty: 1 });
  assert.equal(v.ok, true);
  assert.ok(v.caveats.includes('size-unknown'));
  assert.equal(v.confirmOnly, true);
  assert.equal(compatible({ product: heads, candidate: bag, requireSize: false, sizeUnit: null, purpose: 'cheaper', qty: 1 }).reason, 'pack', 'never a cheaper offer');
  // outside produce a pack of three is still no stand-in for one
  const dye = (gtin, size) => ({ gtin, name: 'צבע לשיער', conceptId: 'hair-color', category: 'טיפוח ויופי', size });
  assert.equal(compatible({ product: dye('1', { value: 155, unit: 'ml', count: 1 }), candidate: dye('2', { value: 1, unit: 'unit', count: 3 }), requireSize: false, sizeUnit: null, purpose: 'missing', qty: 1 }).reason, 'pack');
});

test('kids against adult is a kind in every brush concept; a character brush is a kids brush (14.12.2026, QA OA9)', () => {
  const head = (gtin, name) => ({ gtin, name, conceptId: 'toothbrush-head', category: 'ניקיון וטואלטיקה', size: { value: 1, unit: 'unit', count: 4 } });
  const kids = head('8006540805237', 'אורל בי ראש חשמלי לילדים ספיידרמן 4 יח');
  const adult = head('7290108359398', 'אורביטול ראשים למברשת שיניים חשמלית פרו אקטיב 4 יחידות');
  const frozen = head('4210201385233', '4 ראש מברשת שיניים חשמלית פרוזן');
  const args = { requireSize: false, sizeUnit: null, purpose: 'missing', qty: 1 };
  assert.equal(compatible({ ...args, product: kids, candidate: adult }).ok, false);
  assert.equal(compatible({ ...args, product: adult, candidate: frozen }).ok, false, 'a character is a kids brush');
  assert.equal(compatible({ ...args, product: kids, candidate: frozen }).ok, true, 'kids for kids');
});

test('14.12: brush heads and electric brushes of another brand are confirm-only (Naor "Yes, all of them")', async () => {
  const { compatible, rules } = await import('../src/pricing/substituteRules.js');
  const a = { name: '4 ראש אורל בי ראש חשמלי סנסיטיב', brand: 'אורל בי', conceptId: 'toothbrush-head', category: 'ניקיון וטואלטיקה', size: { value: 4, unit: 'unit', count: 4 } };
  const b = { name: "אורביטול ראשי מברשת חשמלית פרו אקטיב 4 יח' שחור", brand: 'אורביטול', conceptId: 'toothbrush-head', category: 'ניקיון וטואלטיקה', size: { value: 4, unit: 'unit', count: 4 } };
  for (const purpose of ['missing', 'cheaper']) {
    const v = compatible({ product: a, candidate: b, requireSize: false, purpose, candidateName: b.name }, rules());
    assert.equal(v.ok, true);
    assert.equal(v.confirmOnly, true);
  }
});

test('14.12: sweet sodas across brand are confirm-only; challah flour is another purpose (Naor "Yes, as recommended")', async () => {
  const { compatible, rules } = await import('../src/pricing/substituteRules.js');
  const cat = 'משקאות';
  const coke = { name: 'קוקה קולה זירו 1.5 ליטר', brand: 'קוקה קולה', conceptId: 'soda-cola-diet', category: cat, size: { value: 1500, unit: 'ml' } };
  const pepsi = { name: 'פפסי מקס 1.5 ליטר', brand: 'פפסי', conceptId: 'soda-cola-diet', category: cat, size: { value: 1500, unit: 'ml' } };
  const fc = 'אפייה ובישול';
  const challah = { name: 'קמח חלה נפלאות 1 ק"ג', brand: 'נפלאות', conceptId: 'flour-white', category: fc, size: { value: 1000, unit: 'g' } };
  const plain = { name: 'קמח חיטה לבן מנופה 1 ק"ג', brand: 'נפלאות', conceptId: 'flour-white', category: fc, size: { value: 1000, unit: 'g' } };
  for (const purpose of ['missing', 'cheaper']) {
    for (const [a, b] of [[coke, pepsi], [challah, plain]]) {
      const v = compatible({ product: a, candidate: b, requireSize: false, purpose, candidateName: b.name }, rules());
      assert.equal(v.ok, true, `${a.name} → ${b.name} ${purpose}`);
      assert.equal(v.confirmOnly, true, `${a.name} → ${b.name} ${purpose}`);
    }
  }
});

test('14.12: milk-fed veal ("עגל חלב") against plain beef is another kind, confirm-only; "עגל" alone is plain beef', async () => {
  const { compatible, rules } = await import('../src/pricing/substituteRules.js');
  const beef = (name) => ({ name, brand: null, conceptId: 'beef-osso-buco', category: 'בשר ועוף', isWeighted: true, size: null });
  const veal = beef('אוסובוקו עגל חלב טרי'), calf = beef('אוסבוקו עגלה טרי'), plain = beef('אוסובוקו בקר טרי');
  for (const purpose of ['missing', 'cheaper']) {
    const v = compatible({ product: calf, candidate: veal, requireSize: false, purpose, candidateName: veal.name }, rules());
    assert.equal(v.ok, true); assert.equal(v.confirmOnly, true); assert.ok(v.caveats.includes('other-kind'));
    const p = compatible({ product: calf, candidate: plain, requireSize: false, purpose, candidateName: plain.name }, rules());
    assert.equal(p.ok, true); assert.ok(!p.confirmOnly, purpose);
  }
});
