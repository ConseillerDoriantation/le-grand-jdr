import { _norm } from '../../shared/html.js';
import { isTemporarySummonToken } from './vtt-summon-utils.js';
import { PRESENCE_TTL_MS } from '../../shared/presence-ttl.js';

/** Une fiche explicite reste la seule référence pendant son chargement.
 * ownerId donne le contrôle du pion, pas les caractéristiques du propriétaire.
 * Seuls les anciens pions de joueur sans lien ont besoin du repli par nom. */
export function resolveTokenCharacter(token, characters) {
  if (!token || token.npcId || token.beastId || isTemporarySummonToken(token)) return null;
  if (token.characterId) return characters?.[token.characterId] || null;
  if (!token.ownerId || (token.type && token.type !== 'player')) return null;
  const owned = Object.values(characters || {}).filter(c => c?.uid === token.ownerId);
  if (owned.length === 1) return owned[0];
  const name = _norm(token.name);
  if (!name) return null;
  const matches = owned.filter(c => _norm(c.nom) === name);
  return matches.length === 1 ? matches[0] : null;
}

function _relay(character, ownerId) {
  const id = character?.controlRelayUid;
  return id && id !== ownerId && Array.isArray(character.controlDelegates)
    && character.controlDelegates.includes(id) ? id : null;
}

// Une simple autorisation ne suffit pas pour suggérer de déplacer le pion
// d’un absent. Un relais explicitement confié à un joueur en ligne, oui.
export function onlineTokenPlayerId(token, characters, presence, now = Date.now()) {
  const character = resolveTokenCharacter(token, characters);
  const ownerId = character?.uid || token?.ownerId;
  const online = uid => uid && presence?.[uid] && now - (presence[uid].lastSeen || 0) < PRESENCE_TTL_MS;
  const relayId = _relay(character, ownerId);
  return online(relayId) ? relayId : online(ownerId) ? ownerId : null;
}

// Le relais ne remplace jamais le propriétaire. On peut rechercher les deux
// noms, même hors ligne, sans confondre leur fiche avec celle du pion.
export function tokenPlayerNames(token, characters, adventure, presence) {
  const character = resolveTokenCharacter(token, characters);
  const ownerId = character?.uid || token?.ownerId;
  const name = uid => {
    const profile = adventure?.memberProfiles?.[uid];
    return profile?.pseudo || profile?.displayName || presence?.[uid]?.pseudo || '';
  };
  const owner = name(ownerId) || character?.ownerPseudo || '';
  const relayId = _relay(character, ownerId);
  const relayed = !!relayId;
  return {owner, active:relayed ? name(relayId) || 'Délégué' : owner, relayed};
}

// Le pion peut être réaffecté pendant qu'un jet est en préparation. La clé
// exclut volontairement position, ressources et nom, qui changent en jeu.
export function rollActorKey(token, characters) {
  if (!token) return null;
  if (isTemporarySummonToken(token)) return 'summon:' + (token.summonOwnerCharId || token.summonOwnerId || token.id);
  if (token.npcId) return 'npc:' + token.npcId;
  if (token.beastId) return 'beast:' + token.beastId;
  const character = resolveTokenCharacter(token, characters);
  if (character) return 'character:' + character.id;
  return token.characterId ? null : 'token:' + token.id;
}

// Résout le token qui peut réellement porter une interaction personnelle
// (émote, action rapide…). La sélection peut viser un ennemi pour l'attaquer ou
// l'inspecter : elle ne vaut donc jamais, à elle seule, autorisation de contrôle.
export function resolveControlledTokenId(selectedId, entries, activePageId, canControl) {
  const tokenOf = id => entries?.[id]?.data || null;
  const eligible = token => !!token
    && (!activePageId || token.pageId === activePageId)
    && canControl(token);

  const selected = tokenOf(selectedId);
  if (eligible(selected)) return selected.id;

  const fallback = Object.values(entries || {})
    .map(entry => entry?.data)
    .find(eligible);
  return fallback?.id || null;
}

export const VTT_ROLL_WITHOUT_TOKEN = '@account';

export function canRepeatRoll(entry, actorId, actorKey) {
  if (!actorId || entry?.simulated || entry?.actorId !== actorId) return false;
  return actorId === VTT_ROLL_WITHOUT_TOKEN || (!!actorKey && actorKey === entry.actorKey);
}

/** Le lanceur et l'exécution doivent résoudre le même jet, sans repli sur un
 * autre personnage si l'identifiant affiché n'est plus valide. */
export function resolveVttRollActor(selectedId, entries, activePageId, canControl, { explicitId, isAdmin = false } = {}) {
  const eligible = token => !!(token?.characterId || token?.npcId || token?.beastId)
    && (!activePageId || token.pageId === activePageId)
    && (isAdmin || token.visible !== false)
    && canControl(token);
  const candidates = Object.values(entries || {}).map(entry => entry?.data).filter(eligible);
  const find = id => candidates.find(token => token.id === id);
  let token = null;
  let actorId = null;
  if (explicitId === VTT_ROLL_WITHOUT_TOKEN) {
    actorId = VTT_ROLL_WITHOUT_TOKEN;
  } else if (explicitId) {
    const requested = find(explicitId);
    if (eligible(requested)) token = requested;
  } else {
    const selected = find(selectedId);
    if (eligible(selected)) token = selected;
    else if (isAdmin || candidates.length === 0) actorId = VTT_ROLL_WITHOUT_TOKEN;
    else if (candidates.length === 1) token = candidates[0];
  }
  return { actorId: token?.id || actorId, token, candidates };
}

/** Une liste vide sur la fiche est un retrait explicite de toute délégation.
 * Un ancien pion ne sert de référence que tant que cette liste n'existe pas. */
export function hasTokenControl(token, uid, character) {
  if (!token || !uid) return false;
  const ownerId = character?.uid || token.ownerId;
  if (ownerId === uid) return true;
  if (Array.isArray(character?.controlDelegates)) return character.controlDelegates.includes(uid);
  if (token.ownerId && token.ownerId !== ownerId) return false;
  return Array.isArray(token.controlDelegates) && token.controlDelegates.includes(uid);
}

/** Retourne le token personnage qui prouve un contrôle direct ou délégué. */
export function resolveCharacterControlToken(charId, entries, uid, characters = null) {
  if (!charId || !uid) return null;
  const character = characters?.[charId];
  return Object.values(entries || {})
    .map(entry => entry?.data || entry)
    .find(token => token?.characterId === charId && hasTokenControl(token, uid, character))
    || null;
}

/** Propriété ou délégation d'un personnage pour un UID donné, sans dépendre du
 * rôle du spectateur courant (utile au MJ qui consulte le roster d'un joueur). */
export function isCharacterGrantedToUid(character, entries, uid, characters = null) {
  if (!character || !uid) return false;
  if (character.uid === uid) return true;
  if (Array.isArray(character.controlDelegates)) return character.controlDelegates.includes(uid);
  return !!resolveCharacterControlToken(character.id, entries, uid, characters || { [character.id]:character });
}

/** Tokens de personnages contrôlés, sans inclure PNJ, ennemis ou invocations. */
export function controlledCharacterTokens(entries, canControl) {
  if (typeof canControl !== 'function') return [];
  return Object.values(entries || {})
    .map(entry => entry?.data || entry)
    .filter(token => token?.characterId && canControl(token));
}

/** Personnages réellement absents de la scène et donc invocables. */
export function invocableCharacterTokens(entries, activePageId, canControl) {
  if (!activePageId) return [];
  const tokens = Object.values(entries || {}).map(entry => entry?.data || entry).filter(Boolean);
  const onPageCharacters = new Set(tokens
    .filter(token => token.characterId && token.pageId === activePageId)
    .map(token => token.characterId));
  return controlledCharacterTokens(entries, canControl).filter(token =>
    token.pageId !== activePageId && !onPageCharacters.has(token.characterId));
}

// Un pion déjà disponible en réserve reste plaçable directement. Si la
// réserve n'est pas chargée côté joueur, c'est le MJ qui vérifiera sa présence.
export function charactersWithoutPawn(characters, entries, uid, pageId) {
  if (!uid || !pageId) return [];
  const known = new Set();
  for (const entry of Object.values(entries || {})) {
    const token = entry?.data || entry;
    const character = resolveTokenCharacter(token,characters);
    if (character && hasTokenControl(token,uid,character)) known.add(character.id);
  }
  return Object.values(characters || {}).filter(c =>
    c?.id && !known.has(c.id) && isCharacterGrantedToUid(c,entries,uid,characters))
    .sort((a,b) => +(b.uid === uid) - +(a.uid === uid) || String(a.nom).localeCompare(String(b.nom),'fr'));
}

export function requestedPawn(message, characters, entries, pageId, now = Date.now()) {
  const request = message?.placementRequest;
  const date = message?.createdAt?.toMillis?.() ?? 0;
  if (!pageId || message?.type !== 'chat' || request?.pageId !== pageId || !date ||
      date > now + 60000 || now - date > 15 * 60000) return null;
  const c = characters?.[request.charId];
  if (!c?.id || !isCharacterGrantedToUid(c,entries,message.authorId,characters)) return null;
  const present = Object.values(entries || {}).some(entry => {
    const t = entry?.data || entry;
    return t?.pageId === pageId && resolveTokenCharacter(t,characters)?.id === c.id;
  });
  return present ? null : c;
}
