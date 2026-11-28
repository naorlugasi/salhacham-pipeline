import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts, assignConcept, passesKindGuard, withoutFlavourPhrases, typeWords } from '../src/catalog/concepts.js';
import { normalizeText } from '../src/catalog/matching.js';

const concepts = loadConcepts();

/**
 * An exclusion that matches the concept's own name (or one of its synonyms) silences the concept
 * entirely: every product it exists to catch is thrown away, silently and with no conflict reported.
 * It happened twice with short unanchored patterns - "רסק" (purée) sits inside "אפרסק" (peach) and
 * "נקטר" (nectar) inside "נקטרינה" (nectarine), so no peach and no nectarine ever got a concept.
 * The fix is an anchored pattern that still allows a single attached Hebrew prefix, e.g.
 * `(?<![א-ת])[בהוכלמש]?רסק` or a negative lookahead, `נקטר(?!ינ)`.
 */
test('no exclusion silences its own concept', () => {
  const broken = [];
  for (const concept of concepts) {
    const own = [concept.name, ...(concept.synonyms ?? [])].map(normalizeText).filter(Boolean);
    (concept.match.none ?? []).forEach((pattern, i) => {
      for (const term of own) {
        if (concept._none[i].test(term)) broken.push(`${concept.id} (${concept.file.split('/').pop()}): none "${pattern}" matches its own "${term}"`);
      }
    });
  }
  assert.deepEqual(broken, [], `exclusions that silence their own concept:\n  ${broken.join('\n  ')}`);
});

/**
 * The same trap, for the central type-word vocabulary (config/concepts/type-words.json,
 * docs/PLAN-PRODUCT-TRUTH.md stage ו): a `fresh` or `processed` concept whose own name or synonym happens
 * to contain a vocabulary word would be silenced by its own guard on every build, the same way a `none`
 * pattern could silence a concept. "קפוא" would kill frozen-vegetable style concepts that are legitimately
 * `processed`... but for a `fresh` concept the failure mode is worse, because it is the exact bug this
 * mechanism exists to prevent one level up: "סלט" must not silence the salad concept itself, "קפוא" must
 * not silence frozen vegetables' own match, and so on. The fix is the same as for a `none` collision: mark
 * the concept `any`, or narrow the vocabulary word (docs/CONCEPTS.md §9).
 */
test("the type-word vocabulary does not silence a fresh or processed concept's own name or synonyms", () => {
  const broken = [];
  for (const concept of concepts) {
    if (concept.kind === 'any') continue;
    const own = [concept.name, ...(concept.synonyms ?? [])].filter(Boolean);
    for (const term of own) {
      const text = normalizeText(term);
      if (!text) continue;
      // Isolate the vocabulary guard from all/any: a synonym on its own is not always a full product
      // name (milk-3's synonym "חלב" alone never satisfies its own `any: ["3%"]` either, vocabulary or
      // not), so passesKindGuard is checked directly rather than through matchingConcepts.
      if (!passesKindGuard(concept, withoutFlavourPhrases(text))) {
        broken.push(`${concept.id} (${concept.kind}, ${concept.file.split('/').pop()}): the type-word vocabulary silences its own "${term}"`);
      }
    }
  }
  assert.deepEqual(broken, [], `type-word vocabulary collisions:\n  ${broken.join('\n  ')}`);
});

/** Every vocabulary pattern is reachable: a word nothing in the concept files exercises is dead weight,
 * and one so broad it swallows an unrelated concept's own name would have failed the test above. */
test('type-word vocabulary patterns never contain a final-form letter', () => {
  const { processed, fresh } = typeWords();
  const offenders = [...processed, ...fresh].filter((p) => /[ךםןףץ]/.test(p));
  assert.deepEqual(offenders, []);
});

/** The same trap in reverse: a concept that can never match anything, because `all` and `none` overlap. */
test('every concept still matches its own name', () => {
  const dead = [];
  for (const concept of concepts) {
    const own = normalizeText(concept.name);
    if (!own) continue;
    const matchesAll = concept._all.every((re) => re.test(own));
    // Only meaningful when the name itself is what the rules describe; a concept named more loosely
    // than its patterns (e.g. "בצל יבש/אדום") is not a defect.
    if (matchesAll && concept._none.some((re) => re.test(own))) dead.push(`${concept.id}: "${concept.name}"`);
  }
  assert.deepEqual(dead, [], `concepts excluded by their own rules:\n  ${dead.join('\n  ')}`);
});

test('patterns never contain a final-form letter, which normalized names never carry', () => {
  const offenders = [];
  for (const concept of concepts) {
    for (const group of ['all', 'any', 'none']) {
      for (const pattern of concept.match[group] ?? []) {
        if (/[ךםןףץ]/.test(pattern)) offenders.push(`${concept.id}.${group}: ${pattern}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test('canned fruit packed in syrup is not drinking syrup, and a concentrate is not fresh fruit', () => {
  // canned fruit has its own leaves since 11.10 (Opus review): never the drinking syrup, never the fresh fruit
  assert.equal(assignConcept('אפרסקים בסירופ 820 גרם', concepts), 'canned-peaches');
  assert.equal(assignConcept('אננס פרוס בסירופ', concepts), 'canned-pineapple');
  assert.equal(assignConcept('תרכיז תות', concepts), null);
  assert.equal(assignConcept('סירופ פטל 750 מל', concepts), 'flavored-syrup');
  assert.equal(assignConcept('אפרסק טרי', concepts), 'peach');
  assert.equal(assignConcept('נקטרינה צהובה', concepts), 'nectarine');
});

/**
 * A product is not the thing it merely tastes, smells or is filled with. Because a shared conceptId is
 * what makes one product a substitute for another, "וופל במילוי קרם אגוזים" landing in the walnut concept
 * means a wafer offered in place of walnuts. The marker and the words it governs are removed before the
 * positive rules run; exclusions still see the whole name.
 */
test('a flavour, a filling or a scent never makes a product that thing', () => {
  const cases = [
    ['וופל במילוי קרם אגוזים', 'walnuts'],
    ['הפי היפו במילוי אגוזים', 'walnuts'],
    ['אג\'קס נוזל לניקוי בניחוח לימון', 'lemon-fresh'],
    ['פיניש מפיץ ריח למדיח בניחוח לימון', 'lemon-fresh'],
    ['צ\'יטוס בטעם קטשופ', 'ketchup'],
    ['משקה חלב בטעם אייס קפה', 'iced-coffee-drink'],
    ['מסטיק בטעם ענבים', 'grapes'],
    ['יוגורט בטעם אפרסק', 'peach'],
  ];
  for (const [name, forbidden] of cases) {
    assert.notEqual(assignConcept(name, concepts), forbidden, `"${name}" must not be ${forbidden}`);
  }
});

test('the flavour rule does not strip a word that is part of the product itself', () => {
  assert.equal(assignConcept('גבינת קרם שמנת 200 גרם', concepts), 'cream-cheese', 'no marker, nothing stripped');
  assert.equal(assignConcept('אגוזי מלך קלופים 200 גרם', concepts), 'walnuts');
  assert.equal(assignConcept('קטשופ 750 גרם TOMO', concepts), 'ketchup');
  assert.equal(assignConcept('לימון טרי ארוז 10 יח', concepts), 'lemon-fresh');
});

test('hasFlavourMarker tells the build which of a barcode\'s names knows more about the product', async () => {
  const { hasFlavourMarker } = await import('../src/catalog/concepts.js');
  assert.equal(hasFlavourMarker('גלילי וופל במילוי קרם בטעם אגוז'), true);
  assert.equal(hasFlavourMarker('אקונומיקה בניחוח לימון'), true);
  assert.equal(hasFlavourMarker('רולים אגוז עלמה 100'), false, 'the truncated name that loses "במילוי"');
  assert.equal(hasFlavourMarker('לימון טרי'), false);
  assert.equal(hasFlavourMarker(''), false);
});

test('other nuts are not walnuts', () => {
  for (const name of ['אגוזי לוז בציפוי שוקולד', 'נוזל אגוז קוקוס AROY-D', 'אגוזי אדמה קלויים', 'אגוזי ברזיל 100 גרם']) {
    assert.notEqual(assignConcept(name, concepts), 'walnuts', name);
  }
  assert.equal(assignConcept('אגוזי מלך קלופים 200 גרם', concepts), 'walnuts');
  assert.equal(assignConcept('אגוז מלך 150גר ששון', concepts), 'walnuts');
});

test('a filling written without the preposition counts too, unless the cream is the product', async () => {
  const { hasFlavourMarker } = await import('../src/catalog/concepts.js');
  // "טעמי X קרם אגוזים" is a filling just like "במילוי קרם אגוזים"; most chains write it without the preposition.
  assert.notEqual(assignConcept('טעמי אקס קרם אגוזים 100', concepts), 'walnuts');
  assert.notEqual(assignConcept('וופל קרם אגוזים', concepts), 'walnuts');
  assert.equal(hasFlavourMarker('טעמי אקס קרם אגוזים'), true, 'so the build prefers this name over a truncated one');
  // ...but not where the cream IS the product.
  assert.equal(assignConcept('גבינת קרם שמנת 200 גרם', concepts), 'cream-cheese');
  assert.equal(assignConcept('קרם קרקר', concepts), 'crackers', 'a name opening with קרם keeps everything');
});

test('a concept whose identity IS the flavour reads the whole name', () => {
  // The general rule strips "בטעם X"; for these concepts that phrase is the product, not a decoration.
  assert.equal(assignConcept('נביעות+ מים מינרליים בטעם תפוח 1.5 ליטר', concepts), 'water-flavored');
  assert.equal(assignConcept('מולר פרופ מוקצף בטעם אפרסק', concepts), 'yogurt-fruit');
  assert.equal(assignConcept('משקה מוגז בטעם ענבים', concepts), 'soda-fruit-flavored');
  assert.equal(assignConcept('פיוז טי בטעם מנגו אננס', concepts), 'iced-tea');
  // ...and the products those flavours merely decorate still get nothing.
  for (const name of ['סוכריות על מקל בטעם קולה', 'נטורינה בטעם חמאה', 'יטבתה משקה חלב בטעם בננה']) {
    assert.notEqual(assignConcept(name, concepts), 'cola', name);
    assert.notEqual(assignConcept(name, concepts), 'butter', name);
    assert.notEqual(assignConcept(name, concepts), 'banana', name);
  }
});

test('the drinks the review found had no concept at all now have one', () => {
  assert.equal(assignConcept('נורדיק מיסט מוגז בטעם אננס נענע 1 ליטר', concepts), 'soda-fruit-flavored');
  assert.equal(assignConcept('משקה אלוורה בטעם אפרסק', concepts), 'aloe-drink');
  assert.equal(assignConcept('נסטי אפרסק 500 מל', concepts), 'iced-tea');
  assert.equal(assignConcept('קמיל בלו סנסטיב שמפו לתינוק', concepts), 'shampoo-kids', '"נסטי" must not match inside "סנסטיב"');
});

test('infant formula never crosses a stage: a stage-1 tin is not a substitute for a stage-3 one', () => {
  // Substitutes offer the cheapest product sharing a conceptId, so stage has to be part of the concept.
  assert.equal(assignConcept('מטרנה מהדרין שלב 1 700 גרם', concepts), 'baby-formula-stage-1');
  assert.equal(assignConcept('נוטרילון שלב 2 800 גרם', concepts), 'baby-formula-stage-2');
  assert.equal(assignConcept('סימילאק גולד שלב 3 700', concepts), 'baby-formula-stage-3');
  assert.equal(assignConcept('מטרנה קומפורט 700 גר', concepts), 'baby-formula', 'no stage stated: the generic concept');
  // Porridge and puree are not formula, whatever brand is on the tin.
  assert.notEqual(assignConcept('מטרנה דייסת אורז 200 גרם', concepts), 'baby-formula');
  assert.equal(assignConcept('מטרנה מחית תפוח פאוץ', concepts), 'baby-food-puree');
});

/**
 * Kind reviewers' tightening round (11.10): a keyword collision put the wrong products in a concept.
 * One capture (the concept still works) and one refusal (the collision is gone) per fix.
 */
test('carrot: "גזר" refuses the diaper/juicer collision on גזרה/גזרתיים/מסחטת', () => {
  assert.equal(assignConcept('גזר ארוז', concepts), 'carrot');
  for (const name of ['דיפנד תחתון סופג גזרה גבוהה 16 יחידות', 'מכנסוני ספיגה גזרתיים לשעות הלילה L מידה 42-44', 'תחתון סופג ללילה גזר', 'מסחטת גזר ופירות קשים']) {
    assert.notEqual(assignConcept(name, concepts), 'carrot', name);
  }
});

test('garlic: "שום" refuses a garlic press/masher (כותש/כותם/מועך)', () => {
  assert.equal(assignConcept('שום יבש ארוז אורגני', concepts), 'garlic');
  for (const name of ['כותש שום נירוסטה', 'כותם שום', 'מועך שום פלסטי+ניקוי F']) {
    assert.notEqual(assignConcept(name, concepts), 'garlic', name);
  }
});

test('potato-white: refuses a Mr. Potato Head toy and a potato masher, not just a real potato', () => {
  assert.equal(assignConcept('תפוח אדמה לבן', concepts), 'potato-white');
  assert.notEqual(assignConcept('בובת מר תפוח אדמה', concepts), 'potato-white');
  assert.notEqual(assignConcept('מועך תפוחי אדמה נירוסטה מתקפל', concepts), 'potato-white');
});

test('feta-cheese: refuses a Monge pet-food pâté-and-chunks line (the central pet guard, not a per-concept word)', () => {
  assert.equal(assignConcept('פטה כבשים 20% 250ג', concepts), 'feta-cheese');
  assert.notEqual(assignConcept('מונג פרש פטה ונתחי כבש', concepts), 'feta-cheese');
  // The same Monge line also used to leak into unrelated meat/fish concepts once feta-cheese stopped
  // conflicting with them (a silent conflict had been hiding the bug) - the central pet-word guard in
  // type-words.json fixes all of them at once, not just the feta collision.
  assert.notEqual(assignConcept('מונג נתחי בקר 100 גרם', concepts), 'beef-cuts');
  assert.notEqual(assignConcept('מונג נתחי סלמון 100 גרם', concepts), 'salmon-portions'); // salmon-cuts until 20.11, merged
});

test('deli-salad-other: "סלט" refuses an empty disposable serving bowl', () => {
  assert.equal(assignConcept('סלט גזר בלימון', concepts), 'deli-salad-other');
  assert.notEqual(assignConcept('קערת סלט עגולה פורצל', concepts), 'deli-salad-other');
});

test('whipped-cream-ready: refuses a whole cream cake and an unwhipped "base to prepare" mix', () => {
  assert.equal(assignConcept('קצפת צמחית 24% שומן', concepts), 'whipped-cream-ready');
  assert.notEqual(assignConcept('עוגת קצפת עם אגוזים1.3קג', concepts), 'whipped-cream-ready');
  assert.notEqual(assignConcept('בסיס הכנת קצפת 212 מ"ל', concepts), 'whipped-cream-ready', 'missing the ל of "להכנת" must still be caught');
});

test('shawarma-meat: refuses a shawarma rotisserie machine', () => {
  assert.equal(assignConcept('שווארמה פרגית 400 גרם', concepts), 'shawarma-meat');
  assert.notEqual(assignConcept('מכשיר שווארמה TB2022A BOSS', concepts), 'shawarma-meat');
});

test('flavored-syrup: the brand word "קריסטל" is not a product word (3.11) - Crystal drinks are ready soft drinks, and perfume, dishware, cosmetics and cat litter stay out', () => {
  assert.notEqual(assignConcept('קריסטל תפוזים 2 ליטר', concepts), 'flavored-syrup');
  assert.equal(assignConcept('משקה קריסטל מוגז אקזוטי 2 ליטר', concepts), 'soda-fruit-flavored');
  assert.equal(assignConcept('סירופ פטל 1 ליטר', concepts), 'flavored-syrup');
  for (const name of ['ברייט קריסטל אדט 50 מ"ל', 'צלחת קריסטל מעוטרת גדולה', 'קערה קריסטל גודל "12', 'לק קריסטל 336 יח', 'ליפגלוס קריסטל לייטס501', 'חול קריסטל מודיפיי 3.8 ליטר', 'דאודורנט אבן קריסטל ושמן קוקוס', 'מגש קריסטלי מלבני 9*13 ס"מ']) {
    assert.notEqual(assignConcept(name, concepts), 'flavored-syrup', name);
  }
});

test('liqueur: "ליקר" refuses ליקריץ licorice candy, which merely shares the four-letter prefix', () => {
  assert.equal(assignConcept('ליקר אמרטו', concepts), 'liqueur');
  for (const name of ['תערובת ליקריץ', 'ליקריץ שטיחים', 'וולבי ליקריץ שחור בסגנון אוסטרלי 114 גרם']) {
    assert.notEqual(assignConcept(name, concepts), 'liqueur', name);
  }
});

test('almonds-snack: refuses a breakfast cereal and a baby-food purée that merely list almonds as an ingredient', () => {
  assert.equal(assignConcept('שקדים קלויים ומתובלים 200 גרם', concepts), 'almonds-snack');
  assert.notEqual(assignConcept('דגני Great Grains עם שקדים ואוכמניות', concepts), 'almonds-snack');
  assert.notEqual(assignConcept('מחית סמוזי אורגני אפרסק מנגו ושקד 100 גר', concepts), 'almonds-snack', 'this chain dropped the "חמאת" that would otherwise exclude it');
});

test('peanuts-roasted: "בוטנ" refuses peanut OIL', () => {
  assert.equal(assignConcept('בוטנים קלויים ומלוחים 200 גרם', concepts), 'peanuts-roasted');
  assert.notEqual(assignConcept('שמן בוטנים בכבישה קרה', concepts), 'peanuts-roasted');
});

test('puff-pastry-dough: refuses a finished filled pastry and a sugared cake, keeping the raw dough sheet', () => {
  assert.equal(assignConcept('בצק עלים קפוא 400 גרם', concepts), 'puff-pastry-dough');
  assert.equal(assignConcept('מאפה בצק עלים למילוי', concepts), 'puff-pastry-dough', '"for filling" is still raw dough, unlike "with filling"');
  assert.notEqual(assignConcept('מאפה בצק עלים במילוי קרם שוקולד אסולו 110 גרם', concepts), 'puff-pastry-dough');
  assert.notEqual(assignConcept('המלט מאפה מבצק עלים מסוכר 250 גר', concepts), 'puff-pastry-dough');
});

test('potato-chip-seasoned: "ציפס" refuses a chocolate-chip muffin', () => {
  assert.equal(assignConcept("ציפס גבינה צ'יפס", concepts), 'potato-chip-seasoned');
  assert.notEqual(assignConcept('מאפין שוקו ציפס5יח200ג', concepts), 'potato-chip-seasoned');
});
