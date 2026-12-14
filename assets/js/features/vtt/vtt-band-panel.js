// Réglages du bandeau : en dehors de la rangée, sans modifier sa largeur.
let current;

export function closeBandPanel(refocus = false) {
  if (!current) return;
  const { panel, anchor, stop, cleanup } = current;
  current = null;
  stop.abort();
  cleanup?.();
  panel.remove();
  anchor.setAttribute('aria-expanded', 'false');
  if (refocus) {
    const target = anchor.getClientRects().length ? anchor : document.getElementById('vtt-more');
    target?.focus({ preventScroll:true });
  }
}

export function bandPanel(name) {
  return current?.name === name ? current.panel : null;
}

export function showBandPanel(name, anchor, title, body, cleanup) {
  const root = document.getElementById('vtt-root');
  const same = current?.name === name;
  closeBandPanel();
  if (same || !anchor || !root) return null;
  const panel = document.createElement('section');
  panel.className = 'vtt-band-panel';
  panel.id = 'vtt-band-panel';
  panel.dataset.panel = name;
  panel.setAttribute('role','dialog');
  panel.setAttribute('aria-labelledby','vtt-band-panel-name');
  panel.innerHTML = `<header><h3 id="vtt-band-panel-name">${title}</h3>
    <button type="button" class="vtt-band-close" aria-label="Fermer"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 5l10 10M5 15 15 5"/></svg></button>
  </header>${body}`;
  root.appendChild(panel);
  const stop = new AbortController();
  const opts = { signal:stop.signal };
  current = { name, panel, root, anchor, stop, cleanup };
  anchor.setAttribute('aria-expanded','true');
  panel.querySelector('.vtt-band-close').addEventListener('click', () => closeBandPanel(true));
  const place = () => {
    const box = root.getBoundingClientRect();
    if (!box.height || !anchor.isConnected) { closeBandPanel(); return; }
    // Pendant un changement de largeur la commande peut passer dans la
    // rangée repliée. Conserver les réglages en cours près de son bouton.
    let here = anchor.getBoundingClientRect();
    if (!here.width) here = root.querySelector('#vtt-more')?.getBoundingClientRect() || here;
    if (!here.width) here = { left:box.right, bottom:box.top, width:0 };
    const y = Math.max(6, Math.min(here.bottom - box.top + 6, box.height - 310));
    panel.style.maxHeight = Math.max(80, box.height - y - 8) + 'px';
    panel.style.top = y + 'px';
    panel.style.left = Math.max(6, Math.min(box.width - panel.offsetWidth - 6, here.left - box.left + (here.width - panel.offsetWidth) / 2)) + 'px';
  };
  const outside = event => {
    if (!panel.contains(event.target) && !anchor.contains(event.target)) closeBandPanel();
  };
  document.addEventListener('pointerdown', outside, { ...opts, capture:true });
  document.addEventListener('focusin', outside, opts);
  const observer = new ResizeObserver(place);
  observer.observe(root);
  observer.observe(anchor);
  stop.signal.addEventListener('abort', () => observer.disconnect(), { once:true });
  place();
  if (!current) return null;
  panel.querySelector('.vtt-band-close').focus({ preventScroll:true });
  return panel;
}
