import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCollectionIndex, assembleCollectionIndex, splitItems, catalogRev } from '../assets/js/data/collection-index-model.js';

const item = (id, extra = {}) => ({ id, nom: `Objet ${id}`, prix: 10, dispo: 3, ...extra });
const partsOf = built => Object.fromEntries(built.parts.map(p => [p.id, p.data]));

test('aller-retour : l’index redonne exactement la collection, triée par id comme Firestore', () => {
  const items = [item('b'), item('A'), item('a'), item('c', { tags: ['x'], stats: { atk: 2 } })];
  const built = buildCollectionIndex(items);
  assert.equal(built.main.complete, true);
  assert.equal(built.main.count, 4);
  assert.deepEqual(assembleCollectionIndex(built.main, partsOf(built)).map(i => i.id), ['A', 'a', 'b', 'c']);
  assert.deepEqual(assembleCollectionIndex(built.main, partsOf(built)).find(i => i.id === 'c'), items[3]);
});

test('découpage en morceaux sous la limite de taille', () => {
  const items = Array.from({ length: 30 }, (_, n) => item(`i${String(n).padStart(2, '0')}`, { description: 'x'.repeat(200) }));
  const parts = splitItems(items, 2000);
  assert.ok(parts.length > 1);
  assert.equal(parts.flat().length, 30);
  for (const p of parts) assert.ok(JSON.stringify(p).length <= 2000 + p.length);
  assert.throws(() => splitItems([item('big', { description: 'y'.repeat(5000) })], 2000));
});

test('assemblage refusé si un morceau manque ou n’a pas la bonne révision', () => {
  const items = Array.from({ length: 20 }, (_, n) => item(`k${n}`, { description: 'z'.repeat(150) }));
  const built = buildCollectionIndex(items, 1500);
  const parts = partsOf(built);
  assert.ok(built.parts.length > 1);
  assert.equal(assembleCollectionIndex(built.main, { ...parts, [built.parts[1].id]: undefined }), null);
  assert.equal(assembleCollectionIndex(built.main, { ...parts, [built.parts[0].id]: { ...parts[built.parts[0].id], rev: 'autre' } }), null);
  assert.equal(assembleCollectionIndex({ ...built.main, complete: false }, parts), null);
  assert.equal(assembleCollectionIndex(null, parts), null);
});

test('un changement de stock ne modifie que le morceau concerné', () => {
  const items = Array.from({ length: 20 }, (_, n) => item(`k${String(n).padStart(2, '0')}`, { description: 'z'.repeat(150) }));
  const before = buildCollectionIndex(items, 1500);
  const after = buildCollectionIndex(items.map(i => (i.id === 'k15' ? { ...i, dispo: 2 } : i)), 1500);
  assert.notEqual(before.rev, after.rev);
  const changed = after.main.parts.filter((p, n) => p.rev !== before.main.parts[n]?.rev);
  assert.equal(changed.length, 1);
  assert.equal(catalogRev(items), catalogRev(items.map(i => ({ ...i }))));
});
