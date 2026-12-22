import {
  auth,
  db,
  onAuthStateChanged,
  doc,
  setDoc,
  getDoc,
  collection,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
} from "../config/firebase.js";

import {
  STATE,
  setFirebase,
  setUser,
  setProfile,
  setAdmin,
  setSuperAdmin,
  setPremium,
  setAdventures,
} from "./state.js";

import { showAppLoading, showAuth, showAdventurePicker, showAdventureLoadError } from "./layout.js";
// consumeBootPage : page demandée par l'URL (#page, ex. onglet ouvert au clic
// molette) pour la 1re navigation ; 'dashboard' ensuite.
import { navigate, consumeBootPage, confirmDiscardUnsavedChanges } from "./navigation.js";
import {
  loadUserAdventures, repairCurrentUserAdventureLinks, selectAdventure,
  loadUserInvitations, acceptInvitation, declineInvitation, joinByInviteLink,
} from "./adventure.js";
import { pendingInviteLink, clearInviteLink } from "./invite-link.js";
import { unwatchAll } from "../shared/realtime.js";
import { stopPresence } from "../shared/presence.js";
import { stopActivityTracker } from "../shared/activity-tracker.js";
import { releaseSessionData } from "../data/firestore.js";
import { initErrorSensor } from "../shared/error-sensor.js";
import { initSaveStatus } from "../shared/save-status.js";
import { hasPremiumAccess } from "../shared/premium.js";

// Capteur d'erreurs (window.onerror / unhandledrejection → Firestore borné).
// Installé au plus tôt pour attraper les erreurs dès le chargement.
initErrorSensor();
// Bandeau persistant si une écriture Firestore échoue en dur (quota/permission).
initSaveStatus();

// Fonction disponible tot pour le picker, avant le lazy-load de aventures.js
const LAST_ADV_KEY = 'jdr-last-adventure';

let _pickingFor = null;
document.addEventListener('app:session-releasing', () => {
  if (!_pickingFor) return;
  _pickingFor = null;
  const app = document.getElementById('app');
  if (app) app.inert = false;
});
export async function pickAdventure(adventureId) {
  const adv = STATE.adventures.find(a => a.id === adventureId);
  const user = STATE.user;
  if (!adv || !user || _pickingFor === user) return false;
  _pickingFor = user;
  const app = document.getElementById('app');
  try {
    if (!await confirmDiscardUnsavedChanges() || STATE.user !== user) return false;
    unwatchAll();
    // selectAdventure installe le contexte avant d’attendre les règles de jeu.
    // Ne pas laisser l’ancienne fiche interactive dans la nouvelle aventure.
    const opening = selectAdventure(adv);
    showAppLoading(adv.nom ? 'Ouverture de « ' + adv.nom + ' »…' : 'Ouverture de l’aventure…');
    if (app) app.inert = true;
    if (!await opening) return false;
    try { localStorage.setItem(LAST_ADV_KEY, adventureId); } catch { /* stockage local indisponible */ }
  } catch (error) {
    if (STATE.user === user) showAdventurePicker(STATE.adventures, _pendingInvitations);
    throw error;
  } finally {
    if (_pickingFor === user) {
      _pickingFor = null;
      if (app) app.inert = false;
    }
  }
  await navigate(consumeBootPage(), { historyMode: 'replace' });
  return true;
}

// openCreateAdventureModal est fourni par aventures.js (lazy).
// Pour le cas "zéro aventure" où aventures.js n'est pas encore chargé,
// on charge le module à la demande.
export async function openCreateAdventureModal() {
  const { openCreateAdventureModal: openModalLazy } = await import('../features/aventures.js');
  openModalLazy();
}

export async function createDemoAdventure() {
  const { createDemoAdventure: createLazy } = await import('../features/aventures.js');
  await createLazy();
}

// Invitations en attente affichées dans le picker (mémorisées pour accept/decline).
let _pendingInvitations = [];

export async function acceptAdventureInvitation(adventureId) {
  const inv = _pendingInvitations.find(a => a.id === adventureId);
  if (!inv) return;
  try {
    const joined = await acceptInvitation(inv);
    _pendingInvitations = _pendingInvitations.filter(a => a.id !== adventureId);
    await pickAdventure(joined.id);
  } catch (e) {
    const { showNotif } = await import('../shared/notifications.js');
    showNotif(e.message || "Échec de l'acceptation.", 'error');
  }
}

export async function acceptLinkInvitation() {
  const link = pendingInviteLink();
  if (!link) return;
  try {
    const joined = await joinByInviteLink(link);
    clearInviteLink();
    await pickAdventure(joined.id);
  } catch (e) {
    console.warn('[init] acceptLinkInvitation', e?.code || e);
    const { showNotif } = await import('../shared/notifications.js');
    // Refus des règles ou aventure supprimée : le lien ne marchera plus. Sinon
    // (réseau…), on le garde pour un nouvel essai.
    if (e?.code !== 'permission-denied' && e?.code !== 'not-found') {
      showNotif('Connexion impossible pour le moment. Réessaie.', 'error');
      return;
    }
    showNotif('Ce lien n’est plus valable. Demande-en un nouveau à ton Maître de Jeu.', 'error');
    declineLinkInvitation();
  }
}

export function declineLinkInvitation() {
  clearInviteLink();
  showAdventurePicker(STATE.adventures, _pendingInvitations);
}

export async function declineAdventureInvitation(adventureId) {
  const inv = _pendingInvitations.find(a => a.id === adventureId);
  if (!inv) return;
  try {
    await declineInvitation(inv);
  } catch (e) {
    console.warn('[init] declineInvitation', e?.code || e);
  }
  _pendingInvitations = _pendingInvitations.filter(a => a.id !== adventureId);
  showAdventurePicker(STATE.adventures, _pendingInvitations);
}

setFirebase(auth, db, {
  doc, setDoc, getDoc,
  collection, getDocs, addDoc, updateDoc, deleteDoc,
  query, where, orderBy,
  createUserWithEmailAndPassword, signInWithEmailAndPassword,
  signOut, onAuthStateChanged,
});


// ── Auth state ─────────────────────────────────
onAuthStateChanged(auth, async (user) => {
  if (!user) {
    // Stoppe tous les abonnements Firestore avant de perdre l'auth
    // (sinon les listeners tirent avec auth=null → "Accès refusé")
    unwatchAll();
    releaseSessionData();
    stopPresence();
    stopActivityTracker();
    setUser(null);
    setProfile(null);
    setAdmin(false);
    setSuperAdmin(false);
    setPremium(false);
    setAdventures([]);
    showAuth();
    return;
  }

  setUser(user);

  try {
    await loadProfile(user);
  } catch (error) {
    console.error("[init] loadProfile failed:", error);
    setProfile({
      uid:    user.uid,
      email:  user.email,
      pseudo: user.email?.split('@')[0] || 'Aventurier',
    });
  }
  if (STATE.user !== user) return;   // déconnexion pendant le chargement du profil

  // Super-admin = rôle serveur users/{uid}.isAdmin. Pas de bootstrap par email côté client.
  const isSuperAdmin = STATE.profile?.isAdmin === true;
  setSuperAdmin(isSuperAdmin);
  setPremium(hasPremiumAccess(STATE.profile));

  showAppLoading();

  // Pré-télécharger Konva en arrière-plan (utilisé par le VTT)
  // Chemin doit rester synchro avec assets/js/features/vtt.js (_loadKonva)
  // `prefetch` (pas `preload`) car la ressource n'est consommée qu'à la
  // navigation vers le VTT : `preload` déclencherait un warning navigateur
  // si l'utilisateur n'ouvre pas le VTT dans les premières secondes.
  if (!document.getElementById('preload-konva')) {
    const _kp = document.createElement('link');
    _kp.id = 'preload-konva';
    _kp.rel = 'prefetch';
    _kp.as = 'script';
    _kp.href = './assets/js/vendor/konva-10.3.0.min.js';
    document.head.appendChild(_kp);
  }

  // ── Charger les aventures accessibles ──────────
  await loadAndRouteAdventures(user);
});

// Charge les aventures du joueur et route vers le dashboard / le sélecteur.
// Robuste contre les faux "pas invité" au login :
//   – attend que le token Firestore soit prêt (sinon 1re requête sans token → refus) ;
//   – lit côté SERVEUR en priorité (ignore un cache IndexedDB périmé) ;
//   – retente quelques fois sur erreur transitoire ;
//   – sur échec persistant : écran "Réessayer", JAMAIS "En attente d'invitation".
// Exposée pour pouvoir être rappelée par le bouton "Réessayer".
async function loadAndRouteAdventures(user) {
  // Déconnexion (ou autre compte) pendant une attente : ce chargement ne doit
  // plus rien afficher ni sélectionner — l'écran de connexion est déjà là.
  const stale = () => STATE.user !== user;
  showAppLoading('Chargement de tes aventures…');

  // Le token peut ne pas encore être attaché à la 1re requête juste après login.
  try { await user.getIdToken(); } catch (_) { /* non bloquant */ }

  let adventures = null;
  for (let attempt = 0; attempt < 3 && adventures === null; attempt++) {
    try {
      adventures = await loadUserAdventures(user.uid, { preferServer: true, email: STATE.profile?.email || user.email });
    } catch (error) {
      console.warn(`[init] loadUserAdventures tentative ${attempt + 1} échouée:`, error?.code || error);
      if (attempt < 2) {
        await new Promise(r => setTimeout(r, 600 * (attempt + 1)));
        try { await user.getIdToken(true); } catch (_) { /* force refresh token */ }
      }
    }
    if (stale()) return;
  }

  // Erreur réseau/permission persistante : le joueur est peut-être bien membre.
  // On ne l'envoie PAS vers "pas invité" — on propose un vrai retry.
  if (adventures === null) {
    showAdventureLoadError(() => loadAndRouteAdventures(user));
    return;
  }

  adventures = await repairCurrentUserAdventureLinks(adventures);
  if (stale()) return;
  setAdventures(adventures);

  // Invitations en attente (l'utilisateur est invité mais pas encore membre).
  // Best-effort : une erreur ne doit pas bloquer le routage vers les aventures.
  try {
    _pendingInvitations = await loadUserInvitations(STATE.profile?.email || user.email);
  } catch (error) {
    console.warn('[init] Invitations indisponibles', error);
    _pendingInvitations = [];
  }
  if (stale()) return;

  // Lien d'invitation ouvert : déjà membre → on entre ; sinon on propose de rejoindre.
  const link = pendingInviteLink();
  if (link) {
    const mine = adventures.find(a => a.id === link.adventureId);
    if (mine) {
      clearInviteLink();
      await pickAdventure(mine.id);
    } else {
      showAdventurePicker(adventures, _pendingInvitations);
    }
    return;
  }

  if (adventures.length === 0) {
    // Sélecteur vide : invitations à accepter, sinon création (tous) / "En attente".
    showAdventurePicker([], _pendingInvitations);
    return;
  }

  // Des aventures ET des invitations → montrer le sélecteur (avec les invitations)
  // plutôt que d'auto-router, pour laisser l'utilisateur voir/traiter ses invitations.
  if (_pendingInvitations.length) {
    showAdventurePicker(adventures, _pendingInvitations);
    return;
  }

  if (adventures.length === 1) {
    if (!await selectAdventure(adventures[0])) return;
    showAppLoading();
    await navigate(consumeBootPage(), { historyMode: 'replace' });
    return;
  }

  // Plusieurs aventures → essayer de restaurer la dernière utilisée
  const lastId  = localStorage.getItem(LAST_ADV_KEY);
  const lastAdv = lastId && adventures.find(a => a.id === lastId);
  if (lastAdv) {
    if (!await selectAdventure(lastAdv)) return;
    showAppLoading();
    await navigate(consumeBootPage(), { historyMode: 'replace' });
    return;
  }

  // Pas de mémorisation → sélecteur
  showAdventurePicker(adventures);
}

// ── Charger le profil utilisateur ──────────────
async function loadProfile(user) {
  const ref  = doc(db, "users", user.uid);
  const snap = await getDoc(ref);

  if (snap.exists()) {
    const data = snap.data() || {};
    const patch = {};
    if (user.email && data.email !== user.email) patch.email = user.email;
    if (Object.keys(patch).length) {
      try {
        await updateDoc(ref, patch);
      } catch (error) {
        console.warn("[init] profile email sync ignored:", error?.code || error);
      }
    }
    setProfile({ ...data, ...patch, uid: data.uid || user.uid });
    return;
  }

  // Nouveau joueur
  const profile = {
    uid:       user.uid,
    email:     user.email,
    pseudo:    user.email?.split('@')[0] || 'Aventurier',
    isAdmin:   false,
    createdAt: new Date().toISOString(),
  };

  try {
    await setDoc(ref, profile, { merge: true });
  } catch (error) {
    console.error("[init] setDoc profile failed:", error);
  }

  setProfile(profile);
}
