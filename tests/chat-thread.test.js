import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createMessageThread } from '../assets/js/features/chat/chat-thread.js';

// Faux Firestore : requête `orderBy('at', 'desc')` + limit / startAt / endAt,
// listeners rappelés à chaque changement, lectures comptées comme le SDK
// (résultat complet à l'ouverture, puis documents changés).
function fakeStore(count) {
  let docs = Array.from({ length: count }, (_, i) => ({ id: `m${i + 1}`, at: i + 1, text: '' }));
  const listeners = new Set();
  let reads = 0;
  const resultOf = ({ max, startAtDoc }) => {
    let desc = [...docs].sort((a, b) => b.at - a.at);
    if (startAtDoc) desc = desc.filter(d => d.at <= startAtDoc.at);
    return desc.slice(0, max);
  };
  const deliver = (l, first) => {
    const desc = resultOf(l.range);
    const rows = desc.map(d => ({ ...d })).reverse();
    const key = JSON.stringify(rows);
    if (!first && key === l.last) return;
    const before = new Map((l.lastRows || []).map(r => [r.id, JSON.stringify(r)]));
    reads += first ? Math.max(1, rows.length) : rows.filter(r => before.get(r.id) !== JSON.stringify(r)).length;
    l.last = key; l.lastRows = rows;
    l.onList(rows, desc.length ? { id: desc.at(-1).id, at: desc.at(-1).at } : null);
  };
  return {
    watches: [],
    get reads() { return reads; },
    get open() { return listeners.size; },
    failNext: null,      // 'throw' | 'error' : la prochaine écoute échoue
    watch(range, onList, onError) {
      const mode = this.failNext; this.failNext = null;
      if (mode === 'throw') throw new Error('curseur invalide');
      const l = { range, onList, onError };
      this.watches.push(range);
      if (mode === 'error') { onError(Object.assign(new Error('refus'), { code: 'permission-denied' })); return () => {}; }
      listeners.add(l);
      deliver(l, true);
      return () => listeners.delete(l);
    },
    failWhere(match, code = 'permission-denied') { [...listeners].filter(l => match(l.range)).forEach(l => { listeners.delete(l); l.onError(Object.assign(new Error(code), { code })); }); },
    failAll(code = 'permission-denied') { [...listeners].forEach(l => { listeners.delete(l); l.onError(Object.assign(new Error(code), { code })); }); },
    change(fn) { docs = fn(docs); [...listeners].forEach(l => deliver(l, false)); },
  };
}

function setup(count = 100, { canUseCursor } = {}) {
  const store = fakeStore(count);
  let changes = 0;
  const errors = [];
  const thread = createMessageThread({
    watch: store.watch.bind(store), pageSize: 40, canUseCursor, onChange: () => { changes++; }, onError: err => errors.push(err),
  });
  thread.start();
  const ids = () => thread.messages().map(m => m.at);
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  return { store, thread, ids, range, errors, changes: () => changes };
}

test('« Messages plus anciens » ne relit que la nouvelle page, la tête reste en place', () => {
  const { store, thread, ids, range } = setup();
  assert.deepEqual(ids(), range(61, 100));
  assert.equal(thread.hasMore(), true);
  assert.equal(store.reads, 40);

  assert.equal(thread.loadMore(), true);
  assert.deepEqual(ids(), range(21, 100));
  assert.equal(store.reads, 81, '41 lectures (page + curseur) au lieu de 80');
  assert.equal(thread.hasMore(), true);

  thread.loadMore();
  assert.deepEqual(ids(), range(1, 100));
  assert.equal(thread.hasMore(), false);
  assert.equal(store.reads, 102, 'au lieu de 40 + 80 + 120 = 240 avec la limite croissante');
  assert.equal(store.watches.filter(r => r.max === 40 && !r.startAtDoc).length, 1, 'tête abonnée une seule fois');
  assert.equal(thread.loadMore(), false, 'rien de plus ancien');
});

test('les pages anciennes restent réactives (édition, suppression)', () => {
  const { store, thread, ids } = setup();
  thread.loadMore();
  store.change(docs => docs.map(d => d.id === 'm30' ? { ...d, text: 'édité' } : d));
  assert.equal(thread.messages().find(m => m.id === 'm30').text, 'édité');
  store.change(docs => docs.filter(d => d.id !== 'm45'));
  assert.equal(ids().includes(45), false);
  assert.deepEqual(ids().slice(0, 2), [20, 21], 'la page se complète d’un message plus ancien, sans trou');
});

test('de nouveaux messages font glisser la tête : une fenêtre bornée reprend tout l’affiché, sans trou', () => {
  const { store, thread, ids, range } = setup();
  thread.loadMore();
  store.change(docs => [...docs, { id: 'm101', at: 101, text: '' }, { id: 'm102', at: 102, text: '' }]);
  assert.deepEqual(ids(), range(23, 102), 'fenêtre de 80 = tête + 1 page, qui glisse comme avant');
  assert.equal(store.watches.at(-1).max, 80);
  assert.equal(store.open, 1, 'pages fermées, une seule écoute');
  store.change(docs => [...docs, ...range(103, 150).map(at => ({ id: `m${at}`, at, text: '' }))]);
  assert.equal(ids().length, 80, 'toujours bornée');
  assert.equal(thread.hasMore(), true);
  thread.loadMore();
  assert.deepEqual(ids(), range(31, 150), 'la pagination repart du bas de la fenêtre');
});

test('2e glissement après une autre page : la fenêtre ne rétrécit pas', () => {
  const { store, thread, ids, range } = setup(200);
  thread.loadMore();                                                    // 121..200
  store.change(docs => [...docs, { id: 'm201', at: 201, text: '' }]);   // fenêtre 80 : 122..201
  thread.loadMore();                                                    // + 82..122
  assert.deepEqual(ids(), range(82, 201));
  store.change(docs => [...docs, { id: 'm202', at: 202, text: '' }]);
  assert.equal(store.watches.at(-1).max, 120, '80 + 40 : rien de l’affiché ne disparaît');
  assert.deepEqual(ids(), range(83, 202));
});

test('pendant le remplacement de la tête, pas de clic sur l’ancien curseur', () => {
  const store = fakeStore(100);
  let deferred = null;
  const thread = createMessageThread({
    pageSize: 40,
    watch: (range, onList, onError) => {
      if (range.max === 80) { deferred = () => store.watch(range, onList, onError); return () => {}; }
      return store.watch(range, onList, onError);
    },
  });
  thread.start();
  thread.loadMore();
  store.change(docs => [...docs, { id: 'm101', at: 101, text: '' }]);
  assert.equal(thread.hasMore(), false);
  assert.equal(thread.loadMore(), false);
  deferred();
  assert.equal(thread.hasMore(), true);
});

test('page intermédiaire refusée : elle et les plus anciennes sont fermées, sans trou', () => {
  const { store, thread, ids, range } = setup(200);
  thread.loadMore();                       // 121..161
  thread.loadMore();                       // 81..121
  assert.deepEqual(ids(), range(81, 200));
  assert.equal(store.open, 3);
  // La 1re page (121..161) est refusée : la 2e (plus ancienne) doit partir aussi.
  store.failWhere(range => range.startAtDoc?.id === 'm161');
  assert.deepEqual(ids(), range(161, 200));
  assert.equal(store.open, 1);
  assert.equal(thread.hasMore(), true);
  thread.loadMore();
  assert.deepEqual(ids(), range(121, 200));
});

test('l’ordre de la requête est conservé (pas de retri sur l’heure locale)', () => {
  // Envoi local en attente : Firestore le range en dernier malgré une heure estimée en retard.
  const rows = [{ id: 'm1', at: 1 }, { id: 'm2', at: 2 }, { id: 'local', at: 0 }];
  const thread = createMessageThread({ watch: (_range, onList) => { onList(rows, { id: 'm1' }); return () => {}; }, pageSize: 40 });
  thread.start();
  assert.deepEqual(thread.messages().map(m => m.id), ['m1', 'm2', 'local']);
});

test('curseur non confirmé, écoute qui lève ou page refusée : rien ne se bloque', () => {
  let pending = true;
  const a = setup(100, { canUseCursor: () => !pending });
  assert.equal(a.thread.loadMore(), false, 'curseur local en attente');
  assert.equal(a.thread.hasMore(), true, 'bouton toujours là');
  pending = false;
  a.store.failNext = 'throw';
  assert.equal(a.thread.loadMore(), false);
  assert.equal(a.thread.hasMore(), true);
  a.store.failNext = 'error';
  a.thread.loadMore();
  assert.equal(a.thread.hasMore(), true, 'page refusée retirée, on peut réessayer');
  assert.deepEqual(a.ids(), a.range(61, 100));
  assert.equal(a.thread.loadMore(), true);
  assert.deepEqual(a.ids(), a.range(21, 100));
  assert.equal(a.errors.length, 2);
});

test('tête refusée : fil marqué en échec ; remise au chaud = tête seule', () => {
  const { store, thread, ids, range } = setup();
  thread.loadMore();
  thread.trimToHead();
  assert.deepEqual(ids(), range(61, 100));
  assert.equal(store.open, 1);
  assert.equal(thread.hasMore(), true);
  thread.loadMore();
  assert.equal(store.open, 2);
  store.failWhere(range => !range.startAtDoc);
  assert.equal(thread.failed(), true);
  assert.equal(store.open, 0, 'pages fermées avec la tête');
  assert.equal(thread.hasMore(), false);
  assert.equal(thread.loadMore(), false);
});

test('sans page chargée, la tête glisse normalement (pas de ré-ancrage)', () => {
  const { store, ids, range } = setup();
  store.change(docs => [...docs, { id: 'm101', at: 101, text: '' }]);
  assert.deepEqual(ids(), range(62, 101));
  assert.equal(store.watches.length, 1);
});

test('arrêter le fil ferme tous ses abonnements et ne notifie plus', () => {
  const { store, thread, changes } = setup();
  thread.loadMore();
  assert.equal(store.open, 2);
  const before = changes();
  thread.stop();
  assert.equal(store.open, 0);
  assert.equal(thread.hasMore(), false, 'plus de bouton sur un fil arrêté');
  store.change(docs => [...docs, { id: 'm101', at: 101, text: '' }]);
  assert.equal(changes(), before);
});

test('chat.js : fil privé gardé 30 s, oublié au changement de compte ou à la perte d’accès', () => {
  const chat = readFileSync(new URL('../assets/js/features/chat.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.match(chat, /const PARKED_MS = 30_000;/);
  assert.match(chat, /function _teardownConvo\(\) \{\n\s*_parkConvo\(\);/);
  assert.match(chat, /if \(_parked\?\.id === id\) \{/);
  // Remise à zéro (aventure, compte, déconnexion) : rien ne survit.
  assert.match(chat, /_advThread\?\.stop\(\); _convoThread\?\.stop\(\); _dropParked\(\);/);
  // Retiré du groupe / conversation supprimée / refus : le fil gardé est fermé.
  assert.match(chat, /if \(_parked && !_groups\.some\(g => g\.id === _parked\.id\)\) _dropParked\(\);/);
  assert.match(chat, /if \(_parked\?\.thread === thread\) _dropParked\(\);/);
  assert.match(chat, /if \(!id \|\| id === ADV \|\| thread\.failed\(\) \|\| !thread\.trimToHead\(\)\) \{ thread\.stop\(\); return; \}/);
  assert.match(chat, /canUseCursor: snap => snap\?\.get\?\.\('at', \{ serverTimestamps: 'none' \}\) != null,/);
  // Initialisation dépassée : ni état modifié, ni abonnement.
  assert.match(chat, /if \(gen !== _chatGen \|\| _adv\(\) !== advAtStart \|\| \(STATE\.user\?\.uid \|\| null\) !== _uid\) return;\n\s*_reads = reads;/);
  // Changement d'aventure : chat fermé avant le changement de portée.
  const adventure = readFileSync(new URL('../assets/js/core/adventure.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.match(adventure, /_chatModule\?\.teardownChat\(\);\n[\s\S]{0,160}setCurrentAdventure\(selected\.id\);/);
  // Fil lié à son aventure : rien n'est ouvert dans une autre.
  assert.match(chat, /watch: \(range, onList, onErr\) => \(_adv\(\) === adventureId\n/);
  // Plus de limite croissante.
  assert.doesNotMatch(chat, /_advLimit|_convoLimit/);
});
