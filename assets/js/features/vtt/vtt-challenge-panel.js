import { STATE } from '../../core/state.js';
import { _esc as esc } from '../../shared/html.js';
import { randomId } from '../../shared/ids.js';
import { normalizeDiceSkills } from '../../shared/dice-skills.js';
import { openModal, closeModalDirect, confirmModal } from '../../shared/modal.js';
import { showNotif } from '../../shared/notifications.js';
import { combatHold } from './vtt-combat-hold.js';
import { sharedScene } from './vtt-scene-state.js';
import { tableCheck, checkModeLabel } from './vtt-checks.js';
import { challengeScore, canContribute, validContributor, challengeTicket, challengeRoll, newChallenge, challengeInbox } from './vtt-challenge.js';

function track(label,count,max,negative = false) {
  return `<span class="vc-track${negative ? ' loss' : ''}"><span>${label} <b>${count}/${max}</b></span>
    <i aria-hidden="true">${Array.from({length:max},(_,i) => `<i${i<count?' class="full"':''}></i>`).join('')}</i></span>`;
}

function scoreboard(c,score) {
  return track('Réussites',score.wins,c.goal) + track('Échecs',score.losses,c.limit,true);
}

function stepLabel(step) {
  return step.logId ? `${esc(step.name)} · ${esc(step.skill)} ${step.total}${step.natural === 20 || step.natural === 1 ? ' (critique)' : ''}`
    : esc(step.note || 'Décision du MJ');
}

function createForm(scene) {
  return `<form data-start>
    <label>Objectif commun<input name="goalName" type="text" required maxlength="80" autocomplete="off" placeholder="Ex. Sortir du temple avant l’effondrement" data-modal-initial-focus></label>
    <div class="vc-parameters">
      <label>Réussites visées<input type="number" name="goal" value="4" min="1" max="12" required></label>
      <label>Échec au bout de<input type="number" name="limit" value="3" min="1" max="8" required></label>
      <label>Difficulté (DD)<input type="number" name="dd" value="11" min="1" max="30" required></label>
    </div>
    <p>Les joueurs choisissent une compétence. Tu valides les jets pertinents ou tu attribues un point pour une initiative en jeu.</p>
    <div class="vb-line"><div><small>Sur la scène</small><strong>${esc(scene)}</strong></div><button type="submit" class="enc-primary">Lancer le défi</button></div>
  </form>`;
}

function adminForm() {
  return `<section data-review></section>
    <form data-manual><label>Décision du MJ<input type="text" maxlength="120" placeholder="Raison facultative, visible du groupe" name="note"></label>
      <div class="vb-line"><button type="button" class="vc-good" data-cmd="pass">+ Réussite</button>
        <button type="button" class="enc-danger" data-cmd="fail">+ Échec</button></div>
    </form>`;
}

function attemptsMarkup(attempts) {
  if (!attempts.length) return '<p>En attente des jets des joueurs…</p>';
  return `<strong>Jets à examiner</strong>${attempts.map(({step,eligible}) => `<div class="vc-row">
    <div><b>${esc(step.name)}</b><small>${esc(step.skill)} · ${step.total}${step.natural === 20 || step.natural === 1 ? ' (critique)' : ''}</small>
      ${eligible ? '' : '<small>Pion absent ou contrôle modifié. Tu peux attribuer un point manuellement.</small>'}</div>
    <button type="button" data-cmd="ignore" data-log="${esc(step.logId)}">Écarter</button>
    ${eligible ? `<button type="button" class="${step.pass ? 'vc-good' : 'enc-danger'}" data-cmd="count" data-log="${esc(step.logId)}">${step.pass ? 'Compter la réussite' : 'Compter l’échec'}</button>` : ''}
  </div>`).join('')}`;
}

function playerForm(actors,selected,skills) {
  if (!actors.length) return '<p>Il te faut un personnage visible sur cette scène pour participer.</p>';
  if (!skills.length) return '<p>Aucune compétence configurée. Le MJ peut attribuer les points manuellement.</p>';
  return `<form data-roll>
    <div class="vb-pair">
      <label>Je joue<select name="actor" required>${actors.length > 1 ? '<option value="">Choisir un personnage</option>' : ''}${actors.map(a =>
        `<option value="${esc(a.id)}"${a.id === selected ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>
      <label>Je contribue avec<select name="skill" required><option value="">Choisir une compétence</option>${skills.map((s,i) =>
        `<option value="${i}">${esc(s.name)}${s.stat ? ' · '+esc(s.stat) : ''}</option>`).join('')}</select></label>
    </div>
    <div class="vb-line"><div><strong data-preview></strong><small>Jet public soumis au MJ</small></div>
      <button type="submit" class="enc-primary" disabled>Contribuer</button></div>
  </form>`;
}

function patch(node,html) {
  if (node && node.rendered !== html) {
    node.innerHTML = html;
    node.rendered = html;
  }
}

export function createChallengePanel({ VS, aid, dims, logs, commit, roll, preview, name }) {
  const button = document.getElementById('vtt-challenge');
  const admin = STATE.isAdmin, adventure = aid(), uid = STATE.user.uid;
  let dialog = null, stopped = false, busy = false;
  const valid = () => !stopped && STATE.currentPage === 'vtt' && aid() === adventure &&
    admin === STATE.isAdmin && uid === STATE.user?.uid && VS.activePage?.id;
  const live = () => valid() && sharedScene(VS.session,VS.activePage.id) && !combatHold(VS.session,VS.activePage.id);
  const controlled = t => t && canContribute(t,VS.activePage,uid,VS.characters,dims(t));
  const inbox = admin && challengeInbox();
  const attempts = () => admin ? inbox.review(VS.activePage,logs(),VS.diceSkills)
    : logs().map(msg => ({msg,step:challengeRoll(VS.activePage,msg,VS.diceSkills)}))
    .filter(r => r.step);

  function refresh() {
    const page = VS.activePage;
    const c = live() && page.challenge;
    const score = challengeScore(c);
    const queue = score && !score.result ? attempts() : [];
    if (button) {
      button.hidden = !score;
      if (score) {
        const label = score.result || (admin ? queue.length ? `${queue.length} à valider` : 'Gérer' : 'Contribuer');
        patch(button,`<strong>${esc(c.title)}</strong>${scoreboard(c,score)}<b>${label}</b>`);
        button.title = `Défi collectif · ${c.title} · DD ${c.dd}`;
      }
    }
    const root = dialog?.root;
    if (!root?.closest('#modal-overlay.show')) return;
    if (!dialog.current()) {
      if (document.querySelector('#modal-body > .vtt-challenge-panel') === root) closeModalDirect();
      dialog = null;
      return;
    }
    if (!score) return;
    const find = sel => root.querySelector(sel);
    patch(find('[data-score]'),`<div class="vb-line"><div><strong>${esc(c.title)}</strong></div><b>${score.result || 'DD '+c.dd}</b></div>
      <div class="vc-bars">${scoreboard(c,score)}</div>`);
    find('[data-active]').hidden = !!score.result;
    if (score.result) patch(find('[data-review]'),'');
    else if (admin) patch(find('[data-review]'),attemptsMarkup(queue.map(({msg,step}) => {
      const actor = VS.tokens[msg.tokenId]?.data;
      return {step,eligible:actor && validContributor(msg,actor,page,VS.characters,dims(actor))};
    })));
    else dialog.prepare(queue);
    patch(find('[data-steps]'),c.steps.length ? `<strong>Progression</strong>${[...c.steps].reverse().map(step =>
      `<div class="vc-record"><b class="${step.pass ? 'vc-good' : 'vc-bad'}">${step.pass ? 'Réussite' : 'Échec'}</b><span>${stepLabel(step)}</span></div>`).join('')}` : '');
    if (admin) {
      find('[data-cmd=undo]').disabled = !c.steps.length;
      find('[data-cmd=close]').textContent = score.result ? 'Clore le défi' : 'Interrompre le défi';
    }
  }

  function open() {
    if (!live()) return showNotif('Choisis une scène partagée, sans combat suspendu.','info');
    const page = VS.activePage, c = page.challenge;
    if (!c && !admin) return showNotif('Ce défi est terminé.','info');
    if (c && !challengeScore(c)) return showNotif('Le défi de cette scène est illisible.','error');
    const current = () => live() && VS.activePage.id === page.id &&
      VS.activePage.sceneVersion?.instance === page.sceneVersion?.instance && c?.id === VS.activePage.challenge?.id;
    const contents = c ? `<section data-score aria-live="polite"></section>
      <div data-active>${admin ? adminForm() : ''}</div>
      <section data-steps></section>
      ${admin ? '<div class="vb-line"><button type="button" data-cmd="undo">Annuler le dernier point</button><button type="button" data-cmd="close">Interrompre le défi</button></div>' : ''}`
      : createForm(page.name);
    openModal('Défi collectif',`<div class="vtt-workbench vtt-cues vtt-challenge-panel">${contents}</div>`);
    const root = document.querySelector('#modal-body > .vtt-challenge-panel');
    if (!root) return;
    let form = root.querySelector('form');
    let skills = [], catalog, roster;
    function syncOptions() {
      // L’ouverture peut précéder les premiers instantanés des pions ou des
      // compétences. Préserver la sélection si un autre joueur bouge.
      const actors = Object.values(VS.tokens).map(entry => entry.data).filter(controlled)
        .map(t => ({id:t.id,name:name(t)}));
      const key = JSON.stringify(actors);
      if (catalog === VS.diceSkills && key === roster) return;
      const selected = form?.elements.actor.value ?? VS.selected;
      const skill = form && skills[form.elements.skill.value];
      if (catalog !== VS.diceSkills) {
        catalog = VS.diceSkills;
        skills = normalizeDiceSkills(catalog,[]).filter(s => tableCheck(s,catalog))
          .sort((a,b) => a.name.localeCompare(b.name,'fr'));
      }
      roster = key;
      patch(root.querySelector('[data-active]'),playerForm(actors,selected,skills));
      form = root.querySelector('[data-roll]');
      if (skill && form && selected === form.elements.actor.value) {
        const index = skills.findIndex(s => s.name === skill.name && s.stat === skill.stat);
        form.elements.skill.value = index < 0 ? '' : String(index);
      }
    }
    function prepare(queue) {
      syncOptions();
      if (!form?.matches('[data-roll]')) return null;
      const t = VS.tokens[form.elements.actor.value]?.data;
      const index = form.elements.skill.value;
      const skill = index !== '' && tableCheck(skills[index],VS.diceSkills);
      const pending = t && queue.some(({msg}) => msg.tokenId === t.id);
      const ready = controlled(t) && skill && !pending;
      let detail = pending ? 'Jet déjà envoyé au MJ' : 'Choisis ton approche';
      if (ready) {
        const check = preview(t,skill);
        detail = `${name(t)} · d20 ${check.totalModifier >= 0 ? '+' : ''}${check.totalModifier} · ${checkModeLabel(check.effectiveRollMode)}`;
      }
      form.querySelector('[data-preview]').textContent = detail;
      form.querySelector('button').disabled = !ready;
      return ready && {t,skill};
    }
    dialog = {root,current,prepare};
    if (!admin) root.addEventListener('change',refresh);

    async function perform(kind,logId) {
      if (busy || !current() || !root.closest('#modal-overlay.show')) return;
      busy = true;
      root.setAttribute('aria-busy','true');
      try {
        if (!admin) {
          const attempt = prepare(attempts());
          if (!attempt || challengeScore(VS.activePage.challenge)?.result) return;
          if (await roll(attempt.skill,attempt.t.id,challengeTicket(page)) && root.closest('#modal-overlay.show')) closeModalDirect();
          return;
        }
        let action = {kind};
        if (kind === 'start') {
          const {goalName,goal,limit,dd} = form.elements;
          const values = newChallenge({id:randomId(),title:goalName.value,goal:goal.valueAsNumber,
            limit:limit.valueAsNumber,dd:dd.valueAsNumber});
          if (!values) return showNotif('Donne un objectif au groupe et vérifie les seuils.','info');
          action = {kind,...values};
        } else if (kind === 'pass' || kind === 'fail') {
          action = {kind:'manual',pass:kind === 'pass',note:form.elements.note.value};
        } else if (kind === 'count' || kind === 'ignore') {
          const entry = attempts().find(r => r.msg.id === logId);
          if (!entry) return showNotif('Ce jet n’est plus en attente.','info');
          action = {kind,logId,roll:entry.step,tokenId:entry.msg.tokenId,authorId:entry.msg.authorId};
        } else if (kind === 'close') {
          const revision = VS.activePage.challenge.revision;
          if (!await confirmModal('Le score final sera consigné dans le journal de la table. Les jets en attente ne seront pas comptés.',
            {title:'Clore le défi ?',compact:true,confirmLabel:'Clore le défi',danger:false})) return;
          if (!current() || revision !== VS.activePage.challenge.revision) {
            refresh();
            return showNotif('La situation a changé, vérifie le score.','info');
          }
        }
        await commit(action,current);
        if (logId) inbox.forget(logId);
        if (!root.closest('#modal-overlay.show')) return;
        if (kind === 'close' || kind === 'start') closeModalDirect();
        else if (action.kind === 'manual') form.reset();
      } catch (error) {
        if (logId && error.userMessage) inbox.forget(logId);
        if (!error.userMessage) console.warn('[défi] enregistrement',error);
        showNotif(error.userMessage || 'Impossible d’enregistrer le défi.','error');
      } finally {
        busy = false;
        root.removeAttribute('aria-busy');
        refresh();
      }
    }
    root.addEventListener('submit',e => {
      e.preventDefault();
      if (!admin || !c) void perform(admin ? 'start' : 'roll');
    });
    root.addEventListener('click',e => {
      const btn = e.target.closest('[data-cmd]');
      if (btn) void perform(btn.dataset.cmd,btn.dataset.log);
    });
    refresh();
  }

  document.addEventListener('vtt-challenge-rolls',refresh);
  function refreshActors() {
    if (dialog?.root.closest('#modal-overlay.show')) refresh();
  }
  return {open,refresh,refreshActors,stop() {
    stopped = true;
    document.removeEventListener('vtt-challenge-rolls',refresh);
    refresh();
    dialog = null;
  }};
}
