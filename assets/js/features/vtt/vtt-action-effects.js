// Firestore distingue le contrôle (position, PM, économie du tour) et
// les effets reçus, même si le lanceur est aussi la cible. Garder l'effet
// principal et le paiement dans le lot ; ne différer que la partie annexe.
export function planTokenEffect(patch, isAdmin) {
  if (isAdmin) return { primary:patch };
  const control = {}, effect = {};
  for (const [key, value] of Object.entries(patch)) {
    if (['hp','pvCombatHp','conditions','buffs'].includes(key)) effect[key] = value;
    else control[key] = value;
  }
  if (!Object.keys(control).length || !Object.keys(effect).length) return { primary:patch };
  // Un déplacement ou une dépense sur le pion lui-même est prioritaire
  // sur la consommation d'une charge de relance.
  if ('col' in control || 'pm' in control || 'pmCombat' in control) {
    return { primary:control, extra:effect };
  }
  return { primary:effect, extra:control };
}

// Un JS réussi, une case bloquée ou un échec critique ne doivent jamais
// remettre un pion à son ancienne place quand le MJ annule plus tard.
export function directTokenUndo(previous, patch) {
  const result = {};
  for (const key of ['hp','pm','pmCombat','conditions','buffs','col','row']) {
    if (Object.hasOwn(patch,key) && Object.hasOwn(previous,key)) result[key] = previous[key];
  }
  if (Object.hasOwn(result,'hp') && previous.combatHpEstimate) {
    result.combatHpEstimate = previous.combatHpEstimate;
  }
  if (Object.hasOwn(result,'col')) result.landed = { col:patch.col, row:patch.row };
  return result;
}

// Seules les utilisations dépensées par cette attaque sont réversibles.
// Pas d'inventaire, de fiche complète ni d'état d'un autre round dans le journal.
const counterFields = {
  techniqueCooldowns:'round', techniqueCombatUses:'combat', techniqueSessionUses:'session',
  beastCombatUses:'combat', beastRecharge:'round',
};
function counterScope(field, session) {
  const combat = session?.combat;
  if (counterFields[field] === 'session') return session?.techniqueSessionKey || 'legacy';
  if (!combat?.active) return null;
  const key = combat.techniqueCombatKey ?? 'legacy';
  return counterFields[field] === 'round' ? [key, combat.turnEpoch ?? 0, combat.round ?? 0].join(':') : key;
}

export function captureCounters(token, patch, session) {
  const spent = [];
  for (const field of Object.keys(counterFields)) {
    if (!patch[field]) continue;
    const scope = counterScope(field,session);
    const keyField = field === 'techniqueSessionUses' ? 'techniqueSessionKey'
      : field === 'techniqueCombatUses' ? 'techniqueCombatKey'
      : field === 'beastCombatUses' ? 'beastCombatKey' : null;
    const before = !keyField || token[keyField] === patch[keyField] ? token[field] : null;
    for (const [key, after] of Object.entries(patch[field])) {
      const previous = before?.[key] ?? null;
      if (previous !== after) spent.push({field,key,scope,previous,after});
    }
  }
  return spent;
}

export function restoreCounters(token, counters, session) {
  const patch = {};
  for (const row of counters || []) {
    const {field,key,scope,previous,after} = row;
    if (!Object.hasOwn(counterFields,field) || typeof key !== 'string'
        || scope == null || scope !== counterScope(field,session)
        || !Object.hasOwn(token[field] || {},key) || token[field][key] !== after) continue;
    if (previous != null && typeof previous !== 'boolean'
        && !(Number.isSafeInteger(previous) && previous >= 0 && previous < after)) continue;
    const map = patch[field] ??= {...token[field]};
    if (previous == null) delete map[key];
    else map[key] = previous;
  }
  return patch;
}

// Firestore peut renvoyer les mêmes champs dans un autre ordre. Les effets
// sont de petites données JSON ; comparer le contenu, pas l’ordre des clés.
function effectKey(effect) {
  return JSON.stringify(effect, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])) : item);
}

function effectDiff(previous, current) {
  const keys = current.map(effectKey);
  const removed = [];
  previous.forEach((effect,index) => {
    const found = keys.indexOf(effectKey(effect));
    if (found === -1) removed.push(index);
    else keys[found] = null;
  });
  const added = current.filter((_,index)=>keys[index] !== null);
  return added.length || removed.length ? { added, removed } : null;
}

// Retirer uniquement ce qui a été appliqué et rétablir les remplacements.
// Si l'effet lui-même a changé depuis, ne pas écraser la nouvelle version.
function restoreEffects(previous, current, patch) {
  if (!Array.isArray(current) || !Array.isArray(patch?.added) || !Array.isArray(patch?.removed)) return null;
  const kept = current.slice();
  for (const added of patch.added) {
    const key = effectKey(added);
    const found = kept.findIndex(item => effectKey(item) === key);
    if (found < 0) return null;
    kept.splice(found,1);
  }
  for (const index of patch.removed) {
    const old = previous[index];
    if (!old || !Number.isInteger(index)) return null;
    if (kept.some(item => old.id ? old.id === item?.id
      : old.type === item?.type && old.casterId === item?.casterId && old.sortLabel === item?.sortLabel)) return null;
    kept.splice(index,0,old);
  }
  return kept;
}

// Le journal n'a pas besoin de toutes les jauges de tous les participants.
// Pour une dépense effective on garde le résultat : une correction manuelle
// postérieure, sans entrée dans le journal, reste ainsi détectable.
export function changedFields(before, now) {
  const values = { ...before }, after = {};
  for (const [key,value] of Object.entries(now)) {
    if (!Object.hasOwn(before,key)) continue;
    if ((key === 'buffs' || key === 'conditions') && Array.isArray(value) && Array.isArray(before[key])) {
      const diff = effectDiff(before[key],value);
      if (diff) after[key] = diff;
      else delete values[key];
      continue;
    }
    if (JSON.stringify(value) === JSON.stringify(before[key])) delete values[key];
    else if (Number.isFinite(value)) after[key] = value;
  }
  if (!Object.hasOwn(values,'hp')) delete values.combatHpEstimate;
  if (Object.keys(after).length) values.after = after;
  return values;
}

// Les sorts directs ont un historique partiel. Si le prochain journal ne
// touche que la position, chercher plus loin pour les PV, les états, etc.
// null : cette action et une suivante ont changé la même valeur.
export function reversibleFields(before, now, later) {
  const restore = { ...before };
  for (const [key, current] of Object.entries(now)) {
    if (!Object.hasOwn(before,key)) continue;
    if ((key === 'buffs' || key === 'conditions') && before.after?.[key] && Array.isArray(before[key])) {
      const list = restoreEffects(before[key],current,before.after[key]);
      if (!list) return null;
      restore[key] = list;
      continue;
    }
    if (Object.hasOwn(before.after || {},key) && current !== before.after[key]) return null;
    const next = later.find(row => row && Object.hasOwn(row,key));
    if (!next) continue;
    const intermediate = JSON.stringify(next[key]);
    if (JSON.stringify(before[key]) === intermediate) delete restore[key];
    else if (intermediate !== JSON.stringify(current)) return null;
  }
  return restore;
}

// Les sauvegardes et premiers effets d'un sort ont leur propre entrée dans le
// journal. L'identifiant de l'action ne s'étend pas aux tours ultérieurs.
export function linkedSpellResults(cast, messages) {
  if (!cast?.statsActionId || !['cast','affliction-cast'].includes(cast.type)) return [];
  return messages.filter(m => m.id && !m.actionUndone && m.effectOf === cast.statsActionId
    && m.authorId === cast.authorId && Object.hasOwn(cast.undo?.tokens || {}, m.tokenId)
    && (m.type === 'save' || (m.type === 'dot-tick' && m.immediate)));
}

// Les deux effets s'appliquent dans cet ordre. Conserver le potentiel public
// séparé du delta réel, notamment face à un adversaire aux PV masqués.
export function impactOnSource({ current, max }, drain, riposte) {
  const heal = Math.max(0, Math.min(drain, max - current));
  const hurt = Math.max(0, Math.min(riposte, current + heal));
  return {
    next:current + heal - hurt,
    effects:{
      ...(drain > 0 ? { drain:{ amount:drain, applied:heal } } : {}),
      ...(riposte > 0 ? { riposte:{ amount:riposte, applied:hurt } } : {}),
    },
  };
}

// Un bouclier rend les PV effectivement retirés, pas le surplus du dé.
// Sur les anciens jets à 0 PV, l'instantané d'annulation peut préciser la perte.
export function shieldLoss(message) {
  const rolled = Number(message?.dmgTotal);
  if (!Number.isFinite(rolled) || rolled <= 0) return 0;
  let amount = message.dmgApplied;
  const before = message.undo?.tokens?.[message.defenderTokenId]?.hp;
  if (amount == null && Number.isFinite(before) && Number.isFinite(message.newHp)) amount = before - message.newHp;
  return Math.max(0, Math.min(rolled, Number.isFinite(amount) ? amount : rolled));
}

export function shieldRecovery(message, current, max, price = 0) {
  const restored = Math.min(shieldLoss(message), Math.max(0, max - current));
  return { restored, hp:Math.max(0, current + restored - price) };
}

// La liste est chronologique (dernier message à la fin). Dans le combat
// en cours, le défenseur choisit son coup ; hors combat, seul le dernier.
export function reactiveHits(messages, combat) {
  const hits = new Set(), last = new Map();
  const round = combat?.active ? combat.round : 0;
  for (const m of messages) {
    if (m?.type !== 'attack' || m.isHeal || m.isMana || m.simulated || m._optimistic || m.gmOnly || m.actionUndone
      || !m.defenderTokenId || !m.id || shieldLoss(m) <= 0) continue;
    if (Number.isFinite(m.round) && m.round !== round) continue;
    if (m.hitEpoch != null && m.hitEpoch !== combat?.turnEpoch) continue;
    if (m.combatKey != null && m.combatKey !== combat?.techniqueCombatKey) continue;
    if (round > 0 && Number.isFinite(m.round)) {
      if (!m.shieldCancelled) hits.add(m.id);
    } else last.set(m.defenderTokenId, m);
  }
  for (const m of last.values()) if (!m.shieldCancelled) hits.add(m.id);
  return hits;
}
