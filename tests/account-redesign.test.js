import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { _esc, eyeIcon } from '../assets/js/shared/html.js';
import { avatarSrcOf } from '../assets/js/shared/avatar.js';
import { hasPremiumAccess, planLabel, PREMIUM_LIMITS } from '../assets/js/shared/premium.js';

const account = readFileSync(new URL('../assets/js/features/account.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../assets/css/account.css', import.meta.url), 'utf8');
const firestore = readFileSync(new URL('../assets/js/data/firestore.js', import.meta.url), 'utf8');
const rules = readFileSync(new URL('../docs/firestore-rules.md', import.meta.url), 'utf8');

// Le rendu initial doit fonctionner sans lire les fiches ou le catalogue d’avatars.
function render({ providers = ['password'], pending = '', isAdmin = false, premium = false, editor = null } = {}) {
  const content = { querySelector: () => ({ addEventListener() {} }) };
  const user = { uid: 'uid-prive', email: 'dorian@example.net', providerData: providers.map(providerId => ({ providerId })) };
  const profile = { premium, pseudo: 'Dorian <MJ>', avatarIcon: 'images/avatar/demo.png' };
  runInNewContext(`
    ${account.slice(account.indexOf('const _accountUi'), account.indexOf('const PROFILE_ICONS_DOC'))}
    _accountUi.open = editor;
    renderAccount();
  `, {
    _esc, eyeIcon, avatarSrcOf, hasPremiumAccess, planLabel, PREMIUM_LIMITS, _bindAvatarFiles() {}, openAvatarPicker() {},
    auth: { currentUser: user }, STATE: { isAdmin, adventure: { nom: 'Mer & terre' }, profile },
    document: { getElementById: () => content }, getRouteSub: () => 'profile',
    localStorage: { getItem: () => pending }, editor,
  });
  return content.innerHTML;
}

test('Compte présente le profil et les réglages sur une page, sans seconde navigation', () => {
  const html = render({ isAdmin: true });
  assert.match(html, /Mon compte[\s\S]*Se déconnecter[\s\S]*Modifier le pseudo/);
  assert.doesNotMatch(html, /Modifier le profil/);
  assert.equal(html.match(/data-editor="pseudo"/g)?.length, 1);
  assert.equal(html.match(/data-action="openAvatarPicker"/g)?.length, 1);
  assert.match(html, /Dorian &lt;MJ&gt;/);
  assert.match(html, /Maître de jeu · Mer &amp; terre/);
  assert.match(html, /images\/avatar\/demo.png/);
  assert.match(html, /id="account-profile"[\s\S]*id="account-connection"[\s\S]*id="account-plan"[\s\S]*id="account-danger"/);
  assert.match(css, /@container account[^{]+\{\s*.ac-page .ac-section \{ grid-template-columns: minmax\(0, 1fr\)/);
  assert.doesNotMatch(html, /ac-nav|acc-delete-password|acc-delete-confirm/);
});

test('les adresses actuelle et en attente et l’identifiant restent privés à l’ouverture', () => {
  const html = render({ pending: 'autre@example.org' });
  assert.match(html, /Joueur · Mer &amp; terre/);
  assert.doesNotMatch(html, /dorian@|autre@|uid-prive/);
  assert.match(html, /d•+@example.net/);
  assert.match(html, /a•+@example.org/);
  assert.match(html, /data-action="toggleAccountEmail"/);
  assert.match(html, /data-action="copyAccountUid"/);
});

test('les offres sont repliées et reprennent les limites réelles du compte', () => {
  assert.match(render(), /Gratuit<\/h3>[\s\S]*100 Mo d’images · 25 Mo de musique/);
  const premium = render({ premium: true });
  assert.match(premium, /Premium<\/h3>[\s\S]*2 Go d’images · 512 Mo de musique/);
  assert.match(premium, /id="acc-offers" hidden/);
  assert.match(premium, /class="ac-current">Premium/);
});

test('un seul formulaire s’ouvre en ligne, avec la bonne action et sans révéler le mot de passe actuel', () => {
  for (const [editor, field, action] of [
    ['pseudo', 'acc-pseudo-count', 'saveAccountPseudo'],
    ['email', 'acc-new-email', 'saveAccountEmail'],
    ['password', 'acc-check-length', 'saveAccountPassword'],
    ['link-password', 'acc-confirm-password', 'saveAccountPassword'],
  ]) {
    const html = render({ editor, providers: [editor === 'link-password' ? 'google.com' : 'password'] });
    assert.equal(html.match(/class="ac-form"/g)?.length, 1);
    assert.ok(html.includes(`id="${field}"`));
    assert.ok(html.includes(`data-action="${action}" disabled`));
    assert.match(html, /data-input="validateAccountForm"/);
    assert.doesNotMatch(html, /data-target="acc-(email|old|delete)-password"/);
    if (editor === 'pseudo') assert.match(html, /class="ac-preview"/);
  }
});

test('les deux fournisseurs peuvent être liés sans créer une autre identité', () => {
  assert.match(account, /linkWithPopup/);
  assert.match(account, /linkWithCredential/);
  assert.match(account, /data-action="linkAccountGoogle"/);
  assert.match(account, /data-editor="link-password"/);
  assert.match(render(), /Associer Google/);
  const google = render({ providers: ['google.com'] });
  assert.match(google, /Gérée par Google/);
  assert.match(google, /data-editor="link-password"/);
  assert.doesNotMatch(google, /data-editor="email"|Associer Google/);
  const linked = render({ providers: ['password', 'google.com'] });
  assert.match(linked, /data-editor="password"/);
  assert.match(linked, /data-editor="email"/);
  assert.doesNotMatch(linked, /Gérée par Google|Associer Google|data-editor="link-password"/);
});

test('le changement d email passe par le lien de confirmation Firebase', () => {
  assert.match(account, /verifyBeforeUpdateEmail\(user, newEmail\)/);
  assert.doesNotMatch(account, /\bupdateEmail\s*\(/);
  assert.match(account, /Lien de confirmation envoyé/);
});

test('les mots de passe actuels restent masqués sans bouton de révélation', () => {
  assert.match(account, /acc-email-password[\s\S]*current-password[\s\S]*reveal: false/);
  assert.match(account, /acc-old-password[\s\S]*current-password[\s\S]*reveal: false/);
  assert.match(account, /acc-delete-password[\s\S]*current-password[\s\S]*reveal: false/);
  assert.match(account, /acc-new-password[\s\S]*new-password/);
});

test('la suppression transfère une aventure avant de supprimer le compte', () => {
  assert.match(account, /function _adventureSuccessor/);
  assert.match(account, /async function _transferOwnedAdventure/);
  assert.match(account, /createdBy: successor/);
  assert.match(account, /await _transferOwnedAdventure\(adventure, successor, user\.uid\)/);
  assert.match(account, /if \(!successor\)[\s\S]*await deleteAdventure\(adventure\.id\)/);
  assert.match(account, /await deleteFromCol\('users', user\.uid\)[\s\S]*await deleteUser\(user\)/);
});

test('les mutations cross-aventure restent dans la couche Firestore', () => {
  assert.match(firestore, /export async function loadAdventureCollection/);
  assert.match(firestore, /export async function updateInAdventureCol/);
  assert.match(firestore, /export async function deleteFromAdventureCol/);
  assert.match(rules, /allow delete: if \(isLoggedIn\(\) && request\.auth\.uid == uid\) \|\| isAdmin\(\)/);
});

test('le sélecteur avatar exige une validation explicite', () => {
  assert.match(account, /class="ac-avatar-tabs"/);
  assert.match(account, /Mes personnages/);
  assert.match(account, /Avatars de l’app/);
  assert.match(account, /data-action="applyAccountAvatar"/);
  assert.match(account, /Utiliser cet avatar/);
});

// Exécute la logique du sélecteur avec les mêmes doublures que le rendu initial.
// Aucune connexion au catalogue, aux comptes ou aux fiches de l’application.
function avatarPicker(overrides = {}) {
  const STATE = { profile: { avatarIcon: 'actuel.png' }, adventure: { id: 'active' } };
  const writes = [];
  const ctx = {
    _accountUi: { open: null }, auth: { currentUser: { uid: 'joueur' } }, STATE, writes,
    persistAccountAvatar: async (...args) => { writes.push(args); return true; },
    _setAccountError: (_, message) => { ctx.message = message; },
    _refreshEditor() {}, validateAccountForm() {},
    document: { querySelectorAll: () => [], querySelector: () => null },
    ...overrides,
  };
  return runInNewContext(`
    ${account.slice(account.indexOf('async function _loadAllOwnCharacters'), account.indexOf('async function _purgeCharactersFromAdventure'))}
    ${account.slice(account.indexOf('const _charPortrait ='), account.indexOf('// ── Gestionnaire admin du catalogue'))}
    const picker = _avatarPicker = {
      uid: 'joueur', choice: 'nouveau.png', apply: {},
      dialog: {
        isConnected: true, setAttribute() {}, removeAttribute() {}, close() {},
        querySelector() { return { removeAttribute() {} }; },
        remove() { this.isConnected = false; },
      },
    };
    ({ picker, writes, ui: _accountUi, chooseAvatar, closeAvatarPicker, _boundedAvatar, _bindAvatarFiles, _importAvatar,
      _avatarSource, _loadAllOwnCharacters, _accountPortraits, getMessage: () => globalThis.message });
  `, ctx);
}

test('avatar : valider persiste seulement le choix final ; annuler ou conserver l’actuel n’écrit rien', async () => {
  const direct = avatarPicker();
  await Promise.all([direct.chooseAvatar(), direct.chooseAvatar()]);
  assert.deepEqual(direct.writes, [['nouveau.png', 'joueur']]);
  assert.equal(direct.picker.dialog.isConnected, false);

  const same = avatarPicker();
  same.picker.choice = 'actuel.png';
  await same.chooseAvatar();
  assert.equal(same.writes.length, 0);

  const canceled = avatarPicker();
  canceled.closeAvatarPicker();
  await canceled.chooseAvatar();
  assert.equal(canceled.writes.length, 0);

  const reset = avatarPicker();
  reset.picker.choice = '';
  await reset.chooseAvatar();
  assert.deepEqual(reset.writes, [['', 'joueur']]);
});

test('avatar : pendant l’édition du pseudo, le portrait reste un brouillon jusqu’à Enregistrer', async () => {
  const editor = avatarPicker();
  editor.ui.open = 'pseudo';
  await editor.chooseAvatar();
  assert.equal(editor.ui.profileAvatar, 'nouveau.png');
  assert.equal(editor.writes.length, 0);
  assert.equal(editor.picker.dialog.isConnected, false);
  assert.equal(render({ editor: 'pseudo' }).match(/data-action="openAvatarPicker"/g)?.length, 1);
});

test('avatar : une photo trop lourde ne peut pas être écrite telle quelle, même en cas d’échec de compression', async () => {
  const raw = 'data:image/jpeg;base64,' + 'a'.repeat(60_000);
  const tiny = 'data:image/jpeg;base64,/9j/';
  let attempts = 0;
  const ok = avatarPicker({ compressDataUrl: async (url, opts) => {
    attempts++;
    assert.equal(url, raw);
    assert.equal(opts.maxBytes, 12 * 1024);
    return tiny;
  } });
  assert.equal(await ok._boundedAvatar(tiny), tiny);
  assert.equal(await ok._boundedAvatar('images/avatar/image.png'), 'images/avatar/image.png');
  ok.picker.choice = raw;
  await ok.chooseAvatar();
  assert.equal(attempts, 1);
  assert.deepEqual(ok.writes, [[tiny, 'joueur']]);

  for (const result of [raw, '', 'data:,']) {
    const fail = avatarPicker({ compressDataUrl: async () => result });
    fail.picker.choice = raw;
    await fail.chooseAvatar();
    assert.equal(fail.writes.length, 0);
    assert.match(fail.getMessage(), /Impossible/);
    assert.equal(fail.picker.dialog.isConnected, true);
    assert.equal(fail.picker.apply.disabled, false);
  }
});

test('avatar : ne pas écraser le compte suivant si on ferme pendant la préparation de l’image', async () => {
  let finish;
  const test = avatarPicker({ compressDataUrl: () => new Promise(resolve => { finish = resolve; }) });
  test.picker.choice = 'data:image/png;base64,' + 'A'.repeat(15_000);
  const saving = test.chooseAvatar();
  test.closeAvatarPicker();
  finish('data:image/jpeg;base64,/9j/');
  await saving;
  assert.equal(test.writes.length, 0);
});

test('avatar : recadrer conserve une URL intacte sans modification, sinon utilise uniquement le cadre', () => {
  const { _avatarSource } = avatarPicker();
  const view = { offX: 0, offY: -.25, imgW: 1, imgH: 1.5 };
  const state = {
    choice: 'portrait.png', reframing: true,
    crop: { getCropParams: () => view, getZoomRatio: () => 1, getBase64: () => 'miniature' },
  };
  assert.equal(_avatarSource(state), 'portrait.png');
  view.offY = -.35;
  assert.equal(_avatarSource(state), 'miniature');
  state.crop.getCropParams = () => null;
  assert.equal(_avatarSource(state), null);
});

test('avatar : le dépôt et le collage utilisent le premier fichier, la recherche accepte toujours le texte', async () => {
  const handlers = {};
  const images = [];
  const { _bindAvatarFiles, _importAvatar, picker, getMessage } = avatarPicker();
  const file = { type: 'image/png', size: 4000 };
  _bindAvatarFiles({
    addEventListener(name, fn) { handlers[name] = fn; },
    classList: { remove() {} },
  }, img => images.push(img));
  let canceled = 0;
  const preventDefault = () => { canceled++; };
  handlers.paste({ clipboardData: { files: [] }, preventDefault });
  assert.equal(canceled, 0);
  handlers.paste({ clipboardData: { files: [file] }, preventDefault });
  handlers.drop({ dataTransfer: { files: [file, file] }, preventDefault });
  assert.deepEqual(images, [file, file]);
  assert.equal(canceled, 2);
  picker.tab = 'app';
  await _importAvatar(picker, { type: 'image/svg+xml', size: 40 });
  assert.match(getMessage(), /JPG/);
  await _importAvatar(picker, { ...file, size: 13 * 1024 * 1024 });
  assert.match(getMessage(), /12 Mo/);
});

test('avatar : le cache ne mélange ni les joueurs ni les galeries de deux aventures', async () => {
  const fetched = [], galleries = [];
  const test = avatarPicker({
    STATE: { adventure: { id: 'a' }, adventures: [{ id: 'a' }, { id: 'b' }] },
    getCachedCollection: () => [{ id: 'c', uid: 'moi', photo: 'portrait' }, { uid: 'autre' }],
    loadCharsForAdventure: async id => { fetched.push(id); return [{ id: 'c', uid: 'moi', photo: 'ailleurs' }]; },
    loadCharacterPortraits: async id => { galleries.push(id); return [{ photo: 'portrait' }, { photo: 'autre-photo' }]; },
  });
  const groups = await test._loadAllOwnCharacters('moi');
  assert.deepEqual(fetched, ['b']);
  const rows = await Promise.all(groups.map(test._accountPortraits));
  assert.deepEqual(rows.flat().map(c => c.url), ['portrait', 'autre-photo', 'ailleurs']);
  assert.deepEqual(galleries, ['c']);
  await test._loadAllOwnCharacters('moi', { strict: true });
  assert.deepEqual(fetched, ['b', 'a', 'b']);
});
