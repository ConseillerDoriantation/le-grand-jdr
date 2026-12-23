// ══════════════════════════════════════════════════════════════════════════════
// REALTIME DATABASE — connexion du relais direct de la table
// ──────────────────────────────────────────────────────────────────────────────
// Le SDK n'est téléchargé, et la connexion ouverte, que pendant une partie à
// plusieurs : le forfait gratuit limite les connexions simultanées à 100.
// WebSocket uniquement : le repli par balises <script> serait refusé par la CSP,
// et la table sait déjà se passer du relais.
// ══════════════════════════════════════════════════════════════════════════════
import { auth } from './firebase.js';
import { realtimeUrl } from './firebase-config.js';

let loading = null, holders = 0;

const load = () => loading ??= import('firebase/database').then(sdk => {
  sdk.forceWebSockets();
  return { sdk, rtdb: sdk.getDatabase(auth.app, realtimeUrl) };
}).catch(error => {
  loading = null;
  throw error;
});

// Enchaînées sur la même promesse, les écritures partent dans l'ordre d'appel.
const at = (path, run) => load().then(({ sdk, rtdb }) => run(sdk, sdk.ref(rtdb, path)));

export const realtime = {
  enabled: !!realtimeUrl,
  // Garde la connexion ouverte jusqu'à l'appel de la fonction rendue.
  hold() {
    holders++;
    load().then(({ sdk, rtdb }) => { if (holders) sdk.goOnline(rtdb); }).catch(() => {});
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      if (--holders) return;
      load().then(({ sdk, rtdb }) => { if (!holders) sdk.goOffline(rtdb); }).catch(() => {});
    };
  },
  watch(path, next, fail) {
    let stopped = false, stop = null;
    at(path, (sdk, ref) => {
      if (!stopped) stop = sdk.onValue(ref, snap => next(snap.val()), fail);
    }).catch(error => { if (!stopped) fail(error); });
    return () => { stopped = true; stop?.(); };
  },
  set: (path, value) => at(path, (sdk, ref) => sdk.set(ref, value)),
  update: (path, patch) => at(path, (sdk, ref) => sdk.update(ref, patch)),
  remove: path => at(path, (sdk, ref) => sdk.remove(ref)),
  removeOnDisconnect: path => at(path, (sdk, ref) => sdk.onDisconnect(ref).remove()),
};
