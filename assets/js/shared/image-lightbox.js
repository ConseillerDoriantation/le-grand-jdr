// Visionneuse partagée : une image seule, ou la série ordonnée du Profil et du registre.
let closeCurrent = null;

export function openImageLightbox({
  src, alt = 'Image', hint = 'Cliquer pour zoomer · glisser pour déplacer', photos = [], selected = 0,
}) {
  const gallery = photos.length > 0;
  if (!src && !gallery) return;
  closeCurrent?.();
  const previous = document.activeElement;
  const overlay = document.createElement('div');
  overlay.id = gallery ? 'pp-lightbox' : 'shared-image-lightbox';
  overlay.className = 'pp-lightbox theme-night ' + (gallery ? 'pp-art-viewer' : 'shared-image-lightbox');
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', alt);
  const icon = path => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
  overlay.innerHTML = `
    <div class="pp-lightbox-media">
      <img class="pp-lightbox-img" alt="" draggable="false" referrerpolicy="no-referrer" title="Cliquer pour zoomer">
    </div>
    ${gallery ? `
      <header><b></b><span role="status"></span>
        <button type="button" class="pp-art-zoom" aria-label="Zoomer" title="Zoomer">${icon('M10 6v8M6 10h8m2 6 5 5M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0')}</button>
      </header>
      ${photos.length > 1 ? `<footer>
        <button type="button" class="pp-art-prev" aria-label="Image précédente">${icon('m15 6-6 6 6 6')}</button>
        <div class="pp-art-roll" role="group" aria-label="Illustrations"></div>
        <button type="button" class="pp-art-next" aria-label="Image suivante">${icon('m9 6 6 6-6 6')}</button>
      </footer>` : ''}` : '<div class="pp-lightbox-counter shared-image-lightbox-hint"></div>'}
    <button type="button" class="pp-lightbox-close" aria-label="Fermer">${icon('M6 6l12 12M6 18 18 6')}</button>`;
  document.body.appendChild(overlay);

  const media = overlay.querySelector('.pp-lightbox-media');
  const image = overlay.querySelector('.pp-lightbox-img');
  const roll = overlay.querySelector('.pp-art-roll');
  const zoom = overlay.querySelector('.pp-art-zoom');
  const closeButton = overlay.querySelector('.pp-lightbox-close');
  let idx = selected;
  const setZoom = active => {
    media.classList.toggle('is-zoomed', active);
    image.title = active ? 'Cliquer pour dézoomer' : 'Cliquer pour zoomer';
    if (!zoom) return;
    zoom.title = active ? 'Dézoomer' : 'Zoomer';
    zoom.setAttribute('aria-label', zoom.title);
    zoom.setAttribute('aria-pressed', String(active));
  };
  const resetZoom = () => {
    setZoom(false);
    media.classList.remove('is-panning');
    image.style.removeProperty('width');
    image.style.removeProperty('height');
    media.scrollTo({ left: 0, top: 0 });
  };

  const show = next => {
    idx = (next + photos.length) % photos.length;
    resetZoom();
    image.src = photos[idx].url;
    image.alt = `${alt} · illustration ${idx + 1}`;
    overlay.querySelector('[role=status]').textContent = `${idx + 1} / ${photos.length}`;
    if (!roll) return;
    Array.from(roll.children).forEach((el, i) => el.setAttribute('aria-pressed', String(i === idx)));
    const thumb = roll.children[idx];
    roll.scrollLeft = thumb.offsetLeft - (roll.clientWidth - thumb.offsetWidth) / 2;
  };

  function close() {
    if (closeCurrent !== close) return;
    closeCurrent = null;
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('app:page-changed', close);
    overlay.remove();
    if (previous?.isConnected) previous.focus({ preventScroll:true });
  }
  closeCurrent = close;
  const onKey = e => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Tab') {
      const buttons = [...overlay.querySelectorAll('button')];
      const i = buttons.indexOf(document.activeElement);
      const next = i + (e.shiftKey ? -1 : 1);
      buttons[(next + buttons.length) % buttons.length]?.focus();
    } else if (e.key === 'Escape') close();
    else if (roll && ['ArrowRight', 'ArrowLeft'].includes(e.key)) show(idx + (e.key === 'ArrowRight' ? 1 : -1));
    else return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('app:page-changed', close);
  overlay.addEventListener('click', event => {
    if (event.target === overlay || (event.target === media && !media.classList.contains('is-zoomed'))) close();
  });
  closeButton.addEventListener('click', close);
  closeButton.focus({ preventScroll:true });

  if (gallery) {
    overlay.querySelector('header b').textContent = alt;
    if (roll) {
      photos.forEach((photo, i) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.setAttribute('aria-label', `Illustration ${i + 1}`);
        const thumb = document.createElement('img');
        thumb.alt = '';
        thumb.referrerPolicy = 'no-referrer';
        thumb.src = photo.thumb || photo.url;
        button.append(thumb);
        button.addEventListener('click', () => show(i));
        roll.append(button);
      });
      overlay.querySelector('.pp-art-prev').addEventListener('click', () => show(idx - 1));
      overlay.querySelector('.pp-art-next').addEventListener('click', () => show(idx + 1));
    }
    show(Math.max(0, Math.min(photos.length - 1, selected)));
  } else {
    image.src = src;
    image.alt = alt;
    overlay.querySelector('.shared-image-lightbox-hint').textContent = hint;
  }

  const PAN_THRESHOLD = 4;
  let panActive = false;
  let panMoved = false;
  let panX = 0;
  let panY = 0;
  let panLeft = 0;
  let panTop = 0;

  image.addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch' || event.button !== 0 || !media.classList.contains('is-zoomed')) return;
    panActive = true;
    panMoved = false;
    panX = event.clientX;
    panY = event.clientY;
    panLeft = media.scrollLeft;
    panTop = media.scrollTop;
    image.setPointerCapture?.(event.pointerId);
    media.classList.add('is-panning');
    event.preventDefault();
  });
  image.addEventListener('pointermove', event => {
    if (!panActive) return;
    const dx = event.clientX - panX;
    const dy = event.clientY - panY;
    if (Math.abs(dx) > PAN_THRESHOLD || Math.abs(dy) > PAN_THRESHOLD) panMoved = true;
    media.scrollLeft = panLeft - dx;
    media.scrollTop = panTop - dy;
  });
  const endPan = event => {
    if (!panActive) return;
    panActive = false;
    media.classList.remove('is-panning');
    image.releasePointerCapture?.(event.pointerId);
  };
  image.addEventListener('pointerup', endPan);
  image.addEventListener('pointercancel', endPan);

  const toggleZoom = event => {
    event.stopPropagation();
    if (panMoved) { panMoved = false; return; }
    if (media.classList.contains('is-zoomed')) { resetZoom(); return; }
    const bounds = media.getBoundingClientRect();
    const rect = image.getBoundingClientRect();
    if (!image.naturalWidth || !rect.width || !rect.height) return;
    // Le point visé est relatif à l’image, pas aux marges latérales de son cadre.
    const fromImage = event.currentTarget === image;
    const focusX = fromImage ? (event.clientX - rect.left) / rect.width : .5;
    const focusY = fromImage ? (event.clientY - rect.top) / rect.height : .5;
    const ratio = image.naturalWidth / image.naturalHeight;
    const width = Math.min(bounds.width, bounds.height * ratio) * 2;
    setZoom(true);
    image.style.width = Math.round(width) + 'px';
    image.style.height = Math.round(width / ratio) + 'px';
    media.scrollLeft = Math.max(0, focusX * width - bounds.width / 2);
    media.scrollTop = Math.max(0, focusY * width / ratio - bounds.height / 2);
  };
  zoom?.addEventListener('click', toggleZoom);
  image.addEventListener('click', toggleZoom);

  // Laisser le défilement natif explorer une image agrandie.
  if (!roll) return;
  let touch = null;
  media.addEventListener('touchstart', event => {
    touch = !media.classList.contains('is-zoomed') && event.touches.length === 1 ? event.touches[0] : null;
  }, { passive: true });
  media.addEventListener('touchcancel', () => { touch = null; });
  media.addEventListener('touchend', event => {
    if (!touch || event.touches.length) return;
    const dx = event.changedTouches[0].clientX - touch.clientX;
    const dy = event.changedTouches[0].clientY - touch.clientY;
    touch = null;
    if (Math.abs(dx) < 52 || Math.abs(dx) < 2 * Math.abs(dy)) return;
    if (event.cancelable) event.preventDefault();
    show(idx + (dx < 0 ? 1 : -1));
  }, { passive:false });
}
