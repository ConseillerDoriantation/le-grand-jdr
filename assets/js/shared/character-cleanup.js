import { getCurrentAdventureId, readAdventureCleanupRecords, commitAdventureCleanup, cleanupDeleteField } from '../data/firestore.js';
import { STATE } from '../core/state.js';
import { hasAdventurePremiumAccess } from './premium.js';
import { characterPortraitsId } from './character-portraits.js';
import { planCharacterCleanup } from './character-cleanup-plan.js';
import { flushStats, forgetRemovedCharacterStats } from './stats.js';

export async function purgeAdventureCharacter(id) {
  const adventureId = getCurrentAdventureId();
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
  await commitAdventureCleanup(adventureId, changes);
  forgetRemovedCharacterStats(adventureId, id);
}
