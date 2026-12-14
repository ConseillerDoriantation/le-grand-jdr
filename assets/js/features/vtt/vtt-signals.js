// Signaux de table : les positions sont en coordonnées de scène. Le marqueur
// et son libellé sont en pixels écran, indépendants du zoom et de la grille.
import { _esc } from '../../shared/html.js';
import { holdWheel } from './vtt-radial.js';

export const SIGNALS = {
  here: { label:'Ici', color:'#62c8ff', path:'M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0' },
  danger: { label:'Danger', color:'#ff806d', path:'M12 3 1.8 20h20.4L12 3ZM12 9v4m0 3.6v.2' },
  group: { label:'Regroupement', color:'#63e6bf', path:'M3 3l6 6M4 9h5V4m12-1-6 6m5 0h-5V4M3 21l6-6m-5 0h5v5m12 1-6-6m5 0h-5v5' },
  help: { label:'Besoin d’aide', color:'#ffcf69', path:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0m-9-4v8m-4-4h8' },
};
const SIGNAL_MS = 4800;
const icon = def => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${def.path}"/></svg>`;

export function openSignalWheel(origin, valid, send) {
  const keys = Object.keys(SIGNALS);
  holdWheel({
    origin, key:'alt', kind:'ping', size:288, delay:235, valid,
    choices:keys.map(id => {
      const item = SIGNALS[id];
      return `<span style="--signal:${item.color}">${icon(item)}<small>${item.label}</small></span>`;
    }),
    center:i => i == null
      ? '<b>Signaler</b><span>Vise puis relâche Alt</span>'
      : `<b>${SIGNALS[keys[i]].label}</b><span>Relâche Alt</span>`,
    send:i => send(keys[i]),
  });
}
export function signalChoices() {
  return Object.entries(SIGNALS).map(([id, def]) =>
    `<button type="button" class="vtt-signal-choice" data-vtt-fn="_vttChooseSignal" data-vtt-args="${id}" style="--signal:${def.color}">${icon(def)}${def.label}</button>`).join('');
}

// Une flèche en bord de carte conserve le cap réel, même en diagonale.
// Ne pas déplacer la caméra des autres joueurs ni modifier leur zoom.
export function projectSignal(point, view) {
  const { x, y, scale, width, height, right = 0 } = view;
  const px = x + point.x * scale, py = y + point.y * scale;
  const w = Math.max(1, width - right);
  const cx = w / 2, cy = height / 2;
  const dx = px - cx, dy = py - cy;
  const edge = px < 0 || px > w || py < 0 || py > height;
  const ratio = edge ? Math.max(1, Math.abs(dx) / Math.max(1,cx - 23), Math.abs(dy) / Math.max(1,cy - 29)) : 1;
  return { x:cx + dx / ratio, y:cy + dy / ratio, edge, angle:Math.atan2(dy,dx) };
}

export function currentSignal(message, pageId, now) {
  if (!message?.id || !pageId || message.pageId !== pageId ||
      !Number.isFinite(message.x) || !Number.isFinite(message.y)) return null;
  const at = typeof message.createdAt?.toMillis === 'function' ? message.createdAt.toMillis() : null;
  const elapsed = now - at;
  if (!Number.isFinite(at) || elapsed >= SIGNAL_MS || elapsed < -5000) return null;
  const kind = Object.hasOwn(SIGNALS, message.kind) ? message.kind : 'here';
  return { id:message.id, key:message.signalId || String(at), at, kind, x:message.x, y:message.y,
    author:String(message.authorName || 'Joueur').slice(0,40), lifetime:SIGNAL_MS - Math.max(0,elapsed) };
}

// Essayer d'abord au-dessus, puis en dessous des pions, avant d'empiler.
// Seules les étiquettes bougent, jamais le point indiqué sur la grille.
export function signalLabels(points, width, height) {
  const w = Math.max(12, Math.min(196, width - 12));
  const labels = [];
  for (const point of points) {
    const left = Math.max(6, Math.min(width-w-6, point.x-w/2));
    let top = Math.max(0, Math.min(height - 30, point.y < 60 ? point.y + 24 : point.y - 54));
    const fits = y => y >= 0 && y + 30 <= height &&
      !points.some(p => p.x >= left-17 && p.x <= left+w+17 && p.y >= y-17 && p.y <= y+47) &&
      !labels.some(l => Math.abs(l.top - y) < 32 && Math.abs(l.left - left) < w);
    for (let gap = 0; gap < height; gap += 32) {
      if (fits(point.y - 54 - gap)) { top = point.y - 54 - gap; break; }
      if (fits(point.y + 24 + gap)) { top = point.y + 24 + gap; break; }
    }
    labels.push({ top, left, w });
  }
  return labels;
}

export function createSignalLayer(stage, center) {
  const root = document.createElement('div');
  root.className = 'vtt-signals theme-night';
  root.setAttribute('aria-live', 'polite');
  stage.container().append(root);
  const items = new Map(), latest = new Map();
  let frame = 0;
  function paint() {
    frame = 0;
    if (!items.size) return;
    const rail = stage.container().querySelector('#vtt-tool-rail');
    const view = { x:stage.x(), y:stage.y(), scale:stage.scaleX(),
      width:stage.width(), height:stage.height(), right:(rail?.offsetWidth || 0) + 10 };
    const points = Array.from(items.values(), item => projectSignal(item.signal, view));
    // Les rappels hors écran restent à l'écart de la légende et du pupitre.
    const dock = stage.container().parentElement?.querySelector('#vtt-fiche-dock');
    const bottom = dock?.offsetHeight < view.height / 2 ? dock.offsetHeight + 34 : 34;
    const topEdge = (stage.container().querySelector('.vtt-range-legend')?.offsetHeight || 0) + 32;
    for (const point of points) {
      if (point.edge && topEdge + bottom < view.height) point.y = Math.min(view.height - bottom, Math.max(topEdge, point.y));
    }
    const labels = signalLabels(points, view.width-view.right, view.height);
    let index = 0;
    for (const { node, button, tag } of items.values()) {
      const p = points[index];
      const { left, top, w } = labels[index++];
      node.style.transform = `translate3d(${p.x}px,${p.y}px,0)`;
      node.classList.toggle('is-edge', p.edge);
      button.hidden = !p.edge;
      if (p.edge) button.style.setProperty('--bearing', `${p.angle}rad`);
      tag.style.width = `${w}px`;
      tag.style.transform = `translate(${left-p.x}px,${top-p.y}px)`;
    }
  }
  function queue() {
    if (!frame && items.size) frame = requestAnimationFrame(paint);
  }
  function remove(id) {
    const item = items.get(id);
    if (!item) return;
    clearTimeout(item.timer);
    item.node.remove();
    items.delete(id);
    queue();
  }
  function clear() {
    for (const id of items.keys()) remove(id);
    latest.clear();
    cancelAnimationFrame(frame);
    frame = 0;
  }
  function present(signal) {
    const last = latest.get(signal.id);
    // Le retour de l'horodatage serveur ne rejoue pas le ping optimiste.
    if (last && (last.key === signal.key || last.at > signal.at)) return;
    latest.set(signal.id, { key:signal.key, at:signal.at });
    remove(signal.id);
    const def = SIGNALS[signal.kind];
    const node = document.createElement('div');
    node.className = 'vtt-signal';
    node.style.setProperty('--signal', def.color);
    node.innerHTML = `<i aria-hidden="true">${icon(def)}</i>
      <button type="button" class="vtt-signal-edge" hidden aria-label="Centrer la vue sur le signal de ${_esc(signal.author)}" title="Centrer ma vue sans modifier le zoom">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>
      </button>
      <div class="vtt-signal-tag"><span><strong>${def.label}</strong> <b>${_esc(signal.author)}</b></span></div>`;
    const button = node.querySelector('button');
    button.onclick = () => center(signal.x, signal.y);
    root.append(node);
    items.set(signal.id, { node, signal, button, tag:node.lastElementChild,
      timer:setTimeout(() => remove(signal.id), signal.lifetime) });
    queue();
  }
  stage.on('xChange.signals yChange.signals scaleXChange.signals widthChange.signals heightChange.signals', queue);
  return {
    present, clear,
    retract(id,key) { if (items.get(id)?.signal.key===key) remove(id); },
    destroy() { stage.off('.signals'); clear(); root.remove(); },
  };
}

// Surface de visée à usage unique, indépendante des interactions Konva :
// poser un signal sur une porte ou un pion ne l'active pas.
export function createSignalTarget(container, place, cancel) {
  const glass = document.createElement('div');
  glass.className = 'vtt-signal-target';
  glass.hidden = true;
  let start = null;
  glass.oncontextmenu = e => { e.preventDefault(); cancel(); };
  glass.onclick = e => { if (e.target.closest('button')) cancel(); };
  glass.onpointerdown = e => {
    if (e.target.closest('button')) { start=null; return; }
    start = !e.isPrimary || e.button !== 0 ? null : { x:e.clientX, y:e.clientY, id:e.pointerId };
    if (start) glass.setPointerCapture(e.pointerId);
  };
  glass.onpointermove = e => {
    if (start && Math.hypot(e.clientX-start.x, e.clientY-start.y) >= 8) start = null;
  };
  glass.onpointercancel = () => { start = null; };
  glass.onpointerup = e => {
    const from = start;
    start = null;
    if (!from || e.pointerId !== from.id || Math.hypot(e.clientX-from.x,e.clientY-from.y) >= 8) return;
    const rect = container.getBoundingClientRect();
    place({ x:e.clientX-rect.left, y:e.clientY-rect.top });
  };
  container.append(glass);
  return glass;
}
