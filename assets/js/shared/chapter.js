import { _esc } from './html.js';

function cover({ image, title, caption }) {
  return `${image ? `<img src="${_esc(image)}" alt="" decoding="async">` : ''}
    <div><small>${_esc(caption)}</small><h2>${_esc(title)}</h2></div>`;
}

function article({ title, body, actions, context, groups }) {
  return `<h3>${_esc(title)}</h3>
    ${context ? `<div class="chapter-context">${_esc(context)}</div>` : ''}
    ${body ? `<p>${_esc(body)}</p>` : ''}
    ${groups?.length ? `<div class="chapter-groups"><b>${groups.length === 1 ? 'Groupe' : 'Groupes'}</b>
      <span>${groups.map(g => _esc(g)).join(' · ')}</span></div>` : ''}
    ${actions ? `<footer>${actions}</footer>` : ''}`;
}

// Sélection locale, sans navigation, démontage du bandeau, ni nouvelle lecture.
// Seules les actions sont du HTML produit par le module appelant.
export function chapterMarkup(entries, index = 0, banner = null) {
  const active = entries[index];
  if (!active) return '';
  return `<section class="campaign-chapter">
    <div class="chapter-cover">${cover(banner || active.cover)}</div>
    <div class="chapter-pages">
      <div class="chapter-index">${entries.map((entry, i) => `
        <button type="button" data-chapter="${i}" aria-pressed="${i === index}">
          ${entry.number ? `<span class="chapter-number">${_esc(entry.number)}</span>`
            : `<svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-${_esc(entry.icon)}"/></svg>`}
          <span><b>${_esc(entry.title)}</b>${entry.subtitle ? `<small>${_esc(entry.subtitle)}</small>` : ''}</span>
          <svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-chevron"/></svg>
        </button>`).join('')}</div>
      <article aria-live="polite">${article(active)}</article>
    </div>
  </section>`;
}

export function bindChapter(root, entries, onSelect) {
  if (!root) return;
  const list = root.querySelector('.chapter-index');
  const reveal = button => {
    if (!button || list.scrollWidth <= list.clientWidth) return;
    const offset = button.getBoundingClientRect().left - list.getBoundingClientRect().left;
    if (offset < 0 || offset + button.offsetWidth > list.clientWidth) list.scrollLeft += offset;
  };
  const revealActive = () => reveal(list.querySelector('[aria-pressed="true"]'));
  revealActive();
  if (typeof ResizeObserver === 'function') new ResizeObserver(revealActive).observe(list);
  list.addEventListener('click', event => {
    const button = event.target.closest('button[data-chapter]');
    if (!button || button.getAttribute('aria-pressed') === 'true') return;
    const entry = entries[Number(button.dataset.chapter)];
    if (!entry) return;
    root.querySelector('[aria-pressed="true"]')?.setAttribute('aria-pressed', 'false');
    reveal(button);
    button.setAttribute('aria-pressed', 'true');
    if (entry.cover) root.querySelector('.chapter-cover').innerHTML = cover(entry.cover);
    root.querySelector('article').innerHTML = article(entry);
    onSelect(entry.id);
  });
}
