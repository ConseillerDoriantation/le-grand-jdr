// Palette d’actions : vue locale. Le calcul des options et la résolution du jet
// restent dans vtt.js, quel que soit l’ordre de sélection (cible ou action).
import { _esc, _norm } from '../../shared/html.js';
import { actionTurnField } from './vtt-turn-flags.js';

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

export function actionRange(action, expanded = false) {
  if (action.targetSelf) return 'Sur soi';
  const cells = action.portee ?? 1;
  const reach = expanded ? `${cells} case${cells > 1 ? 's' : ''}` : `${cells} c.`;
  if (action.zoneW || action.zoneH) {
    const zones = action.nbCibles > 1 ? `${action.nbCibles} zones` : 'Zone';
    return `${zones} ${action.zoneW || action.zoneH}×${action.zoneH || action.zoneW} · ${reach}`;
  }
  if (action.nbCibles > 1) return `${action.nbCibles} cibles · ${reach}`;
  return reach;
}

// La source mécanique reste l’option calculée ; un libellé personnalisé ne change
// jamais la nature du jet. Une arme infusée reste reconnaissable à son symbole.
export function actionGlyph(option) {
  if (option._itemAction) return 'bag';
  if (option.isHeal || option.isRegen) return 'heart';
  if (option.isDeplacement) return 'wind';
  if (option.isCaSort || option.isProtection) return 'shield';
  if (option.sortIdx == null && /^weapon/.test(option.id)) {
    return /\b(arc|arbalete)\b/.test(_norm(option.label || '')) ? 'bow' : 'sword';
  }
  const element = _norm(option.damageTypeId || option.runeElement || '');
  if (['glace','froid','givre','ice'].includes(element)) return 'snowflake';
  if (['lumiere','light'].includes(element)) return 'sun';
  if (['feu','fire'].includes(element)) return 'flame';
  if (['air','vent'].includes(element)) return 'wind';
  if (['foudre','electricite'].includes(element)) return 'bolt';
  return option.sortIdx == null ? 'sword' : 'sparkles';
}

export function actionFilters(groups, { deckCount, spellCount, locked, compact }) {
  const hasScope = spellCount > deckCount;
  const count = groups.reduce((n, group) => n + (group.allCount ?? group.count), 0);
  if (compact && count < 6 && (!hasScope || locked)) return '';
  const categories = groups.length > 1 ? `<select class="vtt-action-group" aria-label="Catégorie d’actions">
    <option value="" data-label="Catégories">Catégories</option>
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

const KINDS = { '':'Tout', action:'Action', bonus:'Action bonus', reaction:'Réaction' };

// Un type dépensé reste consultable (les règles de lancement en décident).
export function actionKindFilters(turn) {
  const buttons = Object.entries(KINDS).map(([kind, label]) => {
    const spent = !!(kind && turn?.[actionTurnField(kind)]);
    const status = kind && turn ? (spent ? ' · utilisée' : ' · disponible') : '';
    return `<button type="button" data-filter-kind="${kind}" aria-pressed="${!kind}"
      class="${spent ? 'is-used' : ''}" aria-label="${label}${status}" title="${label}${status}">${label}</button>`;
  }).join('');
  return `<div class="vtt-action-budget${turn ? ' in-combat' : ''}" role="group" aria-label="Filtrer par type d’action">${buttons}</div>`;
}

export function bindKindFilters(root, initial, apply) {
  const buttons = [...root.querySelectorAll('[data-filter-kind]')];
  const choose = kind => {
    for (const b of buttons) b.setAttribute('aria-pressed', String(kind === b.dataset.filterKind));
  };
  const kind = buttons.some(b => b.dataset.filterKind === initial) ? initial : '';
  choose(kind);
  for (const b of buttons) b.addEventListener('click', () => {
    if (b.getAttribute('aria-pressed') === 'true') return;
    choose(b.dataset.filterKind);
    apply(b.dataset.filterKind);
  });
  return kind;
}

// La catégorie s'applique à la section ; le deck, le type et le nom à la ligne.
export function matchesAction(data, kind, query, all) {
  return (all || data.deckState !== 'out')
    && (!kind || kind === data.actionKind) && data.name.includes(query);
}

export function bindActionFilters(root, previous = {}, clearTarget = null) {
  const filterBar = root.querySelector('.vtt-action-filters');
  const search = filterBar?.querySelector('input');
  const group = filterBar?.querySelector('.vtt-action-group');
  const scope = filterBar?.querySelector('.vtt-action-scope');
  const list = root.querySelector('.vtt-aopt-list');
  const empty = list.querySelector('.vtt-aopt-empty');
  const escape = empty.querySelector('button');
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
        const visible = matchesAction(action.dataset, kind, query, all);
        action.hidden = !visible;
        if (visible) n++;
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
    list.classList.toggle('is-filtered', !!kind);
    empty.hidden = matches !== 0;
    if (!matches) {
      const filtered = !!(query || category);
      const label = kind ? KINDS[kind].toLowerCase() : 'action';
      const deck = !filtered && !kind && !all && scope && !scope.disabled;
      empty.querySelector('span').textContent = deck ? 'Aucun sort préparé ici. Essaie « Tous les sorts ».'
        : clearTarget && !filtered ? `Aucune ${label} pour cette cible.`
        : `Aucune ${label} ne correspond.`;
      escape.hidden = !(filtered || clearTarget || kind);
      escape.textContent = clearTarget && !filtered ? 'Voir sans cible' : 'Effacer les filtres';
    }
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
  let kind = bindKindFilters(root, previous.kind, next => {
    kind = next;
    filter();
  });
  if (search) search.value = previous.search || '';
  escape.addEventListener('click', () => {
    if (clearTarget && !search?.value.trim() && !group?.value) return clearTarget();
    if (search) search.value = '';
    if (group) group.value = '';
    const reset = root.querySelector('[data-filter-kind=""]');
    if (kind) reset.click();
    else filter();
    reset.focus({ preventScroll:true });
  });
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
    kind: root.querySelector('[data-filter-kind][aria-pressed="true"]')?.dataset.filterKind || '',
    category: root.querySelector('.vtt-action-group')?.value,
    all: root.querySelector('.vtt-action-scope')?.value === 'all',
    search: root.querySelector('.vtt-action-search input')?.value,
    scrollTop: root.querySelector('.vtt-aopt-list')?.scrollTop,
    panelScrollTop: root.scrollTop,
  };
}

// Coordonnées écran dans la seule partie jouable : le pupitre est déjà déduit.
// Favoriser le côté opposé au lanceur, puis la place au-dessus/au-dessous.
// Une cible au bord peut obliger à recouvrir le trajet, jamais à sortir du cadre.
export function actionPosition(width, height, w, h, [actor, target], anchor = width / 2) {
  const maxX = Math.max(8, width - w - 60);
  const maxY = Math.max(8, height - h - 8);
  const limit = (v, max) => Math.round(Math.max(8, Math.min(max, v)));
  let best, score = Infinity;
  function candidate(left, top, priority = 0) {
    const x = limit(left, maxX);
    const y = limit(top, maxY);
    const overlap = p => p && Math.abs(p.x - x - w / 2) < w / 2 + p.radius + 6
      && Math.abs(p.y - y - h / 2) < h / 2 + p.radius + 6;
    const dx = (target?.x ?? anchor) - x - w / 2;
    const dy = (target?.y ?? height) - y - (target ? h / 2 : h);
    const cost = Math.hypot(dx, dy) + priority +
      (width + height) * ((overlap(actor) ? 2 : 0) + (overlap(target) ? 5 : 0));
    if (cost < score) { best = { x, y }; score = cost; }
  }
  if (!target) candidate(anchor - w / 2, maxY);
  for (const token of [target, actor]) {
    if (!token) continue;
    const space = token.radius + (target ? 24 : 14);
    const y = target ? target.y - h / 2 : maxY;
    const x = (target?.x ?? anchor) - w / 2;
    const preferLeft = actor && target && actor.x > target.x;
    const fallback = token === actor && target ? w : 0;
    candidate(token.x + space, y, fallback + (preferLeft ? 16 : 0));
    candidate(token.x - w - space, y, fallback + (preferLeft ? 0 : 16));
    candidate(x, token.y + space + 6, fallback + (target ? w / 2 : 0));
    candidate(x, token.y - space - h, fallback + (target ? w / 2 : 0));
  }
  for (const x of [8, maxX]) for (const y of [maxY, 8]) candidate(x, y, w);
  return best;
}

// Table en paysage très peu haute : la liste et le pupitre se partagent
// la largeur. Garder la cible du côté libre, puis le lanceur si possible.
export function actionFlank(width, [actor,target]) {
  const leftEdge = 8 + 258;
  const rightEdge = width - 78 - 258;
  const priority = target || actor;
  if (!priority) return 'right';
  const roomLeft = priority.x - priority.radius - leftEdge;
  const roomRight = rightEdge - priority.x - priority.radius;
  if (roomLeft > 0 && roomRight > 0 && actor) {
    if (actor.x - actor.radius <= leftEdge) return 'right';
    if (actor.x + actor.radius >= rightEdge) return 'left';
  }
  return roomLeft > roomRight ? 'left' : 'right';
}

// Une colonne étroite convient encore aux quatre filtres. En dessous,
// privilégier la place sur l'axe vertical et faire défiler les choix.
export function actionFrame(width, height, w, h, [actor,target], anchor) {
  const size = { width:w, height:height - 16 };
  const full = actionPosition(width, height, w, h, [actor, target], anchor);
  const hits = (p, frame) => p && p.x + p.radius + 6 > frame.x && p.x - p.radius - 6 < frame.x + frame.width
    && p.y + p.radius + 6 > frame.y && p.y - p.radius - 6 < frame.y + h;
  const frame = { ...full, ...size, height:height - full.y - 8 };
  if (!target || (!hits(target,frame) && !hits(actor,frame))) return frame;

  const left = Math.min(target.x - target.radius, actor ? actor.x - actor.radius : Infinity) - 8;
  const right = Math.max(target.x + target.radius, actor ? actor.x + actor.radius : 0) + 8;
  const room = Math.floor(Math.max(left - 8, width - right - 60));
  if (room >= 236) {
    frame.width = Math.min(w,room);
    frame.x = Math.round(left - 8 > width - right - 60 ? left - frame.width : right);
    frame.y = Math.round(Math.max(8,Math.min(height - h - 8, target.y - h/2)));
    frame.height = height - frame.y - 8;
    return frame;
  }
  const top = Math.min(target.y - target.radius, actor ? actor.y - actor.radius : Infinity);
  const bottom = Math.max(target.y + target.radius, actor ? actor.y + actor.radius : 0);
  const below = height - bottom - 30;
  const above = top - 24;
  if (Math.max(above,below) < 140) return frame;
  frame.x = Math.round(Math.max(8,Math.min(width - w - 60,target.x - w/2)));
  frame.height = Math.floor(Math.max(above,below));
  frame.y = below >= above ? Math.ceil(bottom + 22) : Math.max(8,Math.floor(top - 16 - Math.min(h,above)));
  return frame;
}
