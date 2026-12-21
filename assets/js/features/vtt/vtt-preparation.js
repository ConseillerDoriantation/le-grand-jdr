// Carnet de séance du MJ, hors du cycle de rendu des pions et du réseau.
import { STATE } from '../../core/state.js';
import { _esc } from '../../shared/html.js';
import { prepMenu, prepScope, readPrep, rememberPrep, updatePrep } from '../../shared/campaign-prep.js';
import { closeBandPanel, showBandPanel } from './vtt-band-panel.js';

const notebook = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 4h12a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z"/><path d="M8 2v4m8-4v4M8 11l2 2 5-5m-7 9h8"/></svg>';
const lock = '<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/></svg>';

export function mountTablePreparation(band) {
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
  anchor.addEventListener('click', () => {
    if (!active()) return;
    const stop = new AbortController();
    const panel = showBandPanel('preparation', anchor, 'Préparation MJ', `
      <div class="vtp-scope">
        <select aria-label="Préparation de séance"></select>
        <p data-scene></p>
      </div>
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

    const menu = prepMenu(scope);
    const all = [...menu.choices, ...menu.saved];
    const select = panel.querySelector('select');
    const scene = panel.querySelector('[data-scene]');
    const note = panel.querySelector('textarea');
    const list = panel.querySelector('.vtp-list');
    const form = panel.querySelector('form');
    const input = form.querySelector('input');
    const submit = form.querySelector('button');
    const status = panel.querySelector('[role=status]');
    let choice = menu.current;
    let item;
    const label = c => c.key === 'prep:general' ? c.name : c.name + ' · ' + (c.when || 'Sans date');
    const option = c => `<option value="${_esc(c.key)}">${_esc(label(c))}</option>`;
    select.innerHTML = menu.choices.map(option).join('') + (menu.saved.length
      ? `<optgroup label="Autres préparations sur cet appareil">${menu.saved.map(option).join('')}</optgroup>` : '');
    select.value = choice.key;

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

    function display() {
      item = readPrep(scope, choice.key);
      select.title = label(choice);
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
  });
}
