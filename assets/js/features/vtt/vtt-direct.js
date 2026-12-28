// ══════════════════════════════════════════════════════════════════════════════
// VTT — Relais direct des pions (branchement Firestore / Realtime Database)
// ──────────────────────────────────────────────────────────────────────────────
// Logique : data/direct-table.js · Fonctionnement et règles : docs/realtime-database.md
// MJ : relaie les pions de la scène partagée dès qu'un joueur est à la table.
// Joueur : suit le relais, ou Firestore s'il n'y en a pas.
// ══════════════════════════════════════════════════════════════════════════════
import {
  db, onSnapshot, query, setDoc, where, deleteField, FieldValue, Timestamp, observeWrites,
} from '../../config/firebase.js';
import { realtime } from '../../config/realtime.js';
import { STATE } from '../../core/state.js';
import { createTableFollower, createTableHost } from '../../data/direct-table.js';
import { hasTableCatalog, onTableCatalogsReleased, watchTableCatalog } from '../../data/table-catalog-streams.js';
import { VS, aid } from './vtt-state.js';
import { _sesRef, _toksCol } from './vtt-refs.js';
import { trackRelayWrite } from './vtt-link-health.js';

// Le MJ qui ouvre une fiche ou le Bestiaire revient souvent à la table : couper
// le relais ferait relire la scène à chaque joueur.
const LINGER_MS = 5 * 60_000;

let host = null, feed = null, stopRoster = null, lingerTimer = null, follower = null;
const usable = () => realtime.enabled && !db.training;

function randomKey() {
  return [...crypto.getRandomValues(new Uint8Array(32))].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

// La présence ne compte que les membres dont la table est ouverte.
export function directWanted() {
  const uid = STATE.user?.uid;
  return usable() && STATE.isAdmin && !!uid && !!VS.session?.activePageId
    && Object.keys(VS.presence || {}).some(id => id !== uid);
}

function stopHost() {
  clearTimeout(lingerTimer);
  lingerTimer = null;
  stopRoster?.(true);
  stopRoster = null;
  host?.stop();
  host = feed = null;
}

// La table vient d'ouvrir le flux complet des PJ. Il peut précéder l'arrivée du
// premier joueur (réserve ouverte pendant la préparation).
export function directRoster(key, connect) {
  feed = { key, connect };
  directHost();
}

// Second lecteur du flux déjà ouvert : aucune requête de plus.
export function directHost() {
  if (stopRoster || !directWanted() || !feed || !hasTableCatalog(feed.key)) return;
  if (host?.stopped) return; // relais refusé (règles absentes) : ne pas insister
  const session = _sesRef(), members = STATE.adventure?.id;
  host ??= createTableHost({
    rt: realtime,
    uid: STATE.user.uid,
    newKey: randomKey,
    members: () => (STATE.adventure?.id === members ? STATE.adventure.accessList : null) || [],
    announce: direct => setDoc(session, { direct }, { merge: true })
      .catch(error => console.warn('[vtt] Relais direct non annoncé', error)),
    listenScene: (pageId, next, fail) => onSnapshot(
      query(_toksCol(), where('pageId', '==', pageId)), { includeMetadataChanges: true }, next, fail),
  });
  host.link(VS.session.direct);
  host.scene(VS.session.activePageId);
  stopRoster = watchTableCatalog(feed.key, feed.connect, snap => host?.roster(snap), () => {
    stopRoster = null;
    host?.roster(null);
  });
}

export function directSession(session) {
  if (!usable()) return;
  if (STATE.isAdmin) {
    host?.link(session.direct);
    host?.scene(session.activePageId);
  } else follower?.link(session.direct);
}

// Joueur : `listen(next)` ouvre l'écoute Firestore habituelle.
export function directPawns(pageId, listen, receive) {
  const uid = STATE.user?.uid;
  if (!usable() || !pageId || !uid) return listen(receive);
  if (!follower) {
    follower = createTableFollower({
      rt: realtime, uid,
      timestamp: (seconds, nanoseconds) => new Timestamp(seconds, nanoseconds),
      sentinel: value => (value instanceof FieldValue ? (value.isEqual(deleteField()) ? 'delete' : 'other') : null),
      onSource: source => console.info(`[vtt] Pions reçus par ${source === 'direct' ? 'le relais direct (sans lecture Firestore)' : 'Firestore'}.`),
    });
    observeWrites((writes, sent) => {
      const prefix = `adventures/${aid()}/vttTokens/`;
      const pawns = writes.filter(write => write.path.startsWith(prefix))
        .map(write => ({ ...write, id: write.path.slice(prefix.length) }));
      if (pawns.length) {
        if (follower?.source === 'direct') trackRelayWrite(sent);
        follower?.wrote(pawns, sent);
      }
    });
  }
  follower.link(VS.session?.direct);
  return follower.follow({ pageId, listen, receive });
}

// Table ouverte / quittée.
export function directEnter() {
  clearTimeout(lingerTimer);
  lingerTimer = null;
  if (host?.stopped) stopHost();
}
export function directLeave() {
  if (host?.stopped) stopHost();
  if (host && !lingerTimer) lingerTimer = setTimeout(stopHost, LINGER_MS);
}

// Changement d'aventure ou déconnexion : tout s'arrête immédiatement.
onTableCatalogsReleased(() => {
  stopHost();
  follower?.stop();
  follower = null;
  observeWrites(null);
});
