// Index local du carnet. Les indices restent ceux du document, même pendant
// une recherche : l’édition et le tri doivent viser l’entrée d’origine.
import { _norm } from '../../shared/html.js';

export const noteCategories = {
  notes: 'Notes', lore: 'Lore', pnj: 'PNJ', lieu: 'Lieu', objet: 'Objet',
};

function plain(html) {
  const text = String(html || '').replace(/<[^>]*>|&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();
  if (!text.includes('&') || typeof document === 'undefined') return text;
  const t = document.createElement('textarea');
  t.innerHTML = text.replaceAll('<', '&lt;');
  return t.value;
}

export function journalEntries(entries, sub) {
  return (entries || []).flatMap((data, index) => {
    if (!data) return [];
    const note = sub === 'notes';
    const title = (note ? data.titre : data.nom || data.titre) || (note ? 'Note sans titre' : 'Quête sans nom');
    const body = note ? plain(data.contenu) : data.description;
    const category = note ? (noteCategories[data.categorie] || data.categorie || '') : data.type;
    const extra = note ? data.date : [data.contexte, data.recompense].filter(Boolean).join(' ');
    return [{ data, index, title, body, category, terms: _norm([title, category, body, extra].join(' ')) }];
  });
}

export function journalMatches(entries, query, filter = '') {
  const words = _norm(query).split(/\s+/).filter(Boolean);
  return entries.filter(({ terms, data }) => {
    if (filter === 'urgent' && (!data.urgent || data.valide)) return false;
    if (filter === 'none' && data.categorie) return false;
    if (filter && !['urgent', 'none'].includes(filter) && data.categorie !== filter) return false;
    return words.every(w => terms.includes(w));
  });
}

// Un drag issu d’une liste incomplète ou devenue obsolète ne peut ni effacer
// une entrée silencieusement, ni répliquer l’une d’elles au mauvais indice.
export function reorderedJournal(entries, order) {
  if (order.length !== entries.length || new Set(order.map(row => row.index)).size !== entries.length) return null;
  if (!order.every(({ index }) => Number.isInteger(index) && entries[index])) return null;
  return order.map(({ index, done }) => done == null ? entries[index] : { ...entries[index], valide: done });
}
