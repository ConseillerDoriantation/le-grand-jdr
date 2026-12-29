// Une suspension n’est ni un arrêt de séance ni un nouveau combat.
// Les fiches, inventaires et journaux ne font jamais partie de la sauvegarde.
import { sameJsonData } from '../../shared/clone.js';
import { effectRound } from './vtt-effect-clock.js';
import { changeTurnClock, newTurnClock } from './vtt-clock.js';
import { normalizeTurnFlags, nextTurnEpoch, isTurnFinished, TURN_FLAG_RESET } from './vtt-turn-flags.js';

export function combatHold(session, pageId) {
  return pageId && Object.hasOwn(session?.combatHolds || {},pageId) ? session.combatHolds[pageId] : null;
}

export function frozenPawn(session, pawn) {
  return !!combatHold(session,pawn?.pageId);
}

const fields = [
  'col','row','visible','buffs','conditions','spellCooldowns','techniqueCooldowns',
  'techniqueCombatKey','techniqueCombatUses','beastRecharge','dmgTypesSinceTurn','summonExpiresAtRound',
  'pvCombatHp','pmCombat',
];

function member(t, combat, vitals) {
  const raw = normalizeTurnFlags(t,combat.turnEpoch);
  const values = {...TURN_FLAG_RESET};
  for (const k of [...Object.keys(values),...fields]) if (raw[k] !== undefined) values[k] = raw[k];
  if (!t.characterId && !t.npcId) {
    values.hp = t.hp ?? null;
    values.pm = t.pm ?? null;
  }
  const saved = {id:t.id, identity:identity(t), finished:isTurnFinished(t,combat), values};
  if ((t.characterId || t.npcId) && vitals) {
    const data = vitals(t);
    if (data) saved.linked = Object.fromEntries(['hp','pm','garde'].filter(k => Number.isFinite(data[k])).map(k => [k,data[k]]));
  }
  return saved;
}

function identity(t) {
  return [t.type,t.characterId,t.npcId,t.beastId,t.summonOwnerId].map(v=>v || '');
}

export function captureFight({session,page,tokens,drawings,firstSeen,vitals,now = Date.now()}) {
  const combat = session.combat;
  if (!combat?.active || !page?.id || session.activePageId !== page.id || combatHold(session,page.id)) return null;
  const members = tokens.filter(t=>t.pageId === page.id).map(t=>member(t,combat,vitals));
  const order = combat.turnOrders?.[page.id] || [];
  const timer = changeTurnClock(combat,'pause',firstSeen || now,null,now);
  const started = combat.turnStartedAt;
  const startedMs = typeof started?.toMillis === 'function' ? started.toMillis() : Number(started);
  const elapsed = (combat.turnElapsedMs || 0) + (!combat.turnPaused && startedMs > 0 ? Math.max(0,now-startedMs) : 0);
  const zones = drawings.filter(d=>d.pageId === page.id && d.type === 'spellzone')
    .map(d=>({id:d.id,startRound:d.startRound ?? null,expiresAtRound:d.expiresAtRound ?? null}));
  const group = page.sceneVersion || (session.live && session.sessionContext);
  return {
    pageId:page.id, instance:page.sceneVersion?.instance || '', at:now,
    group:group?.group || '', groupId:group?.groupId || '', missionId:group?.missionId || '',
    members, zones, order,
    clock:{ round:combat.round || 1, effectRound:effectRound(combat), activeTokenId:combat.activeTokenId || null,
      techniqueCombatKey:combat.techniqueCombatKey ?? null, turnSeconds:combat.turnSeconds || 120,
      turnExtraSeconds:combat.turnExtraSeconds || 0, turnElapsedMs:timer?.turnElapsedMs ?? elapsed },
  };
}

export function sameFight(a,b) {
  return ['active','round','turnEpoch','effectRound','activeTokenId','techniqueCombatKey'].every(k=>a?.[k] === b?.[k]);
}

export function pausePatch(session, saved, id) {
  const {pageId,clock,at} = saved;
  const hold = {id,round:clock.round,at};
  const playerPages = Object.fromEntries(Object.entries(session.playerPages || {}).filter(([,at])=>at !== pageId));
  return { combat:{ ...session.combat, ...newTurnClock(null), active:false, round:0, activeTokenId:null,
    effectRound:clock.effectRound }, activePageId:null, playerPages,
    combatHolds:{...session.combatHolds,[pageId]:hold} };
}

export function releaseHold(session,pageId) {
  const holds = {...session.combatHolds};
  delete holds[pageId];
  return {combatHolds:holds};
}

// Les échéances utilisent l’horloge absolue de la table. Décaler aussi les
// origines et les recharges sans jamais reculer cette horloge pour l’autre groupe.
function shift(value, delta) {
  return Number.isFinite(value) && value > 0 ? value + delta : value;
}

function shiftedEffect(effect,delta) {
  if (!effect) return effect;
  const item = {...effect};
  for (const k of ['startRound','expiresAtRound']) if (Object.hasOwn(item,k)) item[k] = shift(item[k],delta);
  return item;
}

export function matchFighters(saved, page, tokens, drawings) {
  if (!saved || saved.pageId !== page?.id || saved.instance !== (page.sceneVersion?.instance || '')
      || !Array.isArray(saved.members) || !Array.isArray(saved.zones) || !Array.isArray(saved.order) || !saved.clock) return null;
  const roster = new Map(tokens.filter(t=>t.pageId===page.id).map(t=>[t.id,t]));
  const members = saved.members.filter(row => {
    const t = roster.get(row.id);
    return t && row.identity.every((v,i)=>identity(t)[i] === v)
      && row.values.col >= 0 && row.values.row >= 0
      && row.values.col + (t.tokenW || t.tokenSize || 1) <= page.cols
      && row.values.row + (t.tokenH || t.tokenSize || 1) <= page.rows;
  });
  const active = new Set(drawings.filter(d=>d.pageId === page.id && d.type === 'spellzone').map(d=>d.id));
  const zones = saved.zones.filter(z=>active.has(z.id));
  return { members, zones, missing:saved.members.length-members.length, missingZones:saved.zones.length-zones.length };
}

// Les ressources d’une fiche ne sont jamais restaurées implicitement.
// Consolider les doublons (plusieurs pions d'un même PNJ) et ne proposer
// que des différences vérifiables, sans or, XP, équipements ni inventaire.
export function changedVitals(members, read) {
  const seen = new Set(), changes = [];
  for (const {id,identity:[,characterId,npcId],linked} of members) {
    if (!linked || (!characterId && !npcId)) continue;
    const key = characterId ? 'pj:'+characterId : 'pnj:'+npcId;
    if (seen.has(key)) continue;
    const current = read({id,characterId,npcId});
    if (!current) continue;
    seen.add(key);
    const values = {};
    for (const field of ['hp','pm','garde']) {
      if (Number.isFinite(linked[field]) && Number.isFinite(current[field]) && linked[field] !== current[field]) {
        values[field] = {now:current[field],saved:linked[field]};
      }
    }
    if (Object.keys(values).length) changes.push({id,characterId,npcId,values});
  }
  return changes;
}

export function resumeFight(session,saved,matching) {
  const {pageId,clock} = saved, current = session.combat || {};
  if (current.active || !matching || !combatHold(session,pageId)) return null;
  const epoch = nextTurnEpoch(current);
  const delta = Math.max(0,effectRound(current)-clock.effectRound);
  const members = matching.members.map(({id,values,finished}) => {
    const patch = {...values,turnEpoch:epoch,turnDoneEpoch:finished ? epoch : null};
    for (const k of ['conditions','buffs']) if (Array.isArray(values[k])) patch[k] = values[k].map(e=>shiftedEffect(e,delta));
    if (values.summonExpiresAtRound) patch.summonExpiresAtRound = shift(values.summonExpiresAtRound,delta);
    for (const k of ['spellCooldowns','techniqueCooldowns']) {
      if (values[k]) patch[k] = Object.fromEntries(Object.entries(values[k]).map(([id,t])=>[id,shift(t,delta)]));
    }
    return {id,patch};
  });
  const ids = new Set(members.map(t=>t.id));
  const zones = delta ? matching.zones.map(({id,...clock})=>({id,patch:shiftedEffect(clock,delta)})) : [];
  const combat = {...current,...clock,active:true,turnEpoch:epoch,effectRound:clock.effectRound+delta,
    activeTokenId:ids.has(clock.activeTokenId) ? clock.activeTokenId : null,
    turnStartedAt:null,turnPaused:true,
    turnOrders:{...current.turnOrders,[pageId]:saved.order.filter(id=>ids.has(id))}};
  return { members,zones,session:{...releaseHold(session,pageId),combat,activePageId:pageId} };
}

// Un pion sans action utilisée bénéficie du changement d’époque global.
// Inutile de le réécrire pour lui et tous les clients abonnés à la scène.
export function resumeDelta(token, patch) {
  const delta = {};
  const fresh = normalizeTurnFlags(token,patch.turnEpoch);
  const acted = Object.entries(TURN_FLAG_RESET).some(([k,reset]) => (patch[k] ?? reset) !== reset);
  for (const [k,v] of Object.entries(patch)) {
    if (k === 'turnEpoch' && !acted) continue;
    if (k === 'turnDoneEpoch' && v == null && token.turnDoneEpoch !== patch.turnEpoch) continue;
    if (Object.hasOwn(TURN_FLAG_RESET,k)) {
      // Dater un pion actif revalide aussi ses anciens drapeaux stockés :
      // dans ce cas, comparer aux valeurs brutes et non à la vue remise à zéro.
      if (((acted ? token : fresh)[k] ?? TURN_FLAG_RESET[k]) === v) continue;
    } else if (sameJsonData(token[k] ?? null,v)) continue;
    delta[k] = v;
  }
  return delta;
}
