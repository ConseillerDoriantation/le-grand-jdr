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
  const resultOf = ({ max, startAtDoc, endAtDoc }) => {
    let desc = [...docs].sort((a, b) => b.at - a.at);
    if (endAtDoc) desc = desc.filter(d => d.at >= endAtDoc.at);
    else {
      if (startAtDoc) desc = desc.filter(d => d.at <= startAtDoc.at);
      desc = desc.slice(0, max);
    }
    return desc;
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
    watch(range, onList) {
      const l = { range, onList };
      listeners.add(l);
      this.watches.push(range);
      deliver(l, true);
      return () => listeners.delete(l);
    },
    change(fn) { docs = fn(docs); listeners.forEach(l => deliver(l, false)); },
  };
}

function setup(count = 100) {
  const store = fakeStore(count);
  let changes = 0;
  const thread = createMessageThread({
    watch: store.watch.bind(store), pageSize: 40, atMillis: m => m.at, onChange: () => { changes++; },
  });
  thread.start();
  const ids = () => thread.messages().map(m => m.at);
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
  return { store, thread, ids, range, changes: () => changes };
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

test('de nouveaux messages font glisser la tête : ré-ancrée sur la 1re page, sans trou', () => {
  const { store, thread, ids, range } = setup();
  thread.loadMore();
  store.change(docs => [...docs, { id: 'm101', at: 101, text: '' }, { id: 'm102', at: 102, text: '' }]);
  assert.deepEqual(ids(), range(21, 102));
  assert.ok(store.watches.some(r => r.endAtDoc?.id === 'm61'), 'tête ré-ancrée sur le curseur de la 1re page');
  store.change(docs => [...docs, ...range(103, 150).map(at => ({ id: `m${at}`, at, text: '' }))]);
  assert.deepEqual(ids(), range(21, 150), 'tête ré-ancrée : plus de limite, rien ne sort');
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
  // Plus de limite croissante.
  assert.doesNotMatch(chat, /_advLimit|_convoLimit/);
});
