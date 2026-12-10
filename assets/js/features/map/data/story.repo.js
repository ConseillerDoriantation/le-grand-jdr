// ══════════════════════════════════════════════════════════════════════════════
// Story repository — lecture seule des missions pour les afficher sur la carte.
// Une mission (collection `story`) a son texte dans `story_histories/{id}`, où
// les @lieu sont des <span class="htag htag--lieu" data-id="..."> (histoire.js).
// On en extrait les ids de lieux mentionnés. Réservé au MJ (contenu privé).
// ══════════════════════════════════════════════════════════════════════════════

import { loadCollection, getDocDataSilent, saveDoc } from '../../../data/firestore.js';
import { PLACE_MENTIONS_DOC, extractPlaceIds } from '../../../shared/place-mentions.js';

export async function listMissionsWithPlaces() {
  // Lectures optionnelles (contenu MJ, best-effort) : en cas de refus de
  // permission, on log seulement — pas de notif « Accès refusé », la carte
  // reste fonctionnelle sans les liens mission→lieu. `story` est écouté en
  // session (0 lecture) ; les mentions viennent de l'index (1 lecture).
  const [missions, placesByMission] = await Promise.all([
    loadCollection('story', { silent: true }).catch(() => []),
    loadPlacesByMission(),
  ]);
  return (missions || [])
    .filter(m => m?.id)
    .map(m => ({
      id: m.id,
      titre: m.titre || 'Mission',
      acte: m.acte || '',
      ordre: m.ordre || 0,
      placeIds: Array.isArray(placesByMission[m.id]) ? placesByMission[m.id] : [],
    }))
    .filter(m => m.placeIds.length)
    .sort((a, b) => a.ordre - b.ordre);
}

// Index complet → 1 lecture. Sinon (campagne ancienne, index retiré par une
// restauration) : lecture de tous les historiques, une fois, puis index publié.
async function loadPlacesByMission() {
  const index = await getDocDataSilent(...PLACE_MENTIONS_DOC).catch(() => null);
  if (index?.complete === true && index.missions && typeof index.missions === 'object') return index.missions;
  // Cf. règle Firestore story_histories : `allow read` (list inclus), pas seulement `get`.
  const histories = await loadCollection('story_histories', { silent: true }).catch(() => null);
  // Vide = campagne sans historique OU lecture en échec (loadCollection renvoie
  // [] dans les deux cas) : on ne publie pas un index « complet » vide.
  if (!Array.isArray(histories) || !histories.length) return {};
  const missions = Object.fromEntries(histories.filter(h => h?.id).map(h => [h.id, extractPlaceIds(h.content || '')]));
  saveDoc(...PLACE_MENTIONS_DOC, { complete: true, missions }, { silent: true })
    .catch(err => console.warn('[map] index des mentions non publié', err?.code || err));
  return missions;
}
