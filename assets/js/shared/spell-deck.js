/** Un sort « Toujours prêt » reste dans le Deck sans utiliser sa capacité. */
export function isAlwaysPreparedSpell(spell) {
  return spell?.alwaysPrepared === true;
}

/** Statut de validation canonique, compatible avec les sorts historiques. */
export function spellValidationState(spell) {
  if (spell?.mjValidation) return spell.mjValidation;
  if (typeof spell?.mjValidated === 'boolean') return spell.mjValidated ? 'ok' : 'pending';
  // Les sorts créés avant l'ajout de la validation MJ étaient implicitement
  // utilisables. Les bloquer aujourd'hui viderait artificiellement leur Deck.
  return 'ok';
}

/** Même décision depuis la fiche et depuis la console, sans modifier l'original. */
export function reviewedSpell(spell, verdict, note) {
  const updated = { ...spell, mjValidation: verdict, mjValidated: verdict === 'ok' };
  if (note != null) updated.mjNotes = note.trim();
  delete updated.mjReviewed;
  if (verdict === 'no') updated.actif = false;
  else if (isAlwaysPreparedSpell(spell)) updated.actif = true;
  return updated;
}

/** Indique si un sort actif consomme réellement un emplacement du Deck. */
export function spellUsesDeckSlot(spell) {
  return !!spell?.actif && !isAlwaysPreparedSpell(spell);
}

/** Résumé canonique du Deck : sorts disponibles, capacité utilisée et exceptions. */
export function getDeckUsage(spells = []) {
  return (Array.isArray(spells) ? spells : []).reduce((usage, spell) => {
    if (!spell?.actif) return usage;
    usage.active += 1;
    if (isAlwaysPreparedSpell(spell)) usage.free += 1;
    else usage.used += 1;
    return usage;
  }, { active: 0, used: 0, free: 0 });
}

/** Un sort gratuit peut entrer dans le Deck même si sa capacité est pleine. */
export function deckHasRoomFor(spell, spells, deckMax) {
  if (spell?.actif || isAlwaysPreparedSpell(spell)) return true;
  if (!Number.isFinite(deckMax)) return true;
  return getDeckUsage(spells).used < Math.max(0, deckMax);
}
