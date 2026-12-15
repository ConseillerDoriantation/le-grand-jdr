// Boucles de Hauts-Faits. Un poster JPEG reste dans imageUrl pour les autres
// pages. Une vidéo locale tient dans le même document, sans média public séparé.
export const CLIP_SECONDS = 10;
const MAX_FILE = 48 * 1024 * 1024;
const MAX_CLIP = 570 * 1024;
const INVALID = 'Vidéo illisible. Choisis un MP4 ou un WebM lisible par ce navigateur.';
const INLINE = /^data:video\/(mp4|webm);base64,/i;

export function videoFile(file) {
  return !!file && (/^video\//i.test(file.type) || /\.(mp4|webm|mov|m4v)$/i.test(file.name || ''));
}

export function clipLink(input) {
  const raw = String(input || '').trim();
  if (!raw || raw.length > 4096 || !/^https:\/\//i.test(raw)) return '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    // Une URL copiée sur la page du dépôt GitHub pointe vers du HTML.
    if (url.hostname === 'github.com' && /^\/[^/]+\/[^/]+\/blob\//.test(url.pathname)) {
      url.hostname = 'raw.githubusercontent.com';
      url.pathname = url.pathname.replace('/blob/', '/');
      url.search = '';
    }
    return url.href;
  } catch { return ''; /* URL incomplète */ }
}

export function checkClipDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error(INVALID);
  if (seconds > CLIP_SECONDS + 0.1) throw new Error('Choisis un extrait de ' + CLIP_SECONDS + ' secondes maximum.');
}

export function clipSize(width, height, maxEdge) {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const edge = n => Math.max(2, 2 * Math.round(n * scale / 2));
  return [edge(width), edge(height)];
}

// L'attribut src ne contient jamais la chaîne base64, même dans la galerie.
export function clipSource(value) {
  if (typeof value !== 'string') return '';
  const match = INLINE.exec(value);
  if (!match) return clipLink(value);
  if (value.length > 960000) return '';
  try {
    const bytes = atob(value.slice(match[0].length));
    const data = new Uint8Array(bytes.length);
    for (let i=0; i<bytes.length; i++) data[i] = bytes.charCodeAt(i);
    return URL.createObjectURL(new Blob([data], { type:'video/' + match[1] }));
  } catch { return ''; /* enregistrement incomplet */ }
}

export function releaseClip(video) {
  if (!video) return;
  const src = video.getAttribute('src');
  video.pause();
  video.removeAttribute('src');
  if (src) video.load();
  if (src?.startsWith('blob:')) URL.revokeObjectURL(src);
}

function eventDuring(video, event, start, signal, ms = 13000) {
  return new Promise((resolve, reject) => {
    const clean = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', failed);
      video.removeEventListener(event, done);
      video.removeEventListener('error', failed);
    };
    const done = () => { clean(); resolve(); };
    const failed = () => { clean(); reject(signal.reason || new Error(INVALID)); };
    const timer = setTimeout(failed, ms);
    signal.addEventListener('abort', failed, { once:true });
    video.addEventListener(event, done);
    video.addEventListener('error', failed);
    try { start()?.catch?.(failed); } catch { failed(); /* source refusée */ }
  });
}

function frame(video, max) {
  const canvas = document.createElement('canvas');
  [canvas.width,canvas.height] = clipSize(video.videoWidth, video.videoHeight, max);
  canvas.getContext('2d', {alpha:false}).drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export function clipCover(video) {
  if (!video?.videoWidth || video.readyState < 2) throw new Error('Attends que la vidéo soit prête.');
  try {
    for (const [edge, quality] of [[1080,.85],[840,.73],[640,.64],[480,.52],[360,.45]]) {
      const cover = frame(video, edge).toDataURL('image/jpeg', quality);
      if (cover.length <= 135000) return cover;
    }
  } catch {
    // Une vidéo distante sans CORS est lisible, mais pas ses pixels.
    throw new Error('Cet hébergeur empêche la capture : dépose le fichier ou utilise une image de couverture.');
  }
  throw new Error('Impossible de préparer la couverture.');
}

// Réserver de la place au récit et aux métadonnées. N’alléger la couverture
// d’origine que si elle ne tient plus à côté de l’animation.
export async function fitClipCover(image, video, resize, signal) {
  const limit = 920000 - video.length;
  if (image.length <= limit) return image;
  if (image.startsWith('data:image/')) {
    for (const [maxW,quality] of [[1080,.82],[820,.72],[600,.6],[400,.54]]) {
      signal?.throwIfAborted();
      const smaller = await resize(image, { maxW,quality });
      if (smaller.length <= limit) return smaller;
    }
  }
  throw new Error('Image trop lourde. Choisis une image de la vidéo.');
}

function dataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error(INVALID));
    reader.readAsDataURL(blob);
  });
}

// Pas de décodeur externe. Les fichiers déjà légers conservent leurs pixels.
// Pour un fichier lourd, on enregistre uniquement la piste vidéo du canevas.
async function recordClip(video, signal, progress, retry = false) {
  const mimeType = typeof MediaRecorder !== 'undefined' && [
    'video/mp4;codecs=avc1.42001f', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'
  ].find(type => MediaRecorder.isTypeSupported(type));
  if (!mimeType || !HTMLCanvasElement.prototype.captureStream) {
    throw new Error('Compression indisponible : utilise un lien ou un MP4 de moins de 570 Ko.');
  }
  if (video.currentTime > .015) await eventDuring(video,'seeked', () => { video.currentTime = 0; },signal);
  const maxEdge = video.duration <= 5 ? 960 : 720;
  const canvas = frame(video, retry ? maxEdge * .66 : maxEdge);
  const context = canvas.getContext('2d');
  const stream = canvas.captureStream(24);
  const rate = Math.min(2900000, Math.round(MAX_CLIP * (retry ? 3.8 : 6.1) / video.duration));
  const chunks = [];
  let recorder, raf;
  try {
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond:rate });
    recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    const draw = () => {
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      progress(Math.round(100 * video.currentTime / video.duration), retry);
      raf = requestAnimationFrame(draw);
    };
    const stopped = new Promise(resolve => { recorder.onstop = resolve; });
    recorder.start();
    draw();
    await eventDuring(video, 'ended', () => video.play(),signal, 18000);
    if (recorder.state === 'recording') recorder.stop();
    await stopped;
  } finally {
    cancelAnimationFrame(raf);
    if (recorder?.state === 'recording') recorder.stop();
    stream.getTracks().forEach(track => track.stop());
    video.pause();
  }
  const blob = new Blob(chunks, { type:mimeType.split(';')[0] });
  if (!blob.size) throw new Error('Compression impossible. Essaie un lien direct vers la vidéo.');
  if (blob.size > MAX_CLIP) {
    if (!retry) return recordClip(video,signal,progress,true);
    throw new Error('La vidéo reste trop volumineuse. Essaie un extrait plus court ou un lien direct.');
  }
  return blob;
}

export async function prepareClip(source, { signal, progress, previousCover }) {
  const local = typeof source !== 'string';
  if (local && source.size > MAX_FILE) throw new Error('Fichier de plus de 48 Mo : utilise plutôt un lien direct.');
  const url = local ? URL.createObjectURL(source) : clipLink(source);
  if (!url) throw new Error('Colle un lien HTTPS direct vers un fichier MP4 ou WebM.');
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  try {
    if (!local) video.crossOrigin = 'anonymous';
    const load = () => eventDuring(video, 'loadeddata', () => { video.src = url; },signal);
    try { await load(); }
    catch (error) {
      if (local || signal.aborted) throw error;
      video.removeAttribute('crossorigin');
      await load();
    }
    // Certains enregistreurs WebM ne renseignent pas la durée dans l'en-tête.
    if (video.duration === Infinity) {
      await eventDuring(video,'seeked', () => { video.currentTime = 1e6; },signal);
      await eventDuring(video,'seeked', () => { video.currentTime = 0; },signal);
    }
    checkClipDuration(video.duration);
    const videoDuration = Math.round(video.duration * 1000) / 1000;
    let imageUrl;
    try { imageUrl = clipCover(video); }
    catch (error) {
      if (local || !previousCover) throw error;
      imageUrl = previousCover;
    }
    let videoUrl = url;
    if (local) {
      const file = source.size <= MAX_CLIP && ['video/mp4','video/webm'].includes(source.type)
        ? source : await recordClip(video, signal, progress);
      videoUrl = await dataUrl(file);
    }
    return { imageUrl, videoUrl, videoDuration, aspectRatio:video.videoWidth / video.videoHeight };
  } finally { releaseClip(video); }
}
