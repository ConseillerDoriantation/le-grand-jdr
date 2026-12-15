// Deux horloges, une seule écriture dans la session.
// round repart à 1 à chaque combat (ruban, initiative, jets, traits du 1er tour).
// effectRound ne change QUE quand le MJ passe un tour. Les échéances sont
// inclusives et restent donc valables sur toutes les scènes, même non chargées.
// À la première transition d'une session existante, son round fait référence.
export function effectRound(combat) {
  const turn = Number(combat?.effectRound ?? combat?.round);
  return Number.isSafeInteger(turn) && turn > 0 ? turn : 1;
}

export function summonExpired(token, round) {
  return token?.summonExpiresAtRound != null && round > token.summonExpiresAtRound;
}

// Anciennes sauvegardes : les bonus temporaires n’avaient qu’une origine et
// une durée. Même borne inclusive pour l’affichage, les effets et le retrait.
function effectEnd(effect) {
  if (effect?.expiresAtRound != null) return Number(effect.expiresAtRound);
  if (effect?.canalisePersistant || effect?.startRound == null || !(effect.totalDuration > 0)) return null;
  return Math.max(1, Number(effect.startRound)) + Number(effect.totalDuration) - 1;
}

export function periodicFormula(buff) {
  return buff?.formula || '1d4 +2';
}

// Au plafond de PV, répartir le soin effectif sans en perdre ni en
// inventer par arrondi. À reste égal, l'effet posé en premier est prioritaire.
export function periodicHealShares(rolls, effective) {
  const values = rolls.map(r => Math.max(0, Math.trunc(r.rolled) || 0));
  const sum = values.reduce((a,b) => a+b, 0);
  const heal = Math.min(sum, Math.max(0, Math.trunc(effective) || 0));
  if (!sum || heal === sum) return values;
  const shares = values.map(value => Math.floor(value * heal / sum));
  const order = values.map((value,i) => ({ i, rest:(value * heal) % sum }))
    .sort((a,b) => b.rest - a.rest);
  const extra = heal - shares.reduce((a,b) => a+b, 0);
  for (let j = 0; j < extra; j++) shares[order[j].i]++;
  return shares;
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
