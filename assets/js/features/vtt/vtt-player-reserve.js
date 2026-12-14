// Réserve des PJ côté MJ. La scène visible est déjà suivie par pageId.
// Une simple consultation de la carte ne doit pas relire tous les pions.
import { PRESENCE_TTL_MS } from '../../shared/presence-ttl.js';

const delegates = data => Array.isArray(data?.controlDelegates)
  ? [...new Set(data.controlDelegates.filter(Boolean))].sort() : [];

export function playerLinkKey(character) {
  return JSON.stringify([character.uid || null, Array.isArray(character.controlDelegates) ? delegates(character) : null]);
}

// Une écriture locale peut déjà avoir modifié VS avant le retour du serveur.
// Comparer aux derniers liens confirmés, et non à la dernière image affichée.
export function rosterLinks(player = true) {
  let known = null;
  return (rows, confirmed) => {
    const ids = Object.keys(rows);
    const key = id => player ? playerLinkKey(rows[id]) : true;
    const changed = !!known && (known.size !== ids.length || ids.some(id => known.get(id) !== key(id)));
    if (confirmed && (!known || changed)) known = new Map(ids.map(id => [id, key(id)]));
    return changed;
  };
}

export function linkMatches(character, token) {
  return token.type === 'player' && (token.ownerId || null) === (character.uid || null)
    && JSON.stringify(delegates(character)) === JSON.stringify(delegates(token));
}

// Les pions d'un même compte sont distincts. Un personnage délégué doit être
// disponible même si son propriétaire principal n'est pas connecté.
export function playerLinkChecks(characters, tokens, presence, verified, uid, now = Date.now()) {
  const online = id => id && (id === uid || now - (presence[id]?.lastSeen || 0) < PRESENCE_TTL_MS);
  for (const token of tokens) {
    const character = characters[token.characterId];
    if (!character) continue;
    if (!linkMatches(character, token)) return { needsRoster:true };
    verified.set(character.id, playerLinkKey(character));
  }
  const check = [];
  for (const c of Object.values(characters)) {
    if (!online(c.uid) && !delegates(c).some(online)) continue;
    const key = playerLinkKey(c);
    if (verified.get(c.id) !== key) check.push([c.id, key]);
  }
  return { check };
}

// Plusieurs consommateurs peuvent demander la réserve dans la même frame
// (Placer, recherche, combat, repos). Une seule écoute et un seul délai.
// Un appel en attente doit échouer à la sortie, jamais repartir au retour.
export function playerReserveGate(start, onUnavailable, waitMs = 8000) {
  let subscribed = false, confirmed = false, unavailable = false, pending = null, settle, timer;
  function finish(ok) {
    clearTimeout(timer);
    settle?.(ok);
    pending = settle = null;
  }
  function fail(disconnected = true) {
    if (disconnected) subscribed = false;
    confirmed = false;
    finish(false);
    if (!unavailable) {
      unavailable = true;
      onUnavailable();
    }
  }
  return {
    get open() { return subscribed; },
    get ready() { return confirmed; },
    get unavailable() { return unavailable; },
    fail,
    request(retry = false) {
      if (confirmed) return null;
      if (pending) return pending;
      if (unavailable && !retry) return Promise.resolve(false);
      unavailable = false;
      const result = pending = new Promise(resolve => { settle = resolve; });
      // Une attente lente n'est pas une déconnexion. Garder la première
      // écoute active pour recevoir la confirmation au retour du réseau.
      timer = setTimeout(() => fail(false), waitMs);
      if (!subscribed) {
        subscribed = true;
        start();
      }
      return result;
    },
    confirm() {
      if (!subscribed) return;
      unavailable = false;
      confirmed = true;
      finish(true);
    },
    reset() {
      subscribed = confirmed = unavailable = false;
      finish(false);
    },
  };
}

// Vérifie chaque lien hors scène au plus une fois par montage, et non à
// chaque mise à jour des PV ou battement de présence. Aucun ajout / retrait
// de pion n'est déduit de cette vue partielle. En cas d'écart, seul le flux
// complet pourra déclencher l'auto-synchronisation existante.
export function onlinePlayerAudit({ context, queryLinks, expand, delay = 200 }) {
  const verified = new Map();
  let timer, running = false, requested = false, stopped = false;
  function schedule() {
    if (stopped || timer) return;
    if (running) { requested = true; return; }
    timer = setTimeout(inspect, delay);
  }
  async function inspect() {
    timer = null;
    const state = context();
    if (!state || stopped) return;
    const { characters, tokens, presence, uid } = state;
    const { needsRoster, check } = playerLinkChecks(characters, tokens, presence, verified, uid);
    if (needsRoster) { expand(); return; }
    running = true;
    try {
      for (let i = 0; i < check.length; i += 30) {
        const batch = check.slice(i, i + 30);
        const results = await queryLinks(batch.map(([id]) => id));
        if (stopped || !results) return;
        const latest = context();
        if (!latest) return;
        for (const [id, key] of batch) {
          const character = latest.characters[id];
          if (!character || key !== playerLinkKey(character)) continue;
          const linked = results.filter(t => t.characterId === id);
          if (!linked.length || linked.some(t => !linkMatches(character, t))) { expand(); return; }
          verified.set(id, key);
        }
      }
    } catch (error) {
      console.warn('[vtt] Vérification des pions connectés indisponible', error);
    } finally {
      running = false;
      if (requested) { requested = false; schedule(); }
    }
  }
  return { schedule, stop() { stopped = true; clearTimeout(timer); verified.clear(); } };
}

// Le MJ qui a ouvert sa réserve suit déjà tous les PJ. Joindre la scène
// partagée à cette même requête évite de payer deux diffusions par mouvement.
// Les aperçus d'autres scènes restent indépendants : pas de relecture de toute
// la compagnie à chaque clic dans la pellicule.
export function withRosterScene(snapshot, pageId) {
  return {
    pageId, metadata:snapshot.metadata, size:snapshot.size,
    get docs() { return snapshot.docs; },
    docChanges:() => snapshot.docChanges(),
  };
}

export function sharedPlayerScene() {
  let bundle = null, scene = null;
  function takeOver(replay) {
    if (!scene || !bundle || scene.id !== bundle.pageId) return false;
    scene.stop?.();
    scene.stop = null;
    // Projection paresseuse : la suppression d'une scène ne doit jamais
    // inclure la réserve. Ne pas décoder tous les PJ à chaque mouvement.
    const current = bundle;
    let docs;
    scene.publish({
      metadata:current.metadata,
      get docs() { return docs ??= current.docs.filter(d => d.data().pageId === current.pageId); },
      get size() { return this.docs.length; },
    }, replay);
    return true;
  }
  return {
    includes: d => !!scene && bundle?.pageId === scene.id && d.pageId === scene.id,
    update(snapshot) {
      // Tant que le nouveau flux n'est pas confirmé, garder celui de la carte.
      if (!snapshot.pageId || (!bundle && (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites))) return;
      const first = !bundle;
      bundle = snapshot;
      return takeOver(false) && first;
    },
    bind(id, listen, publish) {
      const current = scene = { id, listen, publish };
      if (!takeOver(true)) current.stop = listen();
      return () => {
        current.stop?.();
        if (scene === current) scene = null;
      };
    },
    reset() {
      bundle = null;
      if (scene && !scene.stop) scene.stop = scene.listen();
    },
  };
}
