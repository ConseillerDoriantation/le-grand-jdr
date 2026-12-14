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

import { subscribeCollection, subscribeDoc } from '../data/firestore.js';

export function createLivePageStore(collection, { label = collection, mapDoc = doc => doc } = {}) {
  const cache = new Map();
  const listeners = new Set();
  let ready = false;
  let unsub = null;
  let readyPromise = Promise.resolve();
  let resolveReady = null;

  // Sur une fiche isolée, ne conserver que les documents consultés. La
  // galerie prend le relais au premier instantané de la collection complète.
  const singles = new Map();
  function stopSingles() {
    singles.forEach(entry => entry.stop?.());
    singles.clear();
  }
  function notify(id) {
    for (const fn of listeners) {
      try { fn(id); } catch (error) { console.warn(`[${label}] abonné en erreur`, error); }
    }
  }

  return {
    cache,
    isReady: id => ready || singles.get(id)?.status === 'ready',
    ensure(id, retry = false) {
      if (ready) return 'ready';
      if (unsub) return 'loading';
      const previous = singles.get(id);
      if (previous && (!retry || previous.status !== 'error')) return previous.status;
      previous?.stop?.();
      const entry = { status:'loading' };
      singles.set(id, entry);
      entry.stop = subscribeDoc(collection, id, doc => {
        if (singles.get(id) !== entry) return;
        if (doc) cache.set(id, mapDoc(doc));
        else cache.delete(id);
        entry.status = 'ready';
        notify(id);
      }, {
        serverConfirmed:true,
        onError(error, { retrying }) {
          if (retrying || singles.get(id) !== entry) return;
          console.warn(`[${label}] document indisponible`, error);
          entry.status = 'error';
          notify(id);
        },
      });
      return entry.status;
    },
    init() {
      if (unsub) return readyPromise;
      readyPromise = new Promise(resolve => { resolveReady = resolve; });
      unsub = subscribeCollection(collection, (docs) => {
        stopSingles();
        cache.clear();
        (docs || []).forEach((d) => { if (d?.id) cache.set(d.id, mapDoc(d)); });
        ready = true;
        resolveReady?.();
        resolveReady = null;
        notify();
      });
      return readyPromise;
    },
    teardown() {
      stopSingles();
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
