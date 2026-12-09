import { isMarketListing, marketListingView } from './bastion-market.js';
import { REMOVED_CHARACTER_NAME } from './character-removal.js';

const list = value => Array.isArray(value) ? value : [];
const uniqueDocs = (...lists) => [...new Map(lists.flat().map(doc => [doc.id, doc])).values()];

// Plan pur : ne modifie ni les données lues ni les objets des autres joueurs.
export function planCharacterCleanup(id, records, { portraitsId, deleteValue, premium = false } = {}) {
  const belongs = entry => typeof entry === 'string' ? entry === id
    : !!entry && (entry.charId || entry.characterId || entry.persoId || entry.linkedCharId || entry.id) === id;
  const changes = [];
  const del = (col, id) => changes.push({ type: 'delete', col, id });
  const update = (col, id, data) => {
    if (Object.keys(data).length) changes.push({ type: 'update', col, id, data });
  };
  const merge = (col, id, data) => changes.push({ type: 'merge', col, id, data });
  const filter = (value, predicate) => list(value).filter(entry => !predicate(entry));
  const removeFrom = (patch, doc, fields, predicate = belongs) => {
    for (const field of fields) {
      if (Array.isArray(doc[field]) && doc[field].some(predicate)) patch[field] = filter(doc[field], predicate);
    }
    return patch;
  };

  const posts = uniqueDocs(list(records.wall), list(records.sold), list(records.selling), list(records.bids));
  const legacyPosts = list(records.legacyWall?.items);
  for (const post of [...posts, ...legacyPosts]) {
    if (!isMarketListing(post)) continue;
    const listing = marketListingView(post);
    if (listing.state === 'open' && (listing.sellerCharId === id || listing.bid?.charId === id)) {
      throw new Error('Ce personnage a une vente ou une enchère en cours au Bastion. Clôture-la d’abord pour ne pas bloquer des objets ou de l’or.');
    }
  }

  for (const col of ['players', 'npc_affinites', 'characterMedia']) {
    for (const doc of list(records[col])) if (belongs(doc)) del(col, doc.id);
  }
  if (records.bioPage) del('characterPages', id);
  if (records.portraits) del('characterPortraits', portraitsId || id);

  for (const char of list(records.characters)) {
    if (char.id !== id) update('characters', char.id, removeFrom({}, char, ['relations'], rel => rel?.charId === id));
  }
  for (const quest of list(records.quests)) update('quests', quest.id, removeFrom({}, quest, ['participants']));
  for (const mission of list(records.story)) {
    const patch = removeFrom({}, mission, ['participants', 'membres']);
    if (list(mission.groupes).some(group => list(group?.membres).some(belongs) || list(group?.participants).some(belongs))) {
      patch.groupes = mission.groupes.map(group => ({ ...group, ...removeFrom({}, group, ['membres', 'participants']) }));
    }
    update('story', mission.id, patch);
  }
  for (const col of ['achievements', 'achievements_secret']) {
    for (const doc of list(records[col])) update(col, doc.id, removeFrom({}, doc, ['contributeurs', 'by']));
  }

  // Ne pas faire disparaître les sommes déjà versées au Bastion.
  for (const col of ['bastionInvestments', 'bastionScopedInvestments']) {
    for (const doc of list(records[col])) if (doc.charId === id) update(col, doc.id, { charId: '', charName: REMOVED_CHARACTER_NAME });
  }
  for (const bastion of list(records.bastion)) {
    const patch = removeFrom({}, bastion, ['fondateurs']);
    for (const field of ['lastGoldTransfer', 'lastItemDeposit']) {
      if (bastion[field]?.charId === id) patch[field] = null;
    }
    if (list(bastion.historique).some(entry => belongs(entry?.investisseur) || list(entry?.distributions).some(belongs))) {
      patch.historique = bastion.historique.map(entry => ({
        ...entry,
        ...(belongs(entry.investisseur) ? { investisseur: null } : {}),
        ...removeFrom({}, entry, ['distributions']),
      }));
    }
    update('bastion', bastion.id, patch);
  }
  const wallPatch = post => {
    const patch = {};
    if (post.charId === id || post.listing?.sellerCharId === id) {
      Object.assign(patch, { charId: '', charName: REMOVED_CHARACTER_NAME, charImage: '' });
    }
    if (post.listing?.sellerCharId === id || post.listing?.buyerCharId === id || post.listing?.bid?.charId === id) {
      patch.listing = { ...post.listing };
      if (patch.listing.sellerCharId === id) patch.listing.sellerCharId = '';
      if (patch.listing.buyerCharId === id) Object.assign(patch.listing, { buyerCharId: '', buyerName: REMOVED_CHARACTER_NAME });
      if (patch.listing.bid?.charId === id) patch.listing.bid = { ...patch.listing.bid, charId: '', name: REMOVED_CHARACTER_NAME };
    }
    const reactions = Object.entries(post.reactions || {});
    if (reactions.some(([key]) => key === id)) patch.reactions = Object.fromEntries(reactions.filter(([key]) => key !== id));
    return patch;
  };
  for (const post of posts) update('bastionAnnonces', post.id, wallPatch(post));
  if (legacyPosts.length) {
    const patches = legacyPosts.map(wallPatch);
    if (patches.some(patch => Object.keys(patch).length)) {
      update('bastionAnnonces', 'main', { items: legacyPosts.map((post, index) => ({ ...post, ...patches[index] })) });
    }
  }
  // La règle Firestore des commentaires ne permet pas de modifier leur auteur.
  // Leur texte et leurs réponses restent dans l'historique.
  for (const note of list(records.wallNotifications)) if (note.actorCharId === id) del('bastionWallNotifications', note.id);

  const tokens = uniqueDocs(list(records.tokens), list(records.summons));
  const tokenIds = new Set([`auto_c_${id}`, ...tokens.map(token => token.id)]);
  for (const token of tokens) del('vttTokens', token.id);
  const vtt = { removedCharacters: { [id]: [...tokenIds] } };
  const combat = records.session?.combat;
  if (combat) {
    const turnOrders = Object.fromEntries(Object.entries(combat.turnOrders || {})
      .filter(([, order]) => list(order).some(tokenId => tokenIds.has(tokenId)))
      .map(([page, order]) => [page, filter(order, tokenId => tokenIds.has(tokenId))]));
    if (Object.keys(turnOrders).length) vtt.combat = { turnOrders };
    if (tokenIds.has(combat.activeTokenId)) (vtt.combat ??= {}).activeTokenId = null;
  }
  merge('vtt', 'session', vtt);
  const removedClaims = Object.entries(records.loot?.voteClaims || {})
    .filter(([, claim]) => claim?.charId === id)
    .map(([key]) => [key, null]);
  // Même forme que le retrait d'une demande de butin : on ne réécrit ni les
  // demandes des autres joueurs, ni le stock et l'or sur la table.
  if (removedClaims.length) merge('vtt', 'loot', { voteClaims: Object.fromEntries(removedClaims) });
  if (records.stats) {
    update('stats', 'main', { [`chars.${id}`]: deleteValue, [`removedCharacters.${id}`]: true });
  } else if (premium) {
    merge('stats', 'main', { removedCharacters: { [id]: true } });
  }
  if (records.statsRollups?.scopes && Object.values(records.statsRollups.scopes).some(scope => scope?.byCharacter?.[id])) {
    const scopes = Object.fromEntries(Object.entries(records.statsRollups.scopes).map(([key, scope]) => {
      if (!scope?.byCharacter || !Object.hasOwn(scope.byCharacter, id)) return [key, scope];
      const byCharacter = { ...scope.byCharacter };
      delete byCharacter[id];
      return [key, { ...scope, byCharacter }];
    }));
    update('statsRollups', 'main', { scopes });
  }
  const overrides = Object.entries(records.mvp?.overrides || {});
  if (overrides.some(([, charId]) => charId === id)) {
    update('settings', 'mvpOverrides', { overrides: Object.fromEntries(overrides.filter(([, charId]) => charId !== id)) });
  }
  if (list(records.hiddenStats?.ids).includes(id)) {
    update('settings', 'statsHidden', { ids: filter(records.hiddenStats.ids, belongs) });
  }
  del('characters', id);
  return changes;
}
