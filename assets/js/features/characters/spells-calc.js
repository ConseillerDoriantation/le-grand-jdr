// ════════════════════════════════════════════════════════════════════════════
// spells-calc.js — Fonctions de calcul pures pour les sorts
// Utilisé par spells.js (deck + modale) et potentiellement shop/bestiary.
// Pas de DOM, pas d'état d'UI. Seul état : caches Firestore chargés par la
// modale via setSpellCaches().
// ════════════════════════════════════════════════════════════════════════════

import { STATE } from '../../core/state.js';
import { isRuneV2, runeRanks, recipeRunes, runeEffect, isRuneSpecial, weaveText, sealDuration } from '../../shared/rune-forge.js';
import { pulseText } from '../../shared/rune-pulses.js';
import { enchantAttackNotes, runeConditionDuration, runeStateText } from '../../shared/rune-states.js';
import { conditionBonusNotes } from '../../shared/condition-bonuses.js';
import { charSession, isSheetOverview } from '../../shared/char-session.js';
import { statShort } from '../../shared/char-stats.js';
import { getProtectionCAOverride, getProtectionReductionStep, getComboConfig, getInvokedArm } from '../../shared/spell-matrices.js';
import { COMBO_RULES, activeRuneCombos, hasRuneImpact, runeCounts as _runeCounts, spellTypes as _getSortTypes, spellActionMode as _spellActionMode } from '../../shared/spell-combos.js';
export { _runeCounts, _getSortTypes };
import { getMainWeapon, _weaponFormats } from './data.js';
import { getBestEquippedWeaponRange } from '../../shared/equipment-utils.js';
import { spellCastRangeLabel } from '../../shared/spell-cast-requirements.js';
import { attackParts } from '../../shared/spell-attack.js';
import { ZONE_SHAPES, _zoneCount, _zoneDims, _zoneShapeUnlocked, _zoneCellCount } from '../../shared/spell-zones.js';
import { damageTypeEmitsLight } from '../../shared/damage-types.js';
import { calcSpellDuration, calcSpellTargets, getAfflictionMode, getAfflictionEtatId, afflictionSaveStat, affordableSpellConditionId, isLightSpell, lightSpellRadius, sentinelProfile, invokedArmProfile, lightCarrierBonus, getProtectionModes, protectionHasMode, protectionRunesFor, usesSpellMastery } from '../../shared/spell-runes.js';
import { CELL_M } from '../vtt/vtt-constants.js';
import { conditionSpellRunes } from '../../shared/conditions.js';
import { healingParts } from '../../shared/spell-healing.js';
import { spellSetCostDelta } from '../../shared/spell-system.js';
import { calculateSummonStats, spiritProfile, invocationBonusText, normalizeInvocationStats } from '../../shared/invocation-stats.js';
// Cœurs purs extraits (testables à froid). Ré-exportés plus bas pour l'API publique.
import {
  _calcAfflictionDot, _autoSourceAfflictionDot, _calcEnchantDegats,
  _hasLaceration, _calcLaceration, _calcChance, _calcDrainPct, _calcConcentrationDD, _calcAfflictionDD,
} from '../../shared/spell-math.js';
import { _esc, foldText, plural } from '../../shared/html.js';
export {
  _calcAfflictionDot, _autoSourceAfflictionDot, _calcEnchantDegats,
  _hasLaceration, _calcLaceration, _calcDrainPct, _calcAfflictionDD,
};

// ── Caches chargés depuis openSortModal ───────────────────────────────────────
let _spellMatricesCache = null;
let _damageTypesCache   = [];
// Bibliothèque d'états (conditions) — injectée depuis spells.js. Sans ça,
// _buildSortResume référençait un _conditionsLibCache inexistant ici (ReferenceError
// au split spells.js → spells-calc.js) dès qu'un sort affichait un état.
let _conditionsLibCache = [];

const ACTION_RUNE = 'Déclenchement';

// ── Ressources de coût d'un sort ──────────────────────────────────────────────
// Le coût d'un sort se paie par défaut en PM. Le concepteur peut choisir une
// autre ressource : PV, Or, ou aucune (sort gratuit). `mult` = coût par unité de
// composition (noyau + chaque rune) : PM/PV = 2 par unité, Or = 5 par unité.
// `id` reste stocké dans s.costResource ; absent ⇒ 'pm' (rétro-compat totale).
export const SPELL_COST_RESOURCES = [
  { id: 'pm',    label: 'PM', full: 'Points de magie', icon: '✦',  mult: 2,  color: '#4f8cff' },
  { id: 'pv',    label: 'PV', full: 'Points de vie',   icon: '❤️', mult: 2,  color: '#e0556f' },
  { id: 'or',    label: 'Or', full: 'Pièces d’or',     icon: '🪙', mult: 10, color: '#d9a441' },
  // Garde : ressource défensive gagnée en bloquant des coups (jet d'attaque < CA).
  // Réservée aux persos ayant un plafond (gardeMax > 0). Coût par unité = 2 (comme PM/PV).
  { id: 'garde', label: 'GD', full: 'Garde',           icon: '🛡️', mult: 2,  color: '#5fb0c8' },
  { id: 'none',  label: '—',  full: 'Gratuit',         icon: '🆓', mult: 0,  color: '#7c8aa5' },
];
const _COST_RES_BY_ID = Object.fromEntries(SPELL_COST_RESOURCES.map(r => [r.id, r]));

/** Métadonnées de la ressource de coût d'un sort (défaut PM). */
export function spellCostRes(s) {
  return _COST_RES_BY_ID[s?.costResource || 'pm'] || _COST_RES_BY_ID.pm;
}

/** Même coût sur le résumé de création, la fiche du Bestiaire et la confirmation. */
export function spellCostText(spell, pmDelta = 0) {
  const { pm, resource, resLabel } = spellVM(spell, pmDelta);
  return resource === 'none' || pm === 0 ? 'Gratuit' : pm === null ? '' : `${pm} ${resLabel}`;
}
/** Coût par unité de composition (noyau/rune) selon la ressource choisie. */
export function spellCostMult(s) {
  return spellCostRes(s).mult;
}

function _isReactionSpell(s) {
  return _spellActionMode(s) === 'reaction'
    && ((s?.runes || []).includes(ACTION_RUNE) || (s?.runes || []).includes('Réaction'));
}

export function setSpellCaches(matrices, damageTypes) {
  _spellMatricesCache = matrices;
  _damageTypesCache   = damageTypes;
}
export function setConditionsLibCache(lib) {
  _conditionsLibCache = Array.isArray(lib) ? lib : [];
}
export function getSpellMatricesCache() { return _spellMatricesCache; }

function _conditionMeta(id, fallback = {}) {
  const lib = Array.isArray(_conditionsLibCache) ? _conditionsLibCache : [];
  const found = id ? lib.find(item => item?.id === id) : null;
  if (found) return found;
  const label = fallback.label || fallback.name || '';
  if (!label) return null;
  return {
    id: id || fallback.id || '',
    label,
    icon: fallback.icon || '',
    color: fallback.color || '',
    defaultSaveStat: fallback.defaultSaveStat || null,
    defaultDC: fallback.defaultDC || null,
  };
}

export function _afflictionStateId(s = {}) {
  const id = getAfflictionEtatId(s);
  return affordableSpellConditionId(id, _runeCounts(s).Affliction || 0, conditionSpellRunes(_conditionMeta(id)));
}

// ── Helpers calcul sorts ─────────────────────────────────────────────────────

/** Type d'action : 'action' | 'action_bonus' | 'reaction'
 *  + concentration : boolean
 *  Type d'action 100% déterminé par les runes : Réaction > Action Bonus > Action.
 */
export function _getSortAction(s) {
  const runes = s.runes || [];
  const mode = _spellActionMode(s);
  const action        = mode === 'reaction'     ? 'reaction'
                      : mode === 'action_bonus' ? 'action_bonus'
                      : 'action';
  const concentration = runes.includes('Concentration');
  return { action, concentration };
}

/**
 * Dégâts effectifs d'un sort offensif.
 * - Base = dégâts de l'arme principale si degats vide
 * - Chaque rune Puissance : +1 dé
 */
export function _calcSortDegats(s, c) {
  return s.ampMode === 'deplacement' ? '' : attackParts(s, c, {formats:_weaponFormats}).formula;
}

/**
 * Soin effectif.
 * - Base 1d4 (visible dès que le sort est de type "défensif")
 * - Chaque rune Protection : +1d4
 * - Modificateur de stat selon nature du noyau :
 *    - Noyau MAGIQUE → modificateur de la stat de l'arme principale (Int/Sag/Cha…)
 *    - Noyau PHYSIQUE / sans noyau → modificateur de Constitution
 * - Maîtrise de l'arme principale ajoutée (uniquement si noyau magique)
 * - Format texte libre (ex: "moitié des dégâts") → affiché tel quel, rien ajouté
 */
export function _calcSortSoin(s, c) {
  return healingParts(s,c,{ magic:_isNoyauMagic(s), formats:_weaponFormats }).formula;
}

/**
 * Régénération de PM (rune Protection en mode « mana »).
 * Contrairement au soin, la formule saisie est prise TELLE QUELLE : on ne scale
 * PAS automatiquement avec les runes Protection et on n'ajoute PAS de stat auto.
 * - Formule vide / « = base » → défaut (nb Protection)d4 (min 1d4).
 * - Modificateur de stat uniquement si une stat est explicitement choisie
 *   (le sélecteur « Auto » et « Aucune » ne rajoutent rien).
 */
export function _calcSortMana(s, c) {
  return healingParts(s,c,{ mana:true, formats:_weaponFormats }).formula;
}

function _fmtSigned(n) {
  const v = parseInt(n) || 0;
  return v >= 0 ? `+${v}` : `${v}`;
}

function _calcImpactDisplayParts(s, c) {
  const { formula, statKey, statMod, mastery, setBonus } = attackParts(s,c,{formats:_weaponFormats});
  return { label:formula, statLbl:statKey ? statShort(statKey) : '', statMod, maitrise:mastery, setBonus };
}

function _calcHealDisplayParts(s, c) {
  const { formula, statKey, statMod, mastery, setBonus } = healingParts(s,c,{ magic:_isNoyauMagic(s), formats:_weaponFormats });
  return { label:formula, statLbl:statKey ? statShort(statKey) : '', statMod, maitrise:mastery, setBonus };
}

/** Mode de la rune Protection : 'soin' | 'ca' — stocké dans s.protectionMode */
export function _getSortProtectionMode(s) {
  return s?.protectionMode || 'ca'; // défaut CA si non précisé
}

/**
 * Réduction de dégâts (rune Protection en mode « reduction ») : −X dégâts sur
 * chaque coup reçu pendant la durée du sort, 1 dégât minimum. X = pas × runes ;
 * le pas dépend de l'élément (console MJ, défaut 2).
 */
export function _calcSortReduction(s) {
  const runes = protectionRunesFor(s, 'reduction');
  const step = getProtectionReductionStep(_spellMatricesCache, s?.noyauTypeId);
  return { value: runes * step, step, runes };
}
export function _autoSourceReduction(s) {
  const { step, runes } = _calcSortReduction(s);
  return `auto · Protection ×${runes} · −${step}/rune · 1 dégât minimum (${_protectionDuration(s)})`;
}

// ══════════════════════════════════════════════════════════════════════════════
// COMBOS DE RUNES — Transformations spéciales
// Un combo détecté change l'EFFET PRODUIT par les runes (pas juste un libellé).
// La logique de détection + transformation est ici. Le MJ peut activer/désactiver
// et renommer chaque combo via la console (matrice `combos`).
// ══════════════════════════════════════════════════════════════════════════════
export const SORT_COMBOS = [
  {
    id: 'drain',
    icon: '🩸',
    defaultName: 'Drain personnel',
    // Drain = sort OFFENSIF (qui inflige l'attaque de base) + Protection.
    // Le soin est plafonné par la frappe de base hors Puissance : Protection
    // améliore la régénération, Puissance améliore surtout les dégâts.
    detect: COMBO_RULES.drain,
    describe: (counts, s) => {
      const pct = Math.round(_calcDrainPct(s) * 100);
      const pPart = counts.Puissance > 0 ? `Puissance ×${counts.Puissance} + ` : '';
      return `${pPart}Protection ×${counts.Protection} (soin) · ${pct}% des dégâts · cap frappe de base hors Puissance`;
    },
  },
  {
    id: 'arme_invoquee',
    icon: '⚔️',
    defaultName: 'Arme invoquée',
    detect: COMBO_RULES.arme_invoquee,
    describe: (counts, s) => {
      const arm = getInvokedArm(_spellMatricesCache, s?.noyauTypeId);
      const profile = invokedArmProfile(arm,counts.Puissance);
      const touch = statShort(profile.statToucher) || profile.statToucher;
      const dmg = statShort(profile.statDegats) || profile.statDegats;
      const stat = touch === dmg ? touch : `Toucher : ${touch} / Dégâts : ${dmg}`;
      return [profile.weaponName,profile.weaponDice,stat,`portée ${plural(profile.weaponRange,'case')}`,
        plural(_calcSortDuree(s),'tour'),profile.note].filter(Boolean).join(' · ');
    },
  },
  // [Combo « Allonge magique » (Ench+Amp) retiré : remplacé par l'état d'enchantement
  //  « Allonge » — l'Amplification augmente sa portée. Voir conditions.js.]
  {
    id: 'sentinelle',
    icon: '🪤',
    defaultName: 'Sentinelle / Piège',
    // Invocation + Affliction (TOUTE branche, y compris Lacération) → Sentinelle.
    // Les branches d'Affliction ne s'appliquent pas : c'est une invocation de sentinelle.
    detect: COMBO_RULES.sentinelle,
    describe: (counts, s) => {
      const st = _calcSentinelStats(s || {});
      const nbSent = counts.Invocation || 1;   // nombre piloté par la rune Invocation (1 par rune)
      const sentStr = nbSent > 1 ? `${nbSent} sentinelles stationnaires (placement libre dans la portée)` : 'sentinelle stationnaire';
      return `Affliction + Invocation · ${sentStr} · ${st.hp} PV · CA ${st.ca} · attaque ${st.dmg} · portée ${st.portee} cases · ${plural(_calcSortDuree(s), 'tour')}`;
    },
  },
  {
    id: 'canalise_persistant',
    icon: '🧠',
    defaultName: 'Sort canalisé persistant',
    detect: COMBO_RULES.canalise_persistant,
    describe: (counts) =>
      `Durée + Concentration · le sort tient tant que la concentration est maintenue · après rupture, l'effet persiste encore ${counts.Durée + 1} tours`,
  },
  {
    id: 'bouclier_reactif',
    icon: '🛡️',
    defaultName: 'Bouclier réactif',
    detect: COMBO_RULES.bouclier_reactif,
    describe: (counts) => {
      const nbP = counts.Protection;
      const tier = nbP >= 3 ? 'Boss ou inférieur' : nbP === 2 ? 'Élite ou inférieur' : 'Mob classique';
      return `Réaction + Protection ×${nbP} · annule 1 attaque entrante en réaction (pas de bonus CA) · plafond cible : ${tier}`;
    },
  },
  {
    id: 'regeneration',
    icon: '💚',
    defaultName: 'Régénération',
    // Protection + Affliction : les deux runes perdent leur effet initial
    // et deviennent un soin sur la durée appliqué à un allié.
    detect: COMBO_RULES.regeneration,
    describe: (counts) => {
      const dice = (counts.Protection || 0) + (counts.Affliction || 0);
      return `Protection ×${counts.Protection} + Affliction ×${counts.Affliction} · ${dice}d4 PV/tour pendant la durée du sort`;
    },
  },
  {
    id: 'sort_suspendu',
    icon: '🔮',
    defaultName: 'Sort suspendu',
    // Concentration + Réaction : stocke un sort onHit INSTANTANÉ, déclenchement
    // manuel hors-tour. Durée prolonge le stockage (+2 tours chacune). Exclut les
    // effets sur la durée (Affliction/DoT, Régénération, Enchantement, Invocation).
    detect: COMBO_RULES.sort_suspendu,
    describe: (counts) => {
      const nbDur = counts.Durée || 0;
      const turns = 2 + 2 * nbDur;
      return `Concentration + Réaction · sort onHit instantané stocké au cast (PM payé) · déclenchable hors de votre tour pendant ${turns} tours${nbDur ? ` (Durée ×${nbDur})` : ''}`;
    },
  },
  {
    id: 'coup_chance',
    icon: '🍀',
    defaultName: 'Coup de chance',
    // Chance + Réaction : les runes sont absorbées en une relance automatique.
    detect: COMBO_RULES.coup_chance,
    describe: () =>
      `Chance + Réaction · 1 relance automatique sur le prochain jet échoué · remplace le bonus critique de Chance`,
  },
];

/** Renvoie les combos actifs pour un sort (filtre selon config MJ enabled/disabled). */
export function _activeCombos(s) {
  const counts = _runeCounts(s);
  const matrices = _spellMatricesCache;
  const ids = activeRuneCombos(s, matrices, counts);
  return SORT_COMBOS.filter(combo => ids.has(combo.id)).map(combo => {
    const cfg = getComboConfig(matrices, combo.id);
    if (combo.id === 'regeneration' && s.runeV2?.effect === 'regen')
      return { ...combo, name:cfg.name, detail:`${s.regenerationFormula} PV au lancement puis à chaque tour.` };
    if (combo.id === 'drain' && s.runeV2?.effect === 'transfer')
      return { ...combo, name:'Transfusion', detail:runeEffect(s).help };
    return { ...combo, name: cfg.name, detail: combo.describe(counts, s) };
  });
}

function _comboResumeLines(activeCombos, comboIds, counts, s) {
  const lines = [];
  const combo = id => activeCombos.find(c => c.id === id);
  if (comboIds.has('regeneration')) {
    const dice = (counts.Protection || 0) + (counts.Affliction || 0);
    const formula = (s.regenerationFormula || '').trim() || `${dice}d4`;
    lines.push({
      icon: '💚',
      label: `${combo('regeneration')?.name || 'Régénération'} · ${formula}/tour`,
      detail: isRuneV2(s) ? 'Au lancement puis au début des tours suivants.' : 'Soin sur la durée · remplace Protection classique et Affliction classique · aucun dégât direct',
      isCombo: true,
    });
  }
  if (comboIds.has('arme_invoquee')) {
    lines.push({
      icon: '⚔️',
      label: combo('arme_invoquee')?.name || 'Arme invoquée',
      detail: combo('arme_invoquee')?.detail || 'Remplace Enchantement classique et Invocation générique',
      isCombo: true,
    });
  }
  if (comboIds.has('sentinelle') && !isRuneV2(s)) {
    lines.push({
      icon: '🪤',
      label: combo('sentinelle')?.name || 'Sentinelle',
      detail: combo('sentinelle')?.detail || 'Remplace Affliction classique et Invocation générique',
      isCombo: true,
    });
  }
  if (comboIds.has('coup_chance')) {
    lines.push({
      icon: '🍀',
      label: combo('coup_chance')?.name || 'Coup de chance',
      detail: 'Prochain jet échoué relancé automatiquement · remplace Chance classique et Réaction classique · aucun dégât direct',
      isCombo: true,
    });
  }
  return lines;
}

// ── Auto-value : chip lecture seule + bouton "✏️ Custom" / "↺ Auto" ──────────
// Évite l'effet "input vide qui invite à taper". Le joueur voit la valeur
// calculée par défaut, et ne saisit que s'il veut explicitement override.
function _formulaOrigin(s, base, rank, { statKey, statMod, mastery, setBonus }) {
  const stat = statKey ? `${statShort(statKey)} ${_fmtSigned(statMod)}` : 'sans modificateur';
  return [base, rank, stat, mastery ? `Maîtrise ${_fmtSigned(mastery)}` : !usesSpellMastery(s) ? 'sans maîtrise' : '',
    setBonus ? `Tenue ${_fmtSigned(setBonus)}` : ''].filter(Boolean).join(' · ');
}

export function _autoSourceDegats(s, c) {
  const main = getMainWeapon(c);
  const nb = _runeCounts(s).Puissance || 0;
  const manual = (s?.degats || '').trim();
  const custom = manual && manual.toLowerCase() !== '= arme';
  const base = custom ? `Base ${manual}` : `${main.isDefault ? 'Poings' : main.nom || 'Arme'} ${main.degats || ''}`.trim();
  return _formulaOrigin(s, base, recipeRunes(s).includes('Sacrifice') ? `Puissance ×${nb-1} + Sacrifice` : nb && `Puissance ×${nb}`, attackParts(s,c,{formats:_weaponFormats}));
}

export function _autoSourceSoin(s, c) {
  const nb = protectionRunesFor(s, 'soin');
  const manual = (s?.soin || '').trim();
  const custom = manual && manual.toLowerCase() !== '= base';
  const scales = !custom || /^\d+d\d+/i.test(manual);
  return _formulaOrigin(s, `Base ${custom ? manual : '1d4'}`, scales && nb && `${isRuneV2(s) ? 'Vitalité' : 'Protection'} ×${nb}`,
    healingParts(s,c,{ magic:_isNoyauMagic(s), formats:_weaponFormats }));
}
export function _autoSourceCA(s) {
  if (s?.ca?.trim()) return 'Classe d’armure personnalisée';
  const nbProt = protectionRunesFor(s, 'ca');
  const ov = getProtectionCAOverride(_spellMatricesCache, s?.noyauTypeId);
  if (nbProt === 0) return 'CA +2';
  // Combo Bouclier réactif : pas de bonus CA — source informe
  const hasReaction = _isReactionSpell(s);
  if (hasReaction && (s.protectionMode || 'ca') === 'ca') {
    const cfg = getComboConfig(_spellMatricesCache, 'bouclier_reactif');
    if (cfg.enabled) return `combo Bouclier réactif · annule 1 attaque en réaction · Protection ×${nbProt}`;
  }
  const modStr = ov ? `mod ×${ov.mod}` : 'mod ×2';
  const noteStr = ov?.note ? ` · ${ov.note}` : '';
  return `auto · Protection ×${nbProt} · ${modStr}${noteStr}`;
}
export function _autoSourceEnchantDeg(s) {
  const nbP = (s.runes||[]).filter(r => r === 'Puissance').length;
  return nbP > 0 ? `auto · (1+${nbP} Puissance)d4 +2` : 'auto · 1d4 +2';
}

// Lit la valeur d'un <select> seulement s'il est RÉELLEMENT visible (aucun
// ancêtre en display:none). Évite de lire la valeur d'un sélecteur de stat
// caché qui aurait conservé sa valeur initiale et qui écraserait la sélection
// utilisateur sur la section visible.
export function _readVisibleStatOverride(...ids) {
  for (const id of ids) {
    const el = document.getElementById(id); if (!el) continue;
    let n = el, visible = true;
    while (n && n !== document.body) {
      if (n.style?.display === 'none') { visible = false; break; }
      n = n.parentElement;
    }
    if (visible && el.value) return el.value;
  }
  return '';
}

// Helper : options HTML pour les select de stat de sort.
// Utilisé à plusieurs endroits (Toucher, Dégâts, Soin) — single source of truth.
export function _SPELL_STAT_OPTIONS(selected = '') {
  return [
    ['',           'Auto (arme)'],
    ['none',       'Aucune (pas de modificateur)'],
    ['force',       'Force'],
    ['dexterite',   'Dextérité'],
    ['intelligence','Intelligence'],
    ['sagesse',     'Sagesse'],
    ['constitution','Constitution'],
    ['charisme',    'Charisme'],
  ].map(([v, lbl]) => `<option value="${v}" ${selected===v?'selected':''}>${lbl}</option>`).join('');
}

/**
 * Génère le HTML d'un champ auto-calculé avec toggle Custom / Auto.
 * fieldId = id de l'input override (ex: 's-degats')
 * Le wrapper contient deux modes : display (chip lecture seule) et edit (input).
 */
export function _autoValHtml({ fieldId, label, autoValue, autoSource, currentValue, placeholder, extraEdit }) {
  // Mode Custom = toggle pour overrider la FORMULE.
  // Les sélecteurs de STAT (extraEdit) sont TOUJOURS visibles : changer la stat
  // ne nécessite pas de passer en mode Custom de la formule (ce sont des overrides
  // indépendants). Cela évite que l'override de stat ne soit jamais saisi.
  const hasOverride = !!(currentValue && String(currentValue).trim());
  const extraHtml   = extraEdit?.html || '';
  return `
    <div class="cs-spell-autoval ${hasOverride ? 'is-custom' : ''}">
      <div class="cs-spell-autoval-label">${label}</div>
      <div class="cs-spell-autoval-display" id="${fieldId}-display" style="${hasOverride?'display:none':''}">
        <span class="cs-spell-autoval-val"    id="${fieldId}-autoval">${_esc(autoValue || '—')}</span>
        <span class="cs-spell-autoval-source" id="${fieldId}-source">${_esc(autoSource || '')}</span>
        <button type="button" class="cs-spell-autoval-btn" data-action="_enableSortCustom" data-field="${fieldId}">✏️ Custom</button>
      </div>
      <div class="cs-spell-autoval-edit" id="${fieldId}-edit" style="${hasOverride?'':'display:none'}">
        <div class="cs-spell-autoval-edit-row">
          <input class="input-field" id="${fieldId}" value="${_esc(currentValue ?? '')}" placeholder="${_esc(placeholder || '')}">
          <button type="button" class="cs-spell-autoval-btn" data-action="_disableSortCustom" data-field="${fieldId}">↺ Auto</button>
        </div>
      </div>
      ${extraHtml}
    </div>
  `;
}

// Slots possibles pour Enchantement / Affliction (élément × slot = effet thématique)
export const SPELL_SLOTS = [
  { v:'arme',  label:'⚔️ Arme',   short:'Arme',  icon:'⚔️' },
  { v:'tete',  label:'👁️ Tête',   short:'Tête',  icon:'👁️' },
  { v:'torse', label:'👕 Torse',  short:'Torse', icon:'👕' },
  { v:'pieds', label:'👢 Pieds',  short:'Pieds', icon:'👢' },
];
export const SLOT_LABEL = { arme:'⚔️ Arme', tete:'👁️ Tête', torse:'👕 Torse', pieds:'👢 Pieds' };

/** Valeur CA (rune Protection mode CA) :
 *  - Saisie manuelle si fournie
 *  - Sinon auto : mod par rune selon élément ou 2 par défaut
 *  - Le mod par élément vient de la matrice MJ : _spellMatricesCache (Protection×CA)
 */
export function _getSortCA(s) {
  const manual = (s?.ca || '').trim();
  if (manual) return manual;
  const nbProt = protectionRunesFor(s, 'ca');
  if (nbProt === 0) return `CA +2 (${_protectionDuration(s)})`;
  // Combo Bouclier réactif : pas de bonus CA, juste un blocage en réaction
  const hasReaction = _isReactionSpell(s);
  if (hasReaction && (!isRuneV2(s) || s.runeV2.effect === 'shield') && (s.protectionMode || 'ca') === 'ca') {
    const cfg = getComboConfig(_spellMatricesCache, 'bouclier_reactif');
    if (cfg.enabled) {
      const tier = nbProt >= 3 ? 'Boss-' : nbProt === 2 ? 'Élite-' : 'Mob';
      return `Bloque 1 attaque (${tier})`;
    }
  }
  const ov  = getProtectionCAOverride(_spellMatricesCache, s?.noyauTypeId);
  const mod = ov?.mod ?? 2;
  return `CA +${nbProt * mod} (${_protectionDuration(s)})`;
}

/**
 * Nombre de cibles — règle Dispersion solo :
 * 0 rune  → 1 cible
 * N runes → 1 + N cibles différentes
 *
 * En combo avec Amplification, Dispersion bascule en "élargissement de zone"
 * et ne génère PAS de cibles supplémentaires — la zone gère ça.
 */
export function _calcSortCibles(s) {
  return calcSpellTargets(s);
}

/** Éléments (noyaux) d'un sort, résolus en {id,label,icon,color} depuis la matrice.
 *  Supporte le multi-noyau (s.noyauTypeIds) avec repli sur le noyau unique legacy.
 */
export function noyauTypesFor(s) {
  const types = _damageTypesCache || [];
  const ids = (Array.isArray(s?.noyauTypeIds) && s.noyauTypeIds.length)
    ? s.noyauTypeIds
    : (s?.noyauTypeId ? [s.noyauTypeId] : []);
  const resolved = ids.map(id => types.find(t => t.id === id)).filter(Boolean);
  if (resolved.length) return resolved;

  // Compatibilité des sorts historiques : avant noyauTypeId, le noyau était
  // stocké sous forme de libellé libre ("Feu", "Feu 🔥", etc.).
  const legacyLabel = String(s?.noyau || '').trim();
  if (!legacyLabel) return [];
  const norm = value => foldText(value || '').trim();
  const legacyNorm = norm(legacyLabel);
  const matched = types.find(t => {
    const label = norm(t.label || t.nom);
    return label && (legacyNorm === label || legacyNorm.startsWith(label) || label.startsWith(legacyNorm));
  });
  if (matched) return [matched];

  // Le catalogue peut encore être en chargement : on montre au moins le libellé
  // historique au lieu d'affirmer à tort que le sort est "sans noyau".
  return [{
    id: `legacy:${legacyNorm || 'noyau'}`,
    label: legacyLabel,
    nom: legacyLabel,
    icon: '✦',
    color: '#7c8aa5',
    legacy: true,
  }];
}

/** Détermine si le noyau du sort est magique (depuis la matrice damage_types).
 *  Détermine la stat utilisée pour le soin (magique → arme · physique → Constitution).
 */
export function _isNoyauMagic(s) {
  const types = _damageTypesCache;
  if (!types || !s?.noyauTypeId) return false;
  const t = types.find(x => x.id === s.noyauTypeId);
  return !!t?.isMagic;
}


/** Vrai si le sort peut avoir une "durée de base" pertinente.
 *  Affiché conditionnellement dans le modal — Protection CA, Enchant, Affliction, ou rune Durée.
 */
export function _needsDureeBase(s) {
  if (s?.designMode === 'classic') return (parseInt(s?.classicDuration ?? s?.dureeBase) || 0) > 0;
  if (runeEffect(s)?.kind === 'terrain') return true;
  if (isRuneSpecial(s)) return !!runeEffect(s).seal || ['bond','anchor','pact'].includes(s.runeV2.effect);
  const runes = s?.runes || [];
  if (!runes.length) return false;
  const combos = activeRuneCombos(s, _spellMatricesCache);
  if (combos.has('sort_suspendu')) return false;
  if (s.runeV2?.balance && combos.has('coup_chance')) return true;
  if (runes.includes('Durée') || runes.includes('Concentration') || runes.includes('Invocation')) return true;
  if (runes.includes('Enchantement') || runes.includes('Affliction')) return true;
  if (!combos.has('drain') && !combos.has('bouclier_reactif')
    && (protectionHasMode(s, 'ca') || protectionHasMode(s, 'reduction'))) return true;
  return false;
}

/** Durée totale en tours d'un sort.
 *  Base 2 tours (sort persistant) + bonus rune Durée.
 *  Bonus Durée : chaque rune ajoute +2.
 *  → 0 Durée : 2 · 1 Durée : 4 · 2 Durée : 6 · 3 Durée : 8
 *  Override : s.dureeBase remplace la base 2 si supérieur (saisie manuelle).
 */
export function _runeStateDuration(s) {
  if (!isRuneV2(s)) return '';
  const ids = runeEffect(s)?.enchants ? s.enchantEtatIds || [s.enchantEtatId]
    : s.runeV2.effect === 'weaken' && s.afflictionMode === 'etat' ? [getAfflictionEtatId(s)] : [];
  const turns = new Set(ids.map(id => _conditionMeta(id)).filter(Boolean)
    .map(lib => runeConditionDuration(s.runeV2,lib,s.dureeBase)));
  if (!turns.size) return '';
  if (turns.size > 1) return 'Selon l’état';
  const [n] = turns;
  return n === null ? 'Au premier coup' : plural(n,'tour');
}

export function _calcSortDuree(s) {
  if (isRuneSpecial(s)) return _needsDureeBase(s) ? sealDuration(runeRanks(recipeRunes(s))) : 0;
  return calcSpellDuration(s);
}
function _protectionDuration(s) {
  return activeRuneCombos(s, _spellMatricesCache).has('canalise_persistant')
    ? 'maintien' : plural(_calcSortDuree(s), 'tour');
}

export function _autoSourceDuree(s) {
  const runes = s?.runes || [];
  const nbDur = runes.filter(r => r === 'Durée').length;
  if (runeEffect(s)?.kind === 'terrain') return nbDur ? `2 de base · +${plural(nbDur,'tour')}` : '2 tours de base';
  // Concentration maintenue (hors combo Réaction) : durée longue par défaut.
  const combos = activeRuneCombos(s, _spellMatricesCache);
  if (combos.has('sort_suspendu')) return `En réserve · ${plural(2 + 2 * nbDur,'tour')}`;
  if (combos.has('canalise_persistant')) return `Maintien · ${nbDur + 1} tours après rupture`;
  if (runes.includes('Concentration')) return `Concentration · jusqu’à ${_calcSortDuree(s)} tours`;
  if (nbDur === 0) return 'base persistante';
  if (nbDur === 1) return '+1 Durée · +2 tours';
  return `+${nbDur} Durée · +${2 * nbDur} tours`;
}


/** Longueur de zone produite par N runes (Amplification OU Dispersion en combo).
 *  Chaque rune ajoute +3 cases.
 *  ×1=3, ×2=6, ×3=9, ×4=12…
 */
export function _ampLength(nbAmp) { return nbAmp >= 1 ? 3 * nbAmp : 0; }

/** Taille d'un AXE de la zone combo Amp+Disp, par nombre de runes de cet axe.
 *  1 → 3, 2 → 7, 3 → 11 (4N−1). L'Amplification pilote la HAUTEUR, la Dispersion
 *  la LARGEUR : chaque rune ajoutée agrandit son axe (pas d'effet « payé pour rien »).
 */
export function _ampDispDim(n) { const v = parseInt(n) || 0; return v >= 1 ? (4 * v - 1) : 0; }

/** Longueur d'un BRAS de la croix, par nombre de runes de cet axe : 6N−1
 *  (1 → 5, 2 → 11, 3 → 17). Plus long que le côté du carré (4N−1) : la croix
 *  échange les cases diagonales contre une PORTÉE cardinale supérieure
 *  (au 1er palier : 9 cases comme le carré 3×3, mais atteint 2 cases au lieu d'1).
 */
export function _ampCrossDim(n) { const v = parseInt(n) || 0; return v >= 1 ? (6 * v - 1) : 0; }

// Modèle « zones » v2 : source unique dans shared/spell-zones.js (pur, testable,
// réutilisable par le VTT). Importé pour usage local + ré-exporté pour ne pas
// changer les imports existants (spells.js importe _zoneDims/_zoneCount/ZONE_SHAPES d'ici).
export { ZONE_SHAPES, _zoneCount, _zoneDims, _zoneShapeUnlocked, _zoneCellCount };

/** Zone calculée :
 *  - Si zoneW/H manuels saisis → ils priment (override MJ)
 *  - Sinon, calculé depuis les runes Amplification (+ Dispersion en combo) :
 *      Amplification ×N → ligne de 3N cases
 *      Combo avec Dispersion : zone 3×3, puis 7×7, 11×11...
 *      Defaut combo Amp + Disp = 3 × 3
 *  - Source: 'manual' | 'runes' | null
 */
/** Sort Lumière : élément lumineux + Concentration, sans rune d'effet (cf. spell-runes). */
export function _isLightSpell(s) {
  const type = (_damageTypesCache || []).find(t => t.id === s?.noyauTypeId);
  return isLightSpell(s, damageTypeEmitsLight(type));
}

export function _calcSortZone(s) {
  // Sort Lumière : l'Amplification règle le rayon de la lumière, pas une zone.
  if (_isLightSpell(s) || runeEffect(s)?.kind === 'summon') return null;
  // En mode déplacement, l'Amplification produit un déplacement, pas une zone.
  if (s.ampMode === 'deplacement') return null;
  const runes  = s.runes || [];
  // Avec Enchantement (hors combo Arme invoquée), l'Amplification BOOSTE l'effet
  // de l'enchantement (portée/déplacement de l'état) → ce n'est PAS un sort de zone.
  if (runes.filter(r => r === 'Enchantement').length > 0
      && runes.filter(r => r === 'Invocation').length === 0) return null;
  const nbAmp  = runes.filter(r => r === 'Amplification').length;
  const nbDisp = runes.filter(r => r === 'Dispersion').length;
  const count  = _zoneCount(nbDisp);   // Dispersion = nombre de poses (1 + nDisp)

  const wMan = s.zoneW ? parseInt(s.zoneW) : 0;
  const hMan = s.zoneH ? parseInt(s.zoneH) : 0;
  if (wMan > 0 || hMan > 0) {
    // Override MJ : le losange reste accepté en manuel (les runes ne le produisent pas).
    const shape = [...ZONE_SHAPES, 'diamond'].includes(s?.zoneShape) ? s.zoneShape : 'rect';
    return { w: wMan || hMan, h: hMan || wMan, shape, count, source: 'manual', amp: nbAmp, disp: nbDisp };
  }

  if (nbAmp === 0) return null;

  // v2 : Amplification pilote la TAILLE d'UNE zone (forme au choix), Dispersion la RÉPÈTE.
  const shape = ZONE_SHAPES.includes(s?.zoneShape) ? s.zoneShape : 'rect';
  const dims  = _zoneDims(shape, nbAmp);
  return { ...dims, count, source: 'runes', amp: nbAmp, disp: nbDisp };
}

/** Déplacement (rune Amplification en mode 'deplacement').
 *  Portée dérivée du nombre de runes Amplification : 1 à _ampLength(N) cases
 *  (1 rune → 1-3 cases, 2 runes → 1-6 cases…). Sous-modes : 'self' | 'push' | 'pull'.
 *  Retourne { mode, min:1, max } ou null.
 *  Fallback legacy : ancien déplacement autonome { mode, distance } sans ampMode.
 */
export function _calcSortDeplacement(s) {
  if (_isLightSpell(s)) return null;   // sort Lumière : l'Amplification règle le rayon
  if (s.ampMode === 'deplacement') {
    const nbAmp = (s.runes || []).filter(r => r === 'Amplification').length;
    if (nbAmp < 1) return null;
    return { mode: s.deplacement?.mode || 'self', min: 1, max: _ampLength(nbAmp) };
  }
  // Compat anciennes données (déplacement saisi à la main, hors Amplification).
  if (s.deplacement?.mode) {
    return { mode: s.deplacement.mode, distance: Math.max(1, parseInt(s.deplacement.distance) || 1) };
  }
  return null;
}

/** Lacération est désormais une BRANCHE d'Affliction (afflictionMode='laceration').
 *  Le sort présente cette branche s'il a la rune Affliction en mode Lacération,
 *  ou (legacy) l'ancienne rune autonome « Lacération ».
 */
function _calcSentinelStats(s) {
  return sentinelProfile(s,CELL_M);
}

/**
 * Stats d'une invocation générique (rune Invocation seule, hors combos
 * Arme invoquée / Sentinelle). Dérivées des runes, surchargeables via
 * s.invocation.stats (un override non vide remplace la valeur calculée).
 *   - Attaque     : 1d4 +2 · +1 dé par Puissance
 *   - Toucher     : +2 · +2 par Chance
 *   - PV          : 10 · +5 par Protection
 *   - Déplacement : 3 · +3 par Amplification
 *   - Durée       : 2 tours · +2 par Durée (Concentration = maintien)
 *   - CA          : 10 par défaut
 */
export function _calcInvocationStats(s) {
  if (s?.invocation?.mode === 'spirit') return spiritProfile(s.runes);
  const ovRaw = s?.invocation?.stats || {};
  const ov    = normalizeInvocationStats(ovRaw);
  const runes = s?.runes || [];
  const n = name => runes.filter(r => r === name).length;
  const nbP = n('Puissance'), nbCh = n('Chance'), nbProt = n('Protection'),
        nbAmp = n('Amplification'), nbDur = n('Durée');
  const concentration = n('Concentration') > 0;

  const _has = key => ovRaw[key] !== undefined && ovRaw[key] !== null && ovRaw[key] !== '';
  const nbDice  = 1 + nbP;
  const attaque = _has('attaque') ? ov.attaque : `${nbDice}d4 +2`;
  const toucher = _has('toucher') ? ov.toucher : (2 + 2 * nbCh);
  const pv      = _has('pv')      ? ov.pv      : (10 + 5 * nbProt);
  const deplacement = _has('deplacement') ? ov.deplacement : (3 + 3 * nbAmp);
  const duree   = _has('duree')   ? parseInt(ovRaw.duree) : (2 + 2 * nbDur);
  const ca      = _has('ca')      ? ov.ca      : 10;
  return { ...ov, attaque, toucher, pv, deplacement, duree, ca, concentration };
}

/**
 * Stats d'une invocation de la BIBLIOTHÈQUE au lancement = stats de BASE (invDef.stats)
 * + BONUS des runes du sort (modèle "base + bonus", validé) :
 *   - Puissance : +1 dé sur l'attaque de base
 *   - Protection : +5 PV · Chance : +2 toucher · Amplification : +3 déplacement
 *   - Durée : +2 tours · Concentration : maintien
 * CA reste la valeur de base (pas de bonus de rune).
 */
export function _calcSummonStats(invDef, runes = []) {
  return calculateSummonStats(invDef, runes);
}

/**
 * Génère le résumé textuel complet des effets d'un sort
 * sous forme de tableau de lignes {icon, label, detail}
 */
function _buildClassicSortResume(s) {
  const lines = [];
  const action = { action:'Action', action_bonus:'Action Bonus', reaction:'Réaction' }[s?.actionMode] || 'Action';
  const duration = Math.max(0, parseInt(s?.classicDuration ?? s?.dureeBase) || 0);
  lines.push({
    kind: 'activation', icon: '',
    label: `${action} · ${duration ? `Persistant ${plural(duration, 'tour')}` : 'Instantané'}`,
    detail: s?.cooldownTurns ? `Recharge : ${parseInt(s.cooldownTurns) || 0} tour(s)` : '',
  });

  const target = { enemy:'ennemi', ally:'allié', self:'lanceur', any:'toute cible' }[s?.classicTarget] || 'cible';
  lines.push({ kind:'range', icon:'🎯', label:`Portée ${Math.max(0, parseInt(s?.portee) || 0)} cases`, detail:`Cible : ${target}` });

  if (s?.classicEffect === 'damage' && s?.degats) {
    lines.push({ icon:'⚔️', label:String(s.degats), detail:'Dégâts · formule finale' });
  } else if (s?.classicEffect === 'heal' && s?.soin) {
    lines.push({ icon:'💚', label:String(s.soin), detail:'Soin - formule finale' });
  } else if (s?.classicEffect === 'summon') {
    const maxInv = Math.max(1, parseInt(s?.invocation?.max ?? s?.classicInvocationCount) || 1);
    const selected = Array.isArray(s?.invocation?.ids) ? s.invocation.ids.filter(Boolean).length : 0;
    lines.push({
      icon:'🐾',
      label:`${plural(maxInv, 'invocation')}`,
      detail:selected ? `${plural(selected, 'présélectionnée')} · placement libre dans la portée` : 'Choix au lancement · placement libre dans la portée',
    });
  } else {
    lines.push({ kind:'utility', icon:'✨', label:s?.effet || 'Effet utilitaire', detail:'Aucun dégât ni soin automatique' });
  }

  const zone = _calcSortZone(s);
  if (zone) {
    const shape = { rect:'rectangle', cross:'croix', diamond:'cercle sur grille' }[zone.shape || s?.zoneShape] || 'rectangle';
    lines.push({ kind:'zone', icon:'📐', label:`Zone ${zone.w}×${zone.h} cases`, detail:`Forme : ${shape} · zone plaçable` });
  }

  const stateId = s?.classicStateId || s?.enchantEtatId || s?.afflictionEtatId;
  if (stateId) {
    const condition = _conditionMeta(stateId, {
      label: s?.classicStateLabel || s?.afflictionEtatLabel || s?.enchantEtatLabel,
      icon: s?.classicStateIcon || s?.afflictionEtatIcon || s?.enchantEtatIcon,
    });
    const hostile = s?.classicTarget === 'enemy';
    lines.push({
      icon: condition?.icon || '◈',
      label: condition?.label || 'État appliqué',
      detail: hostile
        ? `Jet de sauvegarde ${s?.classicStateSaveStat || s?.afflictionSaveStat || 'sagesse'} DD ${parseInt(s?.classicStateDC) || 11}`
        : `Applique a ${target}`,
    });
  }

  if (s?.effet && s?.classicEffect !== 'utility') {
    lines.push({ kind:'description', icon:'📝', label:s.effet, detail:'Description' });
  }
  return lines;
}

export function _buildSortResume(s, c) {
  if (s?.designMode === 'classic') return _buildClassicSortResume(s);
  const lines = [];
  const runes  = s.runes || [];
  const types  = _getSortTypes(s);
  const { action, concentration } = _getSortAction(s);
  // Combos détectés (centralisés dans SORT_COMBOS) — résolus tôt car le sort
  // suspendu change l'affichage de la ligne d'action (concentration masquée).
  const activeCombos = _activeCombos(s);
  const comboIds = new Set(activeCombos.map(c => c.id));
  const isSuspended = comboIds.has('sort_suspendu');

  // Action + Nature (instantané/persistant) + Portée (de l'arme principale, fallback Poings)
  const actionLabels = { action:'⚡ Action', action_bonus:'✴️ Action Bonus', reaction:'🔄 Réaction' };
  let actionStr = actionLabels[action] || '⚡ Action';
  // Sort suspendu : la Concentration n'est qu'un déclencheur de combo, pas une
  // vraie concentration → on n'affiche ni le tag 🧠 ni le JS de concentration.
  if (concentration && !isSuspended) actionStr += ' + 🧠 Concentration';
  // Nature : instantané sauf si une durée explicite est définie ou si Enchant/Affliction/Protection CA actifs
  const isPersistent = _needsDureeBase(s);
  const natureStr = isPersistent ? '⏳ Persistant' : '⏱️ Instantané';
  const concDD = isSuspended ? 0 : _calcConcentrationDD(s);
  lines.push({ kind:'activation', icon: '', label: `${actionStr} · ${natureStr}`, detail: concDD ? `JS Sagesse DD ${concDD} si dégâts reçus · jusqu’à ${_calcSortDuree(s)} tours` : '' });

  const range = c?.__spellCol === 'npcs' ? parseInt(getMainWeapon(c).portee) || 1 : getBestEquippedWeaponRange(c);
  lines.push({ kind:'range', icon:'📏', label:`Portée : ${spellCastRangeLabel(s,range)}`,
    detail:Number.isFinite(parseInt(s.portee)) ? 'Portée du sort' : 'Portée de l’équipement' });

  // Combos détectés (centralisés dans SORT_COMBOS, MJ peut activer/désactiver)
  const path = runeEffect(s);
  if (path) {
    const label = weaveText(s,id => _conditionsLibCache?.find(c => c.id === id)?.label || id);
    lines.push({icon:'✦',label,detail:[path.help,pulseText(s.runeV2)].filter(Boolean).join(' · '),isCombo:true});
    if (isRuneSpecial(s)) return lines;
  }
  const nbPuiss   = runes.filter(r => r === 'Puissance').length;
  const nbProt    = runes.filter(r => r === 'Protection').length;
  const nbAmp     = runes.filter(r => r === 'Amplification').length;
  const specializedComboIds = new Set(['regeneration', 'arme_invoquee', 'sentinelle', 'coup_chance']);
  lines.push(..._comboResumeLines(activeCombos, comboIds, _runeCounts(s), s));
  activeCombos.forEach(combo => {
    if (path?.native === combo.id || specializedComboIds.has(combo.id)) return;
    lines.push({ icon: combo.icon, label: `Combo ${combo.name}`, detail: combo.detail, isCombo: true });
  });

  // Cibles & zone — calcul commun pour décorer les lignes mono-cible
  const nbCibles   = _calcSortCibles(s);
  const zoneCalc   = _calcSortZone(s);
  const isZone     = !!zoneCalc;
  const isMonoCib  = !isZone && nbCibles === 1;
  const monoStr    = isMonoCib ? ' · sur 1 cible' : '';

  const impact = hasRuneImpact(s, comboIds);
  if (impact) {
    const dmg = _calcImpactDisplayParts(s, c);
    const detailParts = ['Dégâts'];
    if (dmg.statMod) detailParts.push(`${dmg.statLbl} ${_fmtSigned(dmg.statMod)}`);
    if (dmg.maitrise) detailParts.push(`Maîtrise ${_fmtSigned(dmg.maitrise)}`);
    if (dmg.setBonus) detailParts.push(`Set ${_fmtSigned(dmg.setBonus)}`);
    lines.push({ icon:'⚔️', label:dmg.label, detail: `${detailParts.join(' · ')}${monoStr}` });
  }

  // (Affliction / Enchantement : rendu dans le bloc unifié plus bas,
  //  qui respecte les modes et ne fait pas de fallback DoT incorrect.)

  // Protection : Drain (si sort offensif) → sinon Soin ou CA selon protectionMode
  const hasDefensif = types.includes('defensif');
  if (nbProt > 0 && path?.kind !== 'summon') {
    // Multi-modes : une ligne par mode présent (ordre des runes), chacune calculée
    // avec les seules runes qui lui sont attribuées.
    const protModes = [...new Set(getProtectionModes(s))];
    // Combo Drain (sort offensif + Protection) : pas de CA ni de soin direct — le
    // lanceur récupère un % des dégâts infligés, fixé par le nombre de Protection.
    if (comboIds.has('regeneration')) {
      // Déjà résumé par la ligne de combo spécialisée.
    } else if (s.runeV2?.effect === 'double') {
      lines.push({icon:'🛡️',label:`CA +${nbProt} · 2 tours`,detail:'Sur le lanceur, en cas de touche.'});
    } else if (comboIds.has('drain')) {
      const pct = Math.round(_calcDrainPct(s) * 100);
      lines.push({ icon:'🩸', label:`${s.runeV2?.effect === 'transfer' ? 'Transfusion' : 'Drain'} ${pct} % des PV retirés`, detail:`Soigne ${s.runeV2?.effect === 'transfer' ? 'un allié' : 'le lanceur'} · limité à la frappe de base hors Puissance · ${nbProt} Protection` });
    } else protModes.forEach(mode => {
    if (mode === 'mana') {
      // Régén PM : formule littérale (pas de scaling Protection ni de stat auto).
      lines.push({ icon:'💙', label:`${_calcSortMana(s, c)} PM`, detail:`Régénère des PM à la cible${monoStr}` });
    } else if (mode === 'soin') {
      {
        const soin = _calcHealDisplayParts(s, c);
        const detailParts = ['Soin', `+${protectionRunesFor(s, 'soin')}d4 ${path ? 'Vitalité' : 'Prot'}`];
        if (soin.statMod) detailParts.push(`${soin.statLbl} ${_fmtSigned(soin.statMod)}`);
        if (soin.maitrise) detailParts.push(`Maîtrise ${_fmtSigned(soin.maitrise)}`);
        if (soin.setBonus) detailParts.push(`Set ${_fmtSigned(soin.setBonus)}`);
        lines.push({ icon:'💚', label:soin.label, detail:`${detailParts.join(' · ')}${monoStr}` });
      }
    } else if (mode === 'reduction') {
      const red = _calcSortReduction(s);
      lines.push({ icon:'🪨', label:`Réduction −${red.value} dégâts / coup`, detail:`Protection ×${red.runes} · 1 dégât minimum (${_protectionDuration(s)})${monoStr}` });
    } else {
      // Mode CA — sauf si combo Bouclier réactif : la réaction instantanée ne donne pas de CA
      if (comboIds.has('bouclier_reactif')) {
        const tier = nbProt >= 3 ? 'Boss ou inférieur' : nbProt === 2 ? 'Élite ou inférieur' : 'Mob classique';
        lines.push({
          icon:'🛡️',
          label: `Bloque 1 attaque entrante`,
          detail: `Protection ×${nbProt} · plafond cible : ${tier} · pas de bonus CA, l'attaque est annulée en réaction`,
        });
      } else {
        const caLbl = _getSortCA(s);
        lines.push({ icon:'🛡️', label: caLbl, detail: `Bonus de CA${monoStr}` });
      }
    }
    });
  } else if (isRuneV2(s) ? s.runeV2.effect === 'heal' : !impact && hasDefensif && nbAmp > 0 && s.ampMode !== 'deplacement') {
    const soin = _calcHealDisplayParts(s, c);
    const detailParts = ['Soin de soutien', 'base 1d4'];
    if (soin.statMod) detailParts.push(`${soin.statLbl} ${_fmtSigned(soin.statMod)}`);
    if (soin.maitrise) detailParts.push(`Maîtrise ${_fmtSigned(soin.maitrise)}`);
    if (soin.setBonus) detailParts.push(`Set ${_fmtSigned(soin.setBonus)}`);
    lines.push({ icon:'💚', label:soin.label, detail:`${detailParts.join(' · ')}${monoStr}` });
  } else if (!isRuneV2(s) && hasDefensif && !impact) {
    lines.push({ icon:'🛡️', label:'Effet défensif', detail:'Décris l\'effet ci-dessous' });
  }

  // Cibles (uniquement si Dispersion solo : avec Amplification, elle répète la zone)
  const nbDisp = runes.filter(r => r === 'Dispersion').length;
  if (nbCibles > 1 && !(nbAmp > 0 && nbDisp > 0)) {
    const dispDetail = nbDisp === 1
      ? '1 rune Dispersion · cibles différentes uniquement'
      : `${nbDisp} runes Dispersion · cibles différentes`;
    lines.push({ icon:'🎯', label:`${nbCibles} cibles différentes`, detail: dispDetail });
  }

  // Lumière (élément lumineux + Concentration) : posée au sol ou sur un token.
  if (_isLightSpell(s)) {
    lines.push({ icon:'💡', label:`Lumière · rayon ${lightSpellRadius(s)} cases`,
      detail: s.runeV2?.balance ? `Au sol ou sur un pion (+${lightCarrierBonus(s)} cases d’éclairage).` : 'Posée au sol, ou sur un token (+3 m d’éclairage) · tant que la concentration tient' });
  }

  // Zone (Amplification ou manuelle)
  if (zoneCalc) {
    let zoneDetail = '';
    if (zoneCalc.source === 'runes') {
      if (zoneCalc.amp > 0 && zoneCalc.disp > 0) {
        zoneDetail = `Amplification ×${zoneCalc.amp} · Dispersion ×${zoneCalc.disp} → ${zoneCalc.count} zones plaçables`;
      } else {
        zoneDetail = `Amplification ×${zoneCalc.amp} · ${zoneCalc.w} cases`;
      }
    } else {
      zoneDetail = 'Zone manuelle (override MJ)';
    }
    // Sort de terrain : Amplification seule (sans Puissance ni Protection) → 2 tours par défaut
    const isTerrain = !isRuneV2(s) && zoneCalc.source === 'runes' && nbPuiss === 0 && nbProt === 0;
    if (isTerrain) zoneDetail += ' · 2 tours par défaut (sort de terrain)';
    lines.push({ kind:'zone', icon:'📐', label:`Zone ${zoneCalc.w}×${zoneCalc.h} cases`, detail: zoneDetail });
  }

  // Déplacement (soi / pousse / attire) — portée 1 à max (legacy : distance fixe)
  const depl = _calcSortDeplacement(s);
  if (depl) {
    const range = depl.max != null ? `1 à ${depl.max} cases` : `${depl.distance} cases`;
    const D = {
      self: { icon:'🏃', label:`Déplacement — soi-même · ${range}` },
      push: { icon:'↗',  label:`Déplacement — pousse la cible · ${range}` },
      pull: { icon:'↙',  label:`Déplacement — attire la cible · ${range}` },
    }[depl.mode] || { icon:'↔', label:`Déplacement · ${range}` };
    lines.push({ icon: D.icon, label: D.label, detail: 'Aucun dégât (sort de déplacement)' });
  }

  // Durée (base + rune Durée) — combo Sort canalisé persistant : tant que la concentration tient
  // Affichée uniquement pour les sorts persistants (Enchant, Affliction, Protection CA, rune Durée)
  if (_needsDureeBase(s)) {
    const duree = _calcSortDuree(s);
    const nbDur = runes.filter(r => r === 'Durée').length;
    const hasOverride = s.dureeBase && s.dureeBase >= 2;
    const baseVal = hasOverride ? s.dureeBase : 2;
    const runeBonus = duree - baseVal;
    if (comboIds.has('canalise_persistant')) {
      lines.push({
        icon:'⏱️',
        label: `Tant que concentration · ${nbDur + 1} tours après rupture`,
        detail: `Sort canalisé persistant · si la concentration est perdue, l'effet reste actif ${nbDur + 1} tours puis expire`,
      });
    } else if (_runeStateDuration(s)) {
      lines.push({icon:'⏱️',label:_runeStateDuration(s),detail:'Durée de l’état'});
    } else {
      const baseLbl = hasOverride ? `${baseVal} base (override)` : '2 base';
      const detail = [
        baseLbl,
        nbDur > 0 ? `+${runeBonus} (Durée ×${nbDur})` : '',
      ].filter(Boolean).join(' · ');
      lines.push({ icon:'⏱️', label:`${plural(duree, 'tour')}`, detail });
    }
  }

  // Lacération (branche d'Affliction) — réduction de CA + frappe de base.
  // Absorbée par la Sentinelle (Affliction + Invocation) → portée par la sentinelle.
  const lac = _calcLaceration(s);
  if (lac && !comboIds.has('sentinelle')) {
    lines.push({ icon:'🩸', label:`Affliction · Lacération · CA cible −${lac.reduction}${monoStr}`, detail:`Brut · plafond −${lac.max} (−${lac.maxElite} Élites/Boss) · ${lac.runes} Affliction · frappe l'attaque de base` });
  }

  // Chance
  const chc = comboIds.has('coup_chance') || s.runeV2?.effect === 'enchant' || (s.runeV2?.balance && s.runeV2.effect === 'summon') ? null : _calcChance(s);
  if (chc) {
    lines.push({ icon:'🍀', label:`RC ${chc.rc}–20`, detail:`Critique aussi max${chc.capped ? ' · plafond atteint' : ''}` });
  }

  // ── Enchantement (mode Dégâts ou État) ──────────────────────────────
  // Plus de slots — uniquement le mode et l'effet associé.
  // Combos absorbants (Arme invoquée) → ligne classique cachée.
  const nbEnch = runes.filter(r => r === 'Enchantement').length;
  const nbAff  = runes.filter(r => r === 'Affliction').length;
  const hideEnch = comboIds.has('arme_invoquee');
  const hideAff  = comboIds.has('sentinelle') || comboIds.has('regeneration');
  if (nbEnch > 0 && !hideEnch) {
    const mode    = s.enchantMode || 'dmg';
    // Cibles pilotées par Dispersion (pas par le nombre de runes Enchantement).
    const nbCib   = _calcSortCibles(s);
    const cibleStr = s.targetSelf ? 'sur soi' : nbCib === 1 ? 'sur 1 allié' : `sur ${nbCib} alliés`;
    const detailParts = isRuneV2(s) && mode === 'etat' ? [cibleStr] : [plural(_calcSortDuree(s),'tour'), cibleStr];
    // Mode décisif : si État → état affiché (jamais dégâts) ; si Dégâts → dégâts (jamais état)
    if (mode === 'etat') {
      const lib = _conditionsLibCache || [];
      const ids = (Array.isArray(s.enchantEtatIds) && s.enchantEtatIds.length)
        ? s.enchantEtatIds : (s.enchantEtatId ? [s.enchantEtatId] : []);
      const etats = ids.map(id => lib.find(c2 => c2.id === id)).filter(Boolean);
      const etat = etats[0] || null;   // le 1er porte les réglages fins (dégâts/déplacement)
      const lbl = etats.length
        ? etats.map(e => `${e.icon || ''} ${e.label}`).join(' + ')
        : '⚠ Aucun état choisi';
      const nbP = runes.filter(r => r === 'Puissance').length;
      const nbAmp = runes.filter(r => r === 'Amplification').length;
      const eff = etat?.effects || {};
      if (isRuneV2(s)) detailParts.push(...etats.map((e,i) => e.label+' : '+runeStateText(s,e,i)));
      else if (eff.dmgDealtBonus && eff.dmgDealtBonusScalesWithPower === false) {
        detailParts.push(...conditionBonusNotes(eff,s.enchantStateDmgFormula?.trim()));
      } else if (eff.dmgDealtBonus) {
        const auto = `${1 + nbP}d4 +2`;
        const formula = (s.enchantStateDmgFormula || '').trim() || auto;
        detailParts.push(`bonus dégâts ${formula}${formula !== auto ? ' · naturel' : ''}`);
      }
      if (!isRuneV2(s) && eff.movementBonus != null) {
        const base = Number.isFinite(parseInt(eff.movementBonus)) ? parseInt(eff.movementBonus) : 0;
        const auto = base + nbAmp;
        const manual = Number.isFinite(parseInt(s.enchantStateMoveBonus)) ? parseInt(s.enchantStateMoveBonus) : null;
        const bonus = manual != null ? manual : auto;
        detailParts.push(`+${plural(bonus, 'case')} de déplacement${manual != null && manual !== auto ? ' · naturel' : ''}`);
      }
      if (!isRuneV2(s) && eff.rangeBonus != null) {
        const base = Number.isFinite(parseInt(eff.rangeBonus)) ? parseInt(eff.rangeBonus) : 0;
        const bonus = base + nbAmp;
        detailParts.push(`+${plural(bonus, 'case')} de portée d'attaque`);
      }
      if (!isRuneV2(s)) detailParts.push(...enchantAttackNotes(eff));
      if (eff.concentrationCheck) detailParts.push(`JS ${etat?.defaultSaveStat || 'sagesse'} DD ${etat?.defaultDC || 11} si dégâts`);
      lines.push({ icon:'✨', label:`Enchantement · État sur allié : ${lbl}`,
                   detail: detailParts.join(' · ') });
    } else if (mode === 'toucher' || mode === 'deplacement') {
      const nbP   = runes.filter(r => r === 'Puissance').length;
      const bonus = Number.isFinite(parseInt(s.enchantBonus)) ? parseInt(s.enchantBonus) : (2 + nbP);
      const what  = mode === 'toucher'     ? { ic:'🎯', txt:`+${bonus} au toucher` }
                  :                          { ic:'👢', txt:`+${bonus} case${bonus>1?'s':''} de déplacement` };
      const note  = (s.enchantBonus == null || s.enchantBonus === '') ? ' · auto (2 + Puissance)' : '';
      lines.push({ icon: what.ic, label:`Enchantement · ${what.txt} sur allié`,
                   detail: detailParts.join(' · ') + note });
    } else {
      const degAuto = _calcEnchantDegats(s);
      const note = s.enchantDegats?.trim() ? '' : ' · auto (1+Puiss)d4+2';
      lines.push({ icon:'✨', label:`Enchantement · Bonus arme alliée +${degAuto}`,
                   detail: detailParts.join(' · ') + note });
    }
  }

  // ── Affliction (mode DoT ou État) ── (la branche Lacération est rendue plus haut)
  if (nbAff > 0 && !hideAff && s.afflictionMode !== 'laceration') {
    const mode = getAfflictionMode(s);
    const stateId = mode === 'etat' ? _afflictionStateId(s) : '';
    const etat = stateId
      ? _conditionMeta(stateId, {
          label: s.afflictionEtatLabel || s.afflictionStateLabel || s.classicStateLabel,
          icon: s.afflictionEtatIcon || s.afflictionStateIcon || s.classicStateIcon,
        })
      : null;
    const saveStat = afflictionSaveStat(s, etat);
    const dd = _calcAfflictionDD(s) ?? 11;
    const statLbl = statShort(saveStat) || saveStat;
    // Cibles pilotées par Dispersion (le nb de runes Affliction scale le DD, pas les cibles).
    const nbCib   = _calcSortCibles(s);
    const cibleStr = nbCib === 1 ? 'sur 1 ennemi' : `sur ${nbCib} ennemis`;

    if (mode === 'etat') {
      // Mode État : on affiche l'état appliqué, PAS la formule DoT
      const lbl = etat ? `${etat.icon || ''} ${etat.label}` : '⚠ Aucun état choisi';
      lines.push({ icon:'⛓', label:`Affliction · État : ${lbl}`,
                   detail: `${cibleStr} · JS ${statLbl} DD ${dd} pour résister` });
    } else {
      // Mode DoT : on affiche la formule de dégâts par tour
      const formula = _calcAfflictionDot(s);
      lines.push({ icon:'🩸', label:`Affliction · DoT ${formula} / tour`,
                   detail: `${cibleStr} · JS ${statLbl} DD ${dd} de la cible` });
    }
  }

  // Invocation — masquée si absorbée par un combo (Arme invoquée, Sentinelle)
  const hideInvoc = comboIds.has('arme_invoquee') || comboIds.has('sentinelle');
  if (runes.includes('Invocation') && !hideInvoc) {
    const iv = _calcInvocationStats(s);
    const nbAct = Array.isArray(s?.invocation?.actions) ? s.invocation.actions.length : 0;
    const dureeStr = iv.concentration ? 'maintenue (Concentration)' : `${iv.duree} tour${iv.duree>1?'s':''}`;
    const spirit = s.invocation?.mode === 'spirit';
    const count = _runeCounts(s).Invocation;
    if (s.runeV2?.balance && !spirit) {
      lines.push({icon:'🐾',label:`${plural(count,'créature')} · ${s.invocation?.mode === 'selected' ? 'sélection' : 'bibliothèque'}`,
        detail:[invocationBonusText(runes),dureeStr].filter(Boolean).join(' · ')});
    } else lines.push({
      icon:'🐾',
      label:`${spirit ? plural(count,'esprit') : 'Invocation'} · ${iv.pv} PV · CA ${iv.ca}`,
      detail:`Attaque ${iv.attaque} (toucher +${iv.toucher}) · déplacement ${iv.deplacement} · ${dureeStr}${nbAct?` · ${nbAct} action${nbAct>1?'s':''}`:''}`,
    });
  }

  // Détails Sentinelle — affichés à la place de la ligne classique Invocation/Affliction
  if (comboIds.has('sentinelle')) {
    const st = _calcSentinelStats(s);
    const nbSent = runes.filter(r => r === 'Invocation').length || 1;   // nombre piloté par la rune Invocation
    const countStr = nbSent > 1 ? ` · ×${nbSent} sentinelles` : '';
    lines.push({ icon:'🪤', label:`Sentinelle · ${st.hp} PV · CA ${st.ca}${countStr}`, detail:`Attaque ${st.dmg} · portée ${st.portee} cases · stationnaire · ${plural(_calcSortDuree(s), 'tour')}` });
  }

  // Concentration (rappel JS si pas déjà mentionné)
  if (!isSuspended && concentration && action !== 'action') {
    const dd = _calcConcentrationDD(s) ?? 11;
    lines.push({ kind:'concentration', icon:'🧠', label:'Concentration', detail:`JS Sagesse DD ${dd} si dégâts reçus · jusqu'à 10 tours` });
  }

  // Limite MJ (texte libre)
  if (s.mjNotes && s.mjNotes.trim()) {
    lines.push({ kind:'mjNote', icon:'🔒', label:'Limite MJ', detail: s.mjNotes.trim() });
  }

  return lines;
}

// Entité « hôte » des sorts. Par défaut null → comportement joueur inchangé
// (STATE.activeChar). Les PNJ posent un override le temps d'afficher leur onglet
// Sorts, pour que tout le moteur (rendu + édition) opère sur le PNJ.
let _spellEntityOverride = null;
export function setSpellEntity(entity) { _spellEntityOverride = entity || null; }

export function _getCurrentSpellChar() {
  const tab = charSession.getCurrentCharTab();
  const onSheet = tab === 'sorts' || (STATE.currentPage === 'characters' && isSheetOverview(tab));
  return _spellEntityOverride || (onSheet && charSession.getCurrentChar())
    || STATE.activeChar || charSession.getCurrentChar() || null;
}

// ── Présentateur partagé : UNE seule vérité d'affichage pour un sort ─────────
// Tolérant au legacy (icone/cout/description → icon/pm/effet). `pm` = coût
// effectif : override MJ > pm calculé > cout legacy, + delta Set Léger équipé.
// Consommé par la fiche, la quick-view, l'impression (le VTT a la même règle).
export function spellVM(s, pmDelta = 0) {
  const base = Number.isFinite(parseInt(s?.pmOverride)) ? parseInt(s.pmOverride)
    : Number.isFinite(parseInt(s?.pm)) ? parseInt(s.pm)
      : Number.isFinite(parseInt(s?.cout)) ? parseInt(s.cout)
        : null;
  const res = spellCostRes(s);
  // Le delta de coût du set d'armure (configuré en PM) est mis à l'échelle vers
  // la ressource du sort : PM −2 → PV −2, Or −10 (proportionnel au coût du noyau).
  const delta = spellSetCostDelta(pmDelta, res.id);
  const effective = base == null ? null : Math.max(0, base + delta);
  const appliedDelta = base == null ? 0 : effective - base;
  return {
    icon:  s?.icon || s?.icone || '✨',
    nom:   s?.nom || 'Sort sans nom',
    pm:    effective,
    pmBase: base,
    costDelta: appliedDelta,
    costReduced: appliedDelta < 0,
    costReduction: Math.max(0, -appliedDelta),
    resource: res.id,          // 'pm' | 'pv' | 'or' | 'none'
    resLabel: res.label,       // 'PM' | 'PV' | 'Or' | '—'
    resIcon:  res.icon,
    effet: s?.effet || s?.description || '',
  };
}

// Identifiant STABLE d'un sort (les index bougent au tri/drag ; le VTT peut
// mémoriser un sort — sort suspendu — au-delà d'un réordonnancement).
export function spellUid() {
  return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// Backfill opportuniste : pose un id stable sur les sorts qui n'en ont pas,
// à chaque écriture du tableau complet. Retourne true si au moins un ajout.
export function ensureSpellIds(sorts) {
  let changed = false;
  (sorts || []).forEach(s => {
    if (s && typeof s === 'object' && !s.id) { s.id = spellUid(); changed = true; }
  });
  return changed;
}
