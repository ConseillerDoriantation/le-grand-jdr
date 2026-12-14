// Raccourcis physiques de la rangée supérieure : AZERTY et QWERTY gardent
// les mêmes emplacements. Le pavé numérique reste dédié aux déplacements.
export const ACTION_KEYS = Object.freeze({ weapons:'A', spells:'S', items:'O', basic:'B' });
export const SPELL_SLOTS = 8;
export function digitKey(event) {
  return Number(/^Digit([1-8])$/.exec(event.code || '')?.[1]) || 0;
}

export function actionKey(event) {
  if (event.isComposing || event.repeat || event.defaultPrevented ||
      event.ctrlKey || event.metaKey || event.altKey) return null;
  if (event.shiftKey) {
    const slot = digitKey(event);
    return slot ? { category:'spells', slot } : null;
  }
  const key = event.key.toUpperCase();
  const category = Object.keys(ACTION_KEYS).find(cat => ACTION_KEYS[cat] === key);
  return category ? { category } : null;
}

// Identification par id, jamais par position dans un build. Pour les vieux
// sorts sans id, un nom unique est le seul repli sûr (pas les homonymes).
export function spellKey(option) {
  if (!option || option._itemAction || option.sortIdx == null) return '';
  if (option.spellId) return 'id:' + option.spellId;
  return option.label ? 'name:' + option.label.trim() : '';
}

export function assignedSpell(options, key) {
  if (!key) return null;
  const matches = options.filter(o => spellKey(o) === key);
  return matches.length === 1 ? matches[0] : null;
}

export function assignSlot(previous, key, slot) {
  const next = Array.from({ length: SPELL_SLOTS }, (_, i) => {
    const prior = previous?.[i];
    return typeof prior === 'string' && prior !== key ? prior : '';
  });
  if (key && Number.isInteger(slot) && slot > 0 && slot <= SPELL_SLOTS) next[slot - 1] = key;
  return next;
}
