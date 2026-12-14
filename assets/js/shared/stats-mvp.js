const AXES = {
  offense:    { label:'Dégâts',      reference:100, floor:1 },
  support:    { label:'Soutien',     reference:60,  floor:12 },
  protection: { label:'Défense',     reference:48,  floor:12 },
  skill:      { label:'Compétences', reference:30,  floor:15, limit:100 },
};

// Repères par défaut de chaque axe (valeurs historiques codées en dur). Servent
// de repli quand le calibrage automatique manque de données comparables.
export const DEFAULT_REFERENCES = Object.fromEntries(
  Object.entries(AXES).map(([key, meta]) => [key, meta.reference]),
);
// En dessous de ce nombre d'échantillons positifs sur un axe, on garde le repère
// par défaut : une médiane sur 1-2 valeurs serait trop instable pour recalibrer.
const MIN_CALIBRATION_SAMPLES = 3;

const AXIS_WEIGHTS = [1, 0.20, 0.05, 0];
const AXIS_SOFT_CAPS = [
  { upTo: 100, multiplier: 1 },
  { upTo: 150, multiplier: 0.50 },
  { upTo: 250, multiplier: 0.25 },
  { upTo: 500, multiplier: 0.10 },
  { upTo: Infinity, multiplier: 0.05 },
];

const CONTRIBUTIONS = Object.freeze({
  damage:     { label:'Dégâts infligés', singular:'dégât infligé', coef:1 },
  heal:       { label:'PV rendus', singular:'PV rendu', coef:1 },
  mana:       { label:'PM rendus', singular:'PM rendu', coef:1 },
  tactical:   { label:'Soutiens ou contrôles', singular:'soutien ou contrôle', coef:12 },
  avoided:    { label:'Attaques évitées', singular:'attaque évitée', coef:12 },
  held:       { label:'Autres attaques reçues', singular:'autre attaque reçue', coef:3 },
  skillRolls: { label:'Tests hors échec critique', singular:'test hors échec critique', coef:5 },
});

// Source unique pour l'explication affichée aux joueurs. Les composants et
// coefficients ci-dessous sont aussi ceux consommés par buildMvpRawProfile.
export const MVP_AXIS_GUIDE = Object.freeze({
  offense: {
    summary: 'Seuls les PV retirés comptent. Pas de bonus pour les critiques, les K.O. ou les records.',
    contributions: [CONTRIBUTIONS.damage],
  },
  support: {
    summary: 'Soins effectifs, mana rendu et actions de soutien ou de contrôle.',
    note: 'Un même sort peut avoir plusieurs effets. On prend le plus grand des trois compteurs : soutien, affliction, contrôle.',
    contributions: [CONTRIBUTIONS.heal, CONTRIBUTIONS.mana, CONTRIBUTIONS.tactical],
  },
  protection: {
    summary: 'Éviter une attaque rapporte davantage que la subir. Les PV perdus ne rapportent rien.',
    contributions: [CONTRIBUTIONS.avoided, CONTRIBUTIONS.held],
  },
  skill: {
    summary: 'Les tests mesurent la participation, pas la réussite : leur difficulté n’est pas toujours connue.',
    note: 'Indice plafonné à 100. Les sauvegardes et le jeu de rôle sans jet ne sont pas notés.',
    contributions: [CONTRIBUTIONS.skillRolls],
  },
});

export const MVP_SCORING_GUIDE = Object.freeze({
  axes: AXES,
  axisWeights: [...AXIS_WEIGHTS],
  softCaps: AXIS_SOFT_CAPS.map(tier => ({ ...tier })),
  minimumCalibrationSamples: MIN_CALIBRATION_SAMPLES,
});

const num = value => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;
const rounded = value => Math.round((Number(value) || 0) * 10) / 10;

function median(values = []) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return 0;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function contributionPart(key, count) {
  const part = CONTRIBUTIONS[key];
  return { ...part, count, points:count * part.coef };
}

/**
 * Rendements décroissants d'un axe, sans plafond dur : 100 % jusqu'au repère,
 * puis 50 %, 25 %, 10 % et enfin 5 %. Une spécialisation exceptionnelle reste
 * récompensée, mais un volume extrême ne redevient pas dominant linéairement.
 */
export function scoreMvpAxis(baseIndex = 0) {
  let previous = 0;
  let score = 0;
  const value = num(baseIndex);
  for (const tier of AXIS_SOFT_CAPS) {
    if (value <= previous) break;
    const width = Math.min(value, tier.upTo) - previous;
    score += width * tier.multiplier;
    previous = tier.upTo;
  }
  return rounded(score);
}

/**
 * Profil brut d'un personnage. Chaque événement n'appartient qu'à un axe :
 * les critiques, KO et records restent des distinctions, pas un second paiement
 * des dégâts déjà comptés.
 */
export function buildMvpRawProfile(row = {}) {
  const combat = row.combat || {};
  const damage = num(combat.dmgDealt);
  const heal = num(combat.heal);
  const mana = num(combat.manaHealed);
  // `tacticalSpells` historique inclut aussi les zones offensives. Le MVP ne
  // retient que les catégories qui représentent réellement une aide/entrave.
  const tacticalActions = Math.max(
    num(combat.supportSpells),
    num(combat.afflictionSpells),
    num(combat.controlSpells),
  );
  const attacksTaken = num(combat.attacksTaken);
  const attacksAvoided = Math.min(attacksTaken, num(combat.attacksAvoided));
  const attacksHeld = Math.max(0, attacksTaken - attacksAvoided);
  // Le DD des tests de compétence n’est pas systématiquement enregistré.
  // Seul l’échec critique est certain. L’indice est plafonné après calibrage.
  const skillRolls = Math.max(0, num(row.sRolls) - num(row.sFumbles));

  const axis = (key, parts, evidence) => ({
    key,
    ...AXES[key],
    parts: parts.filter(item => item.count > 0 && item.points > 0),
    raw: parts.reduce((sum, item) => sum + item.points, 0),
    evidence,
  });

  return {
    id: row.id,
    name: row.name || '?',
    axes: {
      offense: axis('offense', [
        contributionPart('damage', damage),
      ], Math.max(num(combat.attacks), damage > 0 ? 1 : 0)),
      support: axis('support', [
        contributionPart('heal', heal),
        contributionPart('mana', mana),
        contributionPart('tactical', tacticalActions),
      ], tacticalActions + (heal > 0 ? 1 : 0) + (mana > 0 ? 1 : 0)),
      protection: axis('protection', [
        contributionPart('avoided', attacksAvoided),
        contributionPart('held', attacksHeld),
      ], attacksTaken),
      skill: axis('skill', [
        contributionPart('skillRolls', skillRolls),
      ], skillRolls),
    },
  };
}

/**
 * Repères adaptatifs : pour chaque axe, la médiane des contributions brutes
 * RÉELLEMENT produites (échantillons positifs uniquement) sur le périmètre
 * fourni. Un axe « facile à remplir » (p.ex. quelques jets de compétence) voit
 * ainsi son repère monter et cesse d'écraser mécaniquement les autres axes ;
 * l'offense se recale sur l'échelle de dégâts réelle du groupe. Le repère par
 * défaut sert de repli tant qu'il n'y a pas assez d'échantillons comparables.
 *
 * NB : ce calibrage est global au périmètre calculé (il fixe une échelle commune
 * partagée par tous), pas une comparaison entre coéquipiers d'une même séance.
 */
export function calibrateReferences(rows = []) {
  const profiles = rows.map(buildMvpRawProfile);
  const refs = {};
  for (const [key, axis] of Object.entries(AXES)) {
    const positives = profiles.map(profile => profile.axes[key].raw).filter(value => value > 0);
    // Une attaque reçue ou un test isolé ne doit pas valoir d’emblée 100.
    refs[key] = positives.length >= MIN_CALIBRATION_SAMPLES
      ? Math.max(axis.floor, rounded(median(positives)))
      : DEFAULT_REFERENCES[key];
  }
  return refs;
}

function confidenceForSession(entries) {
  const primaryEvidence = entries[0]?.evidence || 0;
  if (primaryEvidence >= 3) return { level: 'high', label: 'Fiable', reason: 'activité suffisante sur l’axe principal' };
  if (primaryEvidence >= 1) return { level: 'medium', label: 'À confirmer', reason: 'peu d’actions sur l’axe principal' };
  return { level: 'low', label: 'Fragile', reason: 'données insuffisantes' };
}

function weightEntries(entries) {
  const sorted = [...entries].sort((a, b) => (b.normalized - a.normalized) || a.key.localeCompare(b.key));
  sorted.forEach((entry, index) => {
    entry.axisRank = index + 1;
    entry.dampener = AXIS_WEIGHTS[index] ?? 0;
    entry.points = rounded(entry.normalized * entry.dampener);
  });
  return sorted;
}

// Les séances sans contribution mesurable n’inventent pas de score. En revanche,
// une séance d’attaques toutes ratées ne doit pas disparaître de la moyenne.
export function scoreMvpSession(rows = [], references = DEFAULT_REFERENCES, { keepMisses = false } = {}) {
  const profiles = rows.filter(row => !keepMisses || row.sRolls > 0 || ['attacks', 'attacksTaken', 'dmgDealt',
    'heal', 'manaHealed', 'supportSpells', 'controlSpells', 'afflictionSpells'].some(key => row.combat?.[key] > 0))
    .map(buildMvpRawProfile);

  return profiles.map(profile => {
    const entries = weightEntries(Object.values(profile.axes).map(axis => {
      const reference = num(references[axis.key]) || axis.reference;
      const baseNormalized = rounded(axis.raw / reference * 100);
      return {
        ...axis,
        reference,
        children: axis.parts,
        baseNormalized,
        normalized: Math.min(axis.limit ?? Infinity, scoreMvpAxis(baseNormalized)),
      };
    }));
    const gained = rounded(entries.reduce((sum, entry) => sum + entry.points, 0));
    const score = Math.round(gained);
    return {
      id: profile.id,
      name: profile.name,
      score,
      eligible: score > 0,
      details: {
        mode: 'session',
        score,
        gained,
        lost: 0,
        entries,
        sessionCount: 1,
        confidence: confidenceForSession(entries),
      },
    };
  }).filter(result => keepMisses || result.score > 0)
    .sort((a, b) => (b.score - a.score) || String(a.name).localeCompare(String(b.name), 'fr'));
}

// Même poids pour chaque mission : on note les séances, on fait la moyenne
// par mission jouée puis la médiane des missions (et non celle de chaque rôle).
// Une séance non reliée à la trame compte comme une unité indépendante.
export function scoreMvpCampaign(sessionRows = [], references = DEFAULT_REFERENCES) {
  const byCharacter = new Map();
  const units = new Set();
  for (const [index, session] of sessionRows.entries()) {
    const key = session.key || session.date || '';
    const unit = session.missionId ? `mission:${session.missionId}` : `session:${key || index}`;
    const scores = scoreMvpSession(session.rows || [], references, { keepMisses:true });
    if (scores.length) units.add(unit);
    for (const { id, name, score, details } of scores) {
      if (!byCharacter.has(id)) byCharacter.set(id, { id, name, groups:new Map() });
      const { groups } = byCharacter.get(id);
      if (!groups.has(unit)) groups.set(unit, {
        unit,
        label:session.missionId ? session.missionLabel : session.dateLabel || key,
        sessions:[],
      });
      groups.get(unit).sessions.push({ key, label:session.dateLabel || key, score, entries:details.entries, gained:details.gained });
    }
  }

  const minimumMissions = units.size >= 2 ? 2 : 1;
  const results = [...byCharacter.values()].map(({ id, name, groups }) => {
    const missions = [...groups.values()].map(mission => ({
      ...mission,
      score: rounded(mission.sessions.reduce((sum, s) => sum + s.score, 0) / mission.sessions.length),
    }));
    // Garder les termes médians pour montrer le calcul exact dans l’interface.
    const ordered = [...missions].sort((a, b) => a.score - b.score);
    const middle = Math.floor(ordered.length / 2);
    const central = ordered.slice(Math.floor((ordered.length - 1) / 2), middle + 1);
    const gained = median(central.map(mission => mission.score));
    const score = Math.round(gained);
    const eligible = missions.length >= minimumMissions;
    const sessionCount = missions.reduce((sum, m) => sum + m.sessions.length, 0);
    const confidence = eligible
      ? { level: missions.length >= 3 ? 'high' : 'medium', label:'Classé' }
      : { level:'low', label:'Provisoire', reason:'Une seule mission mesurable' };
    return {
      id, name, score, eligible,
      details: { mode:'campaign', score, gained, lost:0, missions, central, sessionCount, minimumMissions, confidence },
    };
  });

  return results.filter(result => result.score > 0).sort((a, b) =>
    (Number(b.eligible) - Number(a.eligible))
    || (b.score - a.score)
    || String(a.name).localeCompare(String(b.name), 'fr'));
}

/**
 * Calcule le MVP sur tout le périmètre statistique, puis limite uniquement les
 * résultats affichés. Les scores absolus resteraient identiques avec un autre
 * groupe, mais conserver cette séparation évite aussi tout futur effet de filtre.
 */
export function scoreMvpView({ rows = [], sessionRows = [], visibleIds = null, autoCalibrate = false, calibrationRows = null, references = null } = {}) {
  const useCampaign = sessionRows.length > 0;
  // Calibrage optionnel : échelle commune. Le périmètre de calibrage DOIT rester
  // stable quel que soit le filtre affiché (groupe/joueurs) — sinon le repère
  // bouge et un même perso n'a pas le même score en vue globale vs un seul groupe.
  if (!references && autoCalibrate) {
    const calRows = (calibrationRows && calibrationRows.length)
      ? calibrationRows
      : (useCampaign ? sessionRows.flatMap(session => session.rows || []) : rows);
    references = calibrateReferences(calRows);
  }
  references ??= DEFAULT_REFERENCES;
  const scores = useCampaign ? scoreMvpCampaign(sessionRows, references) : scoreMvpSession(rows, references);
  if (!visibleIds?.size) return scores;
  return scores.filter(result => visibleIds.has(result.id));
}

// Repères par séance pour comparer une soirée de jeu à une autre sur la même échelle.
export function mvpCalibrationRows(units = []) {
  return (units || []).flatMap(unit => Array.isArray(unit?.rows) ? unit.rows : []);
}


// Garder les scores individuels dans le classement, même sans confrontation.
// Les vues de séance, du résumé et du partage ont la même règle d’attribution.
export function mvpCandidates(scores) {
  const candidates = scores.filter(item => item.score > 0 && item.eligible !== false &&
    ['high', 'medium'].includes(item.details?.confidence?.level));
  return candidates.length >= 2 ? candidates : [];
}
