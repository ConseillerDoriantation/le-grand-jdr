// Grammaire commune au chat et aux jets dans un texte. Valider une formule
// n'effectue aucun tirage et ne publie rien.
export function parseDiceExpression(expr) {
  const clean = String(expr || '').toLowerCase().replace(/\s+/g,'');
  if (!clean || !/^[0-9d+-]+$/.test(clean) || /^[+-]|[+-]$|[+-]{2}/.test(clean)) return null;
  const terms = [];
  for (const raw of clean.match(/[+-]?[^+-]+/g)) {
    const sign = raw[0] === '-' ? -1 : 1;
    const value = raw.replace(/^[+-]/,'');
    const dice = /^(\d*)d(\d+)$/.exec(value);
    if (dice) {
      const n = Number(dice[1] || 1), faces = Number(dice[2]);
      if (n < 1 || n > 100 || faces < 1 || faces > 1000) return null;
      terms.push({type:'dice',n,faces,sign});
    } else if (/^\d+$/.test(value) && Number.isSafeInteger(Number(value))) {
      terms.push({type:'mod',value:Number(value),sign});
    } else return null;
  }
  return {expr:clean,terms};
}
