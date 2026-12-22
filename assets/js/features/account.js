// ══════════════════════════════════════════════════════════════════════════════
// ACCOUNT.JS — Gestion du compte joueur
// ✓ Modifier pseudo, email, mot de passe
// ✓ Supprimer le compte : vend tous les items boutique → restitue le stock,
//   supprime tous les personnages, puis supprime le compte Firebase
// ══════════════════════════════════════════════════════════════════════════════
import { auth } from '../config/firebase.js';

import {
  updatePassword, deleteUser, verifyBeforeUpdateEmail,
  EmailAuthProvider, GoogleAuthProvider,
  reauthenticateWithCredential, reauthenticateWithPopup,
  linkWithCredential, linkWithPopup,
} from 'firebase/auth';   // résolu par l'import map de index.html

import {
  deleteFromCol,
  updateInCol,
  getCachedCollection,
  getDocDataSilent,
  saveDoc,
  loadCharsForAdventure,
  loadAdventureCollection,
  updateInAdventureCol,
  deleteAdventureCharactersAndQuestLinks,
} from '../data/firestore.js';

import { openModal, closeModal, promptModal } from '../shared/modal.js';
import { listGithubFolder, GH_IMAGE_EXTS, prettyNameFromFile, fileKey } from '../shared/github-folder.js';
import { showNotif, notifySaveError } from '../shared/notifications.js';
import { refreshSidebarProfile }  from '../core/layout.js';
import { avatarSrcOf, resolveAvatarUrl } from '../shared/avatar.js';
import { loadCharacterPortraits } from '../shared/character-portraits.js';
import { attachPanZoomCrop } from '../shared/image-crop.js';
import { compressDataUrl, readImageFileAsDataUrl } from '../shared/image-upload.js';
import { persistAccountAvatar } from '../shared/account-avatar.js';
import { STATE, setAdventure, setProfile }     from '../core/state.js';
import PAGES                     from './pages.js';
import { registerActions }        from '../core/actions.js';
import { _esc, eyeIcon, foldText } from '../shared/html.js';
import { emptyStateHtml }        from '../shared/list-renderer.js';
import { hasPremiumAccess, planLabel, PREMIUM_LIMITS } from '../shared/premium.js';
import { deleteAdventure, removeSelfFromAdventure } from '../core/adventure.js';
import { getRouteSub, setRouteSub } from '../shared/route.js';

// ══════════════════════════════════════════════════════════════════════════════
// HELPERS
// ══════════════════════════════════════════════════════════════════════════════

/** Réauthentifie l'utilisateur — requis par Firebase avant opérations sensibles */
async function _reauth(password) {
  const user = auth.currentUser;
  if (!user) throw new Error('Non connecté.');
  const cred = EmailAuthProvider.credential(user.email, password);
  await reauthenticateWithCredential(user, cred);
}

async function _liquidateAdventureInventory(adventureId, inventaire = [], shopDocs = null) {
  const shopItems = inventaire.filter(i => i.source === 'boutique' && i.itemId);
  if (!shopItems.length) return 0;
  const docs = shopDocs || await loadAdventureCollection(adventureId, 'shop');
  const shopMap = Object.fromEntries(docs.map(item => [item.id, item]));
  const restockByItem = new Map();
  let totalOr = 0;
  shopItems.forEach(item => {
    totalOr += parseFloat(item.prixVente) || Math.round((parseFloat(item.prixAchat) || 0) * .6);
    const current = shopMap[item.itemId]?.dispo;
    if (current !== undefined && current !== '' && Number(current) >= 0) {
      restockByItem.set(item.itemId, (restockByItem.get(item.itemId) || 0) + 1);
    }
  });
  await Promise.all([...restockByItem].map(([itemId, count]) =>
    updateInAdventureCol(adventureId, 'shop', itemId, {
      dispo: Number(shopMap[itemId].dispo) + count,
    })
  ));
  return totalOr;
}

async function _loadAllOwnCharacters(uid, { strict = false } = {}) {
  const adventures = (STATE.adventures || []).filter(a => a?.id);
  // Le sélecteur peut utiliser la session en cours. Les modifications du
  // pseudo et la suppression du compte gardent leur lecture stricte.
  const cached = !strict && STATE.adventure?.id ? getCachedCollection('characters') : null;
  const groups = await Promise.all(adventures.map(async adventure => ({
    adventure,
    characters: cached && adventure.id === STATE.adventure.id
      ? cached.filter(c => c.uid === uid)
      : await loadCharsForAdventure(adventure.id, uid, { throwOnError: strict }),
  })));
  return groups;
}

async function _purgeCharactersFromAdventure(adventureId, chars = []) {
  if (!chars.length) return { nbPersos: 0, totalOr: 0 };
  const combinedInventory = chars.flatMap(c => c.inventaire || []);
  const needsShop = combinedInventory.some(i => i.source === 'boutique' && i.itemId);
  const shopDocs = needsShop ? await loadAdventureCollection(adventureId, 'shop') : [];
  const totalOr = await _liquidateAdventureInventory(adventureId, combinedInventory, shopDocs);
  await deleteAdventureCharactersAndQuestLinks(adventureId, chars.map(character => character.id));
  if (STATE.adventure?.id === adventureId) {
    const ids = new Set(chars.map(c => c.id));
    STATE.characters = (STATE.characters || []).filter(c => !ids.has(c.id));
  }
  return { nbPersos: chars.length, totalOr };
}

// ══════════════════════════════════════════════════════════════════════════════
async function _syncCurrentMemberProfiles(patch = {}) {
  const uid = STATE.user?.uid || auth.currentUser?.uid;
  if (!uid || !patch || !Object.keys(patch).length) return;

  const adventures = Array.isArray(STATE.adventures) ? STATE.adventures : [];
  await Promise.all(adventures.map(async (a) => {
    const inAdv = a?.accessList?.includes(uid) || a?.admins?.includes(uid);
    if (!a?.id || !inAdv) return;
    const update = {};
    Object.entries(patch).forEach(([key, value]) => {
      update[`memberProfiles.${uid}.${key}`] = value || '';
    });
    try {
      await updateInCol('adventures', a.id, update);
      const memberProfiles = {
        ...(a.memberProfiles || {}),
        [uid]: { ...(a.memberProfiles?.[uid] || {}), ...patch },
      };
      a.memberProfiles = memberProfiles;
      if (STATE.adventure?.id === a.id) {
        setAdventure({ ...STATE.adventure, memberProfiles });
      }
    } catch (e) {
      console.warn('[account] sync memberProfile ignored:', a.id, e?.code || e);
    }
  }));
}
const _accountUi = {
  open: null,
  plan: false,
  danger: false,
  googleReauthed: false,
  deleting: false,
  characterGroups: null,
  profileAvatar: null,
};
const _ACCOUNT_SECTIONS = ['profile', 'connection', 'plan', 'danger'];
const _ai = name => `<svg class="ac-ico" aria-hidden="true"><use href="./assets/img/icons.svg#icon-${name}"/></svg>`;
const _hasProvider = (user, id) => user.providerData?.some(p => p.providerId === id);
const _passwordField = (id, placeholder, autocomplete, { reveal = true } = {}) => {
  const input = `<input class="ac-inp" id="${id}" type="password" placeholder="${placeholder}" autocomplete="${autocomplete}" maxlength="128" data-input="validateAccountForm">`;
  if (!reveal) return input;
  return `<div class="ac-pw">${input}<button type="button" class="ac-icon-btn" data-action="toggleAccountPassword" data-target="${id}" aria-label="Afficher le mot de passe" aria-pressed="false">${eyeIcon()}</button></div>`;
};
const _formatStorage = mb => mb >= 1024 ? `${mb / 1024} Go` : `${mb} Mo`;
const _pendingEmailKey = uid => `grimorium.pendingEmail.${uid}`;

function _pendingEmail(user) {
  try {
    const key = _pendingEmailKey(user.uid);
    const pending = localStorage.getItem(key) || '';
    if (pending && user.email?.toLowerCase() === pending.toLowerCase()) {
      localStorage.removeItem(key);
      return '';
    }
    return pending;
  } catch { return ''; /* stockage local indisponible */ }
}

function _maskedEmail(email) {
  const at = email.lastIndexOf('@');
  return at > 0 ? `${email[0]}••••••${email.slice(at)}` : '••••••';
}

function _formEnd(id, label) {
  return `<p class="ac-err" id="acc-${id}-error" role="alert" hidden></p>
    <div class="ac-form-actions">
      <button type="button" class="ac-btn ghost" data-action="closeAccountEditor">Annuler</button>
      <button type="button" class="ac-btn primary" id="acc-${id}-save" data-action="saveAccount${id[0].toUpperCase()+id.slice(1)}" disabled>${label}</button>
    </div>`;
}

function _profileSection(profile) {
  const pseudo = profile.pseudo || 'Aventurier';
  const src = _esc(avatarSrcOf(profile));
  const role = STATE.isAdmin ? 'Maître de jeu' : 'Joueur';
  const context = [role, STATE.adventure?.nom].filter(Boolean).join(' · ');
  const editing = _accountUi.open === 'pseudo';
  const portrait = `<button type="button" class="ac-portrait" data-action="openAvatarPicker" aria-label="Changer d’avatar" title="Changer d’avatar" aria-haspopup="dialog">
      <img src="${src}" alt="" draggable="false"><span>${_ai('camera')}</span>
    </button>`;
  if (editing) return `<div class="ac-identity ac-edit-profile">
    ${portrait}
    <div class="ac-form">
      <label class="ac-f"><span>Pseudo <i id="acc-pseudo-count">${pseudo.length}/30</i></span>
        <input class="ac-inp" id="acc-pseudo" value="${_esc(pseudo)}" maxlength="30" autocomplete="nickname" data-input="validateAccountForm">
      </label>
      <div class="ac-preview"><img src="${src}" alt="">
        <span><b id="acc-pseudo-preview">${_esc(pseudo)}</b><small>Prêt pour la séance de ce soir.</small></span><em>Aperçu du chat</em>
      </div>
      <p class="ac-note">Ton profil est commun à toutes tes aventures. Les noms et les portraits de tes personnages ne changent pas.</p>
      ${_formEnd('pseudo', 'Enregistrer')}
    </div>
  </div>`;
  return `<div class="ac-identity">
    ${portrait}
    <div class="ac-identity-text">
      <div class="ac-name"><h2>${_esc(pseudo)}</h2>
        <button type="button" class="ac-icon-btn" data-action="openAccountEditor" data-editor="pseudo" aria-label="Modifier le pseudo">${_ai('pencil')}</button>
      </div>
      <p>${_esc(context)}</p>
    </div>
    <p class="ac-public">${_ai('users')}Ton pseudo et ton avatar sont visibles par les autres joueurs.</p>
  </div>`;
}

function _emailEditor() {
  return `<div class="ac-form">
    <label class="ac-f"><span>Nouvelle adresse e-mail</span>
      <input class="ac-inp" id="acc-new-email" type="email" inputmode="email" autocomplete="email" maxlength="254" data-input="validateAccountForm">
    </label>
    <label class="ac-f"><span>Mot de passe actuel</span>${_passwordField('acc-email-password', '', 'current-password', { reveal: false })}</label>
    <p class="ac-note">Le changement prendra effet après confirmation du lien envoyé à la nouvelle adresse.</p>
    ${_formEnd('email', 'Envoyer le lien')}
  </div>`;
}

function _passwordEditor(hasPassword, email) {
  const identity = hasPassword
    ? `<label class="ac-f"><span>Mot de passe actuel</span>${_passwordField('acc-old-password', '', 'current-password', { reveal: false })}</label>`
    : email ? `<p class="ac-note">Tu pourras te connecter avec ${_esc(_maskedEmail(email))} ou avec Google, sur le même compte.</p>`
      : '<label class="ac-f"><span>Adresse e-mail</span><input class="ac-inp" id="acc-link-email" type="email" autocomplete="email" data-input="validateAccountForm"></label>';
  return `<div class="ac-form">
    ${identity}
    <label class="ac-f"><span>Nouveau mot de passe</span>${_passwordField('acc-new-password', '', 'new-password')}</label>
    <label class="ac-f"><span>Confirme ton mot de passe</span>${_passwordField('acc-confirm-password', '', 'new-password')}</label>
    <ul class="ac-checks">
      <li id="acc-check-length">${_ai('check')}6 caractères minimum</li>
      <li id="acc-check-match">${_ai('check')}Les deux saisies correspondent</li>
      ${hasPassword ? `<li id="acc-check-different">${_ai('check')}Différent du mot de passe actuel</li>` : ''}
    </ul>
    ${_formEnd('password', hasPassword ? 'Mettre à jour' : 'Ajouter le mot de passe')}
  </div>`;
}

function _connectionSection(user) {
  const email = user.email || STATE.profile?.email || '';
  const pending = _pendingEmail(user);
  const hasPassword = _hasProvider(user, 'password');
  const hasGoogle = _hasProvider(user, 'google.com');
  const emailOpen = _accountUi.open === 'email';
  const passwordOpen = _accountUi.open === 'password' || _accountUi.open === 'link-password';
  return `<div class="ac-topic">${_ai('lock')}<div><h2>Connexion et sécurité</h2><p>Ces informations sont privées.</p></div></div>
    <div class="ac-settings">
      <div class="ac-row">
        ${_ai('mail')}
        <div class="ac-value"><h3>Adresse e-mail</h3>
          <span id="acc-address">${email ? _esc(_maskedEmail(email)) : 'Non renseignée'}</span>
          ${hasGoogle && !hasPassword ? '<small class="ac-provider">Gérée par Google</small>' : ''}
          ${pending ? `<small>Confirmation envoyée à <span id="acc-pending">${_esc(_maskedEmail(pending))}</span></small>` : ''}
        </div>
        <div class="ac-row-actions">
          ${email || pending ? `<button type="button" class="ac-icon-btn" data-action="toggleAccountEmail" aria-label="Afficher l’adresse e-mail" aria-pressed="false">${eyeIcon()}</button>` : ''}
          ${hasPassword && !emailOpen ? '<button type="button" class="ac-link" data-action="openAccountEditor" data-editor="email" aria-label="Modifier l’adresse e-mail">Modifier</button>' : ''}
        </div>
        ${emailOpen ? _emailEditor() : ''}
      </div>
      <div class="ac-row">
        ${_ai('lock')}
        <div class="ac-value"><h3>Mot de passe</h3>
          ${hasPassword ? '<span aria-label="Mot de passe défini" class="ac-dots">••••••••••</span>' : '<span>Non défini</span>'}
        </div>
        ${passwordOpen ? _passwordEditor(hasPassword, email)
          : hasPassword ? '<button type="button" class="ac-link" data-action="openAccountEditor" data-editor="password" aria-label="Modifier le mot de passe">Modifier</button>'
            : '<button type="button" class="ac-link" data-action="openAccountEditor" data-editor="link-password" aria-label="Ajouter un mot de passe">Ajouter</button>'}
      </div>
      <div class="ac-row">
        ${_ai('google')}
        <div class="ac-value"><h3>Google</h3>
          ${hasGoogle ? `<span class="ac-connected">${_ai('circle-check')}Associé</span>` : '<span>Non associé</span>'}
        </div>
        ${hasGoogle ? '' : '<button type="button" class="ac-link" data-action="linkAccountGoogle">Associer Google</button>'}
      </div>
      <div class="ac-row">
        ${_ai('id')}
        <div class="ac-value"><h3>Identifiant du compte</h3><span>Pour le support ou le MJ</span></div>
        <button type="button" class="ac-link" data-action="copyAccountUid" aria-label="Copier l’identifiant du compte">${_ai('copy')}Copier</button>
      </div>
    </div>`;
}

function _planSection(profile) {
  const premium = hasPremiumAccess(profile);
  const limits = premium ? PREMIUM_LIMITS.premium : PREMIUM_LIMITS.free;
  const label = planLabel(profile);
  const pages = ['Boutique', 'Collection', 'Hauts-Faits', 'Carte', 'Guide', 'Joueurs', 'Bastion', 'Recettes', 'Statistiques'];
  const heading = (name) => `<th scope="col" ${name === label ? 'class="ac-current"' : ''}>${name}${name === label ? '<small>Ton offre</small>' : ''}</th>`;
  const storageRow = (name, field) => `<tr><th scope="row">${name}</th>
      <td>${_formatStorage(PREMIUM_LIMITS.free[field])}</td><td>${_formatStorage(PREMIUM_LIMITS.premium[field])}</td></tr>`;
  return `<div class="ac-topic">${_ai('layers')}<h2>Abonnement</h2></div>
    <div class="ac-summary">
      <div class="ac-value"><h3>${_esc(label)}</h3>
        <span>${_formatStorage(limits.imageStorageMb)} d’images · ${_formatStorage(limits.musicStorageMb)} de musique</span>
      </div>
      <button type="button" class="ac-link" data-action="toggleAccountPlan" data-nav-page="account" data-nav-sub="plan" aria-controls="acc-offers" aria-expanded="false">
        Voir les offres ${_ai('arrow-right')}
      </button>
    </div>
    <div id="acc-offers" hidden>
      <table class="ac-comparison" aria-label="Comparatif des offres">
        <thead><tr><th scope="col">Inclus</th>${heading('Gratuit')}${heading('Premium')}</tr></thead>
        <tbody>
          <tr><th scope="row">Aventures comme MJ</th><td>Illimitées</td><td>Illimitées</td></tr>
          ${storageRow('Images', 'imageStorageMb')}
          ${storageRow('Musique', 'musicStorageMb')}
          <tr><th scope="row">Pages bonus</th><td>Non</td><td>Toutes</td></tr>
          <tr><th scope="row">VTT avancé</th><td>Non</td><td>Oui</td></tr>
        </tbody>
      </table>
      <p class="ac-note"><b>Pages bonus :</b> ${pages.join(', ')}.</p>
      <p class="ac-note">${STATE.isSuperAdmin ? 'Ton statut de super-admin inclut Premium.' : premium ? 'Ton accès Premium a été activé.' : 'Pour passer à Premium, contacte un super-admin.'}</p>
    </div>`;
}

function _dangerSection(user) {
  const groups = _accountUi.characterGroups;
  const charCount = groups?.reduce((sum, g) => sum + g.characters.length, 0) || 0;
  const owned = (STATE.adventures || []).filter(a => a.createdBy === user.uid);
  const transfers = owned.filter(a => _adventureSuccessor(a, user.uid)).length;
  const deleted = owned.length - transfers;
  const hasPassword = _hasProvider(user, 'password');
  const hasGoogle = _hasProvider(user, 'google.com');
  return `<button type="button" class="ac-danger-toggle" data-action="${_accountUi.danger ? 'closeAccountDanger' : 'openAccountDanger'}"
      aria-expanded="${_accountUi.danger}" aria-controls="acc-danger-form">
      ${_ai('trash')}Supprimer mon compte${_ai('chevron-right')}
    </button>
    <div id="acc-danger-form" ${_accountUi.danger ? '' : 'hidden'}>
      ${!_accountUi.danger ? '' : !groups ? '<p class="ac-note" role="status">Vérification des personnages et aventures concernés…</p>' : `
      <h3>Cette suppression est définitive.</h3>
      <ul class="ac-consequences">
        <li>Personnages supprimés avec leurs fiches et inventaires : <b>${charCount}</b></li>
        <li>Aventures transférées au prochain membre : <b>${transfers}</b></li>
        <li>Aventures sans autre membre supprimées : <b>${deleted}</b></li>
        <li>Les objets achetés sont remis en stock dans les aventures conservées.</li>
      </ul>
      ${hasGoogle ? `<button type="button" class="ac-btn ghost" data-action="reauthAccountGoogle">${_ai('google')}Confirmer avec Google</button>` : ''}
      ${hasPassword ? `<label class="ac-f"><span>${hasGoogle ? 'Ou confirme avec ton mot de passe' : 'Mot de passe actuel'}</span>${_passwordField('acc-delete-password', '', 'current-password', { reveal: false })}</label>` : ''}
      <label class="ac-f"><span>Tape SUPPRIMER pour confirmer</span><input class="ac-inp" id="acc-delete-confirm" autocomplete="off" spellcheck="false" data-input="validateAccountForm"></label>
      <p class="ac-err" id="acc-delete-error" role="alert" hidden></p>
      <div class="ac-form-actions"><button type="button" class="ac-btn ghost" data-action="closeAccountDanger">Annuler</button>
        <button type="button" class="ac-btn danger" id="acc-delete-button" data-action="confirmDeleteAccount" disabled>Supprimer définitivement</button>
      </div>`}
    </div>`;
}

function renderAccount() {
  const content = document.getElementById('main-content');
  const user = auth.currentUser;
  const profile = STATE.profile || {};
  if (!user) { content.innerHTML = emptyStateHtml('', 'Non connecté.'); return; }
  const route = getRouteSub('account');
  content.innerHTML = `<div class="ac-page">
    <section id="account-profile">
      <header class="ac-header"><h1>Mon compte</h1>
        <button type="button" class="ac-logout" data-action="logout">${_ai('logout')}Se déconnecter</button>
      </header>
      <div id="acc-profile-body">${_profileSection(profile)}</div>
    </section>
    <section id="account-connection" class="ac-section">${_connectionSection(user)}</section>
    <section id="account-plan" class="ac-section">${_planSection(profile)}</section>
    <section id="account-danger">${_dangerSection(user)}</section>
  </div>`;
  _bindAvatarFiles(content.querySelector('.ac-portrait'), openAvatarPicker);
  if (!_ACCOUNT_SECTIONS.includes(route)) setRouteSub('account', 'profile', { replace: true });
  else if (route !== 'profile') requestAnimationFrame(() => goAccountSection(route, { syncRoute: false, behavior: 'auto' }));
}

function _adventureSuccessor(adventure, uid) {
  const admins = (adventure.admins || []).filter(id => id && id !== uid);
  if (admins.length) return admins[0];
  return [...(adventure.players || []), ...(adventure.accessList || [])].find(id => id && id !== uid) || null;
}
// AVATAR — catalogue d'avatars GLOBAL à l'app + portraits des persos du joueur
// ══════════════════════════════════════════════════════════════════════════════
// Catalogue : app_config/profileIcons (GLOBAL à l'app → partagé par toutes les
// aventures, lecture tout membre connecté, écriture admin). Choix du joueur :
// users/{uid}.avatarIcon (doc global). ⚠️ nécessite (cf. docs/firestore-rules.md) :
//  - la clé `avatarIcon` autorisée dans la règle isUserSelfUpdate ;
//  - une règle lecture/écriture sur la collection globale `app_config`.
const PROFILE_ICONS_DOC = 'profileIcons';
let _iconCatalog = null; // cache session

async function _loadIconCatalog(force = false) {
  if (_iconCatalog && !force) return _iconCatalog;
  const doc = await getDocDataSilent('app_config', PROFILE_ICONS_DOC);
  _iconCatalog = Array.isArray(doc?.icons) ? doc.icons.filter(i => i && i.url) : [];
  return _iconCatalog;
}

// Portrait d'un personnage (mêmes champs que _live côté VTT).
const _charPortrait = (c) => c?.photoURL || c?.photo || c?.avatar || c?.imageUrl || '';

// Seule la galerie de l’aventure active peut être lue via loadCharacterPortraits.
// Pour les autres, la fiche du joueur fournit déjà le portrait principal.
async function _accountPortraits({ adventure, characters }) {
  const local = adventure.id === STATE.adventure?.id;
  const rows = await Promise.all(characters.map(async c => {
    const gallery = local && c.id ? await loadCharacterPortraits(c.id).catch(() => []) : [];
    const images = new Set([_charPortrait(c), ...gallery.map(p => p.photo)].filter(Boolean));
    return [...images].map(url => ({ url, label: c.nom || 'Personnage' }));
  }));
  return rows.flat();
}

function _selectedAvatar() {
  return _accountUi.profileAvatar ?? STATE.profile?.avatarIcon ?? '';
}

let _avatarPicker = null;
const _avatarFormats = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'];
const _avatarActive = picker => picker === _avatarPicker && picker?.dialog.isConnected && picker.uid === auth.currentUser?.uid;

function _avatarHtml() {
  const src = avatarSrcOf({ avatarIcon: _selectedAvatar() });
  const editing = _accountUi.open === 'pseudo';
  return `<div class="ac-avatar-modal">
    <header>
      <h2 id="account-avatar-title">Choisir un avatar</h2>
      <button type="button" class="ac-icon-btn" data-action="closeAvatarPicker" aria-label="Fermer">${_ai('x')}</button>
    </header>
    <input type="file" id="acc-avatar-file" hidden accept="${_avatarFormats.join(',')}">
    <div class="ac-avatar-chooser">
      <div class="ac-avatar-current">
        <figure>
          <button type="button" class="ac-avatar-reframe" data-action="cropAccountAvatar" title="Recadrer l’image" aria-label="Recadrer l’image"${_selectedAvatar() ? '' : ' disabled'}>
            <img class="ac-avatar-preview" alt="" src="${_esc(src)}" draggable="false">${_ai('crop')}
          </button>
          <figcaption role="status">Avatar actuel</figcaption>
        </figure>
        <div class="ac-avatar-import">
          <button type="button" class="ac-btn ghost" data-action="importAccountAvatar">${_ai('camera')}Importer une image</button>
          <p class="ac-note">Glisse ou colle une image ici.</p>
          <button type="button" class="ac-reset-avatar" data-action="resetAccountAvatar"${_selectedAvatar() ? '' : ' hidden'}>Rétablir par défaut</button>
        </div>
      </div>
      <div class="ac-avatar-browser">
        <div class="ac-avatar-tabs" role="group" aria-label="Source des portraits">
          <button type="button" data-action="setAvatarTab" data-tab="app">Avatars de l’app</button>
          <button type="button" data-action="setAvatarTab" data-tab="characters">Mes personnages</button>
        </div>
        <label class="ac-avatar-search">${_ai('search')}
          <input type="search" class="ac-inp" data-input="filterAccountAvatars" placeholder="Rechercher un avatar" aria-label="Rechercher un avatar" autocomplete="off">
        </label>
        <div class="ac-avatar-body"></div>
      </div>
    </div>
    <div class="ac-avatar-crop" hidden>
      <div id="acc-crop-zone" tabindex="0" role="group" aria-label="Déplacer la photo avec les flèches">
        <img id="acc-crop-img" alt="" draggable="false" crossorigin="anonymous">
      </div>
      <div class="ac-avatar-tools">
        <p>Déplace l’image pour ajuster le cadrage.</p>
        <label for="acc-crop-zoom">Zoom <output id="acc-crop-value" for="acc-crop-zoom">100 %</output></label>
        <input type="range" id="acc-crop-zoom" step="0.001" min="0.1" max="4">
        <div>
          <button type="button" class="ac-btn ghost" data-action="centerAccountAvatar">${_ai('refresh')}Recentrer</button>
          <button type="button" class="ac-link" data-action="importAccountAvatar">Changer d’image</button>
        </div>
      </div>
    </div>
    <p class="ac-err" id="acc-avatar-error" role="alert" hidden></p>
    <footer>
      ${STATE.isSuperAdmin ? `<button type="button" class="ac-icon-btn" title="Gérer le catalogue" aria-label="Gérer le catalogue" data-action="openAvatarManagerFromPicker">${_ai('cog')}</button>` : ''}
      <button type="button" class="ac-btn ghost" data-action="backToAvatarPicker">Annuler</button>
      <button type="button" class="ac-btn primary" data-action="applyAccountAvatar" disabled>${editing ? 'Appliquer au profil' : 'Utiliser cet avatar'}</button>
    </footer>
  </div>`;
}

// Limiter le dépôt et le collage à la zone du portrait ou au sélecteur ouvert.
function _bindAvatarFiles(root, onFile) {
  root.addEventListener('dragover', event => {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    root.classList.add('is-dragging');
  });
  root.addEventListener('dragleave', event => {
    if (!root.contains(event.relatedTarget)) root.classList.remove('is-dragging');
  });
  root.addEventListener('drop', event => {
    event.preventDefault();
    root.classList.remove('is-dragging');
    const file = event.dataTransfer?.files[0];
    if (file) onFile(file);
  });
  root.addEventListener('paste', event => {
    const file = event.clipboardData?.files[0];
    if (!file) return;
    event.preventDefault();
    onFile(file);
  });
}

function openAvatarPicker(file) {
  const uid = auth.currentUser?.uid;
  if (!uid || _accountUi.deleting || _avatarPicker) return;
  if (_accountUi.danger) closeAccountDanger();
  const dialog = document.createElement('dialog');
  dialog.className = 'ac-avatar-overlay';
  dialog.setAttribute('aria-labelledby', 'account-avatar-title');
  dialog.innerHTML = _avatarHtml();
  const picker = _avatarPicker = {
    uid, dialog, choice: _selectedAvatar(), choices: [], tab: null, crop: null, busy: false,
    apply: dialog.querySelector('[data-action="applyAccountAvatar"]'),
  };
  document.body.append(dialog);
  dialog.addEventListener('click', event => { if (event.target === dialog) closeAvatarPicker(); });
  dialog.addEventListener('cancel', event => { event.preventDefault(); closeAvatarPicker(); });
  _bindAvatarFiles(dialog, image => _importAvatar(picker, image));
  dialog.querySelector('#acc-avatar-file').addEventListener('change', event => {
    const selected = event.target.files[0];
    event.target.value = '';
    if (selected) _importAvatar(picker, selected);
  });
  dialog.querySelector('#acc-crop-zone').addEventListener('keydown', _adjustCrop);
  dialog.showModal();
  if (file) return _importAvatar(picker, file);
  return setAvatarTab('app');
}

async function setAvatarTab(tab) {
  const picker = _avatarPicker;
  if (!picker || picker.busy || picker.tab === tab) return;
  const { dialog, uid } = picker;
  const body = dialog.querySelector('.ac-avatar-body');
  const search = dialog.querySelector('input[type="search"]');
  picker.tab = tab;
  search.value = '';
  search.placeholder = tab === 'app' ? 'Rechercher un avatar' : 'Rechercher un personnage';
  search.setAttribute('aria-label', search.placeholder);
  body.innerHTML = '<p class="ac-note" role="status">Chargement des avatars…</p>';
  dialog.querySelectorAll('[data-tab]').forEach(btn => btn.setAttribute('aria-pressed', String(btn.dataset.tab === tab)));
  let choices;
  if (tab === 'app') {
    const catalog = await _loadIconCatalog();
    choices = catalog.map(icon => ({ url: icon.url, label: icon.label || 'Avatar' }));
  } else {
    const groups = _accountUi.characterGroups || await _loadAllOwnCharacters(uid);
    if (!_avatarActive(picker) || picker.tab !== tab) return;
    _accountUi.characterGroups = groups;
    choices = (await Promise.all(groups.map(_accountPortraits))).flat();
  }
  if (!_avatarActive(picker) || picker.tab !== tab) return;
  // Le portrait initial reste en tête : pas de défilement forcé à l’ouverture,
  // ni de réorganisation de la grille lorsqu’on essaie plusieurs images.
  const current = choices.findIndex(choice => choice.url === _selectedAvatar());
  if (current > 0) choices.unshift(...choices.splice(current, 1));
  picker.choices = choices;
  search.disabled = !choices.length;
  body.innerHTML = `<div class="ac-avatar-grid">${choices.map((choice, idx) =>
    `<button type="button" class="ac-avatar-option" data-action="selectAccountAvatar" data-idx="${idx}" aria-pressed="${choice.url === picker.choice}" title="${_esc(choice.label)}">
      <span><img src="${_esc(avatarSrcOf({ avatarIcon: choice.url }))}" alt="" loading="lazy" draggable="false">${_ai('check')}</span>
      <small>${_esc(choice.label)}</small>
    </button>`).join('')}</div>
    <p class="ac-note" role="status">${choices.length ? 'Aucun résultat pour cette recherche.' :
      tab === 'app' ? 'Aucun avatar dans le catalogue.' : 'Tes personnages n’ont pas encore de portrait.'}</p>`;
  filterAccountAvatars(search);
}

function filterAccountAvatars(input) {
  const body = input.closest('dialog').querySelector('.ac-avatar-body');
  const grid = body.querySelector('.ac-avatar-grid');
  if (!grid) return;
  const query = foldText(input.value.trim());
  let matches = 0;
  for (const button of grid.children) {
    button.hidden = !foldText(button.title).includes(query);
    if (!button.hidden) matches++;
  }
  body.querySelector('[role="status"]').hidden = matches > 0;
  body.scrollTop = 0;
}

function selectAccountAvatar(button) {
  const picker = _avatarPicker;
  if (!picker || picker.busy || picker.crop) return;
  const { dialog, choices } = picker;
  const url = button ? choices[button.dataset.idx]?.url : (picker.choice ? '' : _selectedAvatar());
  if (url == null) return;
  picker.choice = url;
  dialog.querySelectorAll('.ac-avatar-option').forEach(el => {
    const active = button ? el === button : choices[el.dataset.idx]?.url === url;
    el.setAttribute('aria-pressed', String(active));
  });
  dialog.querySelector('.ac-avatar-preview').src = avatarSrcOf({ avatarIcon: url });
  dialog.querySelector('.ac-avatar-reframe').disabled = !url;
  dialog.querySelector('figcaption').textContent = url === _selectedAvatar() ? 'Avatar actuel' : url ? 'Nouvel avatar' : 'Par défaut';
  const reset = dialog.querySelector('.ac-reset-avatar');
  reset.hidden = !url && !_selectedAvatar();
  reset.textContent = url ? 'Rétablir par défaut' : 'Reprendre l’actuel';
  picker.apply.disabled = url === _selectedAvatar();
  _setAccountError('acc-avatar-error');
}

function _showCrop(picker, active) {
  const { dialog, apply } = picker;
  dialog.querySelector('.ac-avatar-chooser').hidden = active;
  dialog.querySelector('.ac-avatar-crop').hidden = !active;
  dialog.querySelector('h2').textContent = active ? 'Cadrer l’avatar' : 'Choisir un avatar';
  const manage = dialog.querySelector('[data-action="openAvatarManagerFromPicker"]');
  if (manage) manage.hidden = active;
  dialog.querySelector('footer .ghost').textContent = active ? 'Retour' : 'Annuler';
  apply.disabled = active || picker.choice === _selectedAvatar();
  _setAccountError('acc-avatar-error');
}

function backToAvatarPicker() {
  const picker = _avatarPicker;
  if (!picker) return;
  if (!picker.crop) return closeAvatarPicker();
  _releaseCrop(picker);
  _showCrop(picker, false);
  picker.dialog.querySelector(picker.reframing ? '.ac-avatar-reframe' : '.ac-avatar-import button').focus({ preventScroll: true });
  if (!picker.tab) return setAvatarTab('app');
}

function _adjustCrop(event) {
  const crop = _avatarPicker?.crop;
  const params = crop?.getCropParams();
  if (!params || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
  event.preventDefault();
  const step = event.shiftKey ? .1 : .02;
  if (event.key === 'ArrowUp') params.offY -= step;
  if (event.key === 'ArrowDown') params.offY += step;
  if (event.key === 'ArrowLeft') params.offX -= step;
  if (event.key === 'ArrowRight') params.offX += step;
  crop.setCropParams(params);
}

function _releaseCrop(picker) {
  picker.resize?.disconnect();
  picker.resize = null;
  picker.crop?.destroy();
  picker.crop = null;
  picker.dialog.querySelector('#acc-crop-img').removeAttribute('src');
}

function _mountCrop(picker, dataUrl, reframing = false) {
  picker.reframing = reframing;
  const { dialog, apply } = picker;
  const zone = dialog.querySelector('#acc-crop-zone');
  const zoom = dialog.querySelector('#acc-crop-zoom');
  const readout = dialog.querySelector('#acc-crop-value');
  const updateZoom = () => {
    const value = Math.round(picker.crop.getZoomRatio() * 100) + ' %';
    readout.textContent = value;
    zoom.setAttribute('aria-valuetext', value);
  };
  _releaseCrop(picker);
  _showCrop(picker, true);
  let size = 0;
  // Les paramètres sont relatifs au cadre : conserver le cadrage en pivotant le mobile.
  const fit = () => {
    if (!zone.clientWidth || size === zone.clientWidth || !_avatarActive(picker)) return;
    const params = picker.crop?.getCropParams();
    picker.crop?.destroy();
    size = zone.clientWidth;
    apply.disabled = true;
    picker.crop = attachPanZoomCrop({
      idPrefix: 'acc-crop', dataUrl, viewSize: size, outputSize: 224,
      constrainCover: true, onChange: updateZoom,
      onReady() {
        if (params) picker.crop.setCropParams(params);
        else zone.focus({ preventScroll: true });
        updateZoom();
        apply.disabled = false;
      },
      onError() {
        backToAvatarPicker();
        _setAccountError('acc-avatar-error', reframing
          ? 'Recadrage indisponible pour cette image. Importe-la depuis ton appareil.'
          : 'Image illisible. Essaie une autre photo.');
      },
    });
  };
  fit();
  picker.resize = new ResizeObserver(fit);
  picker.resize.observe(zone);
}

async function _importAvatar(picker, file) {
  if (!_avatarActive(picker) || picker.busy) return;
  const { dialog, apply } = picker;
  const message = !_avatarFormats.includes(file.type) ? 'Choisis une image JPG, PNG, WebP ou AVIF.'
    : file.size > 12 * 1024 * 1024 ? 'Choisis une image de 12 Mo maximum.' : '';
  if (message) {
    if (!picker.tab) setAvatarTab('app');
    _setAccountError('acc-avatar-error', message);
    return;
  }
  picker.busy = true;
  apply.disabled = true;
  dialog.setAttribute('aria-busy', 'true');
  try {
    const dataUrl = await readImageFileAsDataUrl(file);
    if (_avatarActive(picker)) _mountCrop(picker, dataUrl);
  } catch {
    if (!_avatarActive(picker)) return;
    picker.busy = false;
    if (!picker.tab) setAvatarTab('app');
    _setAccountError('acc-avatar-error', 'Impossible de lire ce fichier. Essaie une autre image.');
    apply.disabled = !picker.crop && picker.choice === _selectedAvatar();
  } finally {
    picker.busy = false;
    dialog.removeAttribute('aria-busy');
  }
}

function closeAvatarPicker() {
  const picker = _avatarPicker;
  if (!picker) return;
  _avatarPicker = null;
  _releaseCrop(picker);
  picker.dialog.close();
  picker.dialog.remove();
}

// L’avatar est également copié dans memberProfiles : ne jamais y placer le fichier d’origine.
async function _boundedAvatar(url) {
  const maxBytes = 12 * 1024;
  if (!url || !url.startsWith('data:') || url.length <= maxBytes) return url;
  const image = await compressDataUrl(url, { max: 224, quality: .8, minSide: 88, maxBytes });
  return image?.startsWith('data:image/') && image.length <= maxBytes ? image : null;
}

// Ne pas transformer une URL du catalogue en données JPEG si on n’a rien recadré.
function _avatarSource({ crop, choice, reframing }) {
  if (!crop) return choice;
  const view = crop.getCropParams();
  if (!view) return null;
  if (reframing && Math.abs(crop.getZoomRatio() - 1) < .001
    && Math.abs(view.offX - (1 - view.imgW) / 2) < .001
    && Math.abs(view.offY - (1 - view.imgH) / 2) < .001) return choice;
  return crop.getBase64();
}

async function chooseAvatar() {
  const picker = _avatarPicker;
  if (!picker || picker.busy || picker.apply.disabled || !_avatarActive(picker)) return;
  const { dialog, uid, crop } = picker;
  picker.busy = true;
  picker.apply.disabled = true;
  dialog.setAttribute('aria-busy', 'true');
  try {
    const source = _avatarSource(picker);
    if (source === _selectedAvatar()) return closeAvatarPicker();
    const url = await _boundedAvatar(source);
    if (!_avatarActive(picker)) return;
    if (url == null || (crop && !url)) {
      _setAccountError('acc-avatar-error', 'Impossible de préparer cet avatar. Essaie une autre image.');
      return;
    }
    if (url === _selectedAvatar()) return closeAvatarPicker();
    if (_accountUi.open === 'pseudo') {
      _accountUi.profileAvatar = url;
      document.querySelectorAll('#acc-profile-body img').forEach(img => { img.src = avatarSrcOf({ avatarIcon: url }); });
      closeAvatarPicker();
      validateAccountForm();
      return;
    }
    if (!await persistAccountAvatar(url, uid)) {
      if (_avatarActive(picker)) _setAccountError('acc-avatar-error', 'Enregistrement impossible. Réessaie dans un instant.');
      return;
    }
    if (!_avatarActive(picker)) return;
    closeAvatarPicker();
    _refreshEditor('pseudo');
    document.querySelector('.ac-portrait')?.focus({ preventScroll: true });
  } catch (error) {
    console.warn('[account] avatar :', error);
    if (_avatarActive(picker)) _setAccountError('acc-avatar-error', 'Impossible d’utiliser cette image. Essaie une autre photo.');
  } finally {
    picker.busy = false;
    picker.apply.disabled = false;
    dialog.removeAttribute('aria-busy');
  }
}

// ── Gestionnaire admin du catalogue ──────────────────────────────────────────
function openAvatarManager() {
  if (!STATE.isSuperAdmin) return;   // gestion du catalogue global = super-admin uniquement
  _renderAvatarManager(_iconCatalog || []);
}

function _renderAvatarManager(catalog) {
  const rows = catalog.length
    ? catalog.map((ic, i) => `
      <div class="avatar-mng-row">
        <img src="${_esc(resolveAvatarUrl(ic.url))}" alt="" class="avatar-mng-thumb" loading="lazy">
        <div class="avatar-mng-meta">
          <input class="input-field avatar-mng-input" id="av-edit-label-${i}" value="${_esc(ic.label || '')}" placeholder="Nom (optionnel)">
          <input class="input-field avatar-mng-input avatar-mng-input--url" id="av-edit-url-${i}" value="${_esc(ic.url)}" placeholder="URL de l'image">
        </div>
        <button type="button" class="acc-edit-btn" data-action="updateAvatarIcon" data-idx="${i}" aria-label="Enregistrer les modifications">${_ai('device-floppy')}</button>
        <button type="button" class="acc-edit-btn" data-action="removeAvatarIcon" data-idx="${i}" aria-label="Retirer">${_ai('trash')}</button>
      </div>`).join('')
    : `<div class="acc-avatar-empty">Aucun avatar. Ajoute le premier ci-dessous.</div>`;

  openModal('Gérer les avatars disponibles', `
    <p style="font-size:.78rem;color:var(--text-dim);margin-bottom:.7rem;line-height:1.6">
      URL d'images hébergées (dossier <code>images/</code> du site ou URL complète).
      Les joueurs choisiront leur avatar parmi cette sélection.
    </p>
    <div class="avatar-mng-list">${rows}</div>
    <div class="form-group" style="margin-top:.85rem">
      <label>Ajouter un avatar</label>
      <input class="input-field" id="av-url" placeholder="images/avatars/chevalier.png ou https://…">
      <input class="input-field" id="av-label" placeholder="Nom (optionnel)" style="margin-top:.4rem">
    </div>
    <div style="display:flex;gap:.5rem;margin-top:.6rem">
      <button type="button" class="btn btn-gold" style="flex:1" data-action="addAvatarIcon">${_ai('plus')} Ajouter</button>
      <button type="button" class="btn btn-outline btn-sm" data-action="returnToAvatarPicker">${_ai('chevron-left')} Retour</button>
    </div>
    <hr style="border:none;border-top:1px solid var(--border);margin:.85rem 0 .6rem">
    <div style="display:flex;align-items:center;gap:.5rem;flex-wrap:wrap">
      <button type="button" class="btn btn-outline btn-sm" data-action="importAvatarsGithub">${_ai('download')} Importer un dossier GitHub</button>
      <button type="button" class="btn btn-outline btn-sm" data-action="dedupeAvatarsCatalog">Retirer les doublons</button>
      <span style="font-size:.72rem;color:var(--text-dim);flex-basis:100%">Toutes les images d'un dossier du repo, sans doublon</span>
    </div>
  `, { subtitle: "Catalogue global de l'app", accent: '#e8b84b' });
}

async function _persistCatalog(icons) {
  _iconCatalog = icons;
  await saveDoc('app_config', PROFILE_ICONS_DOC, { icons });
}

async function addAvatarIcon() {
  const url   = document.getElementById('av-url')?.value?.trim();
  const label = document.getElementById('av-label')?.value?.trim() || '';
  if (!url) { showNotif('Indique une URL d\'image.', 'error'); return; }
  if ((_iconCatalog || []).some(i => i.url === url)) { showNotif('Cet avatar est déjà dans la liste.', 'error'); return; }
  const icons = [...(_iconCatalog || []), { url, label }];
  try {
    await _persistCatalog(icons);
    showNotif('Avatar ajouté.', 'success');
    _renderAvatarManager(icons);
  } catch (e) { notifySaveError(e); }
}

// Importe toutes les images d'un dossier du repo GitHub dans le catalogue (dédup
// par URL). Le chemin est mémorisé en localStorage. Réservé au super-admin (le
// manager l'est déjà, cf. openAvatarManager).
async function importAvatarsGithub() {
  const KEY = 'avatar-gh-folder';
  const def = localStorage.getItem(KEY) || 'images/avatar';
  const path = (await promptModal('Dossier du repo à importer (ex : images/avatar) :',
    { title: 'Importer des avatars', default: def, placeholder: 'images/avatar' }))?.trim();
  if (!path) return;
  localStorage.setItem(KEY, path);
  showNotif('Lecture du dossier…', 'info');
  let files;
  try { files = await listGithubFolder(path, { exts: GH_IMAGE_EXTS }); }
  catch (e) { showNotif(e.message, 'error'); return; }
  if (!files.length) { showNotif('Aucune image dans ce dossier.', 'info'); return; }
  // Dédup par NOM DE FICHIER (robuste aux différences de préfixe de chemin :
  // les anciens avatars peuvent être stockés sous une autre forme d'URL).
  const seen = new Set((_iconCatalog || []).map(i => fileKey(i.url)));
  const added = [];
  for (const f of files) {
    const k = fileKey(f.url);
    if (seen.has(k)) continue;
    seen.add(k);
    added.push({ url: f.url, label: prettyNameFromFile(f.name) });
  }
  if (!added.length) { showNotif('Tous ces avatars sont déjà dans la liste.', 'info'); return; }
  const icons = [...(_iconCatalog || []), ...added];
  try {
    await _persistCatalog(icons);
    showNotif(`✅ ${added.length} avatar(s) importé(s).`, 'success');
    _renderAvatarManager(icons);
  } catch (e) { notifySaveError(e); }
}

// Retire les doublons du catalogue (même nom de fichier), en gardant la 1re
// occurrence. Répare les doublons créés par un import antérieur.
async function dedupeAvatarsCatalog() {
  const cat = _iconCatalog || [];
  const seen = new Set();
  const kept = [];
  for (const ic of cat) {
    const k = fileKey(ic.url);
    if (seen.has(k)) continue;
    seen.add(k);
    kept.push(ic);
  }
  const removed = cat.length - kept.length;
  if (!removed) { showNotif('Aucun doublon détecté.', 'info'); return; }
  try {
    await _persistCatalog(kept);
    showNotif(`🧹 ${removed} doublon(s) retiré(s).`, 'success');
    _renderAvatarManager(kept);
  } catch (e) { notifySaveError(e); }
}

// Modifie l'URL / le nom d'un avatar existant (lu depuis les champs de sa ligne).
async function updateAvatarIcon(idx) {
  const url   = document.getElementById(`av-edit-url-${idx}`)?.value?.trim();
  const label = document.getElementById(`av-edit-label-${idx}`)?.value?.trim() || '';
  if (!url) { showNotif('L\'URL ne peut pas être vide.', 'error'); return; }
  if ((_iconCatalog || []).some((ic, i) => i !== idx && ic.url === url)) {
    showNotif('Un autre avatar utilise déjà cette URL.', 'error'); return;
  }
  const icons = (_iconCatalog || []).map((ic, i) => i === idx ? { url, label } : ic);
  try {
    await _persistCatalog(icons);
    showNotif('Avatar modifié.', 'success');
    _renderAvatarManager(icons);
  } catch (e) { notifySaveError(e); }
}

async function removeAvatarIcon(idx) {
  const icons = (_iconCatalog || []).filter((_, i) => i !== idx);
  try {
    await _persistCatalog(icons);
    showNotif('Avatar retiré.', 'success');
    _renderAvatarManager(icons);
  } catch (e) { notifySaveError(e); }
}

function _setAccountError(id, message = '') {
  const element = document.getElementById(id);
  if (!element) return;
  element.textContent = message;
  element.hidden = !message;
}

function _authErrorMessage(error) {
  if (['auth/wrong-password', 'auth/invalid-credential'].includes(error?.code)) return 'Mot de passe incorrect.';
  if (error?.code === 'auth/email-already-in-use') return 'Cette adresse est déjà utilisée par un autre compte.';
  if (error?.code === 'auth/credential-already-in-use') return 'Cette méthode est déjà liée à un autre compte. Contacte le support pour fusionner les données.';
  if (error?.code === 'auth/popup-closed-by-user') return 'La fenêtre Google a été fermée avant la confirmation.';
  if (error?.code === 'auth/requires-recent-login') return 'Ta session est trop ancienne. Reconnecte-toi puis réessaie.';
  if (error?.code === 'auth/weak-password') return 'Le mot de passe est trop faible.';
  return error?.message || 'Une erreur inattendue est survenue.';
}

// Seul le bloc édité change : l’ouverture d’un formulaire ne reconstruit pas la page.
function _refreshEditor(editor) {
  if (editor === 'pseudo') {
    const body = document.getElementById('acc-profile-body');
    if (body) {
      body.innerHTML = _profileSection(STATE.profile || {});
      _bindAvatarFiles(body.querySelector('.ac-portrait'), openAvatarPicker);
    }
  } else {
    const body = document.getElementById('account-connection');
    if (body && auth.currentUser) body.innerHTML = _connectionSection(auth.currentUser);
  }
  validateAccountForm();
}

function openAccountEditor(editor) {
  if (_accountUi.deleting || _accountUi.open === editor) return;
  if (_accountUi.danger) closeAccountDanger();
  if (_accountUi.open) closeAccountEditor(false);
  _accountUi.open = editor;
  if (editor === 'pseudo') _accountUi.profileAvatar = STATE.profile?.avatarIcon || '';
  _refreshEditor(editor);
  const target = { pseudo: 'acc-pseudo', email: 'acc-new-email', password: 'acc-old-password', 'link-password': 'acc-new-password' };
  const input = document.getElementById('acc-link-email') || document.getElementById(target[editor]);
  input?.focus();
  input?.select();
}

function closeAccountEditor(focus = true) {
  const editor = _accountUi.open;
  if (!editor) return;
  _accountUi.open = null;
  _accountUi.profileAvatar = null;
  _refreshEditor(editor);
  if (!focus) return;
  document.querySelector(`[data-editor="${editor}"]`)?.focus({ preventScroll: true });
}

function _visibilityControl(button, visible, subject) {
  button.setAttribute('aria-pressed', String(visible));
  button.setAttribute('aria-label', `${visible ? 'Masquer' : 'Afficher'} ${subject}`);
  button.innerHTML = eyeIcon(visible);
}

function toggleAccountEmail(button) {
  const user = auth.currentUser;
  if (!user) return;
  const visible = button.getAttribute('aria-pressed') !== 'true';
  const email = user.email || STATE.profile?.email || '';
  const pending = _pendingEmail(user);
  const value = (address) => visible ? address : _maskedEmail(address);
  document.getElementById('acc-address').textContent = email ? value(email) : 'Non renseignée';
  const waiting = document.getElementById('acc-pending');
  if (waiting) waiting.textContent = value(pending);
  _visibilityControl(button, visible, 'l’adresse e-mail');
}

function toggleAccountPassword(button) {
  const input = document.getElementById(button.dataset.target);
  if (input?.autocomplete !== 'new-password') return;
  input.type = input.type === 'password' ? 'text' : 'password';
  _visibilityControl(button, input.type === 'text', 'le mot de passe');
}

function validateAccountForm() {
  if (_accountUi.open === 'pseudo') {
    const input = document.getElementById('acc-pseudo');
    if (input) {
      const value = input.value.trim();
      const count = document.getElementById('acc-pseudo-count');
      const preview = document.getElementById('acc-pseudo-preview');
      if (count) { count.textContent = `${value.length}/30`; count.classList.toggle('over', value.length > 30); }
      if (preview) preview.textContent = value || '…';
      input.classList.toggle('bad', value.length > 30);
      const button = document.getElementById('acc-pseudo-save');
      const same = value === (STATE.profile?.pseudo || 'Aventurier') && _accountUi.profileAvatar === (STATE.profile?.avatarIcon || '');
      if (button) button.disabled = !value || value.length > 30 || same;
    }
  }
  if (_accountUi.open === 'email') {
    const email = document.getElementById('acc-new-email')?.value.trim() || '';
    const password = document.getElementById('acc-email-password')?.value || '';
    const valid = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
    document.getElementById('acc-new-email')?.classList.toggle('bad', !!email && !valid);
    const button = document.getElementById('acc-email-save');
    if (button) button.disabled = !valid || !password || email.toLowerCase() === (auth.currentUser?.email || '').toLowerCase();
  }
  if (_accountUi.open === 'password' || _accountUi.open === 'link-password') {
    const oldValue = document.getElementById('acc-old-password')?.value || '';
    const newValue = document.getElementById('acc-new-password')?.value || '';
    const confirmValue = document.getElementById('acc-confirm-password')?.value || '';
    const lengthOk = newValue.length >= 6;
    const matchOk = !!newValue && newValue === confirmValue;
    const differentOk = _accountUi.open === 'link-password' || (!!newValue && newValue !== oldValue);
    document.getElementById('acc-check-length')?.classList.toggle('ok', lengthOk);
    document.getElementById('acc-check-match')?.classList.toggle('ok', matchOk);
    document.getElementById('acc-check-different')?.classList.toggle('ok', differentOk);
    const linkEmail = document.getElementById('acc-link-email')?.value.trim() || auth.currentUser?.email || '';
    const button = document.getElementById('acc-password-save');
    if (button) button.disabled = !lengthOk || !matchOk || !differentOk || (_accountUi.open === 'password' && !oldValue) || (_accountUi.open === 'link-password' && !linkEmail);
  }
  if (_accountUi.danger) {
    const confirmed = document.getElementById('acc-delete-confirm')?.value.trim() === 'SUPPRIMER';
    const password = document.getElementById('acc-delete-password')?.value || '';
    const identityOk = _accountUi.googleReauthed || !!password;
    const button = document.getElementById('acc-delete-button');
    if (button) button.disabled = !confirmed || !identityOk || !_accountUi.characterGroups || _accountUi.deleting;
  }
}

async function saveAccountPseudo() {
  const user = auth.currentUser;
  const input = document.getElementById('acc-pseudo');
  const pseudo = input?.value.trim();
  if (!user || !pseudo || pseudo.length > 30) return;
  const patch = {};
  if (pseudo !== (STATE.profile?.pseudo || 'Aventurier')) patch.pseudo = pseudo;
  if (_accountUi.profileAvatar !== (STATE.profile?.avatarIcon || '')) patch.avatarIcon = _accountUi.profileAvatar;
  if (!Object.keys(patch).length) return;
  try {
    // Une seule mise à jour par profil, même si les deux champs ont changé.
    // Les fiches n'ont besoin d'être relues et synchronisées que pour le pseudo.
    const groups = patch.pseudo ? await _loadAllOwnCharacters(user.uid, { strict: true }) : [];
    await updateInCol('users', user.uid, patch);
    if (auth.currentUser?.uid !== user.uid) return;
    setProfile({ ...(STATE.profile || {}), ...patch });
    refreshSidebarProfile();
    await _syncCurrentMemberProfiles(patch);
    if (patch.pseudo) {
      await Promise.all(groups.flatMap(group => group.characters.map(character =>
        updateInAdventureCol(group.adventure.id, 'characters', character.id, { ownerPseudo: pseudo })
      )));
      (STATE.characters || []).filter(c => c.uid === user.uid).forEach(c => { c.ownerPseudo = pseudo; });
      if (input.isConnected) _accountUi.characterGroups = groups;
    }
    if (input.isConnected) closeAccountEditor();
    showNotif('Profil mis à jour.', 'success');
  } catch (error) {
    console.error('[account] profil :', error);
    if (input.isConnected) _setAccountError('acc-pseudo-error', 'Impossible de synchroniser le profil. Réessaie dans un instant.');
  }
}

async function saveAccountEmail() {
  const user = auth.currentUser;
  const newEmail = document.getElementById('acc-new-email')?.value.trim();
  const password = document.getElementById('acc-email-password')?.value || '';
  if (!user || !newEmail || !password) return;
  if (newEmail.toLowerCase() === (user.email || '').toLowerCase()) {
    _setAccountError('acc-email-error', "C'est déjà ton adresse actuelle.");
    return;
  }
  try {
    _setAccountError('acc-email-error');
    await _reauth(password);
    await verifyBeforeUpdateEmail(user, newEmail);
    try { localStorage.setItem(_pendingEmailKey(user.uid), newEmail); }
    catch { /* La confirmation reste valable sans stockage local. */ }
    if (auth.currentUser?.uid !== user.uid) return;
    if (_accountUi.open === 'email') closeAccountEditor();
    showNotif('Lien de confirmation envoyé à la nouvelle adresse.', 'success');
  } catch (error) {
    console.error('[account] verify email:', error);
    _setAccountError('acc-email-error', _authErrorMessage(error));
  }
}

async function saveAccountPassword() {
  const user = auth.currentUser;
  if (!user) return;
  const oldPassword = document.getElementById('acc-old-password')?.value || '';
  const newPassword = document.getElementById('acc-new-password')?.value || '';
  const confirmation = document.getElementById('acc-confirm-password')?.value || '';
  const linking = _accountUi.open === 'link-password';
  if (newPassword.length < 6 || newPassword !== confirmation) return;
  try {
    _setAccountError('acc-password-error');
    if (linking) {
      const email = document.getElementById('acc-link-email')?.value.trim() || user.email;
      if (!email) throw new Error('Une adresse email est nécessaire.');
      await linkWithCredential(user, EmailAuthProvider.credential(email, newPassword));
    } else {
      await _reauth(oldPassword);
      await updatePassword(user, newPassword);
    }
    await user.reload();
    if (auth.currentUser?.uid !== user.uid) return;
    if (_accountUi.open === (linking ? 'link-password' : 'password')) closeAccountEditor();
    showNotif(linking ? 'Connexion par e-mail ajoutée.' : 'Mot de passe mis à jour.', 'success');
  } catch (error) {
    console.error('[account] password:', error);
    _setAccountError('acc-password-error', _authErrorMessage(error));
  }
}

async function linkAccountGoogle() {
  const user = auth.currentUser;
  if (!user) return;
  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    await linkWithPopup(user, provider);
    await user.reload();
    if (auth.currentUser?.uid !== user.uid) return;
    showNotif('Connexion Google liée au compte.', 'success');
    _refreshEditor('connection');
  } catch (error) {
    console.error('[account] link google:', error);
    showNotif(_authErrorMessage(error), 'error');
  }
}

async function copyAccountUid() {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  try { await navigator.clipboard.writeText(uid); showNotif('Identifiant copié.', 'success'); }
  catch {
    const value = document.querySelector('[data-action="copyAccountUid"]')?.previousElementSibling?.querySelector('span');
    if (value) value.textContent = uid;
    showNotif('Copie automatique indisponible. Sélectionne ton identifiant pour le copier.', 'info');
  }
}

function _showAccountPlan(open) {
  const panel = document.getElementById('acc-offers');
  const button = document.querySelector('[data-action="toggleAccountPlan"]');
  if (!panel || !button) return;
  _accountUi.plan = open;
  panel.hidden = !open;
  button.setAttribute('aria-expanded', String(open));
  button.innerHTML = open ? `Masquer les offres ${_ai('chevron')}` : `Voir les offres ${_ai('arrow-right')}`;
}

function goAccountSection(section, { syncRoute = true, behavior = 'smooth' } = {}) {
  if (!_ACCOUNT_SECTIONS.includes(section)) return;
  _showAccountPlan(section === 'plan');
  if (syncRoute) setRouteSub('account', section);
  const target = document.getElementById(`account-${section}`);
  target?.scrollIntoView({ behavior, block: section === 'profile' ? 'start' : 'nearest' });
}

function toggleAccountPlan() {
  if (!_accountUi.plan) goAccountSection('plan');
  else {
    _showAccountPlan(false);
    setRouteSub('account', 'profile', { replace: true });
  }
}

function _refreshDanger() {
  const section = document.getElementById('account-danger');
  if (section && auth.currentUser) section.innerHTML = _dangerSection(auth.currentUser);
}

async function openAccountDanger() {
  const user = auth.currentUser;
  if (!user || _accountUi.danger) return;
  closeAccountEditor(false);
  _accountUi.danger = true;
  _accountUi.googleReauthed = false;
  _accountUi.characterGroups = null;
  _refreshDanger();
  const panel = document.getElementById('acc-danger-form');
  try {
    const groups = await _loadAllOwnCharacters(user.uid, { strict: true });
    if (!panel?.isConnected || auth.currentUser?.uid !== user.uid) return;
    _accountUi.characterGroups = groups;
    _refreshDanger();
    document.getElementById('account-danger')?.scrollIntoView({ block: 'nearest' });
  } catch (error) {
    if (!panel?.isConnected) return;
    closeAccountDanger();
    notifySaveError(error, 'Impossible de vérifier les aventures de ce compte.');
  }
}

function closeAccountDanger() {
  if (_accountUi.deleting) return;
  _accountUi.danger = false;
  _accountUi.googleReauthed = false;
  _refreshDanger();
  document.querySelector('.ac-danger-toggle')?.focus({ preventScroll: true });
}

async function reauthAccountGoogle() {
  const user = auth.currentUser;
  const control = document.querySelector('[data-action="reauthAccountGoogle"]');
  if (!user || !control || _accountUi.googleReauthed) return;
  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    await reauthenticateWithPopup(user, provider);
    if (!control.isConnected || auth.currentUser?.uid !== user.uid) return;
    _accountUi.googleReauthed = true;
    control.innerHTML = `${_ai('check')}Identité confirmée`;
    control.setAttribute('aria-disabled', 'true');
    validateAccountForm();
  } catch (error) {
    _setAccountError('acc-delete-error', _authErrorMessage(error));
  }
}

function _withoutOwnEmail(emails, ownEmail) {
  const normalized = String(ownEmail || '').trim().toLowerCase();
  return (emails || []).filter(email => String(email || '').trim().toLowerCase() !== normalized);
}

async function _transferOwnedAdventure(adventure, successor, uid) {
  const unique = values => [...new Set(values.filter(Boolean))];
  const memberProfiles = { ...(adventure.memberProfiles || {}) };
  delete memberProfiles[uid];
  await updateInCol('adventures', adventure.id, {
    createdBy: successor,
    admins: unique([successor, ...(adventure.admins || []).filter(id => id !== uid && id !== successor)]),
    players: unique((adventure.players || []).filter(id => id !== uid && id !== successor)),
    accessList: unique([successor, ...(adventure.accessList || []).filter(id => id !== uid)]),
    accessEmails: _withoutOwnEmail(adventure.accessEmails, auth.currentUser?.email),
    memberProfiles,
  });
}

async function confirmDeleteAccount() {
  if (!_accountUi.danger || !_accountUi.characterGroups || _accountUi.deleting) return;
  const user = auth.currentUser;
  const confirmation = document.getElementById('acc-delete-confirm')?.value.trim();
  const password = document.getElementById('acc-delete-password')?.value || '';
  if (!user || confirmation !== 'SUPPRIMER' || (!_accountUi.googleReauthed && !password)) return;
  _accountUi.deleting = true;
  validateAccountForm();
  try {
    if (!_accountUi.googleReauthed) await _reauth(password);
    if (auth.currentUser?.uid !== user.uid || !_accountUi.danger || !_accountUi.characterGroups) return;
    const groups = _accountUi.characterGroups;
    const byAdventure = new Map(groups.map(group => [group.adventure.id, group.characters]));
    for (const adventure of [...(STATE.adventures || [])]) {
      const characters = byAdventure.get(adventure.id) || [];
      if (adventure.createdBy === user.uid) {
        const successor = _adventureSuccessor(adventure, user.uid);
        if (!successor) {
          await deleteAdventure(adventure.id);
          continue;
        }
        await _purgeCharactersFromAdventure(adventure.id, characters);
        await _transferOwnedAdventure(adventure, successor, user.uid);
        continue;
      }
      await _purgeCharactersFromAdventure(adventure.id, characters);
      await removeSelfFromAdventure(adventure.id);
    }
    await deleteFromCol('users', user.uid);
    await deleteUser(user);
    showNotif('Compte supprimé. Au revoir.', 'success');
  } catch (error) {
    console.error('[account] delete:', error);
    _setAccountError('acc-delete-error', _authErrorMessage(error));
  } finally {
    _accountUi.deleting = false;
    validateAccountForm();
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// OVERRIDE PAGES + EXPORTS
// ══════════════════════════════════════════════════════════════════════════════
PAGES.account = renderAccount;

// Ne pas conserver le brouillon ou la confirmation d’une autre session.
function _resetAccountUi() {
  closeAvatarPicker();
  _accountUi.open = null;
  _accountUi.profileAvatar = null;
  _accountUi.danger = _accountUi.googleReauthed = _accountUi.plan = false;
  _accountUi.characterGroups = null;
}
document.addEventListener('app:page-changed', _resetAccountUi);
document.addEventListener('app:session-releasing', () => {
  _resetAccountUi();
  _iconCatalog = null;
  if (STATE.currentPage === 'account' && document.querySelector('.ac-page')) renderAccount();
});

document.addEventListener('app:route-sub-changed', (event) => {
  const { page, sub } = event.detail || {};
  if (page !== 'account' || !document.querySelector('.ac-page') || !_ACCOUNT_SECTIONS.includes(sub)) return;
  event.preventDefault();
  goAccountSection(sub, { syncRoute: false, behavior: 'auto' });
});

registerActions({
  openAvatarPicker:    () => openAvatarPicker(),
  setAvatarTab:        (btn) => setAvatarTab(btn.dataset.tab),
  selectAccountAvatar,
  filterAccountAvatars,
  importAccountAvatar: () => document.getElementById('acc-avatar-file')?.click(),
  cropAccountAvatar:   () => {
    const picker = _avatarPicker;
    if (picker?.choice && !picker.busy) _mountCrop(picker, resolveAvatarUrl(picker.choice), true);
  },
  resetAccountAvatar:  () => selectAccountAvatar(null),
  centerAccountAvatar: () => _avatarPicker?.crop?.fitCover(),
  backToAvatarPicker,
  returnToAvatarPicker: () => { closeModal(); return openAvatarPicker(); },
  applyAccountAvatar:  () => chooseAvatar(),
  closeAvatarPicker,
  openAvatarManagerFromPicker: () => { closeAvatarPicker(); openAvatarManager(); },
  openAvatarManager:   () => openAvatarManager(),
  addAvatarIcon:       () => addAvatarIcon(),
  importAvatarsGithub: () => importAvatarsGithub(),
  dedupeAvatarsCatalog: () => dedupeAvatarsCatalog(),
  updateAvatarIcon:    (btn) => updateAvatarIcon(Number(btn.dataset.idx)),
  removeAvatarIcon:    (btn) => removeAvatarIcon(Number(btn.dataset.idx)),
  openAccountEditor:   (btn) => openAccountEditor(btn.dataset.editor),
  closeAccountEditor:  () => closeAccountEditor(),
  toggleAccountPassword,
  toggleAccountEmail,
  toggleAccountPlan,
  validateAccountForm: () => validateAccountForm(),
  saveAccountPseudo:   () => saveAccountPseudo(),
  saveAccountEmail:    () => saveAccountEmail(),
  saveAccountPassword: () => saveAccountPassword(),
  linkAccountGoogle:   () => linkAccountGoogle(),
  copyAccountUid:      () => copyAccountUid(),

  openAccountDanger:   () => openAccountDanger(),
  closeAccountDanger:  () => closeAccountDanger(),
  reauthAccountGoogle: () => reauthAccountGoogle(),
  confirmDeleteAccount:() => confirmDeleteAccount(),
  _accClose:           () => closeModal(),
});

document.addEventListener('keydown', event => {
  if (STATE.currentPage !== 'account' || event.defaultPrevented || event.isComposing || !['Escape', 'Enter'].includes(event.key)) return;
  if (document.querySelector('#modal-overlay.show')) return;
  if (event.key === 'Escape') {
    if (document.querySelector('.ac-avatar-overlay')) closeAvatarPicker();
    else if (_accountUi.open) closeAccountEditor();
    else if (_accountUi.danger) closeAccountDanger();
  }
  if (event.key === 'Enter' && event.target?.closest('.ac-form input')) {
    const button = event.target.closest('.ac-form').querySelector('.ac-btn.primary:not(:disabled)');
    if (button) { event.preventDefault(); button.click(); }
  }
});
