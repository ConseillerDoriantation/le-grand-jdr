// ══════════════════════════════════════════════════════════════════════════════
// CHARACTER-PAGES.JS — Stockage des biographies DANS LEUR PROPRE DOCUMENT.
//
// Firestore plafonne un document à 1 Mo. La bio (free-page, images base64) vivait
// sur le doc perso, à côté de l'inventaire/builds → un deck riche faisait dépasser
// la limite et bloquait TOUTE écriture du perso. On la déporte dans une collection
// dédiée `characterPages/{charId}` (1 doc/perso) → budget de 1 Mo INDÉPENDANT.
//
// Rétro-compat : tant qu'un perso n'a pas été ré-enregistré, sa bio reste sur
// `character.bioPage` (legacy) et `bioPageFor` y retombe. La migration est
// automatique au 1er enregistrement (déplacement + effacement du champ legacy).
//
// Le texte partagé par Profil et Joueurs coexiste avec les anciennes diapos,
// conservées sans les réécrire.
// Session-live : `characterPages` est dans _LAZY_SESSION_COLLECTIONS (0 lecture
// en plus après le 1er snapshot). Un seul abonnement par session d'aventure.
// ══════════════════════════════════════════════════════════════════════════════
import { subscribeCollection, saveDoc, batchSaveInCol } from '../data/firestore.js';

const _cache = new Map(); // charId -> doc, depuis le snapshot session-live
let _ready = false;
let _unsub = null;
let _readyPromise = Promise.resolve();
let _resolveReady = null;
const _listeners = new Set();

// Monté à la première ouverture d'une page qui affiche les bios. L'abonnement
// reste session-live ensuite, sans relecture lors des navigations suivantes.
export function initCharacterPages() {
  if (_unsub) return _readyPromise;
  _readyPromise = new Promise(resolve => { _resolveReady = resolve; });
  _unsub = subscribeCollection('characterPages', (docs) => {
    _cache.clear();
    (docs || []).forEach((d) => { if (d?.id) _cache.set(d.id, d); });
    _ready = true;
    _resolveReady?.();
    _resolveReady = null;
    _listeners.forEach((fn) => { try { fn(); } catch (err) { console.warn('[character-pages] abonné en erreur', err); } });
  });
  return _readyPromise;
}

export function teardownCharacterPages() {
  try { _unsub?.(); } catch { /* déjà désabonné */ }
  _unsub = null;
  _resolveReady?.();
  _resolveReady = null;
  _readyPromise = Promise.resolve();
  _ready = false;
  _cache.clear();
}

// Enregistre un rappel déclenché à chaque mise à jour des bios (pour re-render).
// Renvoie une fonction de désabonnement.
export function onCharacterPagesChange(fn) {
  _listeners.add(fn);
  return () => _listeners.delete(fn);
}

// bioPage effectif d'un perso : le doc dédié en priorité, sinon le champ legacy
// (perso non encore migré, ou cache pas encore prêt → on ne perd jamais la bio).
export function bioPageFor(char) {
  if (!char) return null;
  const doc = _ready ? _cache.get(char.id) : null;
  if (doc && Object.hasOwn(doc, 'bioPage')) return doc.bioPage || null;
  return char.bioPage || null;
}

// undefined = pas encore de texte Profil ; '' = biographie vidée volontairement.
export function profileBioHtmlFor(charId) {
  return _cache.get(charId)?.profileBioHtml;
}

// Patch local immédiat (rendu sans attendre le prochain snapshot).
function patchCachedPage(charId, fields) {
  _cache.set(charId, { ..._cache.get(charId), ...fields });
}

// Écrit la bio dans son doc dédié. Peut lever (ex. permission-denied si la règle
// Firestore n'est pas encore déployée) → l'appelant gère le repli.
export async function saveCharacterPage(charId, bioPage) {
  const fields = { bioPage: bioPage || null, updatedAt: Date.now() };
  await saveDoc('characterPages', charId, fields);
  patchCachedPage(charId, fields);
}

export async function saveCharacterProfileBio(charId, html, { presentation } = {}) {
  const fields = { profileBioHtml: html, updatedAt: Date.now() };
  if (presentation) {
    // Publier la bio et enregistrer ses réglages de visibilité ensemble.
    await batchSaveInCol([
      { col: 'characterPages', id: charId, data: fields },
      { col: 'players', ...presentation },
    ]);
  } else {
    await saveDoc('characterPages', charId, fields);
  }
  patchCachedPage(charId, fields);
}
