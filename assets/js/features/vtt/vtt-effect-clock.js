// Deux horloges, une seule écriture dans la session.
// round repart à 1 à chaque combat (ruban, initiative, jets, traits du 1er tour).
// effectRound ne change QUE quand le MJ passe un tour. Les échéances sont
// inclusives et restent donc valables sur toutes les scènes, même non chargées.
// À la première transition d'une session existante, son round fait référence.
export function effectRound(combat) {
  const turn = Number(combat?.effectRound ?? combat?.round);
  return Number.isSafeInteger(turn) && turn > 0 ? turn : 1;
}

// Anciennes sauvegardes : les bonus temporaires n’avaient qu’une origine et
// une durée. Même borne inclusive pour l’affichage, les effets et le retrait.
function effectEnd(effect) {
  if (effect?.expiresAtRound != null) return Number(effect.expiresAtRound);
  if (effect?.canalisePersistant || effect?.startRound == null || !(effect.totalDuration > 0)) return null;
  return Math.max(1, Number(effect.startRound)) + Number(effect.totalDuration) - 1;
}

export function effectIsActive(effect, round) {
  if (!effect) return false;
  const end = effectEnd(effect);
  return end == null || !Number.isFinite(end) || round <= 0 || round <= end;
}

export function effectTurnsLeft(effect, round) {
  if (round <= 0) return null;
  const end = effectEnd(effect);
  if (Number.isFinite(end)) return Math.max(0, end - round + 1);
  return effect?.pendingDuration > 0 ? Number(effect.pendingDuration) : null;
}

// Les anciens clients différaient certains états créés hors combat. Ne jamais
// recalculer une échéance déjà fixée (notamment une concentration).
export function resolvePendingDuration(condition, turn) {
  if (condition?.pendingDuration == null || condition.expiresAtRound != null) return condition;
  const { pendingDuration, ...rest } = condition;
  const turns = parseInt(pendingDuration, 10);
  return { ...rest, expiresAtRound: turns > 0 ? turn + turns - 1 : null };
}
