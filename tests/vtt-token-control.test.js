import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canRepeatRoll,
  controlledCharacterTokens,
  hasTokenControl,
  isCharacterGrantedToUid,
  invocableCharacterTokens,
  charactersWithoutPawn,
  requestedPawn,
  resolveCharacterControlToken,
  resolveControlledTokenId,
  resolveTokenCharacter,
  rollActorKey,
  tokenPlayerNames,
  onlineTokenPlayerId,
  resolveVttRollActor,
  VTT_ROLL_WITHOUT_TOKEN,
} from '../assets/js/features/vtt/vtt-token-control.js';

test('demande de pion : propriétaire, délégation, scène, réserve et demandes expirées', () => {
  const chars = {
    p:{id:'p',nom:'Ada',uid:'a'}, q:{id:'q',uid:'b',controlDelegates:['a']}, r:{id:'r',uid:'b'},
  };
  const entries = {reserve:{data:{id:'reserve',type:'player',characterId:'p',pageId:''}}};
  assert.deepEqual(charactersWithoutPawn(chars,entries,'a','page'),[chars.q]);
  const now = 1200000;
  const message = {type:'chat',authorId:'a',placementRequest:{pageId:'page',charId:'q'},createdAt:{toMillis:()=>now}};
  assert.equal(requestedPawn(message,chars,entries,'page',now),chars.q);
  assert.equal(requestedPawn(message,chars,entries,'autre',now),null);
  assert.equal(requestedPawn(message,chars,entries,'page',now+16*60000),null);
  assert.equal(requestedPawn({...message,authorId:'x'},chars,entries,'page',now),null);
  assert.equal(requestedPawn(message,chars,{t:{characterId:'q',pageId:'page'}},'page',now),null);
  chars.q.controlDelegates = [];
  assert.equal(requestedPawn(message,chars,entries,'page',now),null);
});

test('La régie distingue le propriétaire du relais actif, même hors ligne', () => {
test('la réserve reconnaît le relais en ligne sans confondre délégation et relais', () => {
  const c = {uid:'leo', controlDelegates:['sara'], controlRelayUid:'sara'};
  const pion = {type:'player', characterId:'c', ownerId:'leo'};
  const now = 123456789;
  const who = (profile, presence) => onlineTokenPlayerId(pion, {c:profile}, presence, now);
  const fresh = {lastSeen:now}, stale = {lastSeen:1};
  assert.equal(who(c,{leo:stale,sara:fresh}), 'sara');
  assert.equal(who(c,{leo:fresh,sara:stale}), 'leo');
  assert.equal(who({...c,controlRelayUid:null},{sara:fresh}), null);
  assert.equal(who({...c,controlDelegates:[]},{sara:fresh}), null);
});

  const pion = {type:'player',characterId:'c',ownerId:'ancien'};
  const c = {uid:'leo',ownerPseudo:'Léo',controlDelegates:['sara'],controlRelayUid:'sara'};
  const adventure = {memberProfiles:{leo:{pseudo:'Léon'},sara:{displayName:'Sarah'}}};
  assert.deepEqual(tokenPlayerNames(pion,{c},adventure,{sara:{pseudo:'autre'}}),
    {owner:'Léon',active:'Sarah',relayed:true});
  assert.deepEqual(tokenPlayerNames(pion,{c},{},{sara:{pseudo:'S.'}}),
    {owner:'Léo',active:'S.',relayed:true});
  assert.deepEqual(tokenPlayerNames(pion,{c:{...c,controlDelegates:[]}},adventure),
    {owner:'Léon',active:'Léon',relayed:false});
});

const entries = {
  enemy: { data: { id: 'enemy', pageId: 'page-a', ownerId: 'gm' } },
  mine: { data: { id: 'mine', pageId: 'page-a', ownerId: 'player' } },
  elsewhere: { data: { id: 'elsewhere', pageId: 'page-b', ownerId: 'player' } },
};
const canControl = token => token.ownerId === 'player';

test('une fiche absente ou en cours de chargement ne devient pas celle du délégué', () => {
  const characters = { own: { id: 'own', uid: 'player', nom: 'Alix' } };
  const token = { ownerId: 'player', type: 'player', name: 'Alix', characterId: 'other' };
  assert.equal(resolveTokenCharacter(token, characters), null);
  characters.other = { id: 'other', uid: 'another', nom: 'Alix' };
  assert.equal(resolveTokenCharacter(token, characters), characters.other);
});

test('les invocations, créatures et PNJ contrôlés conservent leurs propres valeurs', () => {
  const characters = { own: { id: 'own', uid: 'player', nom: 'Alix' } };
  for (const data of [{ npcId: 'n' }, { beastId: 'b' }, { type: 'enemy' }, { type: 'npc' },
    { summonKind: 'sentinelle' }, { summonKind: 'invocation' }, { summonOwnerId: 'old' }]) {
    assert.equal(resolveTokenCharacter({ name: 'Alix', ownerId: 'player', ...data }, characters), null);
  }
});

test('un ancien pion PJ reste identifiable uniquement si la correspondance est unique', () => {
  const characters = { first: { id: 'first', uid: 'player', nom: 'Éléna' } };
  const token = { name: 'ELENA', ownerId: 'player' };
  assert.equal(resolveTokenCharacter({ type: 'player', ownerId: 'player' }, characters), characters.first);
  characters.second = { id: 'second', uid: 'player', nom: 'Marc' };
  assert.equal(resolveTokenCharacter(token, characters), characters.first);
  characters.third = { id: 'third', uid: 'player', nom: 'Elena' };
  assert.equal(resolveTokenCharacter(token, characters), null);
});

test('la résolution suit les liens, pas les fluctuations de jauge ou de position', () => {
  const characters = { a: { id: 'a' }, b: { id: 'b' } };
  const token = { id: '1', characterId: 'a', name: 'Alix' };
  const start = rollActorKey(token, characters);
  assert.equal(rollActorKey({ ...token, hp: 0, col: 4, name: 'A.' }, characters), start);
  assert.notEqual(rollActorKey({ ...token, characterId: 'b' }, characters), start);
  assert.notEqual(rollActorKey({ id: '1', npcId: 'a' }, characters), start);
  assert.notEqual(rollActorKey({ id: '1', beastId: 'a' }, characters), start);
  assert.equal(rollActorKey(token, {}), null);
});

test('relancer implique le même pion et la même fiche, sans recycler un jet simulé', () => {
  const entry = { actorId: 't', actorKey: 'character:c' };
  assert.equal(canRepeatRoll(entry, 't', 'character:c'), true);
  assert.equal(canRepeatRoll(entry, 't', 'character:other'), false);
  assert.equal(canRepeatRoll(entry, 'other', 'character:c'), false);
  assert.equal(canRepeatRoll({ ...entry, simulated:true }, 't', entry.actorKey), false);
  assert.equal(canRepeatRoll({ actorId:'t' }, 't'), false);
  assert.equal(canRepeatRoll({ actorId:VTT_ROLL_WITHOUT_TOKEN }, VTT_ROLL_WITHOUT_TOKEN), true);
});

test('une délégation retirée ne revient pas via un pion de réserve obsolète', () => {
  const token = { id: 't', ownerId: 'o', characterId: 'c', controlDelegates: ['p'] };
  const c = { id: 'c', uid: 'o', controlDelegates: [] };
  assert.equal(hasTokenControl(token, 'o', c), true);
  assert.equal(hasTokenControl(token, 'p', c), false);
  assert.equal(resolveCharacterControlToken('c', { t: token }, 'p', { c }), null);
  assert.equal(isCharacterGrantedToUid(c, { t: token }, 'p'), false);
  assert.equal(hasTokenControl(token, 'p', { ...c, controlDelegates: ['p'] }), true);
  assert.equal(hasTokenControl(token, 'p', { uid: 'o' }), true);
  assert.equal(hasTokenControl(token, 'p', { uid: 'other' }), false);
});

test('une sélection ennemie ne peut pas devenir la source d’une émote', () => {
  assert.equal(resolveControlledTokenId('enemy', entries, 'page-a', canControl), 'mine');
});

test('un token contrôlé sélectionné reste prioritaire', () => {
  assert.equal(resolveControlledTokenId('mine', entries, 'page-a', canControl), 'mine');
});

test('aucun token hors de la scène active ne sert de solution de repli', () => {
  assert.equal(resolveControlledTokenId('enemy', { enemy: entries.enemy, elsewhere: entries.elsewhere }, 'page-a', canControl), null);
});

test('un délégué retrouve le token qui autorise les ressources du personnage', () => {
  const delegated = {
    data: {
      id: 'delegated', characterId: 'char-owner', ownerId: 'owner',
      controlDelegates: ['player'],
    },
  };
  assert.equal(resolveCharacterControlToken('char-owner', { delegated }, 'player')?.id, 'delegated');
});

test('la délégation ne donne aucun accès aux ressources d’un autre personnage', () => {
  const delegated = {
    data: {
      id: 'delegated', characterId: 'char-owner', ownerId: 'owner',
      controlDelegates: ['player'],
    },
  };
  assert.equal(resolveCharacterControlToken('char-other', { delegated }, 'player'), null);
  assert.equal(resolveCharacterControlToken('char-owner', { delegated }, 'stranger'), null);
});

test('la délégation canonique du personnage contrôle aussi un ancien token non migré', () => {
  const token = { data: { id: 'legacy', characterId: 'char-owner', ownerId: 'owner' } };
  const characters = { 'char-owner': { id: 'char-owner', controlDelegates: ['player'] } };
  assert.equal(resolveCharacterControlToken('char-owner', { token }, 'player', characters)?.id, 'legacy');
});

test('le roster contrôlé réunit propriété et délégations de fiche ou de token', () => {
  const owned = { id: 'owned', uid: 'player' };
  const canonical = { id: 'canonical', uid: 'owner', controlDelegates: ['player'] };
  const legacy = { id: 'legacy-char', uid: 'owner' };
  const tokens = {
    legacy: { data: { id: 'legacy-token', characterId: 'legacy-char', ownerId: 'owner', controlDelegates: ['player'] } },
  };
  const characters = { owned, canonical, 'legacy-char': legacy };
  assert.equal(isCharacterGrantedToUid(owned, tokens, 'player', characters), true);
  assert.equal(isCharacterGrantedToUid(canonical, tokens, 'player', characters), true);
  assert.equal(isCharacterGrantedToUid(legacy, tokens, 'player', characters), true);
  assert.equal(isCharacterGrantedToUid(legacy, tokens, 'stranger', characters), false);
});

test('le personnage reste identifiable même lorsque son token est en réserve', () => {
  const tokens = {
    reserve: { data: { id: 'reserve', characterId: 'char-a', ownerId: 'player', pageId: null } },
    summon: { data: { id: 'summon', summonOwnerId: 'reserve', ownerId: 'player', pageId: null } },
  };
  const controlled = controlledCharacterTokens(tokens, token => token.ownerId === 'player');
  assert.deepEqual(controlled.map(token => token.id), ['reserve']);
});

test('invoquer est proposé seulement si le personnage est absent de la scène', () => {
  const canControl = token => token.ownerId === 'player';
  const absent = { reserve: { data: { id: 'reserve', characterId: 'char-a', ownerId: 'player', pageId: null } } };
  assert.deepEqual(invocableCharacterTokens(absent, 'page-a', canControl).map(token => token.id), ['reserve']);

  const duplicate = {
    onPage: { data: { id: 'on-page', characterId: 'char-a', ownerId: 'player', pageId: 'page-a' } },
    reserve: absent.reserve,
  };
  assert.deepEqual(invocableCharacterTokens(duplicate, 'page-a', canControl), []);
});

const rollEntries = {
  enemy: { data: { id: 'enemy', beastId: 'wolf', pageId: 'page-a', ownerId: 'mj' } },
  paint: { data: { id: 'paint', pageId: 'page-a', ownerId: 'player' } },
  first: { data: { id: 'first', characterId: 'one', pageId: 'page-a', ownerId: 'player' } },
  second: { data: { id: 'second', characterId: 'two', pageId: 'page-a', ownerId: 'other', controlDelegates: ['player'] } },
  elsewhere: { data: { id: 'elsewhere', characterId: 'three', pageId: 'page-b', ownerId: 'player' } },
};
const canRoll = token => token.ownerId === 'player' || token.controlDelegates?.includes('player');
const rollActor = (selected, explicitId, entries = rollEntries) =>
  resolveVttRollActor(selected, entries, 'page-a', canRoll, { explicitId });

test('deux personnages contrôlés exigent une sélection explicite si le pion visé est un ennemi', () => {
  const actor = rollActor('enemy');
  assert.equal(actor.actorId, null);
  assert.deepEqual(actor.candidates.map(token => token.id), ['first', 'second']);
  assert.equal(rollActor('second').actorId, 'second');
  assert.equal(rollActor('enemy', 'second').actorId, 'second');
  assert.equal(rollActor('first', 'second').actorId, 'second');
});

test('le personnage affiché ne se transforme pas en un autre si son accès est retiré', () => {
  const updated = { ...rollEntries, second: { data: { ...rollEntries.second.data, controlDelegates: [] } } };
  assert.equal(rollActor('first', 'second', updated).actorId, null);
  assert.equal(rollActor('first', 'elsewhere').actorId, null);
  assert.equal(rollActor('enemy', '', updated).actorId, 'first');
});

test('les jets sans pion et les jets MJ restent distincts et accessibles', () => {
  assert.equal(rollActor('enemy', VTT_ROLL_WITHOUT_TOKEN).actorId, VTT_ROLL_WITHOUT_TOKEN);
  assert.equal(rollActor(null, null, {}).actorId, VTT_ROLL_WITHOUT_TOKEN);
  const asGm = (selected, explicitId) => resolveVttRollActor(selected, rollEntries, 'page-a', () => true, { isAdmin: true, explicitId });
  assert.equal(asGm(null).actorId, VTT_ROLL_WITHOUT_TOKEN);
  assert.equal(asGm('enemy').actorId, 'enemy');
  assert.equal(asGm('first', 'enemy').actorId, 'enemy');
  assert.equal(asGm('first', 'elsewhere').actorId, null);
});

test('le sélecteur MJ reste sur le compte sans sélection et ne montre que les pions de la scène', () => {
  const hidden = { ...rollEntries.second.data, visible:false };
  const entries = { ...rollEntries, second:{ data:hidden } };
  const asGm = resolveVttRollActor(null, entries, 'page-a', () => true, {isAdmin:true});
  assert.equal(asGm.actorId, VTT_ROLL_WITHOUT_TOKEN);
  assert.deepEqual(asGm.candidates.map(t=>t.id),['enemy','first','second']);
  assert.deepEqual(rollActor('first', null, entries).candidates.map(t=>t.id),['first']);
  assert.equal(rollActor('first','second',entries).actorId,null);
  assert.equal(resolveVttRollActor(null, {second:{data:hidden}}, 'page-a', () => true, {isAdmin:true}).actorId, VTT_ROLL_WITHOUT_TOKEN);
});
