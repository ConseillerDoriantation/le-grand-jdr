// ══════════════════════════════════════════════════════════════════════════════
// LIVE-PAGE-STORE.JS — Cache session-live d'une collection de « pages » dédiées
// ──────────────────────────────────────────────────────────────────────────────
// Socle commun de character-pages.js (bios, `characterPages/{charId}`) et de
// world-pages.js (Guide, `worldPages/{sectionId}`) : un abonnement unique par
// session d'aventure (collection dans _LAZY_SESSION_COLLECTIONS → 0 lecture en
// plus après le 1er snapshot), une promesse « prêt », des rappels de re-rendu.
//
//   const store = createLivePageStore('worldPages', { label: 'world-pages', mapDoc: d => d.page || null });
//   store.init()      → monte l'abonnement (idempotent), résout au 1er snapshot
//   store.teardown()  → coupe l'abonnement et vide le cache (changement d'aventure)
//   store.onChange(fn)→ rappel à chaque snapshot ; renvoie le désabonnement
//   store.cache       → Map id → mapDoc(doc) ; store.isReady()
// ══════════════════════════════════════════════════════════════════════════════

import { subscribeCollection } from '../data/firestore.js';

export function createLivePageStore(collection, { label = collection, mapDoc = doc => doc } = {}) {
  const cache = new Map();
  const listeners = new Set();
  let ready = false;
  let unsub = null;
  let readyPromise = Promise.resolve();
  let resolveReady = null;

  return {
    cache,
    isReady: () => ready,
    init() {
      if (unsub) return readyPromise;
      readyPromise = new Promise(resolve => { resolveReady = resolve; });
      unsub = subscribeCollection(collection, (docs) => {
        cache.clear();
        (docs || []).forEach((d) => { if (d?.id) cache.set(d.id, mapDoc(d)); });
        ready = true;
        resolveReady?.();
        resolveReady = null;
        listeners.forEach((fn) => { try { fn(); } catch (err) { console.warn(`[${label}] abonné en erreur`, err); } });
      });
      return readyPromise;
    },
    teardown() {
      try { unsub?.(); } catch { /* déjà désabonné */ }
      unsub = null;
      resolveReady?.();
      resolveReady = null;
      readyPromise = Promise.resolve();
      ready = false;
      cache.clear();
    },
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
