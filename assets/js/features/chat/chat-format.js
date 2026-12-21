// ══════════════════════════════════════════════════════════════════════════════
// CHAT / FORMAT — logique PURE du chat (rendu de texte + jets de dés).
//
// Aucun import Firebase ni DOM : ce module est chargeable sous `node --test`
// (cf. tests/chat-format.test.js). `chat.js` garde des wrappers qui injectent
// l'état du module (émotes chargées, uid courant, résolution des pseudos).
//
// ⚠ ORDRE D'APPLICATION IMPOSÉ (régression déjà rencontrée en prod) :
//     _esc → linkify → applyEmotes → applyMentions
//   `linkify` DOIT s'appliquer sur le TEXTE échappé, avant toute injection de
//   HTML : sinon il capture l'URL du `src` des <img> d'émote et casse la balise
//   (le src devenait « <a href= » → 404). Les tests verrouillent cet ordre.
// ══════════════════════════════════════════════════════════════════════════════
import { _esc } from '../../shared/html.js';
import { parseDiceExpression } from '../../shared/dice-expression.js';
import { createEmoteLookup } from '../../shared/emote-admin.js';

/** URLs http(s) → liens cliquables. À appliquer sur du texte échappé uniquement. */
export function linkify(html) {
  return String(html ?? '').replace(/(https?:\/\/[^\s<]+)/g, (m) => {
    const t = m.match(/[)\].,!?;:]+$/);
    const tail = t ? t[0] : '';
    const url = tail ? m.slice(0, -tail.length) : m;
    return `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>${tail}`;
  });
}

/** Balises :nom: → <img> d'émote. `emotes` = [{ name, url }]. */
export function applyEmotes(escaped, emotes = []) {
  let out = String(escaped ?? '');
  if (!emotes || !emotes.length) return out;
  for (const [name, em] of createEmoteLookup(emotes)) {
    if (!em?.url) continue;
    const key = `:${name}:`;
    if (out.indexOf(key) === -1) continue;
    out = out.split(key).join(
      `<img class="chat-emote-inline" data-emote="${_esc(key)}" src="${_esc(em.url)}" alt="${_esc(key)}" title="${_esc(key)}">`);
  }
  return out;
}

/** Mentions @[uid] → @pseudo surligné (celle de `meUid` mise en évidence). */
export function applyMentions(escaped, meUid = '', nameOf = (u) => u) {
  return String(escaped ?? '').replace(/@\[([\w-]+)\]/g, (_m, uid) =>
    `<span class="chat-mention${uid === meUid ? ' chat-mention--me' : ''}">@${_esc(nameOf(uid))}</span>`);
}

/** Variante composer : jetons ré-sérialisables (data-uid, non éditables). */
export function mentionsToTokens(escaped, nameOf = (u) => u) {
  return String(escaped ?? '').replace(/@\[([\w-]+)\]/g, (_m, uid) =>
    `<span class="chat-mention" contenteditable="false" data-uid="${_esc(uid)}">@${_esc(nameOf(uid))}</span>`);
}

/** Jours calendaires (locaux) entre `ms` et `now` : 0 aujourd'hui, 1 hier. */
export function calendarDaysAgo(ms, now = Date.now()) {
  const day0 = (x) => { const t = new Date(x); return new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime(); };
  return Math.round((day0(now) - day0(ms)) / 86400000);
}

/** Libellé de jour pour les séparateurs de date. `now` injectable (tests). */
export function dayLabel(ms, now = Date.now()) {
  const d = new Date(ms);
  const diff = calendarDaysAgo(ms, now);
  if (diff === 0) return "Aujourd'hui";
  if (diff === 1) return 'Hier';
  return d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
}

/**
 * Jet de dés : parse « 2d6+3 », « d20 », « 1d20+1d4-1 » → { expr, total, parts }.
 * Retourne null si l'expression est invalide. `rng` injectable (tests).
 */
export function rollDice(expr, rng = Math.random) {
  const parsed = parseDiceExpression(expr);
  if (!parsed) return null;
  let total = 0;
  const parts = parsed.terms.map(term => {
    if (term.type === 'mod') {
      total += term.sign * term.value;
      return term;
    }
    const { n, faces, sign } = term;
    const rolls = Array.from({length:n}, () => 1 + Math.floor(rng() * faces));
    total += sign * rolls.reduce((a,b) => a+b,0);
    return { type:'dice', label:`${n}d${faces}`, rolls, sign };
  });
  return { expr:parsed.expr, total, parts };
}
/** Carte de rendu d'un jet (total + détail des dés). */
export function rollCardHtml(roll) {
  const parts = roll?.parts || [];
  const dice = parts.filter(p => p.type === 'dice');
  const d20 = dice.length === 1 && dice[0].label === '1d20' ? dice[0].rolls[0] : null;
  const state = d20 === 20 ? ' chat-roll--crit' : d20 === 1 ? ' chat-roll--fumble' : '';
  const chips = parts.flatMap(p => p.type === 'dice'
    ? p.rolls.map(value => `<i class="chat-roll-die">${p.sign < 0 ? '−' : ''}${_esc(String(value))}</i>`)
    : [`<i class="chat-roll-modifier">${p.sign < 0 ? '−' : '+'}${_esc(String(p.value))}</i>`]).join('');
  const label = d20 === 20 ? '<span class="chat-roll-label">Réussite critique</span>'
    : d20 === 1 ? '<span class="chat-roll-label">Échec critique</span>' : '';
  return `<span class="chat-roll${state}"><span class="chat-roll-expr">${_esc(roll?.expr ?? '')}</span><span class="chat-roll-total">${_esc(String(roll?.total ?? ''))}</span><span class="chat-roll-dice">${chips}</span>${label}</span>`;
}
