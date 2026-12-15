import { beastTurnAuras, beastTurnRegen } from '../../shared/creature-rules.js';
import { effectIsActive, effectRound, summonExpired } from './vtt-effect-clock.js';
import { sameCamp } from './vtt-attack-rules.js';
import { carnetRowIds } from '../../shared/bestiary-carnet.js';

// Les réactions et la régénération sont des effets défensifs du coup reçu.
// Comme les états, ils sont appliqués avec les PV et suivent leur annulation.
// Leur durée dépend du combat ou du prochain tour, pas d'une dissipation.
export function isInnateEffect(effect) {
  return effect?.type === 'trait_spent' || effect?.type === 'regen_blocked';
}

export function keepInnateEffect(effect, combat, round = effectRound(combat)) {
  return effect?.type === 'trait_spent'
    ? !!combat?.active && effect.combat === (combat.techniqueCombatKey ?? null)
    : effect?.type === 'regen_blocked' && effect.expiresAtRound === round;
}

// La règle renvoie « touchee_2 » pour la ligne courante. Sur le pion,
// l'identifiant stable du carnet suit la capacité si une autre est supprimée.
export function reactionKeys(traits) {
  return new Map(carnetRowIds(traits).map((id,i) => {
    const trigger = traits[i]?.quand?.k || 'toujours';
    return [`${trigger}_${i}`, `${trigger}_${id}`];
  }));
}

export function reactionUses(token, combat, keys = new Map()) {
  if (!combat?.active) return {};
  // Compatibilité avec les combats commencés avant le passage aux effets.
  const uses = {};
  if (token.beastTraitCombatKey === (combat.techniqueCombatKey ?? null)) {
    for (const [key,count] of Object.entries(token.beastTraitUses || {})) uses[keys.get(key) || key] = count;
  }
  for (const effect of token.buffs || []) {
    if (effect?.type === 'trait_spent' && keepInnateEffect(effect,combat)) {
      uses[effect.trait] = Math.max(Number(uses[effect.trait]) || 0, Number(effect.spent) || 0);
    }
  }
  return uses;
}

export function regenBlockers(token, round) {
  const types = new Set(Array.isArray(token.dmgTypesSinceTurn) ? token.dmgTypesSinceTurn : []);
  for (const effect of token.buffs || []) {
    if (effect?.type === 'regen_blocked' && effect.expiresAtRound === round) types.add(effect.element);
  }
  return types;
}

export function creatureRegen(token, traits, round) {
  const hits = regenBlockers(token,round);
  return beastTurnRegen(traits).map(r => ({ ...r, blocked:r.sauf.some(type => hits.has(type)) }));
}

// Accumule toutes les réactions d'un impact avant l'écriture (survie + riposte).
// Ne réécrit pas les effets d'une cible inchangée, notamment si elle résiste au dégât.
export function incomingTraits(token, combat, traits) {
  const keys = reactionKeys(traits);
  const used = reactionUses(token, combat, keys);
  const spent = new Set();
  const blocked = new Set();
  const round = effectRound(combat);
  return {
    use(trait) {
      if (!combat?.active || trait.usages == null) return true;
      const key = keys.get(trait.key) || trait.key;
      const n = Number(used[key]) || 0;
      if (n >= trait.usages) return false;
      used[key] = n + 1;
      spent.add(key);
      return true;
    },
    left(trait) {
      return Math.max(0, trait.usages - (Number(used[keys.get(trait.key) || trait.key]) || 0));
    },
    damage(traits, parts) {
      const except = beastTurnRegen(traits).flatMap(r => r.sauf);
      if (!except.length) return;
      const previous = regenBlockers(token,round);
      for (const { resolved, damageTypeId:type } of parts || []) {
        if (resolved > 0 && except.includes(type) && !previous.has(type)) blocked.add(type);
      }
    },
    patch() {
      if (!spent.size && !blocked.size) return null;
      const buffs = (token.buffs || []).filter(effect => !isInnateEffect(effect)
        || (keepInnateEffect(effect,combat,round) && !spent.has(effect.trait)));
      for (const trait of spent) {
        buffs.push({ type:'trait_spent', combat:combat.techniqueCombatKey ?? null, trait, spent:used[trait] });
      }
      for (const element of blocked) buffs.push({ type:'regen_blocked', element, expiresAtRound:round });
      return { buffs };
    },
  };
}

// Les capacités de tour cessent avec le pion. Les effets « à 0 PV »
// sont des déclencheurs distincts : une explosion reste possible.
export function activeAuras(pawn, model, round) {
  if (!pawn?.pageId || !model || summonExpired(pawn,round) || !(Number(pawn.hp ?? model.pvMax) > 0)) return [];
  if (!Array.isArray(model.traits)) return [];
  return model.traits.flatMap((trait,index) =>
    trait && ['debut','fin'].includes(trait.quand?.k)
      ? beastTurnAuras([trait]).map(effect => ({ ...effect,index })) : []);
}

export function inAura(owner, target, effect, round, gap) {
  return !!target && owner.id !== target.id && owner.pageId === target.pageId && !sameCamp(owner,target)
    && !summonExpired(target,round) && gap(owner,target) <= effect.rayon;
}

export function supportsPack(pawn, actor, target, turn, adjacent, hp) {
  return !!pawn && !!actor.pageId && pawn.id !== actor.id && pawn.id !== target.id
    && pawn.pageId === actor.pageId && sameCamp(pawn,actor) && !summonExpired(pawn,turn)
    && adjacent(pawn,target) && hp(pawn) > 0;
}

export function auraCondition(target, effect, round, library, resistance) {
  const id = effect.etat;
  const entry = id && library[id];
  if (!entry || resistance(target, id, entry)?.k === 'imm') return null;
  return (target.conditions || []).some(c => c.id === id && effectIsActive(c,round)) ? null : entry;
}

// Les identifiants beast_arme_N restent ceux des boutons. Les compteurs
// doivent suivre la capacité, y compris si le MJ déplace ou retire une ligne.
export function creatureUseKey(row, index) {
  return row?.id ? 'naturelle_' + row.id : 'beast_arme_' + index;
}

function indexedKey(rows, oldKey) {
  const match = /^beast_arme_(\d+)$/.exec(oldKey);
  return match && rows[+match[1]] ? creatureUseKey(rows[+match[1]], +match[1]) : oldKey;
}

function stableCounters(source, rows) {
  const current = {};
  for (const [key,value] of Object.entries(source || {})) {
    const stable = indexedKey(rows,key);
    if (stable === key || !Object.hasOwn(source,stable)) current[stable] = value;
  }
  return current;
}

export function creatureUsage(token, opt, combat) {
  const usage = opt?.beastUsage;
  if (!usage?.k || !opt.id) return { blocked:false, label:'' };
  const key = opt.beastKey || opt.id;
  if (usage.k === 'combat') {
    const max = Math.max(1,parseInt(usage.v,10) || 1);
    const uses = combat?.active && token?.beastCombatKey === (combat.techniqueCombatKey ?? null) ? token?.beastCombatUses : null;
    const spent = parseInt(uses?.[key] ?? uses?.[opt.id],10) || 0;
    const remaining = Math.max(0, max - spent);
    return { blocked:!!combat?.active && remaining <= 0, remaining, max, label:`Épuisé ce combat (0/${max})` };
  }
  if (usage.k === 'recharge') {
    const spent = !!combat?.active && (token?.beastRecharge?.[key] ?? token?.beastRecharge?.[opt.id]) === true;
    return { blocked:spent, label:`↻ Recharge ${usage.v || 5}–6` };
  }
  return { blocked:false, label:'' };
}

// Conversion des anciens compteurs au prochain usage réel, jamais à l'ouverture.
// L'annulation doit comparer deux états ayant les mêmes clés.
export function spendCreatureUse(token, opt, combat, weapons) {
  const mode = opt?.beastUsage?.k;
  if (!combat?.active || !opt?.id || !['combat','recharge'].includes(mode)) return null;
  const limited = mode === 'combat';
  const field = limited ? 'beastCombatUses' : 'beastRecharge';
  const combatKey = combat.techniqueCombatKey ?? null;
  const same = !limited || token.beastCombatKey === combatKey;
  const before = same ? stableCounters(token[field], weapons || []) : {};
  const key = opt.beastKey || opt.id;
  const next = limited ? (parseInt(before[key],10) || 0) + 1 : true;
  return {
    before:{ [field]:before },
    patch:{ [field]:{...before,[key]:next}, ...(limited ? {beastCombatKey:combatKey} : {}) },
  };
}

// Le MJ peut consulter les recharges du prochain round sans lancer le dé.
export function pendingRecharges(source, weapons) {
  if (!source || !Array.isArray(weapons)) return [];
  const byKey = new Map(weapons.map((w,i) => [creatureUseKey(w,i), w]));
  const rows = [];
  for (const [key,pending] of Object.entries(stableCounters(source, weapons))) {
    const row = byKey.get(key);
    if (!pending || row?.usage?.k !== 'recharge') continue;
    const threshold = Math.max(2,Math.min(6,parseInt(row.usage.v,10) || 5));
    rows.push({ key, name:row.nom || 'Attaque', threshold, pending });
  }
  return rows;
}

/** Un tirage par capacité réellement en attente, au changement de round. */
export function rechargeCreature(source, weapons, roll = () => Math.floor(Math.random() * 6) + 1) {
  if (!source || !Array.isArray(weapons)) return null;
  const rows = pendingRecharges(source, weapons);
  const next = Object.fromEntries(rows.map(row => [row.key,row.pending]));
  const ready = [];
  let changed = rows.length !== Object.keys(source).length;
  for (const {key,name,threshold} of rows) {
    const d6 = roll();
    if (d6 < threshold) continue;
    delete next[key];
    changed = true;
    ready.push({ name, d6 });
  }
  return changed ? { next, ready } : null;
}
