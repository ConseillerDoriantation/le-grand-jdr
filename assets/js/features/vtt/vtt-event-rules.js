// Les événements proposent une décision au MJ. Aucune écriture réseau ici.
import { isTemporarySummonToken } from './vtt-summon-utils.js';
import { vttWallState } from './vtt-wall-utils.js';

export const EVENT_LIMIT = 40;

export function fitsZone(zone, page) {
  return !!zone && [zone.col,zone.row,zone.w,zone.h].every(Number.isInteger)
    && zone.col >= 0 && zone.row >= 0 && zone.w >= 1 && zone.h >= 1
    && zone.w <= 9 && zone.h <= 9 && zone.col + zone.w <= page.cols && zone.row + zone.h <= page.rows;
}

function touches(zone,col,row,w,h) {
  return col < zone.col + zone.w && row < zone.row + zone.h &&
    col + w > zone.col && row + h > zone.row;
}

// Ne pas déclencher sur une réouverture, une apparition, un dévoilement ou
// une reconnexion. On suit le déplacement d’un PJ déjà présent et visible.
export function watchedPlayers(tokens,pageId,dimensions) {
  const result = new Map();
  for (const token of tokens) {
    if (token.pageId !== pageId || token.type !== 'player' || token.visible === false ||
        isTemporarySummonToken(token) || !Number.isInteger(token.col) || !Number.isInteger(token.row)) continue;
    const {w,h} = dimensions(token);
    result.set(token.id,{col:token.col,row:token.row,w,h});
  }
  return result;
}

export function enteredZone(zone, before, after, trajectory) {
  if (!before) return null;
  for (const [id, at] of after) {
    const prev = before.get(id);
    if (!prev || (prev.col === at.col && prev.row === at.row)
        || touches(zone,prev.col,prev.row,prev.w,prev.h)) continue;
    if (touches(zone,at.col,at.row,at.w,at.h)
        || trajectory?.(id,prev,at)?.some(([x,y]) => touches(zone,x,y,at.w,at.h))) return id;
  }
  return null;
}

export function eventMatch(trigger, board) {
  const {page, combat, actors, before, after, trajectory} = board;
  if (trigger.type === 'round' && combat?.active && combat.round >= trigger.round) {
    return `Tour ${combat.round}`;
  }
  if (trigger.type === 'hp') {
    const actor = actors.get(trigger.actorId);
    if (actor && actor.hp != null && actor.max > 0 && actor.hp * 100 <= actor.max * trigger.percent) {
      return `${actor.name} · ${actor.hp}/${actor.max} PV`;
    }
  }
  if (trigger.type === 'zone' && fitsZone(trigger.zone,page)) {
    const id = enteredZone(trigger.zone,before,after,trajectory);
    if (id) return `${actors.get(id)?.name || 'Un PJ'} a franchi la zone`;
  }
  return '';
}

export function pendingEvents(rules, board) {
  let updated = null;
  rules.forEach((rule,index) => {
    if (rule.status !== 'armed') return;
    const reason = eventMatch(rule.trigger,board);
    if (!reason) return;
    updated ??= rules.slice();
    updated[index] = {...rule, status:'pending', reason};
  });
  return updated || rules;
}

export function hiddenParties(tokens, pageId) {
  const groups = new Map();
  for (const pawn of tokens) {
    if (!availableReinforcement(pawn,pageId)) continue;
    const key = pawn.encounterId && pawn.waveId ? JSON.stringify([pawn.encounterId,pawn.waveId]) : pawn.id;
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(pawn);
  }
  return [...groups.values()];
}

export function availableReinforcement(pawn, pageId) {
  return pawn?.pageId === pageId && pawn.visible === false && !pawn.characterId && !pawn.npcId
    && (pawn.type === 'enemy' || (pawn.type === 'npc' && pawn.improvised)) && !isTemporarySummonToken(pawn);
}

export function changedPassage(walls, action) {
  const index = walls.findIndex(w => w.id === action.wallId);
  if (index < 0 || !vttWallState(walls[index]).canOpen || typeof action.open !== 'boolean') return null;
  const wall = walls[index];
  if (!!wall.open === action.open) return walls;
  const next = walls.slice();
  next[index] = { ...wall, open:action.open, ...(action.open ? {locked:false} : {}) };
  return next;
}

export function scenarioForCopy(rules, refs, makeId) {
  return rules.map(rule => {
    const trigger = {...rule.trigger}, action = {...rule.action};
    let missing = false;
    const map = id => {
      const match = refs.get(id);
      if (!match) missing = true;
      return match?.id || '';
    };
    if (trigger.type === 'hp') trigger.actorId = map(trigger.actorId);
    if (action.type === 'reveal') action.ids = action.ids.map(map).filter(Boolean);
    return { id:makeId(), title:rule.title, trigger, action, note:rule.note || '',
      status:missing || rule.status === 'paused' ? 'paused' : 'armed',
      reason:missing ? 'Un pion du modèle manque. Vérifie la règle.' : '' };
  });
}

// Un terrain proposé ne touche pas à la fiche des personnages : il emprunte
// le masque, les sauvegardes et l’horloge des autres zones de la table.
export function temporaryGround(action, page, cell, turn) {
  if (!fitsZone(action.zone,page)) return null;
  const {col,row,w,h} = action.zone;
  return { pageId:page.id, type:'spellzone', shape:'rect', fill:true, strokeWidth:2,
    x:(col+w/2)*cell, y:(row+h/2)*cell, w:w*cell, h:h*cell,
    color:'#db8850', terrain:'ground', condition:action.condition, label:action.label,
    stat:action.stat, dc:action.dc, totalDuration:action.turns,
    startRound:turn, expiresAtRound:turn+action.turns-1 };
}

function between(n,min,max) { return Number.isInteger(n) && n >= min && n <= max; }

export function triggerIssue(trigger, board) {
  switch (trigger.type) {
    case 'round': return between(trigger.round,1,999) ? '' : 'Indique un tour entre 1 et 999.';
    case 'hp':
      if (!board.actors.get(trigger.actorId)?.enemy) return 'Choisis un adversaire présent sur cette scène.';
      return between(trigger.percent,0,100) ? '' : 'Indique un pourcentage entre 0 et 100.';
    case 'zone': return fitsZone(trigger.zone,board.page) ? '' : 'Place la zone à franchir sur la carte.';
    default: return 'Choisis un déclencheur.';
  }
}

export function actionIssue(action, board) {
  switch (action.type) {
    case 'note': return '';
    case 'reveal':
      if (!action.ids?.length || action.ids.length > 100) return 'Choisis une vague cachée sur cette scène (100 pions maximum).';
      return action.ids.every(id => availableReinforcement(board.actors.get(id)?.token,board.page.id))
        ? '' : 'Un renfort est déjà visible, déplacé ou retiré. Vérifie la vague.';
    case 'door':
      if (!board.premium) return 'Le changement de passage nécessite le VTT avancé.';
      return changedPassage(board.page.walls || [],action) ? '' : 'Choisis une porte ou une fenêtre de cette scène.';
    case 'ground':
      if (!fitsZone(action.zone,board.page)) return 'Place le terrain sur la carte.';
      if (!board.conditions.some(c => c.id === action.condition)) return 'Choisis un état de terrain disponible.';
      if (!board.stats.some(s => s.id === action.stat)) return 'Choisis une caractéristique de sauvegarde.';
      if (!between(action.turns,1,20) || !between(action.dc,1,40)) return 'Durée : 1 à 20 tours. Difficulté : 1 à 40.';
      return '';
    default: return 'Choisis une conséquence.';
  }
}
