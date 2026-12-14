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

// Le journal n'a pas besoin de toutes les jauges de tous les participants.
// Pour une dépense effective on garde le résultat : une correction manuelle
// postérieure, sans entrée dans le journal, reste ainsi détectable.
export function changedFields(before, now) {
  const values = { ...before }, after = {};
  for (const [key,value] of Object.entries(now)) {
    if (!Object.hasOwn(before,key)) continue;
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
    if (Object.hasOwn(before.after || {},key) && current !== before.after[key]) return null;
    const next = later.find(row => row && Object.hasOwn(row,key));
    if (!next) continue;
    const intermediate = JSON.stringify(next[key]);
    if (JSON.stringify(before[key]) === intermediate) delete restore[key];
    else if (intermediate !== JSON.stringify(current)) return null;
  }
  return restore;
}
