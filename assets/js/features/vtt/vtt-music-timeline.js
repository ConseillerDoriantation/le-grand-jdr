const validStart = value => Number.isFinite(value) && value >= 0;

function playbackStartMillis(startedAt) {
  if (typeof startedAt === 'number') return startedAt;
  if (startedAt instanceof Date) return startedAt.getTime();
  const millis = startedAt?.toMillis?.();
  if (Number.isFinite(millis)) return millis;
  // Une sentinelle serverTimestamp ou un snapshot en attente n'ont pas de
  // date exploitable. Ne surtout pas laisser null être converti en 0.
  const seconds = startedAt?.seconds ?? startedAt?._seconds;
  if (seconds == null || !Number.isFinite(Number(seconds))) return null;
  const nanos = Number(startedAt?.nanoseconds ?? startedAt?._nanoseconds ?? 0);
  return Number(seconds) * 1000 + (Number.isFinite(nanos) ? nanos / 1e6 : 0);
}

function resumePosition(ms, startedAt, duration, now) {
  if (ms?.paused && validStart(ms.pauseSeconds)) return Math.min(ms.pauseSeconds, duration);
  const elapsed = Math.max(0, (now - startedAt) / 1000);
  if (ms?.loop) return elapsed % duration;
  // Une piste réellement terminée ne repart pas de zéro après un refresh.
  // Pour une playlist, la fin de ce lecteur déclenche alors la piste suivante.
  return Math.min(elapsed, Math.max(0, duration - 0.05));
}

export function musicResumePosition(ms, duration, now = Date.now()) {
  const startedAt = playbackStartMillis(ms?.startedAt);
  return (ms?.paused ? validStart(ms.pauseSeconds) : validStart(startedAt)) && Number.isFinite(duration) && duration > 0
    ? resumePosition(ms, startedAt, duration, now) : 0;
}

// Recale sur une date confirmée, une fois les métadonnées disponibles.
// Pendant une écriture optimiste, le navigateur lit depuis le début sans seek.
export function restoreMusicTimeline(el, ms, force = false) {
  if (!el || !ms?.currentSoundId || el.dataset.soundId !== ms.currentSoundId) return false;
  const startedAt = playbackStartMillis(ms.startedAt);
  const duration = Number(el.duration);
  if ((ms.paused ? !validStart(ms.pauseSeconds) : !validStart(startedAt)) || !Number.isFinite(duration) || duration <= 0) return false;

  const key = `${ms.currentSoundId}:${ms.paused ? 'pause:' + ms.pauseSeconds : startedAt}:${ms.seekVersion || 0}:${ms.loop ? 1 : 0}`;
  const target = resumePosition(ms, startedAt, duration, Date.now());
  const current = Number(el.currentTime) || 0;
  const directDrift = Math.abs(current - target);
  const drift = ms.loop ? Math.min(directDrift, Math.max(0, duration - directDrift)) : directDrift;
  if (force || el.dataset.musicTimeline !== key || drift > 1.5) {
    try { el.currentTime = target; } catch { return false; }
  }
  el.dataset.musicTimeline = key;
  return true;
}

// L'index de lecture identifie aussi le lecteur en cours. Ancrer le titre au
// même emplacement quand le MJ change de mode évite un fondu et un redémarrage
// involontaires chez tous les joueurs. La liste reste cyclique dans les deux modes.
export function playlistOrder(ids, { shuffle = false, currentId, slot = 0, random = Math.random } = {}) {
  const order = ids.map((_, i) => i);
  const anchor = ids.indexOf(currentId);
  if (!order.length) return order;
  if (shuffle) {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
  }
  if (anchor < 0) return order;
  const offset = (order.indexOf(anchor) - slot % order.length + order.length) % order.length;
  return order.slice(offset).concat(order.slice(0, offset));
}

// La bibliothèque peut changer pendant la lecture. Ne jamais envoyer une
// référence de son périmée ou undefined à tous les participants.
export function playlistStep(ids, ms, step, available) {
  const saved = Array.isArray(ms.shuffleOrder) ? ms.shuffleOrder : [];
  const order = [...new Set([...saved, ...ids.keys()])].filter(i => Number.isInteger(i) && ids[i] && available.has(ids[i]));
  if (!order.length) return null;
  const slot = order.findIndex(i => ids[i] === ms.currentSoundId);
  const index = slot < 0 ? (step < 0 ? order.length - 1 : 0) : (slot + step + order.length) % order.length;
  return { currentSoundId:ids[order[index]], playlistIndex:index, shuffleOrder:order };
}
