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

// Les coûts d'un coup et les jauges de ses cibles sont préparés sans await.
// Une seule validation du lot : si une fiche refuse l'impact, chaque appelant
// reçoit le même refus et annule son propre affichage optimiste.
export function createImpactWriter(createBatch) {
  let pending = null;
  return (ref, patch) => {
    if (!pending) {
      const entries = new Map();
      const committed = Promise.resolve().then(() => {
        pending = null;
        const batch = createBatch();
        for (const item of entries.values()) batch.update(item.ref, item.data);
        return batch.commit();
      });
      pending = { entries, committed };
    }
    const { entries, committed } = pending;
    if (!entries.has(ref.path)) entries.set(ref.path, { ref, data:{} });
    Object.assign(entries.get(ref.path).data, patch);
    return committed;
  };
}
