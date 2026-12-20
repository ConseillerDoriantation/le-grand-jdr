// ══════════════════════════════════════════════
// AUTH — Connexion / Inscription / Déconnexion
// ══════════════════════════════════════════════

import {
  auth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  sendPasswordResetEmail,
  sendEmailVerification,
  onAuthStateChanged,
} from '../config/firebase.js';

import { setProfile } from './state.js';
import { showNotif } from '../shared/notifications.js';
import { _esc } from '../shared/html.js';
import { unwatchAll } from '../shared/realtime.js';
import { stopPresence } from '../shared/presence.js';
import { releaseSessionData, saveDoc } from '../data/firestore.js';
export { showApp, showAuth } from './layout.js';

function clearAuthError() {
  const errorBox = document.getElementById('auth-error');
  if (errorBox) errorBox.textContent = '';
}

let _authUiBound = false;
let _registerShownAt = Date.now();
let _lastRegisterAttempt = 0;

function validateForm(form) {
  if (!form || form.checkValidity()) return true;
  form.reportValidity();
  return false;
}

export function setAuthError(message) {
  const errorBox = document.getElementById('auth-error');
  if (errorBox) errorBox.textContent = message || '';
}

export function getAuthError(error) {
  const code = error?.code || '';
  const message = error?.message || '';

  const map = {
    'auth/invalid-email': 'Email invalide.',
    'auth/user-not-found': 'Compte introuvable.',
    'auth/user-disabled': 'Ce compte a été désactivé. Contacte le MJ.',
    'auth/wrong-password': 'Mot de passe incorrect.',
    'auth/invalid-credential': 'Email ou mot de passe incorrect.',
    'auth/email-already-in-use': 'Cet email est déjà utilisé.',
    'auth/weak-password': 'Mot de passe trop faible.',
    'auth/missing-password': 'Mot de passe manquant.',
    'auth/missing-email': 'Email manquant.',
    'auth/network-request-failed': 'Erreur réseau. Vérifie ta connexion et réessaie.',
    'auth/timeout': 'Délai dépassé. Réessaie.',
    'auth/too-many-requests': 'Trop de tentatives. Réessaie plus tard.',
    'auth/popup-closed-by-user': 'Fenêtre Google fermée avant la fin.',
    'auth/popup-blocked': 'Fenêtre Google bloquée par le navigateur. On réessaie par redirection…',
    'auth/cancelled-popup-request': '',
    // Cookies tiers / stockage bloqués (Chrome récent, navigation privée, Safari…) :
    // cause n°1 d'un échec Google « soudain » chez un seul joueur. Le repli par
    // redirection (doGoogleLogin) contourne la popup.
    'auth/web-storage-unsupported':
      'Ton navigateur bloque les cookies/stockage nécessaires à Google. On réessaie par redirection ; sinon autorise les cookies tiers pour ce site.',
    'auth/operation-not-supported-in-this-environment':
      'La connexion Google n’est pas supportée ici. On réessaie par redirection.',
    'auth/internal-error': 'Erreur interne d’authentification. On réessaie par redirection.',
    // Domaine non déclaré dans Firebase Auth (console → Authentication → Settings →
    // Authorized domains). Non corrigeable côté joueur : c'est une config serveur.
    'auth/unauthorized-domain':
      'Ce site n’est pas autorisé pour la connexion Google. Préviens le MJ (domaine à ajouter dans Firebase).',
    'auth/operation-not-allowed':
      'La connexion Google est désactivée côté serveur. Préviens le MJ.',
    'auth/account-exists-with-different-credential':
      'Un compte existe déjà avec cet email. Connecte-toi avec l’email/mot de passe.',
  };

  if (map[code] !== undefined) return map[code];
  // Code non répertorié : on affiche un message lisible AVEC le code exact, pour
  // que le joueur puisse le communiquer et qu'on diagnostique sans deviner.
  if (code) return `Connexion impossible (${code}). Réessaie ou préviens le MJ.`;
  return message || 'Erreur inconnue pendant l’authentification.';
}

function setButtonLoading(button, isLoading, loadingText) {
  if (!button) return;

  if (isLoading) {
    button.dataset.originalText = button.textContent;
    button.disabled = true;
    button.textContent = loadingText;
    return;
  }

  button.disabled = false;
  button.textContent = button.dataset.originalText || button.textContent;
}

function getLoginButton() {
  return document.querySelector('[data-action="login"]');
}

function getRegisterButton() {
  return document.querySelector('[data-action="register"]');
}

function getLoginTabButton() {
  return document.querySelector('[data-action="auth-tab-login"]');
}

function getRegisterTabButton() {
  return document.querySelector('[data-action="auth-tab-register"]');
}

export function switchAuthTab(tab) {
  const isLogin = tab === 'login';

  const loginTab = getLoginTabButton();
  const registerTab = getRegisterTabButton();
  const loginPanel = document.getElementById('tab-login');
  const registerPanel = document.getElementById('tab-register');

  if (loginTab) loginTab.classList.toggle('active', isLogin);
  if (registerTab) registerTab.classList.toggle('active', !isLogin);

  if (loginPanel) loginPanel.style.display = isLogin ? 'block' : 'none';
  if (registerPanel) registerPanel.style.display = isLogin ? 'none' : 'block';
  if (!isLogin) _registerShownAt = Date.now();

  clearAuthError();
}

async function saveProfile(user, pseudo) {
  const profile = {
    uid: user.uid,
    email: user.email,
    pseudo: pseudo || user.email?.split('@')[0] || 'Aventurier',
    createdAt: new Date().toISOString(),
  };

  await saveDoc('users', user.uid, profile);
  setProfile(profile);
}

export async function doLogin() {
  clearAuthError();

  if (!validateForm(document.getElementById('tab-login'))) return;

  const email = document.getElementById('login-email')?.value?.trim() || '';
  const password = document.getElementById('login-password')?.value || '';

  if (!email || !password) {
    setAuthError('Remplis tous les champs.');
    return;
  }

  const button = getLoginButton();

  try {
    setButtonLoading(button, true, 'Connexion...');
    await signInWithEmailAndPassword(auth, email, password);
    clearAuthError();
  } catch (error) {
    console.error('[auth] doLogin error:', error);
    setAuthError(getAuthError(error));
  } finally {
    setButtonLoading(button, false);
  }
}

export async function doRegister() {
  clearAuthError();

  const form = document.getElementById('tab-register');
  if (!validateForm(form)) return;
  // Honeypot + temps minimal : réduit les soumissions automatisées triviales.
  // La limitation autoritative reste celle de Firebase Auth.
  if (document.getElementById('reg-website')?.value) return;
  if (Date.now() - _registerShownAt < 800) {
    setAuthError('Patiente un instant avant de valider l’inscription.');
    return;
  }
  if (Date.now() - _lastRegisterAttempt < 2500) {
    setAuthError('Une tentative est déjà en cours. Réessaie dans quelques secondes.');
    return;
  }
  _lastRegisterAttempt = Date.now();

  const pseudo = document.getElementById('reg-pseudo')?.value?.trim() || '';
  const email = document.getElementById('reg-email')?.value?.trim() || '';
  const password = document.getElementById('reg-password')?.value || '';

  if (!pseudo || !email || !password) {
    setAuthError('Remplis tous les champs.');
    return;
  }

  if (password.length < 8) {
    setAuthError('Mot de passe trop court (8 caractères minimum).');
    return;
  }

  const button = getRegisterButton();

  try {
    setButtonLoading(button, true, 'Création...');
    const credential = await createUserWithEmailAndPassword(auth, email, password);
    await saveProfile(credential.user, pseudo);
    clearAuthError();
    // Un échec d'envoi ne doit pas faire échouer l'inscription : le bandeau
    // de vérification propose de renvoyer le lien.
    const sent = await sendVerificationLink(credential.user).then(() => true, (e) => {
      console.warn('[auth] email de vérification non envoyé :', e?.code || e);
      return false;
    });
    showNotif(sent
      ? `Compte créé. Un lien de confirmation a été envoyé à ${email}.`
      : 'Compte créé avec succès.', 'success');
  } catch (error) {
    console.error('[auth] doRegister error:', error);
    setAuthError(getAuthError(error));
  } finally {
    setButtonLoading(button, false);
  }
}

export async function doPasswordReset() {
  clearAuthError();

  const email = document.getElementById('login-email')?.value?.trim() || '';

  if (!email) {
    setAuthError('Saisis ton email pour recevoir le lien de réinitialisation.');
    document.getElementById('login-email')?.focus();
    return;
  }

  const link = document.querySelector('[data-action="forgot-pw"]');
  const originalText = link?.textContent;

  try {
    if (link) { link.style.pointerEvents = 'none'; link.textContent = 'Envoi...'; }
    await sendPasswordResetEmail(auth, email);
    showNotif(
      `Un email de réinitialisation a été envoyé à ${email}.`,
      'success'
    );
  } catch (error) {
    console.error('[auth] doPasswordReset error:', error);
    setAuthError(getAuthError(error));
  } finally {
    if (link) { link.style.pointerEvents = ''; link.textContent = originalText; }
  }
}

// Échecs de popup où une redirection pleine page a de bonnes chances de réussir
// (cookies tiers bloqués, popup interceptée, environnement non supporté). On ne
// bascule PAS sur `popup-closed-by-user`/`cancelled-popup-request` : l'utilisateur
// a lui-même fermé la fenêtre, un redirect surprise serait agressif.
const GOOGLE_REDIRECT_FALLBACK_CODES = new Set([
  'auth/popup-blocked',
  'auth/web-storage-unsupported',
  'auth/operation-not-supported-in-this-environment',
  'auth/internal-error',
]);

function newGoogleProvider() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return provider;
}

export async function doGoogleLogin() {
  clearAuthError();

  const button = document.querySelector('[data-action="google-login"]');

  try {
    setButtonLoading(button, true, 'Connexion...');
    await signInWithPopup(auth, newGoogleProvider());
    clearAuthError();
  } catch (error) {
    console.error('[auth] doGoogleLogin popup error:', error);
    // Repli redirection : contourne les popups bloquées / cookies tiers.
    if (GOOGLE_REDIRECT_FALLBACK_CODES.has(error?.code)) {
      try {
        setButtonLoading(button, true, 'Redirection vers Google…');
        await signInWithRedirect(auth, newGoogleProvider());
        return; // la page navigue : le retour est traité par getRedirectResult + onAuthStateChanged
      } catch (redirectError) {
        console.error('[auth] doGoogleLogin redirect error:', redirectError);
        setAuthError(getAuthError(redirectError));
      }
    } else {
      setAuthError(getAuthError(error));
    }
  } finally {
    setButtonLoading(button, false);
  }
}

// Retour de la connexion Google par redirection : le succès est pris en charge
// par onAuthStateChanged (init.js) ; ici on ne fait que remonter une erreur
// éventuelle. Best-effort, ne lève jamais (pas de pending redirect → résout null).
async function handleGoogleRedirectResult() {
  try {
    await getRedirectResult(auth);
  } catch (error) {
    console.error('[auth] getRedirectResult error:', error);
    const message = getAuthError(error);
    if (message) setAuthError(message);
  }
}

let _logoutPromise = null;
export function doLogout() {
  if (_logoutPromise) return _logoutPromise;
  _logoutPromise = _doLogout().finally(() => { _logoutPromise = null; });
  return _logoutPromise;
}

async function _doLogout() {
  const { confirmDiscardUnsavedChanges } = await import('./navigation.js');
  if (!await confirmDiscardUnsavedChanges()) return false;
  try {
    // Stoppe d'abord les abonnements temps réel pour éviter les
    // "Accès refusé" lorsque l'auth est révoquée.
    // Les features qui possèdent leurs propres listeners (notamment le VTT)
    // se nettoient via cet événement sans qu'auth.js ait à les importer.
    document.dispatchEvent(new CustomEvent('app:session-releasing', {
      detail: { reason: 'logout' },
    }));
    try { unwatchAll(); } catch (err) { console.warn('[auth] nettoyage à la déconnexion', err); }
    try { releaseSessionData(); } catch (err) { console.warn('[auth] nettoyage à la déconnexion', err); }
    try { await stopPresence(); } catch (err) { console.warn('[auth] nettoyage à la déconnexion', err); }
    await signOut(auth);
    return true;
  } catch (error) {
    console.error('[auth] doLogout error:', error);
    setAuthError(getAuthError(error));
    return false;
  }
}

export function bindAuthUI() {
  if (_authUiBound) return;
  _authUiBound = true;

  const googleBtn = document.querySelector('[data-action="google-login"]');
  const loginTab = getLoginTabButton();
  const registerTab = getRegisterTabButton();
  const logoutBtn = document.querySelector('[data-action="logout"]');
  const forgotLink = document.querySelector('[data-action="forgot-pw"]');
  const loginForm = document.getElementById('tab-login');
  const registerForm = document.getElementById('tab-register');

  if (loginForm) {
    loginForm.addEventListener('submit', (e) => {
      e.preventDefault();
      doLogin();
    });
  }

  if (registerForm) {
    registerForm.addEventListener('submit', (e) => {
      e.preventDefault();
      doRegister();
    });
  }

  if (googleBtn) {
    googleBtn.addEventListener('click', (e) => {
      e.preventDefault();
      doGoogleLogin();
    });
  }

  if (logoutBtn) {
    logoutBtn.addEventListener('click', (e) => {
      e.preventDefault();
      doLogout();
    });
  }

  if (loginTab) {
    loginTab.addEventListener('click', (e) => {
      e.preventDefault();
      switchAuthTab('login');
    });
  }

  if (registerTab) {
    registerTab.addEventListener('click', (e) => {
      e.preventDefault();
      switchAuthTab('register');
    });
  }

  if (forgotLink) {
    forgotLink.addEventListener('click', (e) => {
      e.preventDefault();
      doPasswordReset();
    });
  }
}

// ── Vérification de l'adresse e-mail (comptes e-mail + mot de passe) ─────────
// L'accès à une aventure peut passer par l'e-mail (accessEmails). Sans
// vérification, quelqu'un pourrait créer le compte d'un invité pas encore
// inscrit. Étape 1 (ici) : envoyer le lien et inviter à confirmer.
// Étape 2 (règles, déploiement manuel) : exiger email_verified — voir
// docs/audit-technique-2026-12.md. Les comptes Google sont déjà vérifiés.
const VERIFY_DISMISS_KEY = 'jdr-email-verify-dismissed';
let _verifyBanner = null;
let _verifyWatchBound = false;

export function needsEmailVerification(user) {
  return !!user?.email && !user.emailVerified
    && (user.providerData || []).some(p => p?.providerId === 'password');
}

// Lien « Continuer » vers l'app ; repli sans lien si le domaine n'est pas autorisé.
export async function sendVerificationLink(user) {
  try {
    await sendEmailVerification(user, { url: window.location.origin + window.location.pathname });
  } catch (error) {
    if (!/continue-uri/.test(error?.code || '')) throw error;
    await sendEmailVerification(user);
  }
}

function _dismissedFor(uid) {
  try { return sessionStorage.getItem(VERIFY_DISMISS_KEY) === uid; } catch { return false; }
}

export function syncEmailVerifyBanner(user) {
  if (!needsEmailVerification(user) || _dismissedFor(user.uid)) {
    _verifyBanner?.remove();
    _verifyBanner = null;
    return;
  }
  if (_verifyBanner) return;
  // Même habillage que le bandeau « Nouvelle version » (layout.css).
  const banner = document.createElement('aside');
  banner.className = 'global-update-status is-visible is-email';
  banner.setAttribute('role', 'status');
  banner.innerHTML = `
    <span class="global-update-icon" aria-hidden="true">✉</span>
    <div><strong>Confirme ton adresse e-mail</strong><span>Clique sur le lien envoyé à ${_esc(user.email)}.</span></div>
    <button type="button" data-verify-send>Renvoyer</button>
    <button type="button" class="global-update-dismiss" data-verify-dismiss aria-label="Plus tard">×</button>`;
  const sendBtn = banner.querySelector('[data-verify-send]');
  sendBtn.addEventListener('click', async () => {
    const current = auth.currentUser;
    if (!current) return;
    sendBtn.disabled = true;
    sendBtn.textContent = 'Envoi…';
    try {
      await sendVerificationLink(current);
      sendBtn.textContent = 'Envoyé';
      showNotif(`Lien de confirmation envoyé à ${current.email}.`, 'success');
      // Mail perdu ou filtré : nouveau renvoi possible après 30 s.
      setTimeout(() => { sendBtn.disabled = false; sendBtn.textContent = 'Renvoyer'; }, 30_000);
    } catch (error) {
      sendBtn.disabled = false;
      sendBtn.textContent = 'Renvoyer';
      showNotif(getAuthError(error), 'error');
    }
  });
  banner.querySelector('[data-verify-dismiss]').addEventListener('click', () => {
    try { sessionStorage.setItem(VERIFY_DISMISS_KEY, user.uid); } catch { /* stockage indisponible */ }
    syncEmailVerifyBanner(null);
  });
  document.body.appendChild(banner);
  _verifyBanner = banner;
}

// Retour sur l'onglet (après avoir cliqué le lien dans la boîte mail) :
// relit l'état du compte, puis rafraîchit le jeton pour que les règles voient
// email_verified = true sans reconnexion. Appel Auth seulement, 0 lecture Firestore.
// Indépendant du bandeau : le fermer ne doit pas empêcher le jeton d'être rafraîchi.
// Même compte = même instance : une déconnexion/reconnexion en crée une nouvelle.
let _recheckRunning = false;
let _tokenStaleFor = null;   // adresse confirmée mais jeton pas encore rafraîchi (réseau coupé)
async function _recheckVerified() {
  const user = auth.currentUser;
  if (_recheckRunning || document.hidden || !user) return;
  if (!needsEmailVerification(user) && _tokenStaleFor !== user) return;
  _recheckRunning = true;
  try {
    if (_tokenStaleFor !== user) {
      await user.reload();
      if (auth.currentUser !== user || !user.emailVerified) return;   // changé de compte entre-temps
      _tokenStaleFor = user;
    }
    await user.getIdToken(true);
    _tokenStaleFor = null;
    if (auth.currentUser !== user) return;
    syncEmailVerifyBanner(user);
    showNotif('Adresse e-mail confirmée.', 'success');
  } catch (error) {
    console.warn('[auth] vérification e-mail :', error?.code || error);
  } finally {
    _recheckRunning = false;
  }
}

export function initAuth() {
  bindAuthUI();
  // initAuth est appelé deux fois (app.js + chargement du module) : une seule inscription.
  if (_verifyWatchBound) return;
  _verifyWatchBound = true;
  // Traite un éventuel retour de connexion Google par redirection (une seule fois).
  handleGoogleRedirectResult();
  onAuthStateChanged(auth, syncEmailVerifyBanner);
  // Retour sur l'onglet, sur la fenêtre (lien ouvert dans une autre fenêtre restée
  // visible) ou retour du réseau (jeton à retenter). Garde de concurrence incluse.
  document.addEventListener('visibilitychange', _recheckVerified);
  window.addEventListener('focus', _recheckVerified);
  window.addEventListener('online', _recheckVerified);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initAuth, { once: true });
} else {
  initAuth();
}
