// Repère local : relier une entrée de liste à son pion sans modifier la
// sélection, la caméra, le calque Konva, ni envoyer de signal à la table.
import { projectSignal } from './vtt-signals.js';

const row = '[data-stage-id],.vtt-roster-person,#vtt-actor-tray button[data-vtt-args],.vtt-ini[data-vtt-args],.vtt-order-item[data-tok],.vtt-effect-pawn[data-tok],.vcd-reach button[data-tok]';
const rowId = el => el?.dataset.stageId || el?.dataset.tok || el?.dataset.vttArgs;
const findRow = el => el?.closest?.(row);

// Le même point peut se trouver derrière le pupitre ou la barre d'outils.
// On indique alors sa direction dans la partie de carte encore visible.
export function locatePawn(pawn, view) {
  const { top = 0, scale, dock } = view;
  let { left = 0, right = 0, bottom = 0 } = view;
  // Le pupitre ouvert en bas à gauche n'occulte pas toute la carte.
  // Garder le vrai emplacement lorsque le pion est à côté du panneau.
  if (dock && view.y + pawn.y * scale + pawn.height * scale / 2 + 5 > dock.top) {
    const x = view.x + pawn.x * scale;
    const spaceRight = view.width - right - dock.right;
    const spaceLeft = dock.left - left;
    if (spaceRight >= 96 && (x >= dock.right || (x >= dock.left && spaceRight > spaceLeft))) {
      left = Math.max(left,dock.right);
    } else if (spaceLeft >= 96 && x <= dock.right) {
      right = Math.max(right,view.width - dock.left);
    } else if (x >= dock.left && x < dock.right) bottom = Math.max(bottom,view.height - dock.top);
  }
  const width = view.width - right - left, height = view.height - top - bottom;
  if (width < 64 || height < 64) return null;
  const p = projectSignal(pawn,{ x:view.x - left, y:view.y - top, scale, width, height });
  const w = Math.max(26,pawn.width * scale + 10);
  const h = Math.max(26,pawn.height * scale + 10);
  const labelWidth = Math.min(250,width - 12);
  const labelX = Math.max(6, Math.min(width - 6 - labelWidth,p.x - labelWidth / 2));
  const pad = p.edge ? 17 : h / 2 + 5;
  const labelY = Math.min(height - 26,p.y - pad < 26 ? p.y + pad : p.y - pad - 24);
  return { ...p, x:left + p.x, y:top + p.y, w, h,
    labelWidth, labelX:labelX - p.x, labelY:labelY - p.y };
}

export function bindTokenLocator(stage, pawnFor) {
  const box = stage.container();
  const root = box.closest('#vtt-root');
  const marker = document.createElement('div');
  marker.className = 'vtt-locator';
  marker.setAttribute('aria-hidden','true');
  marker.innerHTML = '<i></i><b><span><bdi></bdi></span></b>';
  marker.hidden = true;
  box.append(marker);
  const label = marker.lastElementChild;
  const ring = marker.firstElementChild;
  let source = null, frame = 0, dismiss = 0;
  const marked = new Set();

  function highlight(id) {
    for (const el of marked) el.classList.remove('is-located');
    marked.clear();
    if (!id) return;
    for (const el of root.querySelectorAll(row)) {
      if (rowId(el) !== id) continue;
      el.classList.add('is-located');
      marked.add(el);
    }
  }

  function clear() {
    clearTimeout(dismiss);
    cancelAnimationFrame(frame);
    frame = 0;
    source = null;
    marker.hidden = true;
    highlight(null);
  }
  function paint() {
    frame = 0;
    if (!source?.isConnected || !source.getClientRects().length) return clear();
    const pawn = pawnFor(rowId(source));
    if (!pawn) return clear();
    const bounds = box.getBoundingClientRect();
    const panel = root.querySelector('#vtt-fiche-dock');
    const peek = root.querySelector('#vtt-inspector .vtt-fiche-panel.is-finding .vcd-return');
    const dock = peek?.getBoundingClientRect() || (panel && getComputedStyle(panel).visibility !== 'hidden' ? panel.getBoundingClientRect() : null);
    const tray = root.querySelector('#vtt-distribution.open')?.getBoundingClientRect();
    const sheet = !peek && root.querySelector('#vtt-inspector [data-view="bestiaire"]')?.getBoundingClientRect();
    const panelLeft = sheet?.width && sheet.left - bounds.left < 12;
    const p = locatePawn(pawn, {
      x:stage.x(), y:stage.y(), scale:stage.scaleX(), width:stage.width(), height:stage.height(),
      left:Math.max(tray?.width ? tray.right - bounds.left : 0, panelLeft ? sheet.right - bounds.left + 5 : 0),
      right:Math.max((box.querySelector('#vtt-tool-rail')?.offsetWidth || 0) + 10,
        sheet?.width && !panelLeft ? bounds.right - sheet.left : 0),
      dock:dock?.height ? {left:dock.left - bounds.left, right:dock.right - bounds.left, top:dock.top - bounds.top} : null,
    });
    if (!p) return clear();
    marker.hidden = false;
    marker.style.transform = `translate3d(${p.x}px,${p.y}px,0)`;
    marker.classList.toggle('is-edge',p.edge);
    ring.style.cssText = p.edge ? `transform:rotate(${p.angle}rad)` : `width:${p.w}px;height:${p.h}px`;
    label.style.cssText = `width:${p.labelWidth}px;transform:translate(${p.labelX}px,${p.labelY}px)`;
    label.querySelector('bdi').textContent = pawn.label;
  }

  function queue() {
    if (source && !frame) frame = requestAnimationFrame(paint);
  }
  function enter(event) {
    if (event.pointerType === 'touch' || event.buttons || (event.type === 'focusin' && !event.target.matches(':focus-visible'))) return;
    const next = findRow(event.target);
    if (!next || next === source || !pawnFor(rowId(next))) return;
    clearTimeout(dismiss);
    source = next;
    highlight(rowId(next));
    queue();
  }
  function leave(event) {
    if (source && source === findRow(event.target) && source !== findRow(event.relatedTarget)) clear();
  }
  const controller = new AbortController();
  const options = {signal:controller.signal};
  root.addEventListener('pointerover',enter,options);
  root.addEventListener('pointerout',leave,options);
  root.addEventListener('focusin',enter,options);
  root.addEventListener('focusout',leave,options);
  root.addEventListener('pointerdown',clear,{...options,capture:true});
  window.addEventListener('blur',clear,options);
  stage.on('xChange.locator yChange.locator scaleXChange.locator widthChange.locator heightChange.locator',queue);
  return {
    onMap(id) {
      if (id) clear();
      if (!source) highlight(id);
    },
    dismiss:clear,
    locate(button) {
      clear();
      const id = rowId(button);
      if (!id || !pawnFor(id)) return;
      source = button;
      highlight(id);
      queue();
      dismiss = setTimeout(clear, 1800);
    },
    refresh:queue,
    destroy() {
      controller.abort();
      stage.off('.locator');
      clear();
      marker.remove();
    },
  };
}
