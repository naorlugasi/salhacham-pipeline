// Receipt audit 20.11, round 9 (r9-tr-contract-retired-ids, 28.11.2026): a published product id that leaves
// products.json resolves to its successor through the additive `formerIds`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { attachFormerIds, loadRetiredIds, RETIRED_IDS_PATH } from '../scripts/build-products.mjs';
import { readFileSync } from 'node:fs';

const prod = (id, extra = {}) => ({ id, name: id, ...extra });
const cardOf = (conceptId) => prod(`c-${conceptId}`, { kind: 'concept', conceptId });

test('a barcode alias becomes a formerId of the twin that carries it', () => {
  const products = [prod('g111', { gtinAliases: ['222', '333'] }), prod('g444')];
  const r = attachFormerIds(products);
  assert.deepEqual(products[0].formerIds, ['g222', 'g333']);
  assert.equal('formerIds' in products[1], false, 'no formerIds key on a product nothing retired into');
  assert.equal(r.attached, 2);
});

test('a product folded into its weighed card is a formerId of the card', () => {
  const card = cardOf('cucumber');
  const folded = [prod('g555', { conceptId: 'cucumber' }), prod('g666', { conceptId: 'no-card' })];
  attachFormerIds([card], { folded });
  assert.deepEqual(card.formerIds, ['g555']);
});

test('a retired entry attaches to its successor; a null successor attaches nothing and counts as accounted', () => {
  const products = [cardOf('herb-thyme'), cardOf('salmon-portions')];
  const retired = {
    'c-thyme': { successor: 'c-herb-thyme', reason: 'split', date: '2026-11-28' },
    'c-sole': { successor: null, reason: 'no card', date: '2026-11-28' },
  };
  const r = attachFormerIds(products, { retired, previousIds: new Set(['c-thyme', 'c-sole', 'c-herb-thyme', 'c-salmon-portions']) });
  assert.deepEqual(products[0].formerIds, ['c-thyme']);
  assert.equal('formerIds' in products[1], false);
  assert.deepEqual(r.vanished, ['c-sole', 'c-thyme']);
  assert.deepEqual(r.unaccounted, [], 'both are accounted for');
});

test('a vanished id with no entry is reported, never thrown', () => {
  const products = [prod('g111', { gtinAliases: ['222'] }), prod('g1')];
  const r = attachFormerIds(products, { previousIds: new Set(['g1', 'g111', 'g222', 'g999', 'c-gone']) });
  assert.deepEqual(r.unaccounted, ['c-gone', 'g999'], 'g222 is covered by the alias, the other two are not');
  assert.deepEqual(r.problems, []);
});

test('no previous publish: the check is skipped, the fields are still attached', () => {
  const products = [prod('g111', { gtinAliases: ['222'] })];
  const r = attachFormerIds(products, { previousIds: null });
  assert.deepEqual(r.vanished, []);
  assert.deepEqual(products[0].formerIds, ['g222']);
});

test('stale or dangling entries are problems: a retired id that is a product again, a successor that is not built', () => {
  const products = [prod('c-a')];
  const r = attachFormerIds(products, { retired: { 'c-a': { successor: 'c-b' }, 'c-old': { successor: 'c-missing' } } });
  assert.equal(r.problems.length, 2);
  assert.equal('formerIds' in products[0], false);
});

test('an id that is a product is never its own or anyone\'s former id; the list is sorted and unique', () => {
  const products = [prod('g1', { gtinAliases: ['2', '2', '1', '3'] }), prod('g3')];
  attachFormerIds(products);
  assert.deepEqual(products[0].formerIds, ['g2'], 'g1 is itself, g3 is a live product');
});

test('config/products/retired-ids.json: every entry has a reason and a date, and a successor that is a string or null', () => {
  const retired = loadRetiredIds(RETIRED_IDS_PATH);
  assert.ok(JSON.parse(readFileSync(RETIRED_IDS_PATH, 'utf8')).version);
  for (const [id, e] of Object.entries(retired)) {
    assert.match(id, /^[cg][\w-]+$/);
    assert.ok(e.successor === null || typeof e.successor === 'string', id);
    assert.ok(e.reason?.length > 10, `${id} needs a reason`);
    assert.match(e.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.notEqual(e.successor, id);
  }
  // c-sole left the list 17.12.2026: the weighed sole card is built again (4 chain families), so its entry was stale.
  for (const id of ['c-salmon-cuts', 'c-salmon-cuts-frozen', 'c-rice-white', 'c-thyme']) assert.ok(id in retired, id);
  assert.ok(!('c-sole' in retired), 'c-sole is a product again');
});
