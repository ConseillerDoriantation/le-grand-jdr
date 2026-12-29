import { _esc as esc, normalizeImageUrl, foldText } from '../../shared/html.js';
import { openModal, closeModalDirect, confirmModal, setModalCloseGuard } from '../../shared/modal.js';
import { showNotif } from '../../shared/notifications.js';
import { getCachedCollection, loadCollection } from '../../data/firestore.js';
import { vttWallState } from './vtt-wall-utils.js';
import { DECOR_TYPES, decorDone, decorImage, decorThreshold, decorInBounds } from './vtt-decor.js';
import { decorIcon } from './vtt-scene-decor.js';
import { mountEntry } from './vtt-transition-panel.js';

const kindHint = {
  chest:'Or et objets',
  trap:'Détection et désamorçage',
  lever:'Porte ou fenêtre',
  inspect:'Texte et image',
  passage:'Changer de scène',
};
const warn = text => showNotif(text,'warning');
const btn = (act,label,cls='',disabled=false) => `<button type="button" class="${cls}" data-do="${act}" ${disabled ? 'disabled' : ''}>${label}</button>`;
const num = (key,label,value,min,max) => `<label>${label}<input type="number" step="1" name="${key}" min="${min}" max="${max}" required value="${esc(String(value))}"></label>`;
const coord = item => Number.isInteger(item.col) && Number.isInteger(item.row) ? `Case ${item.col+1}, ${item.row+1}` : 'Placer sur la carte';
const select = (name,label,list,value) => `<label>${label}<select name="${name}">${list.map(([id,text]) =>
  `<option value="${esc(String(id))}" ${id === value ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select></label>`;
function content(item) {
  const img = item.image && decorImage(normalizeImageUrl(item.image));
  return `${img ? `<a class="vd-image" href="${esc(img)}" target="_blank" rel="noopener noreferrer"><img src="${esc(img)}" alt="${esc(item.title)}" referrerpolicy="no-referrer"></a>` : ''}
    ${item.note ? `<p class="vd-note">${esc(item.note)}</p>` : ''}`;
}

function doors(page) {
  return (page.walls || []).filter(w => w.id && vttWallState(w).canOpen).map((w,i) =>
    [w.id,`${w.label || vttWallState(w).label} ${i+1} · ${Number(w.x1)+1}, ${Number(w.y1)+1} · ${vttWallState(w).stateLabel.toLowerCase()}`]);
}
function special(item,state) {
  switch (item.kind) {
    case 'chest':
      return `<div class="vd-pair">${num('gold','Or',item.gold ?? 0,0,999999999)}
        ${btn('goods','Ajouter un article…')}</div><div class="vd-stock"></div>
        <div class="vd-shop" hidden><label>Article de la boutique<input type="search" name="query" placeholder="Rechercher un objet…" autocomplete="off"></label>
          <div class="vd-results"></div></div>`;
    case 'lever': {
      const choices = doors(state.page);
      return choices.length && state.premium
        ? `<div class="vd-grid">${select('wallId','Passage lié',[['','Choisir…'],...choices],item.wallId)}
          ${select('mode','Effet',[['toggle','Inverser'],['open','Ouvrir'],['close','Fermer']],item.mode)}</div>
          <small>L’ouverture déverrouille le passage.</small>`
        : '<p class="vd-warn">Ajoute d’abord une porte ou une fenêtre avec l’outil Structures du VTT avancé.</p>';
    }
    case 'passage': {
      const scenes = Object.values(state.pages).filter(p => p.id !== state.page.id).sort((a,b) => (a.name || '').localeCompare(b.name || '','fr'));
      return select('pageId','Destination',[['','Choisir une scène…'],...scenes.map(p =>
        [p.id,[p.folder,p.name || 'Sans nom',p.sceneVersion?.group].filter(Boolean).join(' · ')])],item.pageId) +
        '<div class="vt-destination"></div><small>Clique sur la carte pour choisir l’arrivée. Hors combat, tu confirmeras les personnages à transférer.</small>';
    }
    case 'inspect':
      return `<label>Texte à découvrir<textarea name="note" rows="3" maxlength="700" placeholder="Ce qui est écrit sur la stèle…">${esc(item.note || '')}</textarea></label>
        <label>Illustration (URL)<input type="url" name="image" value="${esc(item.image || '')}" placeholder="https://…" maxlength="1200"></label>`;
    case 'trap':
      return `<label>Conséquence · MJ uniquement<textarea name="secret" rows="2" maxlength="400" placeholder="Ex. Fléchettes · jet de DEX, 1d6 en cas d’échec">${esc(item.secret || '')}</textarea></label>
        <small>Un passage sur cette case t’alerte. Tu choisis de déclencher le piège et appliques ses effets en jeu.</small>`;
    default: return '';
  }
}

function explanation(p, state) {
  switch (p.kind) {
    case 'chest': return [p.gold && p.gold+' or',...(p.items || []).map(x => x.qty+' × '+x.name)].filter(Boolean).join(' · ');
    case 'lever': return doors(state.page).find(([id]) => id === p.wallId)?.[1] || 'Passage manquant';
    case 'passage': return 'Vers '+(state.pages[p.pageId]?.name || p.destinationName || 'une autre scène')
      + (p.arrival ? ' · '+coord(p.arrival) : ' · Au centre');
    case 'trap': return p.secret || 'Conséquences au choix du MJ';
    default: return '';
  }
}

export function openDecorEditor({admin, current, draft, id, msg, info, assessment, pending, catalog,
  selected, actors, near, awaiting, item, list, inspect, ignore, place, ask, save, act, lock}) {
  const title = msg ? 'Demande d’interaction' : admin ? 'Décor interactif' : 'Interagir';
  openModal(title,'<div class="vtt-workbench vtt-cues vtt-decor"></div>',{subtitle:info().page.name || 'Sans nom'});
  const root = document.querySelector('#modal-body > .vtt-decor');
  const visible = () => root?.isConnected && !!root.closest('#modal-overlay.show');
  const active = () => visible() && current();
  let focus = item(id), actorId = selected, busy = false, modified = !!draft, confirming = false;
  let mode, shown, formData, original, formSkills, goods, matches;
  const top = () => { root.parentElement.scrollTop = 0; };
  const problem = reason => {
    if (!reason.userMessage) console.warn('[vtt] interaction',reason);
    warn(reason.userMessage || (reason.missingDrop ? 'Un article a disparu de la boutique. Vérifie le coffre.' : 'Opération impossible. Vérifie la connexion et réessaie.'));
  };
  async function abandon() {
    if (!modified) return true;
    if (confirming) return false;
    confirming = true;
    try {
      return await confirmModal('Les changements de cet élément seront perdus.',
        {title:'Abandonner la modification ?',confirmLabel:'Abandonner',cancelLabel:'Continuer à préparer',compact:true});
    } finally { confirming = false; }
  }
  setModalCloseGuard(() => {
    if (!modified || !visible()) return false;
    if (busy) return true;
    abandon().then(ok => { if (ok && active()) { modified = false; closeModalDirect(); } });
    return true;
  });
  function face(p) {
    return `<span class="vd-mark${p.hidden ? ' is-private' : ''}">${decorIcon(decorDone(p) ? 'done' : p.kind)}</span>
      <span class="vd-copy"><b>${esc(p.title)}</b><small>${esc([DECOR_TYPES[p.kind].name,coord(p),decorDone(p) ||
        (admin ? p.hidden ? 'Caché' : 'Visible' : p.check?.name)].filter(Boolean).join(' · '))}</small></span>`;
  }
  function cards() {
    return shown.map((p,i) => `<button type="button" class="vd-line" data-do="focus" data-pos="${i}">${face(p)}
      ${pending.has(p.id) ? '<em>Franchi</em>' : ''}
      <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" fill="none" aria-hidden="true"><path d="m6 3 5 5-5 5"/></svg></button>`).join('');
  }

  function home() {
    focus = null; mode = 'list';
    const state = info();
    shown = list().slice().sort((a,b) => Number(pending.has(b.id))-Number(pending.has(a.id)));
    root.innerHTML = `<div class="vb-line"><div><strong>${state.frozen ? 'Combat suspendu' : state.live ? 'Scène partagée' : 'Préparation'}</strong>
      <small>Les réglages privés restent sur cet appareil, pour ton compte MJ.</small></div></div>
      ${state.frozen ? '' : `<div class="vd-types">${Object.entries(DECOR_TYPES).map(([kind,t]) =>
        `<button type="button" data-do="new" data-kind="${kind}" title="${kindHint[kind]}">${decorIcon(kind)}${t.name}</button>`).join('')}</div>`}
      ${shown.length ? `<div class="vd-list">${cards()}</div>` : '<p class="vb-source">Choisis un élément, puis clique sur une case pour le placer. Tu peux le garder caché jusqu’à sa découverte.</p>'}`;
  }

  function action(p) {
    return p.kind === 'passage' ? 'Préparer le passage…' :
      p.kind === 'chest' ? 'Ouvrir et déposer le butin' : DECOR_TYPES[p.kind].verb;
  }
  function detail(p) {
    mode = 'detail';
    const state = info(), crossed = pending.get(p.id);
    const waiting = p.kind === 'passage' && !p.hidden && state.combat;
    const enabled = state.live && !state.frozen && !waiting;
    root.innerHTML = `<div class="vd-line">${face(p)}${btn('locate','Centrer','',!decorInBounds(p,state.page))}</div>
      ${crossed ? `<div class="vb-source"><b>${esc(crossed.name)} a franchi cette case.</b> ${btn('ignore','Ignorer')}</div>` : ''}
      ${p.unavailable ? '<p class="vd-warn">Les réglages privés sont sur l’appareil qui a préparé cet élément.</p>' : `
      <div class="vb-source"><strong>${esc(explanation(p,state))}</strong>
      ${p.kind === 'inspect' ? content(p) : ''}
      <p>${p.hidden ? 'Fouille : '+(p.detect ? 'DD '+p.detect : 'libre')+' · ' : ''}${p.check ? esc(p.check.name)+' · DD '+p.check.dd : 'Interaction libre'}</p></div>`}
      ${!decorDone(p) && !p.unavailable && !state.frozen ? `<div class="vb-actions">
        ${btn('edit','Modifier')}
        ${p.hidden ? btn('reveal','Révéler','vb-primary',!enabled) :
            p.kind === 'inspect' && !p.check ? '' : btn('use',action(p),'vb-primary',!enabled)}
        ${p.kind === 'trap' ? btn('trigger','Déclencher','enc-danger',!enabled) : ''}</div>
        ${!state.live ? '<small>Partage la scène pour intervenir en jeu.</small>' :
          waiting ? '<small>Termine ou suspends le combat avant de changer de scène.</small>' : ''}` : ''}
      <footer class="vb-actions">${state.frozen ? '' : btn('delete','Supprimer','enc-danger')}${btn('back','Tout le décor')}</footer>`;
  }
  function review() {
    mode = 'review';
    const state = info();
    const {item:p,pawn,problem:issue,finds} = assessment(msg,focus);
    const request = msg.decorRequest;
    shown = finds;
    if (!request.search) focus = p;
    const trial = p && decorThreshold(msg,p);
    const unavailable = !state.live || state.frozen;
    const summary = unavailable ? 'Cette scène n’est plus partagée.' : issue ||
      (p?.unavailable ? 'Réglages privés indisponibles sur cet appareil.' :
        !request.search && p?.kind === 'passage' && state.combat ? 'Termine ou suspends le combat avant de changer de scène.' : '');
    const extra = msg.type === 'roll' ? `<div class="vd-test"><b>${esc(String(msg.rollResult))}</b>
      <span>${esc(msg.rollSkill || 'Test')}${trial?.dd ? ' · DD '+trial.dd : ''}</span>
      ${trial?.dd ? `<em class="${trial.pass ? '' : 'vd-fail'}">${trial.pass ? 'Réussi' : 'Échoué'}</em>` : ''}</div>` : '';
    root.innerHTML = `<div class="vb-line"><div><strong>${esc(pawn?.name || msg.characterName || 'Personnage')}</strong>
      <small>${esc(msg.authorName)} · ${request.search ? 'Fouiller les alentours' : 'Interagir'}</small></div>${extra}</div>
      ${summary ? `<p class="vd-warn">${esc(summary)}</p>` :
        p ? `<div class="vd-line">${face(p)}</div><div class="vb-source">${esc(explanation(p,state))}${p.kind === 'inspect' ? content(p) : ''}</div>
        ${trial?.dd && !trial.pass ? '<small>Le seuil n’est pas atteint. Tu peux autoriser une exception.</small>' : ''}` :
        finds.length ? `<p>Que découvre le personnage ?</p><div class="vd-list">${cards()}</div>` : '<p>Aucun élément caché à portée de ce personnage.</p>'}
      <footer class="vb-actions">${request.search && p && finds.length > 1 ? btn('change','Autre élément') : ''}
        ${btn('refuse', request.search ? 'Rien de découvert' : 'Sans effet',trial?.dd && !trial.pass ? 'vb-primary' : '',unavailable)}
        ${!summary && p ? `${!request.search && p.kind === 'trap' ? btn('trigger','Déclencher','enc-danger') : ''}
        ${btn(request.search ? 'reveal' : 'use',request.search ? 'Révéler' : action(p),trial?.dd && !trial.pass ? '' : 'vb-primary')}` : ''}</footer>`;
  }

  function player() {
    mode = 'player';
    const choices = actors(), state = info();
    const available = !focus || !list().some(p => p.id === focus.id) ? null : item(focus.id);
    focus = available;
    const pawn = choices.find(a => a.id === actorId) || choices[0];
    actorId = pawn?.id;
    const actor = choices.length > 1 ? select('actor','Personnage',choices.map(t => [t.id,t.name]),actorId)
      : pawn ? `<strong>${esc(pawn.name)}</strong>` : '';
    const blocked = !pawn ? 'Choisis un personnage présent sur cette scène.' :
      !state.live || state.frozen ? 'Attends le partage de la scène par le MJ.' :
      focus && !near(pawn,focus) ? 'Approche-toi à une case pour interagir.' :
      focus?.kind === 'passage' && state.combat ? 'Ce passage sera utilisable après le combat.' : '';
    if (focus) {
      const reading = focus.kind === 'inspect' && (!focus.check || decorDone(focus));
      const inspect = reading && !blocked;
      const askable = !decorDone(focus) && !reading;
      const label = focus.check ? 'Lancer '+esc(focus.check.name) : DECOR_TYPES[focus.kind].verb;
      root.innerHTML = `${actor}<div class="vd-line">${face(focus)}</div>
        ${blocked ? `<p>${blocked}</p>` : inspect ? content(focus) : askable
          ? `<p>${focus.check ? 'Le MJ recevra le résultat de ton jet' : 'Le MJ recevra ta demande'} dans le journal.</p>` : ''}
        <footer class="vb-actions">${btn('back','Autour de moi')}
          ${!blocked && askable ? (awaiting(pawn,focus) ? btn('ask','Demande envoyée','',true) : btn('ask',label,'vb-primary')) : ''}</footer>`;
      return;
    }
    shown = pawn ? list().filter(p => near(pawn,p)) : [];
    root.innerHTML = `${actor}${blocked ? `<p>${blocked}</p>` : `<div class="vb-line vb-source"><div><strong>Fouiller les alentours</strong>
      <small>À une case · ${esc(state.searchSkill?.name || 'Demande au MJ')}</small></div>
      ${awaiting(pawn,null) ? btn('ask','Envoyée','',true) : btn('ask',state.searchSkill ? 'Lancer le dé' : 'Fouiller','vb-primary')}</div>
      ${shown.length ? `<div class="vd-list">${cards()}</div>` : '<p>Aucun élément visible à portée.</p>'}`}`;
  }

  function edit(point) {
    mode = 'edit';
    const state = info();
    formData = {...point,items:point.items?.map(r => ({...r})) || []};
    // Garder la version ouverte au départ, même après un détour par la carte.
    original = point.id ? {...item(point.id),id:point.id,rev:point.rev,stamp:point.stamp} : null;
    formSkills = state.skills;
    const test = point.check && formSkills.findIndex(s => s.name === point.check.name && s.stat === point.check.stat);
    const stale = test === -1;
    root.innerHTML = `<form autocomplete="off">
      <div class="vd-pair"><label>Nom du ${point.kind === 'inspect' ? 'repère' : DECOR_TYPES[point.kind].name.toLowerCase()}
        <input required name="title" maxlength="64" value="${esc(point.title)}" placeholder="${DECOR_TYPES[point.kind].name}"></label>
        ${btn('place',decorIcon('inspect')+coord(point),'vd-place')}</div>
      ${special(point,state)}
      <div class="vd-access"><div class="vd-check">
        ${select('access','Interaction', [['','Libre · sans jet'],...(stale ? [['missing',point.check.name+' · indisponible']] : []),
          ...formSkills.map((s,i) => [String(i),s.name + (s.stat ? ' · '+s.stat : '')])],stale ? 'missing' : String(test ?? ''))}
        ${num('dd','DD',point.check?.dd ?? 11,1,30)}</div>
        <div class="vd-check">${select('hidden','Visibilité',[['no','Visible'],['yes','Caché jusqu’à découverte']],point.hidden ? 'yes' : 'no')}
          ${num('detect','DD de fouille',point.detect ?? 11,1,30)}</div>
        <small data-explain></small></div>
      <footer class="vb-actions">${btn('back','Annuler')}<button class="vb-primary" type="submit">${point.id ? 'Enregistrer' : 'Ajouter à la scène'}</button></footer>
    </form>`;
    for (const field of root.querySelectorAll('input,select,textarea')) field.dataset.noDirtyGuard = '';
    if (point.kind === 'chest') stock();
    if (point.kind === 'passage') entry(point.arrival);
    updateChecks();
  }
  const field = name => root.querySelector(`[name="${name}"]`);
  function entry(point) {
    mountEntry(root.querySelector('.vt-destination'),info().pages[field('pageId').value],point,() => { modified = true; });
  }
  function updateChecks() {
    const hidden = field('hidden').value === 'yes', check = field('access').value !== '';
    const search = info().searchSkill;
    field('dd').disabled = !check;
    field('detect').disabled = !search || !hidden;
    root.querySelector('[data-explain]').textContent = [
      hidden && (search ? 'Détection : '+search.name+'.' : 'Découverte sur accord du MJ.'),
      check ? 'Le seuil reste privé. Tu confirmes la résolution dans le journal.'
        : formData.kind === 'inspect' ? 'Lecture libre une fois visible, sans validation.' : 'Tu confirmes la demande dans le journal.',
    ].filter(Boolean).join(' ');
  }
  function collect() {
    const value = name => field(name)?.value.trim() || '';
    const point = {...formData,title:value('title'),hidden:value('hidden') === 'yes'};
    const choice = value('access');
    const skill = choice === 'missing' ? point.check : formSkills[Number(choice)];
    point.check = choice && skill ? {name:skill.name,stat:skill.stat,dd:Number(value('dd'))} : null;
    point.detect = field('detect').disabled ? null : Number(value('detect'));
    if (point.kind === 'chest') {
      point.gold = Number(value('gold'));
      point.items = point.items.map((row,i) => ({...row,qty:Number(value('qty'+i))}));
    }
    if (point.kind === 'lever') Object.assign(point,{wallId:value('wallId'),mode:value('mode')});
    if (point.kind === 'passage') {
      point.pageId = value('pageId');
      point.destinationName = info().pages[point.pageId]?.name || '';
      point.arrival = field('arrivalX') ? {col:Number(value('arrivalX'))-1,row:Number(value('arrivalY'))-1} : null;
    }
    if (point.kind === 'inspect') Object.assign(point,{note:value('note'),image:normalizeImageUrl(value('image'))});
    if (point.kind === 'trap') point.secret = value('secret');
    return point;
  }
  function stock() {
    root.querySelector('.vd-stock').innerHTML = formData.items.map((row,i) =>
      `<div class="vd-good"><b>${esc(row.name)}</b>${num('qty'+i,'Qté',row.qty,1,9999)}
        <button type="button" class="enc-danger" data-do="remove" data-pos="${i}">Retirer</button></div>`).join('');
    for (const field of root.querySelectorAll('.vd-stock input')) field.dataset.noDirtyGuard = '';
  }
  function results() {
    const query = foldText(field('query').value).trim();
    matches = goods.filter(g => g.nom && foldText(g.nom).includes(query)).slice(0,20);
    root.querySelector('.vd-results').innerHTML = matches.map((g,i) =>
      `<button type="button" data-do="add" data-pos="${i}">${esc(g.nom)}<span>+</span></button>`).join('') || '<small>Aucun article trouvé.</small>';
  }
  async function shop() {
    const wrap = root.querySelector('.vd-shop');
    if (wrap.hidden) {
      goods ??= getCachedCollection('shop') || await loadCollection('shop',{throwOnError:true});
      if (!active()) return;
      wrap.hidden = false;
      field('query').focus();
      results();
    } else wrap.hidden = true;
  }

  function render() {
    if (!admin) player();
    else if (msg) review();
    else if (focus) detail(focus);
    else home();
  }
  async function run(cmd,button) {
    const pos = Number(button?.dataset.pos);
    if (cmd === 'focus') { focus = shown[pos]; render(); top(); return; }
    if (cmd === 'change') { focus = null; review(); return; }
    if (cmd === 'ask') {
      if (await ask(actorId,focus) && active()) {
        closeModalDirect();
        showNotif('Demande envoyée au MJ.','success');
      }
      return;
    }
    if (cmd === 'back') {
      if (!await abandon() || !active()) return;
      modified = false; focus = null; render(); top(); return;
    }
    if (!admin) return;
    if (cmd === 'new') {
      const kind = button.dataset.kind;
      if (kind === 'passage' && (!await catalog() || !active())) return;
      const initialCheck = kind === 'trap' && info().skills.find(s => foldText(s.name) === 'escamotage');
      edit({kind,title:DECOR_TYPES[kind].name,hidden:kind === 'trap' || kind === 'passage',
        check:initialCheck ? {...initialCheck,dd:11} : null});
      field('title').select();
      top();
    }
    if (cmd === 'goods') await shop();
    if (cmd === 'add' || cmd === 'remove') {
      formData = collect();
      if (cmd === 'remove') formData.items.splice(pos,1);
      else {
        const g = matches[pos], prev = formData.items.find(r => r.itemId === g.id);
        if (prev) prev.qty++;
        else if (formData.items.length >= 20) return warn('Limite de 20 articles différents par coffre.');
        else formData.items.push({itemId:g.id,name:g.nom,qty:1});
        root.querySelector('.vd-shop').hidden = true;
        field('query').value = '';
      }
      modified = true;
      stock();
    }
    if (cmd === 'place') {
      const point = collect();
      modified = false;
      closeModalDirect();
      place(point);
    }

    if (cmd === 'save') {
      const point = collect();
      if (!decorInBounds(point,info().page)) return warn('Clique sur « Placer sur la carte » avant d’enregistrer.');
      const saved = await save(original,point);
      if (!active()) return;
      modified = false;
      home();
      showNotif(saved.hidden ? 'Élément caché sur cet appareil.' : 'Décor enregistré.','success');
      top();
    }
    if (cmd === 'edit') {
      if (focus.kind === 'passage' && (!await catalog() || !active())) return;
      edit(focus); top();
    }
    if (cmd === 'ignore') { ignore(focus); detail(focus); }
    if (cmd === 'locate') { closeModalDirect(); inspect(focus); }
    if (cmd === 'delete' && await confirmModal('Retirer « '+esc(focus.title)+' » de cette scène ?',
      {title:'Supprimer cet élément ?',confirmLabel:'Supprimer',danger:true,compact:true}) && active()) {
      await save(focus,null);
      if (active()) home();
    }

    if (['reveal','trigger','use','refuse'].includes(cmd)) {
      const result = await act(focus,cmd);
      if (result?.cancelled) return;
      if (active()) {
        closeModalDirect();
        showNotif(result?.outcome || 'Interaction terminée.','success');
      }
    }
  }
  async function perform(cmd,button) {
    if (!active() || busy) return;
    busy = true;
    lock(true);
    root.setAttribute('aria-busy','true');
    try { await run(cmd,button); }
    catch (e) { problem(e); }
    finally { busy = false; lock(false); root.removeAttribute('aria-busy'); }
  }
  root.onclick = e => {
    const button = e.target.closest('button[data-do]');
    if (button && !button.disabled) void perform(button.dataset.do,button);
  };
  root.onchange = e => {
    if (e.target.name === 'actor') { actorId = e.target.value; player(); }
    else if (e.target.name === 'pageId') { modified = true; entry(null); }
    else if (['hidden','access'].includes(e.target.name)) updateChecks();
  };
  root.oninput = e => {
    if (e.target.name === 'query') results();
    else if (mode === 'edit') modified = true;
  };
  root.onsubmit = e => { e.preventDefault(); void perform('save'); };
  if (draft) edit(draft);
  else render();
  return {
    dismiss() { modified = false; if (visible()) closeModalDirect(); },
    refresh() {
      if (!active() || busy || mode === 'edit') return;
      if (focus) focus = item(focus.id);
      render();
    },
  };
}
