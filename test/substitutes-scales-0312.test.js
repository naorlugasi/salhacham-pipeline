// 3.12.2026 (backend, from QA R1): Osher Ad's closest list for "יין סגל לבן רג.ח.יבש" led with a sweet Moscato - every
// option was another kind and price broke the tie. rules.json variant.scales orders by how far a level is; scaleLevels
// (src/pricing/substituteRules.js) reports the level, never a refusal. Wine sweetness is the ruling-7 axis itself (`_axis`).
import test from 'node:test';
import assert from 'node:assert/strict';
import { scaleLevels, compileRules, kindsAreExact, variantSignature, rules } from '../src/pricing/substituteRules.js';

const level = (names, c = 'wine-white') => scaleLevels(Array.isArray(names) ? names : [names], c).sweetness;

test('sweetness: dry < semi-dry < semi-sweet < sweet, read the way the ruling-7 axis reads it', () => {
  assert.equal(level('יין לבן יבש'), 0);
  assert.equal(level('קאווה ברוט', 'wine-sparkling'), 0);
  assert.equal(level('יין סגל לבן רג.ח.יבש'), 1);
  assert.equal(level('יין חצי-יבש 750מ'), 1);
  assert.equal(level('מוסקטו חצי יבש'), 1, 'the stated level before the Moscato');
  assert.equal(level('יין לבן חצי מתוק'), 2, 'never also sweet');
  assert.equal(level('ברקן מוסקטו לבן'), 3);
  assert.equal(level('יין אדום מתוק קידוש', 'wine-red'), 3);
});

test('none or disagreeing names say nothing; a concept without a scale has none', () => {
  assert.equal(level('יין לבן'), null);
  assert.equal(level(['וינו לבן חצי יבש 750 מ"ל', 'יין וינו לבן יבש']), null);
  assert.equal(level(['וינו לבן חצי יבש 750 מ"ל', 'יין וינו לבן']), 1);
  assert.deepEqual(scaleLevels(['יין לבן יבש'], 'beer'), {});
});

test('a scale orders every level once; an _axis scale on a missing axis is no scale', () => {
  assert.throws(() => compileRules({ variant: { scales: { x: { s: { _order: ['a'], a: ['א'], b: ['ב'] } } } } }), /_order must list every level/);
  assert.throws(() => compileRules({ variant: { scales: { x: { s: { _order: ['a'], a: ['א'], _default: { c: ['ג'] } } } } } }), /not a level/);
  assert.equal(compileRules({ variant: { scales: { x: { s: { _axis: 'nope', _order: [] } } } } }).scalesByConcept.size, 0, 'no such axis: no scale');
});

test('ruling 7 as flags: wine kinds are exact, the sweetness axis is hard, a red sparkling wine is its own kind', () => {
  for (const c of ['wine-white', 'wine-red', 'wine-rose', 'wine-sparkling']) {
    assert.equal(kindsAreExact(c), true, c);
    assert.equal(rules().variantAxesByConcept.get(c).find((a) => a.id === 'sweetness').hard, true, c);
  }
  assert.equal(kindsAreExact('beer'), false);
  assert.ok(variantSignature('יין מבעבע אדום יבש', undefined, 'wine-sparkling').includes('kind:red'));
  assert.ok(!variantSignature('ארטמיבסקה יין מבעבע לבן מתוק', undefined, 'wine-sparkling').some((w) => w.startsWith('kind:')));
  assert.throws(() => compileRules({ variant: { axes: { x: { a: { _conflict: 'soft', v: ['ו'] } } } } }), /_conflict/);
});

// 3.12.2026 (main, on ruling 7 and Naor's 3.12 ruling on the closest list, option b): a white that states no sweetness and
// names a grape usually sold semi-dry ranks as semi-dry - ordering only, and scaleDetail says it was not stated.
test('a Riesling that states nothing ranks as semi-dry, flagged as not stated; a stated level always wins', async () => {
  const { scaleDetail } = await import('../src/pricing/substituteRules.js');
  assert.deepEqual(scaleDetail(['יין אקסלנס ריזלינג'], 'wine-white'), { sweetness: { level: 1, stated: false } });
  assert.deepEqual(scaleDetail(['אמרלד ריזלינג כרמל'], 'wine-white'), { sweetness: { level: 1, stated: false } });
  assert.deepEqual(scaleDetail(['גוורצטרמינר יבש'], 'wine-white'), { sweetness: { level: 0, stated: true } });
  assert.deepEqual(scaleDetail(['ריזלינג', 'ריזלינג חצי מתוק'], 'wine-white'), { sweetness: { level: 2, stated: true } });
  assert.deepEqual(scaleDetail(['יין לבן'], 'wine-white'), { sweetness: { level: null, stated: false } });
  assert.equal(level('יין אקסלנס ריזלינג'), 1);
  assert.equal(level('קברנה סוביניון', 'wine-red'), null, 'no default on the reds');
});

// 3.12.2026 (backend, after main applied ruling 7 to the closest list): sparkling colour as a hard axis.
test('wine-sparkling colour: a hard axis, rosé read first, an unstated colour passes', async () => {
  const { normalizeText } = await import('../src/catalog/matching.js');
  const axis = rules().variantAxesByConcept.get('wine-sparkling').find((a) => a.id === 'colour');
  assert.equal(axis.hard, true);
  assert.equal(axis.unknownPasses, true);
  const colour = (n) => axis.values.find((v) => v.res.some((re) => re.test(normalizeText(n))))?.id ?? null;
  assert.equal(colour('ארטמיבסקה יין מבעבע לבן מתוק'), 'white');
  assert.equal(colour('יין אדום מתוק מבעבע Buzz קריניאנו'), 'red');
  assert.equal(colour('אלגרו למברוסקו רוזה 750מ"ל מבעבע'), 'rose');
  assert.equal(colour("יין למברוסקו די לואיג'י רוסו דולצ'ה"), 'red');
  assert.equal(colour('יין פרוסקו ברוט'), null);
});

// 3.12.2026 (backend; main: "a stated other colour or type is another product"): the wine's type as a hard axis read from
// the kind groups themselves (_fromGroups), a wine stating no type being the plain one (_none).
test('wine type: a hard axis over the kind groups, plain when nothing is stated', async () => {
  const { compatible, compileRules } = await import('../src/pricing/substituteRules.js');
  for (const c of ['wine-white', 'wine-red', 'wine-rose', 'wine-sparkling']) {
    const axis = rules().variantAxesByConcept.get(c).find((a) => a.id === 'type');
    assert.equal(axis.hard, true, c);
    assert.equal(axis.noneAs, 'plain', c);
  }
  // (corrected the same day: product types only - styles and grapes are the `style` axis, which only ranks)
  const ids = (c, a) => rules().variantAxesByConcept.get(c).find((x) => x.id === a).values.map((v) => v.id);
  assert.deepEqual(ids('wine-sparkling', 'type'), ['gift-set', 'alcohol-free', 'grape-juice', 'cooler']);
  assert.deepEqual(ids('wine-white', 'type'), ['cooler', 'fortified', 'dessert']);
  assert.deepEqual(ids('wine-sparkling', 'style'), ['lambrusco', 'moscato', 'cava', 'prosecco', 'champagne']);
  assert.deepEqual(ids('wine-white', 'style'), ['sparkling', 'moscato']);
  const style = rules().variantAxesByConcept.get('wine-sparkling').find((x) => x.id === 'style');
  assert.equal(style.hard, undefined, 'a style only ranks');
  assert.equal(style.noneAs, undefined, 'an unstated style is unknown, not plain');
  const w = (name, c) => ({ name, conceptId: c, category: 'משקאות', isWeighted: false, size: { value: 750, unit: 'ml', count: 1 } });
  const ok = (a, b, c = 'wine-white') => compatible({ product: w(a, c), candidate: w(b, c), requireSize: true, purpose: 'missing' }).ok;
  assert.equal(ok('יין לבן יבש', 'סנגריה לבן יבש'), false, 'a cooler is no plain wine');
  assert.equal(ok('ארטמיבסקה יין מבעבע לבן מתוק', 'יין אדום מתוק מבעבע Buzz קריניאנו', 'wine-sparkling'), false);
  assert.equal(ok('ארטמיבסקה יין מבעבע לבן מתוק', 'יין מבעבע לבן מתוק', 'wine-sparkling'), true);
  assert.throws(() => compileRules({ variant: { groups: { x: { a: ['א'] } }, axes: { x: { t: { _fromGroups: { a: ['b'] } } } } } }), /is not a kind group/);
  // the list-only axes add no refusal to automatic stand-ins: ruling 7 there is the kind groups, exactly as before
  for (const c of ['wine-white', 'wine-red', 'wine-rose', 'wine-sparkling']) for (const a of ['type', 'style']) assert.equal(rules().variantAxesByConcept.get(c).find((x) => x.id === a).listOnly, true, `${c} ${a}`);
  assert.equal(ok('קאווה איבריקה לבן יבש750', 'יין מבעבע קודורניו קלאסיקו ברוט 750 מל', 'wine-sparkling'), true, 'a Cava against a plain brut: no kind apart, the style axis adds nothing');
  assert.equal(ok('יין לבן בציר מאוחר מתוק', 'יין לבן מוסקט מתוק'), true, 'both the dessert kind');
});
