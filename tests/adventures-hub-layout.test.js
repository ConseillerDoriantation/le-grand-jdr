import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../assets/js/features/aventures.js', import.meta.url), 'utf8');
const core = readFileSync(new URL('../assets/js/core/adventure.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../assets/css/adventure-hub.css', import.meta.url), 'utf8');

test('le répertoire et la fiche se partagent la largeur puis alternent sur mobile', () => {
  for (const action of ['_advFilter', '_advSearch', '_advSort', '_advSelect', '_advCloseDetail']) {
    assert.ok(source.includes('="' + action + '"'), action);
  }
  assert.match(css, /\.av-split\s*\{[^}]*grid-template-columns:\s*clamp\([^)]+\) minmax\(0, 1fr\)/);
  assert.match(css, /\.av-rows, \.av-sheet\s*\{\s*overflow-y: auto/);
  assert.match(css, /@container avhub[\s\S]*:not\(\.has-detail, \.is-solo\) \.av-sheet/);
  assert.match(css, /\.has-detail:not\(\.is-solo\) :is\(\.av-directory,[^}]+display: none/);
  assert.match(source, /setRouteSub\('aventures', button\.dataset\.id\)/);
  assert.match(source, /app:route-sub-changed/);
});

test('en-tête et gestion partagent les mêmes commandes compactes, y compris les actions sensibles', () => {
  const header = source.slice(source.indexOf('<div class="av-header-actions">'), source.indexOf('</header>', source.indexOf('<div class="av-header-actions">')));
  for (const action of ['_advRefreshInvitations', '_advCreateFromBackup', 'openCreateAdventureModal']) {
    assert.ok(header.includes('data-action="' + action + '"'), action);
  }
  assert.match(css, /\.av-btn, \.av-link-btn[^}]*min-height:\s*34px[^}]*var\(--control-radius\)/);
  assert.match(css, /\.av-btn\.is-quiet\s*\{[^}]*background:\s*transparent/);
  assert.match(css, /\.av-btn\.is-primary\s*\{[^}]*background:\s*var\(--action\)[^}]*var\(--on-action\)/);
  assert.match(css, /\.av-btn\.is-danger\s*\{[^}]*color:\s*var\(--crimson-tx\)/);
});

test('les comptes et le personnage favori utilisent leurs portraits dans le répertoire', () => {
  assert.match(source, /avatarSrcOf\(profile\)/);
  assert.match(source, /getDefaultCharForUser\(cachedCharacters, uid\)/);
  assert.match(source, /characterAvatarHtml/);
  assert.match(source, /class="av-row-role"[^}]*_characterAvatar\(char\)/);
  assert.match(css, /\.av-row-role[^{]*\{[^}]*display:\s*flex/);
  assert.match(source, /adv\?\.id === STATE\.adventure\?\.id \? getCachedCollection\('characters'\)/);
});

test('consulter une autre fiche ne change pas la table sans activation explicite', () => {
  const select = source.slice(source.indexOf('function _selectAdventure('), source.indexOf('function _updateDirectory('));
  assert.ok(select.includes('_renderDetail(adv)'));
  assert.doesNotMatch(select, /pickAdventure\(|selectAdventure\(adv\)|navigate\(/);
  assert.match(source, /data-action="pickAdventure" data-id=/);
  assert.match(source, /canManage \? [^\n]+Gérer/);
  assert.match(source, /av-detail-actions[\s\S]{0,300}av-btn is-primary/);
  assert.match(css, /\.av-detail-actions > \.av-btn\s*\{\s*flex: 1 1 0/);
});

test('une aventure sans prochaine séance reste affichable', () => {
  assert.match(source, /const source = raw && typeof raw === 'object' \? raw : \{\}/);
  assert.match(source, /if \(!value\) return null/);
});

test('la prochaine séance vient du document Agenda partagé et respecte la visibilité', () => {
  assert.match(source, /watchPageDoc\('adventures-agenda-session', 'agenda_session', 'next', 'aventures'/);
  assert.match(source, /agendaSessionsFromDoc\(_hub\.agendaSession\)/);
  assert.match(source, /isAgendaSessionUpcoming\(session, _todayIso\(\)\)/);
  assert.match(source, /session\.participantUids\.includes\(uid\)/);
  assert.match(source, /session\.slotLabel \? ' · ' \+ session\.slotLabel/);
});

test('une modification de l’identité refusée conserve la protection de la saisie', () => {
  const save = source.slice(source.indexOf('async function saveAdventureMeta'), source.indexOf('async function archiveAdventure'));
  assert.match(save, /if \(!nom\)[^}]*return false/);
  assert.match(save, /catch \(error\)[^}]*return false/);
  assert.match(source, /type="radio"[^>]+data-change="_advPickColor"/);
  assert.ok(source.includes('data-modal-draft-scope="adventure:edit:${id}"'));
  assert.ok(source.includes('data-modal-draft-scope="adventure:create"'));
  assert.match(source, /app:modal-draft-restored[\s\S]{0,150}_manageTab\('presentation'\)/);
  assert.match(source, /data-action="_advDelete"[^>]*disabled>/);
  assert.match(source, /typed !== String\(adv\.nom/);
});

test('les modales Aventures utilisent aperçu vivant, couleurs et onglets latéraux', () => {
  assert.match(source, /_advCreatePreview/);
  assert.match(source, /_advPickColor/);
  for (const tab of ['presentation', 'members', 'pages', 'backup', 'danger']) {
    assert.match(source, new RegExp("\\['" + tab + "'"));
  }
  assert.match(css, /\.av-manage-layout\s*\{[\s\S]*grid-template-columns:\s*\d+px minmax\(0, 1fr\)/);
  assert.match(source, /pane\.hidden = pane\.dataset\.pane !== tab/);
  assert.match(css, /@container avdialog[\s\S]*grid-template-columns: repeat\(5, minmax\(0, 1fr\)\)/);
  assert.match(css, /\.adv-manage-v3\) \[hidden\] \{ display: none !important/);
});

test('le rendu n ajoute aucune lecture par aventure ou par membre', () => {
  assert.doesNotMatch(source, /from ['"]\.\.\/config\/firebase\.js['"]/);
  assert.doesNotMatch(source, /\bloadCollection\b|\bgetDocData\b|\bsubscribeCollection\b/);
  assert.match(source, /memberProfiles/);
  assert.match(source, /invitationsPromise/);
});

test('couleur et archivage passent par la couche métier existante', () => {
  assert.match(core, /createAdventure\(\{\s*nom,\s*emoji[^}]*color/);
  assert.match(core, /updateAdventureMeta\(adventureId,\s*\{[^}]*color,\s*status/);
  assert.match(core, /\['active',\s*'archived'\]\.includes\(status\)/);
  assert.match(source, /updateAdventureMeta\(advId,\s*\{\s*status:/);
});

test('la nouvelle page ne réintroduit aucun emblème emoji', () => {
  assert.doesNotMatch(source, /\p{Extended_Pictographic}/u);
  assert.match(source, /_monogram/);
});

test('l’export ne lit les discussions des hauts-faits que sur demande', () => {
  const data = readFileSync(new URL('../assets/js/data/firestore.js', import.meta.url), 'utf8');
  assert.match(data, /exportAdventure\(advId, \{ includeLog = false, includeDiscussions = false \} = \{\}\)/);
  assert.match(data, /const discussions = !includeDiscussions \? \[\] :/);
  assert.match(source, /id="adv-export-discussions"(?![^>]*checked)/);
  assert.match(source, /exportAdventure\(advId, \{ includeDiscussions \}\)/);
  // Le fichier et le toast signalent une sauvegarde sans discussions ou partielle.
  assert.match(data, /const omitted = failedCols\.map\(col => `\$\{col\}:error`\);/);
  assert.match(data, /failedCols\.push\(col\);/);
  assert.match(data, /let discussionsFailed = includeDiscussions && failedCols\.some\(/);
  assert.match(source, /sauvegarde PARTIELLE/);
  assert.doesNotMatch(source, /copie complète de la campagne/);
});
