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
import { refreshTableSessionBadge, selectedTableSession, tableSessionOptions } from './vtt-session-context.js';
import { chooseTablePrep, prepScope } from '../../shared/campaign-prep.js';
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
import { _vttToggleCombat } from './vtt-combat-turns.js';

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

// Un lancement de combat n'est pas un démarrage de séance. Attendre le
// premier état de cette table avant de proposer l'une ou l'autre action.
function _renderSessionBtn(ready = false) {
  const btn = document.getElementById('vtt-session-btn');
  if (!btn) return;
  if (ready) btn.dataset.ready = 'true';
  if (!btn.dataset.ready) return;
  const live = !!VS.session?.live;
  const fighting = !!VS.session?.combat?.active;
  const badgeKey = JSON.stringify([live,VS.session?.statsSessionKey,VS.session?.sessionContext]);
  if (btn.dataset.badgeKey !== badgeKey) {
    btn.dataset.badgeKey = badgeKey;
    refreshTableSessionBadge();
  }
  const prompt = bandPanel('start');
  const closePrompt = prompt && (live || _sessionUpdating || prompt.dataset.fighting !== String(fighting));
  if (closePrompt) closeBandPanel();
  const combat = document.getElementById('vtt-combat-btn');
  combat.disabled = _sessionUpdating || fighting;
  combat.title = live ? 'Lancer le combat dans la séance en cours' : 'Lancer un combat avec ou sans séance';
  if (live) {
    combat.removeAttribute('aria-expanded');
    combat.removeAttribute('aria-haspopup');
    combat.removeAttribute('aria-controls');
  } else {
    combat.setAttribute('aria-haspopup', 'dialog');
    combat.setAttribute('aria-controls', 'vtt-band-panel');
    combat.setAttribute('aria-expanded', String(!closePrompt && prompt?.dataset.combat === 'true'));
  }
  btn.classList.toggle('is-live', live);
  btn.classList.toggle('is-pending', _sessionUpdating);
  btn.disabled = _sessionUpdating;
  btn.setAttribute('aria-busy', String(_sessionUpdating));
  const label = _sessionUpdating ? 'En cours…' : live ? 'Séance active' : 'Hors séance';
  const text = btn.querySelector('span');
  if (text.textContent !== label) text.textContent = label;
  btn.title = live ? 'Séance active · Terminer la séance' : 'Hors séance · Démarrer une séance';
  btn.setAttribute('aria-label', _sessionUpdating ? 'Mise à jour de la séance' : btn.title);
}
function _vttSessionMenu() {
  if (VS.session?.live) return _changeSession(false);
  _openStartPanel(false);
}

function _vttStartCombat() {
  if (!STATE.isAdmin || _sessionUpdating || VS.session?.combat?.active) return;
  if (VS.session?.live) return _vttToggleCombat();
  _openStartPanel(true);
}

function _openStartPanel(combat) {
  const anchor = document.getElementById(combat ? 'vtt-combat-btn' : 'vtt-session-btn');
  if (!STATE.isAdmin || !anchor || anchor.disabled || _sessionUpdating || VS.session?.live) return;
  const adventureId = STATE.adventure?.id, uid = STATE.user?.uid;
  const fighting = !!VS.session?.combat?.active;
  const sessionKey = VS.session?.statsSessionKey;
  const options = tableSessionOptions();
  const groups = options.filter(c => c.group?.missionId);
  let planned = selectedTableSession(options);
  const option = c => {
    const label = [c.name, c.when || c.group.missionTitle].filter(Boolean).join(' · ');
    return `<option value="${_esc(c.key)}" ${c.key === planned?.key ? 'selected' : ''}>${_esc(label)}</option>`;
  };
  const panel = showBandPanel('start', anchor, combat ? 'Lancer le combat' : 'Démarrer une séance', `
    ${combat ? `<p>Aucune séance en cours. Où compter les jets ?</p>
      <button type="button" class="vtt-launch-option" data-start="combat">
        <b>Combat seul</b><span>Les jets restent dans « Hors séance » pour la journée.</span>
      </button>` : ''}
    <div class="vtt-launch-info">
      ${groups.length ? `<label>Groupe de la séance
        <select><option value="prep:general">Séance libre · Sans groupe</option>${groups.map(option).join('')}</select>
      </label><p data-schedule></p>` : '<strong>Séance libre · Sans groupe</strong>'}
    </div>
    <button type="button" class="vtt-launch-option" data-start="session">
      <b>${combat ? 'Séance + combat' : 'Démarrer la séance'}</b>
      <span>Les prochains jets compteront pour cette séance.${fighting ? ' Le combat continue sans réinitialiser le tour.' : ' Les joueurs verront le direct.'}</span>
    </button>`);
  if (!panel) return;
  panel.dataset.combat = String(combat);
  panel.dataset.fighting = String(fighting);
  const valid = () => STATE.isAdmin && STATE.adventure?.id === adventureId && STATE.user?.uid === uid
    && anchor.isConnected && !VS.session?.live && !_sessionUpdating && VS.session?.statsSessionKey === sessionKey
    && !!VS.session?.combat?.active === fighting;
  const select = panel.querySelector('select');
  if (select) {
    const showChoice = () => {
      select.title = select.selectedOptions[0].textContent;
      panel.querySelector('[data-schedule]').textContent = planned?.when && planned.group?.missionTitle || '';
    };
    showChoice();
    select.onchange = () => {
      if (!valid()) return closeBandPanel();
      // Ce choix reste provisoire : fermer ou lancer « Combat seul » ne
      // change pas le groupe choisi dans le carnet de préparation.
      planned = selectedTableSession(options, select.value);
      showChoice();
    };
  }
  panel.querySelectorAll('[data-start]').forEach(button => button.onclick = async () => {
    if (!panel.isConnected) return;
    closeBandPanel(true);
    if (!valid()) return;
    const start = firstRound => {
      if (!valid()) return false;
      const current = selectedTableSession(undefined, select?.value)?.link, link = planned?.link;
      if (current?.groupId !== link?.groupId || current?.missionId !== link?.missionId || current?.agendaKey !== link?.agendaKey) {
        showNotif('Le groupe prévu a changé. Vérifie la séance avant de démarrer.', 'info');
        return false;
      }
      return _changeSession(true, firstRound, current);
    };
    try {
      if (combat) await _vttToggleCombat(button.dataset.start === 'session' ? start : undefined);
      else await start();
    } catch (error) {
      console.warn('[vtt] démarrage', error);
      if (anchor.isConnected) showNotif('Démarrage impossible. Vérifie l’état de la table.', 'error');
    }
  });
}

async function _changeSession(live, firstRound = null, group = null) {
  if (!STATE.isAdmin || _sessionUpdating) return;
  const wasLive = !!VS.session?.live;
  if (live === wasLive || (firstRound && VS.session?.combat?.active)) return;
  const adventureId = STATE.adventure?.id;
  const priorKey = VS.session?.statsSessionKey;
  if (wasLive && !await confirmModal(
    VS.session?.combat?.active
      ? 'Le combat continuera, mais les prochains jets seront classés hors séance. Tu pourras relire le bilan avant de le partager.'
      : 'Le direct s’arrête. La table reste intacte et tu pourras relire le bilan avant de le partager.',
    { title: 'Terminer la séance ?', confirmLabel: 'Terminer la séance', cancelLabel: 'Continuer à jouer' },
  )) return;
  if (!STATE.isAdmin || STATE.adventure?.id !== adventureId || wasLive !== !!VS.session?.live
    || priorKey !== VS.session?.statsSessionKey || _sessionUpdating) return;
  const sessionContext = live ? group : VS.session?.sessionContext || null;
  const startedAt = live ? Date.now() : null;
  const techniqueSessionKey = live ? startedAt : (VS.session?.techniqueSessionKey || null);
  const statsSessionDate = live ? statsDateKey(new Date(startedAt)) : (VS.session?.statsSessionDate || '');
  const statsSessionKey = live ? makeStatsSessionKey(statsSessionDate, startedAt) : (VS.session?.statsSessionKey || '');
  const previous = { ...VS.session };
  _sessionUpdating = true;
  VS.session = { ...VS.session, live, ...(live ? { techniqueSessionKey, statsSessionKey, statsSessionDate, sessionContext } : {}) };
  setActiveStatsSession(live ? { key: statsSessionKey, date: statsSessionDate } : null);
  _renderSessionBtn();
  try {
    // `vtt/status` suit `live` dans le même lot : la pastille « Jouer » des
    // autres pages le lit à la place de `vtt/session`, doc chaud (core/layout.js).
    const batch = writeBatch(db);
    if (live) {
      batch.set(_sesRef(), {
        live: true,
        ...(firstRound ? { combat:firstRound } : {}),
        liveSince: serverTimestamp(),
        techniqueSessionKey,
        statsSessionKey,
        statsSessionDate,
        sessionContext,
      }, { merge: true });
      batch.set(_statusRef(), { live: true, liveSince: serverTimestamp() }, { merge: true });
      await batch.commit();
      // Le descriptif améliore les libellés de la page Stats. Les compteurs et
      // les logs portent déjà la clé, donc un échec isolé reste récupérable.
      if (STATE.adventure?.id !== adventureId) return;
      const saved = await registerStatsSession({ key: statsSessionKey, date: statsSessionDate, startedAt, context:sessionContext })
        .catch(error => {
          console.warn('[vtt] descriptif de séance', error);
          return false;
        });
      if (STATE.adventure?.id !== adventureId) return;
      if (!saved) showNotif('Séance démarrée, mais le rattachement aux statistiques a échoué. Vérifie le journal des séances.', 'warning');
    } else {
      batch.set(_sesRef(), { live: false }, { merge: true });
      batch.set(_statusRef(), { live: false }, { merge: true });
      await batch.commit();
    }
    if (STATE.adventure?.id !== adventureId) return;
    if (!firstRound) showNotif(live ? 'Séance démarrée · ' + (sessionContext?.group || 'Sans groupe') : 'Séance terminée.', 'success');
    if (!live) {
      chooseTablePrep(prepScope(adventureId, STATE.user?.uid), null);
      refreshTableSessionBadge();
      void import('./vtt-session-review.js')
        .then(m => m.showSessionReview(adventureId, statsSessionKey, sessionContext))
        .catch(error => {
          console.warn('[bilan] ouverture', error);
          if (STATE.adventure?.id === adventureId) showNotif('Séance terminée. Bilan indisponible.', 'warning');
        });
    }
    return true;
  } catch {
    if (STATE.adventure?.id !== adventureId) return;
    VS.session = previous;
    setActiveStatsSession(previous.live && previous.statsSessionKey
      ? { key: previous.statsSessionKey, date: previous.statsSessionDate }
      : null);
    showNotif(firstRound ? 'Impossible de lancer la séance et le combat.' : 'Impossible d’enregistrer la séance.', 'error');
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
  _vttSessionMenu,
  _vttStartCombat,
  _vttKickPresence,
  _renderPresenceCol,
};
