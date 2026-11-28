import test from 'node:test';
import assert from 'node:assert/strict';
import { createVttAudioPreferences } from '../assets/js/features/vtt/vtt-audio-preferences.js';

function audioStorage(initial = []) {
  const values = new Map(initial);
  return { get: key => values.get(key), set: (key, value) => values.set(key, value) };
}

test('les volumes de départ sont modérés et les réglages généraux existants sont conservés', () => {
  const fresh = createVttAudioPreferences(audioStorage());
  assert.equal(fresh.master('mj', 'music'), .4);
  assert.equal(fresh.master('mj', 'ambience'), .3);
  const legacy = createVttAudioPreferences(audioStorage([['vtt:musicVolume', .19], ['vtt:ambienceVolume', 0]]));
  assert.equal(legacy.effective('mj', 'table', 'music', 'song'), .19);
  assert.equal(legacy.effective('mj', 'table', 'ambience', 'rain'), 0);
});

test('une piste est atténuée par son réglage et par le canal où elle joue', () => {
  const mix = createVttAudioPreferences(audioStorage());
  mix.setMaster('a', 'music', .6);
  mix.setMaster('a', 'ambience', .2);
  mix.setTrack('a', 'table', 'song', .5);
  assert.equal(mix.effective('a', 'table', 'music', 'song'), .3);
  assert.equal(mix.effective('a', 'table', 'ambience', 'song'), .1);
  assert.equal(mix.effective('a', 'table', 'music', 'other'), .6);
});

test('les pistes restent propres à un compte et une aventure, les volumes généraux suivent le compte', () => {
  const storage = audioStorage();
  const mix = createVttAudioPreferences(storage);
  mix.setMaster('a', 'music', .2);
  mix.setTrack('a', 'table', 'song', 0);
  const reopened = createVttAudioPreferences(storage);
  assert.equal(reopened.effective('a', 'table', 'music', 'song'), 0);
  assert.equal(reopened.effective('a', 'other-table', 'music', 'song'), .2);
  assert.equal(reopened.effective('b', 'table', 'music', 'song'), .4);
  assert.equal(reopened.master('a', 'ambience'), .3);
  reopened.setTrack('a', 'table', 'song', 1);
  assert.equal(reopened.effective('a', 'table', 'music', 'song'), .2);
});

test('une valeur invalide est ignorée, et le réglage reste utilisable si le stockage est bloqué', () => {
  const mix = createVttAudioPreferences({ get: () => undefined, set: () => false });
  mix.setTrack('a', 'b', 'c', -1);
  mix.setTrack('a', 'b', 'c', NaN);
  assert.equal(mix.track('a', 'b', 'c'), 0);
  mix.setMaster('a', 'music', 3);
  assert.equal(mix.master('a', 'music'), 1);
});
