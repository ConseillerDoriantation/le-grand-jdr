// Les quêtes MJ appartiennent à un Bastion, contrairement aux appels sur le
// mur qui sont communs à l’aventure. Une quête disponible n'est pas un non-lu.
import { _norm } from './html.js';
import { bastionWallTimestamp } from './bastion-wall.js';

export function bastionQuestVersion(quest) {
  // Les premières quêtes n’avaient pas de date. Leur id suffit pour la v1.
  return Math.max(1, bastionWallTimestamp(quest?.createdAt), bastionWallTimestamp(quest?.updatedAt));
}

export function bastionQuestList(bastion, seen = {}, uid = '') {
  const active = [], past = [], unread = new Set();
  for (const q of Array.isArray(bastion?.bastionQuests) ? bastion.bastionQuests : []) {
    if (!q?.id) continue;
    if (q.statut === 'terminee' || q.statut === 'echouee') {
      past.push(q);
    } else if (!q.statut || q.statut === 'ouverte' || q.statut === 'en_cours') {
      active.push(q);
      if ((!uid || q.updatedBy !== uid) && !(Number(seen?.[q.id]) >= bastionQuestVersion(q))) unread.add(q.id);
    }
  }
  const recent = (a, b) => bastionQuestVersion(b) - bastionQuestVersion(a);
  active.sort((a, b) => Number(a.statut === 'en_cours') - Number(b.statut === 'en_cours') || recent(a, b));
  past.sort(recent);
  return { active, past, unread };
}

// L’aperçu ne lit pas le fil : seulement les citations explicites du titre
// dans les annonces publiques dont on dispose déjà, jamais des notes MJ.
export function recentQuestMentions(quest, posts = []) {
  const words = text => _norm(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const title = words(quest?.titre);
  if (!title) return [];
  return posts.filter(post => post?.id && post.status !== 'cancelled'
      && ` ${words(post.text)} `.includes(` ${title} `))
    .sort((a, b) => bastionWallTimestamp(b.ts) - bastionWallTimestamp(a.ts))
    .slice(0, 2);
}

export function priorityBastionQuests({ active, unread }) {
  return [...active.filter(q => unread.has(q.id)), ...active.filter(q => !unread.has(q.id))];
}
