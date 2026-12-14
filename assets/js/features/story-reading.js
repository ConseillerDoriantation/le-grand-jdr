import { dedupeQuestParticipants } from '../shared/participants.js';
import { foldText } from '../shared/html.js';

const dates = new Intl.DateTimeFormat('fr-FR', { day:'numeric', month:'short', year:'numeric' });

// Certaines campagnes ont des dates narratives (« Jour 8 », « 17 de la Pluie »).
// Ne convertir que les jours civils ISO, sans interprétation en heure UTC.
export function storyDay(value) {
  const text = String(value || '');
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return text;
  const date = new Date(+match[1], +match[2] - 1, +match[3]);
  return date.getDate() === +match[3] && date.getMonth() === +match[2] - 1 ? dates.format(date) : text;
}

// Les documents de mission ne sont pas resynchronisés à chaque modification
// d'une quête-groupe. Construire une projection en lecture, jamais de migration ici.
export function storyReading(items, quests) {
  const byMission = new Map();
  for (const q of quests || []) {
    if (!q?.missionId) continue;
    if (!byMission.has(q.missionId)) byMission.set(q.missionId, []);
    byMission.get(q.missionId).push(q);
  }
  return items.map(m => {
    const groups = byMission.get(m.id) || [];
    if (!groups.length && !m.groupesMigrated) return m;
    return {
      ...m,
      groupes: groups.map(g => ({ nom:g.titre || g.nom, reussite:g.reussite })),
      participants: dedupeQuestParticipants(groups.flatMap(g => Array.isArray(g.participants) ? g.participants : [])),
    };
  });
}

export function filterStory(items, prefs) {
  const term = foldText((prefs.search || '').trim());
  return items.filter(m => {
    if (prefs.statut && (m.statut || 'En attente') !== prefs.statut) return false;
    return !term || foldText([m.titre, m.axe, m.lieu, m.description, m.date, storyDay(m.date),
      ...(m.groupes || []).map(group => group.nom)].join(' ')).includes(term);
  }).sort((a,b) => (a.ordre||0)-(b.ordre||0) || String(a.date||'').localeCompare(String(b.date||'')));
}
