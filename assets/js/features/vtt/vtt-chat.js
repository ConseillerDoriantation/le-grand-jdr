// ==============================================================================
// VTT — Chat & log de dés (rendu du journal, envoi, réponses)
// ------------------------------------------------------------------------------
// Sous-système extrait de vtt.js (cf. docs/vtt-decomposition.md). État local au
// module ; vtt.js initialise les souscriptions via _initChatLogSubs() et importe
// les handlers (data-vtt-fn). Imports circulaires ciblés vers vtt.js pour 3
// fonctions de combat/émotes (appelées au runtime → sûr).
// ==============================================================================
import { VS } from './vtt-state.js';
import { STATE } from '../../core/state.js';
import { _esc } from '../../shared/html.js';
import { showNotif } from '../../shared/notifications.js';
import { DAMAGE_INTERACTIONS } from '../../shared/damage-profile.js';
import { onSnapshot, query, orderBy, limit, doc, setDoc, serverTimestamp } from '../../config/firebase.js';
import { _logCol, _logGmCol } from './vtt-refs.js';
import { _vttPanelError } from './vtt-utils.js';
import { _findUsableReactiveShield, _canControlToken, _vttPatchTokenOptimistically, _vttNotifyChatMessage } from './vtt.js'; // circ. (combat)
import { _applyEmotes } from './vtt-emotes.js'; // leaf émotes
import { _live } from './vtt-effective.js';
import { combatTargetResourceVisibility, trackedCombatResourceValues, visibleCombatDamage } from './vtt-chat-visibility.js';
import { combatHpDeltas, replayCombatHpEstimates } from './vtt-hp-estimates.js';

// État chat (déplacé de vtt.js)
export let _chatMsgs = [];   // derniers messages rendus (lookup "répondre" + bouclier/undo côté vtt.js)
let _chatReplyTo= null; // message auquel on répond { id, authorName, text }
let _chatFilter = (() => { try { return localStorage.getItem('vtt-chat-filter') || 'all'; } catch { return 'all'; } })();
let _chatStuck = true;
let _chatNewBelow = 0;
let _logMain    = [];   // log public (vttLog) — dernier snapshot
let _logGm      = [];   // jets cachés (vttLogGm) — uniquement abonné côté MJ
const _optimisticLogs = new Map();
const _optimisticTimers = new Map();
const _hpEventLogs = new Map(); // conserve les actions sorties des 80 derniers messages pendant la visite
let _chatPortraitSignature = '';
const _PUBLIC_LOG_LIMIT = 60;
const _GM_LOG_LIMIT = 20;
const _RENDERED_LOG_LIMIT = 80;

const _CHAT_TYPES = {
  combat: new Set(['attack', 'attack-multi', 'cast', 'affliction-cast', 'save', 'concentration-save', 'dot-tick']),
  rolls: new Set(['roll', 'dice-free', 'craft']),
  messages: new Set(['chat']),
};

const _entityPortrait = entity => entity?.photo || entity?.photoURL || entity?.avatar
  || entity?.imageUrl || entity?.image || entity?.portraitUrl || null;

function _chatTargetToken(target, tokenId = null) {
  const directId = tokenId || target?.tokenId || target?.defenderTokenId || null;
  if (directId && VS.tokens?.[directId]?.data) return VS.tokens[directId].data;
  if (!target) return null;
  return Object.values(VS.tokens || {}).map(entry => entry?.data).find(token => token && (
    (target.characterId && token.characterId === target.characterId)
    || (target.npcId && token.npcId === target.npcId)
    || (target.beastId && token.beastId === target.beastId)
  )) || null;
}

// Les images data:/blob: ne sont volontairement pas conservées dans le journal
// Firestore. On les résout donc depuis le token ou la fiche locale au rendu :
// cela couvre notamment les portraits de PJ et ceux des invocations.
function _chatTargetPortrait(target, tokenId = null) {
  const token = _chatTargetToken(target, tokenId);
  const summonOwnerCharId = target?.summonOwnerCharId || token?.summonOwnerCharId || null;
  const summonInvId = target?.summonInvId || token?.summonInvId || null;
  if (summonOwnerCharId && summonInvId) {
    const owner = VS.characters?.[summonOwnerCharId]
      || STATE.characters?.find?.(character => character?.id === summonOwnerCharId);
    const invocation = owner?.invocations?.find?.(item => String(item?.id) === String(summonInvId));
    if (invocation?.image) return invocation.image;
  }
  const liveImage = token ? _live(token)?.displayImage : null;
  if (liveImage) return liveImage;
  const entity = (target?.characterId && (VS.characters?.[target.characterId]
      || STATE.characters?.find?.(character => character?.id === target.characterId)))
    || (target?.npcId && VS.npcs?.[target.npcId])
    || (target?.beastId && VS.bestiary?.[target.beastId])
    || null;
  if (_entityPortrait(entity)) return _entityPortrait(entity);
  return _entityPortrait(token) || target?.targetImage || target?.defenderImage || null;
}

function _currentChatPortraitSignature() {
  return (_chatMsgs || []).flatMap(message => {
    const source = message?.sourceTokenId
      ? _chatTargetPortrait(message, message.sourceTokenId)
      : message?.characterImage || '';
    if (message?.type === 'attack-multi') {
      return [source, ...(message.targets || []).map(target => _chatTargetPortrait(target, target?.tokenId) || '')];
    }
    if (message?.type === 'attack') {
      return [source, _chatTargetPortrait(message, message.defenderTokenId || message.tokenId) || ''];
    }
    return [source];
  }).join('|');
}

// Les abonnements du chat peuvent répondre avant ceux des fiches/tokens. Une
// fois leurs portraits disponibles, on rafraîchit uniquement si la signature
// visuelle a changé (les déplacements/PV n'entraînent donc aucun rerendu).
export function _vttRefreshChatPortraits() {
  if (!document.getElementById('vtt-chat-log') || !_chatMsgs.length) return;
  const signature = _currentChatPortraitSignature();
  if (signature === _chatPortraitSignature) return;
  _chatPortraitSignature = signature;
  _renderChatLog(_chatMsgs);
}
export function _vttChatFilter(filter) {
  _chatFilter = ['all', 'combat', 'rolls', 'messages'].includes(filter) ? filter : 'all';
  try { localStorage.setItem('vtt-chat-filter', _chatFilter); } catch {}
  _chatStuck = true;
  _renderChatLog(_chatMsgs);
}

function _jumpChatToBottom(el) {
  if (!el) return;
  el.classList.add('vtt-chat-log--instant-scroll');
  el.scrollTop = el.scrollHeight;
  if (el._vttBottomFrame) cancelAnimationFrame(el._vttBottomFrame);
  el._vttBottomFrame = requestAnimationFrame(() => {
    // Une seconde passe absorbe le recalcul flex et un éventuel second snapshot
    // Firestore arrivé pendant l'ouverture du panneau.
    el.scrollTop = el.scrollHeight;
    el.classList.remove('vtt-chat-log--instant-scroll');
    delete el._vttBottomFrame;
  });
}

export function _vttChatShowNew(instant = false) {
  const el = document.getElementById('vtt-chat-log');
  if (!el) return;
  _chatStuck = true;
  _chatNewBelow = 0;
  if (instant) {
    _jumpChatToBottom(el);
    // La glissière finit sa transition après 260 ms. Ce dernier contrôle ne
    // déplace rien si l'utilisateur a déjà commencé à remonter l'historique.
    setTimeout(() => { if (_chatStuck) _jumpChatToBottom(el); }, 300);
  } else {
    el.scrollTo({ top:el.scrollHeight, behavior:'smooth' });
  }
  _updateNewButton();
}
function _updateNewButton() {
  const btn = document.getElementById('vtt-chat-new');
  if (!btn) return;
  btn.hidden = _chatStuck;
  const label = btn.querySelector('span');
  if (label) label.textContent = _chatNewBelow
    ? `${_chatNewBelow} nouveau${_chatNewBelow > 1 ? 'x' : ''}`
    : 'Messages récents';
}

export function _vttResetCombatHpLog() {
  _hpEventLogs.clear();
}

export function _vttRefreshCombatHpEstimates() {
  if (STATE.isAdmin) return;
  const previous = new Map(VS.combatHpEstimates);
  const next = replayCombatHpEstimates(_hpEventLogs.values(), VS.tokens, VS.bstTracker);
  VS.combatHpEstimates.clear();
  next.forEach((value, id) => VS.combatHpEstimates.set(id, value));
  for (const id of new Set([...previous.keys(), ...next.keys()])) {
    if (previous.get(id)?.current !== next.get(id)?.current || previous.get(id)?.max !== next.get(id)?.max) {
      _vttPatchTokenOptimistically(id, {});
    }
  }
}

function _rememberCombatHpLogs(logs) {
  if (STATE.isAdmin) return;
  for (const log of logs) {
    if (log?.id && (log.type === 'attack' || log.type === 'attack-multi')) {
      _hpEventLogs.set(log.id, { createdAt: log.createdAt, deltas: combatHpDeltas(log) });
    }
  }
  _vttRefreshCombatHpEstimates();
}

// Firestore peut avoir déjà placé un callback dans la file microtask lorsque
// unsubscribe() est appelé. Le wrapper invalide d'abord l'abonnement côté VTT :
// aucun snapshot ni refus tardif ne doit alors modifier l'UI ou polluer la
// console pendant une navigation / déconnexion.
function _watchWhileActive(source, onNext, onError) {
  let active = true;
  const unsubscribe = onSnapshot(
    source,
    snapshot => { if (active) onNext(snapshot); },
    error => { if (active) onError(error); },
  );
  return () => {
    active = false;
    unsubscribe();
  };
}

function _clearOptimisticLog(id) {
  _optimisticLogs.delete(id);
  const timer = _optimisticTimers.get(id);
  if (timer) clearTimeout(timer);
  _optimisticTimers.delete(id);
}

/** Affiche un résultat calculé sans attendre le round-trip Firestore. Le même
 * id de document remplacera automatiquement cette entrée au prochain snapshot. */
export function _vttShowOptimisticCombatLog(id, payload) {
  if (!id || !payload) return;
  const localMs = Date.now();
  _optimisticLogs.set(id, {
    ...payload,
    id,
    _optimistic: true,
    createdAt: { toMillis: () => localMs },
  });
  _rememberCombatHpLogs([_optimisticLogs.get(id)]);
  _rebuildChatLog();
  _optimisticTimers.set(id, setTimeout(() => {
    if (!_optimisticLogs.has(id)) return;
    _clearOptimisticLog(id);
    if (!_logMain.some(message => message.id === id)) {
      _hpEventLogs.delete(id);
      _vttRefreshCombatHpEstimates();
    }
    _rebuildChatLog();
  }, 15_000));
}

export function _vttDiscardOptimisticCombatLog(id) {
  if (!_optimisticLogs.has(id)) return;
  _clearOptimisticLog(id);
  if (!_logMain.some(message => message.id === id)) {
    _hpEventLogs.delete(id);
    _vttRefreshCombatHpEstimates();
  }
  _rebuildChatLog();
}

/** Publie n'importe quel résultat d'action VTT sans faire attendre son rendu.
 * Le listener remplace ensuite l'entrée locale grâce au même id Firestore. */
export async function _vttPublishOptimisticLog(payload, { errorMessage = 'L’action a été appliquée, mais son message n’a pas pu être enregistré.' } = {}) {
  const sessionPayload = VS.session?.live && VS.session?.statsSessionKey
    ? {
        ...payload,
        statsSessionKey: VS.session.statsSessionKey,
        statsSessionDate: VS.session.statsSessionDate || '',
      }
    : payload;
  const logRef = doc(_logCol());
  _vttShowOptimisticCombatLog(logRef.id, sessionPayload);
  try {
    await setDoc(logRef, sessionPayload);
    return true;
  } catch (error) {
    _vttDiscardOptimisticCombatLog(logRef.id);
    console.error('[vtt] résultat absent du journal', error);
    showNotif(errorMessage, 'error');
    return false;
  }
}

// Souscriptions Firestore au log (publiques + jets cachés MJ). Appelé par vtt.js
// dans la séquence de montage. Les unsubs sont poussés dans VS.unsubs.
export function _initChatLogSubs() {
  // Un nouveau montage du VTT commence toujours sur les messages récents, même
  // si l'utilisateur avait quitté la table en consultant un ancien message.
  _chatStuck = true;
  _chatNewBelow = 0;
  VS.unsubs.push(_watchWhileActive(
    query(_logCol(), orderBy('createdAt', 'desc'), limit(_PUBLIC_LOG_LIMIT)),
    snap => {
      _logMain = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      // Un snapshot local peut livrer createdAt=null tant que le Timestamp
      // serveur n'est pas résolu. L'entrée optimiste doit rester visible jusque-là.
      _logMain.forEach(message => {
        if (message.createdAt?.toMillis?.() != null) _clearOptimisticLog(message.id);
      });
      _rememberCombatHpLogs(_logMain.map(message =>
        message.createdAt?.toMillis?.() == null && _optimisticLogs.has(message.id)
          ? _optimisticLogs.get(message.id) : message));
      _rebuildChatLog();
    },
    e => {
      console.error('[vtt] chat listener:', e);
      const el = document.getElementById('vtt-chat-log');
      if (el) el.innerHTML = `<div class="vtt-log-entry vtt-log-roll" style="color:#ef4444">⚠ Accès refusé — ajouter <code>vttLog</code> aux règles Firestore</div>`;
    }
  ));
  if (STATE.isAdmin) {
    VS.unsubs.push(_watchWhileActive(
      query(_logGmCol(), orderBy('createdAt', 'desc'), limit(_GM_LOG_LIMIT)),
      snap => { _logGm = snap.docs.map(d => ({ id: d.id, ...d.data() })); _rebuildChatLog(); },
      e => { console.error('[vtt] gm chat listener:', e); }
    ));
  }
}

export function _vttToggleLogDetail(detailId) {
  // `this` est le bouton via data-vtt-fn — le dispatcher l'a comme `$this` si demandé,
  // sinon on retrouve le bouton via querySelector du detail puis previousElementSibling.
  const d = document.getElementById(detailId);
  if (!d) return;
  const open = d.style.display !== 'none';
  d.style.display = open ? 'none' : 'block';
  // Le bouton cliqué est passé par event.currentTarget — récupérable via l'élément délégué.
  // Approche pragmatique : on cherche le bouton qui matche cette action+args dans le DOM.
  const btn = document.querySelector(`[data-vtt-fn="_vttToggleLogDetail"][data-vtt-args="${detailId}"]`);
  btn?.classList.toggle('open', !open);
}

export function _rebuildChatLog() {
  // Déduplique par id et préfère la version optimiste, correctement horodatée,
  // au document local encore incomplet retourné par Firestore.
  const publicById = new Map(_logMain.map(message => [message.id, message]));
  _optimisticLogs.forEach((message, id) => publicById.set(id, message));
  const publicLogs = [...publicById.values()];
  const merged = _logGm.length ? publicLogs.concat(_logGm) : publicLogs;
  const msgs = merged
    .slice()
    .sort((a, b) => (a.createdAt?.toMillis?.() ?? 0) - (b.createdAt?.toMillis?.() ?? 0))
    .slice(-_RENDERED_LOG_LIMIT);
  _renderChatLog(msgs);
}

export function _renderChatLog(msgs) {
  try { return _renderChatLogImpl(msgs); }
  catch (e) { _vttPanelError('Chat', e, 'vtt-chat-log'); }
}
// Dernier jet animé : pour n'animer QUE la nouvelle entrée à son arrivée
// (le log se re-rend en entier → on évite de tout faire rejouer).
let _chatLastNewestId = null;
export function _renderChatLogImpl(msgs) {
  const el = document.getElementById('vtt-chat-log'); if (!el) return;
  const myUid = STATE.user?.uid;
  // Défense en profondeur : les jets cachés ne parviennent déjà plus aux joueurs
  // (collection vttLogGm non abonnée + règles), ce filtre reste un garde-fou UI.
  if (!STATE.isAdmin) msgs = msgs.filter(m => !m.gmOnly);
  _chatMsgs = msgs;   // pour le lookup "Répondre"
  const allMsgs = msgs;
  const categoryOf = type => _CHAT_TYPES.combat.has(type) ? 'combat'
    : _CHAT_TYPES.rolls.has(type) ? 'rolls'
      : _CHAT_TYPES.messages.has(type) ? 'messages' : null;
  const counts = allMsgs.reduce((acc, message) => {
    acc.all += 1;
    const category = categoryOf(message.type);
    if (category) acc[category] += 1;
    return acc;
  }, { all:0, combat:0, rolls:0, messages:0 });
  const filterEl = document.getElementById('vtt-chat-filters');
  if (filterEl) filterEl.innerHTML = [
    ['all', 'Tout'], ['combat', 'Combat'], ['rolls', 'Jets'], ['messages', 'Messages'],
  ].map(([key, label]) => `<button type="button" class="vtt-chat-filter${_chatFilter === key ? ' active' : ''}" data-vtt-fn="_vttChatFilter" data-vtt-args="${key}">${label}<b>${counts[key]}</b></button>`).join('');
  const visibleMsgs = _chatFilter === 'all' ? allMsgs : allMsgs.filter(message => categoryOf(message.type) === _chatFilter);
  const wasAtBottom = _chatStuck || el.scrollHeight - el.scrollTop - el.clientHeight < 34;
  const previousScrollTop = el.scrollTop;
  if (!el.dataset.stickyBound) {
    el.dataset.stickyBound = '1';
    el.addEventListener('scroll', () => {
      _chatStuck = el.scrollHeight - el.scrollTop - el.clientHeight < 34;
      if (_chatStuck) _chatNewBelow = 0;
      _updateNewButton();
    }, { passive:true });
  }

  // Bouclier réactif : repère le DERNIER coup reçu (damageant, non annulé) par
  // chaque token → seul ce log porte le bouton « Annuler ».
  const _lastHitLogId = {};
  const _lastHitMs = {};
  for (const m of allMsgs) {
    if (m.type !== 'attack' || m.isHeal || !(m.dmgTotal > 0) || !m.defenderTokenId || m.shieldCancelled) continue;
    const t = m.createdAt?.toMillis?.() ?? Infinity; // timestamp en attente = le plus récent
    if (t >= (_lastHitMs[m.defenderTokenId] ?? -1)) { _lastHitMs[m.defenderTokenId] = t; _lastHitLogId[m.defenderTokenId] = m.id; }
  }

  // MJ : bouton « ↩ Annuler l'action » sur les logs portant un snapshot d'undo.
  const _undoBtn = (m) => {
    if (!STATE.isAdmin) return '';
    if (m._optimistic) return '';
    if (m.actionUndone) return `<div class="vtt-log-undone">↩ Action annulée par le MJ</div>`;
    if (!m.undo) return '';
    return `<button class="vtt-log-undo-btn" data-vtt-fn="_vttUndoAction" data-vtt-args="${m.id}"
      title="Annuler cette action — rend PV/PM, retire les buffs et états posés">↩ Annuler l'action</button>`;
  };

  // ═══════════════════════════════════════════════════════════════════
  // HELPERS — composants réutilisables pour tous les types de log
  // ═══════════════════════════════════════════════════════════════════
  const sn  = n => n>0?`+${n}`:n<0?`${n}`:'';
  const sub = t => `<span style="color:var(--text-dim);font-size:.65rem">(${_esc(t||'')})</span>`;

  // Portrait 30px : image si dispo, sinon initiale colorée
  const _portrait = (url, name) => url
    ? `<img class="vtt-log-portrait-lg" src="${_esc(url)}" alt="${_esc(name||'')}" data-img-err="hide">`
    : `<div class="vtt-log-portrait-lg">${_esc((name||'?')[0].toUpperCase())}</div>`;

  // Acteur = portrait + nom
  const _actor = (image, name) => `<span class="vtt-log-actor">${_portrait(image, name)}<span class="vtt-log-name">${_esc(name||'?')}</span></span>`;
  const _sourceArgs = (m, tab = 'combat') => {
    if (!STATE.isAdmin || !m) return '';
    if (m.sourceCharacterId) return `char|${m.sourceCharacterId}|${tab}`;
    if (m.sourceNpcId) return `npc|${m.sourceNpcId}`;
    if (m.sourceBeastId) return `bestiary|${m.sourceBeastId}`;
    return '';
  };
  const _targetArgs = (m, tab = 'combat') => {
    if (!STATE.isAdmin || !m) return '';
    if (m.characterId) return `char|${m.characterId}|${tab}`;
    if (m.npcId) return `npc|${m.npcId}`;
    if (m.beastId) return `bestiary|${m.beastId}`;
    return '';
  };
  // Le portrait conservé dans un ancien journal peut être vide (ou avoir été
  // volontairement omis lorsqu'il s'agissait d'une image data:/blob: trop
  // lourde). Le token et les catalogues déjà chargés restent la source fiable.
  const _sourceImage = m => {
    const token = m?.sourceTokenId ? VS.tokens?.[m.sourceTokenId]?.data : null;
    const liveImage = token ? _live(token)?.displayImage : null;
    if (liveImage) return liveImage;
    const entity = (m?.sourceCharacterId && VS.characters?.[m.sourceCharacterId])
      || (m?.sourceNpcId && VS.npcs?.[m.sourceNpcId])
      || (m?.sourceBeastId && VS.bestiary?.[m.sourceBeastId])
      || null;
    return _entityPortrait(entity) || _entityPortrait(token) || m?.characterImage || null;
  };
  const _sourceLink = (args, title = 'Ouvrir la source') => args
    ? `<button class="vtt-log-source-btn" data-vtt-fn="_vttOpenSource" data-vtt-args="${_esc(args)}" title="${_esc(title)}">↗</button>`
    : '';

  // Header source ▸ cible avec label optionnel
  const _header = ({ srcImg, srcName, tgtImg, tgtName, label, actionIcon = '', badges = '', ts = '', sourceArgs = '', targetArgs = '' }) => {
    const arrow = tgtName ? `<span class="vtt-log-arrow">→</span>` : '';
    const tgt = tgtName ? _actor(tgtImg, tgtName) : '';
    const lbl = label ? `<span class="vtt-log-label">${_esc(label)}</span>` : '';
    const ico = actionIcon ? `<span class="vtt-log-action-icon" aria-hidden="true">${_esc(actionIcon)}</span>` : '';
    return `<div class="vtt-log-head">
      ${_actor(srcImg, srcName)}${_sourceLink(sourceArgs)}${arrow}${tgt}${_sourceLink(targetArgs, 'Ouvrir la cible')}
      <span class="vtt-log-meta">${ts}</span>
    </div>${lbl || badges ? `<div class="vtt-log-action-row">${ico}${lbl}${badges}</div>` : ''}`;
  };

  // Timestamp HH:MM
  const _ts = m => {
    const ms = m.createdAt?.toMillis?.();
    if (!ms) return '';
    const d = new Date(ms);
    return `<span class="vtt-log-time">${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}</span>`;
  };

  // Bouton de toggle détail (avec écouteur attaché plus bas)
  const _toggle = (id) => `<button class="vtt-log-toggle" data-detail="${id}">Voir le calcul <span aria-hidden="true">⌄</span></button>`;

  const _num = (v, fallback = 0) => Number.isFinite(Number(v)) ? Number(v) : fallback;
  const _html = v => v == null ? '' : String(v);
  const _signed = (v) => {
    const n = _num(v, 0);
    return n > 0 ? `+${n}` : n < 0 ? `${n}` : '0';
  };
  const _diceTotal = (det, fallback = null) => {
    if (det?.total != null) return _num(det.total, 0);
    if (Array.isArray(det?.rolls)) return det.rolls.reduce((a, b) => a + _num(b, 0), 0) + _num(det.mod, 0);
    return fallback == null ? null : _num(fallback, 0);
  };
  const _rollChips = (rolls, kept = null) => {
    if (!Array.isArray(rolls) || !rolls.length) return '';
    return `<span class="vtt-log-dice-rolls">${rolls.map((r, idx) => {
      const isDropped = kept != null && rolls.length > 1 && r !== kept && idx !== rolls.indexOf(kept);
      return `<b class="${isDropped ? 'drop' : ''}">${_esc(r)}</b>`;
    }).join('')}</span>`;
  };
  const _formulaLabel = (det, fallback = '') => {
    if (det?.formula) return _esc(det.formula);
    if (det?.sides) return `${det.n || det.rolls?.length || 1}d${det.sides}${det.mod ? _signed(det.mod) : ''}`;
    return _esc(fallback || '');
  };
  const _detailFromFlat = (m, prefix, fallbackFormula = '') => {
    const rolls = Array.isArray(m?.[`${prefix}Rolls`]) ? m[`${prefix}Rolls`].map(v => _num(v, 0)) : [];
    if (!rolls.length) return null;
    const mod = _num(m?.[`${prefix}Mod`], 0);
    return {
      rolls,
      mod,
      n: _num(m?.[`${prefix}Count`], rolls.length) || rolls.length,
      sides: _num(m?.[`${prefix}Sides`], 0),
      formula: m?.[`${prefix}FormulaDetail`] || fallbackFormula || '',
      total: rolls.reduce((a, b) => a + b, 0) + mod,
    };
  };

  // Ligne de détail (formule + valeur) — finale = surlignée à la couleur du type.
  // Les anciens logs pouvaient contenir des formules très longues : on laisse le
  // libellé passer sur plusieurs lignes, et la valeur reste lisible à droite.
  const _row = (label, val, { op = '🎲', isFinal = false, muted = false } = {}) => `
    <div class="vtt-log-detail-row${isFinal ? ' is-final' : ''}">
      <span class="vtt-log-detail-label${muted ? ' is-muted' : ''}"><span class="op">${op}</span><span class="vtt-log-detail-main">${label}</span></span>
      <span class="vtt-log-detail-val">${val}</span>
    </div>`;

  // Affichage d'un jet de dés : 1d6(4) ou 2d6(3,5) — gras sur les rolls individuels
  const _dice = (det, fallback = '?') => {
    if (det?.rolls?.length) {
      const modPart = det.mod > 0 ? ` +${det.mod}` : det.mod < 0 ? ` ${det.mod}` : '';
      return `<span class="vtt-log-dice-expr">${det.rolls.length}d${det.sides}${_rollChips(det.rolls)}${modPart ? `<span class="vtt-log-dice-mod">${modPart}</span>` : ''}</span>`;
    }
    return `<span class="vtt-log-dice-expr is-legacy">${_esc(fallback)}<small>détail non enregistré</small></span>`;
  };

  // d20 avec adv/dis (dé rejeté barré)
  const _d20 = (kept, allRolls) => {
    if (Array.isArray(allRolls) && allRolls.length > 1) {
      return `<span class="vtt-log-dice-expr">d20${_rollChips(allRolls, kept)}</span>`;
    }
    return `<span class="vtt-log-dice-expr">d20${_rollChips([kept ?? '?'])}</span>`;
  };
  const _naturalD20 = value => {
    if (value == null || !Number.isFinite(Number(value))) return '';
    return `<span class="vtt-log-nat">d20 naturel <strong>${Math.trunc(Number(value))}</strong></span>`;
  };

  const _techniques = message => Array.isArray(message?.techniques) && message.techniques.length
    ? message.techniques
    : message?.technique ? [message.technique] : [];
  const _techniqueBadges = message => _techniques(message).map(technique =>
    `<span class="vtt-log-badge" style="color:${technique.triggered === false ? '#94a3b8' : '#fcd34d'};background:${technique.triggered === false ? 'rgba(148,163,184,.1)' : 'rgba(251,191,36,.14)'}" title="${technique.triggered === false ? 'Déclencheur non rempli' : 'Technique déclenchée'}">${_esc(technique.icon || '🎯')} ${_esc(technique.label)}</span>`
  ).join('');
  const _techniqueEffects = message =>
    _techniques(message).filter(technique => technique.triggered !== false && technique.onHitEffect).map(technique =>
      `<div class="vtt-log-body vtt-log-technique-effect"><span class="vtt-log-icon">${_esc(technique.icon || '🎯')}</span><span class="vtt-log-result-sub"><strong>${_esc(technique.label)}</strong> · ${_esc(technique.onHitEffect)}</span></div>`
    ).join('');

  // Estimation CA visible par le joueur (pas spoil pour les non-MJ)
  //  • MJ : voit la vraie CA enregistrée dans le log
  //  • Joueur : voit son estimation (track.caEstimee du bestiaire) ; sinon "?"
  //  • Pour un PJ allié : on montre la CA réelle (les joueurs connaissent leurs alliés)
  const _viewCA = (target, realCA) => {
    const storedBonus = Number(target?.techniqueDefenseBonus);
    const techniqueBonus = Number.isFinite(storedBonus)
      ? Math.max(0, storedBonus)
      : _techniques(target).reduce((total, technique) => total + Math.max(0, parseInt(technique?.defenseBonus, 10) || 0), 0);
    // Broyeur : la part de CA ignorée s'applique aussi à l'estimation du joueur.
    const ignorePct = Math.min(100, _techniques(target).reduce((total, technique) => total + Math.max(0, parseInt(technique?.armorIgnorePct, 10) || 0), 0));
    const withTechnique = value => Number.isFinite(Number(value))
      ? Number(value) - Math.floor(Number(value) * ignorePct / 100) + techniqueBonus
      : value;
    if (STATE.isAdmin) return realCA ?? '?';
    if (target.characterId) return realCA ?? '?';
    if (target.beastId) {
      const track = VS.bstTracker[target.beastId];
      if (track?.caEstimee !== undefined && track.caEstimee !== '') {
        return withTechnique(parseInt(track.caEstimee) || '?');
      }
      return '?';
    }
    if (target.npcId) return '?'; // PNJ : pas d'estimation, masquée
    return realCA ?? '?';
  };

  // État des ressources après un soin. Les logs contiennent les valeurs utiles
  // au MJ et à l'annulation, mais un joueur ne doit jamais les voir pour une
  // cible hostile/non contrôlée. On ne se fie pas uniquement à `type` : les
  // anciens tokens et certains PNJ de combat peuvent ne pas être typés enemy.
  const _trackedResourceValues = (target, targetToken, isMana = false) => {
    const beastId = target?.beastId || targetToken?.beastId;
    const tracker = beastId ? VS.bstTracker?.[beastId] : null;
    const estimateCurrent = !isMana && targetToken?.id
      ? VS.combatHpEstimates.get(targetToken.id)?.current ?? null
      : null;
    return trackedCombatResourceValues({ tracker, token:targetToken, estimateCurrent, isMana });
  };

  const _viewRestoredResource = (target, isMana = false) => {
    const label = isMana ? 'PM' : 'PV';
    const currentKey = isMana ? 'newPm' : 'newHp';
    const maxKey = isMana ? 'pmMax' : 'hpMax';
    const targetToken = target?.tokenId ? VS.tokens?.[target.tokenId]?.data : null;
    const visibility = combatTargetResourceVisibility({
      isAdmin: STATE.isAdmin,
      target,
      token: targetToken,
      canControl: !!targetToken && _canControlToken(targetToken),
    });
    if (visibility === 'exact') return `${label} ${target?.[currentKey] ?? '?'} / ${target?.[maxKey] ?? '?'}`;

    // Lecture directe du tracker personnel : aucun repli possible vers les PV
    // réels du token ou ceux conservés dans le message Firestore.
    const { current, max } = visibility === 'estimate'
      ? _trackedResourceValues(target, targetToken, isMana)
      : { current:null, max:null };
    return `${label} ${current ?? '?'} / ${max ?? '?'}`;
  };

  // Badges avantage / désavantage
  const _advBadge = (mode) => mode === 'adv'
    ? `<span class="vtt-log-badge vtt-log-badge--adv" title="Avantage">⬆ ADV</span>`
    : mode === 'dis'
      ? `<span class="vtt-log-badge vtt-log-badge--dis" title="Désavantage">⬇ DIS</span>`
      : '';
  const _simulatedBadge = (m) => m?.simulated
    ? `<span class="vtt-log-badge vtt-log-badge--simulated" title="Valeurs naturelles choisies par le MJ pour un test public">🧪 SIMULÉ MJ</span>`
    : '';

  // ═══════════════════════════════════════════════════════════════════
  // RENDERS — un par type de message, tous au même format
  // ═══════════════════════════════════════════════════════════════════

  /** Attaque single-target (offensive ET heal) */
  const renderAttack = (m, i, ts) => {
    const isHeal = !!m.isHeal;
    const isCrit = !!m.isCrit, isFumble = !!m.isFumble;
    const isHalf = !!m.halfDmg, isHit = !!m.hit;
    let theme = 'miss';
    if (isHeal) theme = isFumble ? 'fumble' : 'heal';
    else if (isCrit) theme = 'crit';
    else if (isFumble) theme = 'fumble';
    else if (isHit)  theme = 'hit';
    else if (isHalf) theme = 'half';

    const interactionBadge = !isHeal && m.interaction && DAMAGE_INTERACTIONS[m.interaction]
      ? (() => { const interaction = DAMAGE_INTERACTIONS[m.interaction];
          return `<span class="vtt-log-badge" style="color:${interaction.color};background:${interaction.color}1a">${interaction.icon} ${_esc(m.interaction)}</span>`;
        })()
      : '';
    const badges = [
      _simulatedBadge(m),
      _advBadge(m.advMode),
      _techniqueBadges(m),
      m.pmCost > 0 ? `<span class="vtt-log-badge vtt-log-badge--pm">−${m.pmCost} PM</span>` : '',
      interactionBadge,
      m.dmgReduction > 0 ? `<span class="vtt-log-badge vtt-log-badge--armor">🛡 −${m.dmgReduction}</span>` : '',
      isCrit   ? `<span class="vtt-log-badge vtt-log-badge--crit">💥 CRIT</span>` : '',
      isFumble ? `<span class="vtt-log-badge vtt-log-badge--fumble">💀 FUMBLE</span>` : '',
    ].join('');

    const defenderImage = _chatTargetPortrait(m, m.defenderTokenId || m.tokenId);
    const head = _header({
      srcImg: _sourceImage(m), srcName: m.attackerName || m.authorName || '?',
      tgtImg: defenderImage, tgtName: m.defenderName,
      label:  m.optLabel, actionIcon: isHeal ? (m.isMana ? '💧' : '♥') : '⚔', badges, ts,
      sourceArgs: _sourceArgs(m, m.isHeal ? 'sorts' : 'combat'),
      targetArgs: _targetArgs(m, 'combat'),
    });

    // Une seule composition visuelle : total dans le dé, verdict au centre,
    // effet appliqué à droite. Les calculs détaillés restent dans le volet.
    let bodyHtml = '';
    if (isHeal) {
      const amount = Math.max(0, Number(m.dmgTotal) || 0);
      const resource = m.isMana ? 'PM' : 'PV';
      const natural = _naturalD20(m.hitD20);
      bodyHtml = `<div class="vtt-log-resolution">
        <span class="vtt-log-die"><b>${isFumble ? '—' : `+${amount}`}</b></span>
        <div class="vtt-log-verdict">
          <strong>${isFumble ? 'RATÉ' : (isCrit ? 'SOIN CRITIQUE' : (m.isMana ? 'MANA' : 'SOIN'))}</strong>
          <span>${isFumble ? `${m.pmCost || 0} PM consommés` : `<b>+${amount} ${resource}</b> restaurés`}${natural}</span>
        </div>
      </div>`;
    } else {
      const shownCA = _viewCA(m, m.targetCA);
      const verdict = isCrit ? 'CRITIQUE' : isFumble ? 'MALADRESSE' : isHit ? 'TOUCHÉ' : isHalf ? 'EFFET PARTIEL' : 'RATÉ';
      const hasEffect = isHit || isHalf || isCrit;
      const targetToken = _chatTargetToken(m, m.defenderTokenId || m.tokenId);
      const visibleDamage = visibleCombatDamage({
        isAdmin: STATE.isAdmin,
        target: m,
        token: targetToken,
        canControl: !!targetToken && _canControlToken(targetToken),
      });
      const dmgVal = visibleDamage < 0 ? `+${-visibleDamage}` : visibleDamage;
      const damageLabel = m.interaction === 'Absorption' ? 'PV SOIGNÉS'
        : m.interaction === 'Immunité' ? 'AUCUN DÉGÂT'
          : m.newHp === 0 ? 'KO' : isHalf ? '½ DÉGÂTS' : 'DÉGÂTS';
      const damageColor = m.interaction === 'Absorption' ? '#22c38e' : isHalf ? '#b47fff' : '#ff4768';
      const natural = m.hitD20 != null
        ? ` · nat <span class="vtt-log-natural">${_rollChips(
            Array.isArray(m.hitD20rolls) && m.hitD20rolls.length ? m.hitD20rolls : [m.hitD20],
            m.hitD20,
          )}</span>`
        : '';
      bodyHtml = `<div class="vtt-log-resolution">
        <span class="vtt-log-die"><b>${m.autoHit ? '✓' : (m.hitTotal ?? '?')}</b></span>
        <div class="vtt-log-verdict">
          <strong>${verdict}</strong>
          <span>${m.autoHit ? 'Touche automatiquement' : `vs CA <b>${shownCA}</b>${natural}`}</span>
        </div>
        <div class="vtt-log-damage${hasEffect ? '' : ' is-none'}" style="--damage-c:${damageColor}">
          <b>${hasEffect ? dmgVal : '—'}</b>
          <small>${hasEffect ? damageLabel : 'AUCUN DÉGÂT'}</small>
        </div>
      </div>`;
      bodyHtml += _techniqueEffects(m, isHit);
    }

    // Panneau détail
    const detail = buildAttackDetail(m, isHeal);

    // ── Bouclier réactif : annulation manuelle depuis le chat ───────────────
    // Visible pour le contrôleur de la cible (ou MJ) si elle porte un bouclier
    // dont le palier couvre le rang de l'attaquant, et si l'attaque a fait des
    // dégâts non déjà annulés.
    let shieldHtml = '';
    if (m.shieldCancelled) {
      shieldHtml = `<div class="vtt-log-shield-done">🛡 Coup annulé (bouclier réactif) · +${m.dmgTotal} PV rendus</div>`;
    } else if (!isHeal && (m.dmgTotal || 0) > 0 && m.defenderTokenId
               && _lastHitLogId[m.defenderTokenId] === m.id) {
      // Seulement sur le DERNIER coup reçu par cette cible, pour son contrôleur,
      // et s'il possède un sort Bouclier réactif utilisable (palier + PM).
      const dtok = VS.tokens[m.defenderTokenId]?.data;
      if (dtok && (STATE.isAdmin || _canControlToken(dtok))
          && _findUsableReactiveShield(dtok, m.attackerRank || 'classique')) {
        shieldHtml = `<button class="vtt-log-shield-btn" data-vtt-fn="_vttShieldCancelAttack" data-vtt-args="${m.id}"
          title="Annuler ce coup avec ton bouclier réactif — rend ${m.dmgTotal} PV, consomme les PM du sort (non remboursés)">🛡 Annuler (bouclier réactif)</button>`;
      }
    }

    return `<div class="vtt-log vtt-log--${theme} vtt-log--attack-card">
      ${head}
      ${bodyHtml}
      <div class="vtt-log-footer">
        ${_toggle(`d${i}`)}
        <span class="vtt-log-footer-spacer"></span>
        ${shieldHtml}
        ${_undoBtn(m)}
      </div>
      <div class="vtt-log-detail" id="d${i}">${detail}</div>
    </div>`;
  };

  /** Détail d'une attaque : toucher détaillé + dégâts détaillés (chaque dé visible) */
  const buildAttackDetail = (m, isHeal) => {
    const rows = [];
    const isMana = isHeal && m.isMana;               // régénération de PM (même moteur que le soin)
    const healIco = isMana ? '💙' : '💚';
    const healTotalLbl = isMana ? 'PM régénérés' : 'Soin total';
    // ── TOUCHER ──
    const d20 = _d20(m.hitD20, m.hitD20rolls);
    const touchParts = [d20];
    if (m.hitToucherMod != null && m.hitToucherStatLabel) touchParts.push(`${sn(m.hitToucherMod)}${sub(m.hitToucherStatLabel)}`);
    if (m.hitToucherSetBonus > 0) touchParts.push(`+${m.hitToucherSetBonus}${sub('Set')}`);
    if (m.hitTouchBuff > 0) touchParts.push(`+${m.hitTouchBuff}${sub('🎯 Ench')}`);
    if (m.techniqueAttackModifier) touchParts.push(`${sn(m.techniqueAttackModifier)}${sub('Technique')}`);
    if (m.hitBonus) touchParts.push(`${sn(m.hitBonus)}${sub('bonus')}`);
    if (m.extraHitRolls?.length) m.extraHitRolls.forEach(r => touchParts.push(`+${_d20(r, [r])}`));
    const _caShown = isHeal ? null : _viewCA(m, m.targetCA);
    rows.push(_row(touchParts.join(' '), `<strong>${m.hitTotal ?? '?'}</strong>${isHeal ? ` <small>vs DD ${m.healDD ?? 2}</small>` : ` <small>vs CA ${_caShown}</small>`}`, { op: '🎯' }));
    for (const technique of _techniques(m)) {
      if (technique.defenseBonus > 0) {
        rows.push(_row(`${_esc(technique.icon || '🎯')} ${_esc(technique.label)} ${sub('difficulté')}`, `<strong>CA +${technique.defenseBonus}</strong>`, { op: '🎯', muted: true }));
      }
      if (technique.armorIgnorePct > 0) {
        rows.push(_row(`${_esc(technique.icon || '🔨')} ${_esc(technique.label)} ${sub('armure')}`, `<strong>CA −${technique.armorIgnorePct}%</strong>`, { op: '🎯', muted: true }));
      }
      if (technique.critRangeBonus > 0) {
        rows.push(_row(`${_esc(technique.icon || '🪓')} ${_esc(technique.label)} ${sub('critique')}`, `<strong>${20 - technique.critRangeBonus}–20</strong>`, { op: '💥', muted: true }));
      }
    }
    // Contrecoup d'une technique ratée : visible même sans dégâts.
    if (m.techniqueBacklash) rows.push(_row(_esc(m.techniqueBacklash), '', { op: '💢', muted: true }));

    // ── DÉGÂTS / SOIN ──
    if (m.hit || m.halfDmg || isHeal || m.targets?.some(t => t.hit || t.halfDmg)) {
      const diceFormula = m.dmgEffectiveDice || m.dmgRawDice || m.dmgFormula || 'dés';
      const baseDetail = m.dmgRollsDetail || _detailFromFlat(m, 'dmg', diceFormula);
      const critDetail = m.critRollsDetail || _detailFromFlat(m, 'crit', diceFormula);
      const baseRoll = _dice(baseDetail, `${diceFormula} = ${m.dmgRaw ?? '?'}`);
      const critRoll = critDetail
        ? _dice(critDetail, m.critRaw2 ?? m.dmgRaw)
        : `<span class="vtt-log-dice-expr">max</span>`;
      const baseRaw = _diceTotal(baseDetail, m.dmgRaw);
      const critRaw = _diceTotal(critDetail, m.critRaw2 ?? m.dmgRaw);
      const baseLabel = _formulaLabel(baseDetail, diceFormula);
      const finalEffectValue = m.dmgPre ?? m.dmgFull ?? m.dmgTotal ?? m.targets?.find(t => t?.dmgTotal != null)?.dmgTotal;
      // Formule critique : affichée en tête du détail (règle appliquée), pas au milieu des jets.
      if (m.isCrit && m.critFormula) {
        rows.unshift(_row(`Formule critique ${sub(m.critFormula)}`, `<strong>${finalEffectValue ?? '?'}</strong>`, { op: '💥', muted: true }));
      }

      if (m.isCrit) {
        if (baseDetail) {
          rows.push(_row(`Jet de base ${baseRoll}`, `<strong>${baseRaw ?? m.dmgRaw ?? '?'}</strong>`, { op: isHeal ? healIco : '🎲' }));
        } else if (m.critNormalMax) {
          rows.push(_row(`Base critique max ${sub(baseLabel)}`, `<strong>${m.critNormalMax}</strong>`, { op: '💥' }));
        }
        rows.push(_row(`Dés critiques ${critRoll}`, `<strong>${critRaw ?? '?'}</strong>`, { op: '💥' }));
      } else {
        rows.push(_row(`Dés de base ${baseRoll}`, `<strong>${baseRaw ?? m.dmgRaw ?? '?'}</strong>`, { op: isHeal ? healIco : '🎲' }));
      }

      if (m.dmgStatMod) rows.push(_row(`Modificateur ${sub(m.dmgStatLabel || '')}`, `<strong>${_signed(m.dmgStatMod)}</strong>`, { op: '◇', muted: true }));
      if (m.dmgFormulaBonus) rows.push(_row(`Bonus de formule`, `<strong>${_signed(m.dmgFormulaBonus)}</strong>`, { op: '+', muted: true }));
      if (m.dmgMaitriseBonus > 0) rows.push(_row(`Maîtrise`, `<strong>+${m.dmgMaitriseBonus}</strong>`, { op: '✦', muted: true }));
      if (m.dmgSetBonus) rows.push(_row(`Bonus de set`, `<strong>${_signed(m.dmgSetBonus)}</strong>`, { op: '+', muted: true }));
      if (m.dmgBonus) rows.push(_row(`Bonus contextuel`, `<strong>${_signed(m.dmgBonus)}</strong>`, { op: '＋', muted: true }));
      if (m.dmgBonusDice) rows.push(_row(`Dés ajoutés à la formule`, `<strong>${_signed(m.dmgBonusDice)}</strong>`, { op: '🎲', muted: true }));

      // Bonus enchant détaillé
      if (m.buffDmgDetail) {
        const bd = m.buffDmgDetail;
        rows.push(_row(`${_esc(bd.sortLabel || 'Enchantement')} ${_dice(bd, bd.formula || bd.total)}`, `<strong>+${bd.total}</strong>`, { op: '✨' }));
      } else if (m.buffDmgBonus) {
        rows.push(_row(`Enchantement`, `<strong>+${m.buffDmgBonus}</strong>`, { op: '✨' }));
      }
      // Affaibli (état de l'attaquant) : malus retiré du coup réussi.
      if (m.weakenDetail) {
        const wd = m.weakenDetail;
        rows.push(_row(`${_esc(wd.label || 'Affaibli')} ${_dice(wd, wd.formula || wd.total)}`, `<strong>−${wd.total}</strong>`, { op: wd.icon || '🥀' }));
      }
      // Coût de technique (Frappe maîtrisée, Broyeur) et contrecoup d'un raté.
      if (m.techniqueDmgMalus > 0) rows.push(_row(`Coût de la technique`, `<strong>−${m.techniqueDmgMalus}</strong>`, { op: '⚖️', muted: true }));

      for (const technique of _techniques(m)) {
        if (technique.triggered === false) {
          rows.push(_row(`${_esc(technique.icon || '🎯')} ${_esc(technique.label)}`, `<strong>Non déclenchée</strong>`, { op: '○', muted: true }));
          continue;
        }
        for (const det of (technique.damageDetails || [])) {
          const label = det.kind === 'weapon' ? 'Dé d’arme bonus'
            : det.kind === 'weapon_modifier' ? 'Modificateur de l’arme'
              : det.kind === 'flat' ? 'Dégâts plats' : 'Dégâts bonus';
          rows.push(_row(`${_esc(technique.label)} · ${label}${det.rolls?.length ? ` ${_dice(det, det.formula || det.total)}` : ''}`, `<strong>${_signed(det.total || 0)}</strong>`, { op: technique.icon || '🎯' }));
        }
        if (technique.blastRadius > 0) {
          const shape = { square:'Carré', circle:'Cercle', line:'Ligne', cone:'Cône' }[technique.areaShape] || 'Zone';
          rows.push(_row(`${_esc(technique.label)} · ${shape}`, `<strong>${technique.blastRadius} case${technique.blastRadius > 1 ? 's' : ''}</strong>`, { op: '💥', muted: true }));
        }
        if (technique.criticalMode === 'double' && m.isCrit) rows.push(_row(`${_esc(technique.label)} · critique`, `<strong>×2</strong>`, { op: '💥', muted: true }));
        if (technique.resourceType !== 'none' && technique.resourceCost > 0) rows.push(_row(`${_esc(technique.label)} · coût`, `<strong>−${technique.resourceCost} ${_esc(String(technique.resourceType).toUpperCase())}</strong>`, { op: '◇', muted: true }));
      }

      const breakdowns = Array.isArray(m.damageBreakdown) ? m.damageBreakdown
        : Array.isArray(m.targets) ? m.targets.flatMap(target => (target.damageBreakdown || []).map(piece => ({ ...piece, targetName: target.name }))) : [];
      for (const piece of breakdowns) {
        const suffix = piece.targetName ? ` ${sub(piece.targetName)}` : '';
        const transition = piece.amount !== piece.resolved ? `${piece.amount} → ${piece.resolved}` : String(piece.resolved);
        rows.push(_row(`${_esc(piece.icon || '⚔️')} ${_esc(piece.label || 'Dégâts')}${suffix}${piece.interaction ? ` ${sub(piece.interaction)}` : ''}`, `<strong>${transition}</strong>`, { op: '◈', muted: true }));
      }

      const effectRows = Array.isArray(m.techniqueEffects) ? m.techniqueEffects
        : Array.isArray(m.targets) ? m.targets.flatMap(target => (target.techniqueEffects || []).map(effect => ({ ...effect, targetName: target.name }))) : [];
      for (const effect of effectRows) {
        const suffix = effect.targetName ? ` ${sub(effect.targetName)}` : '';
        if (effect.type === 'condition') {
          const status = effect.immune ? 'Immunisé' : effect.applied ? 'Appliqué' : 'Résisté';
          rows.push(_row(`${_esc(effect.icon || '✨')} ${_esc(effect.label)}${suffix}`, `<strong>${status}</strong>`, { op: effect.applied ? '✓' : '🛡', muted: !effect.applied }));
        } else if (effect.type === 'movement') {
          rows.push(_row(`${_esc(effect.icon || '💨')} ${_esc(effect.label)}${suffix}`, `<strong>${effect.distance} case${effect.distance > 1 ? 's' : ''}</strong>`, { op: '↔', muted: true }));
        }
      }

      const targetCondRows = [];
      const addCondRows = (details, targetName = '') => {
        if (!Array.isArray(details)) return;
        for (const d of details) {
          const suffix = targetName ? ` ${sub(targetName)}` : '';
          if (d.type === 'taken_bonus') {
            targetCondRows.push(_row(`${_esc(d.icon || '💢')} ${_esc(d.label || 'État')}${suffix} ${_dice(d, d.formula || d.total)}`, `<strong>+${d.total}</strong>`, { op: '💢' }));
          } else if (d.type === 'reduction_pct') {
            targetCondRows.push(_row(`${_esc(d.icon || '🛡')} ${_esc(d.label || 'Réduction')}${suffix} <small>${d.pct || 0}% · ${d.before} → ${d.after}</small>`, `<strong>−${d.total}</strong>`, { op: '🛡' }));
          }
        }
      };
      addCondRows(m.condDmgDetails);
      if (!m.condDmgDetails?.length && Array.isArray(m.condDmgNotes)) {
        for (const n of m.condDmgNotes) targetCondRows.push(_row(_esc(n), '', { op: '💢', muted: true }));
      }
      if (Array.isArray(m.targets)) {
        for (const t of m.targets) addCondRows(t.condDmgDetails, t.name);
      }
      rows.push(...targetCondRows);
      const consumedNotes = [
        ...(Array.isArray(m.consumedNotes) ? m.consumedNotes : []),
        ...(Array.isArray(m.targets) ? m.targets.flatMap(t => (t.consumedNotes || []).map(n => `${n} (${t.name})`)) : []),
      ];
      consumedNotes.forEach(n => rows.push(_row(_esc(n), '', { op: '⌁', muted: true })));

      // Si tout droit : valeur finale = dmgPre (après bonus/réductions d'états de
      // la cible), sinon dmgFull partagé ou total final pour les anciens logs.
      const fullVal = finalEffectValue;
      const halfVal = m.halfDmg ? Math.max(1, Math.floor(fullVal / 2)) : null;
      const hasReduction = m.dmgReduction > 0;
      const hasInter = m.interaction && m.dmgTotal !== (halfVal ?? fullVal);

      const isFinalBrut = !halfVal && !hasInter && !hasReduction;
      rows.push(_row(isHeal ? healTotalLbl : 'Dégâts avant mitigation', `<strong>${fullVal}</strong>`, { op: isHeal ? healIco : '⚔️', isFinal: isFinalBrut }));

      if (halfVal != null && halfVal !== fullVal) {
        rows.push(_row(`Échec : demi-effet`, `<strong>${halfVal}</strong>`, { op: '✦', isFinal: !hasInter && !hasReduction }));
      }
      if (hasInter) {
        const im = DAMAGE_INTERACTIONS[m.interaction];
        const fmt = m.dmgTotal < 0 ? `+${-m.dmgTotal}` : m.dmgTotal;
        rows.push(_row(`${im?.icon || '✦'} ${m.interaction}`, `<strong>${fmt}</strong>`, { op: im?.icon || '✦', isFinal: !hasReduction }));
      }
      if (hasReduction) {
        const fmt = m.dmgTotal < 0 ? `+${-m.dmgTotal}` : m.dmgTotal;
        rows.push(_row(`${_esc(m.dmgReductionLabel || 'Set Lourd')} −${m.dmgReduction} (min. 1)`, `<strong>${fmt}</strong>`, { op: '🛡', isFinal: true }));
      }
    }
    return rows.join('');
  };

  /** Attaque multi-cibles (sort à plusieurs cibles, AoE) */
  const renderMultiAttack = (m, i, ts) => {
    const isHeal = !!m.isHeal;
    const isCrit = !!m.isCrit, isFumble = !!m.isFumble;
    const theme = isHeal
      ? (isFumble ? 'fumble' : 'heal')
      : isCrit ? 'crit' : isFumble ? 'fumble' : (m.targets?.some(r=>r.hit) ? 'hit' : 'miss');
    const badges = [
      _simulatedBadge(m),
      _advBadge(m.advMode),
      _techniqueBadges(m),
      isCrit   ? `<span class="vtt-log-badge vtt-log-badge--crit">💥 CRIT</span>` : '',
      isFumble ? `<span class="vtt-log-badge vtt-log-badge--fumble">💀 FUMBLE</span>` : '',
    ].join('');

    const head = _header({
      srcImg: _sourceImage(m), srcName: m.attackerName || m.authorName || '?',
      tgtName: `${(m.targets||[]).length} cibles`,
      label:   m.optLabel, actionIcon: isHeal ? (m.isMana ? '💧' : '♥') : '✦', badges, ts, sourceArgs: _sourceArgs(m, m.isHeal ? 'sorts' : 'combat'),
    });

    // Le soin affiche le montant produit ; l'offensif conserve le jet commun.
    const hasSplash = !!m.targets?.some(r => r.techniqueSplash);
    const healTotal = m.healTotal ?? m.targets?.[0]?.dmgTotal ?? 0;
    const natural = _naturalD20(m.hitD20);
    const body = isHeal
      ? `<div class="vtt-log-body">
          <span class="vtt-log-icon">${m.isMana ? '💙' : '💚'}</span>
          <strong class="vtt-log-result" style="font-size:1.15rem">+${healTotal}</strong>
          <span class="vtt-log-vs">${m.isMana ? 'PM par cible' : 'PV par cible'} · ${(m.targets || []).length} cibles</span>
          ${natural}
          ${isCrit ? `<span class="vtt-log-result-sub" style="color:#f59e0b">critique</span>` : ''}
        </div>`
      : `<div class="vtt-log-body">
          <span class="vtt-log-icon">🎯</span>
          <strong class="vtt-log-result" style="font-size:1.15rem">${m.hitTotal}</strong>
          <span class="vtt-log-vs">${hasSplash ? 'jet commun · CA individuelles' : 'contre les CA'}</span>
          ${natural}
        </div>`;

    // Liste des cibles avec leur résolution individuelle
    // CA affichée selon le viewer : MJ = réelle, joueur = estimation perso
    const targets = (m.targets || []).map(r => {
      const baseCol = isHeal ? '#22c38e'
        : r.techniqueSplash ? (r.hit ? '#f97316' : '#6b7280') : r.hit ? '#22c38e' : r.halfDmg ? '#b47fff' : '#6b7280';
      const icon = isHeal ? (m.isMana ? '💙' : '💚')
        : r.techniqueSplash ? (r.hit ? '💥' : '✗') : r.hit ? '✓' : r.halfDmg ? '✦' : '✗';
      const targetToken = _chatTargetToken(r, r.tokenId);
      const targetVisibility = combatTargetResourceVisibility({
        isAdmin: STATE.isAdmin,
        target: r,
        token: targetToken,
        canControl: !!targetToken && _canControlToken(targetToken),
      });
      const visibleDamage = visibleCombatDamage({
        isAdmin: STATE.isAdmin,
        target: r,
        token: targetToken,
        canControl: !!targetToken && _canControlToken(targetToken),
      });
      const dmgVal = isHeal
        ? `+${Math.max(0, Number(r.applied) || 0)}`
        : (r.hit || r.halfDmg) ? (visibleDamage < 0 ? `+${-visibleDamage}` : visibleDamage) : '—';
      const targetIsHiddenEnemy = targetVisibility !== 'exact';
      const visibleResourceCurrent = targetVisibility === 'estimate'
        ? _trackedResourceValues(r, targetToken, !!m.isMana).current
        : null;
      const dmgSuffix = (!targetIsHiddenEnemy ? r.newHp === 0 : visibleResourceCurrent === 0) ? ' 💀' : '';
      const shownCA = _viewCA(r, r.targetCA);
      const mitigation = r.dmgReduction > 0 ? ` · 🛡 −${r.dmgReduction}` : '';
      const resourceState = isHeal
        ? _viewRestoredResource(r, !!m.isMana)
        : null;
      // Portrait de la cible : son image si disponible (ex. invocation), sinon
      // l'icône de résolution. La pastille de couleur reste le statut hit/miss.
      // Une image data:/blob: n'est volontairement pas recopiée dans Firestore
      // (une AoE la dupliquerait jusqu'à dépasser 1 Mio). Le chat la retrouve
      // directement depuis le token et sa fiche bestiaire déjà chargés.
      const targetImage = _chatTargetPortrait(r, r.tokenId);
      const portraitInner = targetImage
        ? `<img src="${_esc(targetImage)}" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:inherit" data-img-err="text" data-img-err-text="${_esc(icon)}">`
        : icon;
      const targetSourceLink = _sourceLink(_targetArgs(r, 'combat'), 'Ouvrir la cible');
      return `<div class="vtt-log-target${targetSourceLink ? ' has-source-link' : ''}" style="--row-c:${baseCol}">
        <div class="vtt-log-target-portrait" style="background:${baseCol}">${portraitInner}</div>
        <span class="vtt-log-target-name">${_esc(r.name)}</span>${targetSourceLink}
        <span class="vtt-log-target-ca">${resourceState || (r.techniqueSplash ? `Explosion · CA ${shownCA}` : `CA ${shownCA}`)}${isHeal ? '' : mitigation}</span>
        <span class="vtt-log-target-dmg">${dmgVal}${dmgSuffix}</span>
      </div>`;
    }).join('');

    return `<div class="vtt-log vtt-log--${theme}">
      ${head}
      ${body}
      <div class="vtt-log-targets">${targets}</div>
      ${_techniqueEffects(m, m.targets?.some(r => !r.techniqueSplash && r.hit))}
      <div class="vtt-log-footer">
        ${_toggle(`d${i}`)}
        <span class="vtt-log-footer-spacer"></span>
        ${_undoBtn(m)}
      </div>
      <div class="vtt-log-detail" id="d${i}">${buildAttackDetail(m, isHeal)}</div>
    </div>`;
  };

  /** Cast de sort (CA, utilitaire) */
  const renderCast = (m, i, ts) => {
    const pmBadge = m.pmCost > 0
      ? `<span class="vtt-log-badge vtt-log-badge--pm">−${m.pmCost} PM</span>` : '';
    const natural = _naturalD20(m.castD20);
    const effect = String(m.castEffect || 'Sort activé').replace(/^🎲\s*\d+(?:\s*💥\s*RC)?\s*·\s*/u, '');
    const rollBadge = m.castIsFumble
      ? `<span class="vtt-log-badge vtt-log-badge--fumble">💀 ÉCHEC CRITIQUE</span>`
      : m.castIsCrit
        ? `<span class="vtt-log-badge vtt-log-badge--crit">💥 CRITIQUE</span>`
        : '';
    const head = _header({
      srcImg: _sourceImage(m), srcName: m.casterName || m.authorName || '?',
      tgtName: m.targetName, label: m.optLabel,
      badges: _simulatedBadge(m) + pmBadge + rollBadge, ts, sourceArgs: _sourceArgs(m, 'sorts'), targetArgs: _targetArgs(m, 'combat'),
    });
    const body = `<div class="vtt-log-body">
      <span class="vtt-log-icon">${m.castEC ? '💔' : '✨'}</span>
      ${natural}
      <span class="vtt-log-text">${_esc(effect)}</span>
    </div>`;
    const undo = _undoBtn(m);
    const footer = undo
      ? `<div class="vtt-log-footer"><span class="vtt-log-footer-spacer"></span>${undo}</div>`
      : '';
    return `<div class="vtt-log vtt-log--cast${m.castEC ? ' vtt-log--cast-ec' : ''}">${head}${body}${footer}</div>`;
  };

  /** Annonce d'affliction : "A lance Silence sur B" */
  const renderAfflictionCast = (m, i, ts) => {
    const head = _header({
      srcImg: _sourceImage(m), srcName: m.casterName || m.authorName || '?',
      tgtName: m.targetName, label: m.optLabel,
      badges: `<span class="vtt-log-badge" style="color:#c4b5fd;background:rgba(180,127,255,.18)">🛡 JS ${_esc(m.statLabel||'?')} DD ${m.dd}</span>`,
      ts, sourceArgs: _sourceArgs(m, 'sorts'), targetArgs: _targetArgs(m, 'combat'),
    });
    const body = `<div class="vtt-log-body">
      <span class="vtt-log-icon">🪄</span>
      <span class="vtt-log-text">Tente d'appliquer ${_esc(m.effectLbl||'')}</span>
    </div>`;
    return `<div class="vtt-log vtt-log--aff">${head}${body}</div>`;
  };

  /** Jet de sauvegarde */
  const renderSave = (m, i, ts) => {
    const passed = !!m.passed;
    const theme = passed ? 'saveok' : 'savefail';
    const modStr = (m.mod >= 0 ? '+' : '') + m.mod;
    const advBadge = _advBadge(m.rollMode === 'advantage' ? 'adv' : m.rollMode === 'disadvantage' ? 'dis' : null);
    const badge = m.immune
      ? `<span class="vtt-log-badge vtt-log-badge--ok">🛡 IMMUNISÉ</span>`
      : passed
        ? `<span class="vtt-log-badge vtt-log-badge--ok">✅ RÉUSSI</span>`
        : `<span class="vtt-log-badge vtt-log-badge--fail">❌ ÉCHEC</span>`;
    const head = _header({
      srcImg: m.characterImage || null, srcName: m.tokenName || '?',
      label: m.sortLabel ? `JS vs ${m.sortLabel}` : `JS ${m.statLabel||''}`,
      badges: badge + advBadge, ts, sourceArgs: _targetArgs(m, 'combat'),
    });
    if (m.immune) {
      const bodyI = `<div class="vtt-log-body">
        <span class="vtt-log-icon">🛡</span>
        <strong class="vtt-log-result" style="font-size:1.05rem;color:#86efac">Immunisé</strong>
        ${m.conditionLabel ? `<span class="vtt-log-result-sub" style="color:#86efac;font-weight:700">→ ${_esc(m.conditionLabel)} sans effet</span>` : ''}
      </div>`;
      return `<div class="vtt-log vtt-log--saveok">${head}${bodyI}</div>`;
    }
    const diceStr = Array.isArray(m.d20rolls) && m.d20rolls.length === 2
      ? _d20(m.d20, m.d20rolls)
      : `d20[<strong>${m.d20}</strong>]`;
    const body = `<div class="vtt-log-body">
      <span class="vtt-log-icon">🛡</span>
      <strong class="vtt-log-result" style="font-size:1.15rem">${m.total}</strong>
      <span class="vtt-log-vs">vs DD ${m.dd}</span>
      <span class="vtt-log-result-sub">${diceStr} ${modStr}${sub(m.statLabel||'')}</span>
      ${!passed && m.conditionLabel
        ? `<span class="vtt-log-result-sub" style="color:#fca5a5;font-weight:700">→ subit ${_esc(m.conditionLabel)}</span>`
        : passed
          ? `<span class="vtt-log-result-sub" style="color:#86efac;font-weight:700">→ résiste</span>`
          : ''}
    </div>`;
    return `<div class="vtt-log vtt-log--${theme}">${head}${body}</div>`;
  };

  /** Jet de concentration */
  const renderConcentrationSave = (m, i, ts) => {
    const forced = !!m.forcedBreak;
    const passed = !!m.passed && !forced;
    const theme = passed ? 'saveok' : 'savefail';
    const badge = forced
      ? `<span class="vtt-log-badge vtt-log-badge--fail">PV À 0</span>`
      : '';
    const head = _header({
      srcImg: m.characterImage || null,
      srcName: m.tokenName || '?',
      label: `Concentration · ${m.sortLabel || 'Sort'}`,
      badges: badge,
      ts,
      sourceArgs: _targetArgs(m, 'combat'),
    });
    const modStr = (m.mod >= 0 ? '+' : '') + (m.mod ?? 0);
    const result = forced
      ? `<strong class="vtt-log-result" style="font-size:1.05rem;color:#ef4444">Concentration rompue</strong>
         <span class="vtt-log-result-sub">le lanceur tombe à 0 PV</span>`
      : `<strong class="vtt-log-result" style="font-size:1.15rem;color:${passed ? '#22c38e' : '#ef4444'}">${m.total}</strong>
         <span class="vtt-log-vs">vs DD ${m.dd}</span>
         <span class="vtt-log-result-sub">d20[<strong>${m.d20}</strong>] ${modStr}${sub(m.statLabel || 'Sa')}</span>`;
    const tail = passed
      ? `<span class="vtt-log-result-sub" style="color:#86efac;font-weight:700">→ sort maintenu</span>`
      : `<span class="vtt-log-result-sub" style="color:#fca5a5;font-weight:700">→ sort rompu</span>`;
    const body = `<div class="vtt-log-body">
      <span class="vtt-log-icon">🧠</span>
      ${result}
      ${tail}
    </div>`;
    return `<div class="vtt-log vtt-log--${theme}">${head}${body}</div>`;
  };

  /** Tick DoT */
  const renderDotTick = (m, i, ts) => {
    const isHealTick = !!m.isHeal;
    const lbl = m.immediate ? 'Proc immédiat' : (isHealTick ? 'Régénération' : 'Tick de round');
    const rollsDetail = (m.rolls || []).map(r => {
      const dicePart = r.rolledDice?.length
        ? `${r.rolledDice.length}d${r.sides}(${r.rolledDice.map(x=>`<strong>${x}</strong>`).join(',')})`
        : r.formula;
      const modPart = r.mod > 0 ? ` +${r.mod}` : r.mod < 0 ? ` ${r.mod}` : '';
      return `${_esc(r.sortLabel)}: ${dicePart}${modPart} = <strong>${r.rolled}</strong>`;
    }).join(' · ');
    const head = _header({
      srcImg: m.characterImage || null, srcName: m.tokenName || '?',
      label: lbl, badges: '', ts, sourceArgs: _targetArgs(m, 'combat'),
    });
    const resourceState = m.newHp != null && m.hpMax
      ? _viewRestoredResource(m, false)
      : null;
    const body = `<div class="vtt-log-body">
      <span class="vtt-log-icon">${isHealTick ? '💚' : '🩸'}</span>
      <strong class="vtt-log-result" style="font-size:1.15rem">${isHealTick ? '+' : '−'}${m.total}</strong>
      <span class="vtt-log-result-sub">PV (${isHealTick ? 'Régénération' : 'DoT'})</span>
      ${resourceState ? `<span class="vtt-log-vs">→ ${resourceState}</span>` : ''}
    </div>`;
    const detailHtml = rollsDetail
      ? `<div class="vtt-log-detail-row"><span class="vtt-log-detail-label"><span class="op">🎲</span>${rollsDetail}</span><span class="vtt-log-detail-val"><strong>${m.total}</strong></span></div>`
      : '';
    const wrapper = detailHtml
      ? `<div class="vtt-log-detail is-open">${detailHtml}</div>` : '';
    return `<div class="vtt-log vtt-log--dot">${head}${body}${wrapper}</div>`;
  };

  /** Jet libre (test de carac) */
  const renderRoll = (m, i, ts) => {
    const rollTheme = m.isCrit ? 'crit' : m.isFumble ? 'fumble' : 'roll';
    const resultCol = m.isCrit ? '#ffd700' : m.isFumble ? '#ef4444' : 'var(--text)';
    const modStr   = m.rollMod > 0 ? `+${m.rollMod}` : m.rollMod < 0 ? `${m.rollMod}` : '';
    const bonusStr = m.rollBonus > 0 ? `+${m.rollBonus}` : m.rollBonus < 0 ? `${m.rollBonus}` : '';
    const equipStr = m.rollEquipBonus > 0 ? `+${m.rollEquipBonus}` : m.rollEquipBonus < 0 ? `${m.rollEquipBonus}` : '';
    const skillStr = m.rollSkillBonus > 0 ? `+${m.rollSkillBonus}` : m.rollSkillBonus < 0 ? `${m.rollSkillBonus}` : '';
    const skillLbl = m.rollSkillLevel === 'expert' ? 'expertise' : 'maîtrise';
    const badges = [
      m.simulated ? `<span class="vtt-log-badge vtt-log-badge--simulated" title="Valeur naturelle choisie par le MJ pour un test public">🧪 SIMULÉ MJ</span>` : '',
      m.gmOnly ? `<span class="vtt-log-badge vtt-log-badge--hidden" title="Jet privé — invisible des joueurs">🔒 MJ seul</span>` : '',
      m.isCrit ? `<span class="vtt-log-badge vtt-log-badge--crit">✨ CRIT</span>` : '',
      m.isFumble ? `<span class="vtt-log-badge vtt-log-badge--fumble">💀 FUMBLE</span>` : '',
      _advBadge(m.rollMode === 'advantage' ? 'adv' : m.rollMode === 'disadvantage' ? 'dis' : null),
    ].join('');
    const head = _header({
      srcImg: m.characterImage, srcName: m.characterName || m.authorName || '?',
      ts,
      sourceArgs: _targetArgs(m, 'combat'),
    });
    const diceStr = Array.isArray(m.rollDice) && m.rollDice.length === 2
      ? _d20(m.rollRaw, m.rollDice)
      : `d20[<strong>${m.rollRaw ?? '?'}</strong>]`;
    const body = `<div class="vtt-log-skill-summary">
      <span class="vtt-log-skill-die" style="--skill-result-c:${resultCol}"><b>${m.rollResult ?? '?'}</b></span>
      <span class="vtt-log-skill-copy">
        <strong>${_esc(m.rollSkill || m.rollFormula || 'Jet')}</strong>
        <span>${diceStr} ${modStr ? `${modStr}${sub(m.rollStat||'')}` : ''} ${skillStr ? `${skillStr}${sub(skillLbl)}` : ''} ${equipStr ? `${equipStr}${sub('équip.')}` : ''} ${bonusStr ? `${bonusStr}${sub('bonus')}` : ''}</span>
      </span>
      ${badges ? `<span class="vtt-log-skill-badges">${badges}</span>` : ''}
    </div>`;
    const privateNote = m.gmOnly
      ? `<div class="vtt-log-private-note"><span>🔒</span><strong>Jet privé du MJ</strong><em>Invisible pour les joueurs</em></div>`
      : '';
    return `<div class="vtt-log vtt-log--${rollTheme} vtt-log--skill-roll${m.gmOnly ? ' vtt-log--gm-hidden' : ''}">${privateNote}${head}${body}</div>`;
  };

  /** Jet libre formule (dice-free) */
  const renderDiceFree = (m, i, ts) => {
    const d20Group = (m.groups || []).length === 1 && Number(m.groups[0]?.faces) === 20 ? m.groups[0] : null;
    const natural = d20Group ? Number(d20Group.kept ?? d20Group.rolls?.[0]) : null;
    const isCrit = natural === 20;
    const isFumble = natural === 1;
    const rollTheme = isCrit ? 'crit' : isFumble ? 'fumble' : 'roll';
    const totalCol = m.total >= 20 ? '#22c38e' : m.total <= 3 ? '#ef4444' : 'var(--text)';
    const detail = (m.groups || []).map(g => {
      if (g.kept != null) {
        const dropped = g.rolls.find(r=>r!==g.kept) ?? g.rolls[1];
        return `d${g.faces}[<strong>${g.kept}</strong>&thinsp;<span style="color:var(--text-dim);text-decoration:line-through">${dropped}</span>]`;
      }
      return `${g.count}d${g.faces}[${g.rolls.map(r=>`<strong>${r}</strong>`).join(',')}]`;
    });
    if (m.bonus) detail.push(m.bonus>0 ? `<span style="color:#e8b84b">+${m.bonus}</span>` : `<span style="color:#ef4444">${m.bonus}</span>`);
    const badges = [
      m.simulated ? `<span class="vtt-log-badge vtt-log-badge--simulated" title="Valeurs naturelles choisies par le MJ pour un test public">🧪 SIMULÉ MJ</span>` : '',
      m.gmOnly ? `<span class="vtt-log-badge vtt-log-badge--hidden" title="Jet privé — invisible des joueurs">🔒 MJ seul</span>` : '',
      isCrit ? `<span class="vtt-log-badge vtt-log-badge--crit">✨ CRIT</span>` : '',
      isFumble ? `<span class="vtt-log-badge vtt-log-badge--fumble">💀 FUMBLE</span>` : '',
      m.mode === 'advantage'
        ? `<span class="vtt-log-badge vtt-log-badge--adv">⬆ ADV</span>`
        : m.mode === 'disadvantage'
          ? `<span class="vtt-log-badge vtt-log-badge--dis">⬇ DIS</span>` : '',
    ].join('');
    const head = _header({
      srcImg: m.characterImage || null, srcName: m.characterName || m.authorName || '?',
      label: m.formula || 'Jet libre', badges, ts,
    });
    const body = `<div class="vtt-log-body">
      <span class="vtt-log-icon">🎲</span>
      <strong class="vtt-log-result" style="color:${totalCol};font-size:1.3rem">${m.total}</strong>
      <span class="vtt-log-result-sub">${detail.join(' · ')}</span>
    </div>`;
    const privateNote = m.gmOnly
      ? `<div class="vtt-log-private-note"><span>🔒</span><strong>Jet privé du MJ</strong><em>Invisible pour les joueurs</em></div>`
      : '';
    return `<div class="vtt-log vtt-log--${rollTheme}${m.gmOnly ? ' vtt-log--gm-hidden' : ''}">${privateNote}${head}${body}</div>`;
  };

  /** Message chat normal */
  const renderChat = (m, previous = null) => {
    const isMe = m.authorId === myUid;
    const ms = m.createdAt?.toMillis?.() || 0;
    const previousMs = previous?.createdAt?.toMillis?.() || 0;
    const continued = previous?.type === 'chat' && previous.authorId === m.authorId && ms - previousMs < 180_000;
    const isMj = !!m.isAdmin || m.authorRole === 'mj' || /^mj$/i.test(m.authorName || '');
    const hue = [...String(m.authorId || m.authorName || 'chat')].reduce((value, char) => (value * 31 + char.charCodeAt(0)) % 360, 220);
    const color = isMj ? '#9d6fff' : `hsl(${hue} 68% 58%)`;
    const quote = m.replyTo ? `<div class="vtt-chat-quote">
        <span class="vtt-chat-quote-who">↩ ${_esc(m.replyTo.authorName||'?')}</span>
        <span class="vtt-chat-quote-text">${_esc(m.replyTo.text||'')}</span>
      </div>` : '';
    return `<div class="vtt-log vtt-log--chat${isMe ? ' is-me' : ''}${isMj ? ' is-mj' : ''}${continued ? ' is-cont' : ''}" style="--chat-c:${color}">
      <span class="vtt-chat-avatar" aria-hidden="true">${_esc((m.authorName || '?')[0].toUpperCase())}</span>
      <div class="vtt-log-chat-msg">
        ${quote}
        <span class="vtt-log-chat-who${isMe?' me':''}">${_esc(m.authorName||'?')} ${_ts(m)}</span>
        <span class="vtt-log-chat-text">${_applyEmotes(_esc(m.text||''))}</span>
        <button class="vtt-chat-reply-btn" data-vtt-fn="_vttChatReply" data-vtt-args="${m.id}" title="Répondre">↩</button>
      </div>
    </div>`;
  };

  /** Recette rapide craftée depuis la mini-fiche (jet d'Artisanat) */
  const renderCraft = (m, i, ts) => {
    const passed = !!m.passed;
    const theme = passed ? 'saveok' : 'savefail';
    const modStr = (m.mod >= 0 ? '+' : '') + m.mod;
    const badge = passed
      ? `<span class="vtt-log-badge vtt-log-badge--ok">✅ CRAFTÉ</span>`
      : `<span class="vtt-log-badge vtt-log-badge--fail">❌ RATÉ</span>`;
    const head = _header({
      srcImg: m.characterImage || null, srcName: m.charName || m.authorName || '?',
      label: `🔨 ${m.recipeName || 'Artisanat'}`,
      badges: badge, ts,
      sourceArgs: _targetArgs(m, 'inv'),
    });
    const body = `<div class="vtt-log-body">
      <span class="vtt-log-icon">🔨</span>
      <strong class="vtt-log-result" style="font-size:1.15rem">${m.total}</strong>
      <span class="vtt-log-vs">vs DD ${m.dd}</span>
      <span class="vtt-log-result-sub">d20[<strong>${m.d20}</strong>] ${modStr}${sub(m.statLabel||'')}</span>
    </div>`;
    return `<div class="vtt-log vtt-log--${theme}">${head}${body}</div>`;
  };

  // ═══════════════════════════════════════════════════════════════════
  // RENDU
  // ═══════════════════════════════════════════════════════════════════
  let previousVisible = null;
  let previousTime = null;
  el.innerHTML = visibleMsgs.map((m, i) => {
    const ts = _ts(m);
    const currentTime = m.createdAt?.toMillis?.() || null;
    const separator = currentTime && (!previousTime || currentTime - previousTime >= 300_000)
      ? `<div class="vtt-chat-time-sep"><span>${new Date(currentTime).toLocaleTimeString('fr-FR', { hour:'2-digit', minute:'2-digit' })}</span></div>` : '';
    let html;
    if (m.type === 'attack')          html = renderAttack(m, i, ts);
    else if (m.type === 'attack-multi')    html = renderMultiAttack(m, i, ts);
    else if (m.type === 'cast')            html = renderCast(m, i, ts);
    else if (m.type === 'affliction-cast') html = renderAfflictionCast(m, i, ts);
    else if (m.type === 'save')            html = renderSave(m, i, ts);
    else if (m.type === 'concentration-save') html = renderConcentrationSave(m, i, ts);
    else if (m.type === 'dot-tick')        html = renderDotTick(m, i, ts);
    else if (m.type === 'roll')            html = renderRoll(m, i, ts);
    else if (m.type === 'dice-free')       html = renderDiceFree(m, i, ts);
    else if (m.type === 'craft')           html = renderCraft(m, i, ts);
    else html = renderChat(m, previousVisible);
    previousVisible = m;
    if (currentTime) previousTime = currentTime;
    return separator + html;
  }).join('');
  _chatPortraitSignature = _currentChatPortraitSignature();

  // Anime UNIQUEMENT le dernier jet quand un NOUVEAU arrive (pas au 1er rendu,
  // pas sur une simple mise à jour). Donne de la vie à chaque résultat de dé.
  const _newest = allMsgs.length ? allMsgs[allMsgs.length - 1] : null;
  const _newestId = _newest ? _newest.id : null;
  const isNewArrival = !!(_newestId && _chatLastNewestId !== null && _newestId !== _chatLastNewestId);
  if (isNewArrival) {
    const last = el.lastElementChild;
    if (last) {
      last.classList.add('vtt-log-enter');
      last.addEventListener('animationend', () => last.classList.remove('vtt-log-enter'), { once: true });
    }
    _vttNotifyChatMessage(_newest, last);
    // Mode onglets (petit écran) : nouveau message alors qu'on regarde l'autre
    // panneau → pastille « non lu » sur l'onglet Chat. Invisible si la barre
    // d'onglets est masquée (grand écran), donc sans effet là-bas.
    const col = document.getElementById('vtt-right-col');
    if (col && col.dataset.rcolView !== 'chat') {
      document.querySelector('.vtt-rcol-tab[data-vtt-args="chat"]')?.classList.add('has-unread');
    }
    // Alerte combat : un token que LE JOUEUR contrôle vient d'être touché alors
    // qu'il regarde le chat → pastille rouge sur l'onglet Token/Jets. Réservée au
    // propriétaire/délégué (pas au MJ, qui pilote le combat) pour éviter le bruit.
    // Couvre l'attaque simple ET l'attaque multi-cibles (une cible à moi suffit).
    if (col && col.dataset.rcolView !== 'inspector' && _newest && !_newest.isHeal) {
      const uid = STATE.user?.uid;
      const _ownsToken = (tid) => {
        const d = tid && VS.tokens?.[tid]?.data;
        return uid && d && (d.ownerId === uid
          || (Array.isArray(d.controlDelegates) && d.controlDelegates.includes(uid)));
      };
      let _hitMine = false;
      if (_newest.type === 'attack') {
        _hitMine = Number(_newest.dmgTotal) > 0 && _ownsToken(_newest.defenderTokenId);
      } else if (_newest.type === 'attack-multi' && Array.isArray(_newest.targets)) {
        _hitMine = _newest.targets.some(t =>
          t && (t.hit || t.halfDmg) && Number(t.dmgTotal) > 0 && _ownsToken(t.tokenId));
      }
      if (_hitMine) document.querySelector('.vtt-rcol-tab[data-vtt-args="inspector"]')?.classList.add('has-alert');
    }
  }
  _chatLastNewestId = _newestId;

  // Wire up detail toggles (clic = ouvre/ferme le panneau associé)
  el.querySelectorAll('.vtt-log-toggle').forEach(btn => {
    btn.onclick = () => {
      const id = btn.dataset.detail;
      const panel = document.getElementById(id);
      if (!panel) return;
      const open = panel.classList.toggle('is-open');
      btn.classList.toggle('is-open', open);
      btn.innerHTML = `${open ? 'Masquer' : 'Voir'} le calcul <span aria-hidden="true">${open ? '⌃' : '⌄'}</span>`;
    };
  });

  if (wasAtBottom) {
    _chatStuck = true;
    _chatNewBelow = 0;
    _jumpChatToBottom(el);
  } else {
    _chatStuck = false;
    el.scrollTop = previousScrollTop;
    if (isNewArrival) _chatNewBelow += 1;
  }
  _updateNewButton();
}

export async function _vttSendChat() {
  const input=document.getElementById('vtt-chat-input');
  const text=input?.value.trim(); if (!text) return;
  input.value='';
  const replyTo = _chatReplyTo;   // capture avant reset
  _vttChatReplyCancel();          // ferme la barre de réponse
  const authorName=STATE.profile?.pseudo||STATE.profile?.prenom||STATE.user?.displayName||'Joueur';
  const payload = { type:'chat', authorId:STATE.user?.uid||null, authorName, text, createdAt:serverTimestamp() };
  if (replyTo) {
    // Extrait court du message cité (évite de stocker un pavé)
    payload.replyTo = {
      id: replyTo.id || '',
      authorName: replyTo.authorName || '?',
      text: (replyTo.text || '').slice(0, 140),
    };
  }
  try {
    const saved = await _vttPublishOptimisticLog(payload, { errorMessage: 'Le message n’a pas pu être envoyé.' });
    if (saved) return;
    if (input) input.value=text; // restaurer le texte si échec
  } catch(e) {
    if (input) input.value=text;
    console.error('[vtt] chat send:', e);
  }
}

// ── Répondre à un message (citation type messagerie) ──────────────────────
// Construit un extrait textuel du message cité (gère aussi les jets/attaques).
export function _chatMsgExcerpt(m) {
  if (!m) return '';
  if (m.text) return m.text;
  if (m.type === 'attack' || m.type === 'attack-multi') return `⚔️ ${m.optLabel || 'Attaque'}`;
  if (m.type === 'cast' || m.type === 'affliction-cast') return `✨ ${m.optLabel || 'Sort'}`;
  if (m.type === 'roll' || m.type === 'dice-free') return `🎲 Jet${m.total != null ? ' : '+m.total : ''}`;
  if (m.type === 'save') return `🛡 Jet de sauvegarde`;
  if (m.type === 'craft') return `🔨 ${m.recipeName || 'Craft'}`;
  return 'message';
}
export function _vttChatReply(msgId) {
  const m = _chatMsgs.find(x => x.id === msgId);
  if (!m) return;
  _chatReplyTo = { id: m.id, authorName: m.authorName || '?', text: _chatMsgExcerpt(m) };
  _renderChatReplyBar();
  document.getElementById('vtt-chat-input')?.focus();
}
export function _vttChatReplyCancel() {
  _chatReplyTo = null;
  _renderChatReplyBar();
}
export function _renderChatReplyBar() {
  const bar = document.getElementById('vtt-chat-reply-bar');
  if (!bar) return;
  if (!_chatReplyTo) { bar.style.display = 'none'; bar.innerHTML = ''; return; }
  bar.style.display = 'flex';
  bar.innerHTML = `
    <div class="vtt-chat-reply-bar-body">
      <span class="vtt-chat-reply-bar-who">↩ Réponse à ${_esc(_chatReplyTo.authorName)}</span>
      <span class="vtt-chat-reply-bar-text">${_esc((_chatReplyTo.text||'').slice(0,80))}</span>
    </div>
    <button class="vtt-chat-reply-bar-x" data-vtt-fn="_vttChatReplyCancel" title="Annuler">✕</button>`;
}
