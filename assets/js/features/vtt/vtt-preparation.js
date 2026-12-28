// Carnet de séance du MJ, hors du cycle de rendu des pions et du réseau.
import { STATE } from '../../core/state.js';
import { _esc } from '../../shared/html.js';
import { chooseTablePrep, prepMenu, prepScope, readPrep, rememberPrep, updatePrep } from '../../shared/campaign-prep.js';
import { currentTableParty, refreshTableSessionBadge, selectedTableSession, tableSessionOptions } from './vtt-session-context.js';
import { VS } from './vtt-state.js';
import { showNotif } from '../../shared/notifications.js';
import { closeBandPanel, showBandPanel } from './vtt-band-panel.js';

const notebook = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 4h12a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z"/><path d="M8 2v4m8-4v4M8 11l2 2 5-5m-7 9h8"/></svg>';
const lock = '<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/></svg>';

export function mountTablePreparation(band, placeParty) {
  const aid = STATE.adventure?.id, uid = STATE.user?.uid;
  const host = band.querySelector('.vtt-prep');
  if (!host || !STATE.isAdmin || !aid || !uid) return;
  const scope = prepScope(aid, uid);
  const anchor = document.createElement('button');
  anchor.id = 'vtt-preparation';
  anchor.type = 'button';
  anchor.title = 'Préparation de séance · Notes privées du MJ';
  anchor.setAttribute('aria-label', anchor.title);
  anchor.setAttribute('aria-controls', 'vtt-band-panel');
  anchor.setAttribute('aria-expanded', 'false');
  anchor.innerHTML = notebook + '<span>Prépa</span>';
  host.appendChild(anchor);

  const active = () => STATE.isAdmin && STATE.adventure?.id === aid && STATE.user?.uid === uid
    && STATE.currentPage === 'vtt' && band.isConnected;
  const badge = band.querySelector('#vtt-session-group');
  refreshTableSessionBadge();
  // Les deux documents de l'accueil peuvent arriver après le montage du
  // bandeau si le MJ entre directement par le lien de la table.
  document.addEventListener('app:table-planning-changed',refreshTableSessionBadge);
  document.addEventListener('app:page-changed',() => {
    document.removeEventListener('app:table-planning-changed',refreshTableSessionBadge);
  },{once:true});
  function open(event) {
    if (!active()) return;
    const stop = new AbortController();
    const panel = showBandPanel('preparation', event.currentTarget, 'Préparation MJ', `
      <div class="vtp-scope">
        <select aria-label="Préparation de séance"></select>
        <p data-scene></p>
      </div>
      <div class="vtp-cohort"></div>
      ${!VS.session?.live && VS.session?.statsSessionKey ? '<button type="button" class="vtp-review">Revoir le dernier bilan</button>' : ''}
      <label class="vtp-heading" for="vtp-note">Note privée</label>
      <textarea id="vtp-note" maxlength="4000" rows="5" placeholder="Indices, pistes, rappels en cours de jeu…"></textarea>
      <div class="vtp-heading">À vérifier <span data-count></span></div>
      <div class="vtp-list" role="group" aria-label="Tâches de la séance"></div>
      <form class="vtp-add">
        <input aria-label="Nouvelle tâche" maxlength="100" placeholder="Ajouter une tâche…" autocomplete="off" required>
        <button type="submit" disabled>Ajouter</button>
      </form>
      <footer>${lock}<span role="status">Privé · Sur cet appareil uniquement</span></footer>`, () => stop.abort());
    if (!panel) return;
    panel.querySelector('.vtp-review')?.addEventListener('click', async () => {
      const { statsSessionKey, sessionContext } = VS.session;
      closeBandPanel();
      try {
        const { showSessionReview } = await import('./vtt-session-review.js');
        if (active()) showSessionReview(aid, statsSessionKey, sessionContext);
      } catch (error) {
        console.warn('[bilan] chargement', error);
        showNotif('Bilan indisponible.', 'error');
      }
    });

    const menu = prepMenu(scope);
    const options = tableSessionOptions();
    const selected = selectedTableSession(options);
    let choices, all;
    const select = panel.querySelector('select');
    const scene = panel.querySelector('[data-scene]');
    const note = panel.querySelector('textarea');
    const list = panel.querySelector('.vtp-list');
    const form = panel.querySelector('form');
    const input = form.querySelector('input');
    const submit = form.querySelector('button');
    const status = panel.querySelector('[role=status]');
    let choice;
    let item;
    const label = c => c.key === 'prep:general' ? c.name : c.name + ' · ' + (c.when || 'Sans date');
    const option = c => `<option value="${_esc(c.key)}">${_esc(label(c))}</option>`;
    function fillChoices(available, key) {
      choices = [...new Map([...menu.choices, ...available].map(item => [item.key, item])).values()];
      const saved = menu.saved.filter(item => !choices.some(c => c.key === item.key));
      all = [...choices, ...saved];
      // Garder le carnet en cours si le créneau est reporté pendant la saisie.
      if (choice && !all.some(c => c.key === choice.key)) { saved.push(choice); all.push(choice); }
      choice = all.find(c => c.key === key) || menu.current;
      select.innerHTML = choices.map(option).join('') + (saved.length
        ? `<optgroup label="Autres préparations sur cet appareil">${saved.map(option).join('')}</optgroup>` : '');
      select.value = choice.key;
      select.title = label(choice);
    }
    fillChoices(options,selected?.key || (event.currentTarget === badge ? 'prep:general' : menu.current.key));

    function feedback(message, error = false) {
      status.textContent = message;
      status.toggleAttribute('data-error', error);
    }

    function tasks() {
      const count = item.tasks.filter(t => t.done).length;
      panel.querySelector('[data-count]').textContent = count + ' / ' + item.tasks.length;
      // Une coche ne remonte pas la liste et ne retire pas le focus clavier.
      const rows = [...list.children];
      if (rows.length === item.tasks.length && rows.every((row, i) => row.textContent === item.tasks[i].text)) {
        rows.forEach((row, i) => { row.firstElementChild.checked = item.tasks[i].done; });
        return;
      }
      list.innerHTML = item.tasks.map((t, i) => `<label><input type="checkbox" data-index="${i}"${t.done ? ' checked' : ''}><span>${_esc(t.text)}</span></label>`).join('');
    }

    const cohort = panel.querySelector('.vtp-cohort');
    function renderCohort() {
      const current = selectedTableSession();
      const target = tableSessionOptions().find(c => c.key === choice.key);
      const bound = current?.key === choice.key && !!current.link;
      const note = VS.session?.live
        ? 'En direct · ' + (current?.link?.group || 'Séance libre')
        : bound ? 'Statistiques · ' + current.link.mission
          : current?.link ? 'Au démarrage · ' + current.link.group : 'Séance libre · Sans groupe';
      const party = target ? currentTableParty(target) : null;
      const states = { here:'Sur la scène', hidden:'Pion masqué', absent:'Absent', missing:'À placer' };
      cohort.innerHTML = `<p>${_esc(note)}</p>
        ${!bound && !VS.session?.live && target?.group?.missionId ? '<button type="button" data-choose>Utiliser ce groupe</button>' : ''}
        ${!VS.session?.live && current?.link && choice.key === 'prep:general' ? '<button type="button" data-choose>Passer en séance libre</button>' : ''}
        ${!choices.some(c => c.group) ? '<button type="button" data-navigate="dashboard" data-nav-sub="preparation">Choisir depuis l’accueil</button>' : ''}
        ${party?.rows.length ? `<div class="vtp-heading">${_esc(VS.activePage?.name || 'Sur la scène')} <span>${party.ready} / ${party.expected}</span></div>
          <div class="vtp-members">${party.rows.map(row => `<div data-presence="${row.status}"><b>${_esc(row.name)}</b><span>${_esc(states[row.status] || row.reason)}</span></div>`).join('')}</div>
          ${party.missing.length && VS.activePage && (!VS.session?.live || bound)
            ? `<button type="button" data-bring>Placer les pions manquants (${party.missing.length})</button>` : ''}` : ''}`;
    }
    cohort.addEventListener('click', async event => {
      if (!active()) return;
      if (event.target.closest('[data-choose]') && !VS.session?.live) {
        chooseTablePrep(scope, choice);
        refreshTableSessionBadge();
        renderCohort();
      }
      if (!event.target.closest('[data-bring]')) return;
      const target = tableSessionOptions().find(c => c.key === choice.key);
      if (!target || (VS.session?.live && selectedTableSession()?.key !== choice.key)) return renderCohort();
      const party = currentTableParty(target);
      if (!party.missing.length) return renderCohort();
      closeBandPanel();
      try { await placeParty(party.missing); }
      catch { showNotif('Placement indisponible. Réessaie depuis Placer.', 'warning'); }
    });
    function display() {
      item = readPrep(scope, choice.key);
      select.title = label(choice);
      renderCohort();
      scene.textContent = item.scene?.name ? 'Scène de départ · ' + item.scene.name : '';
      note.value = item.note;
      note.scrollTop = list.scrollTop = 0;
      input.value = '';
      submit.disabled = true;
      tasks();
    }
    display();

    function save(change) {
      if (!active()) { closeBandPanel(); return false; }
      const result = updatePrep(scope, choice, change);
      item = result.item;
      if (result.stale) feedback('La liste a changé dans un autre onglet.', true);
      else if (!result.ok) feedback('Non enregistré · Stockage local indisponible', true);
      else feedback('Privé · Enregistré sur cet appareil');
      return result.ok;
    }

    select.addEventListener('change', () => {
      const next = all.find(c => c.key === select.value);
      if (!next || !active()) return;
      choice = next;
      rememberPrep(scope, choice);
      if (!VS.session?.live) {
        chooseTablePrep(scope, choice);
        refreshTableSessionBadge();
      }
      display();
      feedback('Privé · Sur cet appareil uniquement');
    });
    note.addEventListener('input', () => save({ type:'note', text:note.value }));
    list.addEventListener('change', event => {
      const index = Number(event.target.dataset.index);
      const task = item.tasks[index];
      if (!task) return;
      save({ type:'task', index, text:task.text, done:event.target.checked });
      tasks();
    });
    input.addEventListener('input', () => { submit.disabled = !input.value.trim(); });
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!input.value.trim() || !save({ type:'add', text:input.value })) return;
      tasks();
      input.value = '';
      submit.disabled = true;
      list.scrollTop = list.scrollHeight;
      input.focus({ preventScroll:true });
    });

    const opts = { signal:stop.signal };
    document.addEventListener('app:availability-changed',renderCohort,opts);
    document.addEventListener('app:table-planning-changed',() => {
      if (!active()) return;
      fillChoices(tableSessionOptions(),choice.key);
      renderCohort();
    },opts);
    document.addEventListener('app:adventure-changed', () => closeBandPanel(), opts);
    window.addEventListener('storage', event => {
      if (!active()) return closeBandPanel();
      if (event.key !== scope + choice.key) return;
      const next = readPrep(scope, choice.key);
      if (note.value === item.note && next.note !== item.note) note.value = next.note;
      scene.textContent = next.scene?.name ? 'Scène de départ · ' + next.scene.name : '';
      item = next;
      tasks();
      feedback('Mise à jour depuis un autre onglet');
    }, opts);
  }
  anchor.addEventListener('click', open);
  badge?.addEventListener('click', open);
}
