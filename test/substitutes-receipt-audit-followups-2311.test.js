import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadConcepts } from '../src/catalog/concepts.js';
import { compatible, variantSignature, formSignature, dietSignature, conceptPolicy, rules, RULES_FILE } from '../src/pricing/substituteRules.js';

/**
 * 23.11.2026 - receipt audit, phase 2 (step r1-en-rules-followups): rules.json follows the concept tree. The tree
 * round retired ids (cream-sweet, salmon-cuts, salmon-cuts-frozen, wet-wipes-surface), moved products between
 * leaves (the Reva-LeSheva rolls into wafers-rolls, 59 surface wipes into cleaning-wipes, 16 barcodes into
 * icecream-multipack) and added one (asparagus-canned). A rule keyed by an id the tree no longer has does nothing
 * and says the case is handled; a product that moved lost the words its old leaf read. Every name below is a real
 * chain or catalogue name.
 */
const r = rules();
const raw = JSON.parse(readFileSync(RULES_FILE, 'utf8'));
const concepts = loadConcepts();
const categoryOf = new Map(concepts.map((c) => [c.id, c.category]));
const sig = (name, conceptId) => variantSignature(name, r, conceptId);
const kind = (name, conceptId) => sig(name, conceptId).find((w) => w.startsWith('kind:'))?.slice(5) ?? null;
const kinds = (conceptId, table) => { for (const [name, k] of table) assert.equal(kind(name, conceptId), k, `${conceptId}: ${name} -> ${k}`); };
const g = (value, count = 1) => ({ value, unit: 'g', count });
const ml = (value, count = 1) => ({ value, unit: 'ml', count });
const pack = (conceptId, name, size, more = {}) => ({ name, conceptId, category: categoryOf.get(conceptId), isWeighted: false, size, ...more });
const missing = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: true, purpose: 'missing', ...more });
const cheaper = (product, candidate, more = {}) => compatible({ product, candidate, requireSize: true, purpose: 'cheaper', ...more });

test('rules.json: no section names a concept the tree does not have, or one it keeps only as a retired shell', () => {
  // The standing rule "a concept rename is followed through rules.json", for every section that is keyed by a
  // concept id (the kinds / kind-words / axes / form tests each cover their own section; this one covers them all,
  // so a new section has one place to be added). A `retired` shell keeps an id alive for a file that still names
  // it - this file must not be that file.
  const live = new Set(concepts.filter((c) => !c.retired).map((c) => c.id));
  const departments = new Set(concepts.map((c) => c.category));
  const dead = [];
  const check = (where, id, { prefix = false, department = false } = {}) => {
    if (id.startsWith('_')) return;
    if (prefix && id.endsWith('*')) { if (![...live].some((x) => x.startsWith(id.slice(0, -1)))) dead.push(`${where}: ${id}`); return; }
    if (department && departments.has(id)) return;
    if (!live.has(id)) dead.push(`${where}: ${id}`);
  };
  for (const id of Object.keys(raw.conceptPolicy)) check('conceptPolicy', id);
  for (const id of Object.keys(raw.confirmOnly ?? {})) check('confirmOnly', id);
  for (const section of ['_unstated', '_notAForm']) for (const id of Object.keys(raw.form[section])) check(`form.${section}`, id, { department: true });
  for (const section of ['concepts', 'groups', 'axes', 'exempt', 'kindIsFlavour']) for (const id of Object.keys(raw.variant[section])) check(`variant.${section}`, id);
  for (const id of raw.variant.groupsOnly) check('variant.groupsOnly', id);
  for (const id of raw.variant.unstatedExcept) check('variant.unstatedExcept', id, { prefix: true });
  for (const id of raw.variant.unstated) check('variant.unstated', id, { department: true });
  for (const id of Object.keys(raw.nearest)) check('nearest', id);
  for (const id of Object.keys(raw.nearestPieces ?? {})) check('nearestPieces', id);
  for (const [key, entry] of Object.entries(raw.families)) for (const id of entry.without ?? []) check(`families.${key}.without`, id);
  assert.deepEqual(dead, []);
  // the ids this round retired, by name: none of them is a key anywhere in the file
  const text = readFileSync(RULES_FILE, 'utf8');
  for (const id of ['cream-sweet', 'salmon-cuts', 'salmon-cuts-frozen', 'wet-wipes-surface']) assert.ok(!text.includes(`"${id}"`), `${id} is still named`);
});

test('the policies this step must not touch are as they were (rulings 7 and 4)', () => {
  // Ruling 7 (22.11.2026, step r2-en-policy-wine-capsules): wine and coffee capsules are 'confirm' now (rules.json
  // confirmOnly; the file keeps them 'none' for an older engine). Panty liners were not part of ruling 7; owner
  // ruling 11 (27.11.2026, step r7-en-ruling11-16-policies) gave them and sanitary pads the same policy.
  for (const id of ['wine-red', 'wine-white', 'wine-rose', 'coffee-capsules', 'panty-liners', 'sanitary-pads']) assert.equal(conceptPolicy(id, r), 'confirm', id);
  for (const id of ['wine-red', 'wine-white', 'wine-rose', 'coffee-capsules', 'panty-liners', 'sanitary-pads']) assert.equal(raw.conceptPolicy[id], 'none', id);
  assert.equal(raw.priceBand, 2);
  assert.equal(raw.sizeTolerance, 0.25);
});

test('whipping cream: "מתוקה" is the cream itself, the fat percent still keeps 32% from 38%', () => {
  const tara = pack('whipping-cream', 'שמנת מתוקה 32% עמידה בבקבוק טרה 250 מ"ל', ml(250));
  assert.deepEqual(sig(tara.name, 'whipping-cream'), []);
  assert.deepEqual(sig('שמנת להקצפה32%-שף לבן250', 'whipping-cream'), []);
  assert.deepEqual(missing(tara, pack('whipping-cream', 'שמנת עמידה להקצפה 32% השף הלבן 250 מ"ל', ml(250))), { ok: true });
  assert.deepEqual(cheaper(pack('whipping-cream', 'שמנת עמידה להקצפה 32% השף הלבן 250 מ"ל', ml(250)), tara), { ok: true });
  // ruling 10 (22.11.2026): for a line the chain cannot fill, another fat percent is the nearest-percent offer
  assert.deepEqual(missing(tara, pack('whipping-cream', 'יטבתה שמנת להקצפה 38% 250 מ"ל', ml(250))), { ok: true, caveats: ['other-percent'], percentGap: 6 });
  assert.equal(cheaper(tara, pack('whipping-cream', 'יטבתה שמנת להקצפה 38% 250 מ"ל', ml(250))).reason, 'percent');
  // outside the concept the word is still a taste
  assert.deepEqual(sig('שמנת מתוקה', 'cooking-cream'), ['מתוק']);
});

test('wafer leaves: "וופל" is the product\'s own noun, a filled wafer is a wafer, and the parent\'s flavour words came along', () => {
  const tortit = pack('wafers-rolls', 'רבע לשבע טורטית לבנה עלית 120 גרם', g(120), { brand: 'רבע לשבע' });
  const halva = pack('wafers-rolls', 'רבע לשבע גלילי ופל במילוי קרם בטעם חלבה', g(120), { brand: 'רבע לשבע' });
  assert.deepEqual(formSignature(halva.name, r), ['wafer'], 'the word is still read');
  // same brand, same size, another filling: offered with the caveat (the existing same-brand softening)
  assert.deepEqual(missing(tortit, halva), { ok: true, caveats: ['other-flavour'] });
  // another brand's filling: refused until 22.11.2026, the last-resort offer under rulings 5 and 6 (one difference)
  // review 27.11.2026 (rulings 5 and 6): another brand's other flavour is offered only in a variant.crossBrandFlavour concept
  assert.equal(missing(tortit, pack('wafers-rolls', 'גלילי ופל שוקולד 100 גרם', g(100), { brand: 'גילרו' })).reason, 'variant');
  // and never for a cheaper offer
  assert.equal(cheaper(tortit, halva).reason, 'variant');
  // "במילוי" / "ממולאות" is not a flavour of a roll; the hollow roll sold for filling is still its own kind
  assert.deepEqual(sig('גלילי וופל במילוי קרם בטעם שוקולד', 'wafers-rolls'), sig('גלילי ופל שוקולד 100 גרם', 'wafers-rolls'));
  assert.deepEqual(missing(pack('wafers-rolls', 'גלילי וופל במילוי קרם בטעם שוקולד', g(100)), pack('wafers-rolls', 'גלילי ופל שוקולד 100 גרם', g(100))), { ok: true });
  assert.equal(kind('גלילי וופל למילוי 15', 'wafers-rolls'), 'hollow');
  assert.equal(missing(pack('wafers-rolls', 'גליליות וופל ממולאות', g(150)), pack('wafers-rolls', 'גלילי וופל למילוי 15', g(150))).reason, 'variant');
  // cubes: neither "וופל" nor "קוביות" is a second form
  assert.deepEqual(missing(pack('wafers-cubes', 'וופל קוארדטיני במילוי קרם תות 250 גרם', g(250)), pack('wafers-cubes', 'קוביות וופל במילוי קרם תות', g(250))), { ok: true });
  assert.deepEqual(sig('קוביות וופל קואדרטיני Quadratini טירמיסו', 'wafers-cubes'), ['טירמיסו']);
  // a wafer that omits the word against one that writes it
  assert.deepEqual(missing(pack('wafers', 'לואקר מיניס 150גרם שוקולד פרווה', g(150)), pack('wafers', 'וופל לואקר שוקולד 150 גרם', g(150))), { ok: true });
  // with the form word gone, the kinds of the catch-all must know every spelling: the cake sheet and the Dutch waffle
  kinds('wafers', [['עלי וואפל לעוגה 90 גרם', 'thin-sheet'], ['דפי וופל עגולים 100 גרם', 'thin-sheet'], ['המלט וופל הולנדי 390 גרם שקית', 'stroopwafel'], ['וופל ממולא בטעם קרמל בסגנון הולנדי 272 ג', 'stroopwafel'], ['לואקר מיניס 150גרם אגוז פרווה', null]]);
  // outside the wafer leaves the word is still a form (a chocolate bar with biscuit is not the plain bar) - except in
  // chocolate-filled-snack since ruling 5 (22.11.2026), where 'ביסקוויט' is the filling of a Click bag: a kind-word,
  // never softened from another brand
  assert.equal(missing(pack('chocolate-bar-milk', 'שוקולד חלב 100 גרם', g(100)), pack('chocolate-bar-milk', 'שוקולד חלב ביסקוויט 100 גרם', g(100))).reason, 'form');
  assert.equal(missing(pack('chocolate-filled-snack', 'חטיף שוקולד 100 גרם', g(100)), pack('chocolate-filled-snack', 'חטיף שוקולד ביסקוויט 100 גרם', g(100))).reason, 'variant');
});

test('gluten-free is read from the abbreviation לל"ג as from the words: a wafer leaf without its form word still keeps the gluten-free wafer apart', () => {
  // Review of this step (23.11): with "וופל" no longer a form in the wafer leaves, the form word was the only thing
  // that had kept a Schär gluten-free wafer from the ordinary ones. 149 names of the 19.11 catalogue write לל"ג
  // (ללג once normalised, with or without a space before the weight) and none of them was read as a diet.
  for (const name of ['וופל ציפוי שוקולד ופיצפוצי אורז לל"ג', 'עוגיות סנדויץ ללג300גרין', 'בורקס גבינה לל"ג500 גרין', 'סולת מתירס לבן "לל"ג350ג', 'לחם צרפתי ללג 500ג גרין']) {
    assert.deepEqual(dietSignature(name, r), ['gluten-free'], name);
  }
  assert.deepEqual(dietSignature('סקיני רוטב צילי מתוק ללת"ס לל"ג 330 מ"ל', r), ['gluten-free', 'sugar-free']);
  assert.deepEqual(dietSignature('לאגו וופל מילוי קרם קקאו בציפוי', r), []);
  const schar = pack('wafers-chocolate-coated', 'וופל ציפוי שוקולד ופיצפוצי אורז לל"ג', g(105));
  const lago = pack('wafers-chocolate-coated', 'לאגו וופל מילוי קרם קקאו בציפוי', g(96), { brand: 'לאגו' });
  const milka = pack('wafers-chocolate-coated', 'וופלים ממולאים בקרם קקאו ומצופים שוקולד חלב', g(150), { brand: 'מילקה' });
  // the three offers the step had let in: cheaper at one chain, for a missing line at two
  assert.equal(cheaper(schar, lago).reason, 'diet');
  assert.equal(missing(schar, lago).reason, 'diet');
  assert.equal(missing(schar, milka).reason, 'diet');
  // and the other way round, as for every diet: the gluten-free wafer is not the stand-in for an ordinary one
  assert.equal(missing(lago, schar).reason, 'diet');
  // the wafers themselves still pair without the form word (what the step was for)
  assert.deepEqual(missing(lago, milka), { ok: true, caveats: ['other-size'] });
  // the abbreviation and the words are one diet: a gluten-free bourekas gets the other gluten-free one, not the wheat one
  const green = pack('bourekas-frozen', 'בורקס גבינה לל"ג500 גרין', g(500));
  assert.deepEqual(missing(green, pack('bourekas-frozen', 'אריאל ללא גלוטן- בורקס גבינה 500 גר', g(500))), { ok: true });
  assert.deepEqual(missing(pack('bourekas-frozen', 'אריאל ללא גלוטן- בורקס גבינה 500 גר', g(500)), green), { ok: true });
  assert.equal(missing(green, pack('bourekas-frozen', 'בורקס שוק גבינה 600 גרם', g(600))).reason, 'diet');
  // finding 225: the Elite bars print לל"ג at one chain and not at the next. Inside the chocolate-bar leaves the
  // label is no variant (diet._notADiet), so the cornflakes bar keeps the same brand's bars as stand-ins whether or
  // not their name carries it; the name itself is still read (the catalogue's attrs.diet)
  const cornflakes = pack('chocolate-bar-milk', 'שוקולד פרה חלב קורנפלקס לל"ג 100 גרם', g(100), { brand: 'פרה' });
  assert.deepEqual(dietSignature(cornflakes.name, r), ['gluten-free']);
  assert.deepEqual(dietSignature(cornflakes.name, r, 'chocolate-bar-milk'), []);
  const rice = pack('chocolate-bar-milk', 'שוקולד חלב עם פצפוצי אורז פרה 100 גרם', g(100), { brand: 'פרה' });
  const plain = pack('chocolate-bar-milk', 'שוקולד פרה חלב 100 גרם בד"צ לל"ג', g(100), { brand: 'פרה' });
  assert.notEqual(missing(cornflakes, rice).reason, 'diet');
  assert.notEqual(missing(cornflakes, plain).reason, 'diet');
  assert.deepEqual(missing(cornflakes, rice), missing(cornflakes, plain));
  // only the label named for the leaf is dropped: a sugar-free bar is still its own product there
  assert.equal(missing(cornflakes, pack('chocolate-bar-milk', 'שוקולד חלב ללא סוכר 100 גרם', g(100))).reason, 'diet');
  // and the exemption is the leaf's, not the word's: the same label on a wafer is a product of its own (above)
  assert.deepEqual(dietSignature(schar.name, r, 'wafers-chocolate-coated'), ['gluten-free']);
  // not in chocolate-bar-white (review 26.11): the gluten-free star mix there is a line of its own, with its own
  // barcode, and the ordinary stars are no stand-in for it, nor it for them
  const starsGf = pack('chocolate-bar-white', 'מיקס כוכבים ללא גלוטן מצופים שוקולד חלב ולבן', g(55), { brand: 'כרמית' });
  const stars = pack('chocolate-bar-white', 'מיקס כוכבים מצופים שוקולד חלב ולבן', g(55), { brand: 'כרמית' });
  assert.deepEqual(dietSignature(starsGf.name, r, 'chocolate-bar-white'), ['gluten-free']);
  assert.equal(missing(starsGf, stars).reason, 'diet');
  assert.equal(cheaper(starsGf, stars).reason, 'diet');
  assert.equal(missing(stars, starsGf).reason, 'diet');
});

test('rusks: "פת קלויה" is the toast itself, not a roast level', () => {
  const toast = pack('rusks', 'פת קלויה עם שומשום אסם 100 גר טוסטעים אס', g(100));
  assert.deepEqual(formSignature(toast.name, r), ['roasted']);
  assert.deepEqual(missing(toast, pack('rusks', 'צנימים 250 גרם', g(250))), { ok: true, caveats: ['other-size'] });
  assert.deepEqual(missing(pack('rusks', 'צנימים 250 גרם', g(250)), pack('rusks', 'טוסטעים פת קלויה 250 גרם', g(250))), { ok: true });
  // coffee and cornflakes: the same word, the same answer
  assert.deepEqual(missing(pack('coffee-ground', 'קפה טחון 250 גרם', g(250)), pack('coffee-ground', 'קפה קלוי וטחון 250 גרם', g(250))), { ok: true });
  assert.deepEqual(missing(pack('cereal-cornflakes', 'דגני בוקר קלוגס קורנפלקס 500 גרם', g(500)), pack('cereal-cornflakes', 'פתיתי תירס קלויים 500 גרם', g(500))), { ok: true });
  // the word is a form everywhere else: a roasted-pepper salad against a pepper salad
  assert.equal(missing(pack('deli-salad-other', 'סלט פלפלים 250 גרם', g(250)), pack('deli-salad-other', 'סלט פלפלים קלויים 250 גרם', g(250))).reason, 'form');
});

test('the texture or colour of a coating is not a flavour: "בציפוי פריך", "בציפוי זהוב"', () => {
  assert.deepEqual(sig('מיני שניצלונים בציפוי פריך מאמא עוף 500 גרם', 'chicken-nuggets'), []);
  assert.deepEqual(sig('שניצלוני עוף בציפוי זהוב', 'chicken-nuggets'), []);
  assert.deepEqual(sig('חטיפי כרובית בציפוי פריך', 'cauliflower-snack'), []);
  const mini = pack('chicken-nuggets', 'מיני שניצלונים בציפוי פריך מאמא עוף 500 גרם', g(500), { brand: 'מאמא עוף' });
  assert.deepEqual(missing(mini, pack('chicken-nuggets', 'שניצלונים עוף טוב 600 גרם', g(600), { brand: 'עוף טוב' })), { ok: true });
  // what a coating is MADE of is still read. 29.11.2026 (receipt audit 317, fin-engine; rules.json variant.groups
  // chicken-nuggets, as cookies-savory): a sesame or a corn coating is another KIND against the plain one, so not even
  // the same brand's sesame pack softens it (ruling 5: flavour softening never softens a kind difference)
  assert.deepEqual(sig('שניצלונים בציפוי שומשום מיני מיני דק מאמא עוף 500 גרם', 'chicken-nuggets'), ['kind:sesame', 'שומשומ']);
  assert.equal(missing(mini, pack('chicken-nuggets', 'שניצלונים בציפוי שומשום מיני מיני דק מאמא עוף 500 גרם', g(500), { brand: 'מאמא עוף' })).reason, 'variant');
  const corn = pack('chicken-nuggets', 'קריספי סטיקס תירס 500 גרם זוגלובק', g(500), { brand: 'זוגלובק' });
  assert.equal(missing(corn, pack('chicken-nuggets', 'שניצלונים עוף טוב 600 גרם', g(600), { brand: 'עוף טוב' })).reason, 'variant', 'a corn stick is not a plain nugget');
  assert.equal(missing(corn, pack('chicken-nuggets', 'קריספי סטיקס שומשום 600 גרם', g(600), { brand: 'עוף טוב' })).reason, 'variant', 'nor a sesame one');
  assert.ok(sig('שניצלונים ציפוי שומש', 'chicken-nuggets').includes('kind:sesame'), 'a chain name cut inside the word is still the sesame kind');
  // review 27.11.2026 (rulings 5 and 6): another brand's other flavour is offered only in a variant.crossBrandFlavour concept
  assert.equal(missing(mini, pack('chicken-nuggets', 'שניצלונים בציפוי שומשום 500 גרם', g(500), { brand: 'עוף טוב' })).reason, 'variant');
  assert.equal(cheaper(mini, pack('chicken-nuggets', 'שניצלונים בציפוי שומשום 500 גרם', g(500), { brand: 'עוף טוב' })).reason, 'variant');
  assert.ok(sig('בוטנים בציפוי שוקולד', 'peanuts-roasted').includes('שוקולד'));
  // "כדורי פירה בציפוי פריך" lost the word that kept it from the fries: the mash shapes are a kind of their own
  kinds('fries-frozen', [['תפוגן סמיילי 500 גרם', 'mash-shapes'], ["תפוגן צ'יפס סמיילי - כדורי פירה בציפוי פריך", 'mash-shapes'], ['ציפס זיגזג קפוא 1.5', null], ["צ'יפס בטטה 1 ק\"ג", 'sweet-potato']]);
});

test('cleaning-wipes: the surface is the kind, and it is read before "disinfect"', () => {
  kinds('cleaning-wipes', [
    ['מטליות לחות לרצפה ניקול 10 יחידות', 'floor'], ['מגבונים לניקוי רצפות 10 יחידות', 'floor'], ['מטליות לחות לניקוי הריצפה 70*40 ס"מ, 10 יח', 'floor'],
    ['קוויק מטליות לחות לניקוי וחיטוי רצפות', 'floor'], ['מטליות לחיטוי ולניקוי רצפות 70*40 + פתח למגב', 'floor'],
    ['מטליות לחות לניקוי פרקט ניקול 10 יחידות', 'parquet'], ['פוליויקס מטליות ענק לחות לפרקט סנו 10 יחידות', 'parquet'],
    ['מטליות לחות לטיפול במוצרי עור', 'leather'], ['מטליות לחות לניקוי והברקת רהיטים', 'furniture'],
    ['מטליות לחות לשיש ניחוח מרכך כביסה ניקול', 'marble'], ['קוויק מגבונים לניקוי כללי בעיצוב שיש לבן בניחוח מלון יוקרה', null],
    ['מטליות לניקוי וחיטוי אמבטיות ניקול 50 יח', 'bath'], ['סנובון מגבונים לניקוי וחיטוי מושב האסלה', 'toilet'],
    ['מגבוני אלכוגל ד"ר פישר לניקוי משטחים 60', 'disinfect'], ['מגבוני קוויק דוחה אבק ניחוח מרכך 50 יח', 'dust'],
    ['biovibe מגבונים לניקוי שומנים 60 דף', 'grease'], ['מגבונים לניקוי עפעפיים', 'eyelid'],
    ['מטליות לחות לניקוי כללי ניקול 50 יחידות', null], ['דלי מגבונים לניקוי כללי (400 יח\') רמי לוי', null],
  ]);
  const units = (count) => ({ value: 1, unit: 'unit', count });
  const general = pack('cleaning-wipes', 'מטליות לחות לניקוי כללי ניקול 50 יחידות', units(50));
  assert.equal(missing(general, pack('cleaning-wipes', 'מטליות לחות לטיפול במוצרי עור', units(50))).reason, 'variant');
  // the kind is read from the chain's own name of the candidate too: one barcode is a marble wipe at the chain that says so
  const nicole = pack('cleaning-wipes', 'מטליות לחות לניקוי כ', units(50));
  assert.equal(missing(general, nicole, { candidateName: 'מטליות לחות לשיש ניחוח מרכך כביסה ניקול' }).reason, 'variant');
  assert.equal(missing(general, nicole, { candidateName: 'מטליות לחות לניקוי 50 יח ניקול' }).ok, true);
  assert.equal(missing(pack('cleaning-wipes', 'מגבונים לניקוי רצפות 10 יחידות', units(10)), pack('cleaning-wipes', 'מטליות לחות לניקוי פרקט ניקול 10 יחידות', units(10))).reason, 'variant');
  assert.deepEqual(missing(pack('cleaning-wipes', 'מגבונים לניקוי רצפות 10 יחידות', units(10)), pack('cleaning-wipes', 'מטליות לחות לרצפה ניקול 10 יחידות', units(10))), { ok: true });
});

test('icecream-multipack: a cone and an ice-cream sandwich are kinds; the tub\'s kinds came along', () => {
  kinds('icecream-multipack', [
    ['מאגדת טילון קורנטו קלאסי וניל 6 יח שטראוס', 'cone'], ['גלידת טילון ריאו 5 יחידות', 'cone'],
    ['לוטוס גלידה סנדוויץ 4 יחידות', 'sandwich'], ["אריזה מאגדת סנדוויץ' גלידת שמנת משובחת YUKKI וניל", 'sandwich'],
    ["מאגדת גלידת שמנת משובחת BISCWICH וניל סנדבי'ץ", 'sandwich'], ['מארז קסטה בטעם שוקו וניל שטראוס 8*50 גרם', 'sandwich'],
    ['חמישיית גלידה סניקרס', null], ['מאגדת שלגוני לה פרוטה מנגו 5 יח', null], ['מאגדת ארטיק שוקולד בננה 5*80 גרם', null],
  ]);
  for (const id of Object.keys(raw.variant.groups['icecream-tub'])) assert.ok(raw.variant.groups['icecream-multipack'][id], `icecream-multipack lost the tub's kind ${id}`);
  // the protein kind is read from the word "חלבון", which every name of the Turbo line states - not from the brand
  for (const id of ['icecream-tub', 'icecream-multipack']) {
    assert.equal(kind('טורבו גלידת חלבון בטעם פיסטוק 150 גרם', id), 'protein');
    assert.ok(!raw.variant.groups[id].protein.some((w) => w.includes('טורבו')), `${id}: a brand name is not a kind word`);
  }
});

test('corn-snack-other: onion, sour cream and onion, shawarma and falafel are flavours whether or not the name says "בטעם"', () => {
  const s = (name) => sig(name, 'corn-snack-other');
  assert.deepEqual(s('קראנצוס בצל 55 גרם'), s('כיפלי בטעם בצל 70 גרם-בד"ץ'));
  assert.deepEqual(s('קראנצוס בצל 55 גרם'), ['בצל']);
  assert.deepEqual(s('ציטוס קראנצ שמנת בצל 65ג'), s("צ'יטוס קראנצ'י בטעם שמנת בצל - פרווה"));
  assert.deepEqual(s('דוריטוס שווארמה 185 גר'), s('חטיף דוריטוס בטעם שווארמה'));
  assert.deepEqual(s('דוריטוס החמוצים של השווארמה 55ג'), s('חטיף דוריטוס בטעם החמוצים של השווארמה'));
  assert.notDeepEqual(s('דוריטוס שווארמה 185 גר'), s('דוריטוס החמוצים של השווארמה 55ג'));
  assert.deepEqual(s('קראנצוס פלאפל 55 גרם'), ['פלאפל']);
  assert.deepEqual(s('דוריטוס טבעי 70 גרם'), []);
});
