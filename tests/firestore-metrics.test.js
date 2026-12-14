import test from 'node:test';
import assert from 'node:assert/strict';

import {
  firestoreMetricsSnapshot,
  mergeUsageHistory,
  metricCollectionName,
  pickSessionEntry,
  recordFirestoreRead,
  recordFirestoreWrite,
  resetFirestoreMetrics,
  usageHistoryEntry,
  writeShape,
} from '../assets/js/shared/firestore-metrics.js';

test('parcours local : écran courant, sans identifiant de fiche, ni double comptage du cache', () => {
  const location = Object.getOwnPropertyDescriptor(globalThis, 'location');
  resetFirestoreMetrics();
  try {
    Object.defineProperty(globalThis, 'location', { configurable: true, value: { hash: '#characters/id-secret/spells' } });
    recordFirestoreRead('adventures/a/characters', 9, { listener: true, initial: true });
    recordFirestoreRead('world/dice', 12, { cache: true });
    globalThis.location.hash = '#vtt';
    recordFirestoreRead('adventures/a/characters', 1, { listener: true });
    recordFirestoreRead('adventures/a/world/x', 2);
    const { byPage, pageSources } = firestoreMetricsSnapshot();
    assert.deepEqual(byPage, [
      { page: 'characters', reads: 9, initialReads: 9, liveReads: 0, oneShotReads: 0, primary: 'characters' },
      { page: 'vtt', reads: 3, initialReads: 0, liveReads: 1, oneShotReads: 2, primary: 'world' },
    ]);
    assert.deepEqual(usageHistoryEntry().pages, byPage);
    assert.equal(pageSources.length, 3);
    assert.doesNotMatch(JSON.stringify(pageSources), /id-secret/);
  } finally {
    resetFirestoreMetrics();
    if (location) Object.defineProperty(globalThis, 'location', location);
    else delete globalThis.location;
  }
  assert.equal(firestoreMetricsSnapshot().byPage.length, 0);
});

test('le diagnostic Firestore sépare réseau, cache et écritures sans écrire en base', () => {
  resetFirestoreMetrics();
  recordFirestoreRead('adventures/a/characters', 3, { listener: true, initial: true });
  recordFirestoreRead('adventures/a/characters', 1, { listener: true });
  recordFirestoreRead('adventures/a/shop/item', 1, { cache: true });
  recordFirestoreWrite('adventures/a/characters/c1', 2);

  const snapshot = firestoreMetricsSnapshot();
  assert.equal(snapshot.reads, 4);
  assert.equal(snapshot.initialListenerReads, 3);
  assert.equal(snapshot.lastMinute, 3);
  assert.equal(snapshot.cacheReads, 1);
  assert.equal(snapshot.writes, 2);
  assert.equal(snapshot.listenerSnapshots, 2);
  assert.equal(snapshot.byPath[0].initialReads, 3);
  assert.equal(snapshot.byPath[0].total, 4);
});

test('le diagnostic regroupe les accès par collection, documents confondus', () => {
  resetFirestoreMetrics();
  recordFirestoreWrite('adventures/a/vttTokens/t1', 2);
  recordFirestoreWrite('adventures/a/vttTokens/t2', 3);
  recordFirestoreWrite('adventures/a/stats/main', 1);
  recordFirestoreRead('adventures/a/vttTokens', 4, { listener: true });

  assert.equal(metricCollectionName('adventures/a/vttTokens/t1'), 'vttTokens');
  assert.equal(metricCollectionName('adventures/a/vttTokens'), 'vttTokens');
  assert.equal(metricCollectionName('users/u1'), 'users');
  assert.equal(metricCollectionName(''), 'inconnu');

  const { byCollection } = firestoreMetricsSnapshot();
  assert.deepEqual(byCollection[0], { collection: 'vttTokens', reads: 4, initialReads: 0, liveReads: 4, oneShotReads: 0, writes: 5, cacheReads: 0, docs: 3 });
  assert.equal(byCollection[1].collection, 'stats');
  assert.equal(byCollection[1].writes, 1);
});

test("l'historique de séance distingue remplissage initial et deltas en direct", () => {
  resetFirestoreMetrics();
  recordFirestoreRead('adventures/a/characters', 5, { listener: true, initial: true });
  recordFirestoreRead('adventures/a/characters', 1, { listener: true });
  recordFirestoreRead('adventures/a/characters', 1, { listener: true });
  recordFirestoreRead('adventures/a/vttTokens', 20, { listener: true, initial: true });
  recordFirestoreWrite('adventures/a/characters/c1', 2);

  const entry = usageHistoryEntry(firestoreMetricsSnapshot(), Date.parse('2026-12-05T20:00:00Z'));
  assert.equal(entry.reads, 27);
  assert.equal(entry.initialReads, 25);
  assert.equal(entry.writes, 2);
  assert.equal(entry.endedAt, '2026-12-05T20:00:00.000Z');
  // Trié par lectures : les tokens (20) avant les personnages (7).
  assert.deepEqual(entry.top.map(r => r.collection), ['vttTokens', 'characters']);
  assert.deepEqual(entry.top[1], { collection: 'characters', reads: 7, initialReads: 5, liveReads: 2, oneShotReads: 0, writes: 2 });
});

test("les lectures ponctuelles ne sont pas comptées comme du direct", () => {
  resetFirestoreMetrics();
  recordFirestoreRead('adventures/a/npcs', 4);                                    // getDocs à l'ouverture d'un écran
  recordFirestoreRead('adventures/a/npcs', 4);                                    // … rouvert
  recordFirestoreRead('adventures/a/characters', 3, { listener: true, initial: true });
  recordFirestoreRead('adventures/a/characters', 1, { listener: true });         // vrai changement en direct
  const entry = usageHistoryEntry(firestoreMetricsSnapshot());
  assert.equal(entry.reads, 12);
  assert.equal(entry.initialReads, 3);
  assert.equal(entry.liveReads, 1);
  assert.equal(entry.oneShotReads, 8);
  assert.equal(entry.initialReads + entry.liveReads + entry.oneShotReads, entry.reads);
  assert.deepEqual(entry.top.find(r => r.collection === 'npcs'), { collection: 'npcs', reads: 8, initialReads: 0, liveReads: 0, oneShotReads: 8, writes: 0 });
});

test("la séance retenue est le chargement le plus gourmand des dernières 24 h, même après un rechargement", () => {
  const now = Date.parse('2026-12-06T01:00:00Z');
  const partie = { startedAt: 'p', endedAt: '2026-12-05T23:30:00Z', reads: 30000, writes: 900 };
  const rechargement = { startedAt: 'r', endedAt: '2026-12-06T00:59:00Z', reads: 13, writes: 0 };
  const ancienne = { startedAt: 'a', endedAt: '2026-12-01T22:00:00Z', reads: 50000, writes: 1000 };
  assert.equal(pickSessionEntry([ancienne, partie, rechargement], now), partie);
  assert.equal(pickSessionEntry([ancienne], now), null);
  assert.equal(pickSessionEntry('corrompu', now), null);
  // fin datée dans le futur (horloge reculée) : ignorée
  assert.equal(pickSessionEntry([{ startedAt: 'f', endedAt: '2026-12-07T00:00:00Z', reads: 99999, writes: 0 }, partie], now), partie);
});

test("« initial » sans abonnement reste une lecture ponctuelle (sources exclusives)", () => {
  resetFirestoreMetrics();
  recordFirestoreRead('adventures/a/npcs', 2, { initial: true });
  const snap = firestoreMetricsSnapshot();
  assert.equal(snap.reads, 2);
  assert.equal(snap.oneShotReads, 2);
  assert.equal(snap.initialListenerReads, 0);
  assert.equal(snap.liveListenerReads, 0);
});

test("l'historique remplace la séance en cours et ne garde que les dernières", () => {
  const a = { startedAt: 'a', reads: 1 };
  const b = { startedAt: 'b', reads: 2 };
  assert.deepEqual(mergeUsageHistory([a], { startedAt: 'a', reads: 9 }), [{ startedAt: 'a', reads: 9 }]);
  assert.deepEqual(mergeUsageHistory([a, b], { startedAt: 'c', reads: 3 }, 2).map(e => e.startedAt), ['b', 'c']);
  assert.deepEqual(mergeUsageHistory('corrompu', b), [b]);
});

test('les écritures sont ventilées par action (collection + champs touchés)', () => {
  resetFirestoreMetrics();
  assert.equal(writeShape('update', { row: 2, col: 1 }), 'update col,row');
  assert.equal(writeShape('update', 'hp', 3, 'conditions', []), 'update conditions,hp');
  assert.equal(writeShape('merge', { a: 1, b: 1, c: 1, d: 1, e: 1, f: 1, g: 1, h: 1 }), 'merge a,b,c,d,e,f,+2');
  assert.equal(writeShape('delete', { ignored: 1 }), 'delete');

  recordFirestoreWrite('adventures/a/vttTokens/t1', 1, 'update col,row');
  recordFirestoreWrite('adventures/a/vttTokens/t2', 1, 'update col,row');
  recordFirestoreWrite('adventures/a/vttTokens/t1', 1, 'update hp');
  recordFirestoreWrite('adventures/a/stats/main', 1);

  const { byWrite, writes } = firestoreMetricsSnapshot();
  assert.equal(writes, 4);
  assert.deepEqual(byWrite[0], { collection: 'vttTokens', shape: 'update col,row', writes: 2 });
  assert.ok(byWrite.some(row => row.collection === 'stats' && row.shape === '?'));
  assert.deepEqual(usageHistoryEntry().topWrites[0], byWrite[0]);
  resetFirestoreMetrics();
  assert.equal(firestoreMetricsSnapshot().byWrite.length, 0);
});
