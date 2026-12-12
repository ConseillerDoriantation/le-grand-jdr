// ==============================================================================
// VTT — Auto-synchronisation des tokens
// ------------------------------------------------------------------------------
// Crée les tokens manquants pour chaque perso et PNJ de l'aventure (1 token par
// entité, pas de création manuelle), nettoie les doublons de réserve. Déclenchée
// quand chars + npcs + tokens sont tous chargés (marqueurs posés par les snapshots
// de vtt.js). Extrait de vtt.js (cf. docs/vtt-decomposition.md).
// ==============================================================================
import { VS } from './vtt-state.js';
import { STATE } from '../../core/state.js';
import { db, doc, writeBatch, serverTimestamp, getDocs, query, where, limit } from '../../config/firebase.js';
import { _tokRef, _toksCol } from './vtt-refs.js';
import { _tokenEntityKey } from './vtt-utils.js';
import { _renderTraySoon } from './vtt-tray.js'; // circ. (rendu du tray, runtime)

let _autoSyncDone = false;   // empêche la double-création de tokens
let _autoSyncGen = 0;        // incrémentée au démontage : invalide une synchro en vol
export let _charsReady = false;
let _npcsReady = false, _toksReady = false;

// Marqueurs de disponibilité (appelés par les snapshots de vtt.js) : déclenchent
// la synchro quand chars + npcs + tokens sont tous chargés.
export function _markCharsReady() { _charsReady = true; _maybeSyncAutoTokens(); }
export function _markNpcsReady()  { _npcsReady  = true; _maybeSyncAutoTokens(); }
export function _markToksReady()  { _toksReady  = true; _maybeSyncAutoTokens(); }
export function _resetAutoSync()  { _autoSyncGen++; _autoSyncDone = false; _charsReady = false; _npcsReady = false; _toksReady = false; }

export function _maybeSyncAutoTokens() {
  if (!STATE.isAdmin || _autoSyncDone) return;
  if (!_charsReady || !_npcsReady || !_toksReady) return;
  _autoSyncDone = true;
  _syncAutoTokens();
}

let _reserveCleanupRunning = false;

// Doublons de réserve (même entité, sans pageId) : SEUL choix du survivant, l'id
// `auto_` d'abord puis l'ordre des ids. Le nettoyage les supprime ; l'auto-sync,
// lancée dans le même callback, les ignore (sinon chacun gardait un survivant
// différent et l'entité perdait ses deux tokens de réserve).
function _reserveDuplicateIds() {
  const seen = new Set();
  const duplicateIds = [];
  const reserve = Object.values(VS.tokens)
    .map(e => e.data)
    .filter(t => !t.pageId && _tokenEntityKey(t))
    .sort((a, b) => {
      const aAuto = a.id?.startsWith('auto_') ? 0 : 1;
      const bAuto = b.id?.startsWith('auto_') ? 0 : 1;
      return aAuto - bAuto || String(a.id).localeCompare(String(b.id));
    });
  for (const t of reserve) {
    const key = _tokenEntityKey(t);
    if (seen.has(key)) duplicateIds.push(t.id);
    else seen.add(key);
  }
  return duplicateIds;
}

export async function _cleanupReserveDuplicates() {
  if (!STATE.isAdmin || _reserveCleanupRunning) return;
  const duplicateIds = _reserveDuplicateIds();
  if (!duplicateIds.length) return;

  _reserveCleanupRunning = true;
  try {
    const batch = writeBatch(db);
    duplicateIds.forEach(id => batch.delete(_tokRef(id)));
    await batch.commit();
    duplicateIds.forEach(id => { VS.tokens[id]?.shape?.destroy(); delete VS.tokens[id]; });
    _renderTraySoon();
  } catch (e) {
    console.error('[vtt] cleanup reserve duplicates:', e);
  } finally {
    _reserveCleanupRunning = false;
  }
}

export async function _syncAutoTokens() {
  // Collection et génération capturées : si le MJ change d'aventure pendant la
  // vérification serveur, le lot calculé pour l'ancienne n'est jamais envoyé.
  const gen = _autoSyncGen;
  const toksCol = _toksCol();
  // ─ 1. Scanner les tokens existants : tokens orphelins + doublons réserve ─
  // Règle : un perso/PNJ peut avoir plusieurs tokens *placés* sur des pages
  // différentes (cf. _vttDuplicateOnPage), mais UN SEUL token en réserve
  // (pageId === null). Les doublons en réserve viennent de syncs concurrents
  // historiques (multi-tab / multi-admin) avant l'introduction des IDs
  // déterministes ci-dessous.
  const hasAnyToken     = new Set();  // 'c:<id>' | 'n:<id>' : a au moins 1 token
  const reserveDupes    = new Set(_reserveDuplicateIds());  // laissés à _cleanupReserveDuplicates
  const toDelete        = [];
  const toFixOwner      = [];         // { id, ownerId } : ownerId désynchro de character.uid

  for (const { data } of Object.values(VS.tokens)) {
    let key = null;
    if (data.characterId) key = 'c:' + data.characterId;
    else if (data.npcId)  key = 'n:' + data.npcId;
    if (!key) continue;
    // Doublon de réserve : supprimé par le nettoyage (même survivant), donc ni
    // suppression ni correction ici (un update sur un doc supprimé ferait
    // échouer tout le lot). L'entité a bien un token : le survivant.
    if (reserveDupes.has(data.id)) { hasAnyToken.add(key); continue; }

    // Orphelin : l'entité a été supprimée → drop quoi qu'il arrive
    if (data.characterId && !VS.characters[data.characterId]) { toDelete.push(data.id); continue; }
    if (data.npcId       && !VS.npcs[data.npcId])             { toDelete.push(data.id); continue; }

    hasAnyToken.add(key);

    // Réconciliation propriétaire : le token d'un perso doit refléter
    // character.uid (réassignation de compte / correction d'association),
    // sinon le joueur n'est pas reconnu « en ligne » et ne peut pas bouger son
    // token (la règle vttTokens compare ownerId à l'uid).
    if (data.characterId) {
      const want = VS.characters[data.characterId]?.uid || null;
      if ((data.ownerId || null) !== want) toFixOwner.push({ id: data.id, ownerId: want });
    }

  }

  // ─ 2. Identifier les entités sans aucun token → à créer ──────────────
  const toCreate = [];
  for (const c of Object.values(VS.characters)) {
    if (!hasAnyToken.has('c:' + c.id)) toCreate.push({
      detId: `auto_c_${c.id}`,
      name: c.nom || 'Personnage', type: 'player',
      characterId: c.id, npcId: null, beastId: null, ownerId: c.uid || null,
      controlDelegates: Array.isArray(c.controlDelegates) ? c.controlDelegates : [],
    });
  }
  for (const n of Object.values(VS.npcs)) {
    if (!hasAnyToken.has('n:' + n.id)) toCreate.push({
      detId: `auto_n_${n.id}`,
      name: n.nom || 'PNJ', type: 'npc',
      characterId: null, npcId: n.id, beastId: null, ownerId: null,
    });
  }
  // Les ennemis ne sont PAS auto-créés depuis le bestiaire : ils sont placés
  // manuellement depuis la section Bestiaire du tray.

  // Le MJ ne suit plus tous les tokens de toutes les scènes (quota) : avant de
  // créer un token « manquant », on vérifie côté serveur qu'aucun n'existe déjà
  // pour cette entité. Un ancien token sans `type` n'entre pas dans le listener
  // joueurs/PNJ : il faut donc le migrer ici, sinon sa fiche disparaît entièrement
  // de la Distribution bien que le document existe encore.
  // 1 lecture par entité absente du cache — les créations/migrations sont rares.
  const toRepair = [];
  if (toCreate.length) {
    const checks = await Promise.all(toCreate.map(async entry => {
      try {
        const snap = await getDocs(query(
          toksCol,
          where(entry.characterId ? 'characterId' : 'npcId', '==', entry.characterId || entry.npcId),
          limit(1),
        ));
        if (snap.empty) return true;

        const existing = snap.docs[0];
        const data = existing.data();
        const expectedType = entry.characterId ? 'player' : 'npc';
        const patch = {};
        if (data.type !== expectedType) patch.type = expectedType;
        if (entry.characterId && (data.ownerId || null) !== (entry.ownerId || null)) {
          patch.ownerId = entry.ownerId || null;
        }
        if (Object.keys(patch).length) toRepair.push({ id: existing.id, patch });
        return false;
      } catch {
        // Comportement conservateur : en cas de lecture refusée, ne jamais créer
        // un doublon susceptible d'écraser la position du token historique.
        return false;
      }
    }));
    for (let i = toCreate.length - 1; i >= 0; i -= 1) if (!checks[i]) toCreate.splice(i, 1);
    // VTT démonté, ou portée déjà basculée vers une autre aventure (le démontage
    // suit le changement de portée) : rien n'est écrit dans l'aventure quittée.
    if (gen !== _autoSyncGen || _toksCol().path !== toksCol.path) return;
  }

  if (!toCreate.length && !toDelete.length && !toFixOwner.length && !toRepair.length) return;

  const batch = writeBatch(db);
  for (const { detId, ...base } of toCreate) {
    // ID déterministe (auto_c_<id> / auto_n_<id>) : si deux syncs concurrents
    // (multi-tab, multi-admin) créent en même temps, `batch.set` écrase au
    // lieu de dupliquer → garantie d'unicité au niveau Firestore.
    batch.set(doc(toksCol, detId), {
      ...base,
      pageId: null, col: 0, row: 0,
      visible: false, imageUrl: null,
      movement: null, range: 1, attack: null, defense: null,
      hp: null, hpMax: null,
      movedThisTurn: false, attackedThisTurn: false, bonusActionThisTurn: false, reactionThisTurn: false,
      createdAt: serverTimestamp(),
    });
  }
  for (const id of new Set(toDelete)) batch.delete(doc(toksCol, id));
  for (const { id, ownerId } of toFixOwner) batch.update(doc(toksCol, id), { ownerId });
  for (const { id, patch } of toRepair) batch.update(doc(toksCol, id), patch);
  await batch.commit().catch(e => console.error('[vtt] auto-sync tokens:', e));
}

