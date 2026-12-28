// ==============================================================================
// VTT — Auto-synchronisation des tokens
// ------------------------------------------------------------------------------
// Chaque catalogue se synchronise indépendamment, après confirmation du
// serveur pour ses fiches ET ses pions. Les PNJ attendent la Distribution.
// Un cache partiel de PNJ sur la scène ne doit jamais provoquer de suppression.
// ==============================================================================
import { VS } from './vtt-state.js';
import { STATE } from '../../core/state.js';
import { db, doc, writeBatch, serverTimestamp, getDocs, query, where } from '../../config/firebase.js';
import { _tokRef, _toksCol } from './vtt-refs.js';
import { _tokenEntityKey } from './vtt-utils.js';
import { _renderTraySoon } from './vtt-tray.js'; // circ. (rendu du tray, runtime)

const _autoSyncDone = new Map();
const _rosterReady = new Set();
const _tokensReady = new Set();
let _autoSyncGen = 0;
export let _charsReady = false;

export function _pauseRoster(type) {
  _rosterReady.delete(type);
  _autoSyncDone.delete(type);
}

export function _hasLinkedRoster() { return _rosterReady.has('player'); }

export function _markCharsReady(linksChanged = false) {
  if (linksChanged) _autoSyncDone.delete('player');
  _charsReady = true;
  _rosterReady.add('player');
  _maybeSyncAutoTokens('player');
}
export function _markNpcsReady(linksChanged = false) {
  if (linksChanged) _autoSyncDone.delete('npc');
  _rosterReady.add('npc');
  _maybeSyncAutoTokens('npc');
}
export function _markToksReady(type) { _tokensReady.add(type); _maybeSyncAutoTokens(type); }
export function _pausePlayerTokens() { _tokensReady.delete('player'); _autoSyncDone.delete('player'); }
export function _resetAutoSync()  { _autoSyncGen++; _autoSyncDone.clear(); _rosterReady.clear(); _tokensReady.clear(); _charsReady = false; }

function _maybeSyncAutoTokens(type) {
  if (!STATE.isAdmin || _autoSyncDone.has(type)) return;
  if (!_rosterReady.has(type) || !_tokensReady.has(type)) return;
  // Un changement de propriétaire pendant le contrôle invalide le lot
  // précédent, sans annuler une vérification indépendante des PNJ.
  const ticket = {};
  _autoSyncDone.set(type, ticket);
  ticket.pending = _syncAutoTokens(type, ticket)
    .catch(error => console.warn('[vtt] préparation de la réserve',error))
    .finally(() => { ticket.pending = null; });
}

// Le premier instantané confirme le chargement, pas encore la création des
// pions des nouvelles fiches. Réutiliser uniquement la tâche déjà en cours.
export function pendingPlayerSync() {
  return _autoSyncDone.get('player')?.pending;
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

  const gen = _autoSyncGen;
  _reserveCleanupRunning = true;
  try {
    const batch = writeBatch(db);
    duplicateIds.forEach(id => batch.delete(_tokRef(id)));
    await batch.commit();
    if (gen !== _autoSyncGen) return;
    duplicateIds.forEach(id => {
      if (VS.tokens[id]?.data.pageId) return;
      VS.tokens[id]?.shape?.destroy();
      delete VS.tokens[id];
    });
    _renderTraySoon();
  } catch (e) {
    console.error('[vtt] cleanup reserve duplicates:', e);
  } finally {
    _reserveCleanupRunning = false;
  }
}

async function _syncAutoTokens(type, ticket) {
  const isPlayer = type === 'player';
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
  const toRepair = [];

  for (const { data } of Object.values(VS.tokens)) {
    let key = null;
    if (data.characterId) key = 'c:' + data.characterId;
    else if (data.npcId)  key = 'n:' + data.npcId;
    if (!key || !!data.characterId !== isPlayer) continue;
    // Doublon de réserve : supprimé par le nettoyage (même survivant), donc ni
    // suppression ni correction ici (un update sur un doc supprimé ferait
    // échouer tout le lot). L'entité a bien un token : le survivant.
    if (reserveDupes.has(data.id)) { hasAnyToken.add(key); continue; }

    // Orphelin : l'entité a été supprimée → drop quoi qu'il arrive
    if (data.characterId && !VS.characters[data.characterId]) { toDelete.push(data.id); continue; }
    if (data.npcId       && !VS.npcs[data.npcId])             { toDelete.push(data.id); continue; }

    hasAnyToken.add(key);

    // Un ancien pion sans type peut déjà être chargé par le flux de scène :
    // il n'entrera pas dans la vérification des fiches « sans pion » plus bas.
    const patch = {};
    if (!data.type) patch.type = type;
    if (data.characterId) {
      const want = VS.characters[data.characterId]?.uid || null;
      if ((data.ownerId || null) !== want) patch.ownerId = want;
    }
    if (Object.keys(patch).length) toRepair.push({id:data.id, patch});

  }

  // ─ 2. Identifier les entités sans aucun token → à créer ──────────────
  const toCreate = [];
  for (const c of isPlayer ? Object.values(VS.characters) : []) {
    if (!hasAnyToken.has('c:' + c.id)) toCreate.push({
      detId: `auto_c_${c.id}`,
      name: c.nom || 'Personnage', type: 'player',
      characterId: c.id, npcId: null, beastId: null, ownerId: c.uid || null,
      controlDelegates: Array.isArray(c.controlDelegates) ? c.controlDelegates : [],
    });
  }
  for (const n of isPlayer ? [] : Object.values(VS.npcs)) {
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
  // Un seul « in » par lot homogène : une réserve vide de 100 PNJ ne
  // facture plus 100 requêtes vides. Pas de limit, car plusieurs scènes
  // peuvent porter un pion de la même fiche et masquer le suivant.
  if (toCreate.length) {
    const field = isPlayer ? 'characterId' : 'npcId';
    const missing = new Set();
    const batches = [];
    for (let i = 0; i < toCreate.length; i += 30) batches.push(toCreate.slice(i, i + 30));
    await Promise.all(batches.map(async entries => {
      try {
        const ids = entries.map(entry => entry[field]);
        const snap = await getDocs(query(toksCol, where(field, 'in', ids)));
        if (snap.metadata?.fromCache || snap.metadata?.hasPendingWrites) return;
        const byEntity = new Map(snap.docs.map(d => [d.data()[field], d]));
        for (const entry of entries) {
          const existing = byEntity.get(entry[field]);
          if (!existing) { missing.add(entry); continue; }
          const data = existing.data();
          const expectedType = entry.characterId ? 'player' : 'npc';
          const patch = {};
          if (data.type !== expectedType) patch.type = expectedType;
          if (entry.characterId && (data.ownerId || null) !== (entry.ownerId || null)) {
            patch.ownerId = entry.ownerId || null;
          }
          if (Object.keys(patch).length) toRepair.push({ id: existing.id, patch });
        }
      } catch (error) {
        // Si un lot est indisponible, ne jamais créer de doublon à sa place.
        console.warn('[vtt] Vérification de la réserve indisponible', error);
      }
    }));
    if (gen !== _autoSyncGen || _toksCol().path !== toksCol.path) return;
    if (_autoSyncDone.get(type) !== ticket || !STATE.isAdmin) return;
    const linked = new Set(Object.values(VS.tokens).map(({data}) => data[field]));
    for (let i = toCreate.length - 1; i >= 0; i--) {
      const row = toCreate[i];
      if (!missing.has(row) || linked.has(row[field]) || VS.tokens[row.detId]) toCreate.splice(i, 1);
    }
  }

  if (!toCreate.length && !toDelete.length && !toRepair.length) return;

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
  for (const { id, patch } of toRepair) batch.update(doc(toksCol, id), patch);
  await batch.commit().catch(e => console.error('[vtt] auto-sync tokens:', e));
}

