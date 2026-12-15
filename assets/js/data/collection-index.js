// Index groupé d'une collection : adventures/{aid}/{indexCol}/* (ex. shopIndex).
//
// Mesure du 7/12 : une collection lue en entier coûte 1 lecture PAR document à
// chaque joueur (boutique ~490, hauts-faits ~150…). Les joueurs lisent désormais
// l'index : 1 doc `main` + 1 à quelques morceaux.
//
// Qui écrit l'index ? Le client MJ, sur le modèle du résumé du tableau de bord :
// quand SA collection (abonnement session-live) change, il republie après 3 s
// les morceaux modifiés. Aucun écrivain métier n'a donc à changer.
// Repli : index absent ou incomplet → collection, comme avant.
// Réservé aux collections que seul le MJ modifie (sauf la boutique, cf. limite) :
// une écriture joueur n'atteint l'index que lorsqu'un client MJ a la collection
// chargée (les autres joueurs voient l'ancienne valeur en attendant).

import { db, doc, getDoc, onSnapshot, writeBatch } from '../config/firebase.js';
import { buildAchievementIndex, buildCollectionIndex, assembleCollectionIndex } from './collection-index-model.js';

const PUBLISH_DELAY_MS = 3000;
// Au-delà, la collection est trop lourde (images intégrées…) : l'index ne ferait
// pas gagner assez et dépasserait la taille d'un batch → on garde la collection.
const MAX_PARTS = 12;
const _ref = (indexPath, id) => doc(db, `${indexPath}/${id}`);

// ── Lecture (joueurs, et MJ hors pages d'édition) ────────────────────────────────────────────────────────
// indexPath = `adventures/{aid}/{indexCol}`. onList(items) reçoit la liste
// complète (même forme que la collection) ; useCollection() démarre
// l'abonnement historique et renvoie sa fonction de désabonnement.
// Renvoie la fonction de désabonnement globale.
export function subscribeCollectionIndex(indexPath, onList, useCollection) {
  let main = null;
  let stopped = false;
  let fallbackUnsub = null;
  const parts = {};
  const partUnsubs = new Map();
  let mainUnsub = null;

  const stopIndex = () => {
    mainUnsub?.(); mainUnsub = null;
    partUnsubs.forEach(unsub => unsub());
    partUnsubs.clear();
  };
  const toCollection = (err) => {
    if (stopped || fallbackUnsub) return;
    if (err) console.warn(`[index] ${indexPath} illisible, repli sur la collection :`, err?.code || err);
    stopIndex();
    fallbackUnsub = useCollection();
  };
  const emit = () => {
    const items = assembleCollectionIndex(main, parts);
    if (items) onList(items);
  };

  let mainJson;
  // includeMetadataChanges : un `main` absent déjà vu par le cache IndexedDB est
  // d'abord livré « absent (cache) », puis la confirmation serveur n'est qu'un
  // changement de métadonnées, jamais livré sans cette option → le repli sur la
  // collection ne partait jamais et la page restait vide (hauts-faits, Trame…).
  mainUnsub = onSnapshot(_ref(indexPath, 'main'), { includeMetadataChanges: true }, snap => {
    // Absent du cache en ligne : attendre la réponse du serveur avant de conclure.
    if (!snap.exists() && snap.metadata.fromCache && navigator.onLine) return;
    const json = JSON.stringify(snap.data() ?? null);
    if (json === mainJson) return; // métadonnées seules : rien à refaire
    mainJson = json;
    main = snap.data() || null;
    if (main?.complete !== true || !Array.isArray(main.parts)) { toCollection(); return; }
    const ids = new Set(main.parts.map(p => p.id));
    for (const [id, unsub] of partUnsubs) {
      if (!ids.has(id)) { unsub(); partUnsubs.delete(id); delete parts[id]; }
    }
    for (const id of ids) {
      if (partUnsubs.has(id)) continue;
      partUnsubs.set(id, onSnapshot(_ref(indexPath, id), s => { parts[id] = s.data(); emit(); }, toCollection));
    }
    emit();
  }, toCollection);

  return () => { stopped = true; stopIndex(); fallbackUnsub?.(); };
}

// ── Publication (client MJ) ──────────────────────────────────────────────────
const _publishers = new Map(); // indexPath → { timer, items, stored, failed }

async function _publish(indexPath, st) {
  st.timer = null;
  const items = st.items;
  if (!items || st.failed) return;
  let built;
  try {
    built = indexPath.endsWith('/achievementsIndex')
      ? buildAchievementIndex(items, MAX_PARTS)
      : buildCollectionIndex(items);
  }
  catch (e) { st.failed = true; console.warn(`[index] ${indexPath} non publié :`, e?.message || e); return; }
  if (built.parts.length > MAX_PARTS) {
    st.failed = true;
    console.warn(`[index] ${indexPath} trop lourd (${built.parts.length} morceaux) : non publié.`);
    return;
  }
  if (st.stored === undefined) {
    const snap = await getDoc(_ref(indexPath, 'main')).catch(() => null);
    st.stored = snap?.exists() ? snap.data() : null;
  }
  if (!built.main.complete && !st.stored?.complete) return;
  if (st.stored?.complete === true && st.stored.rev === built.rev) return;
  const previous = new Map((st.stored?.parts || []).map(p => [p.id, p.rev]));
  const batch = writeBatch(db);
  for (const part of built.parts) {
    if (previous.get(part.id) !== part.data.rev) batch.set(_ref(indexPath, part.id), part.data);
  }
  for (const id of previous.keys()) {
    if (!built.parts.some(p => p.id === id)) batch.delete(_ref(indexPath, id));
  }
  batch.set(_ref(indexPath, 'main'), built.main);
  try {
    await batch.commit();
    st.stored = built.main;
  } catch (e) {
    // Droits insuffisants (règle non déployée, admin global sans droit ici…) : ne pas insister.
    if (e?.code === 'permission-denied' || e?.code === 'invalid-argument') st.failed = true;
    console.warn(`[index] ${indexPath} : publication refusée :`, e?.code || e);
  }
}

function _flushAll() {
  for (const [indexPath, st] of _publishers) {
    if (!st.timer) continue;
    clearTimeout(st.timer);
    void _publish(indexPath, st);
  }
}
if (typeof document !== 'undefined') {
  // Onglet masqué/fermé : publier tout de suite ce qui attendait (sinon l'index
  // resterait périmé jusqu'au prochain passage d'un MJ).
  document.addEventListener('visibilitychange', () => { if (document.hidden) _flushAll(); });
}

// Index retiré (restauration) : oublier ce qu'on croyait publié, sinon une
// liste identique ne serait jamais republiée.
export function forgetCollectionIndexPublish(indexPath) {
  const st = _publishers.get(indexPath);
  if (st?.timer) clearTimeout(st.timer);
  _publishers.delete(indexPath);
}

// Appelé à chaque liste fiable de la collection côté MJ.
export function scheduleCollectionIndexPublish(indexPath, items) {
  let st = _publishers.get(indexPath);
  if (!st) _publishers.set(indexPath, st = { timer: null, items: null, stored: undefined, failed: false });
  st.items = items;
  if (st.timer) clearTimeout(st.timer);
  st.timer = setTimeout(() => void _publish(indexPath, st), PUBLISH_DELAY_MS);
}
