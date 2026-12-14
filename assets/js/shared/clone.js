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

// Pour les brouillons de données JSON. Firestore peut renvoyer les mêmes
// champs dans un autre ordre ; en revanche, l'ordre des lignes est significatif.
export function sameJsonData(a, b) {
  if (a === b) return true;
  if (Array.isArray(a)) {
    return Array.isArray(b) && a.length === b.length
      && a.every((value, i) => sameJsonData(value, b[i]));
  }
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length
    && keys.every(key => Object.hasOwn(b, key) && sameJsonData(a[key], b[key]));
}
