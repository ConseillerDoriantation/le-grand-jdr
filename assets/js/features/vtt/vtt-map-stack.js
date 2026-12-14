// Liste de placement du MJ. Isoler un calque ne modifie que son aperçu local.
import { _esc } from '../../shared/html.js';
import { makeSortable } from '../../shared/sortable-helper.js';
import { VS } from './vtt-state.js';
import { resolveMapImageUrl } from './vtt-map-library-utils.js';
import { sceneBackdrop } from './vtt-scene-utils.js';

export function renderMapStack() {
  const panel = document.getElementById('vtt-map-stack');
  if (!panel || !VS.mapMode || panel._sorting) return;
  const images = VS.activePage?.backgroundImages || [];
  const toggle = document.getElementById('vtt-layer-toggle');
  toggle.querySelector('span').textContent = images.length;
  toggle.disabled = images.length === 0;
  if (!images.length) panel.hidden = true;
  toggle.setAttribute('aria-expanded', String(!panel.hidden));
  if (panel.hidden) {
    _disposeStack(panel);
    return;
  }
  const base = sceneBackdrop(images);
  const names = new Map((VS.mapLib?.images || []).map(image => [resolveMapImageUrl(image), image.name]));
  const section = (fg, label) => {
    const order = images.filter(img => (img.layer === 'fg') === fg).reverse();
    if (!order.length) return '';
    const rows = order.map(img => {
      const url = resolveMapImageUrl(img);
      const locked = !!img.placementLocked;
      const disabled = locked ? 'disabled' : '';
      const name = img.name || names.get(url) || img.sourcePath?.split('/').pop() || url.split('?')[0].split('/').pop() || 'Image';
      const selected = VS.mapFocus === img.id;
      const title = img === base ? 'Fond · ' + name : name;
      const action = locked ? 'Déverrouiller' : 'Verrouiller';
      const label = _esc(name);
      return `<div class="vtt-stack-row" data-id="${_esc(img.id)}">
        <span class="vtt-stack-grip" title="Glisser pour réordonner · Alt + ↑ ou ↓" aria-hidden="true">
          ${!locked && order.length > 1 ? '<svg viewBox="0 0 24 24"><path d="M8 5h.2M8 12h.2M8 19h.2M16 5h.2M16 12h.2M16 19h.2"/></svg>' : ''}
        </span>
        <button type="button" class="vtt-stack-item" data-layer="select" aria-pressed="${selected}" ${disabled}
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" title="${_esc(title)}${locked ? ' · Verrouillé' : ' · Cliquer pour isoler'}">
          ${url ? `<img src="${_esc(url)}" alt="" loading="lazy" draggable="false">` : '<span>—</span>'}
          <span><b>${_esc(title)}</b><small>${Number(img.w)} × ${Number(img.h)} cases</small></span>
        </button>
        <button type="button" data-layer="lock" title="${action} ce décor" aria-pressed="${locked}" aria-label="${action} ${label}">
          <svg viewBox="0 0 24 24"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0${locked ? 'v3' : ''}M12 14v3"/></svg>
        </button>
        <button type="button" data-layer="flip" ${disabled} title="${fg ? 'Passer sous les pions' : 'Passer au-dessus des pions'}" aria-label="Changer le calque de ${label}">
          <svg viewBox="0 0 24 24"><path d="M3 16l9 5 9-5M3 12l9 5 9-5M12 3v9m-4-5 4-4 4 4"${fg ? ' transform="rotate(180 12 12)"' : ''}/></svg>
        </button>
        <button type="button" data-layer="remove" ${disabled} title="Retirer de la carte" aria-label="Retirer ${label}"><svg viewBox="0 0 24 24"><path d="M3 6h18M10 3h4M6 6l1 14h10l1-14M10 10v6m4-6v6"/></svg></button>
      </div>`;
    });
    return `<h4>${label}</h4><div class="vtt-stack-plane">${rows.join('')}</div>`;
  };
  const before = panel.scrollTop;
  const focus = panel.contains(document.activeElement) && document.activeElement;
  const elId = focus && focus.closest('[data-id]')?.dataset.id;
  _disposeStack(panel);
  panel.innerHTML = `<p>Clique pour isoler un décor. Glisse la poignée pour changer son ordre.</p>${section(true,'Au-dessus des pions')}${section(false,'Sous les pions')}`;
  panel.scrollTop = before;
  if (elId) {
    const row = Array.from(panel.querySelectorAll('[data-id]')).find(el => el.dataset.id === elId);
    row?.querySelector(`[data-layer="${focus.dataset.layer}"]`)?.focus({ preventScroll:true });
  }
  const sceneId = VS.activePage?.id;
  for (const plane of panel.querySelectorAll('.vtt-stack-plane')) {
    if (plane.children.length < 2) continue;
    plane._sortable = makeSortable(plane,{
      prefix:'vtt-layer', draggable:'.vtt-stack-row', handle:'.vtt-stack-grip:has(svg)',
      fallbackOnBody:false, scrollSensitivity:48, scrollSpeed:12,
      onStart() { panel._sorting = true; },
      async onEnd({ item, oldIndex, newIndex }) {
        try {
          if (VS.mapMode && panel.isConnected && VS.activePage?.id === sceneId && oldIndex !== newIndex) {
            await panel._move(item.dataset.id,newIndex - oldIndex);
          }
        } finally {
          panel._sorting = false;
          renderMapStack();
        }
      },
    });
  }
}

function _disposeStack(panel) {
  for (const plane of panel.querySelectorAll('.vtt-stack-plane')) plane._sortable?.destroy();
  panel.replaceChildren();
}

// Les calques qui masquent la sélection deviennent translucides et ne capturent
// plus le pointeur. Le fond reste lisible pour conserver les repères de la grille.
export function syncMapFocus() {
  const images = VS.activePage?.backgroundImages || [];
  const selected = VS.mapMode && VS.mapFocus && VS.mapFocus === VS.selImg && images.find(img => img.id === VS.mapFocus && !img.placementLocked);
  if (!selected) VS.mapFocus = null;
  const front = selected?.layer === 'fg';
  for (const [layer,isFront,transformer] of [[VS.layers.map,false,VS.imgTr], [VS.layers.mapFg,true,VS.imgTrFg]]) {
    if (!layer) continue;
    const nodes = layer.find('Image');
    const active = selected ? nodes.find(node => node.getAttr('mapImageId') === selected.id) : null;
    nodes.forEach(node => {
      const covered = selected && (isFront !== front ? isFront : active && node.zIndex() > active.zIndex());
      node.listening(!node.getAttr('placementLocked') && (!selected || node === active));
      node.opacity(covered ? .2 : 1);
    });
    if (selected && transformer?.getParent()) {
      transformer.nodes(active ? [active] : []);
      if (active) transformer.moveToTop();
    }
    layer.batchDraw();
  }
  const exit = document.getElementById('vtt-layer-restore');
  if (exit) exit.hidden = !selected;
}

export function clearMapFocus() {
  if (!VS.mapFocus) return;
  VS.mapFocus = VS.selImg = null;
  VS.imgTr?.nodes([]); VS.imgTrFg?.nodes([]);
  syncMapFocus();
  renderMapStack();
}

export function bindMapStack(bar, changeLayer, remove) {
  const panel = bar.querySelector('#vtt-map-stack');
  VS.unsubs.push(() => _disposeStack(panel));
  panel._move = (id,orderOffset) => {
    const image = VS.activePage?.backgroundImages?.find(img => String(img.id) === id);
    if (image && !image.placementLocked) return changeLayer(image,{orderOffset});
  };
  panel.addEventListener('keydown', event => {
    const row = event.target.closest('[data-id]');
    if (!row || !event.altKey || !['ArrowUp','ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) panel._move(row.dataset.id,event.key === 'ArrowUp' ? -1 : 1);
  });
  bar.querySelector('#vtt-layer-toggle').addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    renderMapStack();
  });
  bar.querySelector('#vtt-layer-restore').addEventListener('click', clearMapFocus);
  panel.addEventListener('click', event => {
    const button = event.target.closest('[data-layer]');
    if (!button || !VS.mapMode) return;
    const id = button.closest('[data-id]').dataset.id;
    const image = VS.activePage?.backgroundImages?.find(img => String(img.id) === id);
    if (!image) return;
    const key = button.dataset.layer;
    if (key === 'lock') return changeLayer(image,{placementLocked:!image.placementLocked});
    if (image.placementLocked) return;
    if (key === 'flip') return changeLayer(image,{layer:image.layer === 'fg' ? 'bg' : 'fg'});
    if (key === 'remove') return remove(image.id);
    panel.hidden = true;
    if (VS.mapFocus === image.id) return clearMapFocus();
    VS.mapFocus = VS.selImg = image.id;
    syncMapFocus();
    renderMapStack();
  });
}
