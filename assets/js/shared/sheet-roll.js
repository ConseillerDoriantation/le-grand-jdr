/** Jet de lecture seul : aucun envoi à la table, ni coût ni persistance. */
export function sheetRoll(modifier = 0, mode = '', random = Math.random) {
  const die = () => Math.floor(random() * 20) + 1;
  const dice = [die()];
  const compare = mode === 'advantage' ? Math.max : mode === 'disadvantage' ? Math.min : null;
  if (compare) dice.push(die());
  const natural = compare ? compare(...dice) : dice[0];
  return { dice, natural, modifier, total: natural + modifier };
}
