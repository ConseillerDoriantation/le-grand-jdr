// Palette d’actions : vue locale. Le calcul des options et la résolution du jet
// restent dans vtt.js, quel que soit l’ordre de sélection (cible ou action).
import { _esc, _norm } from '../../shared/html.js';

// En vue d’ensemble, la portée d’équipement correspond à la main capable
// d’aller le plus loin. Une fois l’action choisie, sa portée propre prévaut.
export function actionReach(actions) {
  const options = actions
    .map(option => ({ ...option, portee:Math.max(0,parseInt(option.portee) || 0) }))
    .filter(option => !option.targetSelf && option.portee > 0);
  const farthest = list => list.reduce((best, item) => !best || item.portee > best.portee ? item : best, null);
  const weapon = farthest(options.filter(option => !option._itemAction && option.sortIdx === undefined)) || options[0];
  const other = farthest(options);
  const extendedLabel = other?._itemAction ? 'Objets' : 'Sorts';
  return { options, weapon, weaponRange:weapon?.portee || 0, extendedRange:other?.portee || 0, extendedLabel };
}

export function actionRange(action) {
  if (action.targetSelf) return 'Sur soi';
  const reach = `${action.portee ?? 1} c.`;
  if (action.zoneW || action.zoneH) {
    return `Zone ${action.zoneW || action.zoneH}×${action.zoneH || action.zoneW} · ${reach}`;
  }
  if (action.nbCibles > 1) return `${action.nbCibles} cibles · ${reach}`;
  return reach;
}

export function actionFilters(groups, { deckCount, spellCount, locked }) {
  const hasScope = spellCount > deckCount;
  const count = groups.reduce((n, group) => n + (group.allCount ?? group.count), 0);
  const categories = groups.length > 1 ? `<select class="vtt-action-group" aria-label="Catégorie d’actions">
    <option value="" data-label="Tout">Tout</option>
    ${groups.map(g => `<option value="${_esc(g.id)}" data-label="${_esc(g.title)}">${_esc(g.title)}</option>`).join('')}
  </select>` : '';
  const scope = !hasScope ? '' : `<select class="vtt-action-scope" aria-label="Sorts disponibles"
    ${locked ? 'disabled title="En combat, seuls les sorts du deck sont disponibles."' : ''}>
    <option value="deck">Deck · ${deckCount}</option>
    <option value="all">Tous les sorts · ${spellCount}</option>
  </select>`;
  const search = count >= 6 ? `<label class="vtt-action-search" title="Rechercher une action (/)">
    <svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-search"/></svg>
    <input type="search" aria-label="Rechercher une action" placeholder="Filtrer" autocomplete="off">
  </label>` : '';
  if (!categories && !scope && !search) return '';
  return `<div class="vtt-action-filters">${categories}${scope}${search}</div>`;
}

export function bindActionFilters(root, previous = {}) {
  const filterBar = root.querySelector('.vtt-action-filters');
  const search = filterBar?.querySelector('input');
  const group = filterBar?.querySelector('.vtt-action-group');
  const scope = filterBar?.querySelector('.vtt-action-scope');
  const list = root.querySelector('.vtt-aopt-list');
  const empty = list.querySelector('.vtt-aopt-empty');
  const sections = [...list.querySelectorAll('.vtt-aopt-section')].map(section => ({
    section, actions: [...section.querySelectorAll('.vtt-aopt')],
    count: section.querySelector('.vtt-aopt-section-count'),
  }));
  function filter() {
    const category = group?.value || '';
    const all = scope?.value === 'all' && !scope.disabled;
    const query = _norm(search?.value || '').trim();
    let matches = 0;
    const counts = new Map();
    for (const { section, actions, count } of sections) {
      let n = 0;
      for (const action of actions) {
        const hidden = (!all && action.dataset.deckState === 'out') || !action.dataset.name.includes(query);
        action.hidden = hidden;
        if (!hidden) n++;
      }
      const id = section.dataset.tabId;
      counts.set(id, n);
      count.textContent = n;
      section.hidden = !n || !!(category && category !== id);
      if (!section.hidden) matches++;
    }
    counts.set('', [...counts.values()].reduce((sum, n) => sum + n, 0));
    if (group) for (const option of group.options) {
      option.textContent = `${option.dataset.label} · ${counts.get(option.value) || 0}`;
    }
    list.classList.toggle('is-single', matches === 1);
    empty.hidden = matches !== 0;
    if (!matches) empty.textContent = (!query && !all && !scope?.disabled && scope)
      ? 'Aucun sort préparé ici. Essaie « Tous les sorts ».' : 'Aucune action ne correspond.';
    list.scrollTop = root.scrollTop = 0;
  }
  // En paysage peu haut, c’est la palette entière qui défile sous son en-tête.
  // Montrer le détail sans déplacer la carte ni perdre le nom de l’action.
  list.addEventListener('toggle', e => {
    if (!e.target.open || !e.target.matches('details')) return;
    const row = e.target.closest('.vtt-pick');
    if (!row) return;
    const pane = list.scrollHeight > list.clientHeight ? list : root;
    const bounds = pane.getBoundingClientRect();
    const top = pane === list ? bounds.top : root.querySelector('header').getBoundingClientRect().bottom;
    const rect = row.getBoundingClientRect();
    const delta = Math.min(rect.top - top, Math.max(0, rect.bottom - bounds.bottom));
    if (delta) pane.scrollTop += delta;
  }, true);
  if (group && previous.category && [...group.options].some(o => o.value === previous.category)) group.value = previous.category;
  if (scope && !scope.disabled && previous.all) scope.value = 'all';
  if (search) search.value = previous.search || '';
  search?.addEventListener('input', filter);
  group?.addEventListener('change', filter);
  scope?.addEventListener('change', filter);
  filter();
  list.scrollTop = previous.scrollTop || 0;
  root.scrollTop = previous.panelScrollTop || 0;
  return search;
}

export function readActionFilters(root) {
  return {
    category: root.querySelector('.vtt-action-group')?.value,
    all: root.querySelector('.vtt-action-scope')?.value === 'all',
    search: root.querySelector('.vtt-action-search input')?.value,
    scrollTop: root.querySelector('.vtt-aopt-list')?.scrollTop,
    panelScrollTop: root.scrollTop,
  };
}

// Calcul à l'ouverture et au redimensionnement, jamais au survol ni au filtrage.
// La cible sert d'ancre. Depuis le pupitre, ouvrir au-dessus du bouton utilisé.
export function actionPosition(width, height, w, h, [actor, target], anchor = width / 2) {
  const maxX = Math.max(8, width - w - 60); // outils de la carte
  const maxY = Math.max(8, height - h - 8);  // hauteur déjà nette du pupitre
  let best, score = Infinity;
  function candidate(left, top) {
    const x = Math.round(Math.max(8, Math.min(maxX, left)));
    const y = Math.round(Math.max(8, Math.min(maxY, top)));
    const overlaps = p => p && Math.abs(p.x - x - w / 2) < w / 2 + p.radius + 6
      && Math.abs(p.y - y - h / 2) < h / 2 + p.radius + 6;
    const dx = (target?.x ?? anchor) - x - w / 2;
    const dy = (target?.y ?? height) - y - (target ? Math.min(h / 2, 92) : h);
    const cost = Math.hypot(dx, dy) + (width + height) * ((overlaps(actor) ? 1 : 0) + (overlaps(target) ? 2 : 0));
    if (cost < score) { best = { x, y }; score = cost; }
  }
  if (!target) candidate(anchor - w / 2, maxY);
  for (const token of [target, actor]) {
    if (!token) continue;
    const space = token.radius + 14;
    const y = target ? target.y - Math.min(h / 2, 92) : maxY;
    const x = (target?.x ?? anchor) - w / 2;
    candidate(token.x + space, y);
    candidate(token.x - w - space, y);
    candidate(x, token.y + space + 6);
    candidate(x, token.y - space - h);
  }
  for (const x of [8, maxX]) for (const y of [maxY, 8]) candidate(x, y);
  return best;
}
