// ══════════════════════════════════════════════════════════════════════════════
// WORLD-PAGES.JS — Contenu « diapo » (free-page) des sections du Guide, DANS DES
// DOCUMENTS DÉDIÉS.
//
// world/main est UN seul doc partagé par toutes les sections → y mettre un deck
// free-page (images base64) par section ferait exploser la limite Firestore de
// 1 Mo. On déporte le contenu de chaque section dans `worldPages/{sectionId}`
// (1 doc/section) → budget de 1 Mo INDÉPENDANT par section.
//
// world/main ne garde que les MÉTADONNÉES légères (titre, icône, bannière,
// visibilité, catégorie) + le `contenu` legacy (HTML rich-text) tant qu'une
// section n'a pas été ré-éditée → repli et auto-migration au 1er enregistrement.
//
// Session-live via _LAZY_SESSION_COLLECTIONS (0 lecture en plus). Miroir de
// shared/character-pages.js.
// ══════════════════════════════════════════════════════════════════════════════
import { saveDoc, deleteFromCol } from '../data/firestore.js';
import { createLivePageStore } from './live-page-store.js';

const _store = createLivePageStore('worldPages', { label: 'world-pages', mapDoc: d => d.page || null });
const _cache = _store.cache; // sectionId -> page (deck free-page)

// Monté uniquement à la première ouverture du Guide.
export function initWorldPages() { return _store.init(); }
export function teardownWorldPages() { return _store.teardown(); }
export function onWorldPagesChange(fn) { return _store.onChange(fn); }

// Deck effectif d'une section : le doc dédié en priorité, sinon rien (le legacy
// `contenu` HTML est géré côté world.js, hors de ce store).
export function worldPageFor(sectionId) {
  if (!sectionId) return null;
  if (_store.isReady() && _cache.has(sectionId)) return _cache.get(sectionId) || null;
  return null;
}

export function setCachedWorldPage(sectionId, page) {
  _cache.set(sectionId, page || null);
}

export async function saveWorldPage(sectionId, page) {
  await saveDoc('worldPages', sectionId, { page: page || null, updatedAt: Date.now() });
  setCachedWorldPage(sectionId, page);
}

export async function deleteWorldPage(sectionId) {
  _cache.delete(sectionId);
  try { await deleteFromCol('worldPages', sectionId); } catch (_) { /* absent = OK */ }
}
