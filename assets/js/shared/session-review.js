// Projection en lecture seule. La séance peut avoir été ouverte avant
// minuit : la clé du VTT, et non la date du bilan, fait foi.
import { sessionKey } from './campaign-session.js';
import { agendaSessionsFromDoc, isAgendaSessionConfirmed } from './agenda-sessions.js';
import { statsSessionEntryForChar } from './stats-session-data.js';
import { aggregateSkillAverages, normalizeSkillStats, rollFamilies, sumRollSamples } from './stats-analysis.js';
import { statsSessionTotal } from './stats-insights.js';
import { localDayKey } from './format.js';
import { plural } from './html.js';

export function reviewSession(key, data, characters = {}, stock = null) {
  const rows = [];
  const names = new Map();
  for (const [id, stats] of Object.entries(data?.chars || {})) {
    const bucket = statsSessionEntryForChar(stats, key).value;
    if (!bucket || data?.removedCharacters?.[id]) continue;
    const combat = bucket.combat || {};
    const perSkill = Object.entries(bucket.skills || {}).map(([name,value]) => normalizeSkillStats(name,value));
    const skills = aggregateSkillAverages([{ perSkill }]);
    const families = rollFamilies(skills, combat, {
      rolls:combat.supplementalRolls, naturalTotal:combat.supplementalNaturalTotal,
      resultRolls:combat.supplementalResultRolls, resultTotal:combat.supplementalResultTotal,
      crits:combat.supplementalCrits, fumbles:combat.supplementalFumbles,
    }, bucket.saves);
    const actionAverages = sumRollSamples(Object.values(families));
    if (!actionAverages.rolls && !['attacksTaken','dmgTaken','dmgDealt','kosTaken','kosDealt','heal','manaHealed','spellsCast','pmSpent']
      .some(k => combat[k] > 0) && ![...Object.values(bucket.spells || {}), ...Object.values(bucket.emotes || {})].some(n => n > 0)) continue;
    const char = characters[id];
    names.set(id, char?.nom || char?.name || stats.name || 'Personnage');
    rows.push({ id, combat, actionAverages, sRolls:skills.rolls });
  }
  const total = statsSessionTotal(rows);
  const transfers = [];
  const log = Array.isArray(stock?.log) ? stock.log : [];
  for (const entry of log) {
    if (!key || entry?.sessionKey !== key || !entry.charId || !(entry.amount > 0) || data?.removedCharacters?.[entry.charId]) continue;
    const char = characters[entry.charId];
    const name = char?.nom || char?.name || names.get(entry.charId) || 'Personnage';
    const label = entry.item ? `${entry.item} ×${entry.amount}` : `${entry.amount} or`;
    transfers.push(`${name} · ${label}`);
    names.set(entry.charId, name);
  }
  const participants = [...names.values()].sort((a,b) => a.localeCompare(b,'fr'));
  const pending = Array.isArray(stock?.loot) ? stock.loot.filter(item => item && (item.kind === 'gold' ? item.amount > 0 : (item.qty ?? 1) > 0)) : [];
  const events = [
    total.rolls && plural(total.rolls, 'jet'),
    total.crits && plural(total.crits, 'réussite critique', 'réussites critiques'),
    total.ko && plural(total.ko, 'K.O. infligé', 'K.O. infligés'),
    total.down && plural(total.down, 'passage à 0 PV', 'passages à 0 PV'),
    total.dmg && `${total.dmg} dégâts infligés`,
    total.heal && `${total.heal} PV rendus`,
  ].filter(Boolean);
  const text = [
    participants.length && 'Participants : ' + participants.join(', '),
    events.join(' · '),
    transfers.length && 'Butin distribué : ' + transfers.join(' ; '),
  ].filter(Boolean).join('\n');
  return { rows, participants, total, transfers, pending, events, text, truncated:log.length >= 20 };
}

// Action volontaire du MJ après le direct. Ne jamais fermer un autre
// créneau ou écraser un changement de planning concurrent.
export function markSessionPlayed(doc, key, now = Date.now()) {
  if (!key) return null;
  const sessions = agendaSessionsFromDoc(doc);
  const hits = sessions.filter(s => sessionKey(s) === key);
  const session = hits[0];
  if (hits.length !== 1 || !isAgendaSessionConfirmed(session) || !session.date
    || session.date > localDayKey(new Date(now)) || (session.done && session.doneAt)) return null;
  const updated = { ...session, done:true, doneAt:now };
  return Array.isArray(doc.sessions)
    ? { ...doc, sessions:doc.sessions.map(s => s === session ? updated : s) }
    : updated;
}
