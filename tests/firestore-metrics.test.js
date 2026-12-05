import test from 'node:test';
import assert from 'node:assert/strict';

import {
  firestoreMetricsSnapshot,
  mergeUsageHistory,
  metricCollectionName,
  recordFirestoreRead,
  recordFirestoreWrite,
  resetFirestoreMetrics,
  usageHistoryEntry,
} from '../assets/js/shared/firestore-metrics.js';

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
  assert.deepEqual(byCollection[0], { collection: 'vttTokens', reads: 4, initialReads: 0, writes: 5, cacheReads: 0, docs: 3 });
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
  assert.deepEqual(entry.top[1], { collection: 'characters', reads: 7, initialReads: 5, liveReads: 2, writes: 2 });
});

test("l'historique remplace la séance en cours et ne garde que les dernières", () => {
  const a = { startedAt: 'a', reads: 1 };
  const b = { startedAt: 'b', reads: 2 };
  assert.deepEqual(mergeUsageHistory([a], { startedAt: 'a', reads: 9 }), [{ startedAt: 'a', reads: 9 }]);
  assert.deepEqual(mergeUsageHistory([a, b], { startedAt: 'c', reads: 3 }, 2).map(e => e.startedAt), ['b', 'c']);
  assert.deepEqual(mergeUsageHistory('corrompu', b), [b]);
});
