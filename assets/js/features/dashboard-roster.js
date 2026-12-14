// Répertoire des groupes. Une fiche par personnage, y compris si plusieurs
// quêtes sont actives. Les séances fournies sont déjà en ordre chronologique.
import { _norm } from '../shared/html.js';

export function companyIndex(characters, groups, sessions, inGroup) {
  const members = new Map(characters.map(char => [char.id, []]));
  const names = new Map();
  const teams = groups.map(group => {
    const chars = characters.filter(char => inGroup(char, group));
    const session = sessions.find(item => item.questId === group.id);
    const key = _norm([group.title || 'Groupe', group.missionTitle].join(' · '));
    names.set(key, (names.get(key) || 0) + 1);
    return { group, chars, session, key };
  }).sort((a, b) => String(a.session?.date || '9999').localeCompare(b.session?.date || '9999')
    || a.key.localeCompare(b.key, 'fr') || String(a.group.id).localeCompare(String(b.group.id)));

  for (const team of teams) {
    // Pour deux groupes homonymes, montrer les personnes qui les distinguent
    // plutôt que de numéroter les groupes selon leur position du jour.
    const { group, chars, key } = team;
    const label = group.title || 'Groupe';
    team.mission = [group.act, group.missionTitle].filter(Boolean).join(' · ');
    team.label = label;
    if (names.get(key) > 1) {
      const others = teams.filter(t => t !== team && t.key === key);
      const distinct = chars.find(c => others.every(t => !t.chars.includes(c)));
      if (distinct?.nom && !others.some(t => t.chars.some(c => _norm(c.nom || '') === _norm(distinct.nom)))) {
        team.label += ' · ' + distinct.nom;
      } else {
        // Même composition ou groupes vides : un rang stable, indépendant des séances.
        const position = others.filter(t => String(t.group.id) < String(group.id)).length + 1;
        team.label += ' nº ' + position;
      }
    }
    for (const char of chars) members.get(char.id).push(team);
  }
  return { teams, members, free: characters.filter(char => !members.get(char.id).length) };
}

export function companyMatches(row, query) {
  const { char, owner, teams } = row;
  const haystack = [
    char.nom, owner, char.ownerPseudo, char.joueur, char.playerName, char.classe, char.race,
    ...teams.map(t => t.group.title + ' ' + t.mission),
  ].filter(Boolean).map(_norm).join(' ');
  return _norm(query).trim().split(/\s+/).every(word => haystack.includes(word));
}
