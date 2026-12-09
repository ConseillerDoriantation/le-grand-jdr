// ══════════════════════════════════════════════════════════════════════════════
// FORMAT — affichage de l'or, de l'heure et clé de jour (module pur, testé).
//
//   formatGold(v)   « 1 234,5 » : au plus 2 décimales, arrondi au centime, 0 si
//                   la valeur est illisible (jamais « NaN »).
//   goldLabel(v)    « 1 234,5 or »
//   formatClock(v)  « 21:07 » (Date, millisecondes ou chaîne ISO)
//   localDayKey(d)  « 2026-12-09 » : jour LOCAL, pas UTC. `toISOString()` donne
//                   la veille entre minuit et 2 h en France : à éviter pour dater.
// ══════════════════════════════════════════════════════════════════════════════

const GOLD_FORMAT = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });

export function formatGold(value) {
  return GOLD_FORMAT.format(Math.round((Number(value) || 0) * 100) / 100);
}

export function goldLabel(value) {
  return `${formatGold(value)} or`;
}

export function formatClock(value) {
  const date = value instanceof Date ? value : new Date(value);
  return date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

export function localDayKey(date = new Date()) {
  const pad = n => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
