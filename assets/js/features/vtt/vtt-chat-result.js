// Une seule interprétation du jet pour la carte, la recherche et le rappel
// sur la table. Le total modifié et les dés écartés ne sont jamais critiques.
function freeNatural(message) {
  const groups = message.groups;
  if (!Array.isArray(groups) || groups.length !== 1) return null;
  const [group] = groups;
  if (Number(group?.faces) !== 20) return null;
  return group.kept ?? (group.rolls?.length === 1 ? group.rolls[0] : null);
}

// Les anciens sorts encodent parfois le jet uniquement dans le libellé.
// Ne retirer ce préfixe que si le dé est disponible dans la carte.
export function castPresentation(m) {
  const die = Number(m.castD20);
  const natural = Number.isInteger(die) && die >= 1 && die <= 20 ? die : null;
  let effect = String(m.castEffect || 'Sort activé');
  if (natural !== null) {
    effect = effect.replace(/^🎲\s*\d+(?:\s*💥\s*RC)?\s*·\s*/u, '');
    if (m.castEC && /^💔 Échec critique \(d20 = 1\) — sort raté/u.test(effect)) effect = 'Sort raté';
  }
  effect = effect.replace(/^⚔️\s*\+(.+) \/ arme alliée$/u, '+$1 aux dégâts')
    .replace(/^(?:🎯|👢|🍀|💚)\s*/u, '');
  return { natural, effect };
}

// Le champ historique pmCost désigne aussi un coût en PV, en garde ou en or.
// Les deux familles de techniques peuvent débiter la même ressource.
export function actionCosts(m, techniques = []) {
  const costs = new Map();
  const add = (res, amount) => {
    const n = Number(amount);
    if (res && res !== 'none' && Number.isFinite(n) && n > 0) costs.set(res, (costs.get(res) || 0) + n);
  };
  add(m.costRes || 'pm', m.pmCost);
  for (const t of techniques) add(t?.resourceType, t?.resourceCost);
  return [...costs];
}

export function rollDistinction(m) {
  if (!m || m.autoHit || m.actionUndone || m.shieldCancelled) return null;
  let raw, crit, fumble;
  switch (m.type) {
    case 'dice-free':
      raw = freeNatural(m);
      break;
    case 'roll':
      raw = m.rollRaw;
      crit = m.isCrit;
      fumble = m.isFumble;
      break;
    case 'cast':
      raw = m.castD20;
      crit = m.castIsCrit;
      fumble = m.castEC || m.castIsFumble;
      break;
    case 'attack':
    case 'attack-multi':
      raw = m.hitD20;
      crit = m.isCrit;
      fumble = m.isFumble;
      break;
    default:
      return null;
  }
  const n = Number(raw);
  const natural = Number.isInteger(n) && n > 0 && n <= 20 ? n : null;
  // Les seuils sur mesure (Chance, équipement, état...) ont priorité.
  if (fumble ?? natural === 1) return { tone:'fumble', label:'Échec critique', natural };
  if (crit ?? natural === 20) return { tone:'crit', label:'Réussite critique', natural };
  return null;
}

/** Résumé public, jamais de PV de la cible ni de CA. */
export function tableRollPreview(m) {
  const actor = m.characterName || m.attackerName || m.casterName || m.tokenName || m.charName || m.authorName || 'Table';
  const action = m.optLabel || m.rollSkill || m.rollFormula || m.formula || m.recipeName || m.sortLabel;
  const special = rollDistinction(m);
  let title = action, result;
  switch (m.type) {
    case 'roll': result = m.rollResult; break;
    case 'dice-free': result = m.total; break;
    case 'cast': result = m.castD20; break;
    case 'attack':
    case 'attack-multi':
      if (m.type === 'attack-multi') {
        result = m.isHeal ? m.hitD20 : m.hitTotal;
        title = [action, 'Zone'].filter(Boolean).join(' · ');
        break;
      }
      // Le rappel montre le résultat public. dmgApplied peut révéler les
      // derniers PV d'un adversaire et n'a pas sa place ici.
      result = m.isHeal ? m.hitD20 : m.autoHit ? null : m.hitTotal;
      if (m.shieldCancelled || m.isFumble || !(m.hit || m.isCrit || m.isHeal || m.halfDmg)) {
        title = [m.shieldCancelled ? 'Bloqué' : special ? '' : 'Raté', action].filter(Boolean).join(' · ');
      } else {
        const amount = Number(m.dmgTotal);
        const unit = m.isMana ? 'PM' : 'PV';
        const effect = m.dmgTotal == null || !Number.isFinite(amount) ? (m.isHeal ? 'Soin' : 'Touché')
          : m.isHeal || amount < 0 ? `+${Math.abs(amount)} ${unit}`
          : m.interaction === 'Immunité' ? 'Immunisé' : `${amount} dégâts`;
        title = [effect, action].filter(Boolean).join(' · ');
      }
      break;
    case 'chat': title = m.text; break;
    case 'save':
    case 'concentration-save':
    case 'craft':
      if (!m.immune && !m.forcedBreak) result = m.total;
      title = [action || 'Sauvegarde', m.immune ? 'Immunisé' : m.passed ? 'Réussi' : 'Échec'].join(' · ');
      break;
    case 'dot-tick':
      title = m.isHeal ? 'Régénération' : 'Dégâts périodiques';
      break;
  }
  return { actor, title:title || 'Action', special, result:result ?? null };
}
