// ══════════════════════════════════════════════════════════════════════════════
// CONSOLE MJ — page lazy (chargée à la 1re visite via FEATURE_MAP).
// Extraite de pages.js : réservée au MJ, inutile au démarrage des joueurs.
// ══════════════════════════════════════════════════════════════════════════════
import { isTypingTarget } from '../shared/typing-target.js';
import { STATE } from '../core/state.js';
import { registerActions, dispatchAction } from '../core/actions.js';
import { loadCollection, loadCollectionWhere, getCachedCollection, subscribeCollection, updateInCol, deleteFromCol, getCurrentAdventureId, readAdventureCleanupRecords, commitAdventureCleanup } from '../data/firestore.js';
import { _esc, _norm, plural } from '../shared/html.js';
import { isFeatureEnabled } from '../shared/features.js';
import { showNotif, notifySaveError } from '../shared/notifications.js';
import { confirmModal, openModal, closeModalDirect } from '../shared/modal.js';
import { getRouteSub, setRouteSub } from '../shared/route.js';
import { captureViewContext, restoreViewContext } from '../shared/view-context.js';
import { resolveAvatarUrl } from '../shared/avatar.js';
import { dedupeQuestParticipants, questParticipantFromChar } from '../shared/participants.js';
import { planQuestCharacterCleanup } from '../shared/character-removal.js';
import { loadAllUsers, relinkPlayerAccount } from '../core/adventure.js';
import { lsJson } from '../shared/local-storage.js';
import { trySave } from '../shared/crud.js';
import { charSession } from '../shared/char-session.js';
import { characterPortraitContent } from '../shared/portraits.js';
import { spellPlayDiff } from '../shared/spell-validation.js';
import { getArmorSetData } from '../shared/equipment-utils.js';
import { recipeRunes } from '../shared/rune-forge.js';
import { spellCastFacts, spellFacts, spellEffectLines } from './characters/spell-facts.js';
import { noyauTypesFor, spellCostText } from './characters/spells-calc.js';
import { pendingSpellRows, reviewPendingSpells, filterPlayers, inboxGroups, indexRequests, matching } from './admin-console-model.js';
import { sortCharactersForDisplay } from '../shared/char-stats.js';
import PAGES from './pages.js';

async function _adminRelinkPlayer(oldUid, newUid, name = '') {
  if (!STATE.adventure?.id || !oldUid || !newUid || oldUid === newUid) {
    showNotif('Aventure ou joueur introuvable.', 'error');
    return;
  }
  const ok = await confirmModal(
    `Réassocier automatiquement <b>${_esc(name || newUid)}</b> ?<br><br><span style="opacity:.8;font-size:.88em">Cette action transfère l'accès à l'aventure et les personnages de l'ancien compte détecté vers ce compte.</span>`,
    { title: 'Réassocier le joueur', confirmLabel: 'Réassocier', danger: false, compact: true }
  );
  if (!ok) return;
  try {
    const { migrated } = await relinkPlayerAccount(STATE.adventure.id, oldUid, newUid);
    showNotif(`Compte réassocié — ${migrated} personnage(s) transféré(s).`, 'success');
    await PAGES.admin();
  } catch (e) {
    showNotif(e.message || 'Échec de la réassociation.', 'error');
  }
}

// ── Fusion des comptes en double (MJ) ────────────────────────────────────────
// Le MJ choisit le compte à GARDER ; les autres UID (même email) sont fusionnés
// dedans : personnages transférés + retrait de l'aventure (relinkPlayerAccount)
// puis suppression de leur doc `users`. accountRelinks est posé → le fantôme ne
// peut plus se ré-inscrire (cf. auto-rattachement dans core/adventure.js).
let _mergeDupUids = [];
async function _adminMergeDuplicate(uidsCsv, email = '') {
  if (!STATE.adventure?.id) return;
  const uids = String(uidsCsv || '').split(',').map(s => s.trim()).filter(Boolean);
  if (uids.length < 2) { showNotif('Rien à fusionner.', 'info'); return; }
  _mergeDupUids = uids;

  const users = _cmjState.sources?.users || await loadAllUsers();
  const byId  = new Map(users.map(u => [u.id, u]));
  const chars = STATE.characters || [];
  const cc    = (uid) => chars.filter(c => c.uid === uid).length;
  const adv   = STATE.adventure;
  const memberUids = new Set([...(adv.admins || []), ...(adv.players || []), ...(adv.accessList || [])]);
  const label = (uid) => byId.get(uid)?.pseudo || byId.get(uid)?.email || `UID ${uid.slice(0, 6)}…`;
  // Survivant suggéré : le plus de personnages, puis un membre.
  const suggested = [...uids].sort((a, b) =>
    (cc(b) - cc(a)) || ((memberUids.has(b) ? 1 : 0) - (memberUids.has(a) ? 1 : 0)))[0];

  const rows = uids.map(uid => `
    <label class="mj-account">
      <input type="radio" name="merge-survivor" value="${_esc(uid)}" ${uid === suggested ? 'checked' : ''}>
      <span><b>${_esc(label(uid))}</b>
        <span>${plural(cc(uid), 'personnage')}${memberUids.has(uid) ? ' · Membre' : ''}${byId.has(uid) ? '' : ' · Profil introuvable'}</span>
        <code>${_esc(uid)}</code>
      </span>
    </label>`).join('');

  openModal('Fusionner les comptes en double', `
    <div class="modal-confirm-compact mj-merge">
      <div id="cm-message">
        <p>Plusieurs comptes utilisent l’adresse <b>${_esc(email)}</b>.</p>
        <fieldset><legend>Compte à conserver</legend>${rows}</fieldset>
        <p class="mj-warning"><b>Cette action est irréversible.</b> Les personnages seront transférés au compte choisi. Les autres comptes seront retirés de l’aventure puis supprimés.</p>
      </div>
      <footer>
        <button type="button" data-action="_adminMergeDuplicateCancel" data-modal-initial-focus>Annuler</button>
        <button type="button" class="danger" data-action="_adminMergeDuplicateConfirm">Fusionner</button>
      </footer>
    </div>`);
}

async function _adminMergeDuplicateConfirm() {
  const survivor = document.querySelector('input[name="merge-survivor"]:checked')?.value;
  if (!survivor || _mergeDupUids.length < 2) return;
  const ghosts = _mergeDupUids.filter(u => u !== survivor);
  closeModalDirect();
  try {
    let migrated = 0;
    for (const g of ghosts) {
      const r = await relinkPlayerAccount(STATE.adventure.id, g, survivor);
      migrated += r?.migrated || 0;
      try { await deleteFromCol('users', g); } catch (_) { /* doc déjà absent */ }
    }
    _mergeDupUids = [];
    showNotif(`Fusion effectuée — ${ghosts.length} compte(s) absorbé(s), ${migrated} perso(s) transféré(s).`, 'success');
    await PAGES.admin();
  } catch (e) {
    showNotif(e.message || 'Échec de la fusion.', 'error');
  }
}

async function _adminRepairQuestParticipants(removedId = '') {
  const adv = STATE.adventure;
  const adventureId = getCurrentAdventureId();
  if (!STATE.isAdmin || !adventureId || adv?.id !== adventureId || removedId.includes('/')) return;
  const ok = await confirmModal(
    removedId
      ? 'Vérifier que ce personnage a bien été supprimé, puis le retirer des groupes et missions qui le référencent ? Les autres participants et les groupes seront conservés.'
      : 'Réparer les participants de quête ? Les comptes réassociés seront corrigés, les doublons retirés et les personnages absents retirés des groupes et de la Trame.',
    { title: 'Réparer les quêtes', confirmLabel: 'Réparer', danger: false, compact: true }
  ).catch(() => false);
  if (!ok || getCurrentAdventureId() !== adventureId || !STATE.isAdmin) return;

  const read = (col, opts) => readAdventureCleanupRecords(adventureId, col, opts);
  try {
    let changes;
    if (removedId) {
      // Une alerte peut venir d'un cache incomplet : aucune suppression tant
      // que le serveur ne confirme pas que la fiche est effectivement absente.
      if (await read('characters', { id: removedId })) {
        showNotif('Cette fiche existe toujours. Aucun lien n’a été retiré.', 'info');
        return;
      }
      const [quests, story] = await Promise.all([read('quests'), read('story')]);
      changes = planQuestCharacterCleanup([removedId], { quests, story });
    } else {
      const [characters, quests] = await Promise.all([read('characters'), read('quests')]);
      const charById = new Map(characters.map(char => [char.id, char]));
      const removedIds = new Set(quests.flatMap(q => Array.isArray(q.participants) ? q.participants : [])
        .map(p => p?.charId).filter(id => typeof id === 'string' && id && !charById.has(id)));
      const story = removedIds.size ? await read('story') : [];
      const references = planQuestCharacterCleanup(removedIds, { quests, story });
      const byQuest = new Map(references.filter(change => change.col === 'quests').map(change => [change.id, change]));
      const memberUids = new Set([adv.createdBy, ...(adv.accessList || []), ...(adv.players || []), ...(adv.admins || [])].filter(Boolean));
      const accountRelinks = adv.accountRelinks || {};
      for (const q of quests) {
        const before = byQuest.get(q.id)?.data.participants || q.participants;
        if (!Array.isArray(before) || !before.length) continue;
        const normalized = before.flatMap(p => {
          if (typeof p === 'string') return [p];
          if (!p || typeof p !== 'object') return [];
          const char = charById.get(p.charId);
          const uid = char?.uid || accountRelinks[p.uid] || p.uid || '';
          if (!uid || Object.hasOwn(accountRelinks, uid) || !memberUids.has(uid)) return char ? [p] : [];
          return [p.uid === uid ? p : char ? { ...p, ...questParticipantFromChar(char, uid) } : { ...p, uid }];
        });
        const deduped = new Set(dedupeQuestParticipants(normalized));
        const after = normalized.filter(p => typeof p === 'string' || deduped.has(p));
        if (JSON.stringify(before) !== JSON.stringify(after)) byQuest.set(q.id, { type: 'update', col: 'quests', id: q.id, data: { participants: after } });
      }
      changes = [...byQuest.values(), ...references.filter(change => change.col === 'story')];
    }
    await commitAdventureCleanup(adventureId, changes, { label: 'Réparation des participants de quête' });
    const groups = changes.filter(change => change.col === 'quests').length;
    const missions = changes.length - groups;
    showNotif(changes.length ? `Réparation terminée · ${groups} groupe(s), ${missions} mission(s).` : 'Aucune référence à réparer.', changes.length ? 'success' : 'info');
    if (STATE.currentPage === 'admin' && getCurrentAdventureId() === adventureId && isActive(_cmjState.sources)) {
      const sources = _cmjState.sources;
      const patches = new Map(changes.filter(x => x.col === 'quests').map(x => [x.id, x.data]));
      sources.quests = sources.quests.map(q => patches.has(q.id) ? { ...q, ...patches.get(q.id) } : q);
      rebuild(sources);
    }
    return true;
  } catch (error) {
    console.warn('[admin-console] réparation des participants', error);
    notifySaveError(error);
  }
}

async function _adminRepairVttData() {
  const sources = _cmjState.sources;
  if (!isActive(sources)) return;
  const ok = await confirmModal(
    `Réparer les données VTT sûres ?<br><br><span style="opacity:.8;font-size:.88em">Resynchronise les propriétaires de tokens avec les personnages, retire les délégations vers des comptes invalides et supprime les doublons de tokens en réserve.</span>`,
    { title: 'Réparer le VTT', confirmLabel: 'Réparer', danger: false, compact: true }
  ).catch(() => false);
  if (!ok || !isActive(sources)) return;

  const adv = STATE.adventure || {};
  const memberUids = new Set([adv.createdBy, ...(adv.accessList || []), ...(adv.players || []), ...(adv.admins || [])].filter(Boolean));
  const absorbedUids = new Set(Object.keys(adv.accountRelinks || {}));
  const charById = new Map((STATE.characters || []).map(c => [c.id, c]));
  let tokens;
  try {
    tokens = await loadCollection('vttTokens', { throwOnError: true });
  } catch (error) {
    console.warn('[console] vérification des jetons', error);
    showNotif('Impossible de vérifier les jetons. Réessaie dans un instant.', 'error');
    return;
  }
  if (!isActive(sources)) return;
  const reserveSeen = new Map();
  const toDelete = [];
  const updates = [];

  for (const t of tokens || []) {
    if (!t?.id) continue;
    const patch = {};
    if (t.characterId) {
      const char = charById.get(t.characterId);
      if (char && (t.ownerId || null) !== (char.uid || null)) patch.ownerId = char.uid || null;
    }
    if (Array.isArray(t.controlDelegates)) {
      const next = [...new Set(t.controlDelegates.filter(uid => uid && memberUids.has(uid) && !absorbedUids.has(uid)))];
      if (JSON.stringify(next) !== JSON.stringify(t.controlDelegates)) patch.controlDelegates = next;
    }
    const reserveKey = t.characterId ? `c:${t.characterId}` : t.npcId ? `n:${t.npcId}` : '';
    if (reserveKey && !t.pageId) {
      if (reserveSeen.has(reserveKey)) { toDelete.push(t.id); continue; }
      else reserveSeen.set(reserveKey, t.id);
    }
    if (Object.keys(patch).length) updates.push({ id: t.id, patch });
  }

  // Répercuter uniquement les écritures confirmées, même en cas d'échec partiel.
  const corrected = new Map();
  const removed = new Set();
  const results = await Promise.allSettled([
    ...updates.map(async ({ id, patch }) => {
      await updateInCol('vttTokens', id, patch);
      corrected.set(id, patch);
    }),
    ...toDelete.map(async id => {
      await deleteFromCol('vttTokens', id);
      removed.add(id);
    }),
  ]);
  if (!isActive(sources)) return;
  sources.vttTokens = tokens.filter(t => t && ['player','npc'].includes(t.type) && !removed.has(t.id))
    .map(t => corrected.has(t.id) ? { ...t, ...corrected.get(t.id) } : t);
  const error = results.find(r => r.status === 'rejected');
  const total = corrected.size + removed.size;
  if (error) notifySaveError(error.reason);
  else showNotif(total ? `${plural(total, 'correction')} VTT ${total === 1 ? 'appliquée' : 'appliquées'}.` : 'Aucune donnée VTT à réparer.', total ? 'success' : 'info');
  rebuild(sources);
}

// Une seule file pour l'accueil, la relecture et les lignes du registre.
const SECTIONS = [
  ['sorts', 'Sorts à valider', 'sparkles'],
  ['comptes', 'Comptes', 'user'],
  ['persos', 'Personnages', 'scroll'],
  ['quetes', 'Quêtes', 'compass'],
  ['vtt', 'Table virtuelle', 'layers'],
];
const TABS = ['settings', 'todo', 'players'];
const SEARCH_LABELS = {
  settings: 'Rechercher un réglage',
  todo: 'Rechercher une demande',
  players: 'Rechercher un joueur ou un personnage',
};
const _cmjState = {
  vm: null, tab: 'settings', query: { settings: '', todo: '', players: '' },
  selected: '', expanded: '', inbox: 'all', drafts: new Map(), views: {}, pending: false, sort: 'name', pins: [],
};
const ic = id => `<svg class="cmj-ic" aria-hidden="true"><use href="./assets/img/icons.svg#icon-${id}"></use></svg>`;
const pinKey = () => `cmj-pins:${STATE.user?.uid}:${STATE.adventure?.id}`;
const tabLink = (tab, text, cls = 'cmj-nav') => `<button type="button" class="${cls}" data-nav-page="admin" data-nav-sub="${tab}" data-action="cmjNavigate">${text}</button>`;
const portrait = c => `<span class="cmj-av" aria-hidden="true">${characterPortraitContent(c)}</span>`;
function accountAvatar(player) {
  const avatar = player.avatar
    ? `<img loading="lazy" decoding="async" alt="" src="${_esc(player.avatar)}">`
    : _esc(Array.from(player.pseudo || '?')[0].toUpperCase());
  return `<span class="cmj-av" aria-hidden="true">${avatar}</span>`;
}
function renderBar() {
  return `<header class="cmj-bar">
    <nav aria-label="Console MJ">
      ${tabLink('settings', ic('cog') + ' Réglages')}
      ${tabLink('todo', ic('clipboard') + ' À traiter <span class="cmj-count"></span>')}
      ${tabLink('players', ic('users') + ' Joueurs')}
    </nav>
    <label class="cmj-search">${ic('search')}
      <input type="search" data-input="cmjSearch" data-no-persist-view autocomplete="off">
      <kbd aria-hidden="true">/</kbd>
    </label>
  </header>`;
}
function empty(text, reset = false) {
  return `<div class="cmj-empty" role="status">${text}${reset ? '<button type="button" class="cmj-text" data-action="cmjReset">Réinitialiser</button>' : ''}</div>`;
}

// ── Accueil : index des règles et aperçu des demandes ──
function settingButton(item, quick = false) {
  const pinned = _cmjState.pins.includes(item.fn);
  const title = _esc(item.t);
  const label = `${pinned ? 'Retirer des accès rapides' : 'Épingler'} : ${title}`;
  return `<div class="cmj-setting${quick ? ' is-quick' : ''}">
    <button type="button" class="cmj-tool" aria-haspopup="dialog" data-action-keep-focus data-action="_adminLazyOpen" data-fn="${item.fn}" data-module="${item.mod}" title="${_esc(item.s)}">
      ${quick ? ic(item.ic) : ''}<span>${title}</span>${quick ? '' : ic('chevron-right')}
    </button>
    <button type="button" data-action="cmjPin" data-fn="${item.fn}" class="cmj-pin" aria-label="${label}" title="${label}" aria-pressed="${pinned}">${ic('pin')}</button>
  </div>`;
}

function renderRules() {
  const { vm, pins, query } = _cmjState;
  const match = matching(query.settings);
  const all = vm.settings.flatMap(g => g.items);
  const shortcuts = pins.map(key => all.find(x => x.fn === key)).filter(Boolean);
  const groups = vm.settings.map(g => {
    const items = g.items.filter(x => match(g.label, x.t, x.s, x.keywords));
    if (!items.length) return '';
    return `<section class="cmj-rule-group">
      <h2>${ic(g.icon)}<span>${_esc(g.label)}</span></h2>
      <div>${items.map(item => settingButton(item)).join('')}</div>
    </section>`;
  }).join('');
  return `${query.settings.trim() ? '' : `<div class="cmj-quick">
    <strong>Accès rapides</strong>
    <div class="cmj-setting is-quick"><button type="button" class="cmj-tool" aria-haspopup="dialog" data-action="openRecovery">${ic('trash')} Corbeille</button></div>
    ${shortcuts.map(x => settingButton(x, true)).join('') || '<span>Épingle un réglage pour le retrouver ici.</span>'}
  </div>`}
  ${groups || empty('Aucun réglage ne correspond à la recherche.', true)}`;
}

function requestVisual(i) {
  const player = _cmjState.vm.byUid.get(i.uid);
  return i.char ? portrait(i.char)
    : player ? accountAvatar(player) : `<span class="cmj-av" aria-hidden="true">${ic(i.icon)}</span>`;
}

function requestRow(i) {
  return `<button type="button" class="cmj-request" data-action="cmjSelect" data-request="${_esc(i.id)}"
      data-nav-page="admin" data-nav-sub="todo">
    ${requestVisual(i)}
    <span><strong>${_esc(i.title)}</strong><small>${_esc(i.who || i.detail)}</small></span>
    ${ic('chevron-right')}
  </button>`;
}

function renderPeople() {
  const { players } = _cmjState.vm;
  return `<section class="cmj-people">
    <header>
      <h3>Joueurs</h3>
      ${tabLink('players', 'Gérer les joueurs ' + ic('arrow-right'), 'cmj-text')}
    </header>
    <div>${players.slice(0,6).map(p => `<button type="button" data-action="cmjShowPlayer" data-uid="${_esc(p.uid)}" title="${_esc(p.pseudo)}" aria-label="Voir ${_esc(p.pseudo)}">${accountAvatar(p)}</button>`).join('')}</div>
  </section>`;
}

// L'accueil ne montre qu'un aperçu. La file complète occupe toute la page.
function renderQueue(items) {
  const groups = SECTIONS.map(([key, title]) => {
    const group = items.filter(i => i.sec === key);
    if (!group.length) return '';
    return `<section class="cmj-batch"><h3>${title}</h3>
      ${group.map(requestRow).join('')}</section>`;
  }).join('');
  return `<aside class="cmj-list" data-scroll-key="cmj-queue" aria-label="Demandes en attente">
    <h2>${tabLink('todo', 'Demandes en attente ' + ic('arrow-right'))}</h2>
    ${groups || empty('Aucune demande en attente.')}
    ${renderPeople()}
  </aside>`;
}

function requestActions(i) {
  const hasDraft = _cmjState.drafts.has(i.id);
  return `<div class="cmj-actions">
    ${hasDraft ? '' : `<button type="button" class="cmj-btn is-main" ${i.attrs}>${_esc(i.act)}</button>`}
    ${i.spell ? `<button type="button" class="cmj-text" data-action="cmjSelect" data-request="${_esc(i.id)}"
      data-nav-page="admin" data-nav-sub="todo">${hasDraft ? 'Reprendre la note' : 'Relire'}</button>` : ''}
  </div>`;
}

function spellInfo(i) {
  const { facts, effect, runes, effects } = describeSpell(i);
  const counts = new Map();
  runes.forEach(r => counts.set(r, (counts.get(r) || 0) + 1));
  const reviewed = i.spell.source.mjReviewed;
  const changes = reviewed?.play && spellPlayDiff(reviewed.play, i.spell.source, { stateLabel: _cmjState.sources.stateLabel });
  const description = String(effect || '').trim();
  const long = description.length > 300 || description.split('\n').length > 4;
  const excerpt = description.replace(/\s+/g,' ');
  const extra = facts.filter(f => f.kind !== 'range' && (f.k !== 'Coût' || f.v.includes('réduction')));
  const text = description ? `<p>${_esc(description)}</p>` : '';
  return `${changes ? `<div class="cmj-changes">
    <strong>Depuis ${reviewed.verdict === 'no' ? 'le dernier refus' : 'la dernière validation'}</strong>
    ${changes.length ? changes.map(d => `<span>${_esc(d.label)} : <s>${_esc(d.before)}</s> → <b>${_esc(d.after)}</b></span>`).join('')
      : '<span>Aucun changement en jeu.</span>'}
  </div>` : ''}
  <div class="cmj-spell-info">
    <div>
      ${long ? `<details class="cmj-description">
        <summary><span>${_esc(excerpt.slice(0,170))}${excerpt.length > 170 ? '…' : ''}</span>
          <strong>Lire la suite</strong><strong>Réduire le texte</strong></summary>${text}
      </details>` : text}
      ${effects.length ? `<ul class="cmj-effects">${effects.map(line => `<li>${_esc(line)}</li>`).join('')}</ul>` : ''}
      ${!description && !effects.length ? '<p>Aucun effet renseigné.</p>' : ''}
      ${counts.size ? `<div class="cmj-runes">${ic('sparkles')}<span>${[...counts].map(([r,n]) => _esc(r) + (n > 1 ? ` ×${n}` : '')).join(' · ')}</span></div>` : ''}
    </div>
    <dl>${extra.map(f => `<div><dt>${_esc(f.k)}</dt><dd>${_esc(f.v)}</dd></div>`).join('')}</dl>
  </div>`;
}

function renderReview(i) {
  const draft = _cmjState.drafts.get(i.id);
  const note = draft?.text ?? i.spell.source.mjNotes ?? '';
  return `<div class="cmj-review" id="cmj-review">
    <div class="cmj-review-info">${spellInfo(i)}</div>
    <div class="cmj-feedback">
      <div class="cmj-feedback-label">
        <label for="cmj-feedback">Note au joueur <span>(facultative)</span></label>
        <button type="button" class="cmj-text" data-action="cmjSheet" data-request="${_esc(i.id)}">Voir la fiche ${ic('arrow-right')}</button>
      </div>
      <textarea id="cmj-feedback" rows="1" data-input="cmjFeedback" data-no-persist-view
        data-request="${_esc(i.id)}" placeholder="Indiquer un ajustement, préciser une règle…">${_esc(note)}</textarea>
      <div class="cmj-actions">
        <button type="button" class="cmj-btn is-decline" data-action="cmjDecline" data-request="${_esc(i.id)}">Refuser</button>
        <button type="button" class="cmj-btn is-main" ${i.attrs}>${ic('check')} Valider</button>
      </div>
    </div>
  </div>`;
}

function spellRow(i, pmDelta) {
  const open = _cmjState.selected === i.id;
  const { source: s, effect, runes } = i.spell;
  const price = spellCostText(s, pmDelta) || '—';
  const range = spellCastFacts(s, i.char)[0].v;
  const state = s.mjReviewed?.verdict === 'no' ? 'Corrigé' : s.mjReviewed ? 'Modifié' : '';
  const draft = _cmjState.drafts.has(i.id);
  const summary = String(effect || runes.join(' · ') || '').trim();
  return `<article class="cmj-entry${open ? ' is-open' : ''}">
    <div class="cmj-entry-line">
      <button type="button" class="cmj-spell-row" data-action="cmjSelect" data-request="${_esc(i.id)}"
        aria-expanded="${open}" ${open ? 'aria-controls="cmj-review"' : ''}>
        ${ic('chevron-right')}
        <span class="cmj-subject">
          <span><strong>${_esc(i.title)}</strong>${state ? `<small>${state}</small>` : ''}${draft && !open ? '<small>Note en cours</small>' : ''}</span>
          ${summary && !open ? `<span class="cmj-excerpt">${_esc(summary.slice(0,180))}${summary.length > 180 ? '…' : ''}</span>` : ''}
        </span>
        <span class="cmj-sender">${portrait(i.char)}
          <span><strong>${_esc(i.char.nom || 'Personnage')}</strong><span title="${_esc(i.owner)}">${_esc(i.owner)}</span></span>
        </span>
        <span class="cmj-price">${_esc(price)}</span><span class="cmj-range">${_esc(range)}</span>
      </button>
      ${open || draft
        ? `<button type="button" class="cmj-btn" data-action="cmjSelect" data-request="${_esc(i.id)}">${open ? 'Replier' : 'Reprendre'}</button>`
        : `<button type="button" class="cmj-btn is-approve" ${i.attrs} aria-label="Valider ${_esc(i.title)} de ${_esc(i.char.nom)}">${ic('check')} Valider</button>`}
    </div>
    ${open ? renderReview(i) : ''}
  </article>`;
}

function renderSpells(spells) {
  const discounts = new Map();
  const rows = spells.map(i => {
    if (!discounts.has(i.char)) discounts.set(i.char, getArmorSetData(i.char)?.modifiers?.spellPmDelta || 0);
    return spellRow(i, discounts.get(i.char));
  });
  const bulk = spells.length > 1 && !spells.some(i => _cmjState.drafts.has(i.id));
  return `<section class="cmj-work-group">
    <header>
      <h2>${ic('sparkles')}Sorts à valider</h2>
      ${bulk ? `<button type="button" class="cmj-text" data-action="cmjBulk" data-section="sorts">Valider les ${spells.length} sorts</button>` : ''}
    </header>
    <div class="cmj-labels" aria-hidden="true"><span>Sort</span><span>Personnage</span><span>Coût</span><span>Portée</span></div>
    ${rows.join('')}
  </section>`;
}

function renderChecks(checks) {
  const full = !_cmjState.query.todo.trim();
  const canRepairBoth = full && ['quetes','vtt'].every(sec => checks.some(i => i.sec === sec && i.auto));
  return `<section class="cmj-work-group">
    <header>
      <h2>${ic('shield')}À vérifier</h2>
      ${canRepairBoth ? '<button type="button" class="cmj-text" data-action="cmjRepairAll">Réparer les quêtes et la table</button>' : ''}
    </header>
    ${checks.map(i => `<article class="cmj-check" tabindex="-1" data-request="${_esc(i.id)}">
      <span class="cmj-kind">${ic(i.icon)}${_esc(i.group)}</span>
      <div class="cmj-check-info">${requestVisual(i)}
        <div><strong>${_esc(i.title)}</strong>
          <p>${_esc(i.detail)}${i.scene ? ' · ' + _esc(i.scene) : ''}</p>
        </div>
      </div>
      <button type="button" class="cmj-btn" ${i.attrs}${i.help ? ` title="${_esc(i.help)}"` : ''}>${_esc(i.act)}</button>
    </article>`).join('')}
  </section>`;
}

function renderInbox() {
  const { vm, query, inbox } = _cmjState;
  const groups = inboxGroups(vm.items, query.todo);
  const items = groups[inbox];
  const filters = [['all', 'Tout'], ['spells', 'Sorts'], ['checks', 'À vérifier']];
  const message = !vm.items.length ? 'Aucune demande en attente.'
    : query.todo.trim() ? 'Aucune demande ne correspond à cette recherche et à ce filtre.'
    : inbox === 'spells' ? 'Tous les sorts ont été traités.' : 'Aucune vérification en attente.';
  return `<div class="cmj-inbox" data-scroll-key="cmj-inbox">
    <header>
      <h1>Demandes en attente</h1>
      ${vm.items.length ? `<div class="cmj-tools" role="group" aria-label="Filtrer les demandes">
        ${filters.map(([id,label]) => `<button type="button" data-action="cmjScope" data-filter="${id}" aria-pressed="${id === inbox}">${label} <span>${groups[id].length}</span></button>`).join('')}
      </div>` : ''}
    </header>
    <div class="cmj-worklist" data-scroll-key="cmj-worklist">
      ${inbox !== 'checks' && groups.spells.length ? renderSpells(groups.spells) : ''}
      ${inbox !== 'spells' && groups.checks.length ? renderChecks(groups.checks) : ''}
      ${!items.length ? empty(message, !!vm.items.length) : ''}
    </div>
  </div>`;
}

// ── Registre : chaque demande reste sous le bon personnage ──
function playerStatus(p) {
  const { issues } = p;
  if (!issues.length) return '—';
  if (issues.every(i => i.spell)) return `<span class="cmj-dot"></span>${plural(issues.length, 'sort')} à valider`;
  if (issues.length > 1) return plural(issues.length, 'demande');
  const i = issues[0];
  return i.id.startsWith('nochar:') ? 'Fiche à créer' : i.sec === 'vtt' ? 'Jeton à vérifier' : _esc(i.title);
}

function inlineIssue(i) {
  const summary = i.spell && describeSpell(i);
  return `<div class="cmj-inline-issue"><div>
    <strong>${_esc(i.title)}</strong>
    ${summary ? `<span>${summary.facts.filter(f => f.k === 'Coût' || f.kind === 'range').map(f => _esc(f.v)).join('   ·   ')}</span>
      <p>${_esc(i.spell.effect || summary.effects.join(' · '))}</p>` : `<p>${_esc(i.detail)}</p>`}
    </div>${requestActions(i)}
  </div>`;
}

function expandedPlayer(p) {
  const account = p.issues.filter(i => !p.chars.includes(i.char));
  const contact = [p.email, p.sinceLabel && `Inscription : ${p.sinceLabel}`].filter(Boolean).join(' · ');
  const info = `<div class="cmj-contact"><strong>${_esc(p.pseudo)}</strong>${_esc(contact)}</div>`;
  const chars = p.chars.map(c => {
    const issues = p.issues.filter(i => i.char === c);
    const level = [c.classe, c.niveau && `Niveau ${c.niveau}`].filter(Boolean).join(' · ');
    return `<div class="cmj-line">
      <div class="cmj-identity">${portrait(c)}
        <div><strong>${_esc(c.nom || 'Sans nom')}</strong>${_esc(level)}
          <button type="button" class="cmj-text" data-action="_goToChar" data-id="${_esc(c.id)}">Voir la fiche</button>
        </div>
      </div>
      ${issues.length ? `<div>${issues.map(inlineIssue).join('')}</div>` : ''}
    </div>`;
  }).join('');
  return `<div class="cmj-expanded">
    ${chars}
    ${account.length || !p.chars.length ? `<div class="cmj-line">${info}<div>${account.map(inlineIssue).join('') || 'Aucun personnage'}</div></div>`
    : contact ? `<small>${_esc(contact)}</small>` : ''}
  </div>`;
}

function renderRoster() {
  const view = _cmjState;
  const players = filterPlayers(view.vm.players, { query: view.query.players, pending: view.pending, sort: view.sort });
  if (!players.length) return empty(view.query.players || view.pending ? 'Aucun joueur ne correspond à ces filtres.' : 'Aucun joueur.', !!view.query.players || view.pending);
  const sortBy = (sort, label, title) => `<button type="button" class="cmj-sort" data-action="cmjSort" data-sort="${sort}" title="${title}">${label}${view.sort === sort && sort !== 'name' ? ' ↓' : ''}</button>`;
  return `<div class="cmj-columns">
    <div>${sortBy('name', 'Joueur', 'Trier par nom')}
      <button type="button" data-action="cmjSort" data-sort="since" title="Dernières inscriptions" aria-label="Dernières inscriptions" aria-pressed="${view.sort === 'since'}">${ic('clock')}</button>
    </div>
    ${sortBy('role', 'Rôle', 'MJ en premier')}
    <span>Personnages</span>
    ${sortBy('requests', 'À traiter', 'Demandes les plus nombreuses')}
  </div>
  ${players.map(p => {
    const open = view.expanded === p.uid;
    return `<div class="cmj-member">
      <button type="button" class="cmj-person" data-action="cmjToggle" data-uid="${_esc(p.uid)}" aria-expanded="${open}">
        <span class="cmj-account">${accountAvatar(p)}<strong title="${_esc(p.pseudo)}">${_esc(p.pseudo)}</strong></span>
        <span class="cmj-role">${p.role === 'mj' ? 'MJ' : 'Joueur'}</span>
        <span class="cmj-characters">${p.chars.slice(0,2).map(c => `<span>${portrait(c)}<span>${_esc(c.nom || 'Sans nom')}</span></span>`).join('') || '<em>Aucun personnage</em>'}
          ${p.chars.length > 2 ? `<small>+${p.chars.length - 2}</small>` : ''}</span>
        <span class="cmj-status">${playerStatus(p)}</span>${ic('chevron')}
      </button>
      ${open ? expandedPlayer(p) : ''}
    </div>`;
  }).join('')}`;
}

function renderPlayers() {
  return `<div class="cmj-register" data-scroll-key="cmj-register">
    <header>
      <h1>Joueurs et personnages</h1>
      <div class="cmj-tools" role="group" aria-label="Filtrer les joueurs">
        <button type="button" data-action="cmjFilter" data-filter="all" aria-pressed="${!_cmjState.pending}">Tous</button>
        <button type="button" data-action="cmjFilter" data-filter="pending" aria-pressed="${_cmjState.pending}">Avec une demande</button>
      </div>
    </header>
    <div id="cmj-results" data-scroll-key="cmj-roster">${renderRoster()}</div>
  </div>`;
}

// Seule la zone sous les onglets change. Ne jamais aligner la console sur le
// haut de la fenêtre : le bandeau commun de l'application est au-dessus.
function _cmjRender() {
  const root = document.getElementById('main-content');
  if (!root || !_cmjState.vm || STATE.currentPage !== 'admin') return;
  const { tab, sources, vm, query } = _cmjState;
  let shell = root.querySelector('.cmj');
  if (!shell) {
    root.innerHTML = `<div class="cmj">${renderBar()}<div class="cmj-body"></div></div>`;
    shell = root.querySelector('.cmj');
  }
  const body = shell.querySelector('.cmj-body');
  const previous = body.dataset.tab;
  const switching = previous !== tab;
  if (previous && switching) _cmjState.views[previous] = captureViewContext(body);
  const context = switching ? _cmjState.views[tab] : captureViewContext(body, { includeFocus: true });
  body.dataset.tab = tab;
  shell.querySelectorAll('.cmj-bar .cmj-nav').forEach(button => {
    if (button.dataset.navSub === tab) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  const badge = shell.querySelector('.cmj-count');
  badge.textContent = vm.items.length;
  badge.classList.toggle('is-empty', !vm.items.length);
  const field = shell.querySelector('.cmj-search input');
  field.id = 'cmj-search-' + tab;
  field.placeholder = SEARCH_LABELS[tab];
  field.setAttribute('aria-label', SEARCH_LABELS[tab]);
  if (field.value !== query[tab]) field.value = query[tab];

  const notice = sources.missing.length
    ? `<div class="cmj-notice" role="status">Vérification incomplète : ${sources.missing.join(', ')}.
      <button type="button" class="cmj-text" data-action="cmjReload">Réessayer</button></div>` : '';
  const content = tab === 'settings' ? `<div class="cmj-split cmj-home" data-scroll-key="cmj-home">
      <div class="cmj-pane" data-scroll-key="cmj-rules">
        <h1>Règles de l’aventure</h1>
        <div id="cmj-results">${renderRules()}</div>
      </div>
      ${renderQueue(vm.items)}
    </div>` : tab === 'todo' ? `<div id="cmj-results">${renderInbox()}</div>` : renderPlayers();
  body.innerHTML = notice + content;
  // Restaurer avant la peinture, y compris si un abonnement rafraîchit la vue.
  restoreViewContext(body, context, { includeFocus: true });
}

function updateResults({ resetScroll = false } = {}) {
  const results = document.querySelector('.cmj #cmj-results');
  if (!results) return;
  const tab = _cmjState.tab;
  results.innerHTML = tab === 'settings' ? renderRules() : tab === 'todo' ? renderInbox() : renderRoster();
  if (resetScroll) {
    // Une recherche peut être lancée même tout en bas de la liste.
    results.scrollTop = 0;
    results.parentElement.scrollTop = 0;
    if (tab === 'settings') results.closest('.cmj-home').scrollTop = 0;
  }
}

function refreshReview() {
  // Les règles détaillées se chargent à la première relecture. Ne pas
  // reconstruire la file ni le registre quand elles deviennent disponibles.
  const view = _cmjState;
  if (view.tab === 'todo') {
    const detail = document.querySelector('.cmj-review-info');
    const item = view.vm.items.find(i => i.id === view.selected);
    if (!detail || !item?.spell) return;
    const reading = detail.querySelector('details')?.open;
    detail.innerHTML = spellInfo(item);
    if (reading && detail.querySelector('details')) detail.querySelector('details').open = true;
  } else if (view.tab === 'players') {
    const expanded = document.querySelector('.cmj-expanded');
    const player = view.vm.byUid.get(view.expanded);
    if (expanded && player) expanded.outerHTML = expandedPlayer(player);
  }
}

function _cmjSetTab(id, { syncRoute = true } = {}) {
  if (!TABS.includes(id)) return;
  _cmjState.tab = id;
  if (syncRoute) setRouteSub('admin', id);
  _cmjRender();
}

// En paysage sur téléphone la file défile avec ses filtres, jamais avec le bandeau.
function requestScroller(row) {
  const list = row?.closest('.cmj-worklist');
  if (!list) return null;
  const inbox = list.parentElement;
  return inbox.scrollHeight > inbox.clientHeight ? inbox : list;
}

function scrollToRequest(row, reveal = false) {
  const list = requestScroller(row);
  if (!list) return;
  const box = list.getBoundingClientRect();
  const entry = reveal ? row.closest('.cmj-entry') || row : row;
  const bounds = entry.getBoundingClientRect();
  const bottom = Math.min(bounds.bottom, bounds.top + box.height - 12);
  if (bounds.top < box.top) list.scrollTop += bounds.top - box.top - 6;
  else if (bottom > box.bottom) list.scrollTop += bottom - box.bottom + 6;
}

function requestButton(id) {
  return document.querySelector(`.cmj-worklist :is(.cmj-spell-row,.cmj-check)[data-request="${CSS.escape(id)}"]`);
}

function selectRequest(id) {
  const view = _cmjState;
  const item = view.vm.items.find(i => i.id === id);
  if (!item) return;
  if (view.tab !== 'todo') {
    view.query.todo = '';
    view.inbox = 'all';
    view.selected = item.spell ? id : '';
    _cmjSetTab('todo');
  } else {
    const top = requestButton(id)?.getBoundingClientRect().top;
    const prev = view.selected;
    view.selected = prev === id ? '' : id;
    // Replier un grand détail au-dessus du clic ne doit pas déplacer la ligne visée.
    for (const key of new Set([prev, id])) {
      const row = key && requestButton(key);
      const i = row && view.vm.items.find(x => x.id === key);
      if (i?.spell) row.closest('.cmj-entry').outerHTML = spellRow(i, getArmorSetData(i.char)?.modifiers?.spellPmDelta || 0);
    }
    const row = requestButton(id);
    if (row && top != null) requestScroller(row).scrollTop += row.getBoundingClientRect().top - top;
  }
  const row = requestButton(id);
  row?.focus({ preventScroll: true });
  scrollToRequest(row, !!view.selected);
}

function togglePlayer(btn) {
  const view = _cmjState;
  const id = btn.dataset.uid;
  const prev = document.querySelector('.cmj-person[aria-expanded=true]');
  if (prev) {
    prev.setAttribute('aria-expanded', 'false');
    prev.nextElementSibling?.remove();
  }
  view.expanded = view.expanded === id ? '' : id;
  if (!view.expanded) return;
  btn.setAttribute('aria-expanded', 'true');
  btn.insertAdjacentHTML('afterend', expandedPlayer(view.vm.byUid.get(id)));
  const row = btn.parentElement;
  row.scrollIntoView({ block: row.offsetHeight > window.innerHeight * .8 ? 'start' : 'nearest' });
}

function filterPlayersByPending(btn) {
  const pending = btn.dataset.filter === 'pending';
  if (_cmjState.pending === pending) return;
  _cmjState.pending = pending;
  btn.parentElement.querySelectorAll('button').forEach(el => el.setAttribute('aria-pressed', el === btn ? 'true' : 'false'));
  updateResults({ resetScroll: true });
}

function togglePin(btn) {
  const { pins } = _cmjState;
  const fn = btn.dataset.fn;
  _cmjState.pins = pins.includes(fn) ? pins.filter(x => x !== fn) : [...pins, fn];
  lsJson.set(pinKey(), _cmjState.pins);
  updateResults();
  document.querySelector(`.cmj-rule-group [data-action="cmjPin"][data-fn="${CSS.escape(fn)}"]`)?.focus({ preventScroll: true });
}

document.addEventListener('keydown', e => {
  if (!_cmjState.vm || STATE.currentPage !== 'admin' || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
  // La modale commune conserve aria-modal après fermeture ; seule .show
  // indique qu'elle est encore au premier plan.
  if (document.querySelector('#modal-overlay.show, dialog[open]') || isTypingTarget(e.target)) return;
  if (e.target !== document.body && !e.target.closest('.cmj')) return;
  if (['1', '2', '3'].includes(e.key)) { e.preventDefault(); _cmjSetTab(TABS[Number(e.key) - 1]); return; }
  if (_cmjState.tab !== 'todo') return;
  if (e.key === 'Escape' && _cmjState.selected) {
    e.preventDefault();
    selectRequest(_cmjState.selected);
    return;
  }
  const dir = ['ArrowDown','j'].includes(e.key) ? 1 : ['ArrowUp','k'].includes(e.key) ? -1 : 0;
  if (!dir) return;
  const rows = [...document.querySelectorAll('.cmj-worklist :is(.cmj-spell-row,.cmj-check)')];
  const current = e.target.closest('.cmj-entry,.cmj-check')?.querySelector('.cmj-spell-row') || e.target.closest('.cmj-check');
  const next = current ? rows[rows.indexOf(current) + dir] : dir > 0 ? rows[0] : rows.at(-1);
  if (!next) return;
  e.preventDefault();
  next.focus({ preventScroll: true });
  scrollToRequest(next);
});

// Décision rapide : une écriture par personnage, aucune relecture du registre.
let saving = false;
async function decideRequests(items, { verdict = 'ok', bulk = false } = {}) {
  const sources = _cmjState.sources;
  if (!items.length || saving || !isActive(sources)) return;
  if (bulk && !(await confirmModal(
    `Valider les ${items.length} sorts affichés dans cette liste ? Les autres demandes ne seront pas modifiées.`,
    { title: 'Valider les sorts', confirmLabel: `Valider les ${items.length} sorts`, danger: false, compact: true }
  ))) return;
  if (saving || !isActive(sources)) return;
  const byChar = new Map();
  for (const i of items) {
    if (!byChar.has(i.char.id)) byChar.set(i.char.id, []);
    byChar.get(i.char.id).push({ ...i.spell, note: _cmjState.drafts.get(i.id)?.text });
  }
  let total = 0, skipped = 0;
  saving = true;
  try {
    for (const [id, spells] of byChar) {
      if (!isActive(sources)) break;
      const c = STATE.characters.find(x => x.id === id);
      const { deck, count } = reviewPendingSpells(c?.deck_sorts || [], spells, verdict);
      skipped += spells.length - count;
      if (!count || !(await trySave('characters', id, { deck_sorts: deck }))) continue;
      if (!isActive(sources)) break;
      [c, STATE.activeChar, charSession.getCurrentChar()].forEach(x => {
        if (x?.id === id) x.deck_sorts = deck;
      });
      total += count;
    }
  } finally {
    saving = false;
    if (isActive(sources)) {
      if (total) {
        const action = verdict === 'ok' ? 'validé' : 'refusé';
        showNotif(bulk ? `${plural(total, 'sort')} ${total > 1 ? 'validés' : 'validé'}.` : `« ${items[0].title} » ${action}.`, verdict === 'ok' ? 'success' : 'info');
      }
      if (skipped) showNotif('Une demande a changé. Relis-la avant de décider.', 'warning');
      rebuild(sources);
    }
  }
}

// Les catalogues de l'aventure ne sont nécessaires qu'à l'affichage d'un
// détail, jamais pour les compteurs, le tri ou les réglages de l'accueil.
function describeSpell({ spell, char: c }) {
  const { sources } = _cmjState;
  if (!sources.review) {
    sources.review = import('./characters/spell-review.js').then(async ({ prepareSpellReview }) => {
      if (!isActive(sources)) return;
      sources.stateLabel = await prepareSpellReview();
      if (!isActive(sources) || _cmjState.tab === 'settings') return;
      refreshReview();
    }).catch(err => {
      console.warn('[console] règles de relecture', err);
      if (isActive(sources)) showNotif('Certaines règles de sorts ne sont pas disponibles.', 'warning');
    });
  }
  const { source: s, effect } = spell;
  const facts = spellFacts(s, c, getArmorSetData(c)?.modifiers?.spellPmDelta || 0);
  const effects = spellEffectLines(s, c).map(l => [l.label,l.detail].filter(Boolean).join(' : ')).filter(l => l && l !== effect);
  const core = noyauTypesFor(s).map(t => t.label || t.nom);
  const runes = [...spell.runes, ...core.filter(x => x && !spell.runes.includes(x))];
  return { facts, effect, effects, runes };
}

function isActive(sources) {
  return !!sources && sources === _cmjState.sources && STATE.isAdmin && STATE.currentPage === 'admin'
    && sources.advId === STATE.adventure?.id;
}

async function createMissingCharacter(uid) {
  const { sources, vm } = _cmjState;
  const player = vm?.byUid.get(uid);
  if (!isActive(sources) || !player || !player.issues.some(i => i.id === 'nochar:' + uid)) return;
  const ok = await confirmModal(
    `Créer une fiche de niveau 1 pour <b>${_esc(player.pseudo)}</b> ? Ce compte en sera propriétaire.`,
    { title: 'Créer un personnage', confirmLabel: 'Créer la fiche', danger: false, compact: true }
  );
  if (!ok || !isActive(sources)) return;
  const { _createCharForOwner } = await import('./characters/forms.js');
  if (!isActive(sources)) return;
  const adv = STATE.adventure;
  if (!(adv.players || []).includes(uid) && !(adv.accessList || []).includes(uid)) {
    showNotif('Ce compte ne fait plus partie de l’aventure.', 'warning');
    return;
  }
  if (STATE.characters.some(c => c.uid === uid)) {
    showNotif('Ce joueur a déjà une fiche. Aucune autre fiche créée.', 'info');
    return;
  }
  return _createCharForOwner(uid, player.pseudo);
}

function releaseConsole() {
  _cmjState.sources?.stop?.();
  _cmjState.vm = null;
  _cmjState.sources = null;
}
document.addEventListener('app:session-releasing', releaseConsole);
document.addEventListener('app:page-changed', e => {
  if (e.detail.page !== 'admin') releaseConsole();
});
document.addEventListener('app:spell-reviewed', () => {
  if (isActive(_cmjState.sources)) rebuild(_cmjState.sources);
});


function openConsole(vm) {
  const view = _cmjState;
  const previous = view.vm;
  view.vm = vm;
  if (view.selected && !vm.items.some(i => i.id === view.selected)) view.selected = '';
  for (const [id, draft] of view.drafts) {
    if (!vm.items.some(i => i.id === id && i.spell?.snapshot === draft.snapshot)) view.drafts.delete(id);
  }
  // Après décision, replacer le focus sur la ligne suivante, jamais sur sa validation.
  const active = document.activeElement?.closest('button')?.closest('.cmj-entry')?.querySelector('.cmj-spell-row');
  const removed = active && !vm.items.some(i => i.id === active.dataset.request);
  const old = removed && previous ? inboxGroups(previous.items, view.query.todo)[view.inbox] : [];
  const slot = old.findIndex(i => i.id === active.dataset.request);
  _cmjRender();
  if (active) {
    const rows = document.querySelectorAll('.cmj-worklist :is(.cmj-spell-row,.cmj-check)');
    const target = removed ? rows[Math.min(slot, rows.length - 1)] || document.querySelector('.cmj-inbox [aria-pressed=true]') : requestButton(active.dataset.request);
    target?.focus({ preventScroll: true });
    if (removed) scrollToRequest(target);
  }
}

Object.assign(PAGES, {
  async admin() {
    if (!STATE.isAdmin) { const { navigate } = await import('../core/navigation.js'); navigate('dashboard'); return; }
    const route = getRouteSub('admin');
    const advId = STATE.adventure?.id;
    const continuing = isActive(_cmjState.sources);
    if (!continuing) {
      const pins = lsJson.get(pinKey());
      Object.assign(_cmjState, {
        pins: Array.isArray(pins) ? pins : ['openSpellSystemAdmin', '_vttConditionConfig'],
        query: { settings: '', todo: '', players: '' }, selected: '', expanded: '',
        pending: false, sort: 'name', inbox: 'all', drafts: new Map(), views: {},
      });
    }
    _cmjState.tab = TABS.includes(route) ? route : 'settings';
    if (route !== _cmjState.tab) setRouteSub('admin', _cmjState.tab, { replace: true });
    releaseConsole();
    const sources = { advId, missing: [] };
    _cmjState.sources = sources;
    const incomplete = name => err => {
      console.warn('[console] vérification indisponible', name, err);
      sources.missing.push(name);
      return [];
    };
    const [users, quests, vttTokens] = await Promise.all([
      loadAllUsers(STATE.adventure),
      Promise.resolve(getCachedCollection('quests') || loadCollection('quests', { throwOnError: true })).catch(incomplete('quêtes')),
      // Seuls les PJ et PNJ peuvent demander une réassociation. La réparation
      // reste le seul cas où il faut inspecter tous les jetons.
      loadCollectionWhere('vttTokens', 'type', 'in', ['player', 'npc'], { throwOnError: true }).catch(incomplete('table virtuelle')),
    ]);
    if (!isActive(sources)) return;
    Object.assign(sources, { users, quests, vttTokens });
    rebuild(sources);
    // Réutiliser uniquement l'écoute de session : aucune écoute supplémentaire.
    const stopChars = subscribeCollection('characters', chars => {
      if (!isActive(sources) || !chars || chars === sources.characters) return;
      sources.characters = chars;
      const current = new Set(STATE.characters);
      if (chars.length === current.size && chars.every(c => current.has(c))) return;
      STATE.characters = sortCharactersForDisplay(chars);
      if (!saving) rebuild(sources);
    }, { onlyIfLive: true });
    const stopQuests = subscribeCollection('quests', next => {
      if (!isActive(sources) || !next || next === sources.quests) return;
      sources.quests = next;
      rebuild(sources);
    }, { onlyIfLive: true });
    sources.stop = () => { stopChars?.(); stopQuests?.(); };
  },
});

function rebuild({ users, quests, vttTokens }) {
  const adv = STATE.adventure || {};
  const memberUids = new Set([adv.createdBy, ...(adv.accessList || []), ...(adv.players || []), ...(adv.admins || [])].filter(Boolean));
  const profiles = adv.memberProfiles || {};
  const accountRelinks = adv.accountRelinks || {};
  const absorbedUids = new Set(Object.keys(adv.accountRelinks || {}));
  const charById = new Map((STATE.characters || []).map(c => [c.id, c]));
  const userEmailByUid = new Map();
  users.forEach(u => {
    const uid = u?.id || u?.uid || '';
    const email = String(u?.email || '').trim().toLowerCase();
    if (uid && email) userEmailByUid.set(uid, email);
  });
  const charCountByUid = new Map();
  const labelByUid = new Map();
  (STATE.characters || []).forEach(c => {
    if (!c?.uid) return;
    charCountByUid.set(c.uid, (charCountByUid.get(c.uid) || 0) + 1);
    if (c.ownerPseudo && !labelByUid.has(c.uid)) labelByUid.set(c.uid, c.ownerPseudo);
  });
  Object.entries(profiles).forEach(([uid, p]) => {
    const pseudo = typeof p === 'string' ? p : (p?.pseudo || p?.email || '');
    if (pseudo && !labelByUid.has(uid)) labelByUid.set(uid, pseudo);
  });

  const emailOfUid = (uid) => {
    const p = profiles[uid];
    return userEmailByUid.get(uid) || String(typeof p === 'string' ? '' : (p?.email || '')).trim().toLowerCase();
  };
  const pseudoOfUid = (uid) => _norm(labelByUid.get(uid) || '');
  const relinkSourceFor = (u) => {
    const newUid = u.id || u.uid || '';
    if (!newUid) return null;
    if (absorbedUids.has(newUid)) return null;
    const newCharCount = charCountByUid.get(newUid) || 0;
    if (memberUids.has(newUid) && newCharCount > 0) return null;
    if (!memberUids.has(newUid) && newCharCount === 0) {
      const curCreated = Date.parse(u.createdAt || '') || 0;
      const hasWorkingLinkedAccount = users.some(other => {
        const otherUid = other?.id || other?.uid || '';
        if (!otherUid || otherUid === newUid) return false;
        const otherCreated = Date.parse(other.createdAt || '') || 0;
        return memberUids.has(otherUid)
          && (charCountByUid.get(otherUid) || 0) > 0
          && String(other.email || '').trim().toLowerCase() === String(u.email || '').trim().toLowerCase()
          && otherCreated > curCreated;
      });
      if (hasWorkingLinkedAccount) return null;
    }

    const userEmail = String(u.email || '').trim().toLowerCase();
    const userPseudo = _norm(u.pseudo || '');
    const candidates = [...new Set([...memberUids, ...charCountByUid.keys(), ...userEmailByUid.keys()])]
      .filter(uid => uid && uid !== newUid && !absorbedUids.has(uid) && (charCountByUid.get(uid) || 0) > newCharCount);
    const byEmail = userEmail ? candidates.find(uid => emailOfUid(uid) === userEmail) : null;
    if (byEmail) return byEmail;
    const byPseudo = userPseudo ? candidates.find(uid => pseudoOfUid(uid) === userPseudo) : null;
    return byPseudo || null;
  };
  const userByUid = new Map(users.map(u => [u.id || u.uid || '', u]));
  const userLabel = (uid) => {
    const p = profiles[uid];
    const u = userByUid.get(uid);
    const denorm = typeof p === 'string' ? p : (p?.pseudo || p?.email || '');
    return u?.pseudo || denorm || labelByUid.get(uid) || u?.email || (uid ? `UID ${uid.slice(0, 6)}...` : 'Compte inconnu');
  };

  const visibleUsers = users.filter(u => {
    const uid = u.id || u.uid || '';
    return uid && !absorbedUids.has(uid) && (memberUids.has(uid) || relinkSourceFor(u));
  });
  const sortedUsers = [...visibleUsers];
  for (const uid of memberUids) {
    if (!userByUid.has(uid) && !absorbedUids.has(uid)) sortedUsers.push({ id: uid, pseudo: userLabel(uid), email: emailOfUid(uid) });
  }
  const relinkItems = visibleUsers
    .map(u => ({ user: u, uid: u.id || u.uid || '', oldUid: relinkSourceFor(u) }))
    .filter(x => x.uid && x.oldUid);
  const invalidOwnerChars = (STATE.characters || [])
    .filter(c => !c.uid || absorbedUids.has(c.uid) || !memberUids.has(c.uid));
  const playerUids = [...new Set([...(adv.players || []), ...(adv.accessList || [])])]
    .filter(uid => uid && uid !== adv.createdBy && !(adv.admins || []).includes(uid) && !absorbedUids.has(uid));
  const playersWithoutChar = playerUids
    .filter(uid => (charCountByUid.get(uid) || 0) === 0)
    .filter(uid => !relinkItems.some(x => x.uid === uid || x.oldUid === uid));
  const pendingSpells = (STATE.characters || []).flatMap(pendingSpellRows);
  const duplicateEmailGroups = [];
  const emailGroups = new Map();
  const adventureScopedUids = new Set([
    ...memberUids,
    ...Object.keys(profiles).filter(uid => memberUids.has(uid)),
    ...(STATE.characters || []).map(c => c?.uid).filter(Boolean),
  ]);
  [...adventureScopedUids]
    .filter(uid => uid && !absorbedUids.has(uid))
    .forEach(uid => {
      const email = emailOfUid(uid);
      if (!email) return;
      if (!emailGroups.has(email)) emailGroups.set(email, []);
      emailGroups.get(email).push(uid);
    });
  emailGroups.forEach((uids, email) => {
    const uniq = [...new Set(uids)];
    if (uniq.length > 1) duplicateEmailGroups.push({ email, uids: uniq });
  });
  const questParticipantIssues = [];
  (quests || []).forEach(q => {
    const parts = Array.isArray(q?.participants) ? q.participants.filter(p => p && typeof p === 'object') : [];
    const deduped = dedupeQuestParticipants(parts);
    if (deduped.length < parts.length) {
      questParticipantIssues.push({
        q,
        title: 'Participants dupliqués',
        text: `${q.titre || 'Groupe'} · ${plural(parts.length - deduped.length, 'doublon')}`,
      });
    }
    parts.forEach(p => {
      const uid = p?.uid || '';
      const char = p?.charId ? charById.get(p.charId) : null;
      if (!uid) {
        questParticipantIssues.push({ q, uid: char?.uid || accountRelinks[uid] || uid, char, title: 'Participant sans compte', text: `${q.titre || 'Groupe'} · ${p?.nom || 'Inconnu'}` });
      } else if (absorbedUids.has(uid)) {
        questParticipantIssues.push({ q, uid: char?.uid || accountRelinks[uid] || uid, char, title: 'Participant sur ancien compte', text: `${q.titre || 'Groupe'} · ${p?.nom || userLabel(uid)}` });
      } else if (!memberUids.has(uid)) {
        questParticipantIssues.push({ q, uid: char?.uid || accountRelinks[uid] || uid, char, title: 'Participant hors aventure', text: `${q.titre || 'Groupe'} · ${p?.nom || userLabel(uid)}` });
      }
      if (p?.charId && !char) {
        questParticipantIssues.push({ q, uid: char?.uid || accountRelinks[uid] || uid, char, removedId: p.charId, title: 'Personnage de quête introuvable', text: `${q.titre || 'Groupe'} · ${p?.nom || p.charId}` });
      } else if (char?.uid && uid && accountRelinks[uid] !== char.uid && char.uid !== uid) {
        questParticipantIssues.push({ q, uid: char?.uid || accountRelinks[uid] || uid, char, title: 'Compte/personnage incohérents', text: `${q.titre || 'Groupe'} · ${p?.nom || char.nom || userLabel(uid)}` });
      }
    });
  });
  const tokenIssues = [];
  const reserveTokenKeys = new Map();
  (vttTokens || []).forEach(t => {
    if (!t) return;
    const tokenName = t.name || t.nom || 'Token';
    if (t.characterId) {
      const c = charById.get(t.characterId);
      const owner = t.ownerId || '';
      if (!c) {
        tokenIssues.push({ t, title: 'Jeton sans personnage', text: `${tokenName} · personnage introuvable`, repairable: false });
      } else if ((owner || null) !== (c.uid || null)) {
        tokenIssues.push({ t, title: 'Jeton à réassocier', text: `${tokenName} · Propriétaire de la fiche : ${userLabel(c.uid)}`, repairable: true });
      } else if (owner && (absorbedUids.has(owner) || !memberUids.has(owner))) {
        tokenIssues.push({ t, title: 'Jeton avec propriétaire invalide', text: `${tokenName} · ${userLabel(owner)}`, repairable: false, charId: c.id });
      }
    }
    (Array.isArray(t.controlDelegates) ? t.controlDelegates : []).forEach(uid => {
      if (!uid || absorbedUids.has(uid) || !memberUids.has(uid)) {
        tokenIssues.push({ t, title: 'Délégation VTT invalide', text: `${tokenName} · ${userLabel(uid)}`, repairable: true });
      }
    });
    const reserveKey = t.characterId ? `c:${t.characterId}` : t.npcId ? `n:${t.npcId}` : '';
    if (reserveKey && !t.pageId) {
      reserveTokenKeys.set(reserveKey, (reserveTokenKeys.get(reserveKey) || 0) + 1);
    }
  });
  reserveTokenKeys.forEach((count, key) => {
    if (count > 1) {
      const id = key.slice(2);
      const c = key.startsWith('c:') ? charById.get(id) : null;
      tokenIssues.push({
        title: 'Jetons en réserve dupliqués', char: c,
        text: `${c?.nom || id} · ${count} jetons hors carte`,
        repairable: true,
      });
    }
  });
  // ── File unifiée « À traiter » (une entrée par source, zéro doublon) ──
  const items = [];
  relinkItems.forEach(({ user, uid, oldUid }) => items.push({
    id: `relink:${uid}`, sec: 'comptes', uid, uids: [uid, oldUid], title: 'Compte à relier',
    detail: `${user.pseudo || user.email || uid} · ancien compte à réassocier`,
    act: 'Relier',
    attrs: `data-action="_adminRelinkPlayer" data-old-uid="${_esc(oldUid)}" data-new-uid="${_esc(uid)}" data-name="${_esc(user.pseudo || user.email || uid)}"`,
  }));
  duplicateEmailGroups.forEach(g => items.push({
    id: `dup:${g.email}`, sec: 'comptes', uids: g.uids, title: 'Comptes en double',
    detail: `${g.email} · ${g.uids.length} comptes actifs`,
    act: 'Fusionner',
    attrs: `data-action="_adminMergeDuplicate" data-uids="${_esc(g.uids.join(','))}" data-email="${_esc(g.email)}"`,
  }));
  playersWithoutChar.forEach(uid => items.push({
    id: `nochar:${uid}`, sec: 'comptes', uid, title: 'Joueur sans personnage', who: userLabel(uid),
    detail: userLabel(uid),
    act: 'Créer sa fiche', attrs: `data-action="cmjCreate" data-uid="${_esc(uid)}"`,
  }));
  invalidOwnerChars.forEach(c => items.push({
    id: `char:${c.id}`, sec: 'persos', char: c, uid: c.uid,
    title: `${c.nom || 'Personnage'} n’a pas de propriétaire actif`,
    detail: `Rattaché à ${c.ownerPseudo || userLabel(c.uid)} · invisible pour son joueur`,
    act: 'Ouvrir la fiche', attrs: `data-action="_goToChar" data-id="${_esc(c.id)}"`,
  }));
  pendingSpells.forEach(({ c, s, idx, id, spellId }) => {
    const owner = c.uid && (userByUid.has(c.uid) || profiles[c.uid]) ? userLabel(c.uid) : c.ownerPseudo || 'Compte inconnu';
    items.push({
      id, sec: 'sorts', title: s.nom || 'Sort sans nom', uid: c.uid, char: c, owner,
      who: `${c.nom || 'Personnage'} · ${owner}`,
      act: 'Valider le sort',
      attrs: `data-action="_adminValidateSpell" data-request="${_esc(id)}"`,
      spell: {
        idx, spellId, snapshot: JSON.stringify(s), source: s, effect: s.effet || s.description || '',
        runes: Array.isArray(recipeRunes(s)) ? recipeRunes(s).filter(r => typeof r === 'string' && r) : [],
      },
    });
  });
  questParticipantIssues.forEach((i, n) => items.push({
    id: `quest:${i.q.id}:${n}`, sec: 'quetes', uid: i.uid, char: i.char, title: i.title, detail: i.text,
    act: i.removedId ? 'Retirer les références' : 'Réparer les quêtes', auto: true, attrs: `data-action="_adminRepairQuestParticipants"${i.removedId ? ` data-char-id="${_esc(i.removedId)}"` : ''}`,
  }));
  tokenIssues.forEach((i, n) => {
    const char = i.char || charById.get(i.t?.characterId);
    const scene = i.t?.pageName || i.t?.sceneName;
    items.push({
      id: `token:${i.t?.id || n}:${i.title}`, sec: 'vtt', title: i.title, detail: i.text, char,
      uid: char?.uid || i.t?.ownerId,
      scene, who: scene ? `${char?.nom || i.t?.name || 'Jeton'} · ${scene}` : i.text,
      help: i.repairable ? 'La réparation vérifie les propriétaires, les délégations et les doublons en réserve sur toute la table.' : '',
      act: i.repairable ? 'Réparer la table' : (i.charId ? 'Ouvrir la fiche' : 'Ouvrir la table'),
      auto: !!i.repairable,
      attrs: i.repairable ? 'data-action="_adminRepairVttData"' : (i.charId ? `data-action="_goToChar" data-id="${_esc(i.charId)}"` : 'data-navigate="vtt"'),
    });
  });

  const ordered = SECTIONS.flatMap(([sec, group, icon]) => items.filter(i => i.sec === sec).map(i => ({ ...i, group, icon })));
  const byAccount = indexRequests(ordered);
  const charsByUid = new Map();
  for (const c of charById.values()) {
    if (!charsByUid.has(c.uid)) charsByUid.set(c.uid, []);
    charsByUid.get(c.uid).push(c);
  }
  const vmPlayers = sortedUsers.map(u => {
    const uid = u.id || u.uid || '';
    const email = String(u.email || '').trim();
    const role = uid === adv.createdBy || (adv.admins || []).includes(uid) ? 'mj' : 'joueur';
    const memberProfileRaw = profiles[uid];
    const memberProfile = typeof memberProfileRaw === 'string' ? {} : (memberProfileRaw || {});
    const avatarRaw = u.avatarIcon || memberProfile.avatarIcon
      || (uid === STATE.user?.uid ? STATE.profile?.avatarIcon : '')
      || u.photoURL || u.photo || u.avatar || memberProfile.photoURL || memberProfile.photo || memberProfile.avatar || '';
    return {
      uid, pseudo: userLabel(uid), email, role,
      avatar: avatarRaw ? resolveAvatarUrl(avatarRaw) : '',
      since: u.createdAt || '',
      sinceLabel: Date.parse(u.createdAt) ? new Date(u.createdAt).toLocaleDateString('fr', { day: 'numeric', month: 'short', year: 'numeric' }) : '',
      chars: charsByUid.get(uid) || [], issues: byAccount.get(uid) || [],
    };
  });

  const settingsGroups = [
    { icon: 'user', label: 'Personnage', items: [
      { t: 'Règles de personnage', s: 'Modificateurs, PV, PM, CA, deck', ic: 'user', fn: 'openCharacterRulesAdmin', mod: 'characters' },
      { t: 'Emplacements d’équipement', s: 'Emplacements visibles sur les fiches', ic: 'bag', fn: 'openEquipmentSlotsAdmin', mod: 'characters' },
      { t: 'Types d’armure', s: 'Types boutique et bonus de set', ic: 'shield', fn: 'openArmorSetsAdmin', mod: 'characters' },
    ] },
    { icon: 'sword', label: 'Combat', items: [
      { t: 'Formats d’arme', s: 'Physique ou magique selon le format', ic: 'sword', fn: 'openWeaponFormatsAdmin', mod: 'characters' },
      { t: 'Types de dégâts', s: 'Éléments, résistances, couleurs', ic: 'bolt', fn: 'openDamageTypesAdmin', mod: 'characters' },
      { t: 'Styles de combat', s: 'Bonus selon l’arme équipée', ic: 'swords', fn: 'openCombatStylesAdmin', mod: 'characters' },
    ] },
    { icon: 'sparkles', label: 'Magie', items: [
      { t: 'Système de sorts', s: 'Forge de runes ou création classique', ic: 'star', fn: 'openSpellSystemAdmin', mod: 'characters' },
      { t: 'Matrices de sorts', s: 'Runes, noyaux, combinaisons', ic: 'layers', fn: 'openSpellMatricesAdmin', mod: 'characters' },
    ] },
    { icon: 'layers', label: 'Artisanat', items: [
      { t: 'Recettes d’artisanat', s: 'Matériaux, quantités et paliers de fabrication', ic: 'layers', fn: 'openArtisanRecipesAdmin', mod: '../shared/artisan-settings' },
    ] },
    { icon: 'dice', label: 'Table virtuelle', items: [
      { t: 'Compétences de dés', s: 'Jets proposés aux joueurs', ic: 'dice', fn: '_ouvrirGestionDes', mod: 'histoire' },
      { t: 'États et conditions', s: 'Effets appliqués aux tokens', ic: 'flame', fn: '_vttConditionConfig', mod: 'vtt/vtt' },
      { t: 'Émotes', s: 'Réactions sur la table', ic: 'user-circle', fn: '_ouvrirGestionEmotes', mod: 'vtt/vtt' },
    ] },
    { icon: 'book', label: 'Catalogues', items: [
      { t: 'Raretés d’objets', s: 'Noms, ordre et couleurs', ic: 'star', fn: 'openRaritiesAdmin', mod: '../shared/rarity' },
      { t: 'Catégories de hauts-faits', s: 'Galerie, filtres et couleurs', ic: 'trophy', fn: 'openAchievementCategoriesAdmin', mod: 'achievements', requires: 'achievements' },
      { t: 'Rangs du bestiaire', s: 'Menaces, filtres et couleurs', ic: 'paw', fn: 'openBestiaryRanksAdmin', mod: 'bestiary', requires: 'bestiaire' },
    ] },
  ].map(g => ({ ...g, items: g.items.filter(x => !x.requires || isFeatureEnabled(x.requires)) })).filter(g => g.items.length);

  openConsole({ items: ordered, players: vmPlayers, byUid: new Map(vmPlayers.map(p => [p.uid, p])), settings: settingsGroups });
}

registerActions({
  cmjNavigate: btn => {
    const next = btn.dataset.navSub;
    if (next === 'todo' && btn.closest('.cmj-list')) {
      _cmjState.query.todo = '';
      _cmjState.inbox = 'all';
      _cmjState.selected = '';
      delete _cmjState.views.todo;
    }
    _cmjSetTab(next);
  },
  cmjSearch: field => {
    _cmjState.query[_cmjState.tab] = field.value;
    if (_cmjState.tab === 'todo') _cmjState.selected = '';
    updateResults({ resetScroll: true });
  },
  cmjReset: () => {
    _cmjState.query[_cmjState.tab] = '';
    if (_cmjState.tab === 'players') _cmjState.pending = false;
    if (_cmjState.tab === 'todo') _cmjState.inbox = 'all';
    _cmjRender();
    document.getElementById('cmj-search-' + _cmjState.tab)?.focus();
  },
  cmjReload: () => PAGES.admin(),
  cmjCreate: btn => createMissingCharacter(btn.dataset.uid),
  cmjPin: togglePin,
  cmjSelect: btn => selectRequest(btn.dataset.request),
  cmjScope: btn => {
    const filter = btn.dataset.filter;
    if (_cmjState.inbox === filter) return;
    _cmjState.inbox = filter;
    _cmjState.selected = '';
    updateResults({ resetScroll: true });
    document.querySelector('.cmj-inbox [aria-pressed=true]')?.focus({ preventScroll: true });
  },
  cmjFeedback: field => {
    const i = _cmjState.vm.items.find(x => x.id === field.dataset.request);
    if (!i?.spell) return;
    if (field.value === (i.spell.source.mjNotes || '')) _cmjState.drafts.delete(i.id);
    else _cmjState.drafts.set(i.id, { text: field.value, snapshot: i.spell.snapshot });
    const bulk = document.querySelector('.cmj-inbox [data-action="cmjBulk"]');
    if (bulk) bulk.hidden = _cmjState.drafts.size > 0;
  },
  cmjShowPlayer: btn => {
    _cmjState.expanded = btn.dataset.uid;
    _cmjState.query.players = '';
    _cmjState.pending = false;
    _cmjSetTab('players');
    document.querySelector('.cmj-person[aria-expanded=true]')?.parentElement.scrollIntoView({ block: 'nearest' });
  },
  cmjFilter: filterPlayersByPending,
  cmjToggle: togglePlayer,
  cmjSort: btn => {
    const sort = btn.dataset.sort;
    _cmjState.sort = _cmjState.sort === sort ? (sort === 'name' ? 'reverse' : 'name') : sort;
    updateResults({ resetScroll: true });
    document.querySelector(`.cmj [data-sort="${sort}"]`)?.focus({ preventScroll: true });
  },
  cmjBulk: () => {
    const view = _cmjState;
    const { spells } = inboxGroups(view.vm.items, view.query.todo);
    if (view.inbox === 'checks' || spells.some(i => view.drafts.has(i.id))) return;
    return decideRequests(spells, { bulk: true });
  },
  cmjRepairAll: async () => {
    const sources = _cmjState.sources;
    const confirmed = await _adminRepairQuestParticipants();
    if (confirmed && isActive(sources)) await _adminRepairVttData();
  },
  _adminValidateSpell: btn => decideRequests(_cmjState.vm.items.filter(i => i.spell && i.id === btn.dataset.request)),
  cmjDecline: btn => decideRequests(_cmjState.vm.items.filter(i => i.spell && i.id === btn.dataset.request), { verdict: 'no' }),
  _adminRepairQuestParticipants: (btn) => _adminRepairQuestParticipants(btn.dataset.charId),
  _adminRepairVttData:           () => _adminRepairVttData(),
  // Admin lazy-load tools
  _adminLazyOpen:        async (btn) => {
    const sources = _cmjState.sources;
    const fn  = btn.dataset.fn;
    const mod = btn.dataset.module;
    // Les modales admin empruntent les styles de leur feature d'origine → on
    // charge la feuille correspondante AVANT d'ouvrir (sinon modale sans style).
    const cssPage = { 'characters': 'characters', 'achievements': 'achievements', 'bestiary': 'bestiaire', 'histoire': 'histoire', 'vtt/vtt': 'vtt', '../shared/rarity': 'shop', '../shared/artisan-settings': 'shop' }[mod];
    if (cssPage) {
      try { const { _ensureFeatureCss } = await import('../core/navigation.js'); await _ensureFeatureCss(cssPage); } catch (err) { console.warn('[admin-console] chargement du CSS de la page', err); }
    }
    const loaded = await import(`./${mod}.js`);
    if (!isActive(sources) || !btn.isConnected) return;
    if (typeof loaded?.[fn] === 'function') return loaded[fn]();
    const proxy = document.createElement('button');
    proxy.dataset.action = fn;
    dispatchAction(proxy, new Event('click'));
  },
  cmjSheet: async btn => {
    const sources = _cmjState.sources;
    const { openReviewedSpell } = await import('./characters/spell-review.js');
    if (!isActive(sources)) return;
    const item = _cmjState.vm.items.find(i => i.id === btn.dataset.request);
    if (item?.spell) return openReviewedSpell(item.char.id, item.spell.spellId, item.spell.idx);
  },
  _adminRelinkPlayer: (btn) => _adminRelinkPlayer(btn.dataset.oldUid, btn.dataset.newUid, btn.dataset.name),
  _adminMergeDuplicate: (btn) => _adminMergeDuplicate(btn.dataset.uids, btn.dataset.email),
  _adminMergeDuplicateConfirm: () => _adminMergeDuplicateConfirm(),
  _adminMergeDuplicateCancel: () => closeModalDirect(),
});

// Retour/Avance entre les onglets de la console sans relire Firestore.
document.addEventListener('app:route-sub-changed', (event) => {
  const { page, sub } = event.detail || {};
  if (page === 'admin' && _cmjState.vm && TABS.includes(sub)) {
    event.preventDefault();
    _cmjSetTab(sub, { syncRoute: false });
  }
});
