import { _esc as esc, plural } from '../../shared/html.js';
import { randomId } from '../../shared/ids.js';
import { openModal, closeModalDirect, confirmModal, setModalCloseGuard } from '../../shared/modal.js';
import { showNotif } from '../../shared/notifications.js';
import { vttWallState } from './vtt-wall-utils.js';
import { hiddenParties, actionIssue, triggerIssue, fitsZone, EVENT_LIMIT } from './vtt-event-rules.js';

const TYPES = {round:'Tour de combat',hp:'PV d’un ennemi',zone:'Un PJ franchit une zone'};
const ACTIONS = {note:'Me rappeler une consigne',reveal:'Révéler des renforts',door:'Ouvrir ou fermer un passage',ground:'Créer un terrain temporaire'};
const STATUS = {pending:'À valider', armed:'En veille', paused:'En pause', applied:'Appliqué', skipped:'Ignoré'};
const zoneLabel = z => z && z.col >= 0 ? `${z.w} × ${z.h} · colonne ${z.col+1}, ligne ${z.row+1}` : 'À placer';
const location = t => `${t.col+1}, ${t.row+1}`;
const idsKey = ids => JSON.stringify([...(ids || [])].sort());

function passages(page) {
  return (page.walls || []).filter(w => w.id && vttWallState(w).canOpen).map((w,i) => ({
    id:w.id, label:`${w.label || vttWallState(w).label} ${i+1} · ${Number(w.x1)+1}, ${Number(w.y1)+1} · ${vttWallState(w).stateLabel.toLowerCase()}`,
  }));
}
function triggerText(t,state) {
  if (t.type === 'round') return 'Dès le tour ' + t.round;
  if (t.type === 'hp') return `${state.actors.get(t.actorId)?.name || 'Ennemi absent'} à ${t.percent} % de PV ou moins`;
  return 'Entrée d’un PJ · ' + zoneLabel(t.zone);
}
function actionText(a,state) {
  if (a.type === 'reveal') {
    const names = a.ids.map(id => state.actors.get(id)?.name || 'Pion absent');
    return 'Révéler ' + names.slice(0,3).join(', ') + (names.length > 3 ? ` et ${names.length-3} autres` : '');
  }
  if (a.type === 'door') return (a.open ? 'Ouvrir ' : 'Fermer ') + (passages(state.page).find(p=>p.id === a.wallId)?.label || 'le passage absent');
  if (a.type === 'ground') return `${a.label} · ${zoneLabel(a.zone)} · ${plural(a.turns,'tour')} · ${state.stats.find(s=>s.id===a.stat)?.label || ''} DD ${a.dc}`;
  return 'Rappel privé';
}

function options(rows,current,placeholder) {
  const values = Array.isArray(rows) ? rows : Object.entries(rows).map(([id,label]) => ({id,label}));
  const missing = !values.some(item => item.id === current);
  return (placeholder ? `<option value="" ${missing ? 'selected' : ''}>${esc(placeholder)}</option>` : '') +
    values.map(item=>`<option value="${esc(item.id)}" ${item.id === current ? 'selected' : ''}>${esc(item.label)}</option>`).join('');
}
const choose = (name,label,rows,value,hint) => `<label>${label}<select name="${name}">${options(rows,value,hint)}</select></label>`;
const number = (name,label,value,min,max) => `<label>${label}<input type="number" step="1" required name="${name}" min="${min}" max="${max}" value="${esc(String(value))}"></label>`;
const button = (cmd,label,css='') => `<button type="button" class="${css}" data-cue="${cmd}">${label}</button>`;

function zonePicker(field,z,page) {
  const placed = fitsZone(z,page);
  return `<div class="vb-area">
    ${number(field+'W','Largeur',z?.w ?? 2,1,Math.min(9,page.cols))}
    ${number(field+'H','Hauteur',z?.h ?? 2,1,Math.min(9,page.rows))}
    ${button('pick-'+field,placed ? 'Replacer' : 'Placer sur la carte')}
    </div><small data-zone="${field}">${placed ? zoneLabel(z) : 'Clique sur la carte pour choisir le coin supérieur gauche.'}</small>`;
}

function triggerFields(t,state) {
  if (t.type === 'round') return number('round','À partir du tour',t.round ?? 2,1,999);
  if (t.type === 'zone') return zonePicker('trigger',t.zone,state.page);
  const enemies = [...state.actors.values()].filter(a => a.enemy).map(a => ({
    id:a.token.id,label:`${a.name} · ${a.hp ?? '–'}/${a.max ?? '–'} PV · ${location(a.token)}`,
  }));
  return enemies.length ? choose('enemy','Adversaire',enemies,t.actorId,'Choisir un pion') +
    number('percent','PV restants (%)',t.percent ?? 50,0,100) : '<small>Place d’abord un adversaire sur la scène.</small>';
}

function actionFields(a,state) {
  if (a.type === 'reveal') {
    const waves = hiddenParties([...state.actors.values()].map(item => item.token),state.page.id);
    const rows = waves.map(wave => {
      const first = wave[0];
      const label = first.waveLabel || first.name || 'Renforts';
      return {id:idsKey(wave.map(t=>t.id)),label:`${label} · ${plural(wave.length,'pion')} · ${location(first)}`};
    });
    return rows.length ? choose('wave','Vague ou pion caché',rows,idsKey(a.ids),'Choisir les renforts')
      : '<small>Dans Placer → Rencontres, place une vague cachée. Un adversaire caché seul fonctionne aussi.</small>';
  }
  if (a.type === 'door') {
    const rows = passages(state.page);
    return state.premium && rows.length ? choose('door','Passage',rows,a.wallId,'Choisir sur cette scène') +
      choose('opening','Changement',{open:'Ouvrir et déverrouiller',close:'Fermer'},a.open === false ? 'close' : 'open')
      : '<small>Ajoute d’abord une porte ou une fenêtre avec les outils de structure du VTT avancé.</small>';
  }
  if (a.type === 'ground') {
    return choose('condition','État du sol',state.conditions,a.condition,'Choisir un état') +
      zonePicker('action',a.zone,state.page) + `<div class="vb-saves">
      ${choose('stat','Sauvegarde',state.stats,a.stat || 'dexterite')}
      ${number('dc','DD',a.dc ?? 11,1,40)}
      ${number('turns','Tours',a.turns ?? 2,1,20)}</div>`;
  }
  return '<small>Seul le MJ verra la consigne. Aucune annonce dans le journal.</small>';
}

function readRule(form,draft,state) {
  const values = new FormData(form);
  const field = name => values.get(name) || '';
  const count = name => field(name) === '' ? null : Number(field(name));
  const area = part => ({col:-1,row:-1,...draft[part].zone,w:count(part+'W'),h:count(part+'H')});
  const trigger = {type:field('trigger')}, action = {type:field('action')};
  if (trigger.type === 'round') trigger.round = count('round');
  if (trigger.type === 'hp') Object.assign(trigger,{actorId:field('enemy'),percent:count('percent')});
  if (trigger.type === 'zone') trigger.zone = area('trigger');
  if (action.type === 'reveal') action.ids = JSON.parse(field('wave') || '[]');
  if (action.type === 'door') Object.assign(action,{wallId:field('door'),open:field('opening') === 'open'});
  if (action.type === 'ground') Object.assign(action,{condition:field('condition'),stat:field('stat'),dc:count('dc'),
    turns:count('turns'),zone:area('action'),label:state.conditions.find(c=>c.id === field('condition'))?.label || ''});
  return {id:draft.id, title:field('title'), note:field('note'), trigger, action};
}

export function openEventsEditor({current, board, draft, list, replace, decide, issue, pick}) {
  const page = board().page;
  openModal('Événements de la scène','<div class="vtt-workbench vtt-cues"></div>',{subtitle:page.name || 'Sans nom'});
  const root = document.querySelector('#modal-body > .vtt-cues');
  const visible = () => root?.isConnected && !!root.closest('#modal-overlay.show');
  const active = () => visible() && current();
  let editing = null, busy = false, rendered = [], original = null;
  let modified = !!draft, confirming = false;
  async function abandon() {
    if (!modified) return true;
    if (confirming) return false;
    confirming = true;
    try {
      return await confirmModal('Les changements de cet événement ne seront pas enregistrés.',
        {title:'Abandonner la modification ?',confirmLabel:'Abandonner',cancelLabel:'Continuer à préparer'});
    } finally { confirming = false; }
  }
  setModalCloseGuard(() => {
    if (!editing || !modified || !visible()) return false;
    abandon().then(ok => { if (ok && active()) { modified = false; closeModalDirect(); } });
    return true;
  });
  const warn = msg => showNotif(msg,'warning');
  const top = () => { root.parentElement.scrollTop = 0; };

  function render() {
    editing = null;
    modified = false;
    const state = board();
    rendered = list().slice().sort((a,b) => Object.keys(STATUS).indexOf(a.status)-Object.keys(STATUS).indexOf(b.status));
    const text = state.live ? 'À chaque déclenchement, tu choisis de valider ou d’ignorer.' : 'Aperçu privé. Les événements se déclenchent quand tu partages cette scène.';
    root.innerHTML = `<div class="vb-line"><div><strong>${state.live ? 'Scène partagée' : 'Préparation'}</strong>
      <span>${text}</span></div>${rendered.length < EVENT_LIMIT ? button('new','Ajouter','vb-primary') : ''}</div>
      ${rendered.length ? `<div class="vb-rows">${rendered.map((rule,i) => {
        const {status,action,trigger} = rule;
        const pending = status === 'pending';
        const done = status === 'applied' || status === 'skipped';
        const problem = done ? '' : actionIssue(action,state) || (!pending && triggerIssue(trigger,state));
        return `<article class="vb-cue ${pending ? 'is-pending' : ''}" data-idx="${i}">
          <div class="vb-line"><strong>${esc(rule.title)}</strong><em>${STATUS[status] || ''}</em></div>
          <span>${esc(triggerText(trigger,state))}</span><b>${esc(actionText(action,state))}</b>
          ${rule.note ? `<p>${esc(rule.note)}</p>` : ''}
          ${rule.reason ? `<small>${esc(rule.reason)}</small>` : ''}
          ${problem ? `<small class="vb-warn">${esc(problem)}</small>` : ''}
          <div class="vb-actions">
            ${pending ? (state.live && !problem ? button('decide',action.type === 'note' ? 'Compris' : 'Valider','vb-primary') : '') + button('skip','Ignorer') :
            status === 'armed' ? button('pause','Mettre en pause') : button('arm',done ? 'Réarmer' : 'Activer')}
            ${button('edit','Modifier')}${button('delete','Supprimer','enc-danger')}
          </div></article>`;
      }).join('')}</div>` : `<div class="vb-source"><strong>Un exemple pour commencer</strong>
        <p>Quand le chef passe à 50 % de PV, propose de révéler les renforts cachés.</p></div>`}
      <small>Privé · Sur cet appareil · Un seul déclenchement par événement, jusqu’au réarmement.</small>`;
  }

  function edit(data,keep = false) {
    editing = data;
    const state = board();
    const scroll = root.parentElement.scrollTop;
    root.innerHTML = `<form>
      <label>Nom de l’événement<input name="title" maxlength="80" placeholder="Ex. Deuxième vague" required value="${esc(data.title)}"></label>
      <div class="vb-pair">
        <fieldset><legend>Quand</legend>${choose('trigger','Déclencheur',TYPES,data.trigger.type)}
        ${triggerFields(data.trigger,state)}</fieldset>
        <fieldset><legend>Après validation</legend>${choose('action','Conséquence',ACTIONS,data.action.type)}
        ${actionFields(data.action,state)}</fieldset>
      </div>
      <label>Consigne privée · facultatif<textarea name="note" rows="2" maxlength="650" placeholder="À lire ou à faire à ce moment-là…">${esc(data.note || '')}</textarea></label>
      <footer class="vb-actions">${button('back','Retour')}<button class="vb-primary" type="submit">${data.id ? 'Enregistrer et réarmer' : 'Préparer l’événement'}</button></footer>
    </form>`;
    // La garde de ce formulaire reste active lors d’un aller-retour sur la grille.
    for (const field of root.querySelectorAll('input,select,textarea')) field.dataset.noDirtyGuard = '';
    root.parentElement.scrollTop = keep ? scroll : 0;
  }

  root.oninput = () => { modified = true; };
  root.onchange = event => {
    if (!active() || !editing) return;
    modified = true;
    const field = event.target.name;
    if (field === 'trigger' || field === 'action') {
      const next = readRule(root.querySelector('form'),editing,board());
      next[field] = {type:event.target.value};
      edit(next,true);
      root.querySelector(`[name="${field}"]`).focus({preventScroll:true});
    } else if (['triggerW','triggerH','actionW','actionH'].includes(field)) {
      const part = field.slice(0,-1);
      const zone = readRule(root.querySelector('form'),editing,board())[part].zone;
      root.querySelector(`[data-zone="${part}"]`).textContent = fitsZone(zone,page) ? zoneLabel(zone) : 'À placer sur la carte';
    }
  };
  root.onsubmit = async event => {
    event.preventDefault();
    if (!active() || busy || !editing) return;
    const rule = readRule(event.target,editing,board());
    rule.title = rule.title.trim();
    rule.note = rule.note.trim();
    if (!rule.title) return warn('Indique le nom de l’événement.');
    const problem = issue(rule);
    if (problem) return warn(problem);
    // Un seuil peut être atteint pendant la rédaction, y compris pendant
    // l’aller-retour sur la grille. Ne jamais écraser une décision en silence.
    const snapshot = list();
    const target = original && snapshot.find(r => r.id === original.id);
    if (original && JSON.stringify(target) !== JSON.stringify(original)) {
      busy = true;
      try {
        const ok = await confirmModal(target
          ? 'Son statut a changé pendant la modification. Enregistrer remplacera la décision en cours et réarmera l’événement.'
          : 'Cet événement a été modifié ou retiré ailleurs. Tu peux conserver ton brouillon comme nouvel événement.',
        {title:'L’événement a changé', confirmLabel:target ? 'Enregistrer et réarmer' : 'Créer une copie', cancelLabel:'Continuer à modifier'});
        if (!ok || !active()) return;
        if (snapshot !== list()) return warn('La liste vient de changer. Vérifie ton brouillon et réessaie.');
      } finally { busy = false; }
    }
    if (!replace(target,{...rule,id:randomId(),status:'armed'})) return;
    render();
    top();
  };
  root.onclick = async event => {
    const btn = event.target.closest('[data-cue]');
    if (!btn || busy || !active()) return;
    const cmd = btn.dataset.cue;
    if (cmd === 'back') { if (await abandon() && active()) { render(); top(); } return; }
    if (cmd === 'new') {
      original = null;
      edit({title:'',trigger:{type:'round'},action:{type:'note'}});
      root.querySelector('[name=title]').focus();
      return;
    }
    if (cmd.startsWith('pick-') && editing) {
      const field = cmd.slice(5);
      const data = readRule(root.querySelector('form'),editing,board());
      const {w,h} = data[field].zone;
      if (!fitsZone({col:0,row:0,w,h},page)) return warn('Vérifie les dimensions de la zone (1 à 9 cases).');
      // Ce n’est pas un abandon : le brouillon revient après le clic sur la carte.
      modified = false;
      closeModalDirect();
      pick({...data,original},field);
      return;
    }
    const rule = rendered[Number(btn.closest('[data-idx]')?.dataset.idx)];
    if (!rule || !list().includes(rule)) return render();
    if (cmd === 'edit') {
      original = rule;
      edit(rule);
      return;
    }

    if (cmd === 'delete') {
      if (await confirmModal(`Retirer « ${esc(rule.title)} » de cette scène ? Les effets déjà appliqués restent en jeu.`,
        {title:'Supprimer cet événement ?',confirmLabel:'Supprimer',danger:true}) && active()) replace(rule,null);
      return;
    }
    if (cmd === 'skip') return replace(rule,{...rule,status:'skipped'});
    if (cmd === 'pause') return replace(rule,{...rule,status:'paused',reason:''});
    if (cmd === 'arm') {
      const problem = issue(rule);
      if (problem) return warn(problem);
      return replace(rule,{...rule,id:randomId(),status:'armed',reason:''});
    }

    if (cmd === 'decide') {
      busy = true;
      root.setAttribute('aria-busy','true');
      try {
        const success = await decide(rule);
        if (success && active()) showNotif(`${rule.title} · validé`,'success');
      } catch (error) {
        console.warn('[vtt] validation événement',error);
        if (active()) warn(error.userMessage || (error.code ? 'Validation impossible. Vérifie la connexion et réessaie.' : error.message));
      } finally {
        busy = false;
        root.removeAttribute('aria-busy');
        if (active()) render();
      }
    }
  };

  if (draft) {
    original = draft.original;
    edit(draft);
  } else render();
  return {
    refresh() { if (visible() && !busy && !editing) render(); },
    dismiss() { modified = false; if (visible()) closeModalDirect(); },
  };
}
