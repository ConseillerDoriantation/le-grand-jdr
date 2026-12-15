// Logique pure de l'index groupé d'une collection (testée sous Node, aucun import).
// Index = adventures/{aid}/{indexCol}/main { complete, rev, parts:[{ id, rev }], count }
//       + {indexCol}/{partId} { rev, items:[objets complets avec id] }.
// Chaque morceau a sa propre empreinte : seuls les morceaux modifiés sont réécrits
// (et relus par les joueurs) quand un objet change.
// Un document Firestore est limité à 1 Mio : les objets sont répartis en morceaux
// d'au plus PART_MAX_BYTES (estimation JSON UTF-8, marge pour l'encodage Firestore).

export const PART_MAX_BYTES = 600_000;

const _bytes = (value) => {
  const json = JSON.stringify(value) ?? '';
  return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(json).length : json.length * 2;
};

// Empreinte courte et stable du catalogue (détecte « rien n'a changé »).
export function catalogRev(items) {
  const json = JSON.stringify(items ?? []);
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < json.length; i++) {
    const c = json.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995);
  }
  return `${json.length.toString(36)}-${(h1 >>> 0).toString(36)}-${(h2 >>> 0).toString(36)}`;
}

// Répartit les objets en morceaux ≤ maxBytes (un objet seul trop gros → erreur :
// on garde alors la collection, cf. buildCollectionIndex).
export function splitItems(items, maxBytes = PART_MAX_BYTES) {
  const parts = [];
  let cur = [], size = 0;
  for (const item of items) {
    const b = _bytes(item) + 1;
    if (b > maxBytes) throw new Error(`document trop lourd pour l'index (${item?.id}, ${b} o)`);
    if (cur.length && size + b > maxBytes) { parts.push(cur); cur = []; size = 0; }
    cur.push(item); size += b;
  }
  if (cur.length) parts.push(cur);
  return parts;
}

// Docs à écrire pour publier `items` : { main, parts:[{ id, data }] }.
export function buildCollectionIndex(items, maxBytes = PART_MAX_BYTES) {
  // Même ordre que la collection (Firestore trie les documents par id).
  const sorted = [...(items || [])].sort((a, b) => (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0));
  const rev = catalogRev(sorted);
  const parts = splitItems(sorted, maxBytes).map((list, n) => ({ id: `p${n}`, data: { rev: catalogRev(list), items: list } }));
  return {
    rev,
    main: { complete: true, rev, parts: parts.map(p => ({ id: p.id, rev: p.data.rev })), count: sorted.length },
    parts,
  };
}

// Une boucle + couverture peut dépasser 600 ko, tout en tenant seule dans
// un document. Ne pas augmenter le budget total d’une publication. Au-delà,
// annoncer un repli explicite : un ancien index complet figerait la galerie.
export function buildAchievementIndex(items, maxParts) {
  const maxBytes = 1_000_000;
  const budget = PART_MAX_BYTES * maxParts;
  const fallback = { main: { complete:false, parts:[] }, parts:[] };
  // Éviter la sérialisation des grosses galeries (plusieurs dizaines de Mo).
  let mediaSize = 0;
  for (const item of items) {
    mediaSize += (item.imageUrl?.length || 0) + (item.videoUrl?.length || 0);
    if (mediaSize > budget) return fallback;
  }
  let total = 0;
  for (const item of items) {
    const bytes = _bytes(item) + 1;
    total += bytes;
    if (bytes > maxBytes || total > budget) return fallback;
  }
  const built = buildCollectionIndex(items, maxBytes);
  return built.parts.length > maxParts ? fallback : built;
}

// Reconstitue la liste depuis main + morceaux reçus ; null tant que l'ensemble
// n'est pas cohérent (morceau manquant ou d'une autre révision).
export function assembleCollectionIndex(main, partsById) {
  if (main?.complete !== true || !Array.isArray(main.parts)) return null;
  const items = [];
  for (const { id, rev } of main.parts) {
    const part = partsById?.[id];
    if (!part || part.rev !== rev || !Array.isArray(part.items)) return null;
    items.push(...part.items);
  }
  return items;
}
