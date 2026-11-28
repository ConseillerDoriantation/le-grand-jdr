import { lsJson } from '../../shared/local-storage.js';

const MASTER = {
  music: { legacy: 'vtt:musicVolume', initial: .4 },
  ambience: { legacy: 'vtt:ambienceVolume', initial: .3 },
};
const valid = value => Number.isFinite(value) && value >= 0 && value <= 1;
const segment = value => encodeURIComponent(value || '');
const masterKey = (uid, channel) => `vtt:mix:${segment(uid)}:${channel}`;
const trackKey = (uid, adventureId, soundId) => `vtt:trackVolume:${segment(uid)}:${segment(adventureId)}:${segment(soundId)}`;

export function createVttAudioPreferences(storage = lsJson) {
  const memory = new Map();
  const read = (key, fallback) => {
    if (!memory.has(key)) {
      const value = storage.get(key);
      memory.set(key, valid(value) ? value : fallback());
    }
    return memory.get(key);
  };
  const write = (key, value) => {
    if (!Number.isFinite(value)) return;
    const level = Math.max(0, Math.min(1, value));
    memory.set(key, level);
    storage.set(key, level);
  };
  const master = (uid, channel) => read(masterKey(uid, channel), () => {
    const { legacy, initial } = MASTER[channel];
    const previous = storage.get(legacy);
    return valid(previous) ? previous : initial;
  });
  const track = (uid, adventureId, soundId) => soundId
    ? read(trackKey(uid, adventureId, soundId), () => 1)
    : 1;
  return {
    master, track,
    setMaster: (uid, channel, value) => write(masterKey(uid, channel), value),
    setTrack: (uid, adventureId, soundId, value) => {
      if (soundId) write(trackKey(uid, adventureId, soundId), value);
    },
    effective: (uid, adventureId, channel, soundId) => master(uid, channel) * track(uid, adventureId, soundId),
  };
}
