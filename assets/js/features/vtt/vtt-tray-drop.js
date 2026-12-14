// Distribution → scène. Un portrait DOM suit la souris ; la carte Konva
// n'a pas à redessiner son calque de pions avant le dépôt effectif.
import { VS } from './vtt-state.js';
import { CELL, TYPE_COLOR } from './vtt-constants.js';
import { manualPlacement } from './vtt-placement.js';
import { showNotif } from '../../shared/notifications.js';

const MIME = 'text/vtt-place';
function targetAt(point, dims) {
  const stage = VS.stage, k = CELL * stage.scaleX();
  const raw = { col:Math.floor((point.x-stage.x())/k), row:Math.floor((point.y-stage.y())/k) };
  return manualPlacement(VS.activePage, dims, raw);
}

// Coordonnées relatives au conteneur pour le tampon ; à l'écran pour le drag.
function previewPiece(ghost, cell, dims, offsetX = 0, offsetY = 0) {
  const stage = VS.stage, k = CELL * stage.scaleX();
  const x = offsetX + stage.x() + k * cell.col;
  const y = offsetY + stage.y() + k * cell.row;
  const key = `${x}:${y}:${k}:${dims.w}:${dims.h}`;
  if (ghost.dataset.snap === key) return;
  ghost.dataset.snap = key;
  ghost.style.width = `${k*dims.w}px`;
  ghost.style.height = `${k*dims.h}px`;
  ghost.style.transform = `translate3d(${x}px,${y}px,0)`;
}

export function previewStamp(ghost, point, dims) {
  const cell = targetAt(point, dims);
  ghost.hidden = !cell;
  if (cell) previewPiece(ghost, cell, dims);
}

function makePiece(source, type) {
  const ghost = document.createElement('div');
  ghost.className = 'vtt-drop-piece theme-night';
  ghost.setAttribute('aria-hidden', 'true');
  ghost.style.setProperty('--piece-ring', TYPE_COLOR[type] || TYPE_COLOR.npc);
  const avatar = source.querySelector('.vtt-res-line-dot, .vtt-bst-portrait');
  const img = avatar?.querySelector('img');
  const portrait = document.createElement('span');
  const fallback = () => { portrait.textContent = avatar?.textContent.trim().at(0) || source.getAttribute('aria-label')?.replace(/^Placer /,'').at(0) || '•'; };
  if (img) {
    const copy = new Image();
    copy.alt = '';
    copy.onerror = fallback;
    copy.src = img.currentSrc || img.src;
    portrait.append(copy);
  } else fallback();
  ghost.append(portrait);
  return ghost;
}

export function wireTrayDrop(container, { dimensions, placeToken, placeBeast, placeImage, holdTray }) {
  let drag = null;
  const end = () => {
    if (!drag) return;
    if (drag.ghost) holdTray(false);
    drag.ghost?.remove();
    drag = null;
    container.classList.remove('vtt-drop-active','is-dragging-piece');
  };
  const paint = e => {
    const ghost = drag.ghost;
    const inside = e.target === container || VS.stage?.content.contains(e.target);
    let cell = null;
    if (inside && VS.activePage?.id === drag.pageId) {
      const rect = container.getBoundingClientRect();
      cell = targetAt({ x:e.clientX - rect.left, y:e.clientY - rect.top }, drag.dims);
      if (cell && ghost) previewPiece(ghost, cell, drag.dims, rect.left, rect.top);
    }
    if (ghost && !cell) {
      if (ghost.dataset.snap) {
        delete ghost.dataset.snap;
        ghost.style.width = ghost.style.height = '';
      }
      ghost.style.transform = `translate3d(${e.clientX-20}px,${e.clientY-20}px,0)`;
    }
    if (!ghost) container.classList.toggle('vtt-drop-active', !!cell);
    return cell;
  };
  const start = e => {
    const el = e.target?.closest?.('[data-vtt-drag]');
    if (!el || !e.dataTransfer || !VS.activePage) return;
    end();
    const payload = el.dataset.vttDrag, sep = payload.indexOf(':');
    const kind = payload.slice(0,sep), id = payload.slice(sep+1);
    const token = kind === 'beast' ? {beastId:id,type:'enemy'} : kind === 'token' ? VS.tokens[id]?.data : null;
    if (kind !== 'image' && !token) { e.preventDefault(); return; }
    e.dataTransfer.setData(MIME, payload);
    e.dataTransfer.effectAllowed = 'copy';
    const ghost = kind !== 'image' ? makePiece(el, token.type) : null;
    drag = { kind, id, pageId:VS.activePage.id, dims:dimensions(token || {}), ghost,
      from:token && { pageId:token.pageId, col:token.col, row:token.row } };
    if (ghost) {
      holdTray(true);
      if (e.isTrusted) e.dataTransfer.setDragImage(document.createElement('canvas'),0,0);
      (document.fullscreenElement || document.body).append(ghost);
      container.classList.add('is-dragging-piece');
      paint(e);
    }
  };
  const over = e => {
    if (!drag || !paint(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  };
  const drop = e => {
    if (!drag) return;
    const { kind,id,from } = drag;
    const cell = paint(e);
    end();
    if (!cell) return;
    e.preventDefault();
    if (kind === 'beast') placeBeast(id, cell);
    else if (kind === 'token') {
      const current = VS.tokens[id]?.data;
      if (!current || current.pageId !== from.pageId || current.col !== from.col || current.row !== from.row) {
        showNotif('Ce pion a changé de position. Vérifie la scène avant de le replacer.', 'info');
        return;
      }
      placeToken(id,cell);
    }
    else if (kind === 'image') placeImage(id, cell);
  };
  document.addEventListener('dragstart',start);
  document.addEventListener('dragover',over,true);
  document.addEventListener('dragend',end,true);
  window.addEventListener('blur',end);
  document.addEventListener('drop',drop,true);
  VS.unsubs.push(() => {
    end();
    document.removeEventListener('dragstart',start);
    document.removeEventListener('dragover',over,true);
    document.removeEventListener('dragend',end,true);
    window.removeEventListener('blur',end);
    document.removeEventListener('drop',drop,true);
  });
}
