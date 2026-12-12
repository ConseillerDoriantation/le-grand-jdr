// ══════════════════════════════════════════════════════════════════════════════
// ÉCOUTE FIRESTORE AVEC REPRISE
// ──────────────────────────────────────────────────────────────────────────────
// Une erreur d'onSnapshot est TERMINALE : le SDK ne relance jamais l'écoute.
// Sans reprise, une coupure passagère (réseau, veille du PC, règles republiées,
// quota) laissait la page vide jusqu'au changement d'aventure. Ici, une erreur
// passagère relance l'écoute après un délai croissant (2 s → 60 s), suspendu
// tant que l'onglet est masqué. Une erreur définitive (accès refusé, index
// manquant…) est rendue à l'appelant, sans reprise.
// Coût : chaque reprise est une nouvelle requête, facturée en entier sauf si
// le SDK réutilise la cible persistée (cache IndexedDB) et son jeton de moins
// de 30 min : alors seuls les documents changés sont relus. D'où le délai
// croissant, que seul un vrai rétablissement remet à zéro : une réponse du
// serveur, ou 60 s sans erreur (pas l'instantané du cache livré à l'ouverture).
// ══════════════════════════════════════════════════════════════════════════════
import { onSnapshot } from '../config/firebase.js';

const TRANSIENT_CODES = new Set([
  'unavailable', 'deadline-exceeded', 'internal', 'unknown', 'aborted', 'cancelled', 'resource-exhausted',
]);

export function isTransientFirestoreError(error) {
  return TRANSIENT_CODES.has(String(error?.code || ''));
}

// Une écoute restée sans erreur au moins ce temps est rétablie : la prochaine
// erreur repart du premier délai (utile aux écoutes sans métadonnées, qui ne
// voient pas une confirmation du serveur sans changement).
const STABLE_LISTEN_MS = 60_000;

// Délai avant la n-ième reprise (0 = première) : 2, 4, 8, 16, 32, 60, 60… s.
// Quota épuisé : au moins une minute, inutile de marteler le serveur.
export function retryDelayMs(attempt, error) {
  const base = Math.min(60_000, 2_000 * 2 ** Math.max(0, attempt));
  return error?.code === 'resource-exhausted' ? Math.max(60_000, base) : base;
}

// onNext(snapshot) à chaque instantané ; onError(error, { retrying }) à chaque
// erreur — `retrying` dit si une reprise est programmée. Renvoie l'arrêt.
export function listenWithRetry(ref, options, onNext, onError, { label = 'écoute' } = {}) {
  let unsub = null;
  let timer = null;
  let stopped = false;
  let attempt = 0;
  let waitVisible = null;
  let startedAt = 0;

  const start = () => {
    if (stopped) return;
    startedAt = Date.now();
    unsub = onSnapshot(ref, options || {}, snapshot => {
      // Le cache local répond avant le serveur, même quand celui-ci va refuser :
      // remettre le délai à zéro sur cet instantané relançait l'écoute toutes
      // les 2 s (et re-rendait la page) pendant tout l'incident.
      if (!snapshot?.metadata?.fromCache) attempt = 0;
      onNext(snapshot);
    }, error => {
      unsub = null;
      if (stopped) return;
      if (Date.now() - startedAt >= STABLE_LISTEN_MS) attempt = 0;
      const retrying = isTransientFirestoreError(error);
      if (retrying) {
        const delay = retryDelayMs(attempt++, error);
        console.warn(`[firestore] ${label} interrompue (${error?.code || error}), nouvel essai dans ${Math.round(delay / 1000)} s`);
        timer = setTimeout(resume, delay);
      }
      document.dispatchEvent(new CustomEvent('app:firestore-listen-error', { detail: { label, code: error?.code || '', retrying } }));
      onError?.(error, { retrying });
    });
  };
  // Onglet masqué : la reprise attend son retour au premier plan.
  const resume = () => {
    timer = null;
    if (stopped) return;
    if (!document.hidden) { start(); return; }
    waitVisible = () => {
      if (document.hidden) return;
      document.removeEventListener('visibilitychange', waitVisible);
      waitVisible = null;
      start();
    };
    document.addEventListener('visibilitychange', waitVisible);
  };

  start();
  return () => {
    stopped = true;
    clearTimeout(timer);
    if (waitVisible) document.removeEventListener('visibilitychange', waitVisible);
    unsub?.();
    unsub = null;
  };
}
