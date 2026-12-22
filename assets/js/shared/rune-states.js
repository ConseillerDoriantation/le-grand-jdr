// Contraintes qui dépendent de la bibliothèque de l’aventure et des choix
// de la recette. Utiliser les effets (y compris les états créés par le MJ),
// jamais le libellé d’un état pour décider s’il progresse.
import { runePath, runeRanks, stateRune } from './rune-forge.js';
import { signedNumber } from './format.js';
import { conditionBonusNotes } from './condition-bonuses.js';
import { CONDITION_DEFAULT_LIBRARY } from './conditions.js';

export function canManipulateCondition(lib, effect) {
  if (!lib || ['unconscious','dead','incapacitated','downed'].includes(lib.id)) return false;
  if (effect === 'dome') {
    // Un effet consommé réapparaîtrait après chaque coup ; une entrave
    // contournerait les sauvegardes du sol. Même règle pour les états du MJ.
    const e = lib.effects || {};
    if (lib.spellUsage?.enchantment === false || !canExtendCondition(lib)
      || e.breakOnAttack || e.breakOnHit || e.breakConcentration || e.concentrationCheck
      || e.cantCastSpells || e.tauntLock || e.movementMod === 0 || e.movementBonus < 0 || e.rangeBonus < 0
      || e.attackBy === 'dis' || [e.attackAgainst,e.attackAgainstMelee,e.attackAgainstRanged].includes('adv')
      || e.dmgTakenBonus || e.dmgDealtMalus || e.checkDisadvantageStats?.length || e.saveDisadvantageStats?.length
      || e.failsStrSaves || e.failsDexSaves || e.meleeCritOnHit) return false;
    return !!(e.movementBonus > 0 || e.rangeBonus > 0 || e.critRangeBonus > 0 || e.dmgDealtBonus
      || e.attackBy === 'adv' || [e.attackAgainst,e.attackAgainstMelee,e.attackAgainstRanged].includes('dis')
      || e.checkAdvantageStats?.length || e.saveAdvantageStats?.length || e.dmgReductionPct > 0);
  }
  if (lib.spellUsage?.affliction === false) return false;
  if (effect === 'ground') {
    // Une aura ne peut ni se consommer, ni empêcher sa victime de sortir.
    const e = lib.effects || {};
    if (!canExtendCondition(lib) || e.movementMod === 0 || e.tauntLock) return false;
    return !!(e.movementBonus < 0 || e.attackBy === 'dis' || e.attackAgainst === 'adv'
      || e.cantCastSpells || e.dmgDealtMalus || e.checkDisadvantageStats?.length || e.saveDisadvantageStats?.length);
  }
  // Renvoi est lancé par le porteur : un sort qui lui interdit d’agir
  // ne pourrait jamais être renvoyé. Un allié peut toujours le dissiper.
  return effect !== 'returnState' || !(lib.effects?.cantAct || lib.effects?.cantCastSpells);
}

// Si le porteur doit réagir lui-même, il doit encore pouvoir agir à ce
// moment-là. La fin de l'incapacité reste un déclencheur parfaitement valide.
export function canWatchCondition(w, state, self = false) {
  if (!state) return false;
  const reacts = self || w.effect === 'recall' || w.effect === 'portal';
  if (!reacts || w.trigger === 'lost') return true;
  return !(state.effects?.cantAct || state.effects?.cantCastSpells);
}
export const transferredTurns = (lib, remaining) =>
  Math.max(1,Math.min(2, Number(remaining) || 2,Number(lib?.defaultDuration) || (lib?.effects?.cantAct ? 1 : 2)));

export function runeConditionRank(weave, cost) {
  const key = stateRune(weave.effect);
  const need = Math.max(1,Math.min(3,Number(cost) || 1));
  const n = runeRanks(weave.runes)[key] || 0;
  // Renvoi et Contagion peuvent volontairement augmenter leur DD.
  const rank = ['cleanse','dome'].includes(weave.effect) ? need : Math.max(need,n);
  if (rank === n) return weave.runes;
  return [...weave.runes.filter(r => r !== key),...Array(rank).fill(key)];
}

export const canExtendCondition = lib => !!lib && !lib.effects?.cantAct
  && !lib.effects?.consumedByAttackAgainst && !lib.effects?.consumedByElementHit;

// La contrainte porte sur le porteur : un allié distinct peut maintenir le sort.
export function selfConcentrationIssue(states) {
  const blocker = states.find(s => s?.effects?.breakConcentration || s?.effects?.cantCastSpells);
  return blocker ? `${blocker.label || 'Cet état'} empêche de maintenir ce sort sur soi. Cible un autre allié ou remplace Concentration par Durée.` : '';
}

export function runeConditionDuration(weave, lib, baseTurns = 0) {
  const fallback = lib?.effects?.cantAct ? 1 : 2;
  const normal = Number(lib?.defaultDuration) > 0 ? Number(lib.defaultDuration) : fallback;
  if (lib?.effects?.consumedByAttackAgainst) return null;
  if (!canExtendCondition(lib)) return normal;
  const ranks = runeRanks(weave.runes);
  const base = Math.max(normal, Number(baseTurns) || 0);
  if (ranks.Concentration) return Math.max(10, base);
  return base + 2 * (ranks.Durée || 0);
}

// Même échéance dans la fenêtre de confirmation et dans l'état posé.
export function enchantmentDuration(opt, lib) {
  if (lib.effects?.consumedByAttackAgainst) return null;
  if (opt.classicDuration > 0) return opt.classicDuration;
  const weave = opt.weave || { runes:opt.stateRunes || (opt.mods?.concentration ? ['Concentration'] : []) };
  return runeConditionDuration(weave,lib,opt.stateBaseTurns);
}

export const enchantCritical = (effects, extra) =>
  Math.min(3,Math.max(1,Number(effects?.critRangeBonus) || 1) + (extra || 0));

export function enchantAttackNotes(e) {
  const notes = [];
  if (e.attackBy === 'adv') notes.push('avantage aux attaques');
  if (e.attackAgainst === 'dis') notes.push('désavantage aux attaques contre la cible');
  if (e.attackAgainstRanged === 'dis') notes.push('désavantage aux attaques à distance contre la cible');
  if (e.attackAgainstMelee === 'dis') notes.push('désavantage aux attaques de mêlée contre la cible');
  return notes;
}

// Le dôme applique l'état de base : Amplification paie la surface, pas
// des cases de vitesse ou de portée. Il ne colore pas les armes non plus.
export function domeStateText(state) {
  const e = state?.effects || {};
  const bonuses = enchantAttackNotes(e);
  if (e.movementBonus) bonuses.push(`${signedNumber(e.movementBonus)} déplacement`);
  if (e.rangeBonus) bonuses.push(`${signedNumber(e.rangeBonus)} portée`);
  if (e.critRangeBonus) bonuses.push(`seuil de critique −${e.critRangeBonus}`);
  if (e.dmgDealtBonus) bonuses.push(e.dmgDealtBonusByLevel?.length ? 'Dégâts selon le niveau' : `+${e.dmgDealtBonus} dégâts`);
  if (e.dmgReductionPct) bonuses.push(`−${e.dmgReductionPct} % de dégâts subis`);
  return bonuses.join(' · ') || state?.desc || state?.label || '';
}

export function runeStateText(spell, state, index = 0) {
  const ranks = runeRanks(spell.runeV2.runes);
  const effects = state.effects || {};
  const data = [];
  if (runePath(spell.runeV2.effect)?.enchants) {
    data.push(...enchantAttackNotes(effects));
    if (effects.movementBonus != null) {
      const manual = !index ? parseInt(spell.enchantStateMoveBonus) : NaN;
      const bonus = Number.isFinite(manual) ? manual : Number(effects.movementBonus)+(ranks.Amplification || 0);
      data.push(`${signedNumber(bonus)} déplacement`);
    }
    if (effects.rangeBonus != null) data.push(`${signedNumber(Number(effects.rangeBonus)+(ranks.Amplification || 0))} portée`);
    if (effects.critRangeBonus != null) data.push(`seuil de critique −${enchantCritical(effects,ranks.Chance)} (min. 17)`);
    const manual = !index && spell.enchantStateDmgFormula?.trim();
    if (effects.dmgDealtBonus && effects.dmgDealtBonusScalesWithPower !== false) {
      data.push('dégâts '+(manual || `${1+(ranks.Puissance || 0)}d4 +2`));
    }
    data.push(...conditionBonusNotes(effects,manual));
  }
  const turns = runeConditionDuration(spell.runeV2,state,spell.dureeBase);
  data.push(turns === null ? 'jusqu’au premier coup' : `${turns} tour${turns > 1 ? 's' : ''}`);
  return data.join(' · ');
}

// Le texte générique décrit souvent le rang de base. Si les seules données
// de l’état sont déjà chiffrées, ne pas annoncer un deuxième bonus différent.
export function runeStateNote(spell,state,index) {
  const values = runeStateText(spell,state,index);
  const fields = Object.keys(state.effects || {});
  // Le résumé des paliers vient des réglages actuels. Ne pas répéter
  // les anciens chiffres de la description standard si le MJ les a modifiés.
  if (state.effects?.dmgDealtBonusByLevel?.length && state.effects.dmgDealtBonusScalesWithPower === false
    && runePath(spell.runeV2.effect)?.enchants
    && state.desc === CONDITION_DEFAULT_LIBRARY.find(s => s.id === state.id)?.desc) {
    return values + ' · Puissance sans effet sur ce bonus';
  }
  const quantified = fields.length && runePath(spell.runeV2.effect)?.enchants && fields.every(k =>
    ['critRangeBonus','rangeBonus','movementBonus','dmgDealtBonus'].includes(k)
    || k === 'attackBy' && state.effects[k] === 'adv'
    || ['attackAgainst','attackAgainstMelee','attackAgainstRanged'].includes(k) && state.effects[k] === 'dis');
  return values + (!quantified && state.desc ? ' — '+state.desc : '');
}

export function enchantRanks(states, spell = {}) {
  const scale = (state, i) => {
    const eff = state?.effects || {};
    const power = eff.dmgDealtBonus && eff.dmgDealtBonusScalesWithPower !== false
      && (i || !spell.enchantStateDmgFormula?.trim());
    const movement = eff.movementBonus != null && (i || !Number.isFinite(parseInt(spell.enchantStateMoveBonus)));
    return {
      Puissance:power ? 4 : 0,
      Amplification:movement || eff.rangeBonus != null ? 3 : 0,
      Chance:eff.critRangeBonus != null ? 3 - enchantCritical(eff,0) : 0,
    };
  };
  const max = {Puissance:0,Amplification:0,Chance:0};
  states.forEach((state,i) => {
    for (const [k,v] of Object.entries(scale(state,i))) max[k] = Math.max(max[k],v);
  });
  return max;
}

// Vérifier le budget au moment de composer. On n'interdit pas de lancer
// un ancien sort si les tarifs ou la bibliothèque ont évolué depuis.
export function runeStateIssue(spell, states, costOf) {
  const w = spell.runeV2;
  const ranks = runeRanks(w.runes);
  if (w.effect === 'cleanse' && states[0] && ranks.Altération !== costOf(states[0])) {
    return 'Le coût de la dissipation doit correspondre à celui de l’état.';
  }
  if (runePath(w.effect)?.enchants) {
    if (!states.length || !states[0]) return 'Choisis un état à transmettre.';
    if (states.some(s => !s)) return 'Un état choisi n’est plus disponible.';
    if (states.some(s => s.spellUsage?.enchantment === false)) return 'Un état choisi n’est pas autorisé en enchantement.';
    if (new Set(states.map(s => s.id)).size !== states.length) return 'Choisis des états différents : un état ne se cumule pas.';
    if (ranks.Concentration && (spell.targetSelf || Number(spell.portee) === 0)) {
      const issue = selfConcentrationIssue(states);
      if (issue) return issue;
    }
    const spent = states.reduce((n,state) => n + costOf(state),0);
    if (spent < ranks.Enchantement) return 'Choisis un autre état ou retire les runes Enchantement inutilisées.';
    if (spent > ranks.Enchantement) return 'Il manque des runes Enchantement pour ces états.';
    for (const [r,max] of Object.entries(enchantRanks(states,spell))) {
      if (ranks[r] > max) return `${r} n’améliore pas ces états à ce rang. Retire cette rune ou change d’état.`;
    }
  }
  // Durée prolonge aussi l’armure, même si sa bénédiction est consommable.
  if (states.length && runePath(w.effect)?.kind !== 'ward' && (ranks.Durée || ranks.Concentration) && !states.some(canExtendCondition)) {
    return 'La durée de cet état est fixe. Retire les runes qui le prolongent.';
  }
  return '';
}
