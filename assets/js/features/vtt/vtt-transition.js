// Le MJ choisit les pions ET la portée du changement de scène. Un compte
// n’a qu’une vue, même quand il contrôle deux personnages.
import { entryPoint, planTablePlacement } from './vtt-placement.js';
import { sharedScene } from './vtt-scene-state.js';
import { decorActor } from './vtt-decor.js';
import { resolveTokenCharacter } from './vtt-token-control.js';

export function travelingPlayer(t,page,dims) {
  return !!(page?.id && t?.id && !t.beastId && !t.npcId && decorActor(t,page,dims));
}

// Une fiche peut encore avoir d’anciennes copies de son pion sur plusieurs
// cartes. Ne pas les empiler, ni supprimer une copie préparée par le MJ.
export function duplicateTraveler(occupied,pieces) {
  const present = new Set(occupied.map(t => t.characterId).filter(Boolean));
  for (const t of pieces) {
    if (!t.characterId) continue;
    if (present.has(t.characterId)) return t;
    present.add(t.characterId);
  }
  return null;
}

// Seul un relais explicitement confié suit le pion par défaut. Un joueur
// délégué peut aussi suivre s’il est à l’origine de la demande de passage.
export function travelAccounts(t,characters,request) {
  const character = resolveTokenCharacter(t,characters);
  const owner = character?.uid || t.ownerId;
  const relay = character?.controlRelayUid;
  const candidates = [owner];
  if (relay && Array.isArray(character.controlDelegates) && character.controlDelegates.includes(relay)) candidates.push(relay);
  if (t.id === request?.decorRequest?.actorId) candidates.push(request.authorId);
  return [...new Set(candidates.filter(id => typeof id === 'string' && id))];
}

export function routeViewers(session,{from,to,mode,uids=[]}) {
  if (!to || session?.combat?.active || !['scene','group','all'].includes(mode)) return null;
  if (mode === 'all') return {activePageId:to,playerPages:{}};
  if (!sharedScene(session,from) || from === to) return null;
  const active = session.activePageId || null;
  const assignments = new Map(Object.entries(session.playerPages || {}));
  let next = active;
  if (mode === 'scene') {
    if (active === from) next = to;
    for (const [uid,page] of assignments) if (page === from) assignments.set(uid,to);
  } else {
    if (!uids.length) return null;
    for (const uid of uids) {
      if (!uid || typeof uid !== 'string' || (assignments.get(uid) || active) !== from) return null;
      assignments.set(uid,to);
    }
  }
  for (const [uid,page] of assignments) if (page === next) assignments.delete(uid);
  return {activePageId:next,playerPages:Object.fromEntries(assignments)};
}

// Préserver les écarts autour du meneur. Si une case est prise, déplacer
// toute la formation de deux cases au plus, puis préférer une arrivée
// groupée près du point demandé à une formation à l’autre bout de la carte.
export function planArrival(page,occupied,pieces,origin) {
  const center = entryPoint(page,origin);
  if (!center || !pieces.length) return null;
  const valid = ({col,row,w=1,h=1}) => Number.isSafeInteger(col) && Number.isSafeInteger(row) &&
    [w,h].every(n => Number.isInteger(n) && n >= 1 && n <= 5);
  if (!pieces.every(valid) || !occupied.every(valid)) return null;
  const taken = new Set();
  const cells = (piece,visit) => {
    const {w=1,h=1,col,row} = piece;
    for (let x=0; x<w; x++) for (let y=0; y<h; y++) if (!visit(col+x,row+y)) return false;
    return true;
  };
  for (const t of occupied) {
    if (!cells(t,(x,y) => taken.add(x+':'+y))) return null;
  }
  const main = pieces[0];
  const offsets = pieces.map(p => ({...p,col:p.col-main.col,row:p.row-main.row}));
  const near = [];
  for (let dx=-2; dx<=2; dx++) for (let dy=-2; dy<=2; dy++) near.push({dx,dy});
  near.sort((a,b) => a.dx*a.dx+a.dy*a.dy-b.dx*b.dx-b.dy*b.dy);
  if (pieces.every(p => p.pageId === main.pageId)) {
    for (const {dx,dy} of near) {
      const used = new Set();
      const targets = offsets.map(p => ({col:center.col+p.col+dx,row:center.row+p.row+dy}));
      if (targets.every((pos,i) => cells({...pieces[i],...pos},(x,y) => {
        if (x<0 || y<0 || x>=page.cols || y>=page.rows) return false;
        const key = x+':'+y;
        return !taken.has(key) && !used.has(key) && used.add(key);
      }))) return {targets,formation:true};
    }
  }
  const targets = planTablePlacement(page,occupied,pieces,center);
  return targets.length === pieces.length ? {targets,formation:false} : null;
}
