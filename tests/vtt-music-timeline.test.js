import { test } from 'node:test';
import assert from 'node:assert/strict';
import { musicResumePosition, restoreMusicTimeline } from '../assets/js/features/vtt/vtt-music-timeline.js';

test('une date serveur encore en attente ne déclenche aucun seek, même forcé', () => {
  for (const startedAt of [undefined, null, { type: 'serverTimestamp' }, { _seconds: null }, NaN, -5]) {
    const ms = { currentSoundId: 'piste', startedAt };
    const el = { dataset: { soundId: 'piste' }, duration: 180, currentTime: 1 };
    assert.equal(musicResumePosition(ms, 180, 1700000000000), 0);
    assert.equal(restoreMusicTimeline(el, ms, true), false);
    assert.equal(el.currentTime, 1);
    assert.equal(el.dataset.musicTimeline, undefined);
  }
});

test('une vraie date restaure la position, y compris une boucle ou une playlist déjà arrivée à la fin', () => {
  const start = 1700000000000;
  for (const startedAt of [start, new Date(start), { toMillis: () => start }, { seconds: start / 1000, nanoseconds: 0 }]) {
    assert.equal(musicResumePosition({ startedAt }, 20, start + 4000), 4);
    assert.equal(musicResumePosition({ startedAt, loop: true }, 20, start + 23000), 3);
    assert.equal(musicResumePosition({ startedAt }, 20, start + 23000), 19.95);
  }
});

test('un timestamp confirmé peut recaler le lecteur courant, pas un autre son ou un flux sans durée', () => {
  const ms = { currentSoundId: 'piste', startedAt: Date.now() - 4000 };
  const el = { dataset: { soundId: 'piste' }, duration: 20, currentTime: 1 };
  assert.equal(restoreMusicTimeline(el, { ...ms, currentSoundId: 'autre' }), false);
  assert.equal(restoreMusicTimeline({ ...el, duration: Infinity }, ms), false);
  assert.equal(restoreMusicTimeline(el, ms), true);
  assert.ok(el.currentTime >= 4 && el.currentTime < 4.5);
  assert.ok(el.dataset.musicTimeline.startsWith('piste:'));
});
