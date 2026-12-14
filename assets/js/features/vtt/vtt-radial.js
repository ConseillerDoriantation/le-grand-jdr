// Roue temporaire des signaux et des émotes : un appui = au plus un envoi.
// La cible est capturée à l'appui ; le centre de la roue peut, lui, être
// décalé aux bords de la fenêtre. Aucune sélection avant un vrai mouvement.
export function wheelGeometry(origin, width, height, size, count) {
  const diameter = Math.max(1, Math.min(size, width - 18, height - 18));
  const edge = diameter / 2 + 8;
  const clamp = (x, bound) => Math.min(bound - edge, Math.max(edge, x));
  const radius = diameter * .39;
  const slot = Math.min(diameter * .196, 2 * radius * Math.sin(Math.PI / Math.max(2, count)) - 6);
  return { x:clamp(origin.x, width), y:clamp(origin.y, height),
    radius, diameter, slot:Math.max(1, Math.floor(slot)), count, dead:diameter * .135 };
}

export function radialIndex(view, x, y) {
  const dx = x - view.x, dy = y - view.y;
  if (!view.count || Math.hypot(dx, dy) < view.dead) return null;
  const angle = Math.atan2(dy, dx) + Math.PI / 2;
  return (Math.round(angle * view.count / (2 * Math.PI)) + view.count) % view.count;
}

let active = null;
export function cancelTableWheel() {
  active?.(false);
}

// Le délai est réservé à Alt : relâché avant son expiration, il signale
// immédiatement « Ici ». Un Alt combiné à une autre touche n'envoie rien.
export function holdWheel({ origin, key, kind, size, choices, center, valid, send, delay = 0 }) {
  if (active || !choices.length) return;
  const view = wheelGeometry(origin, innerWidth, innerHeight, size, choices.length);
  const controller = new AbortController();
  const on = (el, name, fn) => el.addEventListener(name, fn, { capture:true, signal:controller.signal });
  let root, hub, timer, selected = null, pointer = origin;
  function close(accept) {
    if (active !== close) return;
    clearTimeout(timer);
    controller.abort();
    root?.remove();
    active = null;
    const index = !root && delay ? 0 : selected;
    if (accept && index != null && !document.hidden && valid()) send(index);
  }
  active = close;
  const cancel = () => close(false);
  function highlight(index) {
    if (selected === index) return;
    root.querySelector('.on')?.classList.remove('on');
    if (index != null) root.querySelector('[data-i="' + index + '"]').classList.add('on');
    selected = index;
    hub.innerHTML = center(index);
  }
  const pointTo = (p) => {
    if (Math.hypot(p.x - origin.x, p.y - origin.y) < 6) highlight(null);
    else highlight(radialIndex(view, p.x, p.y));
  };
  function open() {
    if (!valid()) return cancel();
    root = document.createElement('div');
    root.className = 'vtt-radial vtt-' + kind + '-wheel';
    root.style.setProperty('--diameter', view.diameter + 'px');
    root.style.setProperty('--slot', view.slot + 'px');
    root.style.setProperty('--cx', view.x + 'px');
    root.style.setProperty('--cy', view.y + 'px');
    const dial = document.createElement('div');
    dial.className = 'vtt-radial-dial';
    dial.innerHTML = choices.map((html, i) => {
      const a = i * 2 * Math.PI / choices.length - Math.PI / 2;
      return `<div data-i="${i}" class="vtt-radial-item vtt-${kind}-wslot" style="left:${50 + Math.cos(a) * 39}%;top:${50 + Math.sin(a) * 39}%">${html}</div>`;
    }).join('');
    hub = document.createElement('div');
    hub.className = 'vtt-radial-center';
    hub.setAttribute('role', 'status');
    hub.innerHTML = center(null);
    dial.appendChild(hub);
    root.appendChild(dial);
    document.body.appendChild(root);
    pointTo(pointer);
  }
  on(window, 'pointermove', e => {
    pointer = { x:e.clientX, y:e.clientY };
    if (root) pointTo(pointer);
  });
  on(window, 'pointerdown', e => {
    if (!root) return cancel();
    e.preventDefault();
    e.stopImmediatePropagation();
    const item = e.target.closest?.('[data-i]');
    if (item && e.button === 0) highlight(Number(item.dataset.i));
    close(!!item && e.button === 0);
  });
  on(window, 'keydown', e => {
    if (e.key.toLowerCase() === key) { e.preventDefault(); return; }
    if (root && key === 'e' && e.key.startsWith('Arrow')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const count = choices.length;
      const keySlots = {
        ArrowUp:0, ArrowDown:Math.round(count / 2) % count,
        ArrowRight:((selected ?? -1) + 1) % count,
        ArrowLeft:((selected ?? 0) - 1 + count) % count,
      };
      if (Object.hasOwn(keySlots, e.key)) highlight(keySlots[e.key]);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
    cancel();
  });
  on(window, 'keyup', e => {
    if (e.key.toLowerCase() !== key) return;
    e.preventDefault();
    close(!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.isComposing);
  });
  on(window, 'blur', e => { if (e.target === window) cancel(); });
  on(window, 'resize', cancel);
  on(window, 'wheel', cancel);
  on(document, 'visibilitychange', cancel);
  on(document, 'focusin', cancel);
  if (delay) timer = setTimeout(open, delay);
  else open();
}
