// Laboratoire : ni jet, ni état de partie. Les paramètres sont identiques
// pour chaque équipement, y compris les trois emplacements du programme.
import { calcCriticalEffectTotal, criticalEffectFormulaLabel } from './character-rules.js';
import { parseDiceAverage } from './weapon-sim.js';
import { pHit, pCrit } from './creature-rules.js';

// Somme de dés, sans tirage aléatoire : la demi-réussite est arrondie
// pour chaque résultat, pas après le calcul de la moyenne.
function distribution(count, faces, max) {
  if (max) return [[count * faces,1]];
  let odds = [1];
  for (let i=0; i<count; i++) {
    const next = new Array(odds.length + faces).fill(0);
    for (let n=i; n<odds.length; n++) for (let f=1; f<=faces; f++) next[n+f] += odds[n] / faces;
    odds = next;
  }
  return odds.map((p,n) => [n,p]).filter(([,p]) => p);
}

export function expectedImpact(action, target) {
  const { dice, bonus = 0, fixed = 0, critMin = 20, auto = false, heal = false,
    pen = 0, miss = 'none', max = false } = action;
  const expr = String(dice ?? '').trim();
  const { count,faces,flat } = parseDiceAverage(expr);
  if ((!count || !faces) && !/^-?\d+$/.test(expr)) return null;
  if (count > 30 || faces > 100 || count * faces > 360) return null;
  const start = fixed + (count ? flat : Number(expr));
  const ca = Math.round(target.ca * (1 - Math.min(100,Math.max(0,pen))/100));
  const check = { ca, bonus, critMin:Math.max(2,Math.min(20,critMin)), mode:target.mode, auto };
  const fumble = auto ? 0 : target.mode === 'adv' ? .0025 : target.mode === 'dis' ? .0975 : .05;
  const hit = heal ? 1 - fumble : pHit(check);
  const crit = pCrit(check);
  const outcomes = distribution(count,faces,max);
  const low = 1;
  const extraRolls = action.chance ? [[count * faces,1]] : outcomes;
  const standardCrit = criticalEffectFormulaLabel().replaceAll(' ','') === 'baseRoll+critRoll+fixedBonus';
  let normal = 0, partial = 0, critical = 0;
  // Les formules personnelles très lourdes sont signalées, pas évaluées
  // sur la moyenne des dés (arrondis et seuils fausseraient le résultat).
  if (!standardCrit && crit && !max && outcomes.length > 60) return null;
  for (const [n,prob] of outcomes) {
    const value = Math.max(low,n+start);
    normal += value*prob;
    if (miss === 'half') partial += Math.max(low,Math.floor(value/2))*prob;
    else if (miss === 'full') partial += value*prob;
    if (max || !crit) continue;
    if (standardCrit && start >= Number(heal)-2*count) critical += (n + (action.chance ? count*faces : count*(faces+1)/2) + start)*prob;
    else for (const [extra,p] of extraRolls) {
      critical += Math.max(Number(heal),standardCrit ? n+extra+start : calcCriticalEffectTotal({
        baseRoll:n, diceMax:count*faces, critRoll:extra, fixedBonus:start,
      })) * prob * p;
    }
  }
  if (max) critical = normal;
  return { hit, crit, normal, critical, ca,
    mean:(hit-crit)*normal + crit*critical + Math.max(0,1-hit-fumble)*partial };
}

export function simulateTurns(build, actions, target) {
  const funds = {pm:build.pm, pv:build.pv, or:build.gold, garde:build.garde || 0};
  const spent = {pm:0,pv:0,or:0,garde:0};
  const ready = new Map(), costs = new Map(), cache = new Map();
  const consumed = new Set();
  const incoming = Math.max(0,target.damage - build.reduction);
  const enemyHit = pHit({ ca:build.ca, bonus:target.attack });
  let damage = 0, heal = 0;
  const turns = actions.slice(0,3).map((action,i) => {
    if (!action || action.skip) return {skip:true};
    const { id, resource, cost = 0, cooldown = 0, ingredients, itemKey, itemQty = 1 } = action;
    if (action.reason) return {reason:action.reason};
    if (ready.get(id) > i) return {reason:'En recharge'};
    const available = ingredients?.filter(index => !consumed.has(index)) || [];
    if (itemKey && available.length < itemQty && action.required) {
      return {reason:`Ingrédient manquant : ${action.itemName} (${available.length}/${itemQty})`};
    }
    if (cost && !Object.hasOwn(funds,resource)) return {reason:'Coût inconnu'};
    if (funds.pv <= 0) return {reason:'À terre'};
    if (cost && (funds[resource] < cost || (resource === 'pv' && action.keepAlive && cost === funds.pv))) {
      return {reason:resource === 'or' ? 'Or insuffisant' : resource === 'garde' ? 'Garde insuffisante'
        : resource === 'pv' && cost === funds.pv ? 'Il faut conserver 1 PV' : resource.toUpperCase() + ' insuffisants'};
    }
    if (!cache.has(action)) cache.set(action, expectedImpact(action,target));
    const result = cache.get(action);
    if (!result) return {reason:'Formule à essayer sur le terrain'};
    if (itemKey && available.length >= itemQty) {
      for (const index of available.slice(0,itemQty)) consumed.add(index);
      costs.set(itemKey,(costs.get(itemKey) || 0)+itemQty);
    }
    if (cost) { spent[resource] += cost; funds[resource] -= cost; }
    if (cooldown) ready.set(id,i+cooldown);
    if (action.heal) heal += result.mean;
    else damage += result.mean;
    return {...result, action};
  });
  // Trois coups entrants indépendants, dégâts fixes par touche.
  const live = [1,3,3,1].reduce((sum,n,k) => funds.pv > k*incoming
    ? sum + n*(enemyHit**k)*((1-enemyHit)**(3-k)) : sum,0);
  return { turns, damage, heal, spent, costs, funds, enemyHit, incoming, live, taken:3*enemyHit*incoming };
}
