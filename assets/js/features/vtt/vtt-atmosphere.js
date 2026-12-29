// Absence d’une valeur = suivre la table. « clear » et null sont des
// surcharges explicites : ciel dégagé ou silence même si la table joue.
const TYPES = new Set(['clear','rain','storm','wind','snow','fog']);
const intensity = level => [1,2,3].includes(level) ? level : 2;
export const validAmbienceId = id => typeof id === 'string' && id.length > 0 && id.length <= 256 &&
  !id.includes('/') && id !== '.' && id !== '..';

export function sceneAtmosphere(source) {
  const values = {};
  if (TYPES.has(source?.weather)) {
    values.weather = source.weather;
    values.weatherLevel = source.weather === 'clear' ? 2 : intensity(source.weatherLevel);
  }
  if (source?.ambienceSoundId === null || validAmbienceId(source?.ambienceSoundId)) {
    values.ambienceSoundId = source.ambienceSoundId;
  }
  return values;
}

export function sceneWeather(page,session) {
  const local = sceneAtmosphere(page?.atmosphere);
  return local.weather ? {id:local.weather,level:local.weatherLevel,local:true}
    : {id:TYPES.has(session?.weather) ? session.weather : 'clear',level:intensity(session?.weatherLevel),local:false};
}

// Ne jamais recopier dans le document musique l’ambiance résolue pour
// l’utilisateur. Le son ponctuel, la playlist et leur horloge restent communs.
export function sceneMixer(page,music) {
  const local = sceneAtmosphere(page?.atmosphere);
  return Object.hasOwn(local,'ambienceSoundId')
    ? {...music,ambienceSoundId:local.ambienceSoundId,sceneAmbience:true}
    : music;
}
