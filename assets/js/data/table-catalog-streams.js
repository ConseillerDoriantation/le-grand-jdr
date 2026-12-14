// Les catalogues du MJ et le journal complet peuvent être réutilisés pendant
// un aller-retour sur une fiche. Jamais de relecture d'un cliché déconnecté.
// La scène, les pings et les émotes ne restent pas actifs en arrière-plan.
const streams = new Map();
const GRACE_MS = 45_000;

export function hasTableCatalog(key) {
  return streams.has(key);
}

function stop(entry) {
  if (streams.get(entry.key) !== entry) return;
  streams.delete(entry.key);
  clearTimeout(entry.timer);
  document.removeEventListener('visibilitychange', entry.onHidden);
  entry.unsubscribe?.();
  entry.clients.clear();
  entry.last = null;
}

export function releaseTableCatalogs() {
  for (const entry of streams.values()) stop(entry);
}

// Un remontage a perdu les anciens objets Konva : les modifications du
// dernier lot seules ne suffisent pas, il lui faut TOUS les documents.
export function catalogChanges(snapshot, replay) {
  return replay ? snapshot.docs.map(doc => ({ type:'added', doc })) : snapshot.docChanges();
}

export function watchTableCatalog(key, connect, next, error, graceMs = GRACE_MS) {
  let entry = streams.get(key);
  const fresh = !entry;
  if (fresh) {
    entry = { key, clients:new Set(), last:null, idleChanges:0 };
    entry.onHidden = () => { if (document.hidden && !entry.clients.size) stop(entry); };
    streams.set(key, entry);
  }
  clearTimeout(entry.timer);
  document.removeEventListener('visibilitychange', entry.onHidden);
  const client = { next, error, replay:!!entry.last };
  entry.clients.add(client);
  const deliver = c => {
    const replay = c.replay;
    c.replay = false;
    c.next(entry.last, replay);
  };
  if (fresh) {
    try {
      entry.unsubscribe = connect(snapshot => {
        if (streams.get(key) !== entry) return;
        entry.last = snapshot;
        if (!entry.clients.size) {
          // Un catalogue qui bouge beaucoup coûte plus cher à surveiller.
          entry.idleChanges += snapshot.docChanges().length;
          if (entry.idleChanges >= 4) stop(entry);
          return;
        }
        for (const c of entry.clients) deliver(c);
      }, err => {
        if (streams.get(key) !== entry) return;
        const clients = [...entry.clients];
        stop(entry);
        for (const c of clients) c.error(err);
      });
    } catch (err) {
      stop(entry);
      throw err;
    }
  } else if (client.replay) {
    queueMicrotask(() => {
      if (client.replay && entry.clients.has(client)) deliver(client);
    });
  }

  return () => {
    if (!entry.clients.delete(client) || entry.clients.size) return;
    if (document.hidden || !entry.last?.size || entry.last.metadata?.fromCache || entry.last.metadata?.hasPendingWrites) {
      stop(entry);
      return;
    }
    entry.idleChanges = 0;
    document.addEventListener('visibilitychange', entry.onHidden);
    entry.timer = setTimeout(() => stop(entry), graceMs);
  };
}
