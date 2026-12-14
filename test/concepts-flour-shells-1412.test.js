// 14.12.2026, pipeline and QA findings: flour-white holds only wheat flour; xanthan gum is not a baking
// improver; large shells for stuffing are their own concept. docs/CONCEPTS.md section 37.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { concepts, assignConcept } from '../src/catalog/concepts.js';

const list = concepts();
const is = (name, id) => assert.equal(assignConcept(name, list), id, name);
const not = (name, id) => assert.notEqual(assignConcept(name, list), id, name);

test('flour-white holds wheat flour only', () => {
  is('קמח לבן 1 קג', 'flour-white');
  is('קמח בהיר ללא צורך בניפוי 1 קג שטיבל', 'flour-white');
  is('תחליף קמח ללא גלוטן ברילי 1 ק"ג', 'flour-gluten-free');
  is('אסם קמח תופח ללא גלו', 'flour-gluten-free');
  is('קאפוטו קמח ללא גלוטן 1', 'flour-gluten-free');
  is('קמח טפיוקה טבעי ללא גלוטן 400 גרם', 'flour-tapioca');
  is('קמח ברוקולי 100% ירק', 'flour-vegetable');
  is('קמח עדשים כתומות GFREE', 'flour-lentil');
  is('קמח שקדים ללא גלוטן 400 גרם', 'flour-almond');
  not('פס קייבסקי ללא קמח 300 ג', 'flour-white');
  not('נפת קמח IDEALE', 'flour-white');
});

test('xanthan gum is a thickener, not a baking improver', () => {
  is('קסנטאן גאם - משפר לישה ומרקם, משפר אפיה', 'xanthan-gum');
  is('משפר אפייה ביתי 30 גרם', 'baking-improver');
});

test('large shells for stuffing are not regular shells', () => {
  is('פסטה צדפים גדולים אסם 500 גרם', 'pasta-shells-large');
  is('פסטה קונכיות גדולת 500 גרם', 'pasta-shells-large');
  is('פסטה קונציליוני 1881', 'pasta-shells-large');
  is('ברילה קונצילה ריגטה 500 גרם', 'pasta-shells');
  is('פסטה צדפים ריסקוסה 500', 'pasta-shells');
});
