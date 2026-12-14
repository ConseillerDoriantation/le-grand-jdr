// Une composition reste locale jusqu’à validation. Les dimensions et positions
// sont exprimées dans les mêmes cases que le déplacement sur la table.
import { _esc } from '../../shared/html.js';
import { resolveMapImageUrl } from './vtt-map-library-utils.js';
import { sceneImagePlacement, sizeSceneImage } from './vtt-scene-utils.js';
import { randomId } from '../../shared/ids.js';

const drafts = new WeakMap();
export function activeComposer() {
  return drafts.get(document.querySelector('.vtt-scene-compose'));
}

export function composerBody(page, libraryHtml) {
  return `<div class="vtt-scene-modal vtt-scene-compose">
    <header class="vtt-scene-modal-head"><div>
      <h2>Ajouter des images</h2>
      <p>${_esc(page.name || 'Scène')} · ${page.cols} × ${page.rows} cases</p>
    </div><button type="button" data-action="close-modal" aria-label="Fermer"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></header>
    <div class="vtt-compose-nav" role="group" aria-label="Étapes">
      <button type="button" aria-pressed="true" data-panel="library">Bibliothèque</button>
      <button type="button" aria-pressed="false" data-panel="layout">Placement</button>
    </div>
    <section class="vtt-scene-library">${libraryHtml}</section>
    <section class="vtt-scene-settings">
      <div class="vtt-compose-plan">
        <div class="vtt-compose-top">
          <strong>Aperçu</strong><span>${page.backgroundImages?.length || 0} en place</span>
          <button type="button" class="vtt-compose-expand" aria-pressed="false">Agrandir</button>
        </div>
        <div class="vtt-compose-preview">
          <div class="vtt-compose-map" role="group" tabindex="0" aria-label="Placement sur la carte. Flèches pour déplacer, plus ou moins pour redimensionner."
            style="aspect-ratio:${page.cols}/${page.rows};width:min(100cqw,${100 * page.cols / page.rows}cqh)">
            <span class="vtt-compose-selection" hidden>
              <span class="vtt-compose-handle" title="Redimensionner · Maj pour étirer"></span>
            </span>
          </div>
        </div>
        <p class="vtt-compose-tip">Choisis une ou plusieurs images dans la bibliothèque.</p>
      </div>
      <div class="vtt-compose-options">
        <div class="vtt-compose-strip" aria-label="Images à ajouter"></div>
        <div class="vtt-compose-edit" hidden>
          <div class="vtt-compose-top"><strong></strong><button type="button" data-compose="remove">Retirer</button></div>
          <div class="vtt-compose-fields">${[['x','Colonne'],['y','Ligne'],['w','Largeur'],['h','Hauteur']].map(([key,title]) =>
            `<label>${title}<input type="number" step="1" inputmode="numeric" min="1" data-rect="${key}"></label>`).join('')}</div>
          <div class="vtt-compose-controls">
            <button type="button" data-compose="center">Centrer</button>
            <button type="button" data-compose="fit">Ajuster</button>
            <button type="button" data-compose="duplicate">Dupliquer</button>
          </div>
          <div class="vtt-compose-controls vtt-compose-layer" role="group" aria-label="Calque de l’image">
            <button type="button" data-compose="bg">Sous les pions</button>
            <button type="button" data-compose="fg">Au-dessus</button>
          </div>
        </div>
      </div>
    </section>
    <footer class="vtt-scene-modal-foot"><p role="status">Le fond et la grille sont conservés.</p>
      <button type="button" data-action="close-modal">Annuler</button>
      <button type="button" class="is-primary" data-compose="save" disabled>Ajouter</button>
    </footer>
  </div>`;
}

const clamp = (n, max) => Math.min(max, Math.max(0, Math.round(n)));
export function mountComposer(page, commit) {
  const root = document.querySelector('.vtt-scene-compose');
  if (!root) return;
  const { cols, rows } = page;
  const find = sel => root.querySelector(sel);
  const map = find('.vtt-compose-map');
  map.style.setProperty('--compose-grid',`${100/cols}% ${100/rows}%`);
  const outline = find('.vtt-compose-selection');
  const handle = find('.vtt-compose-handle');
  const strip = find('.vtt-compose-strip');
  const editor = find('.vtt-compose-edit');
  const save = find('[data-compose="save"]');
  const items = [];
  let active = null, drag = null, pending = false;
  function setRect(el, {x,y,w,h}) {
    el.style.left = `${x / cols * 100}%`;
    el.style.top = `${y / rows * 100}%`;
    el.style.width = `${w / cols * 100}%`;
    el.style.height = `${h / rows * 100}%`;
  }
  function place(image, isNew) {
    const url = resolveMapImageUrl(image);
    if (!url) return;
    const el = document.createElement('img');
    el.alt = '';
    el.draggable = false;
    if (isNew) el.crossOrigin = 'anonymous';
    el.src = url;
    if (isNew) el.dataset.item = image.id;
    el.classList.toggle('is-front', image.layer === 'fg');
    setRect(el, image);
    map.append(el);
    return el;
  }
  for (const img of page.backgroundImages || []) place(img, false);

  function refreshFields(except = null) {
    if (!active) return;
    const { image, el } = active;
    setRect(el, image);
    setRect(outline,image);
    for (const input of editor.querySelectorAll('input')) {
      const key = input.dataset.rect;
      input.max = {x:cols - image.w + 1, y:rows - image.h + 1, w:cols, h:rows}[key];
      if (except !== input) input.value = image[key] + (key === 'x' || key === 'y' ? 1 : 0);
    }
  }
  function refresh() {
    const selected = new Set(items.map(item => item.libraryId));
    for (const card of root.querySelectorAll('.vtt-scene-map-choice')) {
      const picked = selected.has(card.dataset.vttArgs);
      card.classList.toggle('active', picked);
      card.setAttribute('aria-pressed', String(picked));
    }
    const waiting = items.some(item => item.loading);
    const failed = items.find(item => item.failed);
    find('[data-panel="layout"]').textContent = items.length ? `Placement · ${items.length}` : 'Placement';
    save.disabled = pending || !items.length || waiting || !!failed;
    save.textContent = pending ? 'Ajout en cours…' : !items.length ? 'Ajouter'
      : `Ajouter ${items.length} image${items.length > 1 ? 's' : ''}`;
    const tip = root.classList.contains('is-precision')
      ? 'Glisse pour déplacer, tire le coin pour redimensionner. Maj pour étirer librement. Au clavier : flèches et + / −.'
      : 'Glisse pour déplacer, tire le coin pour redimensionner.';
    find('.vtt-compose-tip').textContent = failed ? `Image inaccessible : ${failed.name}. Retire-la pour continuer.`
      : waiting ? 'Chargement des images…' : active ? tip
        : 'Choisis une ou plusieurs images dans la bibliothèque.';
    strip.innerHTML = items.map(({name,image,failed}, i) =>
      `<button type="button" class="${failed ? 'is-error' : ''}" aria-pressed="${image === active?.image}" data-item="${image.id}" title="${_esc(name)}">
        <img src="${_esc(image.url)}" alt="${_esc(name)}"><span>${i + 1}</span></button>`).join('');
    for (const item of items) {
      item.el.classList.toggle('active', item === active);
      item.el.classList.toggle('is-front', item.image.layer === 'fg');
    }
    editor.hidden = !active;
    outline.hidden = !active;
    map.tabIndex = active ? 0 : -1;
    if (!active) return;
    const thumb = strip.querySelector('[aria-pressed="true"]');
    if (thumb) strip.scrollLeft = thumb.offsetLeft - (strip.clientWidth - thumb.offsetWidth) / 2;
    editor.querySelector('strong').textContent = active.name;
    for (const btn of editor.querySelectorAll('.vtt-compose-layer button')) {
      btn.setAttribute('aria-pressed', String(active.image.layer === btn.dataset.compose));
    }
    refreshFields();
  }

  function add(source, name, copy = null, ratio = 1) {
    const slot = items.length;
    const image = {
      id:randomId(), url:resolveMapImageUrl(source), sourcePath:source.sourcePath || '',
      role:'overlay', layer:copy?.layer || 'bg', ...sceneImagePlacement(page, ratio, slot),
    };
    if (copy) {
      Object.assign(image, {w:copy.w, h:copy.h,
        x:clamp(copy.x + (copy.x + copy.w < cols ? 1 : -1), cols-copy.w),
        y:clamp(copy.y + (copy.y + copy.h < rows ? 1 : -1), rows-copy.h)});
    }
    const item = { libraryId:source.id, name, image, source, el:place(image, true), ratio, loading:true, edited:!!copy };
    active = item;
    items.push(item);
    const probe = item.el; // même condition d’accès que la carte Konva
    probe.onload = () => {
      if (!root.isConnected || !items.includes(item)) return;
      item.loading = false;
      item.ratio = probe.naturalWidth / probe.naturalHeight;
      if (!item.edited) Object.assign(image, sceneImagePlacement(page,item.ratio,slot));
      setRect(item.el, image);
      refresh();
    };
    probe.onerror = () => { item.loading = false; item.failed = true; if (root.isConnected) refresh(); };
    refresh();
  }
  function remove(item) {
    const i = items.indexOf(item);
    item.el.remove();
    items.splice(i, 1);
    if (active === item) active = items[Math.min(items.length - 1, i)];
    refresh();
  }

  drafts.set(root, { refresh, toggle(source, name, ratio, ensure = false) {
    if (pending) return;
    const other = items.find(item => item.libraryId === source.id);
    if (other) { if (!ensure) remove(other); }
    else add(source, name, null, ratio);
  } });
  refresh();

  strip.addEventListener('click', event => {
    const button = event.target.closest('[data-item]');
    if (!button || pending) return;
    active = items.find(item => item.image.id === button.dataset.item);
    refresh();
    strip.querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
  });
  const expand = find('.vtt-compose-expand');
  expand.addEventListener('click', () => {
    const on = root.classList.toggle('is-precision');
    expand.setAttribute('aria-pressed',String(on));
    refresh();
    expand.textContent = on ? 'Bibliothèque' : 'Agrandir';
    if (on) map.focus({preventScroll:true});
  });
  function move(item, origin, dx, dy, resize, free) {
    item.edited = true;
    if (resize) Object.assign(item.image, sizeSceneImage(page,origin,dx,dy,free ? null : item.ratio));
    else {
      item.image.x = clamp(origin.x+dx,cols-item.image.w);
      item.image.y = clamp(origin.y+dy,rows-item.image.h);
    }
    refreshFields();
  }
  map.addEventListener('pointerdown', event => {
    if (pending || drag || event.button !== 0 || !event.isPrimary) return;
    const resize = event.target === handle;
    const item = resize ? active : items.find(item => item.el === event.target);
    if (!item) return;
    event.preventDefault();
    active = item;
    drag = { id:event.pointerId, item, resize, x:event.clientX, y:event.clientY,
      origin:{...active.image}, bounds:map.getBoundingClientRect() };
    map.focus({preventScroll:true});
    map.classList.toggle('is-adjusting', drag.bounds.width / cols >= 6);
    map.setPointerCapture(event.pointerId);
    refresh();
  });
  map.addEventListener('pointermove', event => {
    if (pending || drag?.id !== event.pointerId || drag.item !== active) return;
    const dx = (event.clientX - drag.x) * cols / drag.bounds.width;
    const dy = (event.clientY - drag.y) * rows / drag.bounds.height;
    move(active,drag.origin,dx,dy,drag.resize,event.shiftKey);
  });
  map.addEventListener('lostpointercapture', () => {
    map.classList.remove('is-adjusting');
    drag = null;
  });
  map.addEventListener('keydown', event => {
    if (!active || pending || drag || event.altKey || event.ctrlKey || event.metaKey) return;
    const keys = {ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0],'+':[1,1],'-':[-1,-1]};
    if (!Object.hasOwn(keys,event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const [dx,dy] = keys[event.key];
    const resize = event.key === '+' || event.key === '-';
    move(active,active.image,resize && active.ratio < 1 ? 0 : dx,dy,resize,false);
  });
  editor.addEventListener('input', ({target}) => {
    if (!active || pending || !target.dataset.rect || !Number.isFinite(target.valueAsNumber)) return;
    const image = active.image, key = target.dataset.rect;
    active.edited = true;
    image[key] = clamp(target.valueAsNumber - 1, Number(target.max)-1) + (key === 'w' || key === 'h' ? 1 : 0);
    image.x = Math.min(image.x, cols-image.w);
    image.y = Math.min(image.y, rows-image.h);
    refreshFields(target);
  });
  editor.addEventListener('focusout', () => refreshFields());
  root.addEventListener('click', async event => {
    const pane = event.target.closest('[data-panel]');
    if (pane) {
      root.classList.toggle('is-layout', pane.dataset.panel === 'layout');
      for (const nav of root.querySelectorAll('[data-panel]')) nav.setAttribute('aria-pressed',String(nav === pane));
      refresh();
      return;
    }
    const action = event.target.closest('[data-compose]')?.dataset.compose;
    if (!active || !action || pending) return;
    const { image } = active;
    if (action === 'remove') return remove(active);
    if (action === 'duplicate') return add(active.source, active.name, image, active.ratio);
    if (action === 'save' && !save.disabled) {
      pending = true;
      refresh();
      try {
        await commit(items.map(item => ({ ...item.image })), root);
      } finally {
        pending = false;
        if (root.isConnected) refresh();
      }
      return;
    }
    if (action === 'fit' || action === 'center') {
      active.edited = true;
      if (action === 'fit') Object.assign(image, sceneImagePlacement(page, active.ratio, 0, true));
      else Object.assign(image, {x:Math.round((cols-image.w)/2), y:Math.round((rows-image.h)/2)});
    }
    if (action === 'bg' || action === 'fg') image.layer = action;
    refresh();
  });
}
