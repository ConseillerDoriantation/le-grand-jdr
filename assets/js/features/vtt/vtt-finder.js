// Recherche de régie. « Table » interroge uniquement les données déjà présentes.
// L'ouverture d'un répertoire explicite est la seule demande de chargement.
import { _esc, _norm, _searchIncludes } from '../../shared/html.js';

const scopes = {
  table: ['Table', 'Personnage, joueur ou scène…'],
  scene: ['Scènes', 'Nom de scène ou dossier…'],
  npc: ['PNJ', 'Nom, lieu ou métier…'],
  beast: ['Bestiaire', 'Créature ou famille…'],
  map: ['Cartes', 'Nom de carte…'],
};

export function rankTableMatches(entries, query) {
  const q = _norm(query);
  if (!q) return entries;
  const terms = q.split(/\s+/);
  const scored = [];
  for (const entry of entries) {
    const title = _norm(entry.title);
    const combined = [title, entry.keywords, entry.meta].filter(Boolean).join(' ');
    if (!terms.every(term => _searchIncludes(combined,term))) continue;
    const rank = title === q ? 0 : title.startsWith(q) ? 1 : title.includes(q) ? 2 : 3;
    scored.push({rank,entry});
  }
  return scored.sort((a,b) => a.rank - b.rank).map(match => match.entry);
}

const sameEntry = (a,b) => a?.kind === b?.kind && a?.id === b?.id;
const step = 30;
const isShortcut = item => item.kind === 'improv' || item.kind === 'new-scene';
const sameRow = (a,b) => sameEntry(a,b) && a.title === b.title && a.meta === b.meta
  && a.image === b.image && a.badge === b.badge;

export function openTableFinder(root, {collect, requestNpc, requestPlayers, loadScope, pick, dismiss}) {
  const restore = document.activeElement;
  const overlay = document.createElement('div');
  overlay.id = 'vtt-finder';
  overlay.className = 'vtt-finder';
  overlay.innerHTML = `<div class="vtt-finder-scrim"></div>
    <section role="dialog" aria-modal="true" aria-label="Recherche sur la table">
      <header>
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/></svg>
        <input id="vtt-finder-input" type="search" aria-label="Rechercher" autocomplete="off"
          role="combobox" aria-controls="vtt-finder-list" aria-expanded="true" aria-autocomplete="list">
        <button type="button" class="vtt-finder-close" aria-label="Fermer"><kbd>Échap</kbd>×</button>
      </header>
      <nav aria-label="Où chercher">${Object.entries(scopes).map(([id,[label]]) =>
        `<button type="button" data-scope="${id}">${label}</button>`).join('')}</nav>
      <div id="vtt-finder-list" role="listbox" aria-label="Résultats"></div>
      <footer><span aria-live="polite"></span><small><kbd>↑</kbd><kbd>↓</kbd> Naviguer</small><small class="vtt-find-help"></small></footer>
    </section>`;
  root.appendChild(overlay);
  const input = overlay.querySelector('input');
  const list = overlay.querySelector('#vtt-finder-list');
  const nav = overlay.querySelector('nav');
  const count = overlay.querySelector('footer span');
  const help = overlay.querySelector('.vtt-find-help');
  let scope = 'table', items = [], current = 0, visible = 0, pending = false;
  let npcLimit = step, morePeople = false;
  let revision = 0, searchTimer, lastNote;
  function cancelSearch() {
    clearTimeout(searchTimer);
    searchTimer = null;
  }

  function mark(index, bringIntoView = true) {
    list.querySelector('[aria-selected="true"]')?.setAttribute('aria-selected','false');
    current = index;
    if (index >= visible) more(index + 1);
    const el = list.children[index];
    if (!items[index] || !el) {
      help.textContent = '';
      return input.removeAttribute('aria-activedescendant');
    }
    input.setAttribute('aria-activedescendant', el.id);
    el.setAttribute('aria-selected','true');
    const chosen = items[index];
    help.innerHTML = chosen.kind === 'scene'
      ? '<kbd>Maj</kbd> + <kbd>↵</kbd> Envoyer les joueurs'
      : `<kbd>↵</kbd> ${_esc(chosen.badge || 'Ouvrir')}`;
    if (bringIntoView) el.scrollIntoView({block:'nearest'});
  }

  function more(target = visible + step) {
    const end = Math.min(items.length, Math.max(visible + step, target));
    if (visible >= end) return;
    list.insertAdjacentHTML('beforeend', items.slice(visible,end).map((item,i) => {
      const row = i + visible;
      const image = item.image ? `<img loading="lazy" decoding="async" src="${_esc(item.image)}" alt="">` : '';
      const add = isShortcut(item);
      return `<button${add ? ' class="vtt-find-create"' : ''} type="button" tabindex="-1" id="vtt-result-${row}" data-row="${row}" data-kind="${item.kind}"
        role="option" aria-selected="false" aria-posinset="${row+1}" aria-setsize="${items.length}">
        <i aria-hidden="true">${add ? '+' : _esc(item.title[0] || '·')}${image}</i><span><b>${_esc(item.title)}</b><small>${_esc(item.meta || '')}</small></span>
        <em>${_esc(item.badge)}</em>
      </button>`;
    }).join(''));
    visible = end;
  }

  function refresh(reset = false) {
    if (!overlay.isConnected) return;
    const q = input.value.trim();
    const previous = !reset && items[current];
    const y = reset ? 0 : list.scrollTop;
    if (reset) npcLimit = step;
    const directory = scope !== 'npc' ? null : searchTimer ? {pending:true} : requestNpc(q, npcLimit);
    morePeople = !!directory?.more && !directory.pending;
    const players = scope === 'table' && q ? requestPlayers?.() : null;
    const loading = pending || !!directory?.pending || players === 'loading';
    const candidates = collect(scope, q);
    const matches = rankTableMatches(candidates, q);
    const note = players === 'unavailable' ? 'Personnages indisponibles. Réessaie dans Placer.'
      : loading ? 'Recherche en cours…' : scope === 'table'
      ? 'Aucun résultat sur la table. Choisis un catalogue ci-dessus.' : 'Aucun résultat dans ce catalogue.';
    const found = matches.length;
    const total = players === 'unavailable' ? 'Résultats partiels'
      : loading ? 'Chargement…' : `${found}${morePeople ? '+' : ''} résultat${found > 1 ? 's' : ''}`;
    if (count.textContent !== total) count.textContent = total;
    if (q && !loading) {
      if (scope === 'table' || scope === 'npc') matches.push({kind:'improv',id:q,title:`Improviser « ${q} »`,meta:'Figurant sur la scène',badge:'Préparer'});
      if (scope === 'table' || scope === 'scene') matches.push({kind:'new-scene',id:q,title:`Nouvelle scène « ${q} »`,meta:'Choisir une carte',badge:'Créer'});
    }
    // Un déplacement, le tour ou les PV ne doivent pas reconstruire les portraits.
    // Le dernier lot arrivé peut déjà être visible via le flux de la scène.
    if (!reset && lastNote === (found ? '' : note) && matches.length === items.length &&
        matches.every((entry,index) => sameRow(entry,items[index]))) {
      if (morePeople) requestAnimationFrame(extend);
      return;
    }
    lastNote = found ? '' : note;
    items = matches;
    let selected = previous ? items.findIndex(item => sameEntry(previous,item)) : -1;
    if (found && (selected < 0 || isShortcut(items[selected]))) selected = 0;
    const until = reset ? step : Math.max(visible,selected+1);
    visible = 0;
    list.replaceChildren();
    more(until);
    if (!found) {
      list.insertAdjacentHTML('beforeend',`<p>${_esc(note)}</p>`);
    }
    mark(selected, false);
    list.scrollTop = y;
    if (morePeople || visible < items.length) requestAnimationFrame(extend);
  }

  function extend() {
    if (!overlay.isConnected || list.scrollTop + list.clientHeight < list.scrollHeight - 80) return;
    if (visible < items.length) more();
    else if (morePeople) {
      npcLimit += step;
      refresh();
    }
  }

  async function choose(nextScope) {
    cancelSearch();
    const id = ++revision;
    scope = nextScope;
    for (const btn of nav.children) btn.setAttribute('aria-pressed',String(btn.dataset.scope === scope));
    input.placeholder = scopes[scope][1];
    input.focus({preventScroll:true});
    const loading = loadScope(scope);
    pending = !!loading;
    refresh(true);
    if (!loading) return;
    const ok = await loading;
    if (revision !== id || !overlay.isConnected) return;
    pending = false;
    refresh();
    if (ok === false) count.textContent = 'Catalogue indisponible';
  }

  input.addEventListener('input', () => {
    cancelSearch();
    if (scope === 'npc') {
      // Répondre tout de suite avec les pions connus, et ne chercher les autres
      // qu'après la dernière frappe. Ne rien demander si la fenêtre se ferme.
      searchTimer = setTimeout(() => { searchTimer = null; refresh(); }, 160);
    }
    refresh(true);
  });
  nav.addEventListener('click', event => {
    const target = event.target.closest('[data-scope]');
    if (target) choose(target.dataset.scope);
  });
  list.addEventListener('error', event => {
    if (event.target.matches?.('img')) event.target.remove();
  }, true);
  list.addEventListener('scroll', () => {
    if (list.scrollTop + list.clientHeight > list.scrollHeight - 80) extend();
  }, {passive:true});

  overlay.addEventListener('keydown', event => {
    if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      return dismiss();
    }
    if (event.key === 'Tab') {
      const choices = [input,overlay.querySelector('.vtt-finder-close'),...nav.children];
      const index = choices.indexOf(document.activeElement);
      choices[(index+(event.shiftKey ? -1 : 1)+choices.length)%choices.length].focus({preventScroll:true});
      event.preventDefault();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      input.focus({preventScroll:true});
      if (items.length) mark(current < 0 ? (event.key === 'ArrowDown' ? 0 : items.length-1)
        : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length);
    } else if (event.key === 'Enter' && event.target === input && !event.repeat) {
      event.preventDefault();
      if (items[current]) pick(items[current],event);
    }
  });

  list.addEventListener('click', event => {
    const row = event.target.closest('[data-row]');
    if (row && items[row.dataset.row]) pick(items[row.dataset.row],event);
  });
  overlay.querySelector('.vtt-finder-close').onclick = () => dismiss();
  overlay.querySelector('.vtt-finder-scrim').onclick = () => dismiss();
  choose('table');
  return {
    refresh,
    close(restoreFocus = true) {
      cancelSearch();
      overlay.remove();
      if (restoreFocus && restore?.isConnected) restore.focus({preventScroll:true});
    },
  };
}
