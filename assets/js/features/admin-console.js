// ══════════════════════════════════════════════════════════════════════════════
// CONSOLE MJ — page lazy (chargée à la 1re visite via FEATURE_MAP).
// Extraite de pages.js : réservée au MJ, inutile au démarrage des joueurs.
// ══════════════════════════════════════════════════════════════════════════════
import { isTypingTarget } from '../shared/typing-target.js';
import { STATE } from '../core/state.js';
import { registerActions, dispatchAction } from '../core/actions.js';
import { loadCollection, loadCollectionWhere, getCachedCollection, saveDoc, updateInCol, deleteFromCol, getCurrentAdventureId, readAdventureCleanupRecords, commitAdventureCleanup } from '../data/firestore.js';
import { _esc, _norm } from '../shared/html.js';
import { isFeatureEnabled } from '../shared/features.js';
import { showNotif, notifySaveError } from '../shared/notifications.js';
import { confirmModal, openModal, closeModalDirect } from '../shared/modal.js';
import { getRouteSub, setRouteSub } from '../shared/route.js';
import { resolveAvatarUrl } from '../shared/avatar.js';
import { dedupeQuestParticipants, questParticipantFromChar } from '../shared/participants.js';
import { planQuestCharacterCleanup } from '../shared/character-removal.js';
import { loadAllUsers, relinkPlayerAccount } from '../core/adventure.js';
import PAGES from './pages.js';

async function _adminRelinkPlayer(oldUid, newUid, name = '') {
  if (!STATE.adventure?.id || !oldUid || !newUid || oldUid === newUid) {
    showNotif('Aventure ou joueur introuvable.', 'error');
    return;
  }
  const ok = await confirmModal(
    `Réassocier automatiquement <b>${_esc(name || newUid)}</b> ?<br><br><span style="opacity:.8;font-size:.88em">Cette action transfère l'accès à l'aventure et les personnages de l'ancien compte détecté vers ce compte.</span>`,
    { title: 'Réassocier le joueur', confirmLabel: 'Réassocier', danger: false, icon: '🔗' }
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

  const users = await loadAllUsers();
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
    <label style="display:flex;align-items:center;gap:.6rem;padding:.55rem .7rem;border:1px solid var(--border);border-radius:9px;margin-bottom:.4rem;cursor:pointer">
      <input type="radio" name="merge-survivor" value="${_esc(uid)}" ${uid === suggested ? 'checked' : ''}>
      <span style="flex:1;min-width:0">
        <b>${_esc(label(uid))}</b>
        <span style="font-size:.74rem;color:var(--text-dim)"> · ${cc(uid)} perso${cc(uid) > 1 ? 's' : ''}${memberUids.has(uid) ? ' · membre' : ''}${byId.has(uid) ? '' : ' · doc absent'}</span>
        <br><span style="font-size:.64rem;color:var(--text-dim);font-family:monospace">${_esc(uid)}</span>
      </span>
    </label>`).join('');

  openModal('🪪 Fusionner les comptes en double', `
    <p style="font-size:.84rem;line-height:1.5;margin-bottom:.7rem">
      Même email <b>${_esc(email)}</b>. Choisis le compte à <b>garder</b> — les autres sont fusionnés
      dedans : personnages transférés, comptes retirés de l'aventure puis supprimés. Irréversible.
    </p>
    ${rows}
    <div style="display:flex;gap:.5rem;margin-top:.9rem">
      <button type="button" class="btn btn-gold" style="flex:1" data-action="_adminMergeDuplicateConfirm">Fusionner</button>
      <button type="button" class="btn btn-outline btn-sm" data-action="_adminMergeDuplicateCancel">Annuler</button>
    </div>
  `, { subtitle: 'Nettoyage des comptes fantômes', accent: '#e8b84b' });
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
    { title: 'Réparer les quêtes', confirmLabel: 'Réparer', danger: false, icon: '📌' }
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
    if (STATE.currentPage === 'admin' && getCurrentAdventureId() === adventureId) await PAGES.admin();
  } catch (error) {
    console.warn('[admin-console] réparation des participants', error);
    notifySaveError(error);
  }
}

async function _adminRepairVttData() {
  if (!STATE.isAdmin) return;
  const ok = await confirmModal(
    `Réparer les données VTT sûres ?<br><br><span style="opacity:.8;font-size:.88em">Resynchronise les propriétaires de tokens avec les personnages, retire les délégations vers des comptes invalides et supprime les doublons de tokens en réserve.</span>`,
    { title: 'Réparer le VTT', confirmLabel: 'Réparer', danger: false, icon: '🎲' }
  ).catch(() => false);
  if (!ok) return;

  const adv = STATE.adventure || {};
  const memberUids = new Set([...(adv.accessList || []), ...(adv.players || []), ...(adv.admins || [])]);
  const absorbedUids = new Set(Object.keys(adv.accountRelinks || {}));
  const charById = new Map((STATE.characters || []).map(c => [c.id, c]));
  const tokens = await loadCollection('vttTokens').catch(() => []);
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
      if (reserveSeen.has(reserveKey)) toDelete.push(t.id);
      else reserveSeen.set(reserveKey, t.id);
    }
    if (Object.keys(patch).length) updates.push({ id: t.id, patch });
  }

  await Promise.all([
    ...updates.map(x => updateInCol('vttTokens', x.id, x.patch)),
    ...toDelete.map(id => deleteFromCol('vttTokens', id)),
  ]);
  const total = updates.length + toDelete.length;
  showNotif(total ? `${total} correction(s) VTT appliquée(s).` : 'Aucune donnée VTT à réparer.', total ? 'success' : 'info');
  await PAGES.admin();
}

// ══════════════════════════════════════════════════════════════════════════════
// CONSOLE MJ v2 — contrôleur (3 onglets : À traiter · Joueurs · Réglages)
// Rendu + interactions séparés du calcul des données (admin() fournit le vm) :
// les changements d'UI (onglet, filtre, recherche, tri, dépli) re-rendent SANS
// relire Firestore ; seules les actions correctives relancent PAGES.admin().
// ══════════════════════════════════════════════════════════════════════════════
const _CMJ_TAB_KEY = 'admin-tab';
const _CMJ_SECTIONS = [
  { id: 'comptes', label: 'Comptes',            ic: 'users'   },
  { id: 'persos',  label: 'Personnages',        ic: 'user-x'  },
  { id: 'sorts',   label: 'Sorts à valider',    ic: 'sparkle', bulk: 'Tout valider' },
  { id: 'quetes',  label: 'Groupes de mission', ic: 'flag',    bulk: 'Réparer', auto: true },
  { id: 'vtt',     label: 'Table VTT',          ic: 'hex',     bulk: 'Réparer', auto: true },
];
const _cmjState = { tab: '', sec: 'all', cur: 0, open: new Set(), pq: '', pf: 'all', psort: 'pseudo', sq: '', refocus: null, vm: null };
let _cmjMounted = false;
const _CMJ_PALETTE = ['#e8b84b', '#4f8cff', '#f4c430', '#22c38e', '#9d6fff', '#ff9544', '#5bc0eb', '#ff5a7e'];

// Sprite d'icônes (traits 1,8) — ids préfixés cmj- pour éviter toute collision.
const _CMJ_SPRITE = `<svg width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false"><defs>
<symbol id="cmj-users" viewBox="0 0 24 24"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></symbol>
<symbol id="cmj-user-x" viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M17 8l5 5M22 8l-5 5"/></symbol>
<symbol id="cmj-sparkle" viewBox="0 0 24 24"><path d="M12 3l1.9 4.6 4.6 1.9-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"/><path d="M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/></symbol>
<symbol id="cmj-flag" viewBox="0 0 24 24"><path d="M4 22V4M4 4h12l-2 4 2 4H4"/></symbol>
<symbol id="cmj-hex" viewBox="0 0 24 24"><path d="M12 2l8.66 5v10L12 22l-8.66-5V7z"/><circle cx="12" cy="12" r="3"/></symbol>
<symbol id="cmj-inbox" viewBox="0 0 24 24"><path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></symbol>
<symbol id="cmj-check" viewBox="0 0 24 24"><path d="M20 6L9 17l-5-5"/></symbol>
<symbol id="cmj-chev" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></symbol>
<symbol id="cmj-right" viewBox="0 0 24 24"><path d="M9 6l6 6-6 6"/></symbol>
<symbol id="cmj-search" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.35-4.35"/></symbol>
<symbol id="cmj-wrench" viewBox="0 0 24 24"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></symbol>
<symbol id="cmj-sigma" viewBox="0 0 24 24"><path d="M18 7V4H6l6 8-6 8h12v-3"/></symbol>
<symbol id="cmj-bag" viewBox="0 0 24 24"><path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><path d="M3 6h18M16 10a4 4 0 0 1-8 0"/></symbol>
<symbol id="cmj-shield" viewBox="0 0 24 24"><path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3z"/></symbol>
<symbol id="cmj-sword" viewBox="0 0 24 24"><path d="M14.5 17.5L3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M19 21l2-2"/></symbol>
<symbol id="cmj-swords" viewBox="0 0 24 24"><path d="M14.5 17.5L3 6V3h3l11.5 11.5M13 19l6-6M16 16l4 4M9.5 17.5L21 6V3h-3L6.5 14.5M11 19l-6-6M8 16l-4 4"/></symbol>
<symbol id="cmj-zap" viewBox="0 0 24 24"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></symbol>
<symbol id="cmj-star" viewBox="0 0 24 24"><path d="M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8L3.6 9.7l5.8-.8z"/></symbol>
<symbol id="cmj-layers" viewBox="0 0 24 24"><path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/></symbol>
<symbol id="cmj-dice" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2.5"/><circle cx="8" cy="8" r=".9" fill="currentColor"/><circle cx="16" cy="8" r=".9" fill="currentColor"/><circle cx="12" cy="12" r=".9" fill="currentColor"/><circle cx="8" cy="16" r=".9" fill="currentColor"/><circle cx="16" cy="16" r=".9" fill="currentColor"/></symbol>
<symbol id="cmj-drop" viewBox="0 0 24 24"><path d="M12 2.7l5.66 5.66a8 8 0 1 1-11.31 0z"/></symbol>
<symbol id="cmj-smile" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01"/></symbol>
<symbol id="cmj-trophy" viewBox="0 0 24 24"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 5H4a2 2 0 0 0 0 4h3M17 5h3a2 2 0 0 1 0 4h-3"/></symbol>
<symbol id="cmj-skull" viewBox="0 0 24 24"><path d="M12 3a8 8 0 0 0-8 8c0 2.6 1.2 4.4 3 5.5V20h10v-3.5c1.8-1.1 3-2.9 3-5.5a8 8 0 0 0-8-8z"/><circle cx="9" cy="11" r="1.5"/><circle cx="15" cy="11" r="1.5"/><path d="M10 20v-2M14 20v-2"/></symbol>
</defs></svg>`;

const _cmjIc = (id, cls = '') => `<svg class="cmj-ic ${cls}" aria-hidden="true"><use href="#cmj-${id}"></use></svg>`;
const _cmjVisible = () => (_cmjState.vm?.items || []).filter(i => _cmjState.sec === 'all' || i.sec === _cmjState.sec);

// ── Validation de sort depuis la console (même logique que spells.js) ──
async function _adminValidateSpell(charId, idx) {
  if (!STATE.isAdmin) return;
  const c = (STATE.characters || []).find(x => x.id === charId); if (!c) return;
  const i = parseInt(idx); const sorts = (c.deck_sorts || []).map(s => ({ ...s }));
  if (!sorts[i]) return;
  sorts[i].mjValidation = 'ok'; sorts[i].mjValidated = true;
  delete sorts[i].mjReviewed;   // le MJ a tranché : plus de diff à montrer
  try {
    await saveDoc('characters', c.id, { deck_sorts: sorts });
    c.deck_sorts = sorts;
    showNotif(`« ${sorts[i].nom || 'Sort'} » validé.`, 'success');
  } catch (e) { notifySaveError(e); return; }
  await PAGES.admin();
}
async function _adminValidateAllSpells() {
  if (!STATE.isAdmin) return;
  const pending = (_cmjState.vm?.items || []).filter(i => i.sec === 'sorts');
  if (!pending.length) return;
  const byChar = new Map();
  pending.forEach(it => {
    const [, cid, idx] = it.id.split(':');
    if (!byChar.has(cid)) byChar.set(cid, new Set());
    byChar.get(cid).add(parseInt(idx));
  });
  let total = 0;
  for (const [cid, idxs] of byChar) {
    const c = (STATE.characters || []).find(x => x.id === cid); if (!c) continue;
    const sorts = (c.deck_sorts || []).map(s => ({ ...s }));
    idxs.forEach(i => { if (sorts[i]) { sorts[i].mjValidation = 'ok'; sorts[i].mjValidated = true; delete sorts[i].mjReviewed; total++; } });
    try { await saveDoc('characters', c.id, { deck_sorts: sorts }); c.deck_sorts = sorts; }
    catch (e) { notifySaveError(e); }
  }
  if (total) showNotif(`${total} sort${total > 1 ? 's validés' : ' validé'}.`, 'success');
  await PAGES.admin();
}

// ── Rendu ──
function _cmjOpen(vm) {
  _cmjState.vm = vm;
  const routeTab = getRouteSub('admin');
  if (['todo', 'players', 'settings'].includes(routeTab)) {
    _cmjState.tab = routeTab;
  } else if (!_cmjState.tab) {
    const stored = (() => { try { return localStorage.getItem(_CMJ_TAB_KEY) || ''; } catch { return ''; } })();
    _cmjState.tab = ['todo', 'players', 'settings'].includes(stored) ? stored : (vm.items.length ? 'todo' : 'settings');
  }
  if (_cmjState.tab === 'todo' && !vm.items.length) _cmjState.tab = 'settings';
  if (routeTab !== _cmjState.tab) setRouteSub('admin', _cmjState.tab, { replace: true });
  if (_cmjState.cur >= _cmjVisible().length) _cmjState.cur = Math.max(0, _cmjVisible().length - 1);
  _cmjRender();
  _cmjMount();
}
function _cmjSetTab(id, { syncRoute = true } = {}) {
  if (!['todo', 'players', 'settings'].includes(id)) return;
  _cmjState.tab = id; try { localStorage.setItem(_CMJ_TAB_KEY, id); } catch { /* stockage indisponible */ }
  if (syncRoute) setRouteSub('admin', id);
  _cmjState.refocus = null; _cmjRender(); window.scrollTo(0, 0);
}
function _cmjRender() {
  const root = document.getElementById('main-content'); if (!root) return;
  const vm = _cmjState.vm || { items: [], players: [], settings: [] };
  const n = vm.items.length;
  const tabs = [
    { id: 'todo', l: 'À traiter', badge: n, hot: n > 0 },
    { id: 'players', l: 'Joueurs', badge: vm.players.length },
    { id: 'settings', l: 'Réglages' },
  ];
  const tabsHtml = tabs.map((t, i) => `<button type="button" role="tab" class="cmj-tab${_cmjState.tab === t.id ? ' on' : ''}" data-cmj-tab="${t.id}" data-nav-page="admin" data-nav-sub="${t.id}" aria-selected="${_cmjState.tab === t.id}" title="${t.l} (${i + 1})">${_esc(t.l)}${t.badge != null ? `<span class="cmj-n${t.hot ? ' hot' : ''}">${t.badge}</span>` : ''}</button>`).join('');
  const view = _cmjState.tab === 'players' ? _cmjRenderPlayers() : _cmjState.tab === 'settings' ? _cmjRenderSettings() : _cmjRenderTodo();
  root.innerHTML = `<div class="cmj">${_CMJ_SPRITE}
    <div class="cmj-head">
      <div class="cmj-brand"><h1>Console MJ</h1><small>${_esc(vm.adventure || 'Aventure')} · ${vm.players.length} membre${vm.players.length > 1 ? 's' : ''}</small></div>
      <div class="cmj-tabs" role="tablist">${tabsHtml}</div>
    </div>
    <div class="cmj-body">${view}</div>
  </div>`;
  _cmjAfterRender();
}
function _cmjRow(i) {
  const idx = _cmjVisible().indexOf(i);
  const sp = i.spell;
  const tag = i.tone === 'danger' ? '<span class="cmj-pill red">Bloquant</span>' : '';
  const pri = i.act === 'Valider' ? 'cmj-btn ok' : (i.auto || /Ouvrir|Créer/.test(i.act)) ? 'cmj-btn gh' : 'cmj-btn pri';
  return `<div class="cmj-row${_cmjState.open.has(i.id) ? ' open' : ''}${idx === _cmjState.cur ? ' cur' : ''}" data-id="${_esc(i.id)}">
    <div class="cmj-rw" tabindex="-1" data-cmj-idx="${idx}"><span class="cmj-mk ${i.tone}" aria-hidden="true"></span>
      <div class="cmj-rt"><b>${_esc(i.title)}${i.who ? `<span class="cmj-who">${_esc(i.who)}</span>` : ''}${tag}</b><small>${sp ? `${_esc(sp.cout)} · ${_esc(sp.portee)}` : _esc(i.detail || '')}</small></div>
      <div class="cmj-ra">${sp ? `<button type="button" class="cmj-btn gh" ${i.secondary || ''}>${_esc(i.secondaryLabel || 'Ouvrir la fiche')}</button>` : ''}<button type="button" class="${pri}" ${i.attrs || ''}>${i.act === 'Valider' ? _cmjIc('check') : ''}${_esc(i.act)}</button>${sp ? `<button type="button" class="cmj-exp" data-cmj-exp="${_esc(i.id)}" aria-label="Détail du sort" aria-expanded="${_cmjState.open.has(i.id)}">${_cmjIc('chev')}</button>` : ''}</div>
    </div>
    ${sp ? `<div class="cmj-spell"><div><div class="cmj-facts"><span>Coût <b>${_esc(sp.cout)}</b></span><span>Portée <b>${_esc(sp.portee)}</b></span></div>${sp.effet ? `<p>${_esc(sp.effet)}</p>` : '<p class="cmj-dim">Pas de description.</p>'}${sp.runes.length ? `<div class="cmj-runes">${sp.runes.map(r => `<span>${_esc(r)}</span>`).join('')}</div>` : ''}</div></div>` : ''}
  </div>`;
}
function _cmjRenderTodo() {
  const vm = _cmjState.vm;
  if (!vm.items.length) return `<div class="cmj-empty"><span class="cmj-ok">${_cmjIc('check')}</span><h3>Rien à traiter</h3><p>Comptes, personnages, sorts, groupes et tokens sont alignés. Les nouveaux points apparaîtront ici.</p></div>`;
  const count = s => vm.items.filter(i => i.sec === s).length;
  const autos = vm.items.filter(i => i.auto);
  const autoOps = new Set(autos.map(i => i.attrs)).size;
  const nav = [{ id: 'all', label: 'Tout', ic: 'inbox' }, ..._CMJ_SECTIONS].map(s => {
    const c = s.id === 'all' ? vm.items.length : count(s.id);
    return `<button type="button" class="cmj-nv${_cmjState.sec === s.id ? ' on' : ''}${c ? '' : ' zero'}" data-cmj-sec="${s.id}">${_cmjIc(s.ic)}<span>${_esc(s.label)}</span><b>${c}</b></button>`;
  }).join('');
  const vis = _cmjVisible();
  if (_cmjState.cur >= vis.length) _cmjState.cur = Math.max(0, vis.length - 1);
  const secs = _CMJ_SECTIONS.filter(s => _cmjState.sec === 'all' || _cmjState.sec === s.id).map(s => {
    const rows = vis.filter(i => i.sec === s.id);
    if (!rows.length) return '';
    const bulk = s.bulk && rows.length > 1 ? `<button type="button" class="cmj-btn gh" data-cmj-bulk="${s.id}">${_cmjIc(s.id === 'sorts' ? 'check' : 'wrench')}${_esc(s.bulk)} (${rows.length})</button>` : '';
    return `<section class="cmj-sec"><div class="cmj-sh">${_cmjIc(s.ic)}<h3>${_esc(s.label)}</h3><span class="cmj-c">${rows.length}</span><span class="cmj-sp"></span>${s.auto ? '<span class="cmj-tagauto">Réparable automatiquement</span>' : ''}${bulk}</div><div class="cmj-rows">${rows.map(_cmjRow).join('')}</div></section>`;
  }).join('');
  return `<div class="cmj-inbox">
    <aside class="cmj-side"><nav class="cmj-nav" aria-label="Filtrer par sujet">${nav}</nav>
      ${autos.length ? `<div class="cmj-auto"><span class="cmj-lbl">Correction automatique</span><p><b>${autos.length} point${autos.length > 1 ? 's' : ''}</b> se corrigent sans décision de ta part : participants de groupes et tokens VTT.</p><button type="button" class="cmj-btn pri" data-cmj-autoall>${_cmjIc('wrench')}Tout réparer</button></div>` : ''}
      <div class="cmj-keys"><span><kbd>↑</kbd><kbd>↓</kbd> naviguer</span><span><kbd>Entrée</kbd> action</span><span><kbd>Espace</kbd> détail du sort</span></div>
    </aside>
    <div><div class="cmj-ihead"><h2>${vm.items.length} point${vm.items.length > 1 ? 's' : ''} à traiter</h2><small>${autos.length ? `dont ${autos.length} réparable${autos.length > 1 ? 's' : ''} en ${autoOps} opération${autoOps > 1 ? 's' : ''}` : 'chacun demande une décision'}</small></div>${secs}</div>
  </div>`;
}
function _cmjRenderPlayers() {
  const vm = _cmjState.vm;
  const issues = vm.players.filter(p => p.issue).length;
  const q = _cmjState.pq.trim().toLowerCase();
  let list = vm.players.filter(p => (_cmjState.pf === 'all' || p.issue) && (!q || [p.pseudo, p.email, ...p.chars].join(' ').toLowerCase().includes(q)));
  const k = _cmjState.psort;
  list = list.slice().sort((a, b) => k === 'since' ? String(b.since).localeCompare(String(a.since)) : k === 'role' ? (a.role === 'mj' ? -1 : b.role === 'mj' ? 1 : a.pseudo.localeCompare(b.pseudo, 'fr')) : a.pseudo.localeCompare(b.pseudo, 'fr'));
  const hb = (id, l) => `<button type="button" data-cmj-psort="${id}" class="${k === id ? 'on' : ''}">${_esc(l)}${k === id ? ' ↓' : ''}</button>`;
  const prow = p => {
    const live = p.issue && vm.items.some(i => i.id === p.issueItem);
    const avatar = p.avatar
      ? `<img src="${_esc(p.avatar)}" alt="" loading="lazy" decoding="async">`
      : _esc((p.pseudo[0] || '?').toUpperCase());
    return `<div class="cmj-pr"><div class="cmj-pl"><span class="cmj-av" style="--c:${p.color}">${avatar}</span><div><b>${_esc(p.pseudo)}</b><small>${_esc(p.email || '')}</small></div></div>
      <span class="cmj-rl">${p.role === 'mj' ? '<span class="cmj-pill blu">MJ</span>' : '<span class="cmj-dt">Joueur</span>'}</span>
      <div class="cmj-chars">${p.chars.length ? p.chars.map(c => `<span>${_esc(c)}</span>`).join('') : `<em>${p.role === 'mj' ? '—' : 'Aucun'}</em>`}</div>
      <span class="cmj-dt">${_esc(p.sinceLabel || '—')}</span>
      <span class="cmj-st">${p.issue ? (live ? `<button type="button" class="cmj-pill ${p.issueTone}" data-cmj-goto="${p.issueItem}" title="Voir dans À traiter">${_esc(p.issueLabel)} →</button>` : `<span class="cmj-pill ${p.issueTone}">${_esc(p.issueLabel)}</span>`) : ''}</span>
      <div class="cmj-pa">${p.issue && p.issueAct && live ? `<button type="button" class="cmj-btn gh" ${p.issueAttrs}>${_esc(p.issueAct)}</button>` : ''}</div></div>`;
  };
  return `<div class="cmj-tool"><label class="cmj-search">${_cmjIc('search')}<input type="search" id="cmj-pq" placeholder="Pseudo, e-mail ou personnage…" value="${_esc(_cmjState.pq)}" aria-label="Rechercher un joueur"><kbd>/</kbd></label><span class="cmj-sp"></span>
    <div class="cmj-seg" role="group" aria-label="Filtre"><button type="button" data-cmj-pf="all" class="${_cmjState.pf === 'all' ? 'on' : ''}">Tous <em>${vm.players.length}</em></button><button type="button" data-cmj-pf="issue" class="${_cmjState.pf === 'issue' ? 'on' : ''}">À vérifier <em>${issues}</em></button></div></div>
    <div class="cmj-ptab"><div class="cmj-pr hd">${hb('pseudo', 'Joueur')}${hb('role', 'Rôle')}<span>Personnages</span>${hb('since', 'Inscription')}<span>État</span><span></span></div>
    ${list.length ? list.map(prow).join('') : `<div class="cmj-nores">Aucun joueur ne correspond.</div>`}</div>`;
}
function _cmjRenderSettings() {
  const vm = _cmjState.vm;
  const q = _cmjState.sq.trim().toLowerCase();
  const hl = s => { const e = _esc(s); if (!q) return e; const i = s.toLowerCase().indexOf(q); return i < 0 ? e : _esc(s.slice(0, i)) + '<mark>' + _esc(s.slice(i, i + q.length)) + '</mark>' + _esc(s.slice(i + q.length)); };
  const groups = vm.settings.map(g => ({ ...g, items: g.items.filter(x => !q || (x.t + ' ' + x.s + ' ' + g.label).toLowerCase().includes(q)) })).filter(g => g.items.length);
  return `<div class="cmj-tool"><label class="cmj-search">${_cmjIc('search')}<input type="search" id="cmj-sq" placeholder="Rechercher un réglage…" value="${_esc(_cmjState.sq)}" aria-label="Rechercher un réglage"><kbd>/</kbd></label></div>
    ${groups.length ? `<div class="cmj-sgrid">${groups.map(g => `<section class="cmj-grp"><h3 class="cmj-lbl">${_esc(g.label)}</h3><div class="cmj-list">${g.items.map(x => `<button type="button" class="cmj-strow" data-action="_adminLazyOpen" data-fn="${_esc(x.fn)}" data-module="${_esc(x.mod)}"><span class="cmj-sic" style="--a:${x.a}">${_cmjIc(x.ic)}</span><span class="cmj-strow-txt"><b>${hl(x.t)}</b><small>${hl(x.s)}</small></span>${_cmjIc('right', 'go')}</button>`).join('')}</div></section>`).join('')}</div>`
      : `<div class="cmj-empty"><h3>Aucun réglage trouvé</h3><p>Essaie « dégâts », « runes » ou « émotes ».</p></div>`}`;
}
function _cmjAfterRender() {
  if (_cmjState.refocus) {
    const el = document.getElementById(_cmjState.refocus);
    if (el) { el.focus(); try { el.setSelectionRange(el.value.length, el.value.length); } catch { /* input sans sélection (type number…) */ } }
    _cmjState.refocus = null;
  }
}
function _cmjMoveCur(d) {
  const vis = _cmjVisible(); if (!vis.length) return;
  _cmjState.cur = Math.max(0, Math.min(vis.length - 1, _cmjState.cur + d));
  document.querySelectorAll('.cmj-row.cur').forEach(r => r.classList.remove('cur'));
  const el = document.querySelector(`.cmj-rw[data-cmj-idx="${_cmjState.cur}"]`);
  if (el) { el.parentElement.classList.add('cur'); el.focus(); const r = el.getBoundingClientRect(); if (r.top < 100 || r.bottom > innerHeight - 20) window.scrollBy({ top: r.top - innerHeight / 2, behavior: 'smooth' }); }
}
function _cmjToggle(id) {
  _cmjState.open.has(id) ? _cmjState.open.delete(id) : _cmjState.open.add(id);
  const r = document.querySelector(`.cmj-row[data-id="${CSS.escape(id)}"]`);
  if (r) { r.classList.toggle('open', _cmjState.open.has(id)); r.querySelector('.cmj-exp')?.setAttribute('aria-expanded', _cmjState.open.has(id)); }
}
// Déclenche l'action principale de la ligne courante (dernier bouton d'action,
// hors chevron) — réutilise le câblage du bouton (registre data-action ou nav).
function _cmjActivateCur() {
  const cur = _cmjVisible()[_cmjState.cur]; if (!cur) return;
  const row = document.querySelector(`.cmj-row[data-id="${CSS.escape(cur.id)}"]`); if (!row) return;
  const btns = row.querySelectorAll('.cmj-ra .cmj-btn');
  btns[btns.length - 1]?.click();
}
async function _cmjRepairAll() {
  try { await _adminRepairQuestParticipants(); } catch (e) { console.error('[cmj] repair quests', e); }
  try { await _adminRepairVttData(); } catch (e) { console.error('[cmj] repair vtt', e); }
}
function _cmjMount() {
  if (_cmjMounted) return; _cmjMounted = true;
  document.addEventListener('click', e => {
    if (!document.querySelector('.cmj')) return;
    const t = e.target.closest('[data-cmj-tab],[data-cmj-sec],[data-cmj-exp],[data-cmj-bulk],[data-cmj-autoall],[data-cmj-pf],[data-cmj-psort],[data-cmj-goto],.cmj-rw');
    if (!t) return;
    if ((e.ctrlKey || e.metaKey) && t.matches('[data-nav-sub]')) return;
    if (t.dataset.cmjTab) return _cmjSetTab(t.dataset.cmjTab);
    if (t.dataset.cmjSec) { _cmjState.sec = t.dataset.cmjSec; _cmjState.cur = 0; return _cmjRender(); }
    if (t.dataset.cmjExp) return _cmjToggle(t.dataset.cmjExp);
    if (t.dataset.cmjBulk) { const s = t.dataset.cmjBulk; return s === 'sorts' ? _adminValidateAllSpells() : s === 'quetes' ? _adminRepairQuestParticipants() : _adminRepairVttData(); }
    if (t.hasAttribute('data-cmj-autoall')) { return _cmjRepairAll(); }
    if (t.dataset.cmjPf) { _cmjState.pf = t.dataset.cmjPf; return _cmjRender(); }
    if (t.dataset.cmjPsort) { _cmjState.psort = t.dataset.cmjPsort; return _cmjRender(); }
    if (t.dataset.cmjGoto) { _cmjState.sec = 'all'; _cmjState.tab = 'todo'; try { localStorage.setItem(_CMJ_TAB_KEY, 'todo'); } catch { /* stockage indisponible */ } setRouteSub('admin', 'todo'); _cmjState.cur = _cmjVisible().findIndex(i => i.id === t.dataset.cmjGoto); _cmjRender(); const r = document.querySelector(`.cmj-row[data-id="${CSS.escape(t.dataset.cmjGoto)}"]`); if (r) { r.classList.add('flash'); r.querySelector('.cmj-rw')?.focus({ preventScroll: false }); } return; }
    if (t.classList.contains('cmj-rw') && !e.target.closest('button')) { _cmjState.cur = +t.dataset.cmjIdx; _cmjMoveCur(0); const id = t.parentElement.dataset.id; if (_cmjVisible().find(i => i.id === id)?.spell) _cmjToggle(id); }
  });
  document.addEventListener('input', e => {
    if (!document.querySelector('.cmj')) return;
    if (e.target.id === 'cmj-pq') { _cmjState.pq = e.target.value; _cmjState.refocus = 'cmj-pq'; _cmjRender(); }
    if (e.target.id === 'cmj-sq') { _cmjState.sq = e.target.value; _cmjState.refocus = 'cmj-sq'; _cmjRender(); }
  });
  document.addEventListener('keydown', e => {
    if (!document.querySelector('.cmj')) return;
    const typing = isTypingTarget(document.activeElement);
    if (typing) { if (e.key === 'Escape') document.activeElement.blur(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (['1', '2', '3'].includes(e.key)) return _cmjSetTab(['todo', 'players', 'settings'][+e.key - 1]);
    if (e.key === '/') { const i = document.getElementById('cmj-pq') || document.getElementById('cmj-sq'); if (_cmjState.tab !== 'todo' && i) { e.preventDefault(); i.focus(); } return; }
    if (_cmjState.tab !== 'todo') return;
    const vis = _cmjVisible(); const cur = vis[_cmjState.cur];
    if (e.key === 'ArrowDown' || e.key === 'j') { e.preventDefault(); _cmjMoveCur(1); }
    else if (e.key === 'ArrowUp' || e.key === 'k') { e.preventDefault(); _cmjMoveCur(-1); }
    else if (e.key === 'Enter' && cur && !e.target.closest('button')) { e.preventDefault(); _cmjActivateCur(); }
    else if (e.key === ' ' && cur?.spell && !e.target.closest('button')) { e.preventDefault(); _cmjToggle(cur.id); }
  });
}

// ══════════════════════════════════════════════════════════════════════════════
// PAGE
// ══════════════════════════════════════════════════════════════════════════════
Object.assign(PAGES, {
  async admin() {
    if (!STATE.isAdmin) { const { navigate } = await import('../core/navigation.js'); navigate('dashboard'); return; }
    const [users, quests, vttTokens] = await Promise.all([
      loadAllUsers(STATE.adventure),
      Promise.resolve(getCachedCollection('quests') || loadCollection('quests')).catch(() => []),
      // Quota : le diagnostic ne concerne que les tokens liés à un perso/PNJ
      // (invocations comprises, typées 'npc') — pas les ennemis de toutes les
      // scènes. La réparation manuelle, elle, relit toute la collection.
      loadCollectionWhere('vttTokens', 'type', 'in', ['player', 'npc']).catch(() => []),
    ]);

    const adv = STATE.adventure || {};
    const memberUids = new Set([...(adv.accessList || []), ...(adv.players || []), ...(adv.admins || [])]);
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
      return denorm || u?.pseudo || u?.email || (uid ? `UID ${uid.slice(0, 6)}...` : 'Compte inconnu');
    };
    const spellValidationState = (s) => s?.mjValidation
      || (typeof s?.mjValidated === 'boolean' ? (s.mjValidated ? 'ok' : 'pending') : 'ok');

    const visibleUsers = users.filter(u => {
      const uid = u.id || u.uid || '';
      return uid && !absorbedUids.has(uid) && (memberUids.has(uid) || relinkSourceFor(u));
    });
    const sortedUsers = [...visibleUsers].sort((a, b) => (a.pseudo || '').localeCompare(b.pseudo || '', 'fr'));
    const relinkItems = visibleUsers
      .map(u => ({ user: u, uid: u.id || u.uid || '', oldUid: relinkSourceFor(u) }))
      .filter(x => x.uid && x.oldUid);
    const invalidOwnerChars = (STATE.characters || [])
      .filter(c => !c.uid || absorbedUids.has(c.uid) || !memberUids.has(c.uid));
    const playerUids = [...new Set([...(adv.players || []), ...(adv.accessList || [])])]
      .filter(uid => uid && !(adv.admins || []).includes(uid) && !absorbedUids.has(uid));
    const playersWithoutChar = playerUids
      .filter(uid => (charCountByUid.get(uid) || 0) === 0)
      .filter(uid => !relinkItems.some(x => x.uid === uid || x.oldUid === uid));
    const pendingSpells = [];
    (STATE.characters || []).forEach(c => {
      (c.deck_sorts || []).forEach((s, idx) => {
        if (spellValidationState(s) === 'pending') pendingSpells.push({ c, s, idx });
      });
    });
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
      const parts = Array.isArray(q?.participants) ? q.participants : [];
      const deduped = dedupeQuestParticipants(parts);
      if (deduped.length < parts.length) {
        questParticipantIssues.push({
          q,
          title: 'Participants dupliqués',
          text: `${q.titre || 'Groupe'} · ${parts.length - deduped.length} doublon${parts.length - deduped.length > 1 ? 's' : ''}`,
        });
      }
      parts.forEach(p => {
        const uid = p?.uid || '';
        const char = p?.charId ? charById.get(p.charId) : null;
        if (!uid) {
          questParticipantIssues.push({ q, title: 'Participant sans compte', text: `${q.titre || 'Groupe'} · ${p?.nom || 'Inconnu'}` });
        } else if (absorbedUids.has(uid)) {
          questParticipantIssues.push({ q, title: 'Participant sur ancien compte', text: `${q.titre || 'Groupe'} · ${p?.nom || userLabel(uid)}` });
        } else if (!memberUids.has(uid)) {
          questParticipantIssues.push({ q, title: 'Participant hors aventure', text: `${q.titre || 'Groupe'} · ${p?.nom || userLabel(uid)}` });
        }
        if (p?.charId && !char) {
          questParticipantIssues.push({ q, removedId: p.charId, title: 'Personnage de quête introuvable', text: `${q.titre || 'Groupe'} · ${p?.nom || p.charId}` });
        } else if (char?.uid && uid && accountRelinks[uid] !== char.uid && char.uid !== uid) {
          questParticipantIssues.push({ q, title: 'Compte/personnage incohérents', text: `${q.titre || 'Groupe'} · ${p?.nom || char.nom || userLabel(uid)}` });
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
          tokenIssues.push({ t, title: 'Token sans personnage', text: `${tokenName} · personnage introuvable`, repairable: false });
        } else if ((owner || null) !== (c.uid || null)) {
          tokenIssues.push({ t, title: 'Token propriétaire désynchronisé', text: `${tokenName} · attendu ${userLabel(c.uid)}`, repairable: true });
        } else if (owner && (absorbedUids.has(owner) || !memberUids.has(owner))) {
          tokenIssues.push({ t, title: 'Token avec propriétaire invalide', text: `${tokenName} · ${userLabel(owner)}`, repairable: false, charId: c.id });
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
          title: 'Tokens en réserve dupliqués',
          text: `${c?.nom || id} · ${count} tokens hors map`,
          repairable: true,
        });
      }
    });
    // ── File unifiée « À traiter » (une entrée par source, zéro doublon) ──
    const items = [];
    relinkItems.forEach(({ user, uid, oldUid }) => items.push({
      id: `relink:${uid}`, sec: 'comptes', tone: 'warn', title: 'Compte à relier',
      detail: `${user.pseudo || user.email || uid} · ancien compte à réassocier`,
      act: 'Relier',
      attrs: `data-action="_adminRelinkPlayer" data-old-uid="${_esc(oldUid)}" data-new-uid="${_esc(uid)}" data-name="${_esc(user.pseudo || user.email || uid)}"`,
    }));
    duplicateEmailGroups.forEach(g => items.push({
      id: `dup:${g.email}`, sec: 'comptes', tone: 'warn', title: 'Comptes en double',
      detail: `${g.email} · ${g.uids.length} comptes actifs`,
      act: 'Fusionner',
      attrs: `data-action="_adminMergeDuplicate" data-uids="${_esc(g.uids.join(','))}" data-email="${_esc(g.email)}"`,
    }));
    playersWithoutChar.forEach(uid => items.push({
      id: `nochar:${uid}`, sec: 'comptes', tone: 'info', title: 'Joueur sans personnage',
      detail: `${userLabel(uid)} · aucun personnage créé`,
      act: 'Créer', attrs: 'data-navigate="characters"',
    }));
    invalidOwnerChars.forEach(c => items.push({
      id: `char:${c.id}`, sec: 'persos', tone: 'danger',
      title: `${c.nom || 'Personnage'} n’a pas de propriétaire actif`,
      detail: `Rattaché à ${c.ownerPseudo || userLabel(c.uid)} · invisible pour son joueur`,
      act: 'Ouvrir la fiche', attrs: `data-action="_goToChar" data-id="${_esc(c.id)}"`,
    }));
    pendingSpells.forEach(({ c, s, idx }) => {
      const pm = Number.isFinite(parseInt(s.pmOverride)) ? parseInt(s.pmOverride) : (parseInt(s.pm) || 0);
      const owner = c.ownerPseudo || userLabel(c.uid);
      items.push({
        id: `spell:${c.id}:${idx}`, sec: 'sorts', tone: 'info', title: s.nom || 'Sort sans nom',
        who: `${c.nom || 'Personnage'}${owner ? ` · ${owner}` : ''}`,
        act: 'Valider',
        attrs: `data-action="_adminValidateSpell" data-id="${_esc(c.id)}" data-idx="${idx}"`,
        // File de validation : diff avant → après, composition, note au joueur.
        secondary: `data-action="_openSpellReview" data-char-id="${_esc(c.id)}" data-spell-id="${_esc(s.id || '')}" data-idx="${idx}"`,
        secondaryLabel: 'Relire',
        spell: { cout: `${pm} PM`, portee: s.portee || '—', effet: s.effet || '', runes: (Array.isArray(s.runes) ? s.runes.filter(Boolean) : []) },
      });
    });
    questParticipantIssues.forEach((i, n) => items.push({
      id: `quest:${n}`, sec: 'quetes', tone: 'warn', title: i.title, detail: i.text,
      act: 'Réparer', auto: true, attrs: `data-action="_adminRepairQuestParticipants"${i.removedId ? ` data-char-id="${_esc(i.removedId)}"` : ''}`,
    }));
    tokenIssues.forEach((i, n) => {
      const danger = /sans personnage/i.test(i.title || '');
      items.push({
        id: `token:${n}`, sec: 'vtt', tone: danger ? 'danger' : 'warn', title: i.title, detail: i.text,
        act: i.repairable ? 'Réparer' : (i.charId ? 'Ouvrir la fiche' : 'Ouvrir la table'),
        auto: !!i.repairable,
        attrs: i.repairable ? 'data-action="_adminRepairVttData"' : (i.charId ? `data-action="_goToChar" data-id="${_esc(i.charId)}"` : 'data-navigate="vtt"'),
      });
    });

    // ── Tableau Joueurs ──
    const charNamesByUid = new Map();
    (STATE.characters || []).forEach(c => { if (c?.uid && c.nom) { if (!charNamesByUid.has(c.uid)) charNamesByUid.set(c.uid, []); charNamesByUid.get(c.uid).push(c.nom); } });
    const relinkByUid = new Map(relinkItems.map(x => [x.uid, x]));
    const dupByEmail = new Map(duplicateEmailGroups.map(g => [g.email, g]));
    const noCharSet = new Set(playersWithoutChar);
    const vmPlayers = sortedUsers.map((u, n) => {
      const uid = u.id || u.uid || '';
      const email = String(u.email || '').trim();
      const role = (adv.admins || []).includes(uid) ? 'mj' : 'joueur';
      const memberProfileRaw = profiles[uid];
      const memberProfile = typeof memberProfileRaw === 'string' ? {} : (memberProfileRaw || {});
      const avatarRaw = u.avatarIcon || memberProfile.avatarIcon
        || (uid === STATE.user?.uid ? STATE.profile?.avatarIcon : '')
        || u.photoURL || u.photo || u.avatar || memberProfile.photoURL || memberProfile.photo || memberProfile.avatar || '';
      let issue = null, issueItem = '', issueLabel = '', issueTone = 'mut', issueAct = '', issueAttrs = '';
      if (relinkByUid.has(uid)) {
        const r = relinkByUid.get(uid);
        issue = 'relink'; issueItem = `relink:${uid}`; issueLabel = 'Compte à relier'; issueTone = 'amb'; issueAct = 'Relier';
        issueAttrs = `data-action="_adminRelinkPlayer" data-old-uid="${_esc(r.oldUid)}" data-new-uid="${_esc(uid)}" data-name="${_esc(u.pseudo || email || uid)}"`;
      } else if (email && dupByEmail.has(email.toLowerCase())) {
        const g = dupByEmail.get(email.toLowerCase());
        issue = 'dup'; issueItem = `dup:${g.email}`; issueLabel = 'Compte en double'; issueTone = 'amb'; issueAct = 'Fusionner';
        issueAttrs = `data-action="_adminMergeDuplicate" data-uids="${_esc(g.uids.join(','))}" data-email="${_esc(g.email)}"`;
      } else if (noCharSet.has(uid)) {
        issue = 'nochar'; issueItem = `nochar:${uid}`; issueLabel = 'Sans personnage'; issueTone = 'mut';
      }
      return {
        uid, pseudo: u.pseudo || '—', email, role,
        avatar: avatarRaw ? resolveAvatarUrl(avatarRaw) : '',
        since: u.createdAt || '',
        sinceLabel: u.createdAt ? new Date(u.createdAt).toLocaleDateString('fr', { day: 'numeric', month: 'short', year: 'numeric' }) : '—',
        chars: charNamesByUid.get(uid) || [],
        color: _CMJ_PALETTE[n % _CMJ_PALETTE.length],
        issue, issueItem, issueLabel, issueTone, issueAct, issueAttrs,
      };
    });

    // ── Réglages (14 modales, 5 groupes) ──
    const settingsGroups = [
      { id: 'fiche', label: 'Fiche de personnage', items: [
        { t: 'Règles de personnage', s: 'Modificateurs, PV, PM, CA, deck', ic: 'sigma', a: '#5bc0eb', fn: 'openCharacterRulesAdmin', mod: 'characters' },
        { t: 'Slots d’équipement', s: 'Emplacements visibles sur les fiches', ic: 'bag', a: '#22c38e', fn: 'openEquipmentSlotsAdmin', mod: 'characters' },
        { t: 'Types d’armure', s: 'Types boutique et bonus de set', ic: 'shield', a: '#7eb0ff', fn: 'openArmorSetsAdmin', mod: 'characters' },
      ] },
      { id: 'combat', label: 'Combat', items: [
        { t: 'Formats d’arme', s: 'Physique ou magique selon le format', ic: 'sword', a: '#ff8b6b', fn: 'openWeaponFormatsAdmin', mod: 'characters' },
        { t: 'Types de dégâts', s: 'Éléments, résistances, couleurs', ic: 'zap', a: '#f4c430', fn: 'openDamageTypesAdmin', mod: 'characters' },
        { t: 'Styles de combat', s: 'Bonus selon l’arme équipée', ic: 'swords', a: '#9d8cff', fn: 'openCombatStylesAdmin', mod: 'characters' },
      ] },
      { id: 'magie', label: 'Magie', items: [
        { t: 'Système de sorts', s: 'Forge de runes ou création classique', ic: 'star', a: '#e8b84b', fn: 'openSpellSystemAdmin', mod: 'characters' },
        { t: 'Matrices de sorts', s: 'Runes, noyaux, combinaisons', ic: 'layers', a: '#bca0ff', fn: 'openSpellMatricesAdmin', mod: 'characters' },
      ] },
      { id: 'artisanat', label: 'Artisanat', items: [
        { t: 'Recettes d’artisanat', s: 'Matériaux, quantités et paliers de fabrication', ic: 'layers', a: '#31d2a0', fn: 'openArtisanRecipesAdmin', mod: '../shared/artisan-settings' },
      ] },
      { id: 'table', label: 'Table & VTT', items: [
        { t: 'Compétences de dés', s: 'Jets proposés aux joueurs', ic: 'dice', a: '#4f8cff', fn: '_ouvrirGestionDes', mod: 'histoire' },
        { t: 'États & conditions', s: 'Effets appliqués aux tokens', ic: 'drop', a: '#f97316', fn: '_vttConditionConfig', mod: 'vtt/vtt' },
        { t: 'Émotes VTT', s: 'Réactions sur la table', ic: 'smile', a: '#22c38e', fn: '_ouvrirGestionEmotes', mod: 'vtt/vtt' },
      ] },
      { id: 'cat', label: 'Catalogues', items: [
        { t: 'Raretés d’objets', s: 'Noms, ordre et couleurs', ic: 'star', a: '#c084fc', fn: 'openRaritiesAdmin', mod: '../shared/rarity' },
        { t: 'Catégories de hauts-faits', s: 'Galerie, filtres et couleurs', ic: 'trophy', a: '#e8b84b', fn: 'openAchievementCategoriesAdmin', mod: 'achievements', requires: 'achievements' },
        { t: 'Rangs du bestiaire', s: 'Menaces, filtres et couleurs', ic: 'skull', a: '#ff5a7e', fn: 'openBestiaryRanksAdmin', mod: 'bestiary', requires: 'bestiaire' },
      ] },
    ].map(g => ({ ...g, items: g.items.filter(x => !x.requires || isFeatureEnabled(x.requires)) })).filter(g => g.items.length);

    _cmjOpen({ adventure: adv.nom || 'Aventure', items, players: vmPlayers, settings: settingsGroups });
  },
});

registerActions({
  _adminValidateSpell:   (btn) => _adminValidateSpell(btn.dataset.id, btn.dataset.idx),
  _adminRepairQuestParticipants: (btn) => _adminRepairQuestParticipants(btn.dataset.charId),
  _adminRepairVttData:           () => _adminRepairVttData(),
  // Admin lazy-load tools
  _adminLazyOpen:        async (btn) => {
    const fn  = btn.dataset.fn;
    const mod = btn.dataset.module;
    // Les modales admin empruntent les styles de leur feature d'origine → on
    // charge la feuille correspondante AVANT d'ouvrir (sinon modale sans style).
    const cssPage = { 'characters': 'characters', 'histoire': 'histoire', 'vtt/vtt': 'vtt', '../shared/rarity': 'shop', '../shared/artisan-settings': 'shop' }[mod];
    if (cssPage) {
      try { const { _ensureFeatureCss } = await import('../core/navigation.js'); await _ensureFeatureCss(cssPage); } catch (err) { console.warn('[admin-console] chargement du CSS de la page', err); }
    }
    const loaded = await import(`./${mod}.js`);
    if (typeof loaded?.[fn] === 'function') { loaded[fn](); return; }
    const proxy = document.createElement('button');
    proxy.dataset.action = fn;
    dispatchAction(proxy, new Event('click'));
  },
  // File de validation des sorts (tous les persos) : styles de la fiche perso + module à la demande.
  _openSpellReview: async (btn) => {
    try { const { _ensureFeatureCss } = await import('../core/navigation.js'); await _ensureFeatureCss('characters'); } catch (err) { console.warn('[admin-console] chargement du CSS de la page', err); }
    const { openSpellReview } = await import('./characters/spell-review.js');
    openSpellReview({ charId: btn.dataset.charId, spellId: btn.dataset.spellId, idx: Number(btn.dataset.idx) });
  },
  _adminRelinkPlayer: (btn) => _adminRelinkPlayer(btn.dataset.oldUid, btn.dataset.newUid, btn.dataset.name),
  _adminMergeDuplicate: (btn) => _adminMergeDuplicate(btn.dataset.uids, btn.dataset.email),
  _adminMergeDuplicateConfirm: () => _adminMergeDuplicateConfirm(),
  _adminMergeDuplicateCancel: () => closeModalDirect(),
});

// Retour/Avance entre les onglets de la console sans relire Firestore.
document.addEventListener('app:route-sub-changed', (event) => {
  const { page, sub } = event.detail || {};
  if (page === 'admin' && _cmjState.vm && ['todo', 'players', 'settings'].includes(sub)) {
    event.preventDefault();
    _cmjSetTab(sub, { syncRoute: false });
  }
});
