// QA OA6 (14.12.2026): big shells were swapped plain for coquillettes, and Osem tubes for macaroni or rigatoni,
// because those shapes shared one concept. Each shape a shopper would not swap blindly is its own concept in the
// pasta family, so the 3.11 ruling applies: a shape stands in for a shape with the other-family caveat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { concepts, assignConcept, resolveFamily } from '../src/catalog/concepts.js';

const list = concepts();
const is = (name, id) => assert.equal(assignConcept(name, list), id, name);

test('tubes, macaroni and rigatoni are three shapes', () => {
  is('פסטה צינורות מהדרין 500 גר פסטה אסם', 'pasta-tubes');
  is('פסטה צינורות ריגאטה', 'pasta-tubes');
  is('פסטה מקרוני 500 גרם', 'pasta-macaroni');
  is('ברילה מקרוני 500 גרם', 'pasta-macaroni');
  is("בילאג'יו פסטה ריגטוני טעמן 500 גרם", 'pasta-rigatoni');
  is("טורטיליוני 500 גר'", 'pasta-rigatoni');
  is('פסטה רינגטוני קצר 50', 'pasta-rigatoni');
});

test('small shells (coquillettes) are apart from shells', () => {
  is('פסטה צדפים גדולים אסם 500 גרם', 'pasta-shells-large'); // QA recheck 14.12 (8): large shells are for stuffing
  is('ברילה קונצילה ריגטה 500 גרם', 'pasta-shells');
  is('פסטה קוקילט 500 גרם', 'pasta-shells-small');
  is('פסטה צדפים קטנים אסם 500 גרם', 'pasta-shells-small');
});

test('the new shapes stay in the pasta family and carry the same grain kinds', () => {
  const r = JSON.parse(readFileSync(new URL('../config/substitutes/rules.json', import.meta.url), 'utf8'));
  for (const id of ['pasta-rigatoni', 'pasta-macaroni', 'pasta-shells-small']) {
    const c = list.find((x) => x.id === id); assert.ok(c, id);
    assert.equal(resolveFamily(c, list).id, 'pasta', id);
    assert.deepEqual(r.variant.groups[id], r.variant.groups['pasta-spaghetti'], id);
  }
});
