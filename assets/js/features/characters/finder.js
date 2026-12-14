// Recherche locale : les résultats proviennent de la fiche déjà affichée.
// Les identifiants d'objets sont ceux des piles de l'inventaire, pas leurs noms.
import { _esc, _norm } from '../../shared/html.js';

const sections = [
  ['apercu', 'Aperçu', 'layers', 'préparation équipement personnage'],
  ['combat', 'Combat', 'sword', 'équipement arme armure défense maîtrise style'],
  ['capacites', 'Capacités', 'star', 'résistances compétences langues'],
  ['sorts', 'Sorts', 'sparkles', 'grimoire deck magie'],
  ['inv', 'Inventaire', 'bag', 'sac ceinture équipement'],
  ['compte', 'Bourse', 'coin', 'compte historique or dépenses'],
  ['journal', 'Journal', 'book', 'notes quêtes relations'],
  ['profil', 'Profil', 'user-circle', 'présentation histoire'],
];
const icons = Object.fromEntries(sections.map(([id,, icon]) => [id, icon]));
const plain = value => String(value || '').replace(/<[^>]*>|&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();

export function sheetChoices(c, items) {
  const choices = [];
  function add(tab, title, type, extra, target = {}) {
    if (!title) return;
    const label = String(title);
    choices.push({ tab, title:label, type, ...target, name:_norm(label), terms:_norm([label, type, plain(extra)].join(' ')) });
  }
  for (const [tab, name,, words] of sections) add(tab, name, 'Rubrique', words);
  add('xp', 'Niveau et expérience', 'Identité', 'xp progression');
  add('stats', 'Caractéristiques', 'Détails', 'ajuster points stats force dextérité intelligence constitution sagesse charisme');
  (c.deck_sorts || []).forEach((spell, idx) => {
    if (spell) add('sorts', spell.nom || 'Sort sans nom', spell.actif ? 'Sort préparé' : 'Sort', spell.description, { idx });
  });
  (c.capacites || []).forEach((cap, idx) => {
    if (cap) add('capacites', cap.nom || 'Capacité', 'Capacité', cap.desc, { idx });
  });
  items.forEach(({ group, key, label }) => add('inv', group.item.nom || 'Objet',
    label + (group.qte > 1 ? ' · ×' + group.qte : ''), group.item.type, { key }));
  (c.notesList || []).forEach((note, idx) => {
    if (note) add('journal', note.titre || 'Note sans titre', 'Note', note.contenu, { idx, sub:'notes' });
  });
  (c.quetes || []).forEach((quest, idx) => {
    if (quest) add('journal', quest.nom || quest.titre || 'Quête sans nom', quest.valide ? 'Quête terminée' : 'Quête en cours', quest.description, { idx, sub:'quetes' });
  });
  return choices;
}

export function sheetMatches(choices, query) {
  const q = _norm(query);
  if (!q) return choices.filter(row => row.idx == null && !row.key);
  const words = q.split(/\s+/);
  const rank = ({name}) => name === q ? 0 : name.startsWith(q) ? 1 : name.includes(q) ? 2 : 3;
  return choices.filter(row => words.every(w => row.terms.includes(w))).sort((a,b) => rank(a) - rank(b));
}

function icon(id) {
  return `<svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-${id}"/></svg>`;
}

export function openSheetFinder(c, items, select) {
  const host = document.getElementById('char-sheet-area');
  if (!host || host.querySelector('.cfind')) return;
  const choices = sheetChoices(c, items);
  const dialog = document.createElement('dialog');
  dialog.className = 'cfind';
  dialog.setAttribute('aria-label', 'Chercher dans la fiche de ' + (c.nom || 'ce personnage'));
  dialog.innerHTML = `<header>${icon('search')}
    <input type="text" role="combobox" aria-controls="cs-find-options" aria-expanded="true" aria-autocomplete="list"
      aria-label="Chercher dans la fiche" autocomplete="off" data-no-persist-view data-no-dirty-guard
      placeholder="Sort, objet, capacité, quête, note…">
    <button type="button" aria-label="Fermer">×</button></header>
    <div class="cfind-info"><strong>${_esc(c.nom || 'Sans nom')}</strong><span role="status"></span></div>
    <div id="cs-find-options" role="listbox" aria-label="Résultats"></div>
    <footer><kbd>↑</kbd><kbd>↓</kbd> Parcourir <kbd>Entrée</kbd> Ouvrir <kbd>Échap</kbd> Fermer</footer>`;
  const input = dialog.querySelector('input');
  const list = dialog.querySelector('[role=listbox]');
  const status = dialog.querySelector('[role=status]');
  let rows = [];
  let active = 0;
  function highlight(index) {
    list.children[active]?.setAttribute('aria-selected', 'false');
    active = index;
    const option = list.children[active];
    if (!option) { input.removeAttribute('aria-activedescendant'); return; }
    option.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', option.id);
    option.scrollIntoView({ block:'nearest' });
  }
  function refresh() {
    rows = sheetMatches(choices, input.value);
    status.textContent = !input.value.trim() ? 'Accès direct' : rows.length + ' résultat' + (rows.length > 1 ? 's' : '');
    list.innerHTML = rows.map(({tab, title, type}, index) =>
      `<div id="cfind-${index}" role="option" aria-selected="false" data-index="${index}">
        ${icon(icons[tab] || (tab === 'xp' ? 'chart' : 'cog'))}<span>${_esc(title)}</span><small>${_esc(type)}</small>
      </div>`).join('');
    if (!rows.length) list.innerHTML = '<p>Aucun résultat sur cette fiche. Essaie un autre mot.</p>';
    list.scrollTop = 0;
    highlight(rows.length ? 0 : -1);
  }
  function go(index) {
    const row = rows[index];
    if (!row || !dialog.open) return;
    dialog.close();
    select(row);
  }
  list.addEventListener('click', event => go(event.target.closest('[data-index]')?.dataset.index));
  dialog.addEventListener('click', e => {
    if (e.target.closest('button')) dialog.close();
    if (e.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close();
  });
  input.addEventListener('input', refresh);
  dialog.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.isComposing || e.target !== input || !rows.length) return;
    if (e.key === 'Enter') { e.preventDefault(); go(active); }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      highlight((active + (e.key === 'ArrowUp' ? -1 : 1) + rows.length) % rows.length);
    }
  });
  dialog.addEventListener('close', () => dialog.remove(), { once:true });
  host.append(dialog);
  dialog.showModal();
  refresh();
  input.focus({ preventScroll:true });
}
