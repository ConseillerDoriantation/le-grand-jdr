import { getCurrentAdventureId, getCachedCollection, readAdventureCleanupRecords, commitAdventureCleanup, cleanupDeleteField } from '../data/firestore.js';
import { STATE } from '../core/state.js';
import { hasAdventurePremiumAccess } from './premium.js';
import { characterPortraitsId } from './character-portraits.js';
import { planCharacterCleanup } from './character-cleanup-plan.js';
import { flushStats, forgetRemovedCharacterStats } from './stats.js';
import { characterRecovery } from './recovery-plan.js';

// Juste un aperçu : une annulation n'entraîne pas de lecture serveur. Le plan
// d'écriture est recalculé après confirmation, sur des données à jour.
export function characterCleanupPreview(id) {
  const cached = {};
  for (const col of ['characters','quests','story','npc_affinites','achievements','players']) {
    cached[col] = getCachedCollection(col);
  }
  const changes = planCharacterCleanup(id,cached);
  const count = col => changes.filter(change => change.col === col).length;
  return [
    ['Groupes et quêtes',count('quests')],['Missions',count('story')],['Affinités',count('npc_affinites')],
    ['Hauts-faits',count('achievements')],['Présentations',count('players')],
    ['Relations',changes.filter(change => change.col === 'characters' && change.id !== id).length],
  ].filter(([,n]) => n).map(([label,n]) => `${label} : ${n}`).join(' · ');
}

export async function purgeAdventureCharacter(id) {
  const adventureId = getCurrentAdventureId();
  const uid = STATE.user?.uid;
  if (!STATE.isAdmin || !adventureId || STATE.adventure?.id !== adventureId || !/^[\w-]+$/.test(id || '')) {
    throw new Error('Seul le MJ peut supprimer un personnage et toutes ses références dans l’aventure active.');
  }
  const premium = hasAdventurePremiumAccess();
  const portraitsId = characterPortraitsId(id);
  const read = (col, opts) => readAdventureCleanupRecords(adventureId, col, opts);
  const matching = (col, field, op = '==') => read(col, { filter: [field, op, id] });
  const contributed = async col => {
    const docs = await Promise.all(['contributeurs', 'by'].map(field => matching(col, field, 'array-contains')));
    return [...new Map(docs.flat().map(doc => [doc.id, doc])).values()];
  };
  const one = (col, id = 'main') => read(col, { id });
  if (premium) await flushStats();
  const requests = {
    characters: read('characters'),
    quests: read('quests'),
    story: read('story'),
    npc_affinites: matching('npc_affinites', 'charId'),
    characterMedia: matching('characterMedia', 'charId'),
    bioPage: one('characterPages', id),
    portraits: one('characterPortraits', portraitsId),
    bastion: read('bastion'),
    bastionInvestments: matching('bastionInvestments', 'charId'),
    bastionScopedInvestments: matching('bastionScopedInvestments', 'charId'),
    legacyWall: one('bastionAnnonces'),
    wall: matching('bastionAnnonces', 'charId'),
    selling: matching('bastionAnnonces', 'listing.sellerCharId'),
    sold: matching('bastionAnnonces', 'listing.buyerCharId'),
    bids: matching('bastionAnnonces', 'listing.bid.charId'),
    wallNotifications: matching('bastionWallNotifications', 'actorCharId'),
    tokens: matching('vttTokens', 'characterId'),
    summons: matching('vttTokens', 'summonOwnerCharId'),
    session: one('vtt', 'session'),
    loot: one('vtt', 'loot'),
    mvp: one('settings', 'mvpOverrides'),
    hiddenStats: one('settings', 'statsHidden'),
    ...(premium ? {
      players: matching('players', 'charId'),
      achievements: contributed('achievements'),
      achievements_secret: contributed('achievements_secret'),
      stats: one('stats'),
      statsRollups: one('statsRollups'),
    } : {}),
  };
  const records = Object.fromEntries(await Promise.all(Object.entries(requests).map(async ([key, promise]) => [key, await promise])));
  if (!records.characters.some(char => char.id === id)) throw new Error('Ce personnage n’existe plus dans l’aventure active.');
  const changes = planCharacterCleanup(id, records, { portraitsId, deleteValue: cleanupDeleteField(), premium });
  const plan = characterRecovery(id,records,changes);
  const { recoverableDelete } = await import('./recovery.js');
  if (STATE.user?.uid !== uid || getCurrentAdventureId() !== adventureId || !STATE.isAdmin) throw new Error('L’aventure ou tes droits ont changé.');
  await recoverableDelete('characters',plan[0].data.nom || 'Personnage',plan,() => commitAdventureCleanup(adventureId,changes));
  forgetRemovedCharacterStats(adventureId, id);
  return true;
}
