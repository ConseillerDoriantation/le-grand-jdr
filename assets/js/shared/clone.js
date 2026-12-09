// ══════════════════════════════════════════════════════════════════════════════
// clone.js — Copies profondes (avant : un helper recopié dans 18 endroits).
//
//   jsonClone(v)  → copie « données » façon Firestore : undefined et fonctions
//                   disparaissent, une Date devient une chaîne. Le bon choix pour
//                   un brouillon de document ou de réglages.
//   deepClone(v)  → copie fidèle (structuredClone : Date, Map, Set conservés),
//                   repli JSON si le navigateur ne l'a pas.
// null/undefined sont renvoyés tels quels.
//
//   isPlainObject(v) → objet littéral `{…}` (ni tableau, ni Date, ni instance de classe).
// ══════════════════════════════════════════════════════════════════════════════

export function jsonClone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

export function isPlainObject(value) {
  return !!value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
}

export function deepClone(value) {
  return typeof structuredClone === 'function' ? structuredClone(value) : jsonClone(value);
}
