// Pas d'annuaire distant : seulement les noms publics déjà disponibles à l'écran.
import { _esc } from './html.js';

export function reactionName(candidates, fallback) {
  for (const candidate of candidates) {
    const name = typeof candidate === 'string' ? candidate.trim() : '';
    if (name && !/\S+@\S+/.test(name)) return name;
  }
  return fallback;
}

export function reactionGroups(rows, tokenOf, nameOf) {
  const groups = new Map();
  for (const row of rows) {
    if (!row) continue;
    const token = tokenOf(row);
    if (!token || typeof token !== 'string') continue;
    if (!groups.has(token)) groups.set(token, []);
    groups.get(token).push(nameOf(row));
  }
  return groups;
}

// Le mur attribue une réaction par personnage, y compris si un même compte
// en joue plusieurs. Préférer le nom actuel au nom capturé à l’envoi.
export function wallReactionGroups(post, characters = []) {
  return reactionGroups(Object.values(post.reactions || {}), row => row.emoji, row => {
    const char = row.charId && characters?.find(c => c.id === row.charId);
    return reactionName([char?.nom, row.charName], 'Personnage');
  });
}

export function reactionNames(names) {
  if (!names?.length) return '';
  if (names.length === 1) return names[0];
  if (names.length === 2) return names.join(' et ');
  if (names.length === 3) return `${names[0]}, ${names[1]} et ${names[2]}`;
  return `${names[0]}, ${names[1]} et ${names.length - 2} autres`;
}

// Une commande indépendante des boutons de vote, dépliable au clavier et
// au toucher. Le résumé tient sur une ligne, le détail ne coupe aucun nom.
export function reactionPeopleHtml(groups, visual, key, expanded = false) {
  if (!groups.size) return '';
  const names = [...groups.values()].flat();
  const summary = reactionNames(names);
  return `<details class="reaction-people" data-view-state-key="rx-${_esc(key)}"${expanded ? ' open' : ''}>
    <summary aria-label="Qui a réagi ? ${_esc(summary)}" title="Qui a réagi ?">
      <svg class="icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-users"/></svg>
      <span>${_esc(summary)} ${names.length === 1 ? 'a réagi' : 'ont réagi'}</span>
      <svg class="icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-chevron-right"/></svg>
    </summary>
    <ul>${[...groups].map(([token, people]) => `<li>
      <span class="reaction-token">${visual(token)}</span>
      <span>${people.map(_esc).join(', ')}</span>
    </li>`).join('')}</ul>
  </details>`;
}
