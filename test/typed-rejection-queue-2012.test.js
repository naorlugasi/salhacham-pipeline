// 20.12.2026 (main session, after the per-chain vote A/B): the vote stays; a winner rejected by typed names is listed in
// data/review-queue.json every build ("typed-majority-lost" / "typed-minority-lost"), never changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { typedRejection, conceptVote } from '../scripts/build-products.mjs';

test('typedRejection: typed names rejecting the winner, with the chains behind each side (cut and identical names counted per chain)', () => {
  const vote = { winner: 'bread-other', ballots: [
    { name: 'מוראטו לחם עם שמן חמ', conceptId: 'bread-other', refused: [] },
    { name: 'לחם עם שמן חמניות ומ', conceptId: 'bread-other', refused: [] },
    { name: 'לחם מחמצת בסגנון אמריקאי מוראטו 550 גרם', conceptId: 'bread-sourdough', refused: ['bread-other'] },
    { name: 'מורטו לחם בריוש לבן 550 גר', conceptId: 'bread-brioche', refused: ['bread-other'] },
  ] };
  const named = [
    { chain: 'carrefour', name: 'מוראטו לחם עם שמן חמ' }, { chain: 'quik', name: 'מוראטו לחם עם שמן חמ' },
    { chain: 'keshet', name: 'לחם עם שמן חמניות ומ' }, { chain: 'mck', name: 'לחם עם שמן חמניות' },
    { chain: 'hazihinam', name: 'לחם מחמצת בסגנון אמריקאי' }, { chain: 'victory:online', name: 'לחם מחמצת בסגנון אמריקאי מוראטו' },
    { chain: 'shukcity', name: 'לחם מחמצת בסגנון אמריקאי מוראטו 550 גרם' }, { chain: 'tivtaam', name: 'מורטו לחם בריוש לבן 550 גר' },
  ];
  const r = typedRejection(named, vote);
  assert.deepEqual(r.rejecting, ['bread-brioche', 'bread-sourdough']);
  assert.deepEqual(r.winnerChains, ['carrefour', 'keshet', 'mck', 'quik']);
  assert.deepEqual(r.typedChains, ['hazihinam', 'shukcity', 'tivtaam', 'victory']);
  assert.equal(r.majority, true, '4 typed chains against 4');
  assert.equal(typedRejection(named.slice(0, 5), { ...vote, ballots: vote.ballots.slice(0, 3) }).majority, false, '1 typed chain against 4');
});

test('typedRejection: null without a winner or without a typed rejecting name; an untyped refusal is not one', () => {
  assert.equal(typedRejection([], { winner: null, ballots: [] }), null);
  assert.equal(typedRejection([{ chain: 'a', name: 'x' }], { winner: 'w', ballots: [{ name: 'x', conceptId: null, refused: ['w'] }] }), null);
  assert.equal(typedRejection([{ chain: 'a', name: 'x' }], { winner: 'w', ballots: [{ name: 'x', conceptId: 'w', refused: [] }] }), null);
});

test('on a real vote: Livo rye is not listed (no typed name rejects rye)', () => {
  const named = ['לחם אקסלוסיבי ברמן 1', 'לחם שיפון מלא אקסקלו', 'ליבו לחם אקסקלוסיבי', 'לחם שיפון ליבו 1 ק"ג', 'לחם ליבו אקסלוסיבי 1 ק"ג', 'לחם אקסקלוסיבי שיפ.מלא1ק']
    .map((name, i) => ({ chain: `c${i}`, name, brand: null }));
  const v = conceptVote(named);
  assert.equal(v.winner, 'bread-rye');
  assert.equal(typedRejection(named, v), null);
});

test('build wiring: queue items under both rules, a warn line, and the concept untouched', () => {
  const s = readFileSync(new URL('../scripts/build-products.mjs', import.meta.url), 'utf8');
  assert.match(s, /const rej = gtin \? typedRejection\(named, vote\) : null;\n  const keepRejection = \(\) => \{ if \(rej\) conceptVoteRejected\.set\(gtin, rej\); \};/);
  assert.match(s, /rule: majority \? 'typed-majority-lost' : 'typed-minority-lost'/);
  assert.match(s, /const items = \[\.\.\.checks\.items, \.\.\.attrsResult\.queueItems, \.\.\.verifiedConflictItems, \.\.\.typedItems[\],]/);
  assert.match(s, /warn: \$\{byRule\['typed-majority-lost'\] \?\? 0\} product\(s\) whose concept vote was won against typed names/);
});
