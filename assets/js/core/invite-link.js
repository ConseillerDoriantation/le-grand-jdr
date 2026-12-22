// ══════════════════════════════════════════════
// INVITE LINK — invitation d'un joueur par lien
//   …/#rejoindre/<aventure>/<jeton>
// Le jeton vit dans le hash : il ne part ni au serveur du site, ni dans le référent.
// Lu au démarrage, retiré de l'adresse, puis gardé le temps de l'onglet : il survit
// à la création de compte et à la connexion. Le contrôle réel est dans les règles
// Firestore (isInviteLinkJoin) : jeton exact et date non dépassée.
// ══════════════════════════════════════════════

const KEY = 'jdr-invite-link';
export const INVITE_LINK_DAYS = 7;

export function parseInviteHash(hash = '') {
  const match = /^#\/?rejoindre\/([\w-]{1,80})\/([a-f0-9]{32})$/.exec(String(hash));
  return match ? { adventureId: match[1], token: match[2] } : null;
}

export function inviteLinkUrl(adventureId, token, base = document.baseURI) {
  const url = new URL(base);
  url.search = '';
  url.hash = `rejoindre/${adventureId}/${token}`;
  return url.href;
}

/** 128 bits aléatoires : impossible à deviner. */
export function newInviteToken() {
  return [...crypto.getRandomValues(new Uint8Array(16))].map(n => n.toString(16).padStart(2, '0')).join('');
}

/** Lien encore utilisable (`expiresAt` : Timestamp Firestore). */
export function activeInviteLink(adventure, now = Date.now()) {
  const link = adventure?.inviteLink;
  const until = link?.expiresAt?.toMillis?.() ?? 0;
  return link?.token && until > now ? { token: link.token, until } : null;
}

export function captureInviteLink() {
  const link = parseInviteHash(location.hash);
  if (!link) return false;
  try { sessionStorage.setItem(KEY, JSON.stringify(link)); }
  catch { /* stockage refusé : le lien reste dans l'adresse, relu au rechargement */ return false; }
  history.replaceState(null, '', location.pathname + location.search);
  return true;
}

export function pendingInviteLink() {
  const fromUrl = parseInviteHash(location.hash);
  if (fromUrl) return fromUrl;
  try {
    const link = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    return link?.adventureId && link?.token ? link : null;
  } catch { return null; /* stockage refusé ou contenu abîmé : pas d'invitation */ }
}

export function clearInviteLink() {
  try { sessionStorage.removeItem(KEY); } catch { /* stockage refusé : rien à effacer */ }
  if (parseInviteHash(location.hash)) history.replaceState(null, '', location.pathname + location.search);
}

// Au chargement du module, donc avant le premier écran.
if (typeof location !== 'undefined') {
  captureInviteLink();
  // Lien ouvert dans un onglet où l'app tourne déjà : on repart du démarrage.
  window.addEventListener('hashchange', () => { if (captureInviteLink()) location.reload(); });
}
