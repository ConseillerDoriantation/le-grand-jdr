// Références historiques : pas de recherche par nom ni de suppression d'un
// message entier. Un ancien jet de zone peut concerner plusieurs personnages.
export const REMOVED_CHARACTER_NAME = 'Personnage supprimé';

export function removedCharacterRefs(records = {}) {
  return {
    characters: new Set(Object.keys(records || {})),
    tokens: new Set(Object.values(records || {}).flatMap(ids => Array.isArray(ids) ? ids : [])),
  };
}

export function redactRemovedCharacterFromLog(log, refs) {
  const { characters, tokens } = refs;
  const targetRemoved = row => characters.has(row?.characterId)
    || characters.has(row?.summonOwnerCharId)
    || tokens.has(row?.tokenId) || tokens.has(row?.defenderTokenId);
  const hasSource = characters.has(log.sourceCharacterId) || tokens.has(log.sourceTokenId);
  const hasTarget = targetRemoved(log);
  const hasMultiTarget = log.targets?.some?.(targetRemoved);
  if (!hasSource && !hasTarget && !hasMultiTarget) return log;

  const safe = { ...log, undo: null };
  if (hasSource) Object.assign(safe, {
    sourceCharacterId: null, sourceTokenId: null, characterImage: null,
    attackerName: REMOVED_CHARACTER_NAME, casterName: REMOVED_CHARACTER_NAME,
    characterName: REMOVED_CHARACTER_NAME,
  });
  if (hasTarget) {
    Object.assign(safe, {
      characterId: null, tokenId: null, summonOwnerCharId: null,
      defenderTokenId: null, defenderImage: null, targetImage: null,
      defenderName: REMOVED_CHARACTER_NAME, targetName: REMOVED_CHARACTER_NAME,
      tokenName: REMOVED_CHARACTER_NAME, characterName: REMOVED_CHARACTER_NAME,
    });
    if (['roll', 'dice-free', 'save', 'dot-tick', 'concentration-save'].includes(log.type)) safe.characterImage = null;
  }
  if (hasMultiTarget) {
    safe.targets = log.targets.map(row => targetRemoved(row) ? {
      ...row, tokenId: null, characterId: null, summonOwnerCharId: null, targetImage: null,
      name: REMOVED_CHARACTER_NAME,
    } : row);
    if (typeof log.targetName === 'string') safe.targetName = safe.targets.map(row => row.name).filter(Boolean).join(', ');
  }
  return safe;
}

export function hideRemovedCharacterStats(data) {
  if (!data?.chars || !data.removedCharacters) return data;
  return {
    ...data,
    chars: Object.fromEntries(Object.entries(data.chars)
      .filter(([id]) => !Object.hasOwn(data.removedCharacters, id))),
  };
}
