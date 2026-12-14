// ══════════════════════════════════════════════════════════════════════════════
// VTT-PRESENCE.JS — Présence des joueurs sur la Table de Jeu Virtuelle
// ══════════════════════════════════════════════════════════════════════════════
// Extrait de vtt.js (Phase 1 du découpage, voir docs/vtt-decomposition.md).
// Colonne des joueurs actifs, alimentée par la présence app-wide. Le heartbeat
// unique vit dans shared/presence.js : le VTT ne double plus ses écritures.
// ══════════════════════════════════════════════════════════════════════════════

import { db, deleteDoc, serverTimestamp, writeBatch } from '../../config/firebase.js';
import { subscribeCollection } from '../../data/firestore.js';
import { PRESENCE_TTL_MS } from '../../shared/presence-ttl.js';
import { STATE } from '../../core/state.js';
import { VS } from './vtt-state.js';
import { _esc } from '../../shared/html.js';
import { bandPanel, closeBandPanel, showBandPanel } from './vtt-band-panel.js';
import { showNotif } from '../../shared/notifications.js';
import { confirmModal } from '../../shared/modal.js';
import { sortCharactersForDisplay } from '../../shared/char-stats.js';
import { characterPortraitSrc } from '../../shared/portraits.js';
import { makeStatsSessionKey, registerStatsSession, setActiveStatsSession, statsDateKey } from '../../shared/stats.js';
import { _sesRef, _statusRef, _presenceRef } from './vtt-refs.js';   // refs Firestore (leaf)
import { _renderTraySoon } from './vtt-tray.js';
import { _renderMiniSheet, _msCanView, _msAvailableCharacters } from './vtt-mini-fiche.js';
import { _renderShortRest, _checkShortRestAutoApply } from './vtt-rest.js';

// ── État local (intervalIds + listeners) ────────────────────────────
let _presUnsub = null;   // observer du listener session-live partagé
let _presRefresh  = null; // intervalId du rafraîchissement présence
let _sessionUpdating = false;

function _refreshPresenceConsumers() {
  _renderPresenceCol();
  if (STATE.isAdmin) _renderTraySoon();
  _renderShortRest();
  _checkShortRestAutoApply();
}

// Réutilise le listener session-live de la présence app-wide. Il n'y a donc
// ni second heartbeat, ni seconde lecture Firestore pour le VTT.
function _startPresence(onUpdate) {
  if (_presUnsub) return;
  _presUnsub = subscribeCollection('presence', rows => {
    const now = Date.now();
    VS.presence = {};
    rows.forEach(p => {
      const ts = p.lastSeen?.toMillis?.() ?? (typeof p.lastSeen === 'number' ? p.lastSeen : 0);
      if (ts > 0 && now - ts < PRESENCE_TTL_MS) {
        VS.presence[p.id] = { uid: p.id, pseudo: p.pseudo || '?', lastSeen: ts };
      }
    });
    _refreshPresenceConsumers();
    onUpdate?.();
  });
  // Filet de sécurité : re-rendre la présence toutes les 30s pour expirer les entrants inactifs
  _presRefresh = setInterval(_refreshPresenceConsumers, 30_000);
}

// Détache seulement cet observer : le listener session-live peut continuer à
// servir le bandeau et le chat sans nouvelle lecture.
function _resetPresence() {
  if (_presUnsub)        { _presUnsub(); _presUnsub = null; }
  if (_presRefresh)      { clearInterval(_presRefresh);    _presRefresh   = null; }
}

// MJ : retire un joueur de la présence du VTT en supprimant sa présence app-wide.
// Effet : il disparaît de la colonne pour tout le monde, et son doc cesse d'être
// relu à chaque ouverture du VTT (utile pour les entrées fantômes). Un joueur
// encore actif se ré-annonce à son prochain heartbeat (≤15 min) — c'est voulu.
// MJ : déclare / termine une session de jeu en cours (vtt/session.live).
// Les joueurs qui ouvrent le VTT voient alors un message dans le sas d'entrée.
function _renderSessionBtn() {
  const btn = document.getElementById('vtt-session-btn');
  if (!btn) return;
  const live = !!VS.session?.live;
  btn.classList.toggle('is-live', live);
  btn.classList.toggle('is-pending', _sessionUpdating);
  btn.disabled = _sessionUpdating;
  btn.setAttribute('aria-busy', String(_sessionUpdating));
  btn.innerHTML = _sessionUpdating
    ? '<span class="vtt-session-spinner" aria-hidden="true"></span>Mise à jour…'
    : live
      ? '<i aria-hidden="true"></i>Session en direct'
      : '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5v14l12-7z"/></svg>Démarrer<span> la session</span>';
  btn.setAttribute('aria-label', live ? 'Terminer la session en cours' : 'Démarrer la session et prévenir les joueurs');
  btn.title = live
    ? 'Session en direct — cliquer pour la terminer'
    : 'Démarrer la session (prévient les joueurs qui rejoignent)';
}
async function _vttToggleSessionLive() {
  if (!STATE.isAdmin || _sessionUpdating) return;
  const wasLive = !!VS.session?.live;
  if (wasLive && !await confirmModal(
    'Les joueurs ne verront plus la session comme étant en direct. La table et ses données resteront intactes.',
    { title: 'Terminer la session ?', confirmLabel: 'Terminer', cancelLabel: 'Continuer à jouer', icon: '⏹️' },
  )) return;
  const live = !wasLive;
  const startedAt = live ? Date.now() : null;
  const techniqueSessionKey = live ? startedAt : (VS.session?.techniqueSessionKey || null);
  const statsSessionDate = live ? statsDateKey(new Date(startedAt)) : (VS.session?.statsSessionDate || '');
  const statsSessionKey = live ? makeStatsSessionKey(statsSessionDate, startedAt) : (VS.session?.statsSessionKey || '');
  const previous = { ...VS.session };
  _sessionUpdating = true;
  VS.session = { ...VS.session, live, ...(live ? { techniqueSessionKey, statsSessionKey, statsSessionDate } : {}) };
  setActiveStatsSession(live ? { key: statsSessionKey, date: statsSessionDate } : null);
  _renderSessionBtn();
  try {
    // `vtt/status` suit `live` dans le même lot : la pastille « Jouer » des
    // autres pages le lit à la place de `vtt/session`, doc chaud (core/layout.js).
    const batch = writeBatch(db);
    if (live) {
      batch.set(_sesRef(), {
        live: true,
        liveSince: serverTimestamp(),
        techniqueSessionKey,
        statsSessionKey,
        statsSessionDate,
      }, { merge: true });
      batch.set(_statusRef(), { live: true, liveSince: serverTimestamp() }, { merge: true });
      await batch.commit();
      // Le descriptif améliore les libellés de la page Stats. Les compteurs et
      // les logs portent déjà la clé, donc un échec isolé reste récupérable.
      await registerStatsSession({ key: statsSessionKey, date: statsSessionDate, startedAt });
    } else {
      batch.set(_sesRef(), { live: false }, { merge: true });
      batch.set(_statusRef(), { live: false }, { merge: true });
      await batch.commit();
    }
    showNotif(live ? '🔴 Session déclarée en cours.' : '⏹ Session terminée.', 'success');
  } catch {
    VS.session = previous;
    setActiveStatsSession(previous.live && previous.statsSessionKey
      ? { key: previous.statsSessionKey, date: previous.statsSessionDate }
      : null);
    showNotif('Erreur d\'enregistrement de la session.', 'error');
  } finally {
    _sessionUpdating = false;
    _renderSessionBtn();
  }
}

async function _vttKickPresence(uid) {
  if (!STATE.isAdmin || !uid) return;
  const pseudo = VS.presence[uid]?.pseudo || 'ce joueur';
  if (!await confirmModal(`Retirer <b>${_esc(pseudo)}</b> de la présence du VTT ?<br><span style="opacity:.75;font-size:.85em">Réapparaîtra automatiquement s'il est toujours actif sur la table.</span>`, { title: 'Présence', confirmLabel: 'Retirer', icon: '👋' })) return;
  try {
    await deleteDoc(_presenceRef(uid));
    // Optimiste : retire localement sans attendre le snapshot.
    delete VS.presence[uid];
    if (VS.miniUid === uid) { VS.miniUid = null; _renderMiniSheet(null); }
    _renderPresenceCol();
    if (STATE.isAdmin) _renderTraySoon();
    showNotif(`${pseudo} retiré de la présence`, 'info');
  } catch (e) { console.error('[vtt] kick presence', e); showNotif('Erreur', 'error'); }
}

// Le bandeau donne le nombre et les visages. Le détail reste consultable
// au clavier, même lorsqu'il y a plus de participants que de place en haut.
function _renderPresenceCol() {
  const button = document.getElementById('vtt-pres-list');
  if (!button) return;
  const now = Date.now();
  const players = Object.values(VS.presence).filter(p => now - (p.lastSeen ?? 0) < PRESENCE_TTL_MS);
  button.hidden = !players.length;
  const roster = bandPanel('attendance')?.querySelector('.vtt-attendance-list');
  if (!players.length) {
    if (roster) closeBandPanel();
    return;
  }
  const faces = players.slice(0, roster ? players.length : 3).map(p => {
    const chars = STATE.isAdmin || p.uid===STATE.user?.uid
      ? _msAvailableCharacters(p.uid)
      : sortCharactersForDisplay(Object.values(VS.characters).filter(c => c.uid === p.uid));
    // Une délégation autorise l'ouverture d'une fiche, elle ne change pas
    // l'identité montrée à côté du compte dans la liste des présences.
    const owned = chars.filter(c => c.uid === p.uid);
    const character = owned.find(c => c.isDefault) || owned[0] || chars.find(c => c.isDefault) || chars[0];
    const image = characterPortraitSrc(character);
    const nom = character?.nom || '';
    const avatar = image ? `<img src="${_esc(image)}" alt="">` : _esc((nom || p.pseudo || '?')[0].toUpperCase());
    return { ...p, nom, charId:character?.id, avatar:`<span class="vtt-attendance-face">${avatar}</span>` };
  });
  const title = `${players.length} en ligne · ${players.map(p => p.pseudo).join(', ')}`;
  button.setAttribute('aria-label', title);
  button.title = title;
  const summary = `<span>${faces.slice(0,3).map(p => p.avatar).join('')}</span><b>${players.length}</b>`;
  if (summary !== button._summary) {
    button._summary = summary;
    button.innerHTML = summary;
  }
  if (!roster) return;
  const html = faces.map(({ uid, pseudo, nom, avatar, charId }) => {
    const self = uid === STATE.user?.uid;
    const label = `${avatar}<span><b>${_esc(pseudo)}${self ? ' (toi)' : ''}</b>${nom ? `<small>${_esc(nom)}</small>` : ''}</span>`;
    const open = charId && _msCanView(uid,charId);
    return `<div>
      ${open
        ? `<button type="button" class="vtt-attendance-open" data-vtt-fn="_vttToggleMiniSheet" data-vtt-args="${_esc(uid)}|${_esc(charId)}" title="Fiche de ${_esc(nom)}">${label}</button>`
        : `<div class="vtt-attendance-open">${label}</div>`}
      ${STATE.isAdmin && !self ? `<button type="button" data-vtt-fn="_vttKickPresence" data-vtt-args="${_esc(uid)}" aria-label="Retirer ${_esc(pseudo)} de la présence" title="Retirer de la présence">×</button>` : ''}
    </div>`;
  }).join('');
  if (html !== roster._html) {
    roster._html = html;
    roster.innerHTML = html;
  }
}

export function _vttPresenceMenu() {
  const panel = showBandPanel('attendance', document.getElementById('vtt-pres-list'),
    'En ligne', '<div class="vtt-attendance-list"></div>');
  if (!panel) return;
  _renderPresenceCol();
  panel.addEventListener('click', event => {
    if (event.target.closest('button.vtt-attendance-open')) queueMicrotask(() => closeBandPanel());
  });
}

export {
  _startPresence,
  _resetPresence,
  _renderSessionBtn,
  _vttToggleSessionLive,
  _vttKickPresence,
  _renderPresenceCol,
};
