import test from 'node:test';
import assert from 'node:assert/strict';
import { watchTableCatalog, catalogChanges, releaseTableCatalogs, releaseIdleTableCatalog } from '../assets/js/data/table-catalog-streams.js';

function setup(t) {
  const page = new EventTarget();
  globalThis.document = page;
  t.after(() => { releaseTableCatalogs(); delete globalThis.document; });
  const calls = [], stops = [], seen = [];
  const connect = (next, error) => {
    const id = calls.push({ next, error });
    return () => stops.push(id);
  };
  const open = (key = 'scènes') => watchTableCatalog(key, connect,
    (snap, replay) => seen.push(catalogChanges(snap, replay).map(ch => ch.doc.id)),
    err => seen.push(err.message));
  const packet = (ids, changes = ids, metadata = {}) => ({
    size:ids.length, metadata, docs:ids.map(id => ({ id })),
    docChanges:() => changes.map(id => ({ type:'modified', doc:{ id } })),
  });
  return { page, calls, stops, seen, open, packet };
}

test('retour immédiat du MJ : rejoue toute la régie à jour, pas le dernier delta seul', async t => {
  const { open, calls, stops, seen, packet } = setup(t);
  const close = open();
  calls[0].next(packet(['a','b']));
  close();
  calls[0].next(packet(['a','b','c'], ['c']));
  open();
  await Promise.resolve();
  calls[0].next(packet(['a','b','c'], ['b']));
  assert.deepEqual(seen, [['a','b'], ['a','b','c'], ['b']]);
  assert.equal(calls.length, 1);
  assert.deepEqual(stops, []);
});

test('journal : un aperçu en veille est remplacé, jamais en parallèle de l’historique', t => {
  const { open, calls, stops, packet } = setup(t);
  const close = open('aperçu');
  calls[0].next(packet(['a','b']));
  releaseIdleTableCatalog('aperçu');
  assert.deepEqual(stops, []);
  close();
  releaseIdleTableCatalog('aperçu');
  assert.deepEqual(stops, [1]);
  const leave = open('historique');
  calls[1].next(packet(['a','b','c']));
  leave();
  calls[1].next(packet(['a','b','c'], [], {fromCache:true}));
  assert.deepEqual(stops,[1,2], 'une coupure met fin au rejeu');
});

test('pas de reprise issue du seul cache local ou avant la confirmation d’une écriture', t => {
  const { open, calls, stops, packet } = setup(t);
  for (const metadata of [{ fromCache:true }, { hasPendingWrites:true }]) {
    const close = open();
    calls.at(-1).next(packet(['a'], [], metadata));
    close();
  }
  assert.deepEqual(stops, [1,2]);
});

test('coupe le flux inactif si la table bouge ou si l’onglet est masqué', t => {
  const { open, calls, stops, packet, page } = setup(t);
  const closePlayers = open('PJ');
  const closePages = open();
  calls[0].next(packet(['a']));
  calls[1].next(packet(['b']));
  closePlayers();
  closePages();
  calls[0].next(packet(['a','b','c','d']));
  assert.deepEqual(stops, [1]);
  page.hidden = true;
  page.dispatchEvent(new Event('visibilitychange'));
  assert.deepEqual(stops, [1,2]);
});

test('déconnexion et changement de campagne : aucun ancien callback ni rejeu en attente', async t => {
  const { open, calls, stops, seen, packet } = setup(t);
  const close = open();
  calls[0].next(packet(['a']));
  close();
  open();
  releaseTableCatalogs();
  open();
  calls[0].next(packet(['ancien']));
  calls[1].next(packet(['b']));
  await Promise.resolve();
  assert.deepEqual(seen, [['a'],['b']]);
  assert.deepEqual(stops, [1]);
});

test('fiche ciblée : une suppression est livrée, y compris au client suivant', async t => {
  const { calls, stops, seen } = setup(t);
  const open = () => watchTableCatalog('créature', next => {
    calls.push(next);
    return () => stops.push('créature');
  }, row => seen.push(row));
  const leave = open();
  calls[0](null);
  const leave2 = open();
  await Promise.resolve();
  assert.deepEqual(seen, [null,null]);
  calls[0]({ ca:16 });
  leave(true);
  assert.deepEqual(stops, []);
  leave2();
  calls[0](null);
  assert.deepEqual(stops, ['créature']);
});

test('le catalogue complet remplace une écoute de fiche sans délai de grâce', t => {
  const { open, calls, stops, packet } = setup(t);
  const close = open();
  calls[0].next(packet(['a']));
  close(true);
  assert.deepEqual(stops, [1]);
});
