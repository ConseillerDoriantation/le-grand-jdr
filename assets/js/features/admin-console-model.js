// Règles communes aux trois vues de la console, sans accès à Firestore ni au DOM.
import { _norm } from '../shared/html.js';
import { reviewedSpell, spellValidationState } from '../shared/spell-deck.js';

export function indexRequests(items) {
  const index = new Map();
  for (const item of items) {
    for (const uid of new Set(item.uids || [item.uid])) {
      if (!uid) continue;
      if (!index.has(uid)) index.set(uid, []);
      index.get(uid).push(item);
    }
  }
  return index;
}

// Les anciens grimoires peuvent contenir des copies avec le même identifiant.
// Dans ce cas chaque exemplaire est traité comme un ancien sort sans id.
export function pendingSpellRows(character) {
  const deck = Array.isArray(character.deck_sorts) ? character.deck_sorts : [];
  const counts = new Map();
  for (const s of deck) if (s?.id) counts.set(s.id, (counts.get(s.id) || 0) + 1);
  return deck.flatMap((s, idx) => {
    if (spellValidationState(s) !== 'pending') return [];
    const spellId = counts.get(s.id) === 1 ? s.id : '';
    const id = `spell:${character.id}:${spellId ? 'id:' + spellId : 'index:' + idx}`;
    return [{ c: character, s, idx, id, spellId }];
  });
}

// Un joueur peut déplacer ou réécrire un sort entre son affichage et le clic.
// L’index seul n'est utilisable que pour les anciens sorts sans identifiant.
export function reviewPendingSpells(deck, requests, verdict = 'ok') {
  const next = [...deck];
  let count = 0;
  for (const { spellId, idx, snapshot, note } of requests) {
    const pos = spellId ? next.findIndex(s => s?.id === spellId) : idx;
    const spell = next[pos];
    if (!spell || spellValidationState(spell) !== 'pending' || JSON.stringify(spell) !== snapshot) continue;
    next[pos] = reviewedSpell(spell, verdict, note);
    count++;
  }
  return { deck: next, count };
}

// Compteurs, liste et décisions groupées suivent la même recherche.
export function inboxGroups(items, query = '') {
  const match = matching(query);
  const spells = [], checks = [];
  for (const i of items) {
    if (!match(i.title, i.detail, i.who, i.group, i.char?.nom, i.spell?.effect, i.spell?.runes?.join(' '))) continue;
    (i.spell ? spells : checks).push(i);
  }
  return { all: [...spells, ...checks], spells, checks };
}

// Ces recherches portent sur les données présentes dans la console, sans
// reconstruire le champ de saisie ni modifier la liste d'origine.
export function filterPlayers(players, { query = '', pending = false, sort = 'name' } = {}) {
  const match = matching(query);
  const rows = players.filter(p => (!pending || p.issues.length)
    && match(p.pseudo, p.email, ...p.chars.flatMap(c => [c.nom, c.classe]), ...p.issues.map(i => i.title)));
  const byName = (a, b) => a.pseudo.localeCompare(b.pseudo, 'fr', { sensitivity: 'base', numeric: true });
  return rows.sort((a, b) => {
    if (sort === 'since') return (Date.parse(b.since) || 0) - (Date.parse(a.since) || 0) || byName(a,b);
    if (sort === 'requests') return b.issues.length - a.issues.length || byName(a,b);
    if (sort === 'role') return Number(b.role === 'mj') - Number(a.role === 'mj') || byName(a,b);
    return sort === 'reverse' ? byName(b,a) : byName(a,b);
  });
}

export function matching(query) {
  const terms = _norm(query).trim().split(/\s+/).filter(Boolean);
  return (...fields) => {
    if (!terms.length) return true;
    const label = _norm(fields.join(' '));
    return terms.every(t => label.includes(t));
  };
}
