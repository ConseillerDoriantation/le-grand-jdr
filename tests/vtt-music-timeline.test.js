import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playlistOrder, playlistStep, musicResumePosition, restoreMusicTimeline } from '../assets/js/features/vtt/vtt-music-timeline.js';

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

test('l’aléatoire conserve le lecteur et la piste en cours, y compris au milieu d’une liste', () => {
  const ids = ['a', 'b', 'c', 'd'];
  for (const slot of [0, 1, 2, 3]) {
    const mixed = playlistOrder(ids, { shuffle:true, currentId:'c', slot, random:() => .1 });
    assert.equal(ids[mixed[slot]], 'c');
    assert.deepEqual([...mixed].sort(), [0,1,2,3]);
    const normal = playlistOrder(ids, {currentId:'c', slot});
    assert.equal(ids[normal[slot]], 'c');
    assert.equal(ids[normal[(slot + 1) % 4]], 'd');
  }
});

test('la piste suivante ignore les indices obsolètes et les sons indisponibles', () => {
  const ids = ['a', 'b', 'c', 'd'];
  const ms = { currentSoundId:'b', shuffleOrder:[1, 9, 0, 0, 2] };
  const available = new Set(['b', 'c', 'd']);
  assert.deepEqual(playlistStep(ids, ms, 1, available), { currentSoundId:'c', playlistIndex:1, shuffleOrder:[1,2,3] });
  assert.equal(playlistStep(ids, ms, -1, available).currentSoundId, 'd');
  assert.equal(playlistStep(ids, ms, 1, new Set()), null);
});

test('la pause et une recherche en pause sont partagées, même en boucle et sans date de démarrage', () => {
  const ms = { currentSoundId:'piste', playing:true, paused:true, pauseSeconds:47, loop:true };
  const el = { dataset:{ soundId:'piste' }, duration:240, currentTime:10 };
  assert.equal(restoreMusicTimeline(el, ms), true);
  assert.equal(el.currentTime, 47);
  assert.equal(musicResumePosition(ms, 240, 1e9), 47);
  ms.pauseSeconds = 120;
  assert.equal(restoreMusicTimeline(el, ms), true);
  assert.equal(el.currentTime, 120);
  assert.equal(restoreMusicTimeline(el, { ...ms, pauseSeconds:null, startedAt:1 }), false);
  assert.equal(el.currentTime, 120);
});
