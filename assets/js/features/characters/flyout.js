// Une seule fenêtre auxiliaire sur la feuille. Son ancre peut être remplacée
// par un snapshot, jamais le contenu en cours d’édition.
let active = null;
export const currentFlyout = () => active?.panel;
export const closeFlyout = (focus = false) => active?.close(focus);
export const placeFlyout = () => active?.place();

export function toggleSheetFlyout(selector, { id, label, html, alignEnd = false, onClose }) {
  const anchor = () => document.querySelector(selector);
  const same = active?.selector === selector;
  closeFlyout();
  const button = anchor();
  if (same || !button) return null;
  const panel = document.createElement('section');
  panel.className = 'cs-fly';
  panel.id = id;
  panel.tabIndex = -1;
  panel.setAttribute('role','dialog');
  panel.setAttribute('aria-label', label);
  panel.innerHTML = html;
  document.body.appendChild(panel);
  const controller = new AbortController();
  const { signal } = controller;
  const viewport = window.visualViewport;
  let frame = 0;
  const observer = new ResizeObserver(schedule);

  function close(focus) {
    if (active?.panel !== panel) return;
    active = null;
    const target = anchor();
    target?.setAttribute('aria-expanded','false');
    controller.abort();
    // L'événement change doit remonter pendant que le champ est encore dans le DOM.
    if (panel.contains(document.activeElement)) document.activeElement.blur();
    observer.disconnect();
    cancelAnimationFrame(frame);
    panel.remove();
    onClose?.();
    if (focus) target?.focus({ preventScroll:true });
  }
  function place() {
    const target = anchor();
    if (!target || !target.getClientRects().length) return close();
    target.setAttribute('aria-expanded','true');
    const r = target.getBoundingClientRect();
    const pad = 10, gap = 9;
    const top = viewport?.offsetTop || 0;
    const left = viewport?.offsetLeft || 0;
    const bottom = top + (viewport?.height || window.innerHeight);
    const right = left + (viewport?.width || document.documentElement.clientWidth);
    if (r.bottom < top || r.top > bottom || r.left > right || r.right < left) return close();
    panel.style.maxWidth = Math.max(0, right - left - 2*pad) + 'px';
    const width = panel.offsetWidth;
    const center = r.left + r.width / 2;
    const x = Math.max(left+pad, Math.min(right-pad-width, alignEnd ? r.right-width : center-width/2));
    const below = bottom - r.bottom - gap - pad;
    const above = r.top - top - gap - pad;
    const up = below < Math.min(panel.scrollHeight + 2, 410) && above > below;
    panel.style.maxHeight = Math.max(0, up ? above : below) + 'px';
    panel.style.left = Math.round(x) + 'px';
    panel.style.top = Math.round(up ? r.top - panel.offsetHeight - gap : r.bottom + gap) + 'px';
    panel.style.setProperty('--pin', Math.min(width-20, Math.max(20, center-x)) + 'px');
    panel.classList.toggle('above',up);
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; place(); });
  }
  active = { panel, selector, close, place };
  document.addEventListener('pointerdown', e => {
    if (!panel.contains(e.target) && !anchor()?.contains(e.target)) close();
  }, { capture:true, signal });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    close(true);
  }, { signal });
  panel.querySelector('[data-fly-close]')?.addEventListener('click', () => close(true), { signal });
  window.addEventListener('scroll', schedule, { capture:true, signal, passive:true });
  window.addEventListener('resize', schedule, { signal });
  viewport?.addEventListener('resize', schedule, { signal });
  viewport?.addEventListener('scroll', schedule, { signal });
  observer.observe(panel);
  observer.observe(button);
  place();
  panel.focus({ preventScroll:true });
  return panel;
}
