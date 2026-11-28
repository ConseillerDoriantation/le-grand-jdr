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
  const elapsed = Math.max(0, (now - startedAt) / 1000);
  if (ms?.loop) return elapsed % duration;
  // Une piste réellement terminée ne repart pas de zéro après un refresh.
  // Pour une playlist, la fin de ce lecteur déclenche alors la piste suivante.
  return Math.min(elapsed, Math.max(0, duration - 0.05));
}

export function musicResumePosition(ms, duration, now = Date.now()) {
  const startedAt = playbackStartMillis(ms?.startedAt);
  return validStart(startedAt) && Number.isFinite(duration) && duration > 0
    ? resumePosition(ms, startedAt, duration, now) : 0;
}

// Recale sur une date confirmée, une fois les métadonnées disponibles.
// Pendant une écriture optimiste, le navigateur lit depuis le début sans seek.
export function restoreMusicTimeline(el, ms, force = false) {
  if (!el || !ms?.currentSoundId || el.dataset.soundId !== ms.currentSoundId) return false;
  const startedAt = playbackStartMillis(ms.startedAt);
  const duration = Number(el.duration);
  if (!validStart(startedAt) || !Number.isFinite(duration) || duration <= 0) return false;

  const key = `${ms.currentSoundId}:${startedAt}:${ms.seekVersion || 0}:${ms.loop ? 1 : 0}`;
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
