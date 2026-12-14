// Seules les fiches portent le nom et le lieu à jour. Le classement se fait
// localement sur la liste complète, avant de demander la position des pions.
import { _norm, _searchIncludes } from '../../shared/html.js';

export const NPC_BLOCK = 18;

export function npcMatches(npc, input) {
  const q = _norm(input);
  if (!q) return true;
  const text = [npc.nom,npc.role,npc.metier,npc.lieu,'PNJ'].filter(Boolean).join(' ');
  return q.split(/\s+/).every(term => _searchIncludes(text, term));
}

// L'observation d'un sous-ensemble ne doit jamais déclencher le nettoyage de
// la réserve. Un lien absent ou ambigu passe la main à la synchronisation
// complète historique, qui vérifie les anciens pions avant toute création.
export function npcWindow({listen, fallback}) {
  const followed = new Set();
  const waiting = new Set();
  const streams = new Set();
  let active = true;
  function stop() {
    active = false;
    for (const stream of streams) stream.stop?.();
    streams.clear();
    waiting.clear();
    followed.clear();
  }
  function recover() {
    if (!active) return;
    stop();
    fallback();
  }
  function start(ids) {
    for (const id of ids) {
      followed.add(id);
      waiting.add(id);
    }
    const stream = {};
    streams.add(stream);
    stream.stop = listen(ids, present => {
      if (!active) return;
      if (ids.some(id => !present.has(id))) return recover();
      for (const id of ids) waiting.delete(id);
    }, recover);
  }
  function show(npcs, text, count = NPC_BLOCK) {
    const matches = npcs.filter(n => npcMatches(n, text))
      .sort((a,b) => (a.nom || '').localeCompare(b.nom || '', 'fr', {sensitivity:'base'}));
    const visible = matches.slice(0, count).map(n => n.id);
    const missing = visible.filter(id => id && !followed.has(id));
    // Bornes du nombre d'écoutes et du nombre de valeurs d'une requête « in ».
    for (let i=0; active && i<missing.length; i+=30) {
      if (streams.size >= 12) return recover();
      start(missing.slice(i,i+30));
    }
    return {more:active && matches.length > count, pending:visible.some(id => waiting.has(id))};
  }
  return {show, stop, includes:id => followed.has(id)};
}
