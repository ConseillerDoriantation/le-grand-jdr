// ══════════════════════════════════════════════════════════════════════════════
// SPELL-FACTS.JS — Ce que fait un sort, en clair (fiche de l'onglet Sorts et
// file de validation MJ) : faits clés + lignes d'effet calculées.
// Module feuille partagé : une seule lecture des règles pour les deux écrans.
// ══════════════════════════════════════════════════════════════════════════════

import { recipeRunes, runeTransferOnly, runeEffect } from '../../shared/rune-forge.js';
import { _activeCombos, _buildSortResume, _calcSortCibles, _calcSortDuree, _runeStateDuration, _calcSortZone, _getSortAction, _needsDureeBase, noyauTypesFor, spellCostRes, spellVM } from './spells-calc.js';
import { getBestEquippedWeaponRange, getMainWeapon } from '../../shared/equipment-utils.js';
import { getSpellCastConsumable, spellCastRangeLabel } from '../../shared/spell-cast-requirements.js';
import { _esc, plural } from '../../shared/html.js';
import { _VTT_RUNE_META } from '../vtt/vtt-constants.js';   // icône + couleur de chaque rune (héritages compris)

const ACTION_LBL = { action: 'Action', action_bonus: 'Action bonus', reaction: 'Réaction' };
export function spellActivation(s) {
  const { action, concentration } = _getSortAction(s);
  // Pour Sort suspendu, cette rune sert au combo, sans concentration à tenir.
  const sustained = concentration && !_activeCombos(s).some(combo => combo.id === 'sort_suspendu');
  return { action, concentration: sustained, label: ACTION_LBL[action] || 'Action' };
}

export function spellCastFacts(s, c) {
  const npc = c?.__spellCol === 'npcs';
  const baseRange = npc ? parseInt(getMainWeapon(c).portee) || 1 : getBestEquippedWeaponRange(c);
  const range = { k: 'Portée', v: spellCastRangeLabel(s, baseRange), kind: 'range' };
  const cons = getSpellCastConsumable(s);
  if (!cons) return [range];
  return [range, { k: 'Consomme', v: `${cons.qty} × ${cons.nom}${cons.required ? '' : ' (facultatif)'}`, kind: 'item',
    title: cons.required ? 'Retiré de l’inventaire au lancement. L’objet est obligatoire.'
      : 'Retiré de l’inventaire si la quantité suffit. Son absence n’empêche pas le lancement.' }];
}

/** Faits clés : coût, activation, portée, zone (ou cibles), durée. */
export function spellFacts(s, c, pmDelta = 0) {
  const cost = spellVM(s, pmDelta);
  const costValue = cost.costReduced
    ? `${cost.pm} ${cost.resLabel} · réduction −${cost.costReduction} (base ${cost.pmBase})`
    : `${cost.pm ?? 0} ${spellCostRes(s).label}`;
  const facts = [{ k: 'Coût', v: costValue }];
  try {
    const { label, concentration } = spellActivation(s);
    facts.push({ k: 'Activation', v: `${label}${concentration ? ' · concentration' : ''}` });
    const zone = _calcSortZone(s);
    if (zone) {
      const area = `${zone.w}×${zone.h} cases`;
      facts.push(zone.count > 1 ? { k:'Zones', v:`${zone.count} poses de ${area}` } : { k:'Zone', v:area });
    }
    if (s.designMode === 'classic') {
      if (!zone || s.classicTarget) {
        const target = {
          enemy: zone ? 'Ennemis' : '1 ennemi', ally: zone ? 'Alliés' : '1 allié',
          self: 'Lanceur', any: 'Au choix',
        }[s.classicTarget];
        facts.push({ k: 'Cible', v: target || '1 cible' });
      }
      const d = parseInt(s.classicDuration ?? s.dureeBase) || 0;
      facts.push({ k: 'Durée', v: d > 0 ? plural(d, 'tour') : 'Instantané' });
    } else {
      const path = runeEffect(s);
      const paired = runeTransferOnly(s) || ['bond','pact'].includes(s.runeV2?.effect);
      const who = s.targetSelf ? 'Lanceur' : paired || path?.seal === 'ally' ? 'Autre allié'
        : path?.seal === 'friend' ? 'Allié ou toi' : path?.seal === 'enemy' || s.runeV2?.effect === 'returnState' ? 'Ennemi'
          : path?.special ? 'Allié ou toi' : '';
      if (['summon','sentinel'].includes(s.runeV2?.effect)) {
        const n = s.runeV2.runes.filter(r => r === 'Invocation').length || 1;
        const unit = s.runeV2.effect === 'sentinel' ? 'sentinelle' : s.invocation?.mode === 'spirit' ? 'esprit' : 'créature';
        facts.push({k:'Placement',v:plural(n,unit)});
      } else if (!zone && path && who) facts.push({k:'Cible',v:who});
      else if (!zone) facts.push({ k: 'Cibles', v: `${_calcSortCibles(s) || 1}` });
      const combos = new Set(_activeCombos(s).map(x => x.id));
      const ranks = (s.runes || []).filter(r => r === 'Durée').length;
      const d = _needsDureeBase(s) ? _calcSortDuree(s) : 0;
      if (combos.has('sort_suspendu')) facts.push({ k:'Réserve', v:plural(2 + 2 * ranks,'tour') });
      else if (combos.has('canalise_persistant')) facts.push({ k:'Durée', v:`Maintien + ${ranks + 1} tours` });
      else facts.push({ k:'Durée', v:_runeStateDuration(s) || (d ? plural(d, 'tour') : 'Instantané') });
    }
    const recharge = parseInt(s.cooldownTurns) || 0;
    if (recharge > 0) facts.push({ k: 'Recharge', v: plural(recharge, 'tour') });
  } catch { /* bibliothèques pas encore chargées : garder les faits indépendants */ }
  facts.splice(Math.min(2, facts.length), 0, ...spellCastFacts(s, c));
  return facts;
}

// Runes comptées, dans l'ordre canonique du grimoire (inconnues en fin).
const RUNE_ORDER = Object.keys(_VTT_RUNE_META);
const _rank = nom => { const i = RUNE_ORDER.indexOf(nom); return i < 0 ? RUNE_ORDER.length : i; };
function _runeCounts(s) {
  const counts = new Map();
  recipeRunes(s).forEach(r => counts.set(r, (counts.get(r) || 0) + 1));
  return [...counts.entries()].sort(([a], [b]) => _rank(a) - _rank(b));
}

/** Composition en pastilles colorées : éléments puis runes (comptées). */
export function spellCompositionTags(s) {
  const tag = (color, label) => `<span class="cs-grim-tag" style="--c:${color}">${label}</span>`;
  const parts = [
    s.designMode === 'classic' ? tag('#5bc0eb', 'Sort classique') : '',
    ...noyauTypesFor(s).map(t => tag(t.color || '#888', `${_esc(t.icon || '✦')} ${_esc(t.label || t.nom || 'Élément')}`)),
    ..._runeCounts(s).map(([nom, n]) => {
      const meta = _VTT_RUNE_META[nom] || {};
      return tag(meta.color || '#7c8aa5', `${meta.icon || '✦'} ${_esc(nom)}${n > 1 ? ` ×${n}` : ''}`);
    }),
  ].filter(Boolean);
  return parts.join('') || '<span class="cs-grim-tag is-warn">⚠ Élément à définir</span>';
}

/** Composition en une ligne d'icônes (« ⚡ · ⚔️×2 🎯 ») pour une liste compacte. */
export function spellCompositionIcons(s) {
  const elements = noyauTypesFor(s).map(t => t.icon || '✦').join('');
  const runes = _runeCounts(s).map(([nom, n]) => `${(_VTT_RUNE_META[nom] || {}).icon || '✦'}${n > 1 ? `×${n}` : ''}`).join(' ');
  return [elements, runes].filter(Boolean).join(' · ');
}

/** Lignes d'effet calculées, sans celles déjà dans les faits (activation, portée). */
export function spellEffectLines(s, c) {
  try {
    // Les titres et icônes sont personnalisables. On ne supprime que les
    // informations explicitement fournies ailleurs par la feuille.
    const lines = _buildSortResume(s, c);
    const effects = [];
    for (const line of lines) {
      switch (line.kind) {
        case 'range': case 'description': case 'mjNote': break;
        case 'activation':
          if (s.designMode !== 'classic' && line.detail && !lines.some(l => l.kind === 'concentration')) {
            effects.push({ icon: '🧠', label: 'Concentration', detail: line.detail });
          }
          break;
        case 'utility': effects.push({ ...line, label: 'Effet utilitaire' }); break;
        case 'zone': effects.push({ ...line, label: 'Placement' }); break;
        default: effects.push(line);
      }
    }
    return effects;
  } catch { // Matrices en cours de chargement : les faits restent disponibles.
    return [];
  }
}
