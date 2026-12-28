// Calculs purs pour les moyennes de la page Statistiques.
// Les champs `tracked*` séparent les nouveaux jets détaillés des anciens
// compteurs, afin de ne jamais présenter une moyenne historique inventée.

import { localDayKey } from './format.js';
import { jsonClone } from './clone.js';

const num = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
const finite = value => (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) && Number.isFinite(Number(value));
const emptyD20Histogram = () => Array(20).fill(0);
export const validD20 = value => finite(value) && Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= 20;

export function isPublicStatsLog(log) {
  return !!log && !log.actionUndone && !log.statsExcluded && !log.simulated && !log.gmOnly;
}

// Une sauvegarde appartient au PJ testé, jamais au lanceur du sort.
// Les immunités et les ruptures imposées n'ont pas nécessité de dé.
export function savingThrowStats(log) {
  if (!isPublicStatsLog(log) || (log.type !== 'save' && log.type !== 'concentration-save')
    || !log.characterId || log.immune || log.forcedBreak || !validD20(log.d20)
    || !finite(log.total) || typeof log.passed !== 'boolean') return null;
  const natural = Number(log.d20);
  return {
    rolls: 1, passed: Number(log.passed), naturalTotal: natural, resultTotal: Number(log.total),
    twenties: Number(natural === 20), ones: Number(natural === 1),
  };
}
const recordD20 = (hist, value) => {
  const face = Number(value);
  if (Number.isInteger(face) && face >= 1 && face <= 20) hist[face - 1] += 1;
};

export function appliedDamageAmount({ beforeHp = null, afterHp = null, rolledDamage = 0, cancelled = false } = {}) {
  if (cancelled) return 0;
  const rolled = Math.max(0, num(rolledDamage));
  if (finite(beforeHp) && finite(afterHp)) {
    const hpLoss = Math.max(0, Number(beforeHp) - Number(afterHp));
    // Un snapshot de PV peut inclure une autre écriture concurrente. Un impact
    // ne peut cependant jamais recevoir plus que les dégâts résolus pour lui.
    return Math.min(hpLoss, rolled);
  }
  return rolled;
}

const validNaturalAggregate = (total, count) => {
  const rolls = Math.max(0, num(count));
  const sum = num(total);
  return Number.isInteger(rolls) && Number.isInteger(sum) && sum >= rolls && sum <= rolls * 20;
};

export function vttLogTimeMs(value) {
  let date = null;
  if (value?.toDate instanceof Function) date = value.toDate();
  else if (finite(value?.seconds)) date = new Date(Number(value.seconds) * 1000);
  else if (value instanceof Date) date = value;
  else if (finite(value)) date = new Date(Number(value));
  else if (typeof value === 'string') date = new Date(value);
  return (!date || Number.isNaN(date.getTime())) ? null : date.getTime();
}

export function vttLogDateKey(value) {
  const time = vttLogTimeMs(value);
  const date = time == null ? null : new Date(time);
  if (!date || Number.isNaN(date.getTime())) return '';
  return localDayKey(date);
}

// Le miroir du joueur fait foi près de minuit ou si le MJ est dans un autre fuseau.
export function statsLogKey(log) {
  if (log.statsSessionKey) return log.statsSessionKey;
  if (/^\d{4}-\d{2}-\d{2}$/.test(log.statsDayKey)) return log.statsDayKey;
  for (const delta of Object.values(log.statsDelta?.chars || {})) {
    const dates = Object.keys(delta?.byDate || {});
    if (dates.length === 1 && /^\d{4}-\d{2}-\d{2}$/.test(dates[0])) return dates[0];
  }
  return vttLogDateKey(log.createdAt);
}

const _COMBAT_ACTION_TYPES = new Set(['attack', 'attack-multi', 'cast', 'affliction-cast']);
const _actionFamily = type => String(type || '').startsWith('attack') ? 'attack' : 'cast';
const _actionLabel = log => String(log?.optLabel || log?.spellName || '').trim().toLocaleLowerCase('fr-FR');

function _sameHistoricalCombatAction(candidate, cluster) {
  const candidateTime = vttLogTimeMs(candidate.log?.createdAt);
  const clusterTime = cluster.lastTime;
  if (candidateTime == null || clusterTime == null) return false;
  const elapsed = Math.abs(candidateTime - clusterTime);
  const label = _actionLabel(candidate.log);
  if (!label || label !== cluster.label) return false;

  const family = _actionFamily(candidate.log?.type);
  // Un sort offensif / une affliction peut publier une annonce de cast puis sa
  // résolution d'attaque. Une famille ne peut apparaître qu'une fois dans ce
  // rapprochement : deux attaques successives restent donc deux actions.
  if (!cluster.families.has(family) && elapsed <= 45_000) return true;

  // Très anciennes AoE : une même résolution pouvait être publiée une fois par
  // cible sous forme d'attaques simples. Même d20 + même total dans une fenêtre
  // très courte identifient ces lignes comme une seule action.
  if (family !== 'attack' || elapsed > 2_500) return false;
  const previous = cluster.lastLog;
  return _actionFamily(previous?.type) === 'attack'
    && finite(candidate.log?.hitD20) && Number(candidate.log.hitD20) === Number(previous.hitD20)
    && (!finite(candidate.log?.hitTotal) || !finite(previous.hitTotal)
      || Number(candidate.log.hitTotal) === Number(previous.hitTotal));
}

function _canonicalCombatActionCounts(candidates = []) {
  const counts = new Map();
  const byCharacter = new Map();
  for (const candidate of candidates) {
    const list = byCharacter.get(candidate.id) || [];
    list.push(candidate);
    byCharacter.set(candidate.id, list);
  }

  for (const [id, entries] of byCharacter) {
    const explicitIds = new Set();
    const historical = [];
    for (const entry of entries) {
      const actionId = String(entry.log?.statsActionId || '').trim();
      if (actionId) explicitIds.add(actionId);
      else historical.push(entry);
    }

    const clusters = [];
    historical
      .sort((a, b) => (vttLogTimeMs(a.log?.createdAt) ?? 0) - (vttLogTimeMs(b.log?.createdAt) ?? 0))
      .forEach(candidate => {
        const family = _actionFamily(candidate.log?.type);
        const matching = [...clusters].reverse().find(cluster => _sameHistoricalCombatAction(candidate, cluster));
        if (matching) {
          matching.families.add(family);
          matching.lastTime = vttLogTimeMs(candidate.log?.createdAt);
          matching.lastLog = candidate.log;
          return;
        }
        clusters.push({
          label: _actionLabel(candidate.log),
          families: new Set([family]),
          lastTime: vttLogTimeMs(candidate.log?.createdAt),
          lastLog: candidate.log,
        });
      });
    counts.set(id, explicitIds.size + clusters.length);
  }
  return counts;
}

// Reconstruit les sommes absentes de l'ancien document `stats/main` à partir du
// journal VTT. Le journal reste la source détaillée ; les compteurs stats restent
// la source du nombre total de jets, critiques et échecs.
export function aggregateVttRollDetails(logs = [], {
  dateKeys = null,
  resolveCharacterId = null,
  hasManualCombatCorrection = null,
  isCharacterLogExcluded = null,
} = {}) {
  // `dateKeys` accepte désormais aussi les identifiants de séance VTT. Les
  // anciens logs sans identifiant continuent d'être filtrés par YYYY-MM-DD.
  const sessions = dateKeys ? new Set(dateKeys) : null;
  const byCharacter = {};
  const combatActionCandidates = [];
  const correctedTacticalActions = new Set();
  const seenLogs = new Set();
  let relevantLogs = 0;
  const resolve = (log, kind) => resolveCharacterId
    ? resolveCharacterId(log, kind)
    : (kind === 'attack' ? log?.sourceCharacterId || log?.statsOwnerId : log?.characterId) || '';
  const entryFor = id => (byCharacter[id] ??= {
    skills: {},
    combat: {
      canonicalActions: 0,
      attackActions: 0, hits: 0, crits: 0, fumbles: 0,
      attackRolls: 0, attackRollTotal: 0,
      attackResultRolls: 0, attackResultTotal: 0,
      supplementalRolls: 0, supplementalNaturalTotal: 0,
      supplementalResultRolls: 0, supplementalResultTotal: 0,
      supplementalCrits: 0, supplementalFumbles: 0,
      attackHist: emptyD20Histogram(), supplementalHist: emptyD20Histogram(),
      damageEvents: 0, damageTotal: 0, biggestHit: 0,
    },
  });

  for (const log of logs || []) {
    if (!isPublicStatsLog(log) || (log.id && seenLogs.has(log.id))) continue;
    if (log.id) seenLogs.add(log.id);
    const logSessionKey = statsLogKey(log);
    if (sessions && !sessions.has(logSessionKey)) continue;

    const save = savingThrowStats(log);
    if (save && log.statsSave && !isCharacterLogExcluded?.(log.characterId, logSessionKey, log)) {
      const entry = entryFor(log.characterId);
      recordD20(entry.saveHist ??= emptyD20Histogram(), log.d20);
      relevantLogs += 1;
      continue;
    }

    // Ancienne définition : toute zone offensive, attaque avec affliction ou
    // soin pouvait aussi incrémenter « tactique ». Les journaux conservent le
    // delta réellement appliqué : on retire uniquement ces faux positifs prouvés.
    // Les nouveaux journaux portent statsKinds ; pour les anciens, toute entrée
    // attack/attack-multi appartient déjà à Offense ou Soin et n'est pas tactique.
    const explicitTactical = typeof log.statsKinds?.tactical === 'boolean'
      ? log.statsKinds.tactical : null;
    const tacticalMustBeExcluded = explicitTactical === false
      || (explicitTactical == null && (log.type === 'attack' || log.type === 'attack-multi'));
    if (tacticalMustBeExcluded) {
      for (const [charId, delta] of Object.entries(log.statsDelta?.chars || {})) {
        const excess = Math.max(0, num(delta?.combat?.tacticalSpells));
        if (!excess || isCharacterLogExcluded?.(charId, logSessionKey, log)) continue;
        const actionKey = String(log.statsActionId || log.id || '').trim();
        const correctionKey = actionKey ? `${charId}:${actionKey}` : '';
        if (correctionKey && correctedTacticalActions.has(correctionKey)) continue;
        if (correctionKey) correctedTacticalActions.add(correctionKey);
        const combat = entryFor(charId).combat;
        combat.tacticalOvercounts = num(combat.tacticalOvercounts) + excess;
      }
    }

    // Les entrées principales sont corrélées après lecture du journal : certains
    // sorts ont historiquement publié un cast puis une attaque pour la même action.
    if (_COMBAT_ACTION_TYPES.has(log.type)) {
      const id = resolve(log, 'attack');
      if (id && !isCharacterLogExcluded?.(id, logSessionKey, log)) combatActionCandidates.push({ id, log });
    }

    if (log.type === 'roll' || log.type === 'craft') {
      const id = resolve(log, 'skill');
      if (id && isCharacterLogExcluded?.(id, logSessionKey, log)) continue;
      const natural = log.type === 'craft' ? log.d20 : log.rollRaw;
      const total = log.type === 'craft' ? log.total : log.rollResult;
      const craft = /^Forge(?:\s*·|$)/u.test(log.statLabel || '') ? log.statLabel : 'Artisanat';
      const skill = String(log.type === 'craft' ? craft : (log.rollSkill || '')).trim();
      if (!id || !skill || !validD20(natural) || !finite(total)) continue;
      const target = entryFor(id).skills[skill] ??= {
        trackedRolls: 0, naturalTotal: 0, resultTotal: 0, crits: 0, fumbles: 0,
        hist: emptyD20Histogram(),
      };
      target.trackedRolls += 1;
      target.naturalTotal += Number(natural);
      target.resultTotal += Number(total);
      target.crits += log.isCrit === true || (log.isCrit == null && Number(natural) === 20) ? 1 : 0;
      target.fumbles += log.isFumble === true || (log.isFumble == null && Number(natural) === 1) ? 1 : 0;
      recordD20(target.hist, natural);
      relevantLogs += 1;
      continue;
    }

    // Les soins utilisent eux aussi un d20 (critique = soin renforcé, échec
    // critique = sort raté). Ils ne doivent pas devenir des « attaques » dans
    // le taux de touche, mais comptent bien dans les temps forts critiques.
    if ((log.type === 'attack' || log.type === 'attack-multi') && log.isHeal && validD20(log.hitD20)) {
      const id = resolve(log, 'attack');
      if (!id || isCharacterLogExcluded?.(id, logSessionKey, log)) continue;
      const combat = entryFor(id).combat;
      combat.supplementalRolls += 1;
      combat.supplementalNaturalTotal += Number(log.hitD20);
      if (finite(log.hitTotal)) {
        combat.supplementalResultRolls += 1;
        combat.supplementalResultTotal += Number(log.hitTotal);
      }
      combat.supplementalCrits += log.isCrit === true || (log.isCrit == null && Number(log.hitD20) === 20) ? 1 : 0;
      combat.supplementalFumbles += log.isFumble === true || (log.isFumble == null && Number(log.hitD20) === 1) ? 1 : 0;
      recordD20(combat.supplementalHist, log.hitD20);
      relevantLogs += 1;
      continue;
    }

    // Les enchantements lancent un d20 sans passer par la branche attaque. Les
    // nouveaux logs portent des champs structurés ; les anciens restent lisibles
    // via leur libellé « 🎲 N 💥 RC » ou le marqueur castEC.
    if (log.type === 'cast') {
      const legacyMatch = String(log.castEffect || '').match(/^🎲\s*(\d+)/u);
      const castNatural = finite(log.castD20)
        ? Number(log.castD20)
        : legacyMatch ? Number(legacyMatch[1]) : (log.castEC === true ? 1 : null);
      if (validD20(castNatural)) {
        const id = resolve(log, 'attack');
        if (!id || isCharacterLogExcluded?.(id, logSessionKey, log)) continue;
        const combat = entryFor(id).combat;
        combat.supplementalRolls += 1;
        combat.supplementalNaturalTotal += castNatural;
        // Ces sorts sont résolus sur le dé seul (échec critique), sans toucher.
        combat.supplementalResultRolls += 1;
        combat.supplementalResultTotal += castNatural;
        combat.supplementalCrits += log.castIsCrit === true || (log.castIsCrit == null && castNatural === 20) || /💥\s*RC/u.test(String(log.castEffect || '')) ? 1 : 0;
        combat.supplementalFumbles += log.castIsFumble === true || log.castEC === true ? 1 : 0;
        recordD20(combat.supplementalHist, castNatural);
        relevantLogs += 1;
        continue;
      }
    }

    if ((log.type === 'attack' || log.type === 'attack-multi') && !log.isHeal && (log.autoHit || validD20(log.hitD20))) {
      const id = resolve(log, 'attack');
      const targets = log.type === 'attack-multi'
        ? (Array.isArray(log.targets) ? log.targets : [])
        : [log];
      if (!targets.length) continue;
      const actionHit = !log.shieldCancelled && targets.some(target => target?.hit) ? 1 : 0;
      const actionCrit = log.isCrit ? 1 : 0;
      const actionFumble = log.isFumble ? 1 : 0;
      const combat = id && !isCharacterLogExcluded?.(id, logSessionKey, log) ? entryFor(id).combat : null;
      if (combat && !log.autoHit) {
        combat.attackActions += 1;
        combat.hits += actionHit;
        combat.crits += actionCrit;
        combat.fumbles += actionFumble;
        combat.attackRolls += 1;
        combat.attackRollTotal += Number(log.hitD20);
        recordD20(combat.attackHist, log.hitD20);
        if (finite(log.hitTotal)) {
          combat.attackResultRolls += 1;
          combat.attackResultTotal += Number(log.hitTotal);
        }
      }

      // Les anciennes attaques multicibles incrémentaient ces compteurs une fois
      // par cible. Le delta conservé dans le journal permet de retirer précisément
      // cet excédent, même lorsque le journal chargé n'est qu'une fenêtre récente.
      const storedCombat = id ? log.statsDelta?.chars?.[id]?.combat : null;
      if (combat && storedCombat) {
        const expected = {
          attacks: 1,
          hits: actionHit,
          crits: actionCrit,
          fumbles: actionFumble,
          attackRolls: 1,
          attackRollTotal: Number(log.hitD20),
          attackResultRolls: finite(log.hitTotal) ? 1 : 0,
          attackResultTotal: finite(log.hitTotal) ? Number(log.hitTotal) : 0,
        };
        for (const [field, canonicalValue] of Object.entries(expected)) {
          const excess = num(storedCombat[field]) - (log.autoHit ? 0 : canonicalValue);
          if (excess > 0) {
            const corrections = (combat.actionOvercounts ??= {});
            corrections[field] = num(corrections[field]) + excess;
          }
        }
      }
      // Les anciens compteurs enregistraient les dégâts théoriques, même au-delà
      // des PV restants. Le journal conserve le snapshot avant l'action et les PV
      // après : on peut donc retirer précisément cet overkill, sans reconstruire
      // ni remplacer les statistiques qui ne figurent pas dans la fenêtre chargée.
      const actualTakenByCharacter = new Map();
      let actionDamage = 0;
      let actionDamageEvents = 0;
      let largestImpact = 0;
      for (const target of targets) {
        const targetId = target?.characterId || resolve(target, 'target');
        const tokenId = target?.tokenId || (log.type === 'attack' ? log.defenderTokenId : null);
        const beforeHp = tokenId ? log.undo?.tokens?.[tokenId]?.hp : null;
        const afterHp = target?.newHp;
        const rolledDamage = Math.max(0, num(target?.dmgTotal));
        const appliedDamage = log.shieldCancelled
          ? 0
          : finite(target?.dmgApplied)
            ? Math.min(Math.max(0, num(target.dmgApplied)), rolledDamage)
            : appliedDamageAmount({ beforeHp, afterHp, rolledDamage });
        actionDamage += appliedDamage;
        actionDamageEvents += appliedDamage > 0 ? 1 : 0;
        largestImpact = Math.max(largestImpact, appliedDamage);
        if (!targetId) continue;
        if (isCharacterLogExcluded?.(targetId, logSessionKey, log)) continue;
        const current = actualTakenByCharacter.get(targetId) || { damage: 0, events: 0 };
        current.damage += appliedDamage;
        current.events += appliedDamage > 0 ? 1 : 0;
        actualTakenByCharacter.set(targetId, current);
      }
      for (const [targetId, actual] of actualTakenByCharacter) {
        if (hasManualCombatCorrection?.(targetId, logSessionKey, 'taken')) continue;
        const stored = log.statsDelta?.chars?.[targetId]?.combat || {};
        const corrections = (entryFor(targetId).combat.receivedOvercounts ??= {});
        const recordedDamage = num(stored.dmgTaken);
        const recordedTotal = num(stored.damageTakenTotal);
        const recordedEvents = num(stored.damageTakenEvents);
        if (recordedDamage > actual.damage) corrections.dmgTaken = num(corrections.dmgTaken) + recordedDamage - actual.damage;
        if (recordedTotal > actual.damage) corrections.damageTakenTotal = num(corrections.damageTakenTotal) + recordedTotal - actual.damage;
        if (recordedEvents > actual.events) corrections.damageTakenEvents = num(corrections.damageTakenEvents) + recordedEvents - actual.events;
      }
      if (combat) {
        combat.damageEvents += actionDamageEvents;
        combat.damageTotal += actionDamage;
        combat.biggestHit = Math.max(combat.biggestHit, largestImpact);
        const storedAttacker = log.statsDelta?.chars?.[id]?.combat || {};
        const dealtCorrections = (combat.dealtOvercounts ??= {});
        const recordedDealt = num(storedAttacker.dmgDealt);
        const recordedDamageTotal = num(storedAttacker.damageTotal);
        const recordedDamageEvents = num(storedAttacker.damageEvents);
        const manualDamageDealt = !!hasManualCombatCorrection?.(id, logSessionKey, 'dealt');
        if (manualDamageDealt) combat.manualDamageDealt = true;
        if (!manualDamageDealt) {
          if (recordedDealt > actionDamage) dealtCorrections.dmgDealt = num(dealtCorrections.dmgDealt) + recordedDealt - actionDamage;
          if (recordedDamageTotal > actionDamage) dealtCorrections.damageTotal = num(dealtCorrections.damageTotal) + recordedDamageTotal - actionDamage;
          if (recordedDamageEvents > actionDamageEvents) dealtCorrections.damageEvents = num(dealtCorrections.damageEvents) + recordedDamageEvents - actionDamageEvents;
        }
        if (!Object.keys(dealtCorrections).length) delete combat.dealtOvercounts;
      }
      relevantLogs += 1;
    }
  }

  for (const [id, count] of _canonicalCombatActionCounts(combatActionCandidates)) {
    entryFor(id).combat.canonicalActions = count;
  }

  return { byCharacter, relevantLogs };
}

// Fusionne des rollups déjà calculés (une séance, plusieurs séances, campagne).
// Les compteurs s'additionnent, les drapeaux s'agrègent et les records restent
// des maxima. Cela permet de conserver l'historique détaillé sans relire chaque
// entrée de vttLog à chaque ouverture de la page Statistiques.
export function mergeVttRollDetails(details = []) {
  const mergeNode = (target, source, key = '') => {
    for (const [childKey, value] of Object.entries(source || {})) {
      if (Array.isArray(value)) {
        const current = Array.isArray(target[childKey]) ? target[childKey] : [];
        target[childKey] = Array.from({ length: Math.max(current.length, value.length) }, (_, index) =>
          num(current[index]) + num(value[index]));
      } else if (typeof value === 'number') {
        target[childKey] = childKey === 'biggestHit'
          ? Math.max(Number(target[childKey]) || 0, value)
          : (Number(target[childKey]) || 0) + value;
      } else if (typeof value === 'boolean') {
        target[childKey] = !!target[childKey] || value;
      } else if (value && typeof value === 'object' && !Array.isArray(value)) {
        target[childKey] ??= {};
        mergeNode(target[childKey], key === 'skills' ? skillCounters(value) : value, childKey);
      }
    }
    return target;
  };
  const out = { byCharacter: {}, relevantLogs: 0 };
  for (const detail of details || []) {
    out.relevantLogs += Number(detail?.relevantLogs) || 0;
    mergeNode(out.byCharacter, detail?.byCharacter || {});
  }
  return out;
}

/**
 * Met à jour le résumé historique des stats (statsRollups/main → `scopes`)
 * après une suppression ou une correction, SANS relire le journal VTT.
 * `scopes` = { '*': campagne, [cléSéance]: détail } ; le détail d'une séance ne
 * dépend que de ses propres journaux, donc :
 *  - supprimer des séances   → retirer leurs clés ;
 *  - supprimer un personnage → le retirer de chaque séance ;
 *  - supprimer 1 séance d'un personnage → le retirer de cette séance ;
 *  - correction manuelle de dégâts → la séance ne corrige plus ces dégâts
 *    d'après le journal (même règle que aggregateVttRollDetails).
 * La campagne ('*') est ensuite recalculée par fusion des séances restantes,
 * comme le sont déjà les vues par mission ou par acte.
 * Fonction pure : renvoie de nouveaux scopes, ne modifie pas l'entrée.
 */
export function patchStatsRollupScopes(scopes = {}, {
  removeSessions = [], removeCharacter = null, removeCharacterSession = null, manualCorrection = null,
} = {}) {
  const next = jsonClone(scopes || {});
  for (const key of removeSessions || []) if (key && key !== '*') delete next[key];
  const units = () => Object.keys(next).filter(key => key !== '*');
  if (removeCharacter) {
    for (const key of units()) delete next[key]?.byCharacter?.[removeCharacter];
  }
  if (removeCharacterSession?.charId && removeCharacterSession?.key) {
    delete next[removeCharacterSession.key]?.byCharacter?.[removeCharacterSession.charId];
  }
  if (manualCorrection?.charId && manualCorrection?.key) {
    const combat = next[manualCorrection.key]?.byCharacter?.[manualCorrection.charId]?.combat;
    if (combat) {
      if (manualCorrection.taken) delete combat.receivedOvercounts;
      if (manualCorrection.dealt) { combat.manualDamageDealt = true; delete combat.dealtOvercounts; }
    }
  }
  next['*'] = mergeVttRollDetails(units().map(key => next[key]));
  return next;
}

// Si un ancien journal contient plus de jets que le compteur, impossible de
// savoir lesquels retenir. Ne jamais fabriquer une somme par règle de trois.
function coveredHistogram(hist, count, sum) {
  const values = emptyD20Histogram().map((_, i) => num(hist?.[i]));
  if (values.some(n => !Number.isInteger(n) || n < 0)) return emptyD20Histogram();
  const remaining = count - values.reduce((a,b) => a+b,0);
  const knownSum = values.reduce((a,b,i) => a + b * (i+1),0);
  // Même nombre de dés après une annulation suivie d'un nouveau jet :
  // les anciennes faces ne sont pas valides si leur somme est désormais impossible.
  if (remaining < 0 || (finite(sum) && !validNaturalAggregate(Number(sum) - knownSum, remaining))) {
    return emptyD20Histogram();
  }
  return values;
}

// Les anciennes séances ne portent pas toujours le résultat après bonus.
// Conserver son propre dénominateur AVANT d'additionner plusieurs séances.
function knownSkillResults(value) {
  if (!finite(value.resultTotal)) return 0;
  const n = num(value.resultRolls ?? value.trackedRolls);
  if (!Number.isInteger(n) || n < 1 || n > num(value.rolls ?? value.trackedRolls)) return 0;
  return value.resultRolls != null || validNaturalAggregate(value.naturalTotal, n) ? n : 0;
}

export function skillCounters(value) {
  const resultRolls = knownSkillResults(value);
  return { ...value, resultRolls, resultTotal: resultRolls ? num(value.resultTotal) : 0 };
}

export function mergeTrackedSkillStats(current = {}, fromLog = {}) {
  const logRolls = num(fromLog.trackedRolls);
  const trackedRolls = num(current.rolls) >= logRolls ? logRolls : 0;
  const merged = { ...current };
  const currentTrackedRolls = num(current.trackedRolls);
  const currentNaturalValid = currentTrackedRolls <= num(current.rolls) && validNaturalAggregate(current.naturalTotal, currentTrackedRolls);
  if (trackedRolls && validNaturalAggregate(fromLog.naturalTotal, trackedRolls)
    && (trackedRolls >= currentTrackedRolls || !currentNaturalValid)) {
    merged.trackedRolls = trackedRolls;
    merged.naturalTotal = num(fromLog.naturalTotal);
  } else if (!currentNaturalValid) {
    merged.trackedRolls = 0;
    merged.naturalTotal = 0;
  }
  const currentResults = knownSkillResults(current);
  const logResults = trackedRolls ? knownSkillResults(fromLog) : 0;
  const results = Math.max(currentResults, logResults);
  if (results) merged.resultTotal = num((logResults >= currentResults ? fromLog : current).resultTotal);
  else delete merged.resultTotal;
  if (results !== num(merged.trackedRolls)) merged.resultRolls = results;
  else delete merged.resultRolls;
  // Si chaque jet enregistré pour cette compétence existe dans le journal, ce
  // dernier est aussi la source fiable de leur attribution critique par perso.
  if (logRolls > 0 && logRolls === num(current.rolls)) {
    merged.crits = num(fromLog.crits);
    merged.fumbles = num(fromLog.fumbles);
  }
  merged.hist = coveredHistogram(fromLog.hist, merged.trackedRolls || 0, merged.naturalTotal);
  return merged;
}

export function mergeTrackedCombatStats(current = {}, fromLog = {}) {
  const merged = { ...current };
  // On ne remplace jamais les totaux de campagne par le journal, qui peut être
  // partiel ou en cache. On retire seulement les doublons multicibles prouvés.
  for (const [field, excess] of Object.entries(fromLog.actionOvercounts || {})) {
    merged[field] = Math.max(0, num(merged[field]) - num(excess));
  }
  for (const [field, excess] of Object.entries(fromLog.receivedOvercounts || {})) {
    merged[field] = Math.max(0, num(merged[field]) - num(excess));
  }
  for (const [field, excess] of Object.entries(fromLog.dealtOvercounts || {})) {
    merged[field] = Math.max(0, num(merged[field]) - num(excess));
  }
  // Correction d'affichage rétroactive : ne modifie pas le journal ni les
  // compteurs Firestore, mais retire les attaques/soins anciennement classés
  // tactiques dès que leur delta est prouvé par le journal complet.
  const tacticalOvercount = num(fromLog.tacticalOvercounts);
  if (tacticalOvercount > 0) {
    merged.tacticalSpells = Math.max(0, num(merged.tacticalSpells) - tacticalOvercount);
  }
  const damageTakenCorrection = num(fromLog.receivedOvercounts?.dmgTaken);
  const damageDealtCorrection = num(fromLog.dealtOvercounts?.dmgDealt);
  if (damageTakenCorrection > 0) merged.damageTakenCorrection = damageTakenCorrection;
  if (damageDealtCorrection > 0) merged.damageDealtCorrection = damageDealtCorrection;
  const logActions = num(fromLog.attackActions);
  if (logActions > 0 && logActions === num(merged.attacks)) {
    merged.hits = num(fromLog.hits);
    merged.crits = num(fromLog.crits);
    merged.fumbles = num(fromLog.fumbles);
  }
  const attacks = Math.max(0, num(merged.attacks));
  const logAttackRolls = num(fromLog.attackRolls);
  const recent = num(merged.attackRolls);
  const currentValid = recent <= attacks && validNaturalAggregate(merged.attackRollTotal, recent);
  if (logAttackRolls && logAttackRolls <= attacks && validNaturalAggregate(fromLog.attackRollTotal, logAttackRolls)
    && (logAttackRolls >= recent || !currentValid)) {
    merged.attackRolls = logAttackRolls;
    merged.attackRollTotal = num(fromLog.attackRollTotal);
  } else if (!currentValid) {
    merged.attackRolls = 0;
    merged.attackRollTotal = 0;
  }
  const logResultRolls = num(fromLog.attackResultRolls);
  const currentResultsValid = num(merged.attackResultRolls) <= attacks && (!num(merged.attackResultRolls) || finite(merged.attackResultTotal));
  if (logResultRolls && logResultRolls <= attacks && finite(fromLog.attackResultTotal) && (logResultRolls >= num(merged.attackResultRolls) || !currentResultsValid)) {
    merged.attackResultRolls = logResultRolls;
    merged.attackResultTotal = num(fromLog.attackResultTotal);
  } else if (!currentResultsValid) {
    merged.attackResultRolls = 0;
    merged.attackResultTotal = 0;
  }
  // Après annulation, un ancien résumé peut encore contenir le coup retiré.
  const possibleDamage = !finite(merged.dmgDealt) || num(fromLog.damageTotal) <= num(merged.dmgDealt);
  if (possibleDamage && !fromLog.manualDamageDealt && num(fromLog.damageEvents) > num(current.damageEvents)) {
    merged.damageEvents = num(fromLog.damageEvents);
    merged.damageTotal = num(fromLog.damageTotal);
  }
  // Le journal complet est la preuve action par action. Il doit remplacer les
  // anciens records campagne parfois calculés sur une AoE ou un snapshot de PV.
  // Un extrait qui contient autant de frappes que l'ancien compteur mais
  // pas tous les dégâts ne doit pas faire disparaître un record antérieur.
  const fullRecord = possibleDamage && num(fromLog.biggestHit) > 0
    && num(fromLog.damageEvents) > 0 && num(fromLog.damageEvents) >= num(merged.damageEvents)
    && (!finite(merged.dmgDealt) || num(fromLog.damageTotal) === num(merged.dmgDealt))
    && (num(current.damageEvents) > 0 || num(fromLog.attackActions) >= num(current.attacks));
  merged.biggestHit = fullRecord
    ? num(fromLog.biggestHit)
    : Math.max(num(current.biggestHit), possibleDamage ? num(fromLog.biggestHit) : 0);
  // Un impact unique couvrant tous les dégâts donne le montant exact, même
  // si l’ancien maximum est en retard. Une seule attaque, elle, peut avoir
  // plusieurs cibles et ne suffit jamais à justifier cette déduction.
  if (finite(merged.dmgDealt)) {
    const total = Math.max(0, num(merged.dmgDealt));
    if (!fullRecord && num(merged.damageEvents) === 1 && num(merged.damageTotal) === total) merged.biggestHit = total;
    else if (merged.biggestHit > total) merged.biggestHit = 0;
  }
  if (finite(merged.dmgTaken) && num(merged.biggestTaken) > num(merged.dmgTaken)) {
    merged.biggestTaken = merged.damageTakenEvents === 1 && merged.damageTakenTotal === merged.dmgTaken ? merged.dmgTaken : 0;
  }
  const logSupplementalRolls = num(fromLog.supplementalRolls);
  const currentSupplementalRolls = num(current.supplementalRolls);
  const currentSupplementalValid = validNaturalAggregate(current.supplementalNaturalTotal, currentSupplementalRolls);
  // Un lancer suivi au d20 correspond à un seul sort : un ancien résumé
  // ne peut en rétablir davantage que les lancements encore présents.
  const possibleCasts = !finite(current.spellsCast) || logSupplementalRolls <= num(current.spellsCast);
  if (possibleCasts && logSupplementalRolls && validNaturalAggregate(fromLog.supplementalNaturalTotal, logSupplementalRolls)
    && (logSupplementalRolls > currentSupplementalRolls || !currentSupplementalValid
      || (logSupplementalRolls === currentSupplementalRolls && num(fromLog.supplementalResultRolls) >= num(current.supplementalResultRolls)))) {
    for (const field of [
      'supplementalRolls', 'supplementalNaturalTotal',
      'supplementalResultRolls', 'supplementalResultTotal',
      'supplementalCrits', 'supplementalFumbles',
    ]) merged[field] = num(fromLog[field]);
  } else if (!currentSupplementalValid) {
    for (const field of [
      'supplementalRolls', 'supplementalNaturalTotal',
      'supplementalResultRolls', 'supplementalResultTotal',
      'supplementalCrits', 'supplementalFumbles',
    ]) merged[field] = 0;
  }
  merged.attackHist = coveredHistogram(fromLog.attackHist, merged.attackRolls || 0, merged.attackRollTotal);
  merged.supplementalHist = coveredHistogram(fromLog.supplementalHist, merged.supplementalRolls || 0, merged.supplementalNaturalTotal);
  return merged;
}

export function statsAverage(total, count, digits = 1) {
  const safeCount = num(count);
  if (safeCount <= 0) return null;
  const factor = 10 ** Math.max(0, digits);
  return Math.round((num(total) / safeCount) * factor) / factor;
}

export function normalizeSkillStats(name, value = {}) {
  const rolls = Math.max(0, num(value.rolls));
  const rawTrackedRolls = Math.max(0, num(value.trackedRolls));
  const detailValid = rawTrackedRolls <= rolls && validNaturalAggregate(value.naturalTotal, rawTrackedRolls);
  const trackedRolls = detailValid ? rawTrackedRolls : 0;
  const results = knownSkillResults(value);
  const crits = Math.min(rolls, count(value.crits));
  const fumbles = Math.min(rolls, count(value.fumbles));
  return {
    sk: name,
    rolls,
    trackedRolls,
    crits,
    fumbles,
    naturalTotal: detailValid ? num(value.naturalTotal) : 0,
    ...(results !== trackedRolls ? { resultRolls:results } : {}),
    resultTotal: results ? num(value.resultTotal) : 0,
    naturalAvg: detailValid ? statsAverage(value.naturalTotal, trackedRolls) : null,
    resultAvg: statsAverage(value.resultTotal, results),
    critRate: rolls ? Math.round(crits / rolls * 100) : 0,
    fumbleRate: rolls ? Math.round(fumbles / rolls * 100) : 0,
    hist: Array.isArray(value.hist) ? value.hist.slice(0, 20).map(num) : emptyD20Histogram(),
  };
}

export function aggregateSkillAverages(rows = []) {
  const bySkill = new Map();
  let rolls = 0;
  let trackedRolls = 0, resultRolls = 0;
  let naturalTotal = 0;
  let resultTotal = 0;
  let crits = 0;
  let fumbles = 0;
  const hist = emptyD20Histogram();

  rows.forEach(row => {
    (row.perSkill || []).forEach(skill => {
      const current = bySkill.get(skill.sk) || {
        sk: skill.sk, rolls: 0, trackedRolls: 0, crits: 0, fumbles: 0,
        naturalTotal: 0, resultTotal: 0, hist: emptyD20Histogram(),
      };
      for (const key of ['rolls', 'trackedRolls', 'crits', 'fumbles', 'naturalTotal', 'resultTotal']) {
        current[key] += num(skill[key]);
      }
      const results = num(skill.resultRolls ?? skill.trackedRolls);
      current.resultRolls = num(current.resultRolls) + results;
      resultRolls += results;
      current.hist = current.hist.map((value, index) => value + num(skill.hist?.[index]));
      bySkill.set(skill.sk, current);
      rolls += num(skill.rolls);
      trackedRolls += num(skill.trackedRolls);
      naturalTotal += num(skill.naturalTotal);
      resultTotal += num(skill.resultTotal);
      crits += num(skill.crits);
      fumbles += num(skill.fumbles);
      for (let index = 0; index < 20; index += 1) hist[index] += num(skill.hist?.[index]);
    });
  });

  const decorate = skill => ({
    ...skill,
    naturalAvg: statsAverage(skill.naturalTotal, skill.trackedRolls),
    resultAvg: statsAverage(skill.resultTotal, skill.resultRolls),
    critRate: skill.rolls ? Math.round(skill.crits / skill.rolls * 100) : 0,
    fumbleRate: skill.rolls ? Math.round(skill.fumbles / skill.rolls * 100) : 0,
  });

  return {
    rolls,
    trackedRolls, resultRolls,
    naturalTotal,
    resultTotal,
    crits,
    fumbles,
    naturalAvg: statsAverage(naturalTotal, trackedRolls),
    resultAvg: statsAverage(resultTotal, resultRolls),
    coverage: rolls ? Math.round(trackedRolls / rolls * 100) : 0,
    hist,
    perSkill: [...bySkill.values()].map(decorate)
      .sort((a, b) => (b.trackedRolls - a.trackedRolls) || (b.rolls - a.rolls) || a.sk.localeCompare(b.sk, 'fr')),
  };
}

// Le journal fournit des faces ; les compteurs fournissent le volume. Une
// ligne partielle ne doit ni effacer un jet ni transformer un inconnu en zéro.
const count = n => Math.max(0, Math.trunc(num(n)));

function rollSample({ rolls, trackedRolls, resultRolls, naturalTotal, resultTotal, crits, fumbles, hist }) {
  rolls = count(rolls);
  const known = Math.min(rolls, count(trackedRolls));
  const natural = validNaturalAggregate(naturalTotal, known) ? known : 0;
  const results = finite(resultTotal) ? Math.min(rolls, count(resultRolls ?? natural)) : 0;
  return {
    rolls, trackedRolls: natural, resultTrackedRolls: results,
    naturalTotal: natural ? num(naturalTotal) : 0, resultTotal: results ? num(resultTotal) : 0,
    crits: Math.min(rolls, count(crits)), fumbles: Math.min(rolls, count(fumbles)),
    hist: coveredHistogram(hist, natural, naturalTotal),
  };
}

// Une moyenne est toujours recalculée sur les sommes brutes, avec son propre
// dénominateur (dé naturel ou résultat final). Les JS ont un succès, pas une RC.
export function sumRollSamples(samples = []) {
  const sums = { rolls: 0, trackedRolls: 0, resultTrackedRolls: 0, naturalTotal: 0, resultTotal: 0, crits: 0, fumbles: 0 };
  const fields = Object.keys(sums);
  const hist = emptyD20Histogram();
  let saveRolls = 0, passed = 0, twenties = 0, ones = 0;
  for (const sample of samples) {
    for (const key of fields) sums[key] += num(sample?.[key]);
    for (let i = 0; i < 20; i++) hist[i] += num(sample?.hist?.[i]);
    saveRolls += num(sample?.saveRolls);
    passed += num(sample?.passed);
    twenties += num(sample?.twenties);
    ones += num(sample?.ones);
  }
  const eligible = sums.rolls - saveRolls;
  return {
    ...sums, hist,
    ...(saveRolls ? { saveRolls, passed, twenties, ones } : {}),
    naturalAvg: statsAverage(sums.naturalTotal, sums.trackedRolls),
    resultAvg: statsAverage(sums.resultTotal, sums.resultTrackedRolls),
    critRate: eligible ? Math.round(sums.crits / eligible * 100) : null,
    fumbleRate: eligible ? Math.round(sums.fumbles / eligible * 100) : null,
    coverage: sums.rolls ? Math.round(sums.trackedRolls / sums.rolls * 100) : 0,
    resultCoverage: sums.rolls ? Math.round(sums.resultTrackedRolls / sums.rolls * 100) : 0,
  };
}

export function rollFamilies(skills = {}, combat = {}, supplemental = {}, saves = {}) {
  const saveRolls = count(saves.rolls);
  return {
    skills: rollSample(skills),
    attacks: rollSample({
      rolls: combat.attacks, trackedRolls: combat.attackRolls, resultRolls: combat.attackResultRolls,
      naturalTotal: combat.attackRollTotal, resultTotal: combat.attackResultTotal,
      crits: combat.crits, fumbles: combat.fumbles, hist: combat.attackHist,
    }),
    spells: rollSample({ ...supplemental, trackedRolls: supplemental.trackedRolls ?? supplemental.rolls }),
    saves: {
      ...rollSample({ ...saves, trackedRolls: saveRolls, crits: 0, fumbles: 0 }),
      saveRolls, passed: Math.min(saveRolls, count(saves.passed)),
      twenties: count(saves.twenties), ones: count(saves.ones),
    },
  };
}

export function aggregateActionAverages(skills, combat, supplemental, saves) {
  const families = rollFamilies(skills, combat, supplemental, saves);
  return {
    ...sumRollSamples(Object.values(families)),
    skillRolls: families.skills.rolls,
    combatRolls: families.attacks.rolls,
    supplementalRolls: families.spells.rolls,
  };
}

// Renvoie tous les premiers ex æquo d'une métrique positive. Centraliser ce
// choix évite que les cartes « Temps forts » retombent silencieusement sur le
// premier personnage après un simple sort().
export function topStatTies(rows = [], valueOf = () => 0, { minimum = 0 } = {}) {
  const scored = (rows || []).map(row => ({ row, value: num(valueOf(row)) }))
    .filter(entry => entry.value > minimum);
  const value = Math.max(0, ...scored.map(entry => entry.value));
  return {
    value,
    winners: value > minimum ? scored.filter(entry => entry.value === value).map(entry => entry.row) : [],
  };
}

export function combatAverages(combat = {}) {
  const damageEvents = num(combat.damageEvents);
  const damageTakenEvents = num(combat.damageTakenEvents);
  const attackRolls = num(combat.attackRolls);
  const attackResultRolls = num(combat.attackResultRolls);
  const historicalDamageEvents = num(combat.hits);
  const historicalDamageTakenEvents = Math.max(0, num(combat.attacksTaken) - num(combat.attacksAvoided));
  return {
    damageEvents: damageEvents || historicalDamageEvents,
    damageAverage: damageEvents
      ? statsAverage(combat.damageTotal, damageEvents)
      : statsAverage(combat.dmgDealt, historicalDamageEvents),
    damageAverageEstimated: damageEvents <= 0 && historicalDamageEvents > 0,
    damageTakenEvents: damageTakenEvents || historicalDamageTakenEvents,
    damageTakenAverage: damageTakenEvents
      ? statsAverage(combat.damageTakenTotal, damageTakenEvents)
      : statsAverage(combat.dmgTaken, historicalDamageTakenEvents),
    damageTakenAverageEstimated: damageTakenEvents <= 0 && historicalDamageTakenEvents > 0,
    attackRolls,
    attackNaturalAverage: statsAverage(combat.attackRollTotal, attackRolls),
    attackResultRolls,
    attackResultAverage: statsAverage(combat.attackResultTotal, attackResultRolls),
  };
}

// Conserver la chronologie de la source, y compris les séances d'une même journée.
// null signifie « campagne entière » (les compteurs anciens non datés sont alors
// légitimes) ; [] signifie « aucun résultat », jamais un retour à toute la campagne.
export function statsPeriod({ keys, dates = null, groups, groupOf, players, rowsFor }) {
  const within = dates == null ? null : new Set(dates);
  const candidates = within ? keys.filter(key => within.has(key)) : keys;
  const grouped = groups?.size ? candidates.filter(key => groups.has(groupOf(key))) : candidates;
  const sessions = grouped.filter(key => rowsFor(key).some(row => !players?.size || players.has(row.id)));
  return { candidates, grouped, sessions, scope: within || groups?.size ? sessions : null };
}
