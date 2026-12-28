import { _esc as esc, _searchIncludes } from '../../shared/html.js';
import { openModal, closeModalDirect } from '../../shared/modal.js';
import { showNotif } from '../../shared/notifications.js';
import { sceneParties } from './vtt-group-scenes.js';
import { selectedTableSession, tableSessionOptions } from './vtt-session-context.js';

export function openGroupVersions({ pages, page, liveId, activeId, current, create, open }) {
  const sourceId = page.sceneVersion?.sourceId || page.id;
  const source = pages[sourceId];
  const choices = tableSessionOptions();
  const parties = sceneParties(choices, selectedTableSession(choices)?.link, Object.values(pages), sourceId);
  const title = source ? source.name || 'Sans nom' : 'Modèle supprimé';
  openModal('Versions par groupe', `<div class="vtt-workbench vtt-versions">
    <div class="vb-line vb-source">
      <div><small>Modèle</small><strong>${esc(title)}</strong></div>
      ${source && sourceId !== activeId ? '<button type="button" data-version="source">Ouvrir le modèle</button>' : ''}
    </div>
    <p>${source ? 'Chaque groupe garde ses adversaires, ses portes, son brouillard et ses dessins. Les PJ et les PNJ liés ne sont pas copiés. Tu ouvres la version côté MJ, sans déplacer les joueurs.' : 'Les versions existantes restent jouables. Le modèle a été retiré.'}</p>
    ${parties.length > 4 ? '<input type="search" placeholder="Rechercher un groupe ou une mission…" aria-label="Groupe ou mission">' : ''}
    <div class="vb-rows"></div>
  </div>`, {subtitle:'Une carte de départ, des progressions séparées'});
  const root = document.querySelector('#modal-body > .vtt-versions');
  const list = root.querySelector('.vb-rows');
  const valid = () => current() && root.isConnected && document.querySelector('#modal-overlay.show .vtt-versions') === root;
  let busy = false;
  function rows(query = '') {
    const content = parties.map((item, index) => {
      if ((!source && !item.pageId) || (query && !_searchIncludes(item.group+' '+item.mission,query))) return '';
      const dest = pages[item.pageId];
      const here = dest && item.pageId === activeId;
      return `<div class="vb-line">
        <div><strong>${esc(item.group)}${item.current ? '<em>Groupe sélectionné</em>' : ''}</strong>
          <span>${esc(item.mission || 'Sans mission')}${dest && item.pageId === liveId ? ' · Partagée' : ''}</span></div>
        <button type="button" data-version="${index}" ${here ? 'disabled' : ''} class="${item.current && !here ? 'vb-primary' : ''}">${here ? 'Ouverte' : dest ? 'Reprendre' : 'Créer et ouvrir'}</button>
      </div>`;
    }).join('');
    list.innerHTML = content || (query ? '<p>Aucun groupe ne correspond.</p>' : `<p>Aucun groupe actif. Crée un groupe dans la Trame ou choisis une séance depuis l’accueil.</p>`);
  }
  rows();
  root.oninput = e => rows(e.target.value.trim());
  root.onclick = async e => {
    const btn = e.target.closest('[data-version]');
    if (!btn || busy || !valid()) return;
    const key = btn.dataset.version;
    const item = parties[Number(key)];
    busy = true;
    const label = btn.textContent;
    btn.textContent = item && !item.pageId ? 'Création…' : 'Ouverture…';
    root.setAttribute('aria-busy','true');
    try {
      const target = key === 'source' ? sourceId : item.pageId || await create(sourceId, item, valid);
      if (target && valid()) {
        closeModalDirect();
        await open(target);
      }
    } catch (error) {
      console.warn('[vtt] version de groupe',error);
      if (valid()) showNotif(error.userMessage || 'Version indisponible. Vérifie la connexion et réessaie.', 'warning');
    } finally {
      busy = false;
      btn.textContent = label;
      root.removeAttribute('aria-busy');
    }
  };
}
