// Le DnD natif suspend la molette pendant un déplacement à la souris. Pour les
// éléments internes marqués data-pointer-drag, on garde les mêmes événements
// et règles métier de dépôt, sans démarrer la session native du navigateur.
const SOURCE = '[data-pointer-drag][draggable="true"]';
const CONTROL = 'button, a[href], input, textarea, select, [contenteditable="true"]';
const THRESHOLD = 5;

function scrollNearEdge({ over, x, y }) {
  // Une surface fixe (carte, plateau) gère sa propre caméra.
  if (over?.closest?.('[data-pointer-no-scroll]')) return false;
  const root = document.scrollingElement;
  const step = (point, start, end) => {
    const edge = Math.min(28, (end - start) / 4);
    if (edge <= 0 || point < start || point > end) return 0;
    if (point - start < edge) return -Math.ceil(12 * (1 - (point - start) / edge));
    return end - point < edge ? Math.ceil(12 * (1 - (end - point) / edge)) : 0;
  };
  for (let el = over; el; el = el.parentElement) {
    const rootScroll = el === root;
    const canX = el.scrollWidth > el.clientWidth, canY = el.scrollHeight > el.clientHeight;
    if (canX || canY) {
      const { overflowX, overflowY } = getComputedStyle(el);
      const rect = rootScroll ? { left: 0, top: 0, right: el.clientWidth, bottom: el.clientHeight } : el.getBoundingClientRect();
      const dx = canX && (rootScroll ? overflowX !== 'hidden' : /^(auto|scroll)$/.test(overflowX)) ? step(x, Math.max(0, rect.left), Math.min(innerWidth, rect.right)) : 0;
      const dy = canY && (rootScroll ? overflowY !== 'hidden' : /^(auto|scroll)$/.test(overflowY)) ? step(y, Math.max(0, rect.top), Math.min(innerHeight, rect.bottom)) : 0;
      if (dx || dy) {
        const { scrollLeft, scrollTop } = el;
        if (dx) el.scrollLeft += dx;
        if (dy) el.scrollTop += dy;
        if (el.scrollLeft !== scrollLeft || el.scrollTop !== scrollTop) return true;
      }
    }
    if (el.id === 'modal-overlay' || rootScroll) break;
  }
  return false;
}

export function initPointerDrag() {
  if (typeof PointerEvent !== 'function' || typeof DragEvent !== 'function' || typeof DataTransfer !== 'function') return;
  try { new DataTransfer(); } catch { return; /* Le navigateur garde son drag natif. */ }
  let drag = null;
  let ignoreClick = false;
  let frame = 0;
  let wheelAt = -Infinity;

  const fire = (type, target, state, relatedTarget = null) => {
    if (!target) return true;
    return target.dispatchEvent(new DragEvent(type, {
      bubbles: true, cancelable: true, composed: true,
      dataTransfer: state.data, clientX: state.x, clientY: state.y, relatedTarget,
    }));
  };

  const updateTarget = state => {
    const target = document.elementFromPoint(state.x, state.y);
    if (target !== state.over) {
      fire('dragleave', state.over, state, target);
      fire('dragenter', target, state, state.over);
      state.over = target;
    }
    state.data.dropEffect = 'none';
    return !fire('dragover', target, state);
  };

  const finish = (drop = false) => {
    const state = drag;
    drag = null;
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    if (!state?.data) return;
    if (drop && state.source.isConnected && updateTarget(state)) fire('drop', state.over, state);
    fire('dragleave', state.over, state);
    fire('dragend', state.source.isConnected ? state.source : state.parent?.isConnected ? state.parent : document, state);
    state.ghost?.remove();
    document.body.classList.remove('app-pointer-drag-active');
    ignoreClick = true;
  };

  const sync = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!drag?.data) return;
      if (!drag.source.isConnected) { finish(); return; }
      if (drag.ghost) positionGhost(drag);
      updateTarget(drag);
      // L'autoscroll de bord n'entre pas en concurrence avec la molette.
      if (drag?.data && performance.now() - wheelAt > 180 && scrollNearEdge(drag)) sync();
    });
  };
  const positionGhost = ({ ghost, x, y, offsetX, offsetY }) => {
    ghost.style.transform = `translate3d(${x - offsetX}px,${y - offsetY}px,0)`;
  };

  window.addEventListener('pointerdown', event => {
    if (event.pointerType !== 'mouse') return;
    ignoreClick = false;
    if (event.button !== 0 || !event.isPrimary) return;
    if (drag) finish();
    const target = event.target;
    const source = target.closest?.(SOURCE);
    if (!source) return;
    const handle = source.dataset.pointerDrag;
    const control = target.closest(CONTROL);
    if (handle ? !source.contains(target.closest(handle)) : control && control !== source && source.contains(control)) return;
    drag = { source, origin: target, parent: source.parentElement, pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  }, true);

  window.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    if (!(event.buttons & 1) || !drag.source.isConnected) { finish(); return; }
    if (!drag.data) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < THRESHOLD) return;
      const state = drag;
      const customPreview = state.source.dataset.pointerGhost === 'none';
      const rect = !customPreview && state.source.getBoundingClientRect();
      const ghost = !customPreview && state.source.cloneNode(true);
      const data = new DataTransfer();
      const origin = state.source.contains(state.origin) ? state.origin : state.source;
      if (!fire('dragstart', origin, { ...state, data })) { ignoreClick = true; drag = null; return; }
      if (drag !== state) return;
      state.data = data;
      if (ghost) {
        ghost.removeAttribute('id');
        ghost.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
        ghost.classList.add('app-pointer-drag-ghost');
        ghost.setAttribute('aria-hidden', 'true');
        ghost.inert = true;
        Object.assign(ghost.style, { width: `${rect.width}px`, height: `${rect.height}px` });
        Object.assign(state, { ghost, offsetX: state.x - rect.left, offsetY: state.y - rect.top });
        positionGhost(state);
        document.body.append(ghost);
      }
      document.body.classList.add('app-pointer-drag-active');
    }
    drag.x = event.clientX;
    drag.y = event.clientY;
    event.preventDefault();
    sync();
  }, true);

  // Le navigateur peut tenter son drag natif en parallèle du premier mouvement.
  // Ne jamais intercepter un vrai glisser-déposer de fichier ou un DragEvent émis ici.
  window.addEventListener('dragstart', event => {
    if (!event.isTrusted || !drag?.source.contains(event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  window.addEventListener('pointerup', event => {
    if (!drag || event.pointerId !== drag.pointerId || event.button !== 0) return;
    drag.x = event.clientX;
    drag.y = event.clientY;
    finish(true);
  }, true);
  window.addEventListener('pointercancel', event => { if (drag?.pointerId === event.pointerId) finish(); }, true);
  window.addEventListener('wheel', () => { if (drag?.data) wheelAt = performance.now(); }, { capture: true, passive: true });
  window.addEventListener('scroll', () => { if (drag?.data) sync(); }, true);
  window.addEventListener('blur', () => finish());
  document.addEventListener('visibilitychange', () => { if (document.hidden) finish(); });
  document.addEventListener('app:page-changed', () => finish());
  document.addEventListener('app:modal-closed', () => finish());
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !drag?.data) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    finish();
  }, true);
  window.addEventListener('click', event => {
    if (!ignoreClick || event.detail === 0) return;
    ignoreClick = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
}
