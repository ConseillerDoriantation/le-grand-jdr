import { skillCounters } from './stats-analysis.js';
import { statsSessionEntryForChar } from './stats-session-data.js';

// Somme les miroirs byDate d'un perso sur un ensemble de dates → même forme
// que le total campagne (combat/skills/spells/emotes).
export function aggregateSessionBuckets(c, dates) {
  const acc = {};
  for (const dk of dates) {
    const bd = statsSessionEntryForChar(c, dk).value; if (!bd) continue;
    for (const [grp, obj] of Object.entries(bd)) {
      if (!obj || typeof obj !== 'object') continue;
      const a = (acc[grp] ??= {});
      for (const [k, v] of Object.entries(obj)) {
        if (typeof v === 'number') {
          a[k] = grp === 'combat' && (k === 'biggestHit' || k === 'biggestTaken')
            ? Math.max(a[k] || 0, v)
            : (a[k] || 0) + v;
        }
        else if (v && typeof v === 'object') {
          const a2 = (a[k] ??= {});
          const counters = grp === 'skills' ? skillCounters(v) : v;
          for (const [k2, v2] of Object.entries(counters)) if (typeof v2 === 'number') {
            a2[k2] = grp === 'combat' && (k2 === 'biggestHit' || k2 === 'biggestTaken')
              ? Math.max(a2[k2] || 0, v2)
              : (a2[k2] || 0) + v2;
          }
        }
      }
    }
  }
  return acc;
}

// Une fusion est une vue du journal : ni les jets, ni les clés utilisées par
// le VTT pour les annulations, les corrections et les historiques ne changent.
export function recordedSessionKeys(data) {
  const keys = new Set();
  for (const char of Object.values(data?.chars || {})) {
    for (const entries of [char?.byDate, char?.bySession]) {
      for (const key of Object.keys(entries || {})) if (entries[key]) keys.add(key);
    }
  }
  return keys;
}

// Premier élément = séance de référence (date, lien Trame et éventuel MVP
// manuel). En cas de réglage obsolète ou ambigu, montrer les séances séparées.
export function statsSessionGroups(data, groups) {
  const raw = recordedSessionKeys(data);
  const owners = new Map(), sources = new Map();
  for (const group of Array.isArray(groups) ? groups : []) {
    const keys = group?.keys;
    if (!Array.isArray(keys) || keys.length < 2 || new Set(keys).size !== keys.length
      || keys.some(key => !raw.has(key) || owners.has(key))) continue;
    sources.set(keys[0], keys);
    for (const key of keys) owners.set(key, keys[0]);
  }
  const primary = key => owners.get(key) || key;
  const parts = key => sources.get(primary(key)) || [key];
  return {
    raw, primary, parts,
    keys: [...raw].filter(key => primary(key) === key),
    expand: keys => [...new Set(keys.flatMap(parts))],
  };
}

// Opération appliquée à la version lue DANS la transaction. Un autre MJ
// peut avoir fusionné ou dissocié les mêmes séances entre-temps.
export function reviseSessionGroups(settings, keys, split = false, obsolete = [], extend = []) {
  if (!Array.isArray(keys) || keys.length < 2 || keys.some(k => !k || typeof k !== 'string')
    || keys.length !== new Set(keys).size) return null;
  // Après suppression du dernier jet d'une partie, sa fusion ne se
  // projette plus. N'écarter que les références orphelines déjà observées,
  // pas une autre fusion arrivée depuis l'ouverture du journal.
  const identical = (old, group) => old.length === group?.keys?.length && old.every((k, i) => k === group.keys[i]);
  const groups = (Array.isArray(settings?.sessionMerges) ? settings.sessionMerges : []).filter(group =>
    !obsolete.some(old => old.some(k => keys.includes(k)) && identical(old,group)));
  const matches = groups.filter(group => Array.isArray(group?.keys) && group.keys.some(k => keys.includes(k)));
  if (split) {
    if (matches.length !== 1 || matches[0].keys.length !== keys.length || matches[0].keys[0] !== keys[0]) return null;
    if (!matches[0].keys.every(k => keys.includes(k))) return null;
    return { ...settings, sessionMerges: groups.filter(group => group !== matches[0]) };
  }
  // On peut ajouter une troisième partie sans défaire le bilan déjà partagé.
  // L'ancien ensemble doit toujours être complet et identique côté serveur.
  if (matches.length !== extend.length || !matches.every(group =>
    group.keys.every(k => keys.includes(k)) && extend.some(old => identical(old,group)))) return null;
  return { ...settings, sessionMerges:[...groups.filter(g => !matches.includes(g)), { keys }] };
}

export function sessionMergePreview(sessions, selected = '') {
  const reference = sessions.find(s => s.key === selected)
    || sessions.find(s => s.groupId && s.missionId) || sessions.find(s => s.missionId) || sessions[0];
  const keys = reference ? [reference.key, ...sessions.filter(s => s !== reference).map(s => s.key)] : [];
  const players = new Map();
  let rolls = 0, damage = 0, healing = 0;
  for (const session of sessions) {
    for (const row of session.rows) players.set(row.id, row.name);
    rolls += session.total.rolls;
    damage += session.total.dmg;
    healing += session.total.heal;
  }
  // Les anciennes séances n'ont parfois qu'un nom saisi à la main. Deux
  // groupes homonymes avec des ID différents restent bien distincts.
  const different = field => sessions.some(s => {
    const id = field+'Id';
    if (s[id] && reference[id]) return s[id] !== reference[id];
    if (!s[id] && !s[field]) return false;
    const name = row => String(row[field+'Label'] || row[field] || '').trim().toLowerCase();
    return !(reference[id] || reference[field]) || !name(s) || name(s) !== name(reference);
  });
  return { reference, keys, players:[...players.values()], rolls, damage, healing,
    conflict: different('mission') || different('group') };
}
