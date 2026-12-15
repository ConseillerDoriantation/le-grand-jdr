import { lsJson } from '../shared/local-storage.js';
import { _esc } from '../shared/html.js';
import { readImageFileAsDataUrl } from '../shared/image-upload.js';
import { resizeImageDataUrl } from '../shared/image-crop.js';
import { clipCover, fitClipCover, clipLink, clipSource, prepareClip, releaseClip, videoFile } from '../shared/achievement-video.js';

const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || navigator.connection?.saveData;
export const supportsAchievementFile = file => file?.type?.startsWith('image/') || videoFile(file);

export function clipFields(item) {
  const link = clipLink(item?.videoUrl);
  return `<input type="file" id="ach-media-picker" accept="image/*,video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,.m4v" hidden>
    <div class="achm-busy" hidden><span role="status"></span><button type="button">Annuler</button></div>
    <p class="achm-media-error" role="alert" hidden></p>
    <div class="achm-video-controls" hidden>
      <button type="button" class="achm-motion">Pause</button>
      <input type="range" min="0" max="1" step=".01" value="0" aria-label="Position dans la vidéo">
      <output></output>
      <div class="achm-frame-options">
        <img alt="Couverture de la vidéo">
        <button type="button" class="achm-cover" title="Conserver l’image à cet instant de la vidéo">Choisir cette couverture</button>
        <button type="button" class="achm-original" title="Utiliser l’illustration précédente comme couverture" hidden>Image d’origine</button>
      </div>
    </div>
    <div class="achm-source">
      <button class="achm-still" type="button" hidden>Garder l’image seule</button>
      <details class="achm-link">
        <summary>Utiliser un lien vidéo</summary>
        <div><input type="url" aria-label="Lien direct vers la vidéo" placeholder="https://…/animation.mp4" autocomplete="off" value="${_esc(link)}">
          <button type="button">Charger</button></div>
        <small>MP4 ou WebM · 10 s maximum. Les joueurs devront avoir accès au lien.</small>
      </details>
    </div>`;
}

async function photo(file) {
  if (!file?.type?.startsWith('image/')) throw new Error('Choisis une image, un MP4 ou un WebM.');
  if (file.size > 5 * 1024 * 1024) throw new Error('Choisis une image de moins de 5 Mo.');
  const src = await readImageFileAsDataUrl(file);
  for (const [maxW,quality] of [[1400,.88],[1240,.78],[980,.72]]) {
    const imageUrl = await resizeImageDataUrl(src, { maxW,quality });
    if (imageUrl.length < 925000) return { imageUrl, videoUrl:'', videoDuration:0 };
  }
  throw new Error('Image trop lourde après compression.');
}

export function bindAchievementMedia(item, onResult) {
  const input = document.getElementById('ach-media-picker');
  const root = input.closest('.achm');
  const find = sel => root.querySelector(sel);
  const zone = find('#ach-drop-zone');
  const section = zone.closest('section');
  const player = find('#ach-head-video');
  const controls = find('.achm-video-controls');
  const motion = find('.achm-motion');
  const cover = find('.achm-cover');
  const still = find('.achm-still');
  const original = find('.achm-original');
  const thumb = find('.achm-frame-options img');
  let priorImage = item?.imageUrl, originalCover, pausedClip;
  const showPoster = value => {
    const src = value?.imageUrl;
    if (src) thumb.src = src;
    else thumb.removeAttribute('src');
    original.hidden = !priorImage || priorImage === src || originalCover === src;
    still.hidden = !src || (!value?.videoUrl && !pausedClip);
    still.textContent = pausedClip ? 'Rétablir l’animation' : 'Garder l’image seule';
  };
  const slider = controls.querySelector('input');
  const progress = find('.achm-busy');
  const error = find('.achm-media-error');
  const link = find('.achm-link input');
  let result, pending;
  const controller = new AbortController();
  const fail = err => {
    error.textContent = err.message || 'Média illisible.';
    error.hidden = false;
  };
  const time = () => {
    if (!player.duration && !result?.videoDuration && !item?.videoDuration) return;
    slider.value = player.currentTime;
    const duration = Number.isFinite(player.duration) ? player.duration : Number(slider.max);
    controls.querySelector('output').textContent = player.currentTime.toFixed(1).replace('.',',') + ' / ' + duration.toFixed(1).replace('.',',') + ' s';
  };
  const updateMotion = () => { motion.textContent = player.paused ? 'Lire' : 'Pause'; };
  const preview = (value) => {
    showPoster(value);
    releaseClip(player);
    controls.hidden = player.hidden = !value?.videoUrl;
    link.value = clipLink(value?.videoUrl);
    if (!value?.videoUrl) return;
    player.muted = true;
    player.poster = value.imageUrl;
    slider.max = value.videoDuration || 1;
    const src = clipSource(value.videoUrl);
    if (!src) {
      player.hidden = controls.hidden = true;
      fail(new Error('Vidéo indisponible. La couverture est conservée.'));
      return;
    }
    player.src = src;
    if (!reduced()) player.play().catch(updateMotion);
    updateMotion();
    time();
  };
  player.addEventListener('play', updateMotion);
  player.addEventListener('pause', updateMotion);
  player.addEventListener('timeupdate', time);
  player.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(player.duration)) slider.max = player.duration;
    time();
  });
  player.addEventListener('error', () => {
    if (player.getAttribute('src')) {
      player.hidden = controls.hidden = true;
      fail(new Error('Vidéo indisponible. La couverture est conservée.'));
    }
  });
  motion.addEventListener('click', () => {
    if (player.paused) player.play().catch(fail);
    else player.pause();
  });
  slider.addEventListener('input', () => {
    player.pause();
    player.currentTime = Number(slider.value);
    time();
  });
  cover.addEventListener('click', () => {
    player.pause();
    try {
      const imageUrl = clipCover(player);
      const { videoUrl,videoDuration,aspectRatio } = result || item;
      result = { videoUrl, videoDuration, aspectRatio, imageUrl };
      player.poster = imageUrl;
      showPoster(result);
      onResult(imageUrl, true);
      error.hidden = true;
      cover.textContent = 'Couverture choisie';
    } catch (e) { fail(e); }
  });
  const busy = message => {
    section.setAttribute('aria-busy',String(!!message));
    root.querySelectorAll('button[data-action^="saveAchievement"],#ach-image-tools button,.achm-source button,.achm-video-controls button').forEach(button => { button.disabled = !!message; });
    progress.hidden = !message;
    progress.querySelector('span').textContent = message;
  };
  const cancel = () => {
    pending?.abort();
    pending = null;
    busy('');
  };
  // Le passage en image fixe reste réversible tant que l’édition est ouverte.
  still.addEventListener('click', () => {
    if (pending) return;
    if (pausedClip) {
      result = pausedClip;
      pausedClip = null;
    } else {
      pausedClip = result || item;
      const imageUrl = originalCover && pausedClip.imageUrl === originalCover ? priorImage : pausedClip.imageUrl;
      result = { imageUrl, videoUrl:'', videoDuration:0 };
    }
    error.hidden = true;
    preview(result);
    onResult(result.imageUrl, true);
  });
  original.addEventListener('click', async () => {
    if (pending || !priorImage) return;
    const job = pending = new AbortController();
    try {
      busy('Préparation de la couverture…');
      const { videoUrl,videoDuration,aspectRatio } = result || item;
      const imageUrl = await fitClipCover(priorImage, videoUrl, resizeImageDataUrl, job.signal);
      if (pending !== job) return;
      originalCover = imageUrl;
      result = { videoUrl, videoDuration, aspectRatio, imageUrl };
      player.poster = imageUrl;
      showPoster(result);
      onResult(imageUrl, true);
      cover.textContent = 'Choisir cette couverture';
      error.hidden = true;
    } catch (e) {
      if (!job.signal.aborted) fail(e);
    } finally {
      if (pending === job) { pending = null; busy(''); }
    }
  });
  const loadFile = async source => {
    if (!source || controller.signal.aborted) return;
    cancel();
    error.hidden = true;
    const job = pending = new AbortController();
    try {
      busy('Préparation…');
      const value = typeof source === 'string' || videoFile(source)
        ? await prepareClip(source, {
          signal: job.signal,
          progress: (pct, secondPass) => {
            if (pending === job) progress.querySelector('span').textContent = (secondPass ? 'Ajustement' : 'Compression') + ' · ' + pct + ' %';
          },
          previousCover: result?.imageUrl ?? item?.imageUrl,
        })
        : await photo(source);
      if (pending !== job || !root.isConnected) return;
      if (value.videoUrl && result?.imageUrl && !result.videoUrl) priorImage = result.imageUrl;
      pausedClip = originalCover = null;
      result = value;
      cover.textContent = 'Choisir cette couverture';
      preview(value);
      onResult(value.imageUrl);
      find('.achm-link').open = false;
    } catch (e) {
      if (!job.signal.aborted) fail(e);
    } finally {
      if (pending === job) { pending = null; busy(''); }
    }
  };
  progress.querySelector('button').addEventListener('click',cancel);
  const open = () => { input.value = ''; input.click(); };
  zone.addEventListener('click',open);
  input.addEventListener('change', () => loadFile(input.files?.[0]));
  const fromLink = () => {
    if (!link.value.trim()) { link.focus(); return; }
    loadFile(link.value);
  };
  find('.achm-link button').addEventListener('click', fromLink);
  link.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); fromLink(); }
  });
  root.addEventListener('dragover', e => {
    if (![...e.dataTransfer.types].includes('Files')) return;
    e.preventDefault(); e.stopPropagation(); section.classList.add('is-dropping');
  });
  root.addEventListener('dragleave', e => {
    if (!root.contains(e.relatedTarget)) section.classList.remove('is-dropping');
  });
  root.addEventListener('drop', e => {
    e.preventDefault(); e.stopPropagation();
    section.classList.remove('is-dropping');
    loadFile(e.dataTransfer?.files?.[0]);
  });
  document.addEventListener('paste', e => {
    if (!root.isConnected || e.defaultPrevented) return;
    const file = [...(e.clipboardData?.files || [])].find(supportsAchievementFile);
    if (!file) return;
    e.preventDefault(); e.stopImmediatePropagation();
    loadFile(file);
  }, { capture:true,signal:controller.signal });
  const destroy = () => {
    if (controller.signal.aborted) return;
    cancel();
    controller.abort();
    releaseClip(player);
  };
  document.addEventListener('app:modal-closed',destroy,{signal:controller.signal});
  preview(item);
  return {
    destroy, open, loadFile, isBusy: () => !!pending, getResult: () => result,
    reset() {
      cancel();
      error.hidden = true;
      pausedClip = null;
      result = { imageUrl:'', videoUrl:'', videoDuration:0 };
      preview(result);
      onResult('');
    },
  };
}

export function clipBadge(item) {
  if (!item.videoUrl) return '';
  const duration = Number(item.videoDuration) || 0;
  return `<span class="ach-clip" data-ach-clip="${_esc(item.id)}" aria-hidden="true"><span class="ach-clip-badge">
    <svg viewBox="0 0 20 20"><path d="M3 9V7a3 3 0 0 1 3-3h10m-3-3 3 3-3 3M17 11v2a3 3 0 0 1-3 3H4m3-3-3 3 3 3"/></svg>
    ${duration > 0 ? Math.max(1,Math.round(duration))+' s' : 'Vidéo'}</span></span>`;
}

export function clipAutoplay() {
  return lsJson.get('grimorium:achievements:motion', null) ?? !reduced();
}

export function bindGalleryClips(root, items) {
  const covers = root.querySelectorAll('[data-ach-clip]');
  const toggles = document.querySelectorAll('.hall-root [data-ach-motion]');
  if (!covers.length || !window.IntersectionObserver) {
    toggles.forEach(toggle => { toggle.hidden = true; });
    return null;
  }
  const abort = new AbortController();
  const options = {signal:abort.signal};
  const playing = new Map(), visible = new Map();
  let preferred = null;
  const priority = tile => tile === preferred ? 2 : visible.get(tile);
  let enabled = clipAutoplay();
  let timer;
  const stop = tile => {
    const player = playing.get(tile);
    playing.delete(tile);
    if (!player) return;
    releaseClip(player);
    player.remove();
  };
  const refresh = () => {
    clearTimeout(timer);
    if (abort.signal.aborted) return;
    const blocked = !enabled || document.hidden || !root.isConnected || document.querySelector('#ach-lightbox:not(.is-leaving),#modal-overlay.show');
    const targets = blocked ? [] : [...visible.keys()].filter(tile => tile.isConnected && !tile.dataset.unavailable)
      .sort((a,b) => priority(b) - priority(a)).slice(0,6);
    for (const tile of playing.keys()) if (!targets.includes(tile)) stop(tile);
    if (!targets.length) return;
    // Un défilement rapide ne doit pas ouvrir une suite de décodeurs vidéo.
    timer = setTimeout(() => {
      for (const tile of targets) {
        if (playing.has(tile) || !tile.isConnected || !visible.has(tile)) continue;
        const item = items[tile.dataset.achClip];
        const src = clipSource(item?.videoUrl);
        if (!src) continue;
        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = video.loop = true;
        video.style.objectPosition = item.focus || '50% 50%';
        playing.set(tile,video);
        const unavailable = () => {
          if (playing.get(tile) !== video) return;
          tile.dataset.unavailable = 'true';
          stop(tile);
          refresh();
        };
        video.onplaying = () => video.classList.add('is-playing');
        video.onerror = unavailable;
        video.src = src;
        tile.prepend(video);
        video.play().catch(unavailable);
      }
    },120);
  };
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting && entry.intersectionRatio > 0) visible.set(entry.target, entry.intersectionRatio);
      else {
        visible.delete(entry.target);
        delete entry.target.dataset.unavailable;
      }
    }
    refresh();
  },{threshold:[0,.05,.3,.6,.95]});
  covers.forEach(tile => observer.observe(tile));
  // Dans une mosaïque dense, donner l’un des six lecteurs à la carte visée.
  const prioritize = event => {
    if (!enabled || visible.size <= 6) return;
    const tile = event.target.closest('[data-ach-id],.ach-album-photo')?.querySelector('[data-ach-clip]');
    if (!tile || !visible.has(tile) || preferred === tile) return;
    preferred = tile;
    if (!playing.has(tile)) refresh();
  };
  root.addEventListener('pointerover',prioritize,options);
  root.addEventListener('focusin',prioritize,options);
  const update = () => toggles.forEach(toggle => {
    toggle.hidden = false;
    toggle.setAttribute('aria-pressed',String(enabled));
    toggle.title = enabled ? 'Mettre les animations en pause' : 'Lire les animations en boucle';
    toggle.setAttribute('aria-label', toggle.title);
    toggle.querySelector('span').textContent = enabled ? 'Pause' : 'Animer';
  });
  update();
  const toggleMotion = () => {
    enabled = !enabled;
    lsJson.set('grimorium:achievements:motion',enabled);
    deleteErrors();
    update();
    refresh();
  };
  toggles.forEach(button => button.addEventListener('click',toggleMotion,options));
  function deleteErrors() {
    visible.forEach((value,tile) => { delete tile.dataset.unavailable; });
  }
  for (const event of ['visibilitychange','ach:viewer','app:modal-opened','app:modal-closed']) {
    document.addEventListener(event,refresh,options);
  }
  return () => {
    clearTimeout(timer);
    abort.abort();
    observer.disconnect();
    for (const tile of playing.keys()) stop(tile);
    toggles.forEach(toggle => { toggle.hidden = true; });
  };
}
