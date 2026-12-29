// Carnet des interactions, privé comme les événements de la régie.
// Les requêtes empruntent le journal existant ; aucune écoute supplémentaire.
import { STATE } from '../../core/state.js';
import { lsJson } from '../../shared/local-storage.js';
import { showNotif } from '../../shared/notifications.js';
import { randomId } from '../../shared/ids.js';
import { foldText } from '../../shared/html.js';
import { normalizeDiceSkills } from '../../shared/dice-skills.js';
import { tableCheck } from './vtt-checks.js';
import { CELL } from './vtt-constants.js';
import { combatHold } from './vtt-combat-hold.js';
import { enteredZone } from './vtt-event-rules.js';
import { hasTokenControl } from './vtt-token-control.js';
import { sharedScene } from './vtt-scene-state.js';
import {
  DECOR_LIMIT, DECOR_TYPES, decorActor, decorChange, decorDone, decorInBounds, decorIssue,
  withinReach, decorRequest, decorResult, joinDecor, requestIssue, sameDecor, sceneDecor,
} from './vtt-decor.js';

export function decorKey({adventure,uid,pageId,instance}) {
  return 'grimorium:decor:' + JSON.stringify([adventure,uid,pageId,instance || '']);
}

function readPlans(key) {
  const values = lsJson.get(key,[]);
  return Array.isArray(values) ? values.filter(r => r?.id && r.rev && Object.hasOwn(DECOR_TYPES,r.kind)) : [];
}

export function copyDecor({adventure,uid,source,pageId,instance}) {
  const plans = readPlans(decorKey({adventure,uid,pageId:source.id,instance:source.sceneVersion?.instance}));
  if (!plans.length) return;
  if (!lsJson.set(decorKey({adventure,uid,pageId,instance}),plans)) {
    showNotif('Scène créée, mais les détails privés du décor n’ont pas pu être copiés.', 'warning');
  }
}

const paths = {
  chest:'M3 9V7a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v2M3 9h18v11H3zM3 12h7m4 0h7M10 10h4v5h-4z',
  trap:'M12 3 2 21h20ZM12 9v5m0 3v.4',
  lever:'M5 18h14l2 3H3zM10 18l6-10m4-3a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  inspect:'M17 10a7 7 0 1 0-14 0 7 7 0 0 0 14 0Zm-2 5 6 6',
  passage:'M3 21h6M5 21V4h12v3M5 4l8 3v15l-8-1m11-8h6m-3-3 3 3-3 3',
  done:'M4 13l5 5L20 6',
  hand:'M9 10V4a1.6 1.6 0 0 1 3.2 0v7-4a1.6 1.6 0 0 1 3.2 0v4-2a1.6 1.6 0 0 1 3.2 0v3-1a1.6 1.6 0 0 1 3.2 0v4c0 4-3 7-7 7h-1c-2 0-4-1-6-3l-5-6a1.7 1.7 0 0 1 2-2L9 14z',
};
export function decorIcon(kind) {
  return `<svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[kind] || paths.hand}"/></svg>`;
}

const error = userMessage => Object.assign(new Error(userMessage),{userMessage});
const changed = () => error('La scène ou le décor a changé. Vérifie la liste avant de réessayer.');
const full = () => error('Stockage local indisponible. Aucun élément n’a été publié.');
const markerRadius = CELL * .32;

export function createDecor({ VS, aid, dims, seen, premium, board, place, logs, request, commit, catalog, share, center, notify = showNotif }) {
  const admin = STATE.isAdmin, adventure = aid(), uid = STATE.user?.uid;
  const pending = new Map();
  let editor, stopped = false, key = '', rows = [], marks = [], positions = null;
  let active = '', busy = false;
  const valid = () => !stopped && STATE.currentPage === 'vtt' && aid() === adventure
    && STATE.user?.uid === uid && STATE.isAdmin === admin && !!VS.activePage?.id;
  const sceneKey = () => valid() ? decorKey({adventure,uid,pageId:VS.activePage.id,instance:VS.activePage.sceneVersion?.instance}) : '';
  const row = id => rows.find(p => p.id === id);
  // Ne pas perdre une alerte si le MJ suspend le combat avant de la traiter.
  // Ce carnet ne suit pas les copies de la scène ni les versions par groupe.
  function rememberCrossings() {
    if (!admin || !key) return;
    const records = Array.from(pending.values(),({point:{id,rev,stamp},name}) => ({id,rev,stamp,name}));
    if (!records.length) lsJson.remove(key+':crossings');
    else if (!lsJson.set(key+':crossings',records)) {
      showNotif('Alerte conservée sur la table uniquement. Stockage local indisponible.', 'warning');
    }
  }
  function recallCrossings() {
    if (!admin || !key) return;
    const records = lsJson.get(key+':crossings',[]);
    if (!Array.isArray(records)) return;
    for (const record of records) {
      const point = row(record?.id);
      if (point?.kind === 'trap' && !decorDone(point) && sameDecor(record,point)) {
        pending.set(point.id,{point,name:record.name});
      }
    }
  }
  const extraWalls = () => VS.terrain?.pageId === VS.activePage?.id ? VS.terrain.walls || [] : [];
  const near = (actor,point) => withinReach(point,actor,dims(actor),VS.activePage,extraWalls());
  const live = () => sharedScene(VS.session,VS.activePage?.id);
  const frozen = () => !!combatHold(VS.session,VS.activePage?.id);
  const info = () => {
    const skills = normalizeDiceSkills(VS.diceSkills,[]);
    const searchSkill = ['perception','investigation','fouille'].map(name =>
      skills.find(skill => foldText(skill.name) === name)).find(Boolean) || null;
    return {page:VS.activePage,pages:VS.pages,skills,searchSkill,premium:premium(),live:live(),frozen:frozen(),
      combat:!!VS.session?.combat?.active};
  };
  function badge() {
    const button = document.querySelector('#vtt-root [data-camera="decor"]');
    if (!button) return;
    button.toggleAttribute('disabled',!valid());
    const warn = !!pending.size && live();
    button.classList.toggle('has-alert',warn);
    button.title = warn ? 'Piège franchi · Vérifier le décor' : admin ? 'Préparer le décor' : 'Interagir ou fouiller les alentours';
  }
  function draw() {
    const layer = VS.layers.decor, K = window.Konva;
    if (!layer) return;
    layer.destroyChildren();
    marks = [];
    for (const p of rows) {
      if (!decorInBounds(p,VS.activePage)) continue;
      const done = decorDone(p);
      const color = pending.has(p.id) ? '#ff8b67' : p.hidden ? '#d5b6ff' : done ? '#adbece' : '#f8db94';
      const x = (p.col+.5)*CELL, y = (p.row+.5)*CELL;
      const group = new K.Group({x,y,listening:false});
      const size = markerRadius*1.14;
      group.add(new K.Circle({radius:markerRadius,fill:'#101929',opacity:done ? .85 : .97,
        stroke:color,strokeWidth:1.75,dash:p.hidden ? [4,3] : []}));
      group.add(new K.Path({x:-size/2,y:-size/2,scaleX:size/24,scaleY:size/24,
        data:paths[done ? 'done' : p.kind],stroke:color,strokeWidth:2,lineCap:'round',lineJoin:'round'}));
      group.visible(seen(p));
      layer.add(group);
      marks.push({p,group,x,y});
    }
    zoom();
    layer.batchDraw();
    badge();
  }
  // Lisible à faible zoom, sans déborder sur les cases voisines. Les
  // coordonnées et les hit-tests restent en unités du monde.
  function zoom() {
    if (!marks.length) return;
    const scale = Math.min(1.34,Math.max(1,13/(markerRadius*VS.stage.scaleX())));
    for (const {group} of marks) {
      if (group.scaleX() !== scale) group.scale({x:scale,y:scale});
    }
  }
  function sight() {
    let repaint = false;
    for (const {p,group} of marks) {
      const shown = seen(p);
      if (group.visible() !== shown) { group.visible(shown); repaint = true; }
    }
    if (repaint) VS.layers.decor.batchDraw();
  }
  function pick(world) {
    if (!marks.length || !world || !valid()) return false;
    const mark = marks.find(({group,x,y}) => group.visible()
      && Math.hypot(world.x-x,world.y-y) <= markerRadius*group.scaleX());
    if (!mark) return false;
    void open(mark.p.id);
    return true;
  }
  function scene() {
    const next = sceneKey();
    if (next !== key) {
      editor?.dismiss();
      editor = null;
      pending.clear();
      positions = null;
      key = next;
    }
    rows = !key ? [] : admin ? joinDecor(VS.activePage,readPlans(key)) : sceneDecor(VS.activePage);
    recallCrossings();
    for (const [id,entry] of pending) {
      if (!sameDecor(entry.point,row(id))) pending.delete(id);
    }
    draw();
    // Partir des positions confirmées dès la pose du premier piège. Attendre
    // le prochain mouvement pour les initialiser ferait perdre ce mouvement.
    if (!positions && key) observe();
    editor?.refresh();
  }

  function observe() {
    if (!admin || !valid()) return;
    if (active !== VS.session?.activePageId) {
      positions = null;
      active = VS.session?.activePageId;
      badge();
    }
    const traps = live() ? rows.filter(r => r.kind === 'trap' && !r.unavailable && !decorDone(r)) : [];
    if (!traps.length) { positions = null; return; }
    const snapshot = board();
    if (!snapshot) return;
    const {after,actors,trajectory} = snapshot;
    const count = pending.size;
    for (const point of traps) {
      if (pending.has(point.id) || !decorInBounds(point,VS.activePage)) continue;
      const id = enteredZone({col:point.col,row:point.row,w:1,h:1},positions,after,trajectory);
      if (!id) continue;
      const name = actors.get(id)?.name || 'Un personnage';
      pending.set(point.id,{point,name});
      const scope = key;
      notify(name+' a franchi « '+point.title+' ».','warning',{
        duration:8000, action:{label:'Vérifier',onClick:() => scope === sceneKey() && open(point.id)},
      });
    }
    if (count !== pending.size) { rememberCrossings(); draw(); editor?.refresh(); }
    positions = after;
  }
  function actors() {
    return Object.values(VS.tokens).flatMap(({data,shape}) =>
      data && shape?.visible() && decorActor(data,VS.activePage,dims(data)) && hasTokenControl(data,uid,VS.characters[data.characterId])
        ? [{ ...data,name:VS.characters[data.characterId]?.nom || data.name || 'Personnage' }] : []);
  }
  const message = id => id && logs().find(m => m.id === id && m.decorRequest);
  function verify(msg, item, pawn, page) {
    return requestIssue(msg,{...info(),page,item,actor:pawn,dims:dims(pawn),extraWalls:extraWalls(),
      controls:pawn && hasTokenControl(pawn,msg.authorId,VS.characters[pawn.characterId])});
  }
  const awaiting = (actor,item) => logs().some(m => m.authorId === uid && m.decorRequest?.actorId === actor.id
    && m.decorRequest.pageId === VS.activePage.id && !m.decorOutcome && m.decorRequest.col === actor.col
    && m.decorRequest.row === actor.row && (item ? sameDecor(item,m.decorRequest) : m.decorRequest.search)
    && Date.now() - (m.createdAt?.toMillis?.() || Date.now()) < 60000);
  async function ask(id, item) {
    const actor = actors().find(t => t.id === id);
    if (!actor || admin || !valid() || !live() || frozen()) throw error('Choisis un personnage sur la scène partagée.');
    if (item && (!sameDecor(item,row(item.id)) || !seen(item) || !near(actor,item) || decorDone(item))) throw changed();
    if (awaiting(actor,item)) throw error('Une demande est déjà en attente dans le journal.');
    const {page,skills,searchSkill} = info();
    const check = item ? item.check : searchSkill;
    if (check && !tableCheck(check,skills)) throw error('Cette compétence n’existe plus. Préviens le MJ.');
    return request(decorRequest(page,actor,item),actor,check);
  }
  async function save(before, draft, current) {
    if (!admin || frozen() || !current()) throw changed();
    const scope = key, stored = readPlans(scope);
    if (before && (!sameDecor(before,row(before.id)) ||
        before.hidden && !stored.some(p => sameDecor(before,p)))) throw changed();
    if (!before && rows.length >= DECOR_LIMIT) throw error('Limite de 40 éléments sur cette scène.');
    if (draft && (before?.unavailable || before && decorDone(before))) throw error('Cet élément ne peut plus être modifié.');
    const after = draft && {...draft, id:before?.id || randomId(),rev:randomId(),state:'ready',stamp:''};
    if (after) {
      const problem = decorIssue(after,info());
      if (problem) throw error(problem);
      if (rows.some(p => p.id !== after.id && p.col === after.col && p.row === after.row)) throw error('Cette case contient déjà un élément.');
    }
    const next = stored.filter(r => r.id !== before?.id);
    if (after) next.push(after);
    if (!lsJson.set(scope,next)) throw full();
    try {
      if ((before && !before.hidden) || (after && !after.hidden)) {
        await commit({current,edit:page => {
          const decor = decorChange(page,before,after);
          if (!decor || after && (!decorInBounds(after,page) || decor.some(p =>
            p.id !== after.id && p.col === after.col && p.row === after.row))) throw changed();
          return {patch:{decor}};
        }});
      }
    } catch (reason) {
      if (JSON.stringify(readPlans(scope)) === JSON.stringify(next)) lsJson.set(scope,stored);
      if (current()) scene();
      throw reason;
    }
    if (current()) scene();
    return after;
  }

  function assessment(msg,point) {
    const item = msg.decorRequest.search ? point : row(msg.decorRequest.id);
    const pawn = VS.tokens[msg.decorRequest.actorId]?.data;
    const problem = verify(msg,item,pawn,VS.activePage);
    const finds = !problem && msg.decorRequest.search ? rows.filter(r => r.hidden && near(pawn,r)) : [];
    return {pawn,item,problem,finds};
  }
  async function act(point,mode,msg,current) {
    if (!admin || frozen() || !current() || !live() || (!point && mode !== 'refuse')) throw changed();
    if (mode !== 'refuse' && !sameDecor(point,row(point.id))) throw changed();
    const scope = key, stamp = randomId(), use = mode === 'use';
    const target = use && point.kind === 'passage' ? point.pageId : null;
    if (target && VS.session?.combat?.active) throw error('Termine ou suspends le combat avant de changer de scène.');
    if (target && (!await catalog() || !VS.pages[target] || !current())) throw error('Destination indisponible.');
    if (use) {
      const problem = decorIssue(point,info());
      if (problem) throw error(problem);
    }
    const result = await commit({current,msg,target,arrival:target && point.arrival,chest:use && point.kind === 'chest' ? point : null,
      resolve:(page,log,pawn) => {
        if (mode === 'refuse') return {outcome:msg.decorRequest.search ? 'Rien de découvert' : 'Sans effet'};
        if (log) {
          const issue = verify(log,point,pawn,page);
          if (issue) throw error(issue);
        }
        if (point.hidden && !readPlans(scope).some(p => sameDecor(p,point))) throw changed();
        const effect = decorResult(page,point,mode,stamp);
        if (!effect) throw changed();
        return effect;
      }});
    if (result.cancelled) return result;
    if (point && result.next && point.hidden) {
      const privateRows = readPlans(scope);
      if (!lsJson.set(scope,privateRows.map(p => sameDecor(p,point) ? result.next : p))) {
        showNotif('Élément partagé. Le carnet local n’a pas pu être actualisé.','warning');
      }
    }
    if (!current()) return;
    if (target) return share(target);
    if (point && result.next && pending.delete(point.id)) rememberCrossings();
    scene();
    return result;
  }

  async function open(id, logId, draft) {
    if (!valid() || busy) return;
    if (key !== sceneKey()) scene();
    const scope = key;
    const current = () => valid() && scope === sceneKey();
    try {
      const {openDecorEditor} = await import('./vtt-decor-editor.js');
      if (!current()) return;
      const msg = message(logId);
      if (logId && (!msg || msg.decorOutcome || !admin)) throw error('Cette demande n’est plus disponible.');
      if (msg && msg.decorRequest.pageId !== VS.activePage.id) throw error('Ouvre la scène de cette demande.');
      editor = openDecorEditor({
        admin, current, draft, id, msg, info, assessment, pending, catalog,
        selected:VS.selected, actors, near, awaiting, item:row,
        list:() => rows.filter(p => admin || seen(p)),
        inspect:p => center((p.col+.5)*CELL,(p.row+.5)*CELL),
        ignore:p => { pending.delete(p.id); rememberCrossings(); draw(); },
        place:point => place(point,cell => {
          if (current()) void open(id,null,cell ? {...point,col:cell.col,row:cell.row} : point);
        }),
        ask, save:(before,after) => save(before,after,current),
        act:(point,mode) => act(point,mode,msg,current),
        lock:value => { busy = value; },
      });
    } catch (reason) {
      console.warn('[vtt] décor',reason);
      showNotif(reason.userMessage || 'Impossible d’ouvrir le décor.','error');
    }
  }
  function reload(e) {
    if (!admin || !key) return;
    if (e.key === key+':crossings') { pending.clear(); scene(); }
    else if (e.key === key) scene();
  }
  if (admin) window.addEventListener('storage',reload);
  scene();
  return {open,scene,pick,sight,observe,zoom,
    reset:() => { positions = null; },
    stop() {
      stopped = true;
      editor?.dismiss();
      window.removeEventListener('storage',reload);
      pending.clear();
      marks = [];
    }};
}
