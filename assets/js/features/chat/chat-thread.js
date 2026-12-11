// Fil de messages paginé de la messagerie — logique pure (Firestore injecté).
//
// Quota : « Messages plus anciens » relançait la requête avec une limite plus
// grande (40 → 80 → 120) : chaque clic relisait aussi tout ce qui était déjà
// affiché. Ici, la tête (les `pageSize` plus récents) reste écoutée telle
// quelle et chaque clic ajoute UNE page écoutée à partir d'un curseur : seuls
// les nouveaux messages sont lus, et les pages restent réactives (éditions,
// réactions, suppressions).
//
// Sans trou : la tête a une limite, elle glisse quand des messages arrivent.
// Dès qu'elle ne contient plus le curseur de la 1re page, elle est ré-ancrée
// sur ce curseur (tous les messages plus récents que lui, sans limite).
//
// watch({ max } | { startAtDoc, max } | { endAtDoc }, onList(rows, oldestDoc), onError) → unsub
// rows : du plus ancien au plus récent ; oldestDoc : curseur du plus ancien.

export function createMessageThread({ watch, pageSize, atMillis, onChange, onError }) {
  let head = null;           // { unsub, rows, anchored }
  const pages = [];          // [{ unsub, rows, oldest }], de la plus récente à la plus ancienne
  let headOldest = null;     // curseur du plus ancien message de la tête
  let firstCursor = null;    // curseur de la 1re page : la tête doit toujours le contenir
  let more = false;
  let stopped = false;

  const emit = () => { if (!stopped) onChange?.(); };
  const fail = (err) => { if (!stopped) onError?.(err); };
  const unsubscribe = (sub) => { try { sub?.unsub?.(); } catch { /* déjà désabonné */ } };

  function subscribeHead(anchor) {
    const previous = head;
    const sub = { unsub: null, rows: previous?.rows || [], anchored: !!anchor };
    head = sub;
    unsubscribe(previous);
    sub.unsub = watch(anchor ? { endAtDoc: anchor } : { max: pageSize }, (rows, oldest) => {
      if (stopped || head !== sub) return;
      if (!sub.anchored && firstCursor && !rows.some(row => row.id === firstCursor.id)) {
        // La tête a glissé au-delà de la 1re page : on garde ce qui en sort le
        // temps que la tête ré-ancrée réponde (elle le relit, sans trou).
        sub.rows = mergeRows([sub.rows, rows]);
        subscribeHead(firstCursor);
        emit();
        return;
      }
      sub.rows = rows;
      if (!sub.anchored) {
        headOldest = oldest || null;
        if (!pages.length) more = rows.length >= pageSize;
      }
      emit();
    }, fail);
  }

  // Fusion par id (la source la plus récente l'emporte) puis tri chronologique.
  function mergeRows(sources) {
    const byId = new Map();
    for (const rows of sources) for (const row of rows || []) if (row?.id) byId.set(row.id, row);
    return [...byId.values()].sort((a, b) => atMillis(a) - atMillis(b));
  }

  return {
    start() { if (!head && !stopped) subscribeHead(null); },
    hasMore: () => more,
    // Pages les plus anciennes d'abord, la tête en dernier (elle l'emporte).
    messages: () => mergeRows([...pages.map(page => page.rows).reverse(), head?.rows]),
    loadMore() {
      if (stopped || !more) return false;
      const cursor = pages.length ? pages[pages.length - 1].oldest : headOldest;
      if (!cursor) return false;
      if (!firstCursor) firstCursor = cursor;
      more = false;                     // jusqu'à la réponse de la nouvelle page
      // `startAt` inclut le curseur : 1 message en commun avec la page d'avant,
      // pour qu'un message supprimé à la frontière ne crée pas de trou.
      const page = { unsub: null, rows: [], oldest: cursor };
      pages.push(page);
      page.unsub = watch({ startAtDoc: cursor, max: pageSize + 1 }, (rows, oldest) => {
        if (stopped) return;
        page.rows = rows;
        if (oldest) page.oldest = oldest;
        if (page === pages[pages.length - 1]) more = rows.length >= pageSize + 1;
        emit();
      }, fail);
      return true;
    },
    stop() {
      stopped = true;
      unsubscribe(head);
      pages.forEach(unsubscribe);
    },
  };
}
