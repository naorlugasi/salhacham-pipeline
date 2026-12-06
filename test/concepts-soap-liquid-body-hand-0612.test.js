import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConcepts, assignConcept, matchingConcepts } from '../src/catalog/concepts.js';
import { conceptVote, yieldToStatedKind } from '../scripts/build-products.mjs';

/**
 * 6.12.2026 - "סבון נוזלי" between the shower shelf and the hand-soap shelf (main session's check of the other-line offer
 * Dove body wash -> "סבון נוזלי פלמוליב 500": chp lists that barcode as a shower cream, so the offer stands).
 * The name decides: "לגוף" is a body wash, "ידיים" a hand soap, "ללא סבון" a soapless wash, bare "סבון נוזלי" stays generic.
 * Every name is a real chain name of the 6.12 catalogs.
 */
const concepts = loadConcepts();
const is = (name, id) => assert.equal(assignConcept(name, concepts), id, `${name} -> ${id}`);
const isNot = (name, id) => assert.ok(!matchingConcepts(name, concepts).some((c) => c.id === id), `${name} is not ${id}`);
const vote = (...names) => {
  const v = conceptVote(names.map((name) => ({ name, brand: null })), concepts);
  return v.winner ? yieldToStatedKind(v.winner, v.stated, concepts, v.against) : null;
};

test('a liquid soap that says "לגוף" is a body wash; a soapless one stays soapless', () => {
  for (const name of ['סבון נוזלי פלמוליב לגוף 500 מ"ל', 'סבון נוזלי פלמוליב לגוף 500 מ"ל אדמונית ורד', 'סבון נוזלי לגוף ניחוח אקזוטי', 'פלמוליב סבון גוף לומינוס בניחוח קרמל פיסטוק']) is(name, 'body-wash');
  is('אל סבון נוזלי לגוף בניחוח אקזוטי', 'liquid-hand-soap-general');
  // the barcode of the offer: one chain says body, one says shower cream, two say only liquid soap
  assert.equal(vote('סבון נוזלי פלמוליב לגוף 500 מ"ל', 'סבון נוזלי בניחוח חלב שקדים פלמוליב 500 מ"ל', 'פלמוליב נטורלס סבון נוזלי 500 כתום', 'פלמוליב תחליב רחצה ש'), 'body-wash');
});

test('a wash "for the hands" is a hand soap whatever else the name says', () => {
  is('קרמה תחליב רחצה לניקוי וטיפוח הידיים מלפפון ואלוורה', 'hand-soap');
  is('קרמה סבון ידיים מלפפון ואלוורה', 'hand-soap');
  is('תחליב רחצה דאב 500 מ"ל', 'body-wash');
});

test('bare "סבון נוזלי" states neither shelf and stays generic; a scent word (olives, green tea) is not the product', () => {
  for (const name of ['סבון נוזלי פלמוליב זיתים 750 מ"ל', 'סבון נוזלי תה ירוק של דר ברונר', 'סבון נוזלי בניחוח ורדים', 'פלמוליב סבון נוזלי סגול משאבה 750 מ"ל']) is(name, 'soap-liquid');
  is('פלמוליב סבון מוצק ירוק זית רבעיות 4*90 ג', 'soap-bar');
  isNot('סבון מוצק נטורלס זיתים ואלוורה', 'olives');
  is('זיתים ירוקים מגולענים 560 גרם', 'olives');
});

test('"סבון ללא סבון" is the soapless wash, and a barcode one chain calls "אל סבון" is soapless', () => {
  is('דרמפון סבון ללא סבון', 'liquid-hand-soap-general');
  assert.equal(vote('סבון נוזלי דרמופון 1', 'דרמפון סבון ללא סבון', 'אל סבון נוזלי רגיל דרמפון 1 ליטר', 'דרמפון סבון נוזלי 1 ל'), 'liquid-hand-soap-general');
});

test('things for soap and bath foam are not liquid soap', () => {
  for (const name of ['דיספנסר לסבון נוזלי יח', 'בקבוק לסבון נוזלי+מת']) isNot(name, 'soap-liquid');
  for (const name of ['קצף אמבט בת אורן 500', 'סבון נוזלי לאמבט בת']) is(name, 'bath-foam');
  is('אל סבון וקצף אמבט ד"ר פישר קידס 750 מ"ל', 'liquid-hand-soap-general');
});
