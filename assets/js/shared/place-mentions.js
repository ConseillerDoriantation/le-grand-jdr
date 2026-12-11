// Mentions @lieu d'une mission : <span class="htag htag--lieu" data-id="…">
// dans le HTML de `story_histories/{missionId}` (éditeur histoire.js).
//
// Quota : la carte MJ n'a besoin que des ids de lieux par mission. Au lieu de
// relire tous les historiques (1 lecture par mission), elle lit l'index
// `story_meta/placeMentions` = { complete, missions: { [missionId]: [placeId] } }.
// L'éditeur y écrit une mission quand SES mentions changent ; la carte le
// reconstruit en entier (complete: true) s'il est absent ou partiel. La
// restauration d'un backup le supprime (voir importAdventure).

export const PLACE_MENTIONS_DOC = ['story_meta', 'placeMentions'];

export function extractPlaceIds(html) {
  if (!html) return [];
  const ids = new Set();
  try {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('.htag--lieu[data-id]').forEach(el => {
      if (el.dataset.id) ids.add(el.dataset.id);
    });
  } catch (err) {
    console.warn('[place-mentions] HTML illisible', err);
  }
  return [...ids].sort();
}

export const samePlaceIds = (a, b) =>
  Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((id, i) => id === b[i]);
