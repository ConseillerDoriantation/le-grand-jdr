// Index groupé du catalogue de la boutique (adventures/{aid}/shopIndex/*).
//
// Mesure du 7/12 : la collection `shop` (~490 objets) coûtait ~490 lectures à
// chaque joueur et à chaque chargement froid. Les joueurs lisent désormais
// l'index : 1 doc `main` + 1 à 3 morceaux.
//
// Qui écrit l'index ? Le client MJ, sur le modèle du résumé du tableau de bord :
// quand SA collection `shop` (abonnement session-live) change, il republie après
// 3 s les morceaux modifiés. Aucun écrivain de la boutique n'a donc à changer.
// Repli : index absent ou incomplet → collection, comme avant.
// Limite connue : un stock (`dispo`) modifié par un joueur n'atteint l'index que
// lorsqu'un client MJ a la boutique chargée (les autres joueurs voient l'ancien
// stock en attendant) ; l'objet lui-même est bien à jour dans `shop`.

import { db, doc, getDoc, onSnapshot, writeBatch } from '../config/firebase.js';
import { buildShopIndex, assembleShopIndex } from './shop-index-model.js';

const PUBLISH_DELAY_MS = 3000;
// Au-delà, le catalogue est trop lourd (images intégrées…) : l'index ne ferait
// pas gagner assez et dépasserait la taille d'un batch → on garde la collection.
const MAX_PARTS = 12;
const _ref = (basePath, id) => doc(db, `${basePath}/shopIndex/${id}`);

// ── Lecture (joueurs) ────────────────────────────────────────────────────────
// basePath = `adventures/{aid}`. onList(items) reçoit la liste complète (même forme
// que la collection) ; useCollection() démarre l'abonnement historique et renvoie
// sa fonction de désabonnement. Renvoie la fonction de désabonnement globale.
export function subscribeShopIndex(basePath, onList, useCollection) {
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
    if (err) console.warn('[shop-index] index illisible, repli sur la collection :', err?.code || err);
    stopIndex();
    fallbackUnsub = useCollection();
  };
  const emit = () => {
    const items = assembleShopIndex(main, parts);
    if (items) onList(items);
  };

  mainUnsub = onSnapshot(_ref(basePath, 'main'), snap => {
    // Cache local vide : attendre la réponse du serveur avant de conclure.
    if (!snap.exists() && snap.metadata.fromCache) return;
    main = snap.data() || null;
    if (main?.complete !== true || !Array.isArray(main.parts)) { toCollection(); return; }
    const ids = new Set(main.parts.map(p => p.id));
    for (const [id, unsub] of partUnsubs) {
      if (!ids.has(id)) { unsub(); partUnsubs.delete(id); delete parts[id]; }
    }
    for (const id of ids) {
      if (partUnsubs.has(id)) continue;
      partUnsubs.set(id, onSnapshot(_ref(basePath, id), s => { parts[id] = s.data(); emit(); }, toCollection));
    }
    emit();
  }, toCollection);

  return () => { stopped = true; stopIndex(); fallbackUnsub?.(); };
}

// ── Publication (client MJ) ──────────────────────────────────────────────────
const _publishers = new Map(); // basePath → { timer, items, stored, failed }

async function _publish(basePath, st) {
  st.timer = null;
  const items = st.items;
  if (!items || st.failed) return;
  let built;
  try { built = buildShopIndex(items); }
  catch (e) { st.failed = true; console.warn('[shop-index] index non publié :', e?.message || e); return; }
  if (built.parts.length > MAX_PARTS) {
    st.failed = true;
    console.warn(`[shop-index] catalogue trop lourd (${built.parts.length} morceaux) : index non publié.`);
    return;
  }
  if (st.stored === undefined) {
    const snap = await getDoc(_ref(basePath, 'main')).catch(() => null);
    st.stored = snap?.exists() ? snap.data() : null;
  }
  if (st.stored?.complete === true && st.stored.rev === built.rev) return;
  const previous = new Map((st.stored?.parts || []).map(p => [p.id, p.rev]));
  const batch = writeBatch(db);
  for (const part of built.parts) {
    if (previous.get(part.id) !== part.data.rev) batch.set(_ref(basePath, part.id), part.data);
  }
  for (const id of previous.keys()) {
    if (!built.parts.some(p => p.id === id)) batch.delete(_ref(basePath, id));
  }
  batch.set(_ref(basePath, 'main'), built.main);
  try {
    await batch.commit();
    st.stored = built.main;
  } catch (e) {
    // Droits insuffisants (admin global sans droit d'écriture ici…) : ne pas insister.
    if (e?.code === 'permission-denied' || e?.code === 'invalid-argument') st.failed = true;
    console.warn('[shop-index] publication refusée :', e?.code || e);
  }
}

function _flushAll() {
  for (const [basePath, st] of _publishers) {
    if (!st.timer) continue;
    clearTimeout(st.timer);
    void _publish(basePath, st);
  }
}
if (typeof document !== 'undefined') {
  // Onglet masqué/fermé : publier tout de suite ce qui attendait (sinon l'index
  // resterait périmé jusqu'au prochain passage d'un MJ).
  document.addEventListener('visibilitychange', () => { if (document.hidden) _flushAll(); });
}

// Appelé à chaque liste fiable de la collection `shop` côté MJ.
export function scheduleShopIndexPublish(basePath, items) {
  let st = _publishers.get(basePath);
  if (!st) _publishers.set(basePath, st = { timer: null, items: null, stored: undefined, failed: false });
  st.items = items;
  if (st.timer) clearTimeout(st.timer);
  st.timer = setTimeout(() => void _publish(basePath, st), PUBLISH_DELAY_MS);
}
