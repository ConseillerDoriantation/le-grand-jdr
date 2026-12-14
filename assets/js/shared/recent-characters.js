// ══════════════════════════════════════════════════════════════════════════════
// SHARED / RECENT-CHARACTERS.JS — Fiches personnage ouvertes récemment
//
// Pile « dernière ouverte en tête », par compte et par aventure, qui alimente les
// raccourcis du sélecteur de la fiche. Distincte de recent-navigation.js : cette
// liste-là (12 entrées) mélange pages, PNJ et recherches, si bien que la simple
// navigation entre pages finit par en évincer les personnages.
// localStorage uniquement (confort propre à l'appareil) : aucun accès Firestore.
// ══════════════════════════════════════════════════════════════════════════════
import { STATE } from '../core/state.js';
import { lsJson } from './local-storage.js';

export const RECENT_CHARACTERS_MAX = 8;

function _storageKey() {
  return `jdr-recent-characters:v1:${STATE.user?.uid || 'anonymous'}:${STATE.adventure?.id || 'global'}`;
}

/** Pur : `id` en tête, sans doublon ni valeur vide, au plus `max` entrées. */
export function pushRecentId(ids, id, max = RECENT_CHARACTERS_MAX) {
  const rest = (Array.isArray(ids) ? ids : []).filter(x => typeof x === 'string' && x && x !== id);
  return [...new Set(id ? [id, ...rest] : rest)].slice(0, max);
}

/**
 * Pur : personnages récents encore présents dans `chars`, dans l'ordre de la
 * pile, sans `excludeId` (la fiche affichée) ni doublon.
 */
export function pickRecentCharacters(ids, chars, { excludeId = '', max = 5 } = {}) {
  const byId = new Map((chars || []).filter(c => c?.id).map(c => [c.id, c]));
  const picked = [];
  const seen = new Set([excludeId]);
  for (const id of Array.isArray(ids) ? ids : []) {
    if (picked.length >= max) break;
    if (seen.has(id) || !byId.has(id)) continue;
    seen.add(id);
    picked.push(byId.get(id));
  }
  return picked;
}

export function getRecentCharacterIds() {
  const ids = lsJson.get(_storageKey(), []);
  return Array.isArray(ids) ? ids.filter(id => typeof id === 'string' && id) : [];
}

/** Note l'ouverture d'une fiche. N'écrit que si l'ordre change : la fiche se re-rend souvent. */
export function rememberRecentCharacter(id) {
  if (!id) return;
  const ids = getRecentCharacterIds();
  if (ids[0] === id) return;
  lsJson.set(_storageKey(), pushRecentId(ids, id));
}
