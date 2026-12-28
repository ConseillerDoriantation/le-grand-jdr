import { loadStatsWindow } from '../data/firestore.js';
import { localDayKey, pad2 } from '../shared/format.js';
import { _esc, plural } from '../shared/html.js';
import { closeModalDirect, openModal } from '../shared/modal.js';
import { previewRecovery } from '../shared/stats-recovery.js';

const localInput = time => {
  const d = new Date(time);
  return `${localDayKey(d)}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};
const stamp = new Intl.DateTimeFormat('fr-FR',{ day:'2-digit', month:'short',year:'numeric',hour:'2-digit',minute:'2-digit' });

export function openSessionRecovery({ data, list, applied, options, initial, current, name, label, save }) {
  const selected = options.find(o => o.key === initial);
  // Les champs sont à la minute, la borne haute est exclue. Arrondir par
  // excès pour ne pas oublier les jets passés juste avant le début officiel.
  const end = Math.ceil((selected?.start || Date.now())/60000)*60000;
  const history = list.map((r,i) => `<div class="st-rec-item">
    <span><b>${_esc(label(r.target))}</b>
      <small>${stamp.formatRange(r.from,r.to)} · ${plural(r.count,'entrée')}${applied.includes(r) ? '' : ' · Suspendu : compteurs modifiés'}</small>
    </span><button type="button" data-undo="${i}">Annuler le rattrapage</button></div>`).reverse().join('');
  openModal('Rattraper des jets',`<form class="st-merge st-rec">
    <p>Rattache les jets publics hors séance à un bilan. Le total de campagne et le journal de jeu ne changent pas.</p>
    <label>Destination<select name="destination">
      <option value="">Créer une séance datée du début du créneau</option>
      ${options.map(o => `<option value="${_esc(o.key)}"${o === selected ? ' selected' : ''}>${_esc(o.label)}</option>`).join('')}
    </select></label>
    <div class="st-rec-times">
      <label>Du<input type="datetime-local" name="from" required value="${localInput(end - 3600000)}"></label>
      <label>Au (heure exclue)<input type="datetime-local" name="to" required value="${localInput(end)}"></label>
    </div>
    <small>Heures locales · 12 h maximum. Les jets privés, simulés, annulés ou déjà en séance sont exclus.</small>
    <div class="st-merge-result" role="status" hidden></div>
    <footer><button type="button" data-close>Fermer</button><button type="submit">Voir l’aperçu</button></footer>
    ${history ? `<details><summary>Rattrapages enregistrés (${list.length})</summary>${history}</details>` : ''}
  </form>`,{ subtitle:'Statistiques · Séances' });
  const form = document.querySelector('#modal-body > .st-rec');
  if (!form) return;
  const result = form.querySelector('[role=status]');
  const submit = form.querySelector('[type=submit]');
  const { from, to, destination } = form.elements;
  const active = () => form.isConnected && current();
  let proposal = null, cache = null, busy = false, edited = false;
  function reset() {
    proposal = null;
    result.hidden = true;
    submit.textContent = 'Voir l’aperçu';
    for (const btn of form.querySelectorAll('[data-undo]')) btn.textContent = 'Annuler le rattrapage';
  }
  form.oninput = event => {
    if (event.target === from || event.target === to) edited = true;
    reset();
  };
  destination.onchange = () => {
    reset();
    if (edited) return;
    const start = options.find(o => o.key === destination.value)?.start || Date.now();
    const until = Math.ceil(start/60000)*60000;
    from.value = localInput(until - 3600000);
    to.value = localInput(until);
  };
  form.querySelector('[data-close]').onclick = () => closeModalDirect();

  async function run(fn) {
    if (busy || !active()) return;
    busy = true;
    const controls = form.querySelectorAll('input,select,button:not([data-close])');
    controls.forEach(el => { el.disabled = true; });
    try { await fn(); }
    catch (error) {
      if (!active()) return;
      reset();
      result.textContent = error?.code ? 'Opération impossible. Vérifie la connexion et les droits MJ.' : error.message;
      result.hidden = false;
    } finally {
      busy = false;
      controls.forEach(el => { el.disabled = false; });
      if (!proposal) submit.textContent = 'Voir l’aperçu';
    }
  }
  for (const btn of form.querySelectorAll('[data-undo]')) {
    btn.onclick = () => {
      if (btn.textContent !== 'Confirmer') {
        reset();
        btn.textContent = 'Confirmer';
      } else void run(async () => {
        if (await save(list[Number(btn.dataset.undo)],true) && active()) closeModalDirect();
      });
    };
  }

  form.onsubmit = event => {
    event.preventDefault();
    void run(async () => {
      const start = new Date(from.value).getTime(), endTime = new Date(to.value).getTime();
      if (proposal && proposal.from === start && proposal.to === endTime &&
        (proposal.create ? !destination.value : proposal.target === destination.value)) {
        if (await save(proposal,false) && active()) closeModalDirect();
        return;
      }
      reset();
      if (list.some(r => start < r.to && endTime > r.from)) throw new Error('Un rattrapage existe déjà sur ce créneau.');
      submit.textContent = 'Vérification…';
      if (cache?.start !== start || cache.endTime !== endTime || Date.now() - cache.at > 60000) {
        cache = { start,endTime,at:Date.now(),logs:await loadStatsWindow(start,endTime) };
      }
      if (!active()) return;
      const { recovery,actors,assigned,skipped } = previewRecovery(data,list,cache.logs,{from:start,to:endTime,target:destination.value});
      const names = [...actors].map(([id,count]) => `<div class="st-rec-item"><b>${_esc(name(id))}</b><span>${plural(count,'entrée')}</span></div>`).join('');
      result.innerHTML = `<p>${recovery.count ? `${plural(recovery.count,'entrée')} à rattacher · ${plural(actors.size,'personnage')}` : 'Aucun jet récupérable sur ce créneau.'}</p>
        ${names ? `<div class="st-merge-scroll">${names}</div>` : ''}
        <small>Déjà en séance : ${assigned} · Sans compteur vérifiable : ${skipped}</small>`;
      result.hidden = false;
      if (recovery.count) {
        proposal = recovery;
        submit.textContent = recovery.create ? 'Créer la séance' : 'Rattacher les jets';
      }
    });
  };
}
