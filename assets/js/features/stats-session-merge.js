import { _esc, _norm, plural } from '../shared/html.js';
import { closeModalDirect, openModal } from '../shared/modal.js';
import { sessionMergePreview } from '../shared/stats-session-groups.js';

const label = s => [s.groupLabel, s.dateLabel, s.missionLabel].filter(Boolean).join(' · ');

// Les lignes ne sont jamais reconstruites à la saisie ou à la sélection :
// conserver la recherche, la position et le focus dans les grandes campagnes.
export function openSessionMerge(sessions, { save, initial, manualMvp }) {
  const rows = sessions.map(s => {
    const when = s.dateLabel + (!s.startedAt ? ' · Hors séance' : '')
      + (s.parts?.length > 1 ? ` · ${s.parts.length} parties` : '');
    const search = _norm([when, label(s), s.date, s.key, ...s.rows.map(r => r.name)].join(' '));
    return `<label class="st-merge-row" data-lookup="${_esc(search)}">
      <input type="checkbox" value="${_esc(s.key)}" ${s.key === initial ? 'checked' : ''}>
      <span><b>${_esc(when)}</b><span>${_esc([s.missionLabel,s.groupLabel].filter(Boolean).join(' · '))}</span>
      <small>${_esc(s.rows.map(r => r.name).join(', '))}</small></span>
      <strong>${plural(s.total.rolls,'jet')}</strong></label>`;
  }).join('');
  openModal('Fusionner des séances', `<div class="st-merge">
    <p>Choisis les parties d’une même séance. Les jets restent intacts. Dissocier rétablit chaque partie d’origine.</p>
    <input type="search" aria-label="Filtrer les séances" placeholder="Date, mission, groupe ou personnage…" autocomplete="off">
    <div class="st-merge-scroll">${rows}<p hidden>Aucune séance correspondante.</p></div>
    <div class="st-merge-result">
      <p role="status"></p>
      <label hidden>Conserver la date, la mission et le groupe de<select></select></label>
      <small hidden></small>
      <label class="st-merge-warning" hidden><input type="checkbox">Les groupes ou missions diffèrent. Je confirme le rattachement choisi pour le bilan commun.</label>
    </div>
    <footer><button type="button">Annuler</button>
      <button type="button" disabled>Fusionner</button></footer>
  </div>`, { subtitle:'Toute la campagne · personnages masqués inclus' });
  const root = document.querySelector('#modal-body .st-merge');
  const list = root.querySelector('.st-merge-scroll');
  const result = root.querySelector('.st-merge-result');
  const select = result.querySelector('select');
  const warning = result.querySelector('input');
  const [cancel, submit] = root.querySelectorAll('footer button');
  let preview, reference = '';
  function display() {
    const checked = new Set([...list.querySelectorAll('input:checked')].map(el => el.value));
    if (!checked.has(reference)) reference = '';
    preview = sessionMergePreview(sessions.filter(s => checked.has(s.key)), reference);
    const { keys, players, conflict, rolls, damage, healing } = preview;
    const enough = keys.length >= 2;
    result.querySelector('p').textContent = enough
      ? `${keys.length} séances → 1 · ${plural(players.length,'personnage')} · ${plural(rolls,'jet')} · ${damage} dégâts · ${healing} soins`
      : keys.length ? '1 séance sélectionnée. Choisis au moins une autre partie.' : 'Sélectionne au moins deux séances.';
    select.parentElement.hidden = !enough;
    select.innerHTML = sessions.filter(s => checked.has(s.key)).map(s =>
      `<option value="${_esc(s.key)}" ${s.key === preview.reference.key ? 'selected' : ''}>${_esc(label(s))}</option>`).join('');
    const detail = result.querySelector('small');
    detail.hidden = !enough;
    detail.textContent = players.join(', ') + (keys.some(key => manualMvp[key])
      ? ' · Seul le MVP manuel de la séance de référence est conservé dans ce bilan.' : '');
    warning.checked = false;
    warning.parentElement.hidden = !conflict;
    submit.disabled = !enough || conflict;
    submit.textContent = enough ? `Fusionner les ${keys.length} séances` : 'Fusionner';
  }
  root.querySelector('input[type="search"]').addEventListener('input', event => {
    const terms = _norm(event.target.value).trim().split(/\s+/);
    for (const row of list.querySelectorAll('label')) row.hidden = !terms.every(term => row.dataset.lookup.includes(term));
    list.querySelector('p').hidden = !!list.querySelector('label:not([hidden])');
    list.scrollTop = 0;
  });
  list.addEventListener('change', display);
  select.addEventListener('change', () => { reference = select.value; display(); });
  warning.addEventListener('change', () => { submit.disabled = !warning.checked; });
  cancel.addEventListener('click', () => closeModalDirect());
  submit.addEventListener('click', async () => {
    if (submit.disabled || preview.keys.length < 2 || (preview.conflict && !warning.checked)) return;
    const controls = root.querySelectorAll('input,select,button');
    controls.forEach(el => { el.disabled = true; });
    try {
      if (await save(preview.keys) && root.isConnected) closeModalDirect();
    } finally {
      controls.forEach(el => { el.disabled = false; });
    }
  });
  display();
}
