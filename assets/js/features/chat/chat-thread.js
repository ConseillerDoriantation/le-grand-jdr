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
// Dès qu'elle ne contient plus le curseur de la 1re page, le fil revient à UNE
// fenêtre bornée couvrant tout ce qui était affiché (limite = pageSize × (1 +
// pages)), relue une fois, comme l'ancien « charger plus ». Rien ne grandit
// sans borne.
//
// watch({ max } | { startAtDoc, max }, onList(rows, oldestDoc), onError) → unsub
// rows : dans l'ordre de la requête inversé (du plus ancien au plus récent) ;
// oldestDoc : curseur du plus ancien. canUseCursor(doc) : faux tant que le
// curseur est un message local sans horodatage serveur (startAt le refuserait).

export function createMessageThread({ watch, pageSize, canUseCursor = () => true, onChange, onError }) {
  let head = null;           // { unsub, rows, max }
  let pages = [];            // [{ unsub, rows, oldest }], de la plus récente à la plus ancienne
  let headOldest = null;     // curseur du plus ancien message de la tête
  let firstCursor = null;    // curseur de la 1re page : la tête doit toujours le contenir
  let more = false;
  let failed = false;        // la tête a échoué : fil inutilisable (pas de remise au chaud)
  let stopped = false;

  const emit = () => { if (!stopped) onChange?.(); };
  const unsubscribe = (sub) => { try { sub?.unsub?.(); } catch { /* déjà désabonné */ } };

  // Concaténation dans l'ordre chronologique des sources (ordre Firestore
  // conservé), doublons aux frontières retirés : la position est celle de la
  // 1re occurrence, la donnée celle de la source la plus récente.
  function mergeRows(sources) {
    const byId = new Map();
    for (const rows of sources) for (const row of rows || []) if (row?.id) byId.set(row.id, row);
    return [...byId.values()];
  }
  const allRows = () => mergeRows([...pages.map(page => page.rows).reverse(), head?.rows]);

  function subscribeHead(max) {
    const previous = head;
    const sub = { unsub: null, rows: previous?.rows || [], max };
    head = sub;
    unsubscribe(previous);
    sub.unsub = watch({ max }, (rows, oldest) => {
      if (stopped || head !== sub) return;
      if (firstCursor && !rows.some(row => row.id === firstCursor.id)) {
        // La tête a glissé au-delà de la 1re page : une seule fenêtre bornée
        // reprend tout l'affiché. En attendant sa réponse, on garde l'affiché.
        sub.rows = mergeRows([allRows(), rows]);
        const span = sub.max + pageSize * pages.length;
        dropPages();
        more = false; headOldest = null;   // pas de clic sur l'ancien curseur d'ici la réponse
        subscribeHead(span);
        emit();
        return;
      }
      sub.rows = rows;
      headOldest = oldest || null;
      if (!pages.length) more = rows.length >= max;
      emit();
    }, err => {
      if (stopped || head !== sub) return;
      // Tête perdue : le fil est inutilisable (pages fermées, plus de bouton).
      failed = true;
      dropPages();
      more = false;
      onError?.(err);
      emit();
    });
  }

  function dropPages() {
    pages.forEach(unsubscribe);
    pages = [];
    firstCursor = null;
  }

  return {
    start() { if (!head && !stopped) subscribeHead(pageSize); },
    hasMore: () => more,
    failed: () => failed || stopped,
    messages: allRows,
    loadMore() {
      if (stopped || failed || !more) return false;
      const cursor = pages.length ? pages[pages.length - 1].oldest : headOldest;
      if (!cursor || !canUseCursor(cursor)) return false;
      // `startAt` inclut le curseur : 1 message en commun avec la page d'avant,
      // pour qu'un message supprimé à la frontière ne crée pas de trou.
      const page = { unsub: null, rows: [], oldest: cursor };
      // Page en échec : elle et les plus anciennes sont fermées (sinon un clic
      // suivant chargerait plus ancien en laissant un trou), puis on réessaie.
      const retry = () => {
        const index = pages.indexOf(page);
        if (index < 0) return;
        pages.slice(index).forEach(unsubscribe);
        pages = pages.slice(0, index);
        if (!pages.length) firstCursor = null;
        more = true;
      };
      if (!firstCursor) firstCursor = cursor;
      pages.push(page);
      more = false;                     // jusqu'à la réponse de la nouvelle page
      try {
        page.unsub = watch({ startAtDoc: cursor, max: pageSize + 1 }, (rows, oldest) => {
          if (stopped || !pages.includes(page)) return;
          page.rows = rows;
          if (oldest) page.oldest = oldest;
          if (page === pages[pages.length - 1]) more = rows.length >= pageSize + 1;
          emit();
        }, err => {
          if (stopped || !pages.includes(page)) return;
          retry();
          onError?.(err);
          emit();
        });
      } catch (err) {
        retry();
        onError?.(err);
        return false;
      }
      return true;
    },
    // Remise au chaud : seule une tête de `pageSize` peut l'être (l'historique
    // repart à 40). Faux si la tête a été élargie : le fil doit être fermé.
    trimToHead() {
      if (!head || head.max > pageSize) return false;
      if (pages.length) {
        dropPages();
        more = head.rows.length >= head.max;
      }
      return true;
    },
    stop() {
      stopped = true;
      more = false;
      unsubscribe(head);
      pages.forEach(unsubscribe);
    },
  };
}
