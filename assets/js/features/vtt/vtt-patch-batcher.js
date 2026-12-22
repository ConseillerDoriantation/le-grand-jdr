// ══════════════════════════════════════════════════════════════════════════════
// VTT — Regroupement d'écritures d'un même document (pur, testable)
// ──────────────────────────────────────────────────────────────────────────────
// Les patchs émis dans le même tour d'exécution (avant le prochain microtask)
// partent en UNE écriture. Chaque appelant reçoit la même promesse : succès ou
// échec commun, chacun garde son propre rollback. Quota : chaque écriture d'un
// token est relue par chaque client connecté.
// ══════════════════════════════════════════════════════════════════════════════

import { planTokenEffect } from './vtt-action-effects.js';

// Diffère les écritures jusqu'à la validation dans la transaction. Un essai
// concurrent rejoue les contrôles et les mêmes écritures, jamais les dés.
export function checkedBatch(transact, check) {
  const operations = [];
  const batch = {
    set(...args) { operations.push(['set',args]); return batch; },
    update(...args) { operations.push(['update',args]); return batch; },
    delete(...args) { operations.push(['delete',args]); return batch; },
    commit() {
      return transact(async tx => {
        await check(tx);
        for (const [method,args] of operations) tx[method](...args);
      });
    },
  };
  return batch;
}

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
export function createImpactWriter(createBatch, { playerTokenPath, afterImpact } = {}) {
  let pending = null;
  return (ref, patch) => {
    if (!pending) {
      const entries = new Map();
      const committed = Promise.resolve().then(() => {
        pending = null;
        const batch = createBatch();
        // Un joueur peut se cibler. Ne pas mélanger les champs du tour
        // et les états sur son pion (deux autorisations distinctes).
        const self = playerTokenPath && entries.get(playerTokenPath);
        const plan = self && planTokenEffect(self.data,false);
        if (plan?.extra) self.data = plan.primary;
        for (const item of entries.values()) batch.update(item.ref, item.data);
        const sent = batch.commit();
        return plan?.extra ? sent.then(() => afterImpact(self.ref,plan.extra)) : sent;
      });
      pending = { entries, committed };
    }
    const { entries, committed } = pending;
    if (!entries.has(ref.path)) entries.set(ref.path, { ref, data:{} });
    Object.assign(entries.get(ref.path).data, patch);
    return committed;
  };
}
