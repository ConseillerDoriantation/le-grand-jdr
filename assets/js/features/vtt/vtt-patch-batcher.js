// ══════════════════════════════════════════════════════════════════════════════
// VTT — Regroupement d'écritures d'un même document (pur, testable)
// ──────────────────────────────────────────────────────────────────────────────
// Les patchs émis dans le même tour d'exécution (avant le prochain microtask)
// partent en UNE écriture. Chaque appelant reçoit la même promesse : succès ou
// échec commun, chacun garde son propre rollback. Quota : chaque écriture d'un
// token est relue par chaque client connecté.
// ══════════════════════════════════════════════════════════════════════════════

export function createPatchBatcher(write) {
  let pending = null;
  return patch => {
    if (!pending) {
      const entry = { patch: {} };
      entry.promise = Promise.resolve().then(() => {
        if (pending === entry) pending = null;
        return write(entry.patch);
      });
      pending = entry;
    }
    Object.assign(pending.patch, patch);
    return pending.promise;
  };
}
