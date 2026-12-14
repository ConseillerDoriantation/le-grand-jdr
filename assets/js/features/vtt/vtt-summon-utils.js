import { calculateSummonStats } from '../../shared/invocation-stats.js';

// La liste du lanceur et le pion posé doivent refléter les mêmes bonus,
// y compris les ressources conservées d'une apparition à l'autre.
export function summonCastStats(invocation, bonuses = {}) {
  const count = key => Math.max(0, parseInt(bonuses?.[key], 10) || 0);
  const stats = calculateSummonStats(invocation, [
    ...Array(count('nbP')).fill('Puissance'),
    ...Array(count('nbCh')).fill('Chance'),
    ...Array(count('nbProt')).fill('Protection'),
    ...Array(count('nbAmp')).fill('Amplification'),
  ]);
  const available = (raw, max) => {
    const n = parseInt(raw, 10);
    return Number.isFinite(n) ? Math.min(max, Math.max(0, n)) : max;
  };
  return {
    ...stats, ca:stats.ca + 2 * count('nbProt'),
    hp:available(invocation.currentHp, stats.pv),
    pm:available(invocation.currentPm, stats.pmMax),
  };
}

// Règles pures d'identification des tokens temporaires du VTT.
// Une invocation/sentinelle ne doit jamais rejoindre la réserve permanente :
// elle existe sur une scène, puis elle est dissipée et son document est supprimé.

export function isTemporarySummonToken(token) {
  if (!token) return false;
  return !!(token.summonKind || token.summonOwnerId);
}

export function reserveSummonTokens(tokens = []) {
  return tokens.filter(token => isTemporarySummonToken(token) && !token.pageId);
}

/**
 * Normalise une modification de PM portée directement par une invocation.
 * `null` signifie que le token n'est pas une invocation dotée d'une réserve.
 */
export function resolveInvocationManaChange(token, requestedPm) {
  if (token?.summonKind !== 'invocation') return null;
  const max = Math.max(0, Math.floor(Number(token.pmMax) || 0));
  if (max <= 0) return null;
  const requested = Number(requestedPm);
  if (!Number.isFinite(requested)) return null;
  return {
    value: Math.max(0, Math.min(max, Math.round(requested))),
    max,
  };
}
