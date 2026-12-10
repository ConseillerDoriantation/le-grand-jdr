// ══════════════════════════════════════════════════════════════════════════════
// FORMAT — affichage de l'or, de l'heure et clé de jour (module pur, testé).
//
//   formatGold(v)   « 1 234,5 » : au plus 2 décimales, arrondi au centime, 0 si
//                   la valeur est illisible (jamais « NaN »).
//   goldLabel(v)    « 1 234,5 or »
//   formatClock(v)  « 21:07 » (Date, millisecondes ou chaîne ISO)
//   pad2(n)         « 07 » : deux chiffres (minutes, jours, numéros de chapitre)
//   signedNumber(v) « +3 », « -2 », « 0 » : bonus, modificateurs (illisible → « 0 »)
//   localDayKey(d)  « 2026-12-09 » : jour LOCAL, pas UTC. `toISOString()` donne
//                   la veille entre minuit et 2 h en France : à éviter pour dater.
//   textColor(c)    couleur de donnée (rareté, joueur, stat) en couleur de TEXTE :
//                   même teinte, luminosité plafonnée par --tx-cap (thème jour).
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

export function signedNumber(value) {
  const n = Number(value) || 0;
  return n > 0 ? `+${n}` : String(n);
}

export function pad2(value) {
  return String(value).padStart(2, '0');
}

export function localDayKey(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** Couleur de donnée → couleur de texte lisible dans les deux thèmes (cf. --tx-cap de tokens.css). */
export function textColor(color) {
  return color ? `oklch(from ${color} min(l, var(--tx-cap)) c h)` : '';
}
