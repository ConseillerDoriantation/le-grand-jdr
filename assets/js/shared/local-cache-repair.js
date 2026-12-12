// ══════════════════════════════════════════════════════════════════════════════
// RÉPARATION DU CACHE LOCAL
// ──────────────────────────────────────────────────────────────────────────────
// Le cache Firestore vit dans IndexedDB (données de site), partagé entre les
// onglets. S'il se bloque (connu sur Firefox : onglet ouvert très longtemps,
// plusieurs onglets, « INTERNAL ASSERTION FAILED »), plus aucune donnée nouvelle
// n'arrive, et ni un rechargement ni « vider le cache » ne le remettent à zéro.
// Ici : attendre les écritures en cours, arrêter Firestore, effacer son cache
// et celui du service worker, puis recharger. Le serveur renvoie tout ensuite.
// Module chargé à la demande (palette Ctrl+K, alerte automatique).
// ══════════════════════════════════════════════════════════════════════════════
import { terminate, clearIndexedDbPersistence, waitForPendingWrites } from 'firebase/firestore';
import { db } from '../config/firebase.js';
import { confirmModal } from './modal.js';
import { showNotif } from './notifications.js';

const PENDING_WRITES_TIMEOUT_MS = 4000;

// Message d'erreur typique d'un cache Firestore bloqué ou corrompu.
export function isBrokenCacheError(value) {
  const message = String(value?.message || value || '');
  return /INTERNAL ASSERTION FAILED/i.test(message)
    || (/firestore/i.test(message) && /indexeddb|IndexedDbPersistence|database connection is closing/i.test(message));
}

let _offered = false;
// Une seule proposition par session : l'alerte ne doit pas revenir en boucle.
export function offerLocalCacheRepair() {
  if (_offered) return;
  _offered = true;
  showNotif('Le cache local des données semble bloqué : certaines pages peuvent rester vides.', 'error', {
    action: { label: 'Réparer', onClick: () => { void repairLocalCache({ confirm: false }); } },
  });
}

export async function repairLocalCache({ confirm = true } = {}) {
  if (confirm) {
    const ok = await confirmModal(
      'Efface le cache local des données de cette campagne sur ce navigateur, puis recharge la page. '
      + 'Tes données ne sont pas touchées : elles sont renvoyées par le serveur (un peu plus de chargement au prochain démarrage).',
      { title: 'Réparer le cache local', confirmLabel: 'Réparer et recharger', danger: false, icon: '🧹' },
    );
    if (!ok) return;
  }
  // Une modification pas encore envoyée vit dans ce cache : on lui laisse le
  // temps de partir (hors ligne, on n'attend pas indéfiniment).
  await Promise.race([
    waitForPendingWrites(db).catch(() => {}),
    new Promise(resolve => setTimeout(resolve, PENDING_WRITES_TIMEOUT_MS)),
  ]);
  try { await terminate(db); } catch (error) { console.warn('[cache] arrêt de Firestore', error); }
  try {
    await clearIndexedDbPersistence(db);
  } catch (error) {
    console.warn('[cache] effacement du cache Firestore', error);
    showNotif(error?.code === 'failed-precondition'
      ? 'Ferme les autres onglets du Grimorium, puis relance la réparation.'
      : 'Réparation impossible. Efface les données du site dans les réglages du navigateur.', 'error');
    // Firestore est arrêté : seul un rechargement le relance.
    setTimeout(() => location.reload(), 4000);
    return;
  }
  try {
    if (globalThis.caches) await Promise.all((await caches.keys()).map(key => caches.delete(key)));
  } catch (error) { console.warn('[cache] effacement du cache hors ligne', error); }
  location.reload();
}
