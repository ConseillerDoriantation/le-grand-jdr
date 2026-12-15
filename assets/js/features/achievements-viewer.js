import { foldText } from '../shared/html.js';
import { clipSource, releaseClip } from '../shared/achievement-video.js';
import { clipAutoplay } from './achievements-media.js';

const paths = {
  list:'M4 6h1 M4 12h1 M4 18h1 M10 6h10 M10 12h10 M10 18h10',
  back:'M20 12H4 M10 6l-6 6 6 6',
  find:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0z m-2 5 6 6',
  close:'m6 6 12 12M6 18 18 6', prev:'m15 5-7 7 7 7', next:'m9 5 7 7-7 7',
  play:'m6 4 13 8-13 8z', pause:'M8 5v14m8-14v14',
  read:'M12 6c-3-2-6-2-10-2v15c4 0 7 0 10 2 3-2 6-2 10-2V4c-4 0-7 0-10 2v15',
  discuss:'M5 4h14q2 0 2 2v10q0 2-2 2H9l-6 4V6q0-2 2-2z M8 9h8 M8 13h5',
  zoom:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0z m-2 5 6 6 M7 10h6 M10 7v6',
  fit:'M4 9V4h5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5',
  panel:'M3 4h18v16H3z M15 4v16 M8 9l3 3-3 3',
  expand:'M8 3H3v5 M16 3h5v5 M21 16v5h-5 M8 21H3v-5 M3 3l6 6 m6 6 6 6 M3 21l6-6 M15 9l6-6',
  edit:'m4 16 13-13 4 4-13 13-5 1z M14 6l4 4',
  calendar:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2z M8 3v4m8-4v4 M3 10h18',
  arrow:'M4 12h16 M14 6l6 6-6 6',
  lock:'M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2z M8 10V7a4 4 0 1 1 8 0v3 M12 14v3',
};
export function viewerIcon(name) {
  return `<svg viewBox="0 0 24 24" class="hf-icon" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
}

function bindClip(overlay, item, signal) {
  const video = overlay.querySelector('.hf-clip');
  const bar = overlay.querySelector('.hf-transport');
  const play = bar.querySelector('button');
  const seek = bar.querySelector('input');
  const time = bar.querySelector('output');
  const status = bar.querySelector('span');
  let slideshow = overlay.classList.contains('is-slideshow');
  let wantsPlay = slideshow || clipAutoplay(), dragging = false;
  const leaveSlideshow = () => { if (slideshow) overlay.querySelector('.ach-lb-slideshow')?.click(); };
  const seconds = t => Math.max(0,Number(t)||0).toFixed(1).replace('.',',');
  const showTime = () => {
    const current = dragging ? Number(seek.value) : video.currentTime;
    if (!dragging) seek.value = current;
    time.textContent = seconds(current) + ' / ' + seconds(seek.max) + ' s';
    seek.style.setProperty('--seek',(100 * current / Number(seek.max))+'%');
  };
  const display = () => {
    const paused = video.paused;
    play.title = paused ? 'Lire la vidéo' : 'Mettre la vidéo en pause';
    play.setAttribute('aria-label',play.title);
    play.innerHTML = viewerIcon(paused ? 'play' : 'pause');
    status.textContent = paused ? 'En pause' : 'En boucle';
  };
  const start = () => {
    if (signal.aborted || document.hidden || !overlay.isConnected) return;
    video.play().catch(() => { if (!signal.aborted) display(); });
  };
  const toggle = () => {
    leaveSlideshow();
    wantsPlay = video.paused;
    if (wantsPlay) start();
    else video.pause();
  };
  play.addEventListener('click', toggle);
  video.addEventListener('click', toggle);
  video.addEventListener('play', display);
  video.addEventListener('pause',display);
  video.addEventListener('timeupdate',showTime);
  video.addEventListener('loadedmetadata', () => {
    if (video.duration > 0 && isFinite(video.duration)) seek.max = video.duration;
    showTime();
  });
  const revealVideo = () => video.classList.add('is-ready');
  video.addEventListener('playing', () => {
    revealVideo();
    if (slideshow) overlay.dispatchEvent(new Event('ach-clip-started'));
  });
  video.addEventListener('seeked', () => { if (dragging || video.currentTime > 0) revealVideo(); });
  const failed = () => {
    video.hidden = true;
    bar.textContent = 'Lecture indisponible · image de couverture';
    bar.classList.add('has-error');
    if (slideshow) overlay.dispatchEvent(new Event('ach-clip-started'));
  };
  video.addEventListener('error',failed,{signal});
  seek.addEventListener('input', () => {
    leaveSlideshow();
    dragging = true;
    video.pause();
    video.currentTime = Number(seek.value);
    showTime();
  });
  seek.addEventListener('change', () => {
    dragging = false;
    if (wantsPlay) start();
  });
  document.addEventListener('visibilitychange',() => {
    if (document.hidden) video.pause();
    else if (wantsPlay) start();
  },{signal});
  overlay.addEventListener('ach-lb-discussion-visibility',() => {
    const wasPlaying = slideshow;
    slideshow = overlay.classList.contains('is-slideshow');
    if (slideshow && !wasPlaying && !video.hidden) {
      video.currentTime = 0;
      wantsPlay = true;
      start();
    }
  },{signal});
  signal.addEventListener('abort', () => releaseClip(video), {once:true});
  video.muted = true;
  overlay.dataset.clipMs = String(Math.round(Number(item.videoDuration || 0) * 1000) + 360);
  const src = clipSource(item.videoUrl);
  if (!src) { failed(); return; }
  video.src = src;
  display();
  showTime();
  if (wantsPlay) start();
}

function bindIndex(overlay, strip, activeId, signal) {
  const button = overlay.querySelector('.hf-browse');
  const search = overlay.querySelector('.hf-search input');
  const empty = overlay.querySelector('.hf-no-match');
  const wide = window.matchMedia('(min-width:1281px)');
  const rows = [...strip.querySelectorAll('button')];
  let active;
  for (const row of rows) {
    const current = row.dataset.id === activeId;
    if (current) active = row;
    row.classList.toggle('active',current);
    row.setAttribute('aria-current',String(current));
    row.hidden = false;
    row.tabIndex = current ? 0 : -1;
  }
  const position = () => {
    if (!active || !strip.clientHeight || active.hidden) return;
    const top = active.getBoundingClientRect().top - strip.getBoundingClientRect().top;
    if (top < 0 || top + active.offsetHeight > strip.clientHeight) {
      strip.scrollTop += top - (strip.clientHeight - active.offsetHeight)/2;
    }
  };
  const sync = () => {
    const open = wide.matches ? !overlay.classList.contains('hf-folded') : overlay.classList.contains('hf-choosing');
    button.setAttribute('aria-expanded',String(open));
    button.title = open ? 'Masquer le sommaire' : 'Afficher le sommaire';
    if (open) requestAnimationFrame(position);
  };
  const hideSheet = () => {
    overlay.classList.remove('hf-choosing');
    sync();
    button.focus({preventScroll:true});
  };
  wide.addEventListener('change', () => { overlay.classList.remove('hf-choosing'); sync(); },{signal});
  button.addEventListener('click', () => {
    overlay.classList.toggle(wide.matches ? 'hf-folded' : 'hf-choosing');
    sync();
    if (wide.matches && button.getAttribute('aria-expanded') === 'true') search.focus({preventScroll:true});
  });
  search.addEventListener('input', () => {
    const term = foldText(search.value.trim());
    let count = 0;
    for (const row of rows) {
      row.hidden = !!term && !foldText(row.title).includes(term);
      if (!row.hidden) count++;
    }
    const stop = term ? rows.find(row => !row.hidden) : active;
    rows.forEach(row => { row.tabIndex = row === stop ? 0 : -1; });
    empty.hidden = count > 0;
    if (term) strip.scrollTop = 0;
    else position();
  });
  overlay.addEventListener('keydown', event => {
    if (event.isComposing || event.defaultPrevented) return;
    if ((event.target === search || strip.contains(event.target)) &&
        ['ArrowDown','ArrowUp','Home','End'].includes(event.key)) {
      if (event.target === search && ['Home','End'].includes(event.key)) return;
      event.preventDefault();
      const visible = rows.filter(row => !row.hidden);
      const index = visible.indexOf(event.target);
      const next = event.key === 'Home' ? visible[0] : event.key === 'End' ? visible.at(-1)
        : event.key === 'ArrowDown' ? visible[index + 1] : index > 0 ? visible[index - 1] : search;
      (next || event.target).focus();
      return;
    }
    if (event.key === 'Enter' && event.target === search) {
      event.preventDefault();
      rows.find(row => !row.hidden)?.click();
    }
    if (event.key === 'Escape' && (event.target === search || overlay.classList.contains('hf-choosing'))) {
      event.preventDefault();
      event.stopPropagation();
      if (search.value) {
        search.value = '';
        search.dispatchEvent(new Event('input'));
      } else hideSheet();
    }
    if (overlay.classList.contains('hf-choosing') && event.key !== 'Tab') event.stopPropagation();
  });
  overlay.addEventListener('ach-lb-discussion-visibility',sync);
  sync();
}

export function bindViewer(overlay,item,close,hydrate) {
  const find = sel => overlay.querySelector(sel);
  const controller = new AbortController();
  const { signal } = controller;
  const panel = find('.ach-lb-info');
  const media = find('.ach-lb-media');
  const image = find('.ach-lb-image-rich');
  const focus = find('[data-hf-focus]');
  const zoom = find('[data-hf-zoom]');
  const updateGallery = () => document.dispatchEvent(new Event('ach:viewer'));
  updateGallery();
  find('.hf-back').addEventListener('click',close);
  hydrate(panel);
  const strip = find('.ach-lb-strip');
  let observer;
  if (strip && 'IntersectionObserver' in window) {
    observer = new IntersectionObserver(entries => {
      for (const {target, isIntersecting} of entries) if (isIntersecting) {
        observer.unobserve(target);
        hydrate(target);
      }
    }, {root:strip, rootMargin:'120px'});
    strip.querySelectorAll('img[data-ach-lazy]').forEach(img => observer.observe(img));
  } else if (strip) hydrate(strip);
  if (strip) bindIndex(overlay,strip,item.id,signal);
  if (image) image.src = item.imageUrl;
  if (item.videoUrl) bindClip(overlay,item,signal);

  const updateTools = () => {
    const zoomed = media.classList.contains('is-zoomed');
    const focused = overlay.classList.contains('hf-focus');
    if (zoom) {
      zoom.innerHTML = viewerIcon(zoomed ? 'fit' : 'zoom');
      zoom.title = zoomed ? 'Revenir à l’image entière (Z)' : 'Agrandir l’image (Z)';
      zoom.setAttribute('aria-label',zoom.title);
    }
    if (focus) {
      focus.innerHTML = viewerIcon(focused ? 'panel' : 'expand');
      focus.title = focused ? 'Afficher le récit (F)' : 'Visuel seul (F)';
      focus.setAttribute('aria-label', focus.title);
      focus.setAttribute('aria-pressed',String(focused));
    }
    const slide = find('.ach-lb-slideshow');
    if (slide) {
      const active = overlay.classList.contains('is-slideshow');
      slide.setAttribute('aria-pressed',String(active));
      slide.setAttribute('aria-label', active ? 'Arrêter le diaporama' : 'Diaporama');
      slide.querySelector('span').textContent = active ? 'Arrêter' : 'Diaporama';
    }
  };
  zoom?.addEventListener('click', () => {
    const b = image.getBoundingClientRect();
    image.dispatchEvent(new MouseEvent('click',{clientX:b.left+b.width/2,clientY:b.top+b.height/2}));
  });
  image?.addEventListener('click', updateTools);
  const fit = () => { if (media.classList.contains('is-zoomed')) zoom?.click(); };
  focus?.addEventListener('click', () => {
    fit();
    overlay.classList.toggle('hf-focus');
    updateTools();
    overlay.dispatchEvent(new Event('ach-lb-discussion-visibility'));
  });
  overlay.addEventListener('ach-lb-discussion-visibility', () => { fit(); updateTools(); });
  updateTools();

  const tabs = overlay.querySelectorAll('[data-hf-tab]');
  const positions = {story:0,chat:0};
  let active = 'story';
  tabs.forEach(tab => tab.addEventListener('click', () => {
    positions[active] = panel.scrollTop;
    active = tab.dataset.hfTab;
    tabs.forEach(t => t.setAttribute('aria-pressed',String(t === tab)));
    overlay.classList.toggle('hf-chat',active === 'chat');
    panel.scrollTop = positions[active];
    overlay.dispatchEvent(new Event('ach-lb-discussion-visibility'));
  }));
  find('.hf-show-chat')?.addEventListener('click', () => {
    find('[data-hf-tab="chat"]').click();
    panel.scrollTop = 0;
    find('textarea')?.focus();
  });
  overlay.addEventListener('ach-lb-teardown', () => {
    observer?.disconnect();
    controller.abort();
    queueMicrotask(updateGallery);
  }, { once:true });
}
