// ==============================================================================
// VTT — Chat & log de dés (rendu du journal, envoi, réponses)
// ------------------------------------------------------------------------------
// Sous-système extrait de vtt.js (cf. docs/vtt-decomposition.md). État local au
// module ; vtt.js initialise les souscriptions via _initChatLogSubs() et importe
// les handlers (data-vtt-fn). Imports circulaires ciblés vers vtt.js pour 3
// fonctions de combat/émotes (appelées au runtime → sûr).
// ==============================================================================
import { VS } from './vtt-state.js';
import { DB, STATE } from '../../core/state.js';
import { _esc, foldText, plural } from '../../shared/html.js';
import { statsRollContext, recordSavingThrow } from '../../shared/stats.js';
import { showNotif } from '../../shared/notifications.js';
import { DAMAGE_INTERACTIONS } from '../../shared/damage-profile.js';
import { db, writeBatch, onSnapshot, query, orderBy, limit, doc, setDoc, serverTimestamp } from '../../config/firebase.js';
import { watchTableCatalog, hasTableCatalog, releaseIdleTableCatalog } from '../../data/table-catalog-streams.js';
import { _logCol, _logGmCol } from './vtt-refs.js';
import { _vttPanelError } from './vtt-utils.js';
import { _runeRefreshSoon, _settledUndo, _findUsableReactiveShield, _canControlToken, _vttPatchTokenOptimistically, _vttNotifyChatMessage, _vttReactionActor } from './vtt.js'; // circ. (combat)
import { requestedPawn } from './vtt-token-control.js';
import { reactiveHits, shieldLoss } from './vtt-action-effects.js';
import { _applyEmotes } from './vtt-emotes.js'; // leaf émotes
import { _live } from './vtt-effective.js';
import { estimatedAttackDefense } from './vtt-defense.js';
import { paintObservedRolls } from './vtt-carnet.js';
import { _STAT_COLOR } from './vtt-constants.js';
import { isMyTableRoll, combatTargetResourceVisibility, trackedCombatResourceValues, visibleCombatDamage } from './vtt-chat-visibility.js';
import { combatHpDeltas, combatHpHistory, previousCombatHp, reconcileCombatHpWindow, replayCombatHpEstimates } from './vtt-hp-estimates.js';
import { removedCharacterRefs, redactRemovedCharacterFromLog } from '../../shared/character-removal.js';
import { formatClock, signedNumber as _signed } from '../../shared/format.js';
import { checkModeLabel, checkInvitation, checkReplies } from './vtt-checks.js';
import { actionCosts, castPresentation, rollDistinction } from './vtt-chat-result.js';
import { spellCostRes } from '../characters/spells-calc.js';
import { _renderInspectorSoon } from './vtt-inspector.js';
import { tableStream } from './vtt-link-health.js';

// État chat (déplacé de vtt.js)
export let _chatMsgs = [];   // derniers messages rendus (lookup "répondre" + bouclier/undo côté vtt.js)
let _chatReplyTo= null; // message auquel on répond { id, authorName, text }
const _validChatFilter = value => ['all', 'mine', 'combat', 'rolls', 'messages'].includes(value) ? value : 'all';
let _chatFilter = (() => {
  try { return _validChatFilter(localStorage.getItem('vtt-chat-filter')); }
  catch { return 'all'; }
})();
let _chatStuck = true;
let _chatNewBelow = 0;
let _logMain    = [];   // log public (vttLog) — dernier snapshot
let _logGm      = [];   // jets cachés (vttLogGm) — uniquement abonné côté MJ
const _optimisticLogs = new Map();
const _optimisticTimers = new Map();
const _hpEventLogs = new Map();
const HP_HISTORY_KEY = 'vtt:pv-estimes:v1';
let _lastHpHistory = null;
let _chatPortraitSignature = [];
const _chatArmorEstimates = new Map();
const _PUBLIC_LOG_LIMIT = 60;
const _GM_LOG_LIMIT = 20;
const _RENDERED_LOG_LIMIT = 80;
const _PREVIEW_PUBLIC = 16;
const _PREVIEW_GM = 4;
let _chatWindow = null;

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

function _availableShields(messages) {
  const available = new Map(), picks = new Map();
  const eligible = reactiveHits(messages,VS.session?.combat);
  for (const m of messages) {
    if (!eligible.has(m.id)) continue;
    const dtok = VS.tokens[m.defenderTokenId]?.data;
    if (!dtok || !(STATE.isAdmin || _canControlToken(dtok))) continue;
    const rank = m.attackerRank || 'classique';
    const key = dtok.id + ':' + rank;
    if (!picks.has(key)) picks.set(key, _findUsableReactiveShield(dtok,rank));
    const pick = picks.get(key);
    if (!pick) continue;
    const hp = Math.min(shieldLoss(m),pick.missing);
    if (hp > 0) available.set(m.id,{ name:pick.spell.nom || 'Bouclier réactif', hp, price:pick.price });
  }
  return available;
}

export function turnReactionOptions(token) {
  const messages = _chatMsgs.filter(m => !m.gmOnly && m.defenderTokenId === token.id);
  return { shields:_availableShields(messages), reactions:_reactionShortcuts(messages) };
}

function _reactionShortcuts(messages) {
  const byDefender = new Map();
  if (!VS.session?.combat?.active) return byDefender;
  const eligible = reactiveHits(messages,VS.session.combat);
  for (const m of messages) {
    if (eligible.has(m.id)) byDefender.set(m.defenderTokenId,m);
  }
  const shortcuts = new Map();
  for (const m of byDefender.values()) {
    const actor = _vttReactionActor(m);
    if (actor) shortcuts.set(m.id,VS.characters[actor.characterId]?.nom || actor.name || 'ce personnage');
  }
  return shortcuts;
}

function _currentChatPortraitSignature(shields = _availableShields(_chatMsgs), reactions = _reactionShortcuts(_chatMsgs)) {
  return (_chatMsgs || []).flatMap(message => {
    const source = message?.sourceTokenId
      ? _chatTargetPortrait(message, message.sourceTokenId)
      : message?.characterImage || '';
    if (STATE.isAdmin && message?.placementRequest) {
      const character = requestedPawn(message,VS.characters,VS.tokens,VS.activePage?.id);
      return [source,character?.id,character?.nom];
    }
    if (message?.type === 'attack-multi') {
      return [source, ...(message.targets || []).map(target => _chatTargetPortrait(target, target?.tokenId) || '')];
    }
    if (message?.type === 'attack') {
      const pick = shields.get(message.id);
      return [source, _chatTargetPortrait(message, message.defenderTokenId || message.tokenId) || '',
        pick?.name, pick?.price, pick?.hp, reactions.get(message.id)];
    }
    return [source];
  }); // comparer les références sans concaténer de gros portraits en base64
}

// Le carnet peut arriver après le journal. Ne réexaminer que les espèces
// des jets visibles ; les ajustements eux-mêmes restent datés du jet.
export function refreshChatArmorEstimates() {
  if (STATE.isAdmin) return;
  for (const [id, value] of _chatArmorEstimates) {
    if ((VS.bstTracker?.[id]?.caEstimee ?? null) !== value) {
      _renderChatLog(_chatMsgs);
      return;
    }
  }
}

// Les abonnements du chat peuvent répondre avant ceux des fiches/tokens. Une
// fois leurs portraits disponibles, on rafraîchit uniquement si la signature
// visuelle a changé (les déplacements/PV n'entraînent donc aucun rerendu).
export function _vttRefreshChatPortraits() {
  if (!document.getElementById('vtt-chat-log') || !_chatMsgs.length) return;
  const signature = _currentChatPortraitSignature();
  if (signature.length === _chatPortraitSignature.length && signature.every((url,i) => url === _chatPortraitSignature[i])) return;
  _chatPortraitSignature = signature;
  _renderChatLog(_chatMsgs);
}
export function _vttChatSearch(toggle = false) {
  const box = document.getElementById('vtt-chat-find');
  const input = document.getElementById('vtt-chat-query');
  const button = document.getElementById('vtt-chat-find-btn');
  if (!input || !box || !button) return;
  if (toggle) {
    box.hidden = !box.hidden;
    button.setAttribute('aria-expanded', String(!box.hidden));
    if (!box.hidden) { input.focus(); return; }
    button.focus({ preventScroll:true });
    if (!input.value) return;
    input.value = '';
  }
  _chatStuck = true;
  _renderChatLog(_chatMsgs);
}

export function _vttChatFilter(filter) {
  _chatFilter = _validChatFilter(filter);
  try { localStorage.setItem('vtt-chat-filter', _chatFilter); } catch { /* stockage indisponible */ }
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
  _optimisticTimers.forEach(timer => clearTimeout(timer));
  _optimisticTimers.clear();
  _optimisticLogs.clear();
  _chatMsgs = [];
  _logMain = [];
  _logGm = [];
  _chatReplyTo = null;
  _chatLastNewestId = null;
  _chatPortraitSignature = [];
  _chatArmorEstimates.clear();
}

export function _vttRefreshCombatHpEstimates(syncVitals = true, receivedLog = false) {
  if (STATE.isAdmin) return;
  const reveal = receivedLog && VS.awaitingCombatLog;
  if (reveal) VS.awaitingCombatLog = false;
  const previous = new Map(VS.combatHpEstimates);
  const next = replayCombatHpEstimates(_hpEventLogs.values(), VS.tokens, VS.bstTracker);
  VS.combatHpEstimates.clear();
  next.forEach((value, id) => VS.combatHpEstimates.set(id, value));
  const affected = new Set([...previous.keys(), ...next.keys()]);
  if (reveal) {
    // Une créature sans dégât ne figure pas dans les estimations rejouées.
    // Ne dévoiler son maximum estimé qu'une fois le journal disponible.
    for (const [id, entry] of Object.entries(VS.tokens)) {
      if (entry.data?.type === 'enemy' && entry.data.beastId && entry.shape) affected.add(id);
    }
  }
  for (const id of affected) {
    if (reveal || previous.get(id)?.current !== next.get(id)?.current || previous.get(id)?.max !== next.get(id)?.max) {
      _vttPatchTokenOptimistically(id, {}, syncVitals);
    }
  }
}

function _rememberCombatHpLogs(logs, syncVitals = false, receivedLog = false) {
  if (STATE.isAdmin) return;
  for (const log of logs) {
    if (!log?.id) continue;
    const deltas = combatHpDeltas(log);
    if (deltas.length) _hpEventLogs.set(log.id, { createdAt:log.createdAt, deltas });
    else _hpEventLogs.delete(log.id);
  }
  _vttRefreshCombatHpEstimates(syncVitals, receivedLog);
}

// Firestore peut avoir déjà placé un callback dans la file microtask lorsque
// unsubscribe() est appelé. Le wrapper invalide d'abord l'abonnement côté VTT :
// aucun snapshot ni refus tardif ne doit alors modifier l'UI ou polluer la
// console pendant une navigation / déconnexion.
function _journalKey(channel, full = _chatWindow?.full ?? true) {
  return JSON.stringify([STATE.adventure?.id, STATE.user?.uid, 'journal', !!STATE.isAdmin, channel, full]);
}

function _watchWhileActive(channel, source, onNext, onError) {
  let active = true;
  const receive = snapshot => { if (active) onNext(snapshot); };
  const error = cause => { if (active) onError(cause); };
  // Les deux tailles ont des clés différentes. Garder au plus 20 s le flux
  // confirmé pendant un aller-retour sur une fiche, jamais deux en parallèle.
  if (_chatWindow.full) releaseIdleTableCatalog(_journalKey(channel, false));
  const subscribe = (success, failure) => watchTableCatalog(_journalKey(channel),
    (next, fail) => onSnapshot(source, { includeMetadataChanges:channel === 'public' }, next, fail),
    success, failure, 20_000);
  const unsubscribe = channel === 'public' ? tableStream('journal',subscribe,receive,error) : subscribe(receive,error);
  return (immediate = false) => {
    active = false;
    unsubscribe(immediate);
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

export function _prepareTableLog(payload) {
  // Round de combat au moment du log (0 hors combat). Sert à borner la réaction
  // Bouclier réactif au round courant : le joueur peut annuler n'importe quel coup
  // du round en cours, pas seulement le dernier (cf. _rebuildChatLog / _vttShieldCancelAttack).
  const _logRound = VS.session?.combat?.round ?? 0;
  const sessionPayload = VS.session?.live && VS.session?.statsSessionKey
    ? {
        round: _logRound,
        ...payload,
        statsSessionKey: VS.session.statsSessionKey,
        statsSessionDate: VS.session.statsSessionDate || '',
      }
    : { round: _logRound, ...payload };
  if (payload.type === 'attack' && VS.session?.combat?.turnEpoch != null) {
    sessionPayload.hitEpoch = VS.session.combat.turnEpoch;
  }
  const battle = VS.session?.combat;
  if (battle?.active && battle.techniqueCombatKey) sessionPayload.combatKey = battle.techniqueCombatKey;
  const saveContext = payload.type === 'save' || payload.type === 'concentration-save' ? statsRollContext() : null;
  if (saveContext) sessionPayload.statsSave = true;
  if (saveContext?.bucket?.field === 'byDate') sessionPayload.statsDayKey = saveContext.bucket.key;
  return { logRef:doc(_logCol()), sessionPayload, saveContext };
}

/** Publie un résultat d'action sans attendre pour l'afficher. */
export async function _vttPublishOptimisticLog(payload, { errorMessage = 'L’action a été appliquée, mais son message n’a pas pu être enregistré.' } = {}) {
  const { logRef, sessionPayload, saveContext } = _prepareTableLog(payload);
  _vttShowOptimisticCombatLog(logRef.id, sessionPayload);
  try {
    await setDoc(logRef, sessionPayload);
  } catch (error) {
    _vttDiscardOptimisticCombatLog(logRef.id);
    console.error('[vtt] résultat absent du journal', error);
    showNotif(errorMessage, 'error');
    return false;
  }
  if (saveContext) recordSavingThrow(sessionPayload, saveContext);
  return true;
}

// Le lanceur voit aussitôt ses lignes (en attente), puis tout le monde
// reçoit le sort et ses résultats ensemble, une fois les effets résolus.
// Même nombre de documents, aucune relecture ni écriture de confirmation.
export function createSpellJournal() {
  const entries = [];
  const table = VS.tokens;
  return {
    add(payload) {
      if (table !== VS.tokens) return;
      const item = _prepareTableLog({ ...payload, spellLine:entries.length });
      entries.push(item);
      _vttShowOptimisticCombatLog(item.logRef.id, item.sessionPayload);
    },
    async commit() {
      if (!entries.length) return;
      const logs = entries.splice(0);
      const cast = logs[0].sessionPayload;
      if (cast.undo && cast.statsActionId) {
        if (table !== VS.tokens) delete cast.undo;
        else {
          // Un JS réussi ne change pas forcément la cible. Conserver son
          // identifiant pour relier la sauvegarde, sans rejouer ses jauges.
          const targets = logs.filter(row=>row.sessionPayload.effectOf === cast.statsActionId)
            .map(row=>row.sessionPayload.tokenId);
          cast.undo = _settledUndo(cast.undo, new Set(targets));
          cast.spellResultCount = targets.length;
        }
      }
      try {
        // Au-delà d'un lot (très grande zone), publier l'annonce annulable
        // en dernier. Les scènes normales ne font qu'un seul commit.
        while (logs.length) {
          const chunk = logs.slice(-400);
          const batch = writeBatch(db);
          for (const { logRef, sessionPayload } of chunk) batch.set(logRef,sessionPayload);
          await batch.commit();
          logs.length -= chunk.length;
          for (const { sessionPayload, saveContext } of chunk) {
            if (saveContext) recordSavingThrow(sessionPayload,saveContext);
          }
        }
      } catch (error) {
        console.warn('[vtt] Sort absent du journal',error);
        if (table !== VS.tokens) return;
        for (const item of logs) _vttDiscardOptimisticCombatLog(item.logRef.id);
        showNotif('Le sort a été résolu, mais son résultat n’a pas pu être enregistré dans le journal.', 'error');
      }
    },
  };
}


// Fermer le VTT ou rafraîchir l’onglet ne doit pas « soigner » les
// créatures dont les coups ont quitté les 16/60 derniers messages.
// Enregistrer une fois à la sortie, jamais à chaque jet.
function _retainPublicDamage(state) {
  if (STATE.isAdmin || !STATE.adventure?.id || !STATE.user?.uid) return;
  const scope = _journalKey('pv', false);
  let saved = _lastHpHistory;
  if (!saved) {
    try { saved = JSON.parse(sessionStorage.getItem(HP_HISTORY_KEY)); }
    catch { /* Stockage local bloqué ou données périmées : journal courant seul. */ }
  }
  for (const [id,event] of previousCombatHp(scope, saved)) {
    if (!_hpEventLogs.has(id)) _hpEventLogs.set(id, event);
  }
  const keep = () => {
    if (!state.receivedPublic) return;
    _lastHpHistory = combatHpHistory(scope, _hpEventLogs, _optimisticLogs);
    try { sessionStorage.setItem(HP_HISTORY_KEY, JSON.stringify(_lastHpHistory)); }
    catch { /* La mémoire de la page suffit pour une navigation interne. */ }
  };
  window.addEventListener('pagehide', keep);
  VS.unsubs.push(() => {
    window.removeEventListener('pagehide', keep);
    keep();
  });
}

// Hors combat : un aperçu en direct. Agrandir remplace chaque écoute en
// place une seule fois ; les annulations et réactions restent synchronisées
// même pour les anciennes actions. Aucun aller-retour par filtre ou recherche.
export function _initChatLogSubs() {
  if (_chatWindow) return;
  _chatStuck = true;
  _chatNewBelow = 0;
  const full = !!VS.session?.combat?.active || hasTableCatalog(_journalKey('public')) ||
    (STATE.isAdmin && hasTableCatalog(_journalKey('mj')));
  const state = _chatWindow = { full, stop: [] };
  _retainPublicDamage(state);
  VS.unsubs.push(() => {
    state.stop.splice(0).forEach(unsub => unsub());
    if (_chatWindow === state) _chatWindow = null;
  });
  _watchLogWindow(state);
}

export function _vttChatEarlier() {
  const state = _chatWindow;
  if (!state || state.full) return;
  state.full = true;
  const btn = document.querySelector('#vtt-chat-log .vtt-chat-earlier');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Chargement de l’historique…';
    state.review = true;
  }
  state.stop.splice(0).forEach(unsub => unsub(true));
  _watchLogWindow(state);
}

function _watchLogWindow(state) {
  // Le premier lot (ou l’élargissement de l’historique) reconstitue la
  // jauge. Seules les actions reçues ensuite sont des événements à animer.
  const windowSize = state.full ? _PUBLIC_LOG_LIMIT : _PREVIEW_PUBLIC;
  let synced = false, delivered = false;
  state.stop.push(_watchWhileActive('public',
    query(_logCol(), orderBy('createdAt', 'desc'), limit(windowSize)),
    snap => {
      const fromCache = !!snap.metadata?.fromCache;
      const syncVitals = !synced || fromCache;
      const confirmation = !synced && !fromCache;
      const changed = !delivered || snap.docChanges?.().length !== 0;
      synced = !fromCache;
      if (!changed && !confirmation) return;
      delivered = true;
      if (changed) {
        _logMain = snap.docs.map(d => {
          const message = { ...d.data(), id:d.id };
          if (d.metadata?.hasPendingWrites && !message.createdAt) {
            // Si le réseau tarde, conserver sa place après l'expiration de l'aperçu local.
            message.createdAt = d.data({ serverTimestamps:'estimate' }).createdAt;
            message._optimistic = true;
          }
          return message;
        });
        // Un snapshot local peut livrer createdAt=null tant que le Timestamp
        // serveur n'est pas résolu. L'entrée optimiste reste visible jusque-là.
        _logMain.forEach(message => {
          if (!message._optimistic && message.createdAt?.toMillis?.() != null) _clearOptimisticLog(message.id);
        });
      }
      // Le cache peut ne contenir qu'une partie des dégâts. Montrer le
      // journal tout de suite, mais attendre la confirmation des jauges,
      // même si elle ne change que les métadonnées. Hors ligne, conserver
      // les estimations disponibles sans déduire de suppressions du cache.
      if (!STATE.isAdmin && (!fromCache || navigator.onLine === false)) {
        if (!fromCache) state.receivedPublic = true;
        const removed = !fromCache && reconcileCombatHpWindow(_hpEventLogs, _logMain, windowSize, _optimisticLogs);
        _rememberCombatHpLogs(_logMain.map(message =>
          (message._optimistic || message.createdAt?.toMillis?.() == null) && _optimisticLogs.has(message.id)
            ? _optimisticLogs.get(message.id) : message), syncVitals || removed, true);
      }
      if (changed) _rebuildChatLog();
      state.publicReady = true;
    },
    e => {
      // Une reprise peut confirmer une fenêtre désormais vide. Le premier
      // résultat du nouveau flux remplace aussi les anciens messages en cache.
      synced = delivered = false;
      _vttRefreshCombatHpEstimates(true, true);
      console.error('[vtt] chat listener:', e);
      const el = document.getElementById('vtt-chat-log');
      if (el && !_chatMsgs.length) el.textContent = e?.code === 'permission-denied'
        ? 'Accès au journal refusé.' : 'Journal momentanément indisponible.';
    }
  ));
  if (STATE.isAdmin) {
    state.stop.push(_watchWhileActive('mj',
      query(_logGmCol(), orderBy('createdAt', 'desc'), limit(state.full ? _GM_LOG_LIMIT : _PREVIEW_GM)),
      snap => { _logGm = snap.docs.map(d => ({ id: d.id, ...d.data() })); _rebuildChatLog(); state.privateReady = true; },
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

export function refreshNotebookRolls() {
  if (!STATE.isAdmin) paintObservedRolls(_logMain);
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
    .sort((a, b) => (a.createdAt?.toMillis?.() ?? 0) - (b.createdAt?.toMillis?.() ?? 0)
      || (a.spellLine || 0) - (b.spellLine || 0))
    .slice(-_RENDERED_LOG_LIMIT);
  _renderChatLog(msgs);
  if (document.querySelector('#vtt-inspector [data-view="tour"]')) _renderInspectorSoon();
  refreshNotebookRolls();
}

export function _renderChatLog(msgs) {
  try { return _renderChatLogImpl(msgs); }
  catch (e) { _vttPanelError('Chat', e, 'vtt-chat-log'); }
}
// Dernier jet animé : pour n'animer QUE la nouvelle entrée à son arrivée
// (le log se re-rend en entier → on évite de tout faire rejouer).
let _chatLastNewestId = null;
// Rapproche les cartes par identifiant, pas par rang : un décalage de la
// fenêtre des 80 messages ne remonte pas toutes les images ni les calculs.
function _patchChatEntries(log, entries) {
  const keys = new Set(entries.map(entry => entry.key));
  const existing = new Map();
  for (const node of Array.from(log.children)) {
    if (keys.has(node._vttEntry?.key)) existing.set(node._vttEntry.key, node);
    else node.remove();
  }
  const template = document.createElement('template');
  let cursor = log.firstElementChild;
  for (const entry of entries) {
    let node = existing.get(entry.key);
    if (!node || node._vttEntry.html !== entry.html) {
      template.innerHTML = entry.html;
      const next = template.content.firstElementChild;
      if (!next) continue;
      if (node?.querySelector('.vtt-log-toggle.is-open')) _setLogDetail(next, true);
      next._vttEntry = entry;
      if (node && node === cursor) cursor = node.nextElementSibling;
      node?.remove();
      node = next;
    }
    if (cursor === node) cursor = cursor.nextElementSibling;
    else log.insertBefore(node, cursor);
  }
}

function _setLogDetail(card, open) {
  const btn = card.querySelector('.vtt-log-toggle');
  const panel = card.querySelector('.vtt-log-detail');
  if (!btn || !panel) return;
  panel.classList.toggle('is-open',open);
  btn.classList.toggle('is-open',open);
  btn.setAttribute('aria-expanded',String(open));
  const copy = open ? 'Masquer le calcul' : 'Voir le calcul';
  if (btn.classList.contains('vtt-result-toggle')) {
    btn.title = copy;
    btn.setAttribute('aria-label', `Résultat ${btn.querySelector('b').textContent} · ${copy}`);
  } else btn.innerHTML = `${copy} <span aria-hidden="true">${open ? '⌃' : '⌄'}</span>`;
}

export function _renderChatLogImpl(msgs) {
  const el = document.getElementById('vtt-chat-log'); if (!el) return;
  const myUid = STATE.user?.uid;
  // Défense en profondeur : les jets cachés ne parviennent déjà plus aux joueurs
  // (collection vttLogGm non abonnée + règles), ce filtre reste un garde-fou UI.
  if (!STATE.isAdmin) msgs = msgs.filter(m => !m.gmOnly);
  const removed = removedCharacterRefs(VS.session?.removedCharacters);
  if (removed.characters.size) msgs = msgs.map(msg => redactRemovedCharacterFromLog(msg, removed));
  const lastIds = new Set(_chatMsgs.map(message => message.id));
  const hasAttempt = m => !!m.challengeAttempt;
  const refreshChallenge = msgs.some(hasAttempt) || _chatMsgs.some(hasAttempt);
  _chatMsgs = msgs;
  if (refreshChallenge) document.dispatchEvent(new Event('vtt-challenge-rolls'));
  _runeRefreshSoon();
  const allMsgs = msgs;
  const categoryOf = type => _CHAT_TYPES.combat.has(type) ? 'combat'
    : _CHAT_TYPES.rolls.has(type) ? 'rolls'
      : _CHAT_TYPES.messages.has(type) ? 'messages' : null;
  // N'indexer que les libellés publics, après filtrage MJ et anonymisation.
  const queryText = foldText(document.getElementById('vtt-chat-query')?.value || '').trim();
  const filtered = !queryText ? allMsgs : allMsgs.filter(m => foldText([
    m.authorName, m.attackerName, m.defenderName, m.characterName, m.charName, m.tokenName,
    m.optLabel, m.sortLabel, m.rollSkill, m.rollStat, m.rollFormula, m.formula, m.recipeName, m.text,
    m.casterName, m.targetName, m.castEffect, m.enchantResult, m.statLabel, rollDistinction(m)?.label,
    VS.damageTypes?.find(t => t.id === (m.enchantedElement || m.enchantElement || m.damageTypeId))?.label,
  ].filter(Boolean).join(' ')).includes(queryText));
  const counts = filtered.reduce((acc, message) => {
    acc.all += 1;
    if (isMyTableRoll(message, myUid)) acc.mine += 1;
    const category = categoryOf(message.type);
    if (category) acc[category] += 1;
    return acc;
  }, { all:0, mine:0, combat:0, rolls:0, messages:0 });
  const filterEl = document.getElementById('vtt-chat-filters');
  const filters = [
    ['all', 'Tout'], ['mine', 'Mes jets'], ['combat', 'Combat'], ['rolls', 'Jets'], ['messages', 'Messages'],
  ].map(([key, label]) => `<button type="button" class="vtt-chat-filter${_chatFilter === key ? ' active' : ''}" title="${label} · ${counts[key]}" aria-pressed="${_chatFilter === key}" data-vtt-fn="_vttChatFilter" data-vtt-args="${key}">${label}<b>${counts[key]}</b></button>`).join('');
  if (filterEl && filterEl._vttFilters !== filters) {
    const focused = filterEl.contains(document.activeElement) && document.activeElement?.dataset.vttArgs;
    filterEl.innerHTML = filters;
    filterEl._vttFilters = filters;
    if (focused) filterEl.querySelector(`[data-vtt-args="${focused}"]`)?.focus({ preventScroll:true });
  }
  const visibleMsgs = _chatFilter === 'all' ? filtered : filtered.filter(message =>
    _chatFilter === 'mine' ? isMyTableRoll(message, myUid) : categoryOf(message.type) === _chatFilter);
  const reviewing = _chatWindow?.review;
  const wasAtBottom = !reviewing && (_chatStuck || el.scrollHeight - el.scrollTop - el.clientHeight < 34);
  if (reviewing) _chatWindow.review = false;
  const previousScrollTop = el.scrollTop;
  const anchor = !wasAtBottom && Array.from(el.children).find(node =>
    !node.classList.contains('vtt-chat-earlier') && node.offsetTop + node.offsetHeight > previousScrollTop);
  const oldY = anchor?.offsetTop;
  if (!el.dataset.stickyBound) {
    el.dataset.stickyBound = '1';
    el.addEventListener('click', event => {
      const btn = event.target.closest('.vtt-log-toggle');
      if (!btn) return;
      const card = btn.closest('.vtt-log');
      const open = !btn.classList.contains('is-open');
      _setLogDetail(card, open);
      if (open) {
        _chatStuck = el.scrollHeight - el.scrollTop - el.clientHeight < 34;
        _updateNewButton();
        const bounds = el.getBoundingClientRect();
        const rect = card.getBoundingClientRect();
        const missing = Math.min(rect.bottom - bounds.bottom + 5, rect.top - bounds.top);
        if (missing > 0) el.scrollBy({ top:missing, behavior:'instant' });
      }
    });
    el.addEventListener('scroll', () => {
      _chatStuck = el.scrollHeight - el.scrollTop - el.clientHeight < 34;
      if (_chatStuck) _chatNewBelow = 0;
      _updateNewButton();
    }, { passive:true });
  }

  const shields = _availableShields(allMsgs);
  const reactions = _reactionShortcuts(allMsgs);

  // L'état annulé est commun à toute la table, la commande reste réservée au MJ.
  const _undoBtn = m => {
    if (m.actionUndone) return '<span class="vtt-log-undone">Action annulée par le MJ</span>';
    if (!STATE.isAdmin || !m.undo) return '';
    if (m.shieldCancelled) return '<span class="vtt-log-undone">Attaque déjà annulée par un bouclier</span>';
    if (m._optimistic) return '<span class="vtt-log-pending" role="status" title="Annulation disponible après confirmation de l’enregistrement">Envoi…</span>';
    return `<button type="button" class="vtt-log-undo-btn" data-vtt-fn="_vttUndoAction" data-vtt-args="${_esc(m.id)}"
      aria-label="Annuler l’action : ${_esc(m.optLabel || m.sortLabel || 'ce jet')}" title="Annuler l’action et rétablir les valeurs précédentes">
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7.5 3.5-4.5 4 4.5 4M3 7.5h8.5a4.5 4.5 0 0 1 0 9H8"/></svg>
      Annuler</button>`;
  };

  const _undoFooter = m => {
    const undo = _undoBtn(m);
    return undo ? `<div class="vtt-log-footer"><span class="vtt-log-footer-spacer"></span>${undo}</div>` : '';
  };

  // ═══════════════════════════════════════════════════════════════════
  // HELPERS — composants réutilisables pour tous les types de log
  // ═══════════════════════════════════════════════════════════════════
  const sub = t => `<small>${_esc(t || '')}</small>`;

  const _portrait = (url, name) => url
    ? `<img class="vtt-log-portrait-lg" src="${_esc(url)}" alt="" data-img-err="hide">`
    : `<span class="vtt-log-portrait-lg" aria-hidden="true">${_esc((name||'?')[0].toUpperCase())}</span>`;
  const _actor = (image, name, args) => {
    const who = _esc(name || '?');
    const label = `${_portrait(image, name)}<span class="vtt-log-name">${who}</span>`;
    return args ? `<button type="button" class="vtt-log-actor" data-vtt-fn="_vttOpenSource" data-vtt-args="${_esc(args)}" title="Ouvrir la fiche de ${who}">${label}</button>`
      : `<span class="vtt-log-actor" title="${who}">${label}</span>`;
  };
  const _mark = m => {
    const sign = rollDistinction(m);
    if (!sign) return '';
    const path = sign.tone === 'crit'
      ? '<path d="M12 1l2.8 7.7L23 12l-8.2 2.8L12 23l-2.8-8.2L1 12l8.2-3.3Z" fill="currentColor"/><path d="M18 3l.8 2.2L21 6l-2.2.8L18 9l-.8-2.2L15 6l2.2-.8Z" fill="currentColor"/>'
      : '<path d="m12 2 10 18H2Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M12 9v4m0 3v.2" stroke="currentColor" stroke-linecap="round" stroke-width="2.4"/>';
    return `<div class="vtt-distinction is-${sign.tone}">
      <svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>
      <strong>${sign.label}</strong>${sign.natural ? `<span>${sign.natural} naturel</span>` : ''}
    </div>`;
  };
  const _die = (value, caption) => {
    const digits = String(value ?? '—');
    return `<span class="vtt-log-die${digits.length > 3 ? ' is-wide' : ''}">
      <svg viewBox="0 0 60 64" aria-hidden="true" fill="none" stroke="currentColor" stroke-linejoin="round">
        <path d="M30 2 55 16v31L30 62 5 47V16Z" stroke-width="1.8"/>
        <path d="M30 2 13 22l1 20 16 20 16-20 1-20ZM5 16l8 6h34l8-6M5 47l9-5h32l9 5"/>
      </svg><b>${_esc(digits)}</b><small>${caption}</small></span>`;
  };
  const _entry = (result, head, content, caption = 'Total', side = '') => `${head.byline}
    <div class="vtt-ledger">${_die(result, caption)}
      <div class="vtt-ledger-copy">${head.action}${content}</div>${side}
    </div>`;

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
    ? `<button type="button" class="vtt-log-source-btn" data-vtt-fn="_vttOpenSource" data-vtt-args="${_esc(args)}" title="${_esc(title)}">↗</button>`
    : '';

  const _header = (m, { srcImg, srcName, tgtImg, tgtName, label, badges = '', ts = '', sourceArgs = '', targetArgs = '' }) => {
    const onSelf = m.type !== 'attack-multi' && m.sourceTokenId && m.sourceTokenId === (m.defenderTokenId || m.tokenId);
    const target = !tgtName ? '' : onSelf ? '<span class="vtt-log-self">sur soi</span>'
      : `<span class="vtt-log-to"><span class="vtt-log-arrow" aria-label="vers">→</span>${m.type === 'attack-multi'
        ? `<span class="vtt-log-name">${_esc(tgtName)}</span>` : _actor(tgtImg,tgtName,targetArgs)}</span>`;
    const cancelled = m.actionUndone && m.effectOf
      ? '<span class="vtt-log-undone" title="Action annulée par le MJ">Annulé</span>' : '';
    return {
      byline: `${_mark(m)}<div class="vtt-log-head">
        <div class="vtt-log-people">${_actor(srcImg,srcName,sourceArgs)}${target}</div>
        <span class="vtt-log-meta">${cancelled}${ts}</span>
      </div>`,
      action: `${label ? `<div class="vtt-log-label">${_esc(label)}</div>` : ''}
        ${badges ? `<div class="vtt-log-action-row">${badges}</div>` : ''}`,
    };
  };


  // Timestamp HH:MM
  const _ts = m => {
    const ms = m.createdAt?.toMillis?.();
    return ms ? `<span class="vtt-log-time">${formatClock(ms)}</span>` : '';
  };

  // Bouton de toggle détail (avec écouteur attaché plus bas)
  const _toggle = (id) => `<button type="button" class="vtt-log-toggle" aria-expanded="false" aria-controls="${id}" data-detail="${id}">Voir le calcul <span aria-hidden="true">⌄</span></button>`;

  const _num = (v, fallback = 0) => Number.isFinite(Number(v)) ? Number(v) : fallback;
  const _diceTotal = (det, fallback = null) => {
    if (det?.total != null) return _num(det.total, 0);
    if (Array.isArray(det?.rolls)) return det.rolls.reduce((a, b) => a + _num(b, 0), 0) + _num(det.mod, 0);
    return fallback == null ? null : _num(fallback, 0);
  };
  const _rollChips = (rolls, kept = null) => {
    if (!Array.isArray(rolls) || !rolls.length) return '';
    const retained = kept == null ? -1 : rolls.findIndex(value => Number(value) === Number(kept));
    return `<span class="vtt-log-dice-rolls">${rolls.map((r, idx) => {
      const isDropped = retained >= 0 && rolls.length > 1 && idx !== retained;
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
  const _row = (label, val, { isFinal = false, muted = false } = {}) => `
    <div class="vtt-log-detail-row${isFinal ? ' is-final' : ''}">
      <span class="vtt-log-detail-label${muted ? ' is-muted' : ''}"><span class="vtt-log-detail-main">${label}</span></span>
      <span class="vtt-log-detail-val">${val}</span>
    </div>`;
  const _group = label => `<h5 class="vtt-log-detail-title">${_esc(label)}</h5>`;
  const _plus = (label, amount) => Number(amount)
    ? _row(_esc(label), `<strong>${_signed(Number(amount))}</strong>`) : '';
  const _modeRows = m => {
    const sources = [
      ['Choix du joueur', m.rollModeRequested],
      ['Armure', m.rollArmorMode],
      ['États', m.rollConditionMode],
      ['Expertise', m.rollSkillLevel === 'expert' ? 'advantage' : ''],
    ].filter(([, mode]) => mode === 'advantage' || mode === 'disadvantage');
    if (!sources.length) return '';
    return sources.map(([reason, mode]) => _row(reason, checkModeLabel(mode), { muted:true })).join('')
      + (sources.length > 1 ? _row('Mode appliqué', checkModeLabel(m.rollMode)) : '');
  };
  const _naturalRow = (raw, rolls) => _row(`Dé naturel ${_d20(raw, rolls)}`, `<strong>${_esc(raw ?? '—')}</strong>`);
  // Le résultat est la commande de détail. Pas d'action de jeu au clic.
  const _explained = (id, value, head, content, rows, title, caption = 'Total') => `${head.byline}
    <button type="button" class="vtt-ledger vtt-log-toggle vtt-result-toggle" aria-expanded="false" aria-controls="d${id}"
      aria-label="Résultat ${_esc(String(value ?? '?'))} · Voir le calcul" title="Voir le calcul">
      ${_die(value,caption)}
      <span class="vtt-ledger-copy">${head.action}${content}</span>
      <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M4 6l4 4 4-4" stroke="currentColor" fill="none" stroke-width="1.6"/></svg>
    </button>
    <div class="vtt-log-detail" id="d${id}">${_group(title)}${rows}
      ${_row('Résultat', `<strong>${_esc(String(value ?? '?'))}</strong>`, { isFinal:true })}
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
  const _costBadge = message => actionCosts(message, _techniques(message)).map(([costResource, amount]) => {
    const res = spellCostRes({ costResource });
    if (res.id !== costResource) return '';
    return `<span class="vtt-log-badge vtt-log-badge--${res.id}" title="Coût · ${_esc(res.full)}">−${amount} ${res.id === 'garde' ? res.full : res.label}</span>`;
  }).join('');
  const _techniqueBadges = message => _techniques(message).map(technique =>
    `<span class="vtt-log-badge vtt-technique-label${technique.triggered === false ? ' is-inactive' : ''}" title="${technique.triggered === false ? 'Déclencheur non rempli' : 'Technique déclenchée'}">${_esc(technique.label)}</span>`
  ).join('');
  const _healEnchantment = m => m.isHeal && m.enchantResult
    ? `<div class="vtt-log-body vtt-log-technique-effect"><span class="vtt-log-result-sub"><strong>Enchantement</strong> · ${_esc(m.enchantResult)}</span></div>` : '';
  const _techniqueEffects = message =>
    _techniques(message).filter(technique => technique.triggered !== false && technique.onHitEffect).map(technique =>
      `<div class="vtt-log-body vtt-log-technique-effect"><span class="vtt-log-icon">${_esc(technique.icon || '🎯')}</span><span class="vtt-log-result-sub"><strong>${_esc(technique.label)}</strong> · ${_esc(technique.onHitEffect)}</span></div>`
    ).join('');

  // Estimation CA visible par le joueur (pas spoil pour les non-MJ)
  //  • MJ : voit la vraie CA enregistrée dans le log
  //  • Joueur : voit son estimation (track.caEstimee du bestiaire) ; sinon "?"
  //  • Pour un PJ allié : on montre la CA réelle (les joueurs connaissent leurs alliés)
  _chatArmorEstimates.clear();
  const _viewCA = (target, realCA, message = target) => {
    if (STATE.isAdmin) return realCA ?? '?';
    const token = _chatTargetToken(target, target.defenderTokenId || target.tokenId);
    if ((target.characterId || token?.characterId) && token?.type !== 'enemy') return realCA ?? '?';
    const beastId = target.beastId || token?.beastId;
    if (!beastId) return '?';
    const estimate = VS.bstTracker?.[beastId]?.caEstimee ?? null;
    _chatArmorEstimates.set(beastId, estimate);
    const ownTechniques = _techniques(target);
    return estimatedAttackDefense(estimate, target,
      ownTechniques.length ? ownTechniques : _techniques(message), target.typeArmorPen ?? message.typeArmorPen);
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
    ? `<span class="vtt-log-badge vtt-log-badge--adv" title="Avantage">Avantage</span>`
    : mode === 'dis'
      ? `<span class="vtt-log-badge vtt-log-badge--dis" title="Désavantage">Désavantage</span>`
      : '';
  const _simulatedBadge = (m) => m?.simulated
    ? `<span class="vtt-log-badge vtt-log-badge--simulated" title="Valeurs naturelles choisies par le MJ pour un test public">SIMULÉ MJ</span>`
    : '';

  const _elementTag = m => {
    const id = m.enchantedElement || m.enchantElement || m.damageTypeId;
    const type = VS.damageTypes?.find(t => t.id === id);
    if (!type || m.isHeal || (m.type === 'cast' && (!type.isMagic || m.castIsFumble))) return '';
    const prefix = m.type === 'cast' ? 'Attaques : ' : m.enchantedElement ? 'Enchanté · ' : '';
    return `<span class="vtt-element" style="--elem:${_esc(type.color || 'var(--text-soft)')}">${prefix}${_esc(type.label || type.id)}</span>`;
  };

  // ═══════════════════════════════════════════════════════════════════
  // RENDERS — un par type de message, tous au même format
  // ═══════════════════════════════════════════════════════════════════

  /** Attaque single-target (offensive ET heal) */
  function sourceImpact(m) {
    if (!m.sourceEffects || m.actionUndone) return '';
    const token = VS.tokens?.[m.sourceTokenId]?.data;
    const exact = combatTargetResourceVisibility({
      isAdmin:STATE.isAdmin, token, canControl:!!token && _canControlToken(token),
      target:{characterId:m.sourceCharacterId,beastId:m.sourceBeastId},
    }) === 'exact';
    const { drain, riposte } = m.sourceEffects;
    const bits = [];
    if (drain?.amount > 0) bits.push(`<span class="is-heal">Drain · ${exact
      ? (drain.applied ? `+${_esc(drain.applied)} PV` : 'PV au maximum')
      : `jusqu’à ${_esc(drain.amount)} PV`}</span>`);
    if (riposte?.amount > 0) bits.push(`<span>Riposte · −${_esc(exact ? riposte.applied : riposte.amount)} PV</span>`);
    return bits.length ? `<div class="vtt-impact-caster">Sur ${_esc(m.attackerName || 'le lanceur')} ${bits.join('')}</div>` : '';
  }

  const renderAttack = (m, i, ts) => {
    const isHeal = !!m.isHeal;
    const isCrit = !!m.isCrit, isFumble = !!m.isFumble;
    const isHalf = !!m.halfDmg && m.missEffect !== 'full', isHit = !!m.hit;
    let theme = 'miss';
    if (isHeal) theme = isFumble ? 'fumble' : 'heal';
    else if (isCrit) theme = 'crit';
    else if (isFumble) theme = 'fumble';
    else if (isHit)  theme = 'hit';
    else if (m.halfDmg) theme = 'half';

    const interaction = !isHeal && Object.hasOwn(DAMAGE_INTERACTIONS,m.interaction) && DAMAGE_INTERACTIONS[m.interaction];
    const interactionBadge = interaction
      ? `<span class="vtt-log-badge vtt-relation" title="${_esc(interaction.shortLabel)}">${_esc(m.interaction)}${['Faiblesse','Résistance'].includes(m.interaction) ? ' ' + interaction.short : ''}</span>` : '';
    const badges = [
      _simulatedBadge(m),
      _advBadge(m.advMode),
      _elementTag(m),
      _techniqueBadges(m),
      _costBadge(m),
      interactionBadge,
      m.dmgReduction > 0 ? `<span class="vtt-log-badge vtt-log-badge--armor">🛡 −${m.dmgReduction}</span>` : '',
    ].join('');

    const defenderImage = _chatTargetPortrait(m, m.defenderTokenId || m.tokenId);
    const head = _header(m, {
      srcImg: _sourceImage(m), srcName: m.attackerName || m.authorName || '?',
      tgtImg: defenderImage, tgtName: m.defenderName,
      label:m.optLabel, badges, ts,
      sourceArgs: _sourceArgs(m, m.isHeal ? 'sorts' : 'combat'),
      targetArgs: _targetArgs(m, 'combat'),
    });

    // Le total de toucher, le dé naturel et les PV ont chacun leur place.
    let bodyHtml, result, side = '';
    if (isHeal) {
      const amount = Math.max(0, Number(m.dmgTotal) || 0);
      const natural = _naturalD20(m.hitD20);
      result = isFumble ? '—' : `+${amount}`;
      bodyHtml = `<div class="vtt-log-resolution"><div class="vtt-log-verdict">
        <strong>${isFumble ? 'Soin manqué' : m.isMana ? 'Mana restauré' : 'Soin'}</strong>
        ${natural}</div></div>`;
    } else {
      const shownCA = _viewCA(m, m.targetCA);
      const verdict = m.shieldCancelled ? 'Bloqué' : isHit || isCrit ? 'Touché' : isHalf ? 'Effet partiel' : m.halfDmg ? 'Raté · effet complet' : 'Raté';
      const hasEffect = !m.shieldCancelled && !isFumble && (isHit || m.halfDmg || isCrit);
      const targetToken = _chatTargetToken(m, m.defenderTokenId || m.tokenId);
      const context = {
        isAdmin: STATE.isAdmin, target:m, token:targetToken,
        canControl: !!targetToken && _canControlToken(targetToken),
      };
      const visibleDamage = visibleCombatDamage(context);
      const ko = combatTargetResourceVisibility(context) === 'exact' && m.newHp === 0;
      const healing = visibleDamage < 0 || m.interaction === 'Absorption';
      const dmgVal = healing ? `+${Math.abs(visibleDamage)}` : visibleDamage;
      const damageLabel = healing ? 'PV rendus' : m.interaction === 'Immunité' ? 'Immunisé'
        : ko ? 'Dégâts · K.O.' : isHalf ? '½ dégâts' : 'Dégâts';
      result = m.autoHit ? '✓' : m.hitTotal;
      side = `<div class="vtt-log-damage${hasEffect ? '' : ' is-none'}${healing ? ' is-heal' : ''}">
        <b>${hasEffect ? _esc(dmgVal) : '—'}</b><small>${hasEffect ? damageLabel : 'Dégâts'}</small>
      </div>`;
      bodyHtml = `<div class="vtt-log-resolution">
          <div class="vtt-log-verdict"><strong>${verdict}</strong>
            ${m.autoHit ? '<span>Automatique</span>' : shownCA === '?' ? '' : `<span>CA ${_esc(shownCA)}</span>`}
          </div>
          ${!m.autoHit && m.hitD20 != null ? _d20(m.hitD20,m.hitD20rolls) : ''}
        </div>`;
    }
    const caption = isHeal ? (m.isMana ? 'PM' : 'PV') : 'Toucher';

    // Panneau détail
    const detail = buildAttackDetail(m, isHeal);

    const offer = shields.get(m.id);
    let shieldHtml = '';
    if (m.shieldCancelled && !m.actionUndone) {
      const restored = Number.isFinite(m.shieldRestored) ? m.shieldRestored : shieldLoss(m);
      shieldHtml = `<div class="vtt-log-shield-done"><span>${_esc(m.shieldSpell || 'Bouclier réactif')}</span><b>+${restored} PV</b></div>`;
    } else if (offer) {
      shieldHtml = `<button type="button" class="vtt-log-shield-btn" data-vtt-fn="_vttShieldCancelAttack" data-vtt-args="${_esc(m.id)}"
        title="Réagir avec ${_esc(offer.name)} · ${_esc(offer.price)}">
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M10 2 3 5v4c0 4 3 7 7 9 4-2 7-5 7-9V5z"/></svg>
        <span>${_esc(offer.name)}</span><b>+${offer.hp} PV</b><small>${_esc(offer.price)}</small></button>`;
    }
    return `<div class="vtt-log vtt-log--${theme} vtt-log--attack-card">
      ${_entry(result, head, bodyHtml, caption, side)}
      ${isHeal ? _healEnchantment(m) : isHit ? _techniqueEffects(m) : ''}
      ${sourceImpact(m)}
      ${shieldHtml}
      ${reactions.has(m.id) ? `<button type="button" class="vtt-log-reactions" data-vtt-fn="_vttOpenReactions"
        data-vtt-args="${_esc(m.id)}" title="Choisir une réaction, sans annuler les dégâts reçus">Réactions de ${_esc(reactions.get(m.id))} →</button>` : ''}
      <div class="vtt-log-footer">
        ${_toggle(`d${i}`)}
        <span class="vtt-log-footer-spacer"></span>
        ${_undoBtn(m)}
      </div>
      <div class="vtt-log-detail" id="d${i}">${detail}</div>
    </div>`;
  };

  /** Détail d'une attaque : toucher détaillé + dégâts détaillés (chaque dé visible) */
  const buildAttackDetail = (m, isHeal) => {
    const rows = [_group(isHeal ? 'Jet de soin' : 'Toucher')];
    const isMana = isHeal && m.isMana;               // régénération de PM (même moteur que le soin)
    const healIco = isMana ? '💙' : '💚';
    const healTotalLbl = isMana ? 'PM régénérés' : 'Soin total';
    // ── TOUCHER ──
    if (m.autoHit) {
      rows.push(_row('Réussite automatique','Aucun jet de toucher',{ op:'✓' }));
    } else {
      rows.push(_naturalRow(m.hitD20, m.hitD20rolls));
      const stat = m.hitToucherStatLabel ? _num(m.hitToucherMod) : 0;
      const base = _num(m.hitBase) - stat - _num(m.hitToucherSetBonus);
      if (!isHeal && m.hitBase != null) rows.push(_plus('Base', base));
      rows.push(_plus(m.hitToucherStatLabel, stat), _plus('Ensemble', m.hitToucherSetBonus),
        _plus('Enchantement', m.hitTouchBuff), _plus('Technique', m.techniqueAttackModifier),
        _plus('Ajustement', m.hitBonus));
      for (const r of m.extraHitRolls || []) rows.push(_plus('Dé supplémentaire', m.bonusHitDice < 0 ? -r : r));
      if (m.typeArmorPen) rows.push(_row('Pénétration de l’élément', _esc(m.typeArmorPen) + ' %'));
      const check = isHeal ? 'Échec sur 1 naturel' : m.targets ? 'Jet commun' : `Contre CA ${_esc(_viewCA(m,m.targetCA))}`;
      rows.push(_row(check, `<strong>${_esc(m.hitTotal ?? m.hitD20 ?? '—')}</strong>`, { isFinal:true }));
    }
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
      rows.push(_group(isHeal ? healTotalLbl : 'Dégâts'));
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
        rows.push(_row('Règle critique', _esc(m.critFormula), { muted:true }));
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
      if (m.typeDmgBonus) rows.push(_plus(VS.damageTypes?.find(t => t.id === m.damageTypeId)?.label || 'Élément', m.typeDmgBonus));
      if (m.dmgBonus) rows.push(_row(`Bonus contextuel`, `<strong>${_signed(m.dmgBonus)}</strong>`, { op: '＋', muted: true }));
      if (m.dmgBonusDice) rows.push(_row(`Dés ajoutés à la formule`, `<strong>${_signed(m.dmgBonusDice)}</strong>`, { op: '🎲', muted: true }));

      // Les dés supplémentaires et Affaibli s'appliquent aux coups réussis,
      // pas à la fraction des dégâts conservée sur un échec.
      const struck = m.targets ? m.targets.some(t => t.hit && !t.techniqueSplash) : m.hit;
      if (struck && m.buffDmgDetail) {
        const bd = m.buffDmgDetail;
        const expr = bd.sides === 0 && !bd.rolls?.length ? 'bonus fixe' : _dice(bd, bd.formula || bd.total);
        rows.push(_row(`${_esc(bd.sortLabel || 'Enchantement')} ${expr}`, `<strong>+${bd.total}</strong>`, { op: '✨' }));
      } else if (struck && m.buffDmgBonus) {
        rows.push(_row(`Enchantement`, `<strong>+${m.buffDmgBonus}</strong>`, { op: '✨' }));
      }
      // Affaibli (état de l'attaquant) : malus retiré du coup réussi.
      if (struck && m.weakenDetail) {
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
          rows.push(_row(`${_esc(technique.label)} · ${shape}`, `<strong>${plural(technique.blastRadius, 'case')}</strong>`, { op: '💥', muted: true }));
        }
        if (technique.criticalMode === 'double' && m.isCrit) rows.push(_row(`${_esc(technique.label)} · critique`, `<strong>×2</strong>`, { op: '💥', muted: true }));
        if (technique.resourceType !== 'none' && technique.resourceCost > 0) rows.push(_row(`${_esc(technique.label)} · coût`, `<strong>−${technique.resourceCost} ${_esc(String(technique.resourceType).toUpperCase())}</strong>`, { op: '◇', muted: true }));
      }

      const breakdowns = Array.isArray(m.damageBreakdown) ? m.damageBreakdown
        : Array.isArray(m.targets) ? m.targets.flatMap(target => (target.damageBreakdown || []).map(piece => ({ ...piece, targetName: target.name }))) : [];
      for (const piece of breakdowns) {
        if (!m.targets && breakdowns.length === 1 && piece.source === 'attack') continue;
        const suffix = piece.targetName ? ` ${sub(piece.targetName)}` : '';
        const transition = piece.amount !== piece.resolved ? `${piece.amount} → ${piece.resolved}` : String(piece.resolved);
        const element = VS.damageTypes?.find(t => t.id === piece.damageTypeId);
        const nature = element ? ` · ${_esc(element.label)}` : '';
        rows.push(_row(`${_esc(piece.label || 'Dégâts')}${nature}${suffix}${piece.interaction ? ` ${sub(piece.interaction)}` : ''}`, `<strong>${_esc(transition)}</strong>`, { muted:true }));
      }

      const effectRows = Array.isArray(m.techniqueEffects) ? m.techniqueEffects
        : Array.isArray(m.targets) ? m.targets.flatMap(target => (target.techniqueEffects || []).map(effect => ({ ...effect, targetName: target.name }))) : [];
      for (const effect of effectRows) {
        const suffix = effect.targetName ? ` ${sub(effect.targetName)}` : '';
        if (effect.type === 'condition') {
          const status = effect.immune ? 'Immunisé' : effect.applied ? 'Appliqué' : 'Résisté';
          rows.push(_row(`${_esc(effect.icon || '✨')} ${_esc(effect.label)}${suffix}`, `<strong>${status}</strong>`, { op: effect.applied ? '✓' : '🛡', muted: !effect.applied }));
        } else if (effect.type === 'movement') {
          rows.push(_row(`${_esc(effect.icon || '💨')} ${_esc(effect.label)}${suffix}`, `<strong>${effect.distance ? plural(effect.distance, 'case') : 'Bloqué'}</strong>`, { op: '↔', muted: true }));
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
            const type = d.damageTypeId && VS.damageTypes?.find(t => t.id === d.damageTypeId)?.label;
            const nature = type ? ` · ${_esc(type)}` : '';
            targetCondRows.push(_row(`${_esc(d.icon || '🛡')} ${_esc(d.label || 'Réduction')}${suffix} <small>${d.pct || 0}%${nature} · ${d.before} → ${d.after}</small>`, `<strong>−${d.total}</strong>`, { op: '🛡' }));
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

      // dmgPre est le sous-total historique avant le détail par type.
      // Ne pas réappliquer les règles du jour à un jet du journal.
      const reduced = m.dmgReduction > 0;
      const afterType = breakdowns.length
        ? breakdowns.reduce((sum, p) => sum + _num(p.resolved), 0)
        : _num(m.dmgTotal) + _num(m.dmgReduction);
      const adjusted = !m.targets && !isHeal && afterType !== finalEffectValue && m.dmgTotal != null;
      const label = isHeal ? healTotalLbl : m.targets ? 'Dégâts de base'
        : m.halfDmg ? (m.missEffect === 'full' ? 'Effet complet sur échec' : 'Après demi-dégâts')
        : adjusted || reduced ? 'Sous-total' : 'Dégâts';
      if (adjusted || reduced) rows.push(_group('Effet sur la cible'));
      rows.push(_row(label, `<strong>${_esc(finalEffectValue ?? '—')}</strong>`, { isFinal:!adjusted && !reduced }));
      if (adjusted) {
        const amount = afterType < 0 ? `+${-afterType} PV` : afterType;
        const summary = breakdowns.length > 1 ? 'Après interactions' : m.interaction || 'Après défense';
        rows.push(_row(_esc(summary), `<strong>${_esc(amount)}</strong>`, { isFinal:!reduced }));
      }
      if (reduced) {
        rows.push(_row(`${_esc(m.dmgReductionLabel || 'Réduction')} −${_num(m.dmgReduction)}`, `<strong>${_esc(m.dmgTotal)}</strong>`, { isFinal:true }));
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
      _elementTag(m),
      _costBadge(m),
    ].join('');

    const head = _header(m, {
      srcImg: _sourceImage(m), srcName: m.attackerName || m.authorName || '?',
      tgtName: plural((m.targets || []).length, 'cible'),
      label:   m.optLabel, badges, ts, sourceArgs: _sourceArgs(m, m.isHeal ? 'sorts' : 'combat'),
    });

    // Le soin affiche le montant produit ; l'offensif conserve le jet commun.
    const hasSplash = !!m.targets?.some(r => r.techniqueSplash);
    const healTotal = m.healTotal ?? m.targets?.[0]?.dmgTotal ?? 0;
    const natural = _naturalD20(m.hitD20);
    const result = isHeal ? (isFumble ? '—' : `+${healTotal}`) : m.autoHit ? '✓' : m.hitTotal;
    const caption = isHeal ? (m.isMana ? 'PM par cible' : 'PV par cible') :
      hasSplash ? 'Jet commun · CA individuelles' : 'Contre les CA';
    const body = `<div class="vtt-log-formula">${caption}${natural ? ' · ' + natural : ''}</div>`;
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
      const shownCA = _viewCA(r, r.targetCA, m);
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
        <span class="vtt-log-target-ca">${resourceState || (r.techniqueSplash ? `Explosion · CA ${_esc(shownCA)}` : `CA ${_esc(shownCA)}`)}${isHeal ? '' : mitigation}</span>
        <span class="vtt-log-target-dmg${isHeal || visibleDamage < 0 ? ' is-heal' : dmgVal === '—' ? ' is-none' : ''}">${dmgVal}${dmgSuffix}</span>
      </div>`;
    }).join('');

    return `<div class="vtt-log vtt-log--${theme}">
      ${_entry(result, head, body, isHeal ? (m.isMana ? 'PM' : 'PV') : 'Toucher')}
      <div class="vtt-log-targets">${targets}</div>
      ${_healEnchantment(m)}
      ${_techniqueEffects(m, m.targets?.some(r => !r.techniqueSplash && r.hit))}
      ${sourceImpact(m)}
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
    const { natural, effect } = castPresentation(m);
    const rollBadge = _elementTag(m);
    const head = _header(m, {
      srcImg: _sourceImage(m), srcName: m.casterName || m.authorName || '?',
      tgtImg: m.targetName ? _chatTargetPortrait(m) : null, tgtName: m.targetName, label: m.optLabel,
      badges: _simulatedBadge(m) + _costBadge(m) + rollBadge, ts, sourceArgs: _sourceArgs(m, 'sorts'), targetArgs: _targetArgs(m, 'combat'),
    });
    const body = `<div class="vtt-log-formula">${_esc(effect)}</div>`;
    const footer = _undoFooter(m);
    return `<div class="vtt-log vtt-log--cast${m.castEC ? ' vtt-log--cast-ec' : ''}">${_entry(natural ?? (m.castEC ? '×' : '✦'), head, body, natural ? 'Naturel' : 'Sort')}${footer}</div>`;
  };

  /** Annonce d'affliction : "A lance Silence sur B" */
  const renderAfflictionCast = (m, i, ts) => {
    const head = _header(m, {
      srcImg: _sourceImage(m), srcName: m.casterName || m.authorName || '?',
      tgtImg: m.targetName ? _chatTargetPortrait(m) : null, tgtName: m.targetName, label: m.optLabel,
      badges: `<span class="vtt-log-badge">Sauvegarde ${_esc(m.statLabel||'?')} DD ${_esc(m.dd ?? '?')}</span>`,
      ts, sourceArgs: _sourceArgs(m, 'sorts'), targetArgs: _targetArgs(m, 'combat'),
    });
    const body = `<div class="vtt-log-formula">Tente d'appliquer ${_esc(m.effectLbl||'')}</div>`;
    return `<div class="vtt-log vtt-log--aff">${_entry('✦', head, body, 'Effet')}${_undoFooter(m)}</div>`;
  };

  // Les tests à seuil ont les mêmes repères, qu'ils viennent d'un sort,
  // d'une réaction ou d'une recette. L'immunité n'invente pas de dé.
  const renderTest = (m, i, ts) => {
    const craft = m.type === 'craft';
    const concentration = m.type === 'concentration-save';
    const immune = !craft && !concentration && !!m.immune;
    const forced = concentration && !!m.forcedBreak;
    const passed = immune || (!forced && !!m.passed);
    const theme = passed ? 'saveok' : 'savefail';
    const label = craft ? m.recipeName || 'Artisanat'
      : concentration ? `Concentration · ${m.sortLabel || 'Sort'}`
        : m.sortLabel ? `Sauvegarde · ${m.sortLabel}` : `Sauvegarde ${m.statLabel || ''}`;
    const verdict = immune ? 'Immunisé' : concentration ? (passed ? 'Sort maintenu' : 'Sort rompu')
      : craft && passed ? 'Fabriqué' : passed ? 'Réussi' : 'Échec';
    const mode = m.rollMode === 'advantage' ? 'adv' : m.rollMode === 'disadvantage' ? 'dis' : null;
    const badge = `<span class="vtt-log-badge vtt-log-badge--${passed ? 'ok' : 'fail'}">${verdict}</span>`;
    const head = _header(m, {
      srcImg:m.characterImage || null, srcName:m.tokenName || m.charName || m.authorName || '?',
      label, badges:badge + (immune || forced ? '' : _advBadge(mode)), ts,
      sourceArgs:_targetArgs(m, craft ? 'inv' : 'combat'),
    });
    const text = immune ? `${_esc(m.conditionLabel || 'Effet')} sans effet` : forced ? 'Le lanceur tombe à 0 PV'
      : `${_d20(m.d20, m.d20rolls)} ${_signed(Number(m.mod) || 0)} ${_esc(m.statLabel || '')} · DD <strong>${_esc(m.dd ?? '?')}</strong>${!passed && m.conditionLabel ? ` · ${_esc(m.conditionLabel)}` : ''}`;
    const body = `<div class="vtt-log-formula">${text}</div>`;
    const main = immune || forced
      ? _entry(immune ? '✓' : '—', head, body, 'État')
      : _explained(i, m.total, head, body,
        _naturalRow(m.d20, m.d20rolls) + _plus(m.statLabel || 'Modificateur', m.mod)
          + _row('Difficulté', _esc(m.dd ?? '—')), label);
    return `<div class="vtt-log vtt-log--${theme}">${main}${m.actionUndone && !m.effectOf ? _undoFooter(m) : ''}</div>`;
  };

  /** Tick DoT */
  const renderDotTick = (m, i, ts) => {
    const isHealTick = !!m.isHeal;
    const lbl = m.immediate ? 'Effet immédiat' : (isHealTick ? 'Régénération' : 'Dégâts périodiques');
    const rollsDetail = (Array.isArray(m.rolls) ? m.rolls : []).map(r => {
      const dice = Array.isArray(r.rolledDice) ? r.rolledDice : [];
      const label = _esc(r.sortLabel || lbl);
      const total = `<strong>${_esc(r.rolled)}</strong>`;
      if (!dice.length) {
        const formula = String(r.formula || '').trim();
        return `${label} : ${formula && formula !== String(r.rolled) ? _esc(formula)+' = ' : ''}${total}`;
      }
      const faces = dice.map(value => `<strong>${_esc(value)}</strong>`).join(', ');
      const mod = Number(r.mod) || 0;
      const bonus = mod > 0 ? ` + ${mod}` : mod < 0 ? ` − ${-mod}` : '';
      return `${label} : ${dice.length}d${_esc(r.sides)} (${faces})${bonus} = ${total}`;
    }).join(' · ');
    const head = _header(m, {
      srcImg: m.characterImage || null, srcName: m.tokenName || '?',
      label: lbl, badges: '', ts, sourceArgs: _targetArgs(m, 'combat'),
    });
    const resourceState = m.newHp != null && m.hpMax
      ? _viewRestoredResource(m, false)
      : null;
    const body = `<div class="vtt-log-formula">${rollsDetail}${resourceState ? ` → ${resourceState}` : ''}</div>`;
    const amount = `${isHealTick ? '+' : '−'}${_esc(m.total)}`;
    return `<div class="vtt-log vtt-log--${isHealTick ? 'heal' : 'dot'}">${_entry(amount, head, body, 'PV')}${m.actionUndone && !m.effectOf ? _undoFooter(m) : ''}</div>`;
  };

  // Même grille pour les tests, les compétences et les dés libres. Sans
  // seuil de réussite, la somme seule ne permet pas de conclure à un échec.
  const rollCard = (m, i, ts, { name, total, detail, rows, mode, sourceArgs }) => {
    const theme = rollDistinction(m)?.tone || 'roll';
    const badges = [
      _simulatedBadge(m),
      _advBadge(mode === 'advantage' ? 'adv' : mode === 'disadvantage' ? 'dis' : null),
    ].join('');
    const head = _header(m, {
      srcImg:m.characterImage, srcName:m.characterName || m.authorName || '?', ts, sourceArgs,
    });
    const body = `<div class="vtt-log-skill-summary">
      <strong>${_esc(name)}</strong>${badges}
    </div><div class="vtt-log-formula">${detail}</div>`;
    const privateNote = m.gmOnly
      ? '<div class="vtt-log-private-note"><strong>Jet privé du MJ</strong><em>Invisible pour les joueurs</em></div>'
      : '';
    const main = rows ? _explained(i, total, head, body, rows, name) : _entry(total, head, body);
    return `<div class="vtt-log vtt-log--${theme} vtt-log--skill-roll${m.gmOnly ? ' vtt-log--gm-hidden' : ''}">${privateNote}${main}${decorResponse(m)}</div>`;
  };

  const renderRoll = (m, i, ts) => {
    const stat = String(m.rollStat || '').toUpperCase();
    const statColor = Object.hasOwn(_STAT_COLOR, stat) ? _STAT_COLOR[stat] : 'var(--gold-2)';
    const rows = _modeRows(m) + _naturalRow(m.rollRaw, m.rollDice)
      + _plus(stat || 'Modificateur', m.rollMod)
      + _plus(m.rollSkillLevel === 'expert' ? 'Expertise' : 'Maîtrise', m.rollSkillBonus)
      + _plus('Équipement', m.rollEquipBonus) + _plus('Ajustement', m.rollBonus);
    const bonus = [m.rollMod, m.rollSkillBonus, m.rollEquipBonus, m.rollBonus].reduce((n, v) => n + _num(v), 0);
    const statTag = stat ? ` <span class="vtt-log-stat" style="--stat-c:${statColor}">${_esc(stat)}</span>` : '';
    return rollCard(m, i, ts, {
      name:m.rollSkill || m.rollFormula || 'Jet', total:m.rollResult, rows,
      detail:`${_d20(m.rollRaw, m.rollDice)} ${bonus ? _signed(bonus) : ''}${statTag}`,
      mode:m.rollMode, sourceArgs:_targetArgs(m, 'combat'),
    });
  };

  const renderDiceFree = (m, i, ts) => {
    const groups = Array.isArray(m.groups) ? m.groups.filter(g => Array.isArray(g?.rolls)) : [];
    const detail = groups.map(g => `${g.kept != null ? '' : _esc(g.count || g.rolls.length)}d${_esc(g.faces)}${_rollChips(g.rolls, g.kept)}`);
    const rows = groups.map((g, index) => {
      const total = g.kept ?? g.rolls.reduce((sum, roll) => sum + _num(roll), 0);
      return _row(detail[index], `<strong>${_esc(total)}</strong>`);
    }).join('') + _plus('Ajustement', m.bonus);
    if (m.bonus) detail.push(_signed(Number(m.bonus)));
    const preview = groups.reduce((n, g) => n + g.rolls.length, 0) > 8 ? 'Détail des dés' : detail.join(' ');
    return rollCard(m, i, ts, {
      name:m.formula || 'Jet libre', total:m.total, detail:preview, rows,
      mode:m.mode,
    });
  };

  const invitations = checkReplies(allMsgs, VS.diceSkills);
  function requestInfo(id) {
    const group = invitations.get(id);
    if (!group) return '';
    const replies = [...group.players.values()];
    return `${replies.length ? `<ul class="vtt-check-scores" aria-label="Dernier jet public par personnage">${replies.map(r =>
      `<li><span>${_esc(r.name)}</span><b>${r.total}</b></li>`).join('')}</ul>` : ''}
      <button type="button" class="vtt-check-prepare" data-vtt-fn="_vttPrepareCheck" data-vtt-args="$this" data-entry="${_esc(id)}">
        ${replies.some(r => r.uid && r.uid === myUid) ? 'Préparer un autre jet' : 'Préparer le jet'}</button>`;
  }

  function decorResponse(m) {
    if (m.challengeAttempt && !m.gmOnly && !m.simulated) {
      const done = typeof m.challengeDecision === 'string' && m.challengeDecision;
      const open = !done && m.id && !m._optimistic && VS.activePage?.challenge &&
        VS.activePage.id === m.challengeAttempt.pageId && VS.activePage.challenge.id === m.challengeAttempt.id;
      return `<div class="vtt-decor-log${done ? ' is-done' : ''}"><span>Défi collectif${done ? ' · '+_esc(done) : ''}</span>
        ${open ? `<button type="button" class="vtt-check-prepare" data-vtt-fn="_vttChallengeFromLog" data-vtt-args="${_esc(m.id)}">Voir le défi</button>` : ''}</div>`;
    }
    if (!m.decorRequest || m.simulated || m.gmOnly) return '';
    const request = m.decorRequest;
    const label = request.search ? 'Fouille' : String(request.label || 'Interaction').slice(0,90);
    const done = typeof m.decorOutcome === 'string' && m.decorOutcome;
    const review = STATE.isAdmin && !m._optimistic && !done && m.id
      ? `<button type="button" class="vtt-check-prepare" data-vtt-fn="_vttResolveDecor" data-vtt-args="${_esc(m.id)}">Examiner</button>` : '';
    return `<div class="vtt-decor-log${done ? ' is-done' : ''}"><span>${_esc(done || (m.type === 'roll' ? label : 'Demande au MJ'))}</span>
      ${review || (!done ? '<small>En attente</small>' : '')}</div>`;
  }

  /** Message chat normal */
  const renderChat = (m, previous = null) => {
    const request = STATE.isAdmin && m.placementRequest && requestedPawn(m,VS.characters,VS.tokens,VS.activePage?.id);
    const isMe = !!myUid && m.authorId === myUid;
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
        ${m.checkRequest ? requestInfo(m.id) : ''}
        ${decorResponse(m)}
        ${request ? `<button type="button" class="vtt-check-prepare" data-vtt-fn="_vttPlaceRequestedPawn" data-vtt-args="${_esc(m.id)}">Placer ${_esc(request.nom || 'le personnage')}</button>` : ''}
        <button type="button" class="vtt-chat-reply-btn" data-vtt-fn="_vttChatReply" data-vtt-args="${_esc(m.id)}" title="Répondre" aria-label="Répondre">↩</button>
      </div>
    </div>`;
  };

  // ═══════════════════════════════════════════════════════════════════
  // RENDU
  // ═══════════════════════════════════════════════════════════════════
  let previousVisible = null;
  let previousTime = null;
  const entries = [];
  visibleMsgs.forEach((m, index) => {
    const key = (m.gmOnly ? 'private:' : 'table:') + (m.id || index);
    const i = _esc(key);
    const mine = isMyTableRoll(m, myUid);
    const ts = (mine ? '<span class="vtt-log-mine" title="Tu as lancé ce jet">Toi</span>' : '') + _ts(m);
    const currentTime = m.createdAt?.toMillis?.() || null;
    const separator = currentTime && (!previousTime || currentTime - previousTime >= 300_000)
      ? `<div class="vtt-chat-time-sep"><span>${formatClock(currentTime)}</span></div>` : '';
    let html;
    if (m.type === 'attack')          html = renderAttack(m, i, ts);
    else if (m.type === 'attack-multi')    html = renderMultiAttack(m, i, ts);
    else if (m.type === 'cast')            html = renderCast(m, i, ts);
    else if (m.type === 'affliction-cast') html = renderAfflictionCast(m, i, ts);
    else if (['save','concentration-save','craft'].includes(m.type)) html = renderTest(m, i, ts);
    else if (m.type === 'dot-tick')        html = renderDotTick(m, i, ts);
    else if (m.type === 'roll')            html = renderRoll(m, i, ts);
    else if (m.type === 'dice-free')       html = renderDiceFree(m, i, ts);
    else html = renderChat(m, previousVisible);
    previousVisible = m;
    if (currentTime) previousTime = currentTime;
    if (separator) entries.push({ key:'time:'+key, html:separator });
    entries.push({ key, html });
  });
  if (!entries.length) {
    const message = queryText ? 'Aucun résultat dans les entrées récentes.' : _chatFilter === 'all'
      ? (DB?.training ? 'Clique sur une cible ou choisis « Agir ». Retrouve ici le résultat et le détail des calculs de chaque essai.'
        : 'Les messages de la table et les résultats des jets apparaîtront ici.')
      : _chatFilter === 'mine' ? 'Tu n’as pas encore lancé de dés dans cet historique.' : 'Aucune entrée dans cette catégorie.';
    entries.push({ key:'empty', html:`<p class="vtt-chat-empty">${message}</p>` });
  }
  if (_chatWindow && !_chatWindow.full &&
      (_logMain.length >= _PREVIEW_PUBLIC || (STATE.isAdmin && _logGm.length >= _PREVIEW_GM))) {
    entries.unshift({ key: 'history', html: `<button type="button" class="vtt-chat-earlier" data-vtt-fn="_vttChatEarlier">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 15l8-8 8 8"/></svg>Messages précédents</button>` });
  }
  _patchChatEntries(el, entries);
  _chatPortraitSignature = _currentChatPortraitSignature(shields,reactions);

  // Ne pas rejouer le journal à la connexion, au changement de filtre ou
  // au retour serveur du même jet. Le premier jet d'un journal vide compte.
  const newest = allMsgs.at(-1);
  const channelReady = newest?.gmOnly ? _chatWindow?.privateReady : _chatWindow?.publicReady;
  const isNewArrival = !!(newest?.id && !reviewing && !lastIds.has(newest.id)
    && (newest._optimistic || (channelReady ?? _chatLastNewestId !== null)));
  const isVisibleArrival = isNewArrival && visibleMsgs.at(-1)?.id === newest.id;
  if (isNewArrival) {
    const card = isVisibleArrival ? el.lastElementChild : null;
    if (card && wasAtBottom) {
      card.classList.add('vtt-log-enter');
      setTimeout(() => card.classList.remove('vtt-log-enter'), 980);
    }
    _vttNotifyChatMessage(newest, isVisibleArrival && wasAtBottom);
  }
  _chatLastNewestId = newest?.id || null;


  if (wasAtBottom) {
    _chatStuck = true;
    _chatNewBelow = 0;
    _jumpChatToBottom(el);
  } else {
    _chatStuck = false;
    el.scrollTop = reviewing ? 0 : previousScrollTop + (anchor?.isConnected ? anchor.offsetTop - oldY : 0);
    if (isVisibleArrival) _chatNewBelow += 1;
  }
  _updateNewButton();
}

export async function requestTableCheck(check, reveal) {
  if (!STATE.isAdmin || !STATE.user?.uid || STATE.currentPage !== 'vtt') return false;
  const invitation = checkInvitation(check, VS.diceSkills, reveal);
  if (!invitation) {
    showNotif('Ce test ne figure plus dans le catalogue de jets.', 'warning');
    return false;
  }
  const authorName = STATE.profile?.pseudo || STATE.profile?.prenom || STATE.user.displayName || 'MJ';
  return _vttPublishOptimisticLog({
    ...invitation, authorId:STATE.user.uid, authorName, createdAt:serverTimestamp(),
  }, { errorMessage:'La demande de jet n’a pas pu être envoyée.' });
}

export async function _vttSendChat() {
  const input=document.getElementById('vtt-chat-input');
  const text=input?.value.trim(); if (!text) return;
  const draft = input.value;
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
  } catch(e) {
    console.error('[vtt] chat send:', e);
    showNotif('Le message n’a pas pu être envoyé.', 'error');
  }
  // Une erreur tardive ne doit pas écraser le message suivant ou une autre partie.
  if (!input.isConnected || input.value || _chatReplyTo) return;
  input.value = draft;
  if (replyTo) {
    _chatReplyTo = replyTo;
    _renderChatReplyBar();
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
  if (!m || m.gmOnly) return;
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
    <button type="button" class="vtt-chat-reply-bar-x" data-vtt-fn="_vttChatReplyCancel" title="Annuler">✕</button>`;
}
