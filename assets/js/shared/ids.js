// ══════════════════════════════════════════════════════════════════════════════
// IDS — identifiant aléatoire unique (module pur, testé).
//
//   randomId()  → UUID v4 du navigateur ; repli horodaté + aléatoire là où
//                 `crypto.randomUUID` manque (contexte non sécurisé, vieux moteur).
//
// Les identifiants à préfixe ou horodatage métier (`bld_…`, `c_<ts>_…`) restent
// écrits sur place : leur format est déjà stocké en base et parfois relu.
// ══════════════════════════════════════════════════════════════════════════════

export function randomId() {
  try {
    const id = globalThis.crypto?.randomUUID?.();
    if (id) return id;
  } catch { /* randomUUID refusé hors contexte sécurisé : repli ci-dessous */ }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
