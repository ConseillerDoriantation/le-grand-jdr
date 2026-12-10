// Références historiques : pas de recherche par nom ni de suppression d'un
// message entier. Un ancien jet de zone peut concerner plusieurs personnages.
export const REMOVED_CHARACTER_NAME = 'Personnage supprimé';

// Les quêtes modernes utilisent { charId, uid }, la Trame des { id } ou des
// chaînes. Ne jamais identifier un personnage par le compte, partagé par ses PJ.
function participantCharacterId(entry) {
  return typeof entry === 'string' ? entry
    : entry?.charId || entry?.characterId || entry?.persoId || entry?.linkedCharId || entry?.id;
}

export function planQuestCharacterCleanup(ids, { quests = [], story = [] } = {}) {
  const removed = new Set(ids);
  if (!removed.size) return [];
  const changes = [];
  const clean = (record, fields) => {
    const data = {};
    for (const field of fields) {
      const entries = record?.[field];
      if (!Array.isArray(entries)) continue;
      const kept = entries.filter(entry => !removed.has(participantCharacterId(entry)));
      if (kept.length !== entries.length) data[field] = kept;
    }
    return data;
  };
  const add = (col, id, data) => {
    if (id && Object.keys(data).length) changes.push({ type: 'update', col, id, data });
  };
  const fields = ['participants', 'membres'];
  for (const quest of quests) add('quests', quest?.id, clean(quest, ['participants']));
  for (const mission of story) {
    const data = clean(mission, fields);
    const groups = mission?.groupes;
    if (Array.isArray(groups)) {
      const next = groups.map(group => {
        const patch = clean(group, fields);
        return Object.keys(patch).length ? { ...group, ...patch } : group;
      });
      if (next.some((group, i) => group !== groups[i])) data.groupes = next;
    }
    add('story', mission?.id, data);
  }
  return changes;
}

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
