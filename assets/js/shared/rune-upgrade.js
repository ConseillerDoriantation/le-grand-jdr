// Préparer un brouillon V2 sans modifier le sort original ni le catalogue.
import { activeRuneCombos, spellActionMode, spellTypes } from './spell-combos.js';
import { getAfflictionEtatId, getAfflictionMode, getProtectionModes } from './spell-runes.js';
import { forgeSpell, isRuneV2, runePath, runePathsFor } from './rune-forge.js';

export function prepareRuneUpgrade(source,{matrices,light=false} = {}) {
  if (!source || isRuneV2(source) || source.designMode === 'classic') return null;
  const old = Array.isArray(source.runes) ? source.runes : [];
  const combos = activeRuneCombos(source,matrices);
  const modes = new Set(getProtectionModes(source));
  const names = new Set(old);
  const mode = spellActionMode(source);
  const affliction = getAfflictionMode(source);
  const types = spellTypes(source);
  const paths = {
    arme_invoquee:'conjure', sentinelle:'sentinel', regeneration:'regen',
    coup_chance:'luck', bouclier_reactif:'shield', sort_suspendu:'reserve', drain:'drain',
  };
  let effect = paths[Object.keys(paths).find(id => combos.has(id))];
  if (!effect) {
    if (names.has('Invocation')) effect = 'summon';
    else if (names.has('Enchantement')) effect = modes.has('soin') ? 'healEnchant'
      : modes.has('ca') ? 'guardEnchant' : modes.has('reduction') ? 'resistEnchant' : 'enchant';
    else if (names.has('Lacération') || (names.has('Affliction') && affliction === 'laceration')) effect = 'lacerate';
    else if (names.has('Affliction')) effect = 'weaken';
    else if (source.ampMode === 'deplacement') effect = 'move';
    else if (modes.size) effect = modes.has('soin') ? 'heal' : modes.has('mana') ? 'mana'
      : modes.has('reduction') ? 'resist' : 'guard';
    else if (light) effect = 'light';
    else if (types.includes('defensif') && !types.includes('offensif') && !names.has('Puissance')) effect = 'heal';
    else if (names.has('Amplification')) effect = types.includes('utilitaire') && !types.includes('offensif')
      && !names.has('Puissance') ? 'terrain' : 'area';
    else if (names.has('Puissance') || types.includes('offensif')) effect = 'strike';
  }

  const healing = ['heal','healEnchant','mana','regen'].includes(effect);
  const enchants = runePath(effect)?.enchants;
  const mapped = old.map(key => {
    if (key === 'Réaction' || key === 'Action Bonus') return 'Déclenchement';
    if (key === 'Lacération') return 'Affliction';
    if (effect === 'move' && key === 'Amplification') return 'Mobilité';
    if (healing && key === 'Protection') return 'Vitalité';
    if (effect === 'regen' && key === 'Affliction') return 'Durée';
    return key;
  });
  const base = { ...source,actionMode:mode };
  if (enchants && source.enchantMode !== 'etat') {
    const state = {dmg:'empowered',deplacement:'swift',toucher:'guided'}[source.enchantMode || 'dmg'];
    if (state) {
      base.enchantMode = 'etat';
      base.enchantEtatId = state;
      base.enchantEtatIds = [state];
    }
  }
  if (effect === 'weaken') {
    base.afflictionMode = affliction;
    if (affliction === 'etat') base.afflictionEtatId = getAfflictionEtatId(source);
  }
  // Une frappe de base V1 pouvait n'avoir aucune Puissance. On explique
  // toute rune ajoutée, sans modifier la limite de la fiche.
  const path = mapped.length && runePathsFor(mapped,matrices,Infinity,light).find(p => p.id === effect);
  const warnings = [];
  if (!path || modes.size > 1 || (enchants && base.enchantMode && base.enchantMode !== 'etat')) {
    effect = '';
    warnings.push('Pas d’équivalent direct. Choisis une nouvelle composition ou reviens à l’original.');
  } else {
    if (path.missing.length) warnings.push('Ajout requis : '+path.missing.join(' + ')+'.');
    if (effect === 'regen') warnings.push('La formule de régénération et sa durée sont recalculées.');
    if (effect === 'summon' && !source.invocation) warnings.push('Vérifie le profil invoqué.');
    if (effect === 'mana') warnings.push('Vérifie le plafond des PM et la recharge.');
  }
  const runes = effect ? [...mapped,...path.missing] : [];
  const draft = forgeSpell(base,{effect,runes});
  return {draft,warnings};
}
