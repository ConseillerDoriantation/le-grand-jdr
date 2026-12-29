// Décor de la table. Le document de scène ne reçoit qu’une liste blanche
// d’informations publiques. Ni le contenu ni les seuils ne doivent être
// déductibles d’un clic de fouille ou d’un objet encore caché.
import { changedPassage, fitsZone } from './vtt-event-rules.js';
import { tableCheck } from './vtt-checks.js';
import { isTemporarySummonToken } from './vtt-summon-utils.js';
import { vttWallState } from './vtt-wall-utils.js';
import { rangeWallHit } from './vtt-range-utils.js';
import { entryPoint } from './vtt-placement.js';

export const DECOR_LIMIT = 40;
export const DECOR_TYPES = {
  chest:   { name:'Coffre', verb:'Ouvrir', done:'Ouvert' },
  trap:    { name:'Piège', verb:'Désamorcer', done:'Désamorcé' },
  lever:   { name:'Levier', verb:'Actionner' },
  inspect: { name:'Indice', verb:'Examiner', done:'Examiné' },
  passage: { name:'Passage', verb:'Emprunter' },
};

export function decorInBounds(item,page) {
  return !!item && !!page && fitsZone({col:item.col,row:item.row,w:1,h:1},page);
}

export function decorDone(item) {
  return item.state === 'triggered' ? 'Déclenché' :
    item.state === 'done' ? DECOR_TYPES[item.kind]?.done || '' : '';
}

export function decorNear(item, actor, dims, radius = 1) {
  return Number.isInteger(actor.col) && Number.isInteger(actor.row)
    && item.col >= actor.col-radius && item.row >= actor.row-radius
    && item.col < actor.col+dims.w+radius && item.row < actor.row+dims.h+radius;
}

export function decorActor(actor, page, dims) {
  return actor?.type === 'player' && actor.pageId === page.id && actor.visible !== false
    && !isTemporarySummonToken(actor) && fitsZone({col:actor.col,row:actor.row,...dims},page);
}

export function withinReach(item, actor, dims, page, extraWalls = []) {
  if (!decorInBounds(item,page) || !decorNear(item,actor,dims)) return false;
  const walls = (page.walls || []).filter(w => vttWallState(w).blocksMovement).concat(extraWalls);
  const x = Math.max(actor.col,Math.min(item.col,actor.col+dims.w-1));
  const y = Math.max(actor.row,Math.min(item.row,actor.row+dims.h-1));
  return !rangeWallHit(x+.5,y+.5,item.col+.5,item.row+.5,walls);
}

const validDD = dd => Number.isInteger(dd) && dd >= 1 && dd <= 30;
const visibleNote = item => item.kind === 'inspect' && (!item.check || !!decorDone(item));

export function decorImage(value) {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password && url.href.length <= 1200
      ? url.href : '';
  } catch { return ''; }
}

export function publicDecor(item) {
  if (item.hidden) return null;
  const {id,rev,kind,col,row,title,state} = item;
  const out = {id,rev,kind,col,row,title,state:state || 'ready'};
  if (item.stamp) out.stamp = item.stamp;
  if (item.check && !decorDone(item)) out.check = { name:item.check.name, stat:item.check.stat };
  if (visibleNote(item)) {
    if (item.note) out.note = item.note;
    if (item.image) out.image = decorImage(item.image);
  }
  return out;
}

export function sceneDecor(page) {
  return (Array.isArray(page?.decor) ? page.decor : []).filter(row => row?.id && row.rev
    && Object.hasOwn(DECOR_TYPES,row.kind) && !row.hidden).slice(0,DECOR_LIMIT);
}

// Un autre MJ peut voir les repères déjà publiés sans avoir le carnet sur
// ce navigateur. Ne pas reconstituer une récompense à partir de ces repères.
export function joinDecor(page, privateRows) {
  const exposed = sceneDecor(page);
  const known = new Map(privateRows.map(r => [r.id,r]));
  const rows = exposed.map(row => {
    const plan = known.get(row.id);
    return plan?.rev === row.rev ? {...plan,state:row.state,stamp:row.stamp || '',hidden:false} : {...row,unavailable:true};
  });
  const ids = new Set(rows.map(r => r.id));
  return [...rows, ...privateRows.filter(r => r.hidden && !ids.has(r.id))];
}

export function decorIssue(item, {page, skills, premium, pages}) {
  if (!Object.hasOwn(DECOR_TYPES,item.kind) || !item.title?.trim() || item.title.length > 64) return 'Donne un nom à cet élément.';
  if (!decorInBounds(item,page)) return 'Choisis une case sur la carte.';
  if (item.hidden && item.detect != null && !validDD(item.detect)) return 'Fixe un seuil de fouille entre 1 et 30.';
  if (item.check && (!validDD(item.check.dd) || !tableCheck(item.check,skills))) return 'Choisis une compétence de la table et un seuil entre 1 et 30.';
  if (item.image && !decorImage(item.image)) return 'Utilise une adresse d’image HTTP ou HTTPS valide.';
  if (item.note?.length > 700) return 'La description dépasse 700 caractères.';
  if (item.kind === 'inspect' && !item.note?.trim() && !item.image) return 'Ajoute une description ou une illustration à examiner.';
  if (item.kind === 'chest') {
    if (!Number.isSafeInteger(item.gold) || item.gold < 0 || item.gold > 999999999) return 'Vérifie le montant d’or.';
    if (!item.gold && !item.items?.length) return 'Ajoute de l’or ou un article au coffre.';
    if (!Array.isArray(item.items) || item.items.length > 20 || item.items.some(row => !row?.itemId || !Number.isInteger(row.qty)
      || row.qty < 1 || row.qty > 9999)) return 'Vérifie les articles et leurs quantités.';
  }
  if (item.kind === 'lever') {
    if (!premium) return 'Les portes nécessitent le VTT avancé.';
    if (!changedPassage(page.walls || [],{wallId:item.wallId,open:true})) return 'Choisis une porte ou une fenêtre de cette scène.';
  }
  if (item.kind === 'passage' && (!pages[item.pageId] || item.pageId === page.id)) return 'Choisis une autre scène comme destination.';
  if (item.kind === 'passage' && item.arrival && !entryPoint(pages[item.pageId],item.arrival)) return 'Choisis une case d’arrivée sur la carte de destination.';
  return '';
}

export function decorChange(page, before, after) {
  const exposed = sceneDecor(page);
  const old = before && !before.hidden ? before : null;
  const next = after && publicDecor(after);
  const index = exposed.findIndex(p => p.id === (before || after).id);
  if (old ? !sameDecor(old,exposed[index]) : index >= 0) return null;
  if (index >= 0 && !next) exposed.splice(index,1);
  else if (index >= 0) exposed[index] = next;
  else if (next && exposed.length < DECOR_LIMIT) exposed.push(next);
  else if (next) return null;
  return exposed;
}

export function sameDecor(a,b) {
  return !!a && !!b && a.id === b.id && a.rev === b.rev && (a.stamp || '') === (b.stamp || '');
}

export function decorRequest(page, actor, item) {
  const req = {pageId:page.id, instance:page.sceneVersion?.instance || '', actorId:actor.id,
    col:actor.col, row:actor.row};
  if (!item) return {...req,search:true};
  return {...req,id:item.id,rev:item.rev,stamp:item.stamp || '',label:DECOR_TYPES[item.kind].verb + ' · ' + item.title};
}

export function decorThreshold(msg, item) {
  const dd = msg?.decorRequest?.search ? item.detect : item.check?.dd;
  if (!dd) return {pass:true};
  const total = msg?.type === 'roll' && msg.rollKind === 'skill' && Number.isFinite(msg.rollResult)
    ? msg.rollResult : null;
  return {dd,total,pass:total != null && (msg.isCrit || (!msg.isFumble && total >= dd))};
}

// Un message joueur est une demande et jamais une autorisation. Relu par
// le MJ avant de confirmer, puis dans la même transaction que l’effet.
export function requestIssue(msg, {page,actor,dims,controls,skills,searchSkill,item,extraWalls}) {
  const request = msg?.decorRequest;
  if (!request || !msg.authorId || msg.actionUndone || msg.gmOnly || msg.simulated
    || msg.decorOutcome || msg._optimistic || msg.tokenId !== request.actorId) return 'Demande déjà traitée ou indisponible.';
  if (page.id !== request.pageId || (page.sceneVersion?.instance || '') !== request.instance) return 'Ouvre la scène de cette demande.';
  if (!actor || actor.id !== request.actorId || !controls || !decorActor(actor,page,dims)) return 'Le personnage n’est plus disponible.';
  if (actor.col !== request.col || actor.row !== request.row) return 'Le personnage a changé de case.';
  if (!request.search && (!sameDecor(item,request) || item.hidden || decorDone(item))) return 'Cet élément a changé.';
  if (item && !withinReach(item,actor,dims,page,extraWalls)) return 'Élément hors de portée.';
  if (request.search && item && !item.hidden) return 'Cet élément est déjà révélé.';
  const check = request.search ? searchSkill : item.check;
  if (check ? !tableCheck(check,skills) || msg.type !== 'roll' || msg.rollKind !== 'skill'
      || msg.rollSkill !== check.name || msg.rollStat !== check.stat || !Number.isFinite(msg.rollResult)
    : msg.type !== 'chat') return 'La compétence demandée ne correspond pas au jet.';
  return '';
}

export function decorResult(page,item,action,stamp) {
  if (item.unavailable || !decorInBounds(item,page) || decorDone(item)) return null;
  const next = {...item,stamp,hidden:false};
  const patch = {};
  let outcome;
  if (action === 'reveal' && item.hidden) {
    outcome = 'Découvert : ' + item.title;
  } else if (action === 'trigger' && item.kind === 'trap') {
    next.state = 'triggered';
    outcome = item.title + ' · Piège déclenché';
  } else if (action === 'use' && !item.hidden) {
    const type = DECOR_TYPES[item.kind];
    if (type?.done) {
      next.state = 'done';
      outcome = item.title + ' · ' + (item.kind === 'chest' ? 'Butin déposé sur la table' : type.done);
    } else if (item.kind === 'lever') {
      const wall = page.walls?.find(w => w.id === item.wallId);
      if (!wall) return null;
      const open = item.mode === 'open' || (item.mode !== 'close' && !wall.open);
      const walls = changedPassage(page.walls,{wallId:item.wallId,open});
      if (!walls) return null;
      if (walls !== page.walls) patch.walls = walls;
      next.state = open ? 'open' : 'closed';
      outcome = item.title + (open ? ' · Voie ouverte' : ' · Voie fermée');
    } else if (item.kind === 'passage') {
      // Un passage n’est pas à usage unique. Ne pas réécrire la scène ni
      // invalider la demande d’un autre PJ resté sur le seuil. Le verdict
      // dans le journal protège déjà le transfert d’une double validation.
      if (!sceneDecor(page).some(p => sameDecor(item,p) && p.kind === 'passage')) return null;
      return {outcome:item.title + ' · Passage emprunté'};
    }
  }
  if (!outcome) return null;
  patch.decor = decorChange(page,item,next);
  if (!patch.decor) return null;
  return {patch,outcome,next};
}
