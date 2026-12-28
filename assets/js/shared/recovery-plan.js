// Une restauration n'est pas le rejeu de la sauvegarde de l'aventure.
// On ne remet que les documents disparus et les champs encore dans l'état
// laissé par la suppression. Pas de remise en jeu de butin ou de transactions.
import { deckHasRoomFor, spellValidationState, isAlwaysPreparedSpell } from './spell-deck.js';
import { removeStatsSessionsFromData } from './stats-session-data.js';

const links = {
  characters: ['relations'], quests: ['participants'], story: ['membres','participants','groupes'],
  achievements: ['contributeurs','by'], achievements_secret: ['contributeurs','by'],
  bastion: ['fondateurs'], bastionInvestments: ['charId','charName'],
  bastionScopedInvestments: ['charId','charName'], settings: ['ids','overrides'],
};
const associated = ['players','characterMedia','npc_affinites','characterPages','characterPortraits'];
export const kindNames = { characters:'Personnage', shop:'Article', story:'Mission', npcs:'PNJ', spell:'Sort' };

export function recreate(col, record) {
  const { id, ...data } = record;
  return { col, id, type:'create', data };
}

export function characterRecovery(id, records, changes) {
  const main = records.characters.find(c => c.id === id);
  const plan = [recreate('characters',main)];
  for (const change of changes) {
    const { col, id: docId, data } = change;
    if (col === 'vtt' && docId === 'session') {
      plan.push({col, id:docId, type:'unhide', charId:id, expected:data.removedCharacters[id]});
      continue;
    }
    if (col === 'stats') {
      const saved = records.stats?.chars?.[id];
      const sessions = Object.keys(records.stats?.sessions || {}).filter(k => saved?.bySession?.[k] || saved?.byDate?.[k]);
      plan.push({col, id:docId, type:'stats', charId:id, saved, sessions});
      continue;
    }
    if (col === 'statsRollups') {
      const { scopes, version, generatedAt } = records.statsRollups;
      const details = Object.entries(scopes).filter(([,scope]) => scope?.byCharacter?.[id])
        .map(([key,scope]) => [key,scope.byCharacter[id]]);
      plan.push({col, id:docId, type:'rollups', charId:id, details, version, generatedAt});
      continue;
    }
    if (!associated.includes(col) && !Object.hasOwn(links,col)) continue;
    const before = col === 'characterPages' ? records.bioPage
      : col === 'characterPortraits' ? records.portraits
      : col === 'settings' ? (docId === 'mvpOverrides' ? records.mvp : records.hiddenStats)
      : records[col]?.find(item => item.id === docId);
    if (!before) continue;
    if (change.type === 'delete' && associated.includes(col)) plan.push(recreate(col,{ ...before, id:docId }));
    if (change.type === 'update') {
      const fields = Object.keys(data).filter(key => links[col]?.includes(key))
        .map(key => ({ key, value:before[key], expected:data[key] }));
      if (fields.length) plan.push({col, id:docId, type:'relink', fields});
    }
  }
  return plan;
}

// Les maps Firestore peuvent être relues avec leurs clés dans un ordre différent.
function same(a,b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b,k) && same(a[k],b[k]));
}

export function restoreSpell(host, { spell, index }, deckMax) {
  if (!host) throw new Error('Restaure d’abord la fiche qui porte ce sort.');
  const deck = [...(host.deck_sorts || [])];
  if (deck.some(s => spell.id ? s.id === spell.id : same(s,spell))) throw new Error('Ce sort est déjà présent.');
  const copy = { ...spell };
  if (copy.catId && !host.sort_cats?.some(cat => cat.id === copy.catId)) copy.catId = '';
  if (copy.actif && (spellValidationState(copy) !== 'ok' ||
      (!isAlwaysPreparedSpell(copy) && !deckHasRoomFor({ ...copy, actif:false },deck,deckMax)))) copy.actif = false;
  deck.splice(Math.min(index,deck.length),0,copy);
  return { deck_sorts:deck };
}

export function recoveryChange(task, current, { primary, remove, deckMax } = {}) {
  const { col, id, type, charId } = task;
  if (type === 'create') {
    if (current && primary) throw new Error('Cette fiche existe déjà. Elle n’a pas été écrasée.');
    return current ? null : { type:'create', data:task.data };
  }
  if (type === 'spell') return { type:'update', data:restoreSpell(current,task,deckMax) };
  if (!current) return null;
  if (type === 'relink' && task.fields.length &&
      task.fields.every(f => links[col]?.includes(f.key) && same(current[f.key],f.expected))) {
    return { type:'update', data:Object.fromEntries(task.fields.map(f => [f.key,f.value ?? remove])) };
  }
  if (!/^[\w-]+$/.test(charId) || !charId) return null;
  if (type === 'unhide' && col === 'vtt' && id === 'session' && same(current.removedCharacters?.[charId],task.expected)) {
    return { type:'update', data:{ [`removedCharacters.${charId}`]:remove } };
  }
  if (type === 'stats' && col === 'stats' && id === 'main' && current.removedCharacters?.[charId] === true) {
    const data = { [`removedCharacters.${charId}`]:remove };
    if (task.saved && !current.chars?.[charId]) {
      const removed = (task.sessions || []).filter(key => !current.sessions?.[key]);
      const saved = removed.length ? structuredClone(task.saved) : task.saved;
      if (removed.length) removeStatsSessionsFromData({chars:{[charId]:saved}},removed);
      data[`chars.${charId}`] = saved;
    }
    return { type:'update', data };
  }
  if (type === 'rollups' && col === 'statsRollups' && id === 'main' &&
      current.version === task.version && current.generatedAt === task.generatedAt) {
    const scopes = { ...current.scopes };
    let restored = false;
    for (const [key,details] of task.details) {
      const part = Object.hasOwn(scopes,key) && scopes[key];
      if (!part || part.byCharacter?.[charId]) continue;
      scopes[key] = { ...part, byCharacter:{ ...part.byCharacter, [charId]:details } };
      restored = true;
    }
    return restored ? {type:'update',data:{scopes}} : null;
  }
  return null;
}
