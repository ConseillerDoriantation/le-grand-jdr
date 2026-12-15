import { dedupeQuestParticipants } from '../shared/participants.js';
import { foldText } from '../shared/html.js';

const dates = new Intl.DateTimeFormat('fr-FR', { day:'numeric', month:'short', year:'numeric' });

export function visibleMission(mission, admin) {
  return !!mission && (admin || mission.visibleJoueurs !== false);
}

// Le compte inscrit prime sur la délégation. Pour les anciennes entrées
// sans compte, seul le propriétaire du personnage peut le désinscrire.
export function isStoryParticipant(entry, uid, characters) {
  if (!uid || !entry) return false;
  if (entry.uid) return entry.uid === uid;
  return !!entry.charId && characters.some(c => c.id === entry.charId && c.uid === uid);
}
// Certaines campagnes ont des dates narratives (« Jour 8 », « 17 de la Pluie »).
// Ne convertir que les jours civils ISO, sans interprétation en heure UTC.
export function storyDay(value) {
  const text = String(value || '');
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return text;
  const date = new Date(+match[1], +match[2] - 1, +match[3]);
  return date.getDate() === +match[3] && date.getMonth() === +match[2] - 1 ? dates.format(date) : text;
}

// Garder les tablées séparées : la liste de participants d'une mission est
// cumulative et peut encore contenir les membres d'un groupe supprimé.
export function adventureGroups(missions, quests, characters = []) {
  const list = value => Array.isArray(value) ? value : [];
  // Certaines anciennes participations ne gardent que le compte et le nom.
  // Pas d’attribution par défaut au favori, ni de remplacement d’un ID supprimé.
  const characterKey = (uid, name) => uid && name && JSON.stringify([uid,foldText(String(name).trim())]);
  const byOwner = new Map();
  for (const c of list(characters)) {
    const key = characterKey(c?.uid,c?.nom);
    if (key && c.id) byOwner.set(key,byOwner.has(key) ? null : c.id);
  }
  function normalize(group, missionId, legacy) {
    const participants = [], seen = new Set();
    for (const raw of [...list(group.participants), ...list(group.membres)]) {
      const charId = typeof raw === 'string' ? raw : raw?.charId || raw?.characterId || raw?.id
        || byOwner.get(characterKey(raw?.uid,raw?.nom || raw?.name));
      if (!charId || seen.has(charId)) continue;
      seen.add(charId);
      participants.push(typeof raw === 'string' ? { charId } : { ...raw, charId });
    }
    return { ...group, missionId, participants, legacy };
  }

  const result = list(quests).filter(Boolean).map(q => normalize(q,q.missionId,false));
  const recent = new Map();
  for (const row of result) {
    if (!row.missionId) continue;
    if (!recent.has(row.missionId)) recent.set(row.missionId,[]);
    recent.get(row.missionId).push(row);
  }
  for (const mission of list(missions)) {
    if (!mission?.id || mission.groupesMigrated) continue;
    const old = list(mission.groupes).filter(Boolean).map(g => normalize(g,mission.id,true));
    // La migration associe les groupes par (mission, titre). Une quête ne
    // remplace qu’une tablée : départager les homonymes par leurs membres.
    for (const row of recent.get(mission.id) || []) {
      if (!old.length) break;
      const title = String(row.titre || row.nom || 'Groupe').trim();
      const ids = new Set(row.participants.map(p => p.charId));
      let match = -1, score = -1, exact = false;
      old.forEach((g,i) => {
        const name = String(g.nom || g.titre || 'Groupe').trim();
        if (foldText(title) !== foldText(name)) return;
        const shared = g.participants.filter(p => ids.has(p.charId)).length;
        if (title !== name && !shared) return;
        const rank = 2 * shared / (ids.size + g.participants.length || 1);
        if (rank > score || (rank === score && !exact && title === name)) {
          match = i; score = rank; exact = title === name;
        }
      });
      if (match >= 0) old.splice(match,1);
    }
    result.push(...old);
  }
  return result;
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

export function filterStory(items, prefs, people) {
  const term = foldText((prefs.search || '').trim());
  return items.filter(m => {
    if (prefs.statut && (m.statut || 'En attente') !== prefs.statut) return false;
    return !term || foldText([m.titre, m.axe, m.lieu, m.description, m.date, storyDay(m.date),
      ...(Array.isArray(m.groupes) ? m.groupes : []).map(group => group?.nom),
      ...(Array.isArray(m.participants) ? m.participants : []).map(p => {
        const id = typeof p === 'string' ? p : p?.charId || p?.id;
        return people?.get(id)?.nom || p?.nom || '';
      })].join(' ')).includes(term);
  }).sort((a,b) => (a.ordre||0)-(b.ordre||0) || String(a.date||'').localeCompare(String(b.date||'')));
}
