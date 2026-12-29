import { digitKey } from './vtt-command-keys.js';
// ==============================================================================
// VTT — Émotes (picker, favoris, gestion) + dés libres (mode de jet, compétences)
// ------------------------------------------------------------------------------
// Sous-système extrait de vtt.js (cf. docs/vtt-decomposition.md). État local au
// module ; vtt.js importe les handlers (data-vtt-fn) et les loaders (montage).
// Imports circulaires ciblés vers vtt.js : _renderInspector (re-render après
// changement de mode de jet) et _showEmoteBubble (bulle canvas) — runtime → sûr.
// ==============================================================================
import { VS } from './vtt-state.js';
import { STATE } from '../../core/state.js';
import { _esc, _searchIncludes, normalizeImageUrl } from '../../shared/html.js';
import { lsJson } from '../../shared/local-storage.js';
import { showNotif } from '../../shared/notifications.js';
import { getDocData, subscribeDoc, getLegacyEmotes, saveDoc } from '../../data/firestore.js';
import { addDoc, setDoc, serverTimestamp } from '../../config/firebase.js';
import { DICE_SKILLS_STORAGE_KEY, DICE_SKILLS_DEFAULT, normalizeDiceSkills } from '../../shared/dice-skills.js';
import { bumpSkill, bumpEmote, statsRollContext } from '../../shared/stats.js';
import { _logGmCol, _reactionRef } from './vtt-refs.js';
import { _STAT_KEY } from './vtt-constants.js';
import { sanitizeEmoteName, createEmoteLookup, normalizeEmoteCatalog, resolveEmoteNames } from '../../shared/emote-admin.js';
import { hasTokenControl, resolveControlledTokenId, resolveVttRollActor, rollActorKey, VTT_ROLL_WITHOUT_TOKEN } from './vtt-token-control.js';
import { _live } from './vtt-effective.js';
import { _vttPublishOptimisticLog, _chatMsgs, _renderChatLog } from './vtt-chat.js';
import {
  _showEmoteBubble, _canControlToken,
  _vttLogTargetFields, _vttTokenIdAtClient, _vttEmoteDropHalo,
} from './vtt.js'; // circ. (runtime)
import { _prepareTokenChecks, _renderInspector } from './vtt-inspector.js'; // re-render après changement de mode de jet
import { openVttSessionDockPanel, registerVttSessionDockPanel, syncVttSessionDock, vttSessionDockIcon } from './vtt-session-dock.js';
import { normalizeSimulatedNatural, simulatedDiceSlots, validateSimulatedValues } from './vtt-dice-simulation.js';
import { characterPortraitSrc } from '../../shared/portraits.js';
import { holdWheel } from './vtt-radial.js';
import { makeSortable } from '../../shared/sortable-helper.js';

// Le sélecteur complet n'est construit qu'à la demande.
export let _emotes = [];        // [{id, name, url}] chargées depuis world/vtt_emotes
let _emoteCloseOutside = null;

export async function _loadEmotes(current = () => true) {
  _emotes = [];
  VS.emoteEmitterId = null;
  // 1. Tenter le path scopé à l'aventure (path normal)
  try {
    const data = await getDocData('world', 'vtt_emotes');
    if (!current()) return;
    if (Array.isArray(data?.emotes)) { _emotes = normalizeEmoteCatalog(data.emotes); return; }
  } catch(e) { console.warn('[vtt] emotes (adventure path) :', e.message); }

  if (!current()) return;
  // 2. Fallback : path global world/vtt_emotes (migration ancien stockage)
  try {
    const legacy = await getLegacyEmotes();
    if (!current()) return;
    _emotes = normalizeEmoteCatalog(legacy?.emotes || []);
    if (_emotes.length) console.info('[vtt] emotes chargées depuis le path global (migration)');
  } catch(e) {
    console.warn('[vtt] emotes (global path) :', e.message);
    if (current()) _emotes = [];
  }
}

// Le catalogue est déjà suivi par la session. Une arrivée tardive ou un changement
// du MJ doit aussi mettre à jour les invitations qui sont déjà dans le journal.
export function watchDiceSkills(current) {
  VS.diceSkills = [];
  return subscribeDoc('world', 'dice_skills', data => {
    if (!current()) return;
    VS.diceSkills = normalizeDiceSkills(data?.skills ??
      lsJson.get(DICE_SKILLS_STORAGE_KEY, DICE_SKILLS_DEFAULT));
    if (VS.selected) _renderInspector(VS.tokens[VS.selected]?.data ?? null);
    if (_chatMsgs.some(m => m.checkRequest)) _renderChatLog(_chatMsgs);
    if (VS.activePage?.challenge) document.dispatchEvent(new Event('vtt-challenge-rolls'));
    document.dispatchEvent(new CustomEvent('vtt-roll-history'));
  });
}

export function _vttSetRollMode(mode) {
  VS.rollMode = mode;
  // Mise à jour visuelle sans re-render (segments façon modal d'action).
  document.querySelectorAll('.vtt-skill-mode .vtt-atk-mode-btn').forEach(b => {
    const on = b.dataset.mode === mode;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

export function _vttAdjBonus(delta, reset = false) {
  VS.rollBonus = reset ? 0 : Math.max(-20, Math.min(20, VS.rollBonus + delta));
  const el = document.getElementById('vtt-bonus-val');
  if (el) {
    if (el.tagName === 'INPUT') el.value = VS.rollBonus;
    else {
      el.textContent = VS.rollBonus > 0 ? `+${VS.rollBonus}` : `${VS.rollBonus}`;
      el.classList.toggle('nonzero', VS.rollBonus !== 0);
    }
  }
  document.querySelector('.vtt-roll-bonus-reset')?.classList.toggle('hide', VS.rollBonus === 0);
}

// Saisie directe du bonus de jet (champ numérique façon modal d'action).
export function _vttSetBonus(v) {
  const n = parseInt(v, 10);
  VS.rollBonus = Number.isFinite(n) ? Math.max(-20, Math.min(20, n)) : 0;
}

export function _vttToggleRollHidden() {
  if (!STATE.isAdmin) return;
  if (VS.rollSimulated) {
    VS.rollHidden = false;
    showNotif('Un dé simulé est toujours public.', 'info');
    return;
  }
  VS.rollHidden = !VS.rollHidden;
  lsJson.set('vtt-roll-hidden', VS.rollHidden);
  // Le bouton 👁/🕶 vit désormais dans le lanceur (vtt-dice.js) : on le laisse se
  // re-rendre via l'évènement partagé (pas d'import croisé) plutôt que de le muter.
  document.dispatchEvent(new CustomEvent('vtt-roll-history'));
}

export async function _vttRollSkill(skillName, stat, explicitId, kind = 'skill', checkId = null, decorRequest = null, challengeAttempt = null) {
  const ability = kind === 'ability';
  const uid = STATE.user?.uid;
  const { actorId, token: t } = resolveVttRollActor(
    VS.selected, VS.tokens, VS.activePage?.id, token => _canControlToken(token, uid),
    { explicitId, isAdmin: STATE.isAdmin },
  );
  const genericMjRoll = STATE.isAdmin && actorId === VTT_ROLL_WITHOUT_TOKEN;
  if ((!t && !genericMjRoll) || ((ability || decorRequest || challengeAttempt) && t?.id !== explicitId)) {
    showNotif('Choisis un personnage disponible pour lancer cette compétence.', 'info');
    document.dispatchEvent(new CustomEvent('vtt-roll-history'));
    return;
  }
  const c = t?.characterId ? VS.characters[t.characterId] : null;
  const n = t?.npcId ? VS.npcs[t.npcId] : null;
  const b = t?.beastId ? VS.bestiary[t.beastId] : null; // créature du bestiaire
  const statKey = _STAT_KEY[stat] || '';
  const requestedMode = VS.rollMode || 'normal';
  const bonus = VS.rollBonus || 0;
  const { mod, totalModifier, equipSkillBonus, skillProfBonus, level:_skillLvl,
    armorRollMode, conditionRollMode, effectiveRollMode } = _prepareTokenChecks(t)(statKey,skillName,ability);
  const simulated = !!(STATE.isAdmin && VS.rollSimulated);
  if (simulated && t?.visible === false) {
    showNotif('Pion masqué. Un jet simulé serait public.', 'warning');
    document.dispatchEvent(new CustomEvent('vtt-roll-history'));
    return;
  }
  let simulatedNaturals = null;
  if (simulated) {
    const slots = simulatedDiceSlots({ 20: 1 }, effectiveRollMode);
    simulatedNaturals = validateSimulatedValues(slots, VS.rollSimValues);
    // Une expertise/condition peut ajouter l'avantage après le rendu du lanceur.
    // Dans ce cas, la valeur naturelle choisie reste la valeur des deux d20.
    if (!simulatedNaturals && slots.length === 2 && VS.rollSimValues.length === 1) {
      const natural = normalizeSimulatedNatural(VS.rollSimValues[0], 20);
      if (natural != null) simulatedNaturals = [natural, natural];
    }
    // À l'inverse, un avantage choisi dans le lanceur peut être annulé par un
    // désavantage d'armure/condition : seul le premier d20 saisi est alors joué.
    if (!simulatedNaturals && slots.length === 1 && VS.rollSimValues.length >= 1) {
      const natural = normalizeSimulatedNatural(VS.rollSimValues[0], 20);
      if (natural != null) simulatedNaturals = [natural];
    }
    if (!simulatedNaturals) {
      showNotif('Renseigne une valeur naturelle valide pour chaque d20 simulé.', 'error');
      return;
    }
  }
  const d20 = () => Math.floor(Math.random() * 20) + 1;

  let simulatedCursor = 0;
  const nextD20 = () => simulated ? simulatedNaturals[simulatedCursor++] : d20();
  const d1 = nextD20();
  let d2, roll;
  if (effectiveRollMode === 'advantage')    { d2 = nextD20(); roll = Math.max(d1, d2); }
  else if (effectiveRollMode === 'disadvantage') { d2 = nextD20(); roll = Math.min(d1, d2); }
  else                              { roll = d1; }

  const total = roll + totalModifier;
  const isCrit  = roll === 20, isFumble = roll === 1;
  const authorName    = STATE.profile?.pseudo || STATE.profile?.prenom || 'Joueur';
  const live = t ? _live(t) : null;
  const characterName = genericMjRoll ? 'Maître du jeu' : (live?.displayName || t?.name || 'Personnage');
  const characterImage = (genericMjRoll
    ? (STATE.profile?.photoURL || STATE.profile?.photo || STATE.profile?.avatar || null)
    : (live?.displayImage || characterPortraitSrc(c)
    || n?.photoURL || n?.photo || n?.avatar || n?.imageUrl
    || b?.photoURL || b?.photo || b?.avatar || b?.imageUrl
    || t?.imageUrl || null));
  const gmOnly = simulated ? false : STATE.isAdmin && (VS.rollHidden || t?.visible === false);
  const context = statsRollContext();
  try {
    // Jet caché → sous-collection MJ (secret serveur) ; sinon log public.
    const payload = {
      type: 'roll',
      authorId: STATE.user?.uid || null,
      authorName, characterName, characterImage,
      ..._vttLogTargetFields(t),
      rollMode: effectiveRollMode,
      rollModeRequested: requestedMode,
      rollArmorMode: armorRollMode || null,
      rollConditionMode: conditionRollMode || null,
      rollDice: d2 !== undefined ? [d1, d2] : [d1],
      rollRaw: roll, rollMod: mod, rollBonus: bonus,
      rollResult: total,
      rollSkill: skillName, rollStat: stat, rollKind: ability ? 'ability' : 'skill',
      ...(context.bucket.field === 'byDate' ? { statsDayKey:context.bucket.key } : {}),
      ...(checkId && !gmOnly && !simulated ? { checkId } : {}),
      ...(decorRequest && !gmOnly && !simulated ? { decorRequest } : {}),
      ...(challengeAttempt && !gmOnly && !simulated && !ability && !checkId && !decorRequest ? { challengeAttempt } : {}),
      rollEquipBonus: equipSkillBonus || 0,
      rollSkillBonus: skillProfBonus || 0,
      rollSkillLevel: _skillLvl || null,
      isCrit, isFumble,
      gmOnly, simulated,
      statsExcluded: simulated || gmOnly,
      createdAt: serverTimestamp(),
    };
    if (gmOnly) await addDoc(_logGmCol(), payload);
    else if (!await _vttPublishOptimisticLog(payload)) return;
    if (simulated) showNotif(`🧪 Jet simulé public : ${skillName} = ${total}`, 'success');
    else if (gmOnly) showNotif('Jet caché — visible uniquement par le MJ', 'success');
  } catch(e) { showNotif('Erreur jet : ' + e.message, 'error'); return; }
  // Seul le personnage du jet public confirmé contribue aux statistiques.
  if (c && t.characterId && !gmOnly && !simulated) bumpSkill(t.characterId, characterName, skillName, {
    crit: isCrit,
    fumble: isFumble,
    natural: roll,
    total, context,
  });

  // Historique UNIFIÉ du lanceur (état partagé VS.rollHistory pour éviter un import
  // croisé vtt-emotes ↔ vtt-dice). On notifie le panneau par un évènement DOM ; s'il
  // est ouvert, vtt-dice.js le re-render. Jamais un historique factice : vrai résultat.
  const _modSigned = totalModifier ? (totalModifier > 0 ? '+' : '') + totalModifier : '±0';
  VS.rollHistory.unshift({
    kind: 'skill', ability, label: skillName, skillName, stat, actorId, actorName: characterName,
    actorKey:rollActorKey(t, VS.characters),
    mod, mode:effectiveRollMode, requestedMode, bonus, natural:roll, gmOnly,
    formulaStr: `1d20 ${_modSigned}`, total, crit: isCrit, fail: isFumble, simulated,
  });
  if (VS.rollHistory.length > 6) VS.rollHistory.length = 6;
  if (simulated) {
    VS.rollSimulated = false;
    VS.rollSimValues = [];
  }
  document.dispatchEvent(new CustomEvent('vtt-roll-history'));
  return true;
}

export async function _saveEmotes(list) {
  try {
    const normalized = normalizeEmoteCatalog(list);
    await saveDoc('world', 'vtt_emotes', { emotes: normalized });
    _emotes = normalized;
    return true;
  } catch(e) {
    showNotif('Erreur sauvegarde émotes : ' + e.message, 'error');
    return false;
  }
}

// Convertit les balises :nom: en <img> dans un texte déjà échappé
export function _applyEmotes(escaped) {
  for (const [name, em] of createEmoteLookup(_emotes)) {
    const key = `:${_esc(name)}:`;
    const img = `<img class="vtt-emote-inline" src="${_esc(em.url)}" alt="${key}" title="${key}">`;
    escaped = escaped.split(key).join(img);
  }
  return escaped;
}

// Favoris (« Roue ») + récents — stockés en localStorage (clés inchangées).
const _EMOTE_WHEEL_LIMIT = 12;
const _EMOTE_SHORTCUT_LIMIT = 8;
const _EMOTE_WHEEL_MAX_SIZE = 448;
export const _getFavs = () => resolveEmoteNames(lsJson.get('vtt-emote-favs', []), _emotes);
export const _setFavs = v => lsJson.set('vtt-emote-favs', v);
export const _getRecents = () => resolveEmoteNames(lsJson.get('vtt-emote-recents', []), _emotes);
export function _pushRecent(name) {
  const canonical = createEmoteLookup(_emotes).get(sanitizeEmoteName(name))?.name || sanitizeEmoteName(name);
  const r = _getRecents().filter(n => n !== canonical);
  r.unshift(canonical);
  lsJson.set('vtt-emote-recents', r.slice(0, 12));   // portée 8 → 12
}

// ── État UI du picker ───────────────────────────────────────────────
let _emoteTab   = 'fav';     // 'fav' (Roue) | 'rec' (Récents) | 'all' (Toutes)
let _emoteQuery = '';
let _emoteMenu  = false;     // dropdown « depuis [token] » ouvert
let _emoteHover = null;      // émote survolée (aperçu du pied)
let _emoteLast  = null;      // dernière émote envoyée (badge du bouton de session)
let _emoteJustOpened = false; // auto-focus recherche à l'ouverture uniquement
// Combo côté émetteur : compteur cumulé écrit dans Firestore (robuste à la
// fusion d'écritures par onSnapshot — cf. handoff §4).
let _emoteCombo = { key: null, count: 0, ts: 0 };

// Couleur stable par token (anneau des bulles / avatar émetteur) — pas de champ
// couleur sur les tokens, on dérive d'un hash de l'identité.
const _EMOTE_COLORS = ['#4f8cff', '#9d6fff', '#22c38e', '#f4c430', '#ff5a7e', '#ff9544', '#38bdf8', '#a3e635'];
export function _emoteTokenColor(t) {
  const seed = String(t?.ownerId || t?.characterId || t?.id || t?.name || '?');
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return _EMOTE_COLORS[h % _EMOTE_COLORS.length];
}

function _emoteAvatar(t) {
  const live = _live(t);
  const name = _emoteTokenName(t, '?');
  const image = normalizeImageUrl(live?.displayImage || t?.imageUrl || '');
  return `<span class="vtt-emote-av" style="--c:${_emoteTokenColor(t)}">
    <span class="vtt-emote-av-initial">${_esc(name[0] || '?')}</span>
    ${image ? `<img src="${_esc(image)}" alt="" loading="lazy" draggable="false">` : ''}
  </span>`;
}

function _emoteTokenName(t, fallback = 'Token') {
  return _live(t)?.displayName || t?.name || fallback;
}

// ── Émetteur (token qui envoie) ─────────────────────────────────────
function _emoteControllable() {
  const uid = STATE.user?.uid;
  const pid = VS.activePage?.id || null;
  return Object.entries(VS.tokens || {})
    .filter(([, e]) => e?.data && e.data.pageId === pid && _canControlToken(e.data, uid))
    .map(([id, e]) => ({ id, data: e.data }));
}
function _emoteIsMine(t) {
  return hasTokenControl(t, STATE.user?.uid, t.characterId && VS.characters[t.characterId]);
}
// Émetteur courant : mémorisé (VS.emoteEmitterId) s'il reste contrôlable sur la
// page, sinon résolu depuis la sélection (resolveControlledTokenId).
export function _emoteEmitterId() {
  const uid = STATE.user?.uid;
  const pid = VS.activePage?.id || null;
  const cur = VS.emoteEmitterId;
  if (cur && VS.tokens[cur]?.data?.pageId === pid && _canControlToken(VS.tokens[cur].data, uid)) return cur;
  const id = resolveControlledTokenId(VS.selected, VS.tokens, pid, t => _canControlToken(t, uid)) || null;
  VS.emoteEmitterId = id;
  return id;
}
// Appelé depuis vtt.js quand on clique un token qu'on contrôle.
export function _vttSetEmoteEmitter(tokenId) {
  const uid = STATE.user?.uid;
  const t = VS.tokens[tokenId]?.data;
  if (!t || !_canControlToken(t, uid)) return;
  if (VS.emoteEmitterId === tokenId) return;
  VS.emoteEmitterId = tokenId;
  if (document.getElementById('vtt-emote-picker')?.classList.contains('open')) _renderEmotePicker();
}

// ── Tuiles ──────────────────────────────────────────────────────────
function _emoteTiles(list, favs) {
  if (!list.length) return '';
  return list.map(em => {
    const safe = _esc(em.name);
    const fi = favs.indexOf(em.name);
    const isFav = fi >= 0;
    const kbd = isFav && fi < _EMOTE_SHORTCUT_LIMIT ? `<kbd>${fi + 1}</kbd>` : '';
    if (_arrange) return `<div class="vtt-emote-tile" data-emote="${safe}">
      <button type="button" class="vtt-emote-send" aria-label="Déplacer ${safe} · position ${fi+1}" aria-pressed="${_firstFav === em.name}"><img src="${_esc(em.url)}" alt="" draggable="false"></button>
      <kbd>${fi < _EMOTE_WHEEL_LIMIT ? fi + 1 : '–'}</kbd></div>`;
    return `<div class="vtt-emote-tile${isFav ? ' is-favorite' : ''}" data-emote="${safe}" title=":${safe}:">
      <button type="button" class="vtt-emote-send" aria-label="Envoyer ${safe}"><img src="${_esc(em.url)}" alt="" loading="lazy" decoding="async" draggable="false"></button>${kbd}
      <button type="button" class="vtt-emote-star${isFav ? ' on' : ''}" data-vtt-fn="_vttToggleFav" data-vtt-args="${safe}" title="${isFav ? 'Retirer de la roue' : 'Ajouter à la roue'}" aria-label="${isFav ? 'Retirer cette émote des favoris' : 'Ajouter cette émote aux favoris'}" aria-pressed="${isFav}">${isFav ? '★' : '☆'}</button>
    </div>`;
  }).join('');
}

function _emoteListFor() {
  const q = _emoteQuery.trim();
  if (q) return _emotes.filter(e => _searchIncludes(e.name, q) || (e.aliases || []).some(alias => _searchIncludes(alias, q)));
  const byName = new Map(_emotes.map(e => [e.name, e]));
  if (_emoteTab === 'fav') return _getFavs().map(n => byName.get(n)).filter(Boolean);
  if (_emoteTab === 'rec') return _getRecents().map(n => byName.get(n)).filter(Boolean);
  return _emotes;
}

function _emoteTabsHtml(list, favs, query) {
  if (query) return `<span class="vtt-emote-tab on">Résultats <small>${list.length}</small></span>`;
  return [['fav', 'Favoris', favs.length], ['rec', 'Récents', _getRecents().length], ['all', 'Toutes', _emotes.length]]
    .map(([k, l, n]) => `<button type="button" class="vtt-emote-tab${_emoteTab === k ? ' on' : ''}" aria-pressed="${_emoteTab === k}" data-vtt-fn="_vttEmoteTab" data-vtt-args="${k}">${l} <small>${n}</small></button>`).join('');
}

let _sortFavs = null, _arrange = false, _firstFav = '';
function _stopOrdering() {
  _sortFavs?.destroy();
  _sortFavs = null;
  _arrange = false;
  _firstFav = '';
}

function _bindOrdering(grid) {
  _sortFavs?.destroy();
  _sortFavs = null;
  const group = grid.querySelector('.vtt-emote-grid2.is-ordering');
  if (!group) return;
  _sortFavs = makeSortable(group, {
    filter:'', fallbackOnBody:false, prefix:'vtt-fav', draggable:'.vtt-emote-tile', direction:'horizontal',
    onEnd() {
      if (!group.isConnected || !_arrange) return;
      const order = Array.from(group.children, tile => tile.dataset.emote);
      _setFavs(order);
      _firstFav = '';
      queueMicrotask(() => { if (group.isConnected) _refreshEmoteSearchResults({ preserveScroll:true }); });
    },
  });
}

// Alternative au glisser pour le tactile et le clavier : choisir deux cases.
// Les touches suivent toujours l'ordre des favoris, y compris après un échange.
function _swapFavorite(grid, tile) {
  const name = tile.dataset.emote;
  if (!_firstFav) {
    _firstFav = name;
    tile.querySelector('button').setAttribute('aria-pressed','true');
    _refreshEmoteFoot();
    return;
  }
  const favs = _getFavs(), a = favs.indexOf(_firstFav), b = favs.indexOf(name);
  if (a >= 0 && b >= 0 && a !== b) {
    [favs[a],favs[b]] = [favs[b],favs[a]];
    _setFavs(favs);
  }
  _firstFav = '';
  _refreshEmoteSearchResults({ preserveScroll:true });
  grid.querySelectorAll('.vtt-emote-send')[b]?.focus({ preventScroll:true });
  _refreshEmoteFoot();
}

function _emoteBodyHtml(list, favs, query) {
  if (list.length) {
    const order = !query && _emoteTab === 'fav' && list.length > 1
      ? `<div class="vtt-emote-order"><span>Roue · ${Math.min(list.length, _EMOTE_WHEEL_LIMIT)}/${_EMOTE_WHEEL_LIMIT}</span>
          <button type="button" aria-pressed="${_arrange}" data-order-favs>${_arrange ? 'Terminer' : 'Organiser'}</button></div>` : '';
    return `${order}<div class="vtt-emote-grid2${_arrange ? ' is-ordering' : ''}">${_emoteTiles(list, favs)}</div>`;
  }
  if (query) return `<div class="vtt-emote-empty"><b>Aucune émote</b>pour « ${_esc(_emoteQuery)} »</div>`;
  if (_emoteTab === 'fav') {
    return `<div class="vtt-emote-empty"><b>Ta roue est vide</b>Clique sur ☆ en coin d'une émote dans « Toutes » pour l'ajouter à la roue (touche E) et aux touches 1–8.</div>`;
  }
  return `<div class="vtt-emote-empty"><b>Rien d'envoyé pour l'instant</b></div>`;
}

// La recherche ne reconstruit que les résultats. L'input conserve ainsi son
// nœud DOM, son focus et son curseur pendant toute la saisie.
function _refreshEmoteSearchResults({ preserveScroll = false } = {}) {
  const picker = document.getElementById('vtt-emote-picker');
  if (!picker) return;
  const body = picker.querySelector('.vtt-emote-body');
  const scrollTop = preserveScroll ? body?.scrollTop || 0 : 0;
  const favs = _getFavs();
  const query = _emoteQuery.trim();
  if (_arrange && query) _stopOrdering();
  const list = _emoteListFor();
  const tabs = picker.querySelector('.vtt-emote-tabs');
  const grid = picker.querySelector('#vtt-emote-grid');
  if (tabs) tabs.innerHTML = _emoteTabsHtml(list, favs, query);
  if (grid) {
    grid.innerHTML = _emoteBodyHtml(list, favs, query);
    _bindOrdering(grid);
  }
  if (preserveScroll && body) body.scrollTop = scrollTop;
  else if (body) body.scrollTop = 0;
  _emoteHover = null;
  _refreshEmoteFoot();
}

export function _renderEmotePicker() {
  const el = document.getElementById('vtt-emote-picker');
  if (!el) return;
  const close = `<button type="button" class="vtt-emote-x" data-vtt-fn="_vttToggleEmotePicker" aria-label="Fermer les émotes" title="Fermer · Échap">${vttSessionDockIcon('x')}</button>`;
  if (!_emotes.length) {
    el.innerHTML = `<div class="vtt-emote-hd"><h3>Émotes</h3>${close}</div>
      <div class="vtt-emote-empty"><b>Aucune émote</b>À configurer dans la Console MJ.</div>`;
    return;
  }
  const favs = _getFavs();
  const q = _emoteQuery.trim();
  const list = _emoteListFor();

  const scroll = el.querySelector('.vtt-emote-body')?.scrollTop || 0;
  // En-tête : titre + sélecteur d'émetteur + fermer.
  const emitterId = _emoteEmitterId();
  const emitter = emitterId ? VS.tokens[emitterId]?.data : null;
  const ctrl = _emoteControllable();
  const emitterBtn = emitter
    ? `<button type="button" class="vtt-emote-emitter" data-vtt-fn="_vttEmoteMenu" ${ctrl.length > 1 ? `aria-expanded="${_emoteMenu}"` : 'disabled'}>
        ${_emoteAvatar(emitter)}<span><small>Envoyer avec</small><b>${_esc(_emoteTokenName(emitter))}</b></span>${ctrl.length > 1 ? '<i>⌄</i>' : ''}</button>`
    : '<small>Sélectionne ton personnage sur la scène</small>';
  const item = (x) => `<button type="button" class="${x.id === emitterId ? 'on' : ''}" data-vtt-fn="_vttEmotePickEmitter" data-vtt-args="${_esc(x.id)}" aria-pressed="${x.id === emitterId}">${_emoteAvatar(x.data)}<span>${_esc(_emoteTokenName(x.data))}</span></button>`;
  const mine = ctrl.filter(x => _emoteIsMine(x.data));
  const others = ctrl.filter(x => !_emoteIsMine(x.data));
  const menu = (_emoteMenu && ctrl.length > 1)
    ? `<div class="vtt-emote-emenu">${mine.length ? `<div class="vtt-emote-emenu-lbl">Mes personnages</div>` + mine.map(item).join('') : ''}${others.length ? `<div class="vtt-emote-emenu-lbl">Sur la scène</div>` + others.map(item).join('') : ''}</div>`
    : '';

  // Onglets ou « Résultats N ».
  const tabs = _emoteTabsHtml(list, favs, q);
  const body = _emoteBodyHtml(list, favs, q);

  // Pied fixe (hauteur constante) : aperçu au survol, sinon rappel des gestes.
  const foot = _emoteFootHtml();

  el.innerHTML = `
    <div class="vtt-emote-hd"><h3>Émotes</h3><div class="vtt-emote-emitwrap">${emitterBtn}${menu}</div>${close}</div>
    <div class="vtt-emote-search"><input id="vtt-emote-q" type="search" aria-label="Rechercher une émote" placeholder="Rechercher une émote…" autocomplete="off" value="${_esc(_emoteQuery)}"></div>
    <div class="vtt-emote-tabs">${tabs}</div>
    <div class="vtt-emote-body"><div id="vtt-emote-grid">${body}</div></div>
    <div class="vtt-emote-foot" id="vtt-emote-foot">${foot}</div>`;

  _bindEmoteInputs();
  if (scroll) el.querySelector('.vtt-emote-body').scrollTop = scroll;
}

function _emoteFootHtml() {
  if (_arrange) return `<div class="vtt-emote-pv-b"><b>${_firstFav ? 'Avec quelle émote échanger ?' : 'Glisse ou choisis deux émotes'}</b><div class="vtt-emote-hints">1 à 8 : accès direct · 9 à 12 : roue seule</div></div>`;
  const em = _emoteHover ? _emotes.find(e => e.name === _emoteHover) : null;
  if (em) {
    return `<span class="vtt-emote-pv"><img src="${_esc(em.url)}" alt=""></span><div class="vtt-emote-pv-b"><b>${_esc(em.name)}</b><div class="vtt-emote-hints">Maintiens pour agrandir · Glisse pour viser</div></div>`;
  }
  return `<div class="vtt-emote-pv-b"><b><kbd>E</kbd> Roue des favoris</b><div class="vtt-emote-hints">Les 12 premiers dans la roue · 1 à 8 en envoi direct</div></div>`;
}

// Liaisons (recherche + survol du pied) — préserve le focus/caret.
function _bindEmoteInputs() {
  document.querySelectorAll('.vtt-emote-av img').forEach(img => {
    img.addEventListener('error', () => img.remove(), { once: true });
  });
  const q = document.getElementById('vtt-emote-q');
  if (q) {
    q.oninput = e => { _emoteQuery = e.target.value; _refreshEmoteSearchResults(); };
    q.onkeydown = e => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        const f = _emoteListFor()[0];
        if (!e.repeat && f) _vttSendEmote(f.name);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        document.querySelector('#vtt-emote-grid .vtt-emote-send')?.focus();
      } else if (e.key === 'Escape') {
        if (_emoteQuery) { _emoteQuery = ''; q.value = ''; _refreshEmoteSearchResults(); }
        else _closeEmotePicker();
        e.stopPropagation();
      }
    };
    if (_emoteJustOpened) {
      _emoteJustOpened = false;
      if (matchMedia('(hover:hover)').matches) q.focus({ preventScroll:true });
    }
  }
  const grid = document.getElementById('vtt-emote-grid');
  if (grid) {
    // Les gestes souris/tactile sont traités au pointerup. Le clic clavier ou
    // d’une technologie d’assistance est le seul à ne pas passer par ce geste.
    _bindOrdering(grid);
    grid.onclick = e => {
      if (e.target.closest('[data-order-favs]')) {
        _arrange = !_arrange;
        _firstFav = '';
        _refreshEmoteSearchResults({ preserveScroll:true });
        _refreshEmoteFoot();
        grid.querySelector('[data-order-favs]')?.focus({ preventScroll:true });
        return;
      }
      const tile = e.target.closest('.vtt-emote-send')?.closest('.vtt-emote-tile');
      if (tile && _arrange) return _swapFavorite(grid, tile);
      if (tile && e.detail === 0) _vttSendEmote(tile.dataset.emote);
    };
    grid.onfocusin = e => {
      _emoteHover = e.target.closest('.vtt-emote-tile')?.dataset.emote;
      _refreshEmoteFoot();
    };
    grid.onkeydown = e => {
      if (!e.key.startsWith('Arrow') || !e.target.matches('.vtt-emote-send')) return;
      const tiles = [...grid.querySelectorAll('.vtt-emote-send')];
      const columns = getComputedStyle(e.target.closest('.vtt-emote-grid2')).gridTemplateColumns.split(' ').length;
      const i = tiles.indexOf(e.target) + ({ ArrowLeft:-1, ArrowRight:1, ArrowUp:-columns, ArrowDown:columns }[e.key] || 0);
      e.preventDefault(); e.stopPropagation();
      if (i < 0 && e.key === 'ArrowUp') q?.focus();
      else tiles[i]?.focus();
    };
    grid.onmouseover = e => { const t = e.target.closest('.vtt-emote-tile'); const n = t?.dataset.emote || null; if (n !== _emoteHover) { _emoteHover = n; _refreshEmoteFoot(); } };
    grid.onmouseleave = () => { if (_emoteHover) { _emoteHover = null; _refreshEmoteFoot(); } };
  }
}
function _refreshEmoteFoot() { const f = document.getElementById('vtt-emote-foot'); if (f) f.innerHTML = _emoteFootHtml(); }
function _renderEmotePickerIfOpen() { if (document.getElementById('vtt-emote-picker')?.classList.contains('open')) _renderEmotePicker(); }

export function prepareEmoteWheel(current) {
  _renderEmotePickerIfOpen();
  const warm = () => {
    if (!current() || document.hidden) return;
    for (const em of _wheelFavorites()) {
      if (!em.url) continue;
      const image = new Image();
      image.fetchPriority = 'low';
      image.decoding = 'async';
      image.src = em.url;
    }
  };
  if (window.requestIdleCallback) window.requestIdleCallback(warm, { timeout:2000 });
  else setTimeout(warm, 100);
}

function _wheelFavorites() {
  const byName = new Map(_emotes.map(e => [e.name, e]));
  return _getFavs().slice(0, _EMOTE_WHEEL_LIMIT).map(n => byName.get(n)).filter(Boolean);
}

// ── Onglets / émetteur / favoris ────────────────────────────────────
export function _vttEmoteTab(tab) {
  _stopOrdering();
  _emoteTab = tab;
  _emoteMenu = false;
  document.querySelector('#vtt-emote-picker .vtt-emote-emenu')?.remove();
  document.querySelector('#vtt-emote-picker .vtt-emote-emitter[aria-expanded]')?.setAttribute('aria-expanded', 'false');
  _refreshEmoteSearchResults();
}
export function _vttEmoteMenu() { _emoteMenu = !_emoteMenu; _renderEmotePicker(); }
export function _vttEmotePickEmitter(tokenId) { VS.emoteEmitterId = tokenId; _emoteMenu = false; _renderEmotePicker(); }

export function _vttToggleFav(name) {
  const favs = _getFavs();
  const idx = favs.indexOf(name);
  const had = idx >= 0;
  if (had) favs.splice(idx, 1); else favs.push(name);
  _setFavs(favs);
  const addedMessage = favs.length > _EMOTE_WHEEL_LIMIT
    ? `Ajoutée — la roue affiche les ${_EMOTE_WHEEL_LIMIT} premières`
    : favs.length <= _EMOTE_SHORTCUT_LIMIT
      ? `Ajoutée à la roue · touche ${favs.length}`
      : `Ajoutée à la roue · emplacement ${favs.length}`;
  showNotif(had ? 'Retirée de la roue' : addedMessage, 'info');
  _refreshEmoteSearchResults({ preserveScroll: true });
}

// ── Ouverture / fermeture. Le glisser démarre dans le panneau, donc la fermeture
// au clic extérieur reste compatible avec le dépôt d'une émote sur la carte. ──
export function _closeEmotePicker() {
  _stopOrdering();
  _emoteEndDrag();
  _emoteHover = null;
  const el  = document.getElementById('vtt-emote-picker');
  const btn = document.querySelector('.vtt-emote-trigger');
  el?.classList.remove('open');
  el?.setAttribute('aria-hidden', 'true');
  btn?.classList.remove('open');
  btn?.setAttribute('aria-expanded', 'false');
  _emoteMenu = false;
  if (_emoteCloseOutside) {
    document.removeEventListener('mousedown', _emoteCloseOutside, true);
    _emoteCloseOutside = null;
  }
  syncVttSessionDock();
}

export function _vttToggleEmotePicker() {
  const el  = document.getElementById('vtt-emote-picker');
  const btn = document.querySelector('.vtt-emote-trigger');
  if (!el) return;
  const willOpen = !el.classList.contains('open');
  if (willOpen) openVttSessionDockPanel('emote');
  const open = el.classList.toggle('open', willOpen);
  btn?.classList.toggle('open', open);
  btn?.setAttribute('aria-expanded', open ? 'true' : 'false');
  el.setAttribute('aria-hidden', open ? 'false' : 'true');
  if (open) {
    if (_emoteTab === 'fav' && !_getFavs().length) _emoteTab = 'all';
    _emoteMenu = false; _emoteJustOpened = true; _renderEmotePicker(); syncVttSessionDock();
    const closeOutside = event => {
      const float = document.querySelector('.vtt-emote-float');
      if (float && !float.contains(event.target)) _closeEmotePicker();
    };
    _emoteCloseOutside = closeOutside;
    requestAnimationFrame(() => {
      if (_emoteCloseOutside === closeOutside) document.addEventListener('mousedown', closeOutside, true);
    });
  }
  else _closeEmotePicker();
}

// Reflet de la dernière émote sur le bouton de la barre de session.
export function _updateEmoteTrigger(name) {
  if (name) _emoteLast = name;
  const btn = document.querySelector('.vtt-emote-trigger');
  if (!btn) return;
  const em = _emoteLast ? _emotes.find(e => e.name === _emoteLast) : null;
  btn.dataset.lastEmote = em?.name || '';
}

registerVttSessionDockPanel('emote', 'vtt-emote-picker', '.vtt-emote-trigger', _closeEmotePicker, 'open');

// ── Envoi (clic / roue / touche / geste) ────────────────────────────
// opts : { big, targetTokenId }
export async function _vttSendEmote(name, opts = {}) {
  const uid = STATE.user?.uid; if (!uid) return;
  const em = _emotes.find(e => e.name === name); if (!em) return;
  const tokenId = _emoteEmitterId();
  const token = tokenId ? VS.tokens[tokenId]?.data : null;
  if (!token || !_canControlToken(token, uid)) {
    showNotif('Sélectionne un token que tu contrôles pour envoyer une émote.', 'info');
    return;
  }
  const big = !!opts.big;
  const targetTokenId = (opts.targetTokenId && opts.targetTokenId !== tokenId) ? opts.targetTokenId : null;

  // Combo : même émote + émetteur + cible, non amplifié, fenêtre courte.
  const comboKey = `${tokenId}|${name}|${targetTokenId || ''}`;
  const now = Date.now();
  if (!big && _emoteCombo.key === comboKey && now - _emoteCombo.ts < 2600) _emoteCombo.count++;
  else _emoteCombo = { key: comboKey, count: 1, ts: now };
  _emoteCombo.ts = now;
  const count = _emoteCombo.count;

  _pushRecent(name);
  const ts = now;
  const key = `${uid}_${ts}`;
  // Affichage local immédiat (ancré au token émetteur).
  _showEmoteBubble(tokenId, em.url, name, key, { big, targetTokenId, remote: false, count });

  // Propagation temps réel. Une réaction n'embarque aucune identité textuelle :
  // le token d'origine suffit et aucune adresse de compte ne doit être exposée.
  _broadcastReaction(uid, {
    tokenId, emoteName: name, emoteUrl: em.url,
    pageId: VS.activePage?.id ?? null,
    createdAt: ts,
    big, targetTokenId: targetTokenId || null, count,
  });

  // Statistiques : compte l'émote (attribuée au personnage du token émetteur), chaque envoi.
  if (token.characterId) bumpEmote(token.characterId, _emoteTokenName(token), name);
  if (_emoteTab === 'rec' && document.getElementById('vtt-emote-picker')?.classList.contains('open')) {
    _refreshEmoteSearchResults({ preserveScroll:true });
  }

  _emoteLast = name;
}

// Quota : un combo (clics rapides) écrivait le doc de réaction à chaque clic,
// relu par chaque client. Le 1er clic part tout de suite, les suivants au plus
// toutes les 500 ms avec le compteur courant (les autres voient ×1 puis ×N).
const _REACTION_THROTTLE_MS = 500;
let _reactionLastWrite = 0, _reactionTimer = null, _reactionPending = null;

// Une rafale en attente appartient à la scène courante. Elle ne doit jamais
// migrer dans une autre aventure pendant le délai de regroupement.
export function resetSceneEmotes() {
  clearTimeout(_reactionTimer);
  _reactionTimer = _reactionPending = null;
  _reactionLastWrite = 0;
  _emoteCombo = {key:null, count:0, ts:0};
  _closeEmotePicker();
  VS.emoteEmitterId = null;
}
function _writeReaction(ref, payload) {
  _reactionLastWrite = Date.now();
  setDoc(ref, payload).catch(err => {
    console.error('[vtt] émote temps réel — écriture refusée. Vérifier vttEmoteReactions dans Firestore.', err);
  });
}
function _broadcastReaction(uid, payload) {
  const ref = _reactionRef(uid);
  const wait = _REACTION_THROTTLE_MS - (Date.now() - _reactionLastWrite);
  if (wait <= 0 && !_reactionTimer) { _writeReaction(ref, payload); return; }
  _reactionPending = { ref, payload };
  if (_reactionTimer) return;
  _reactionTimer = setTimeout(() => {
    _reactionTimer = null;
    const pending = _reactionPending; _reactionPending = null;
    if (pending) _writeReaction(pending.ref, pending.payload);
  }, Math.max(0, wait));
}

// Compat : ancien handler de clic sur une tuile → envoi normal.
export const _vttPickEmote = (name) => _vttSendEmote(name);

// ══════════════════════════════════════════════════════════════════════
// GESTES : clic / maintien (amplifié) / glisser (ciblé) + roue E + touches 1-8
// ══════════════════════════════════════════════════════════════════════
let _emoteGesturesInit = false;
let _EP = null;                                   // geste pointeur en cours (tuile)
let _emoteMouse = { x: innerWidth / 2, y: innerHeight / 2 };

const _emoteTyping = (e) => {
  const el = e.target;
  return !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
};
const _emoteInCanvas = () => !!document.getElementById('vtt-canvas-wrap')
  && !_EP && !document.querySelector('#modal-overlay.show,#vtt-finder,.vtt-ping-wheel');

function _emoteEndDrag() {
  if (!_EP) return;
  clearTimeout(_EP.timer);
  _EP.ghost?.remove();
  _EP.el?.classList.remove('charging', 'charged');
  try { _vttEmoteDropHalo(null); } catch { /* stage absent */ }
  _EP = null;
}

export function _initEmoteGestures() {
  if (_emoteGesturesInit) return;
  _emoteGesturesInit = true;

  // ── Pointerdown sur une tuile (délégué, scopé au picker ouvert) ──
  document.addEventListener('pointerdown', (e) => {
    if (_arrange || _EP || e.button !== 0 || !e.isPrimary || e.target.closest('.vtt-emote-star')) return;
    const picker = document.getElementById('vtt-emote-picker');
    if (!picker?.classList.contains('open')) return;
    const tile = e.target.closest('.vtt-emote-tile');
    if (!tile || !picker.contains(tile)) return;
    if (e.pointerType !== 'touch') e.preventDefault();
    _EP = { pointerId:e.pointerId, name: tile.dataset.emote, el: tile, x: e.clientX, y: e.clientY, big: false, drag: false, ghost: null, over: null };
    tile.classList.add('charging');
    _EP.timer = setTimeout(() => { if (!_EP) return; _EP.big = true; _EP.el.classList.add('charged'); _EP.ghost?.classList.add('big'); }, 450);
  }, true);

  // ── Déplacement : fantôme + hit-test Konva de la cible ──
  document.addEventListener('pointermove', (e) => {
    _emoteMouse = { x: e.clientX, y: e.clientY };
    if (_EP?.pointerId !== e.pointerId) return;
    if (!_EP.drag && Math.hypot(e.clientX - _EP.x, e.clientY - _EP.y) > 7) {
      _EP.drag = true;
      if (!_EP.big) { clearTimeout(_EP.timer); _EP.el.classList.remove('charging'); }
      const em = _emotes.find(x => x.name === _EP.name);
      _EP.ghost = document.createElement('div');
      _EP.ghost.className = 'vtt-emote-ghost' + (_EP.big ? ' big' : '');
      _EP.ghost.innerHTML = `<img src="${em?.url || ''}" alt=""><small>Lâche sur un token</small>`;
      document.body.appendChild(_EP.ghost);
    }
    if (!_EP.drag) return;
    _EP.ghost.style.left = e.clientX + 'px';
    _EP.ghost.style.top = e.clientY + 'px';
    const emitterId = _emoteEmitterId();
    const id = _vttTokenIdAtClient(e.clientX, e.clientY);
    const tgt = (id && id !== emitterId) ? id : null;
    if (tgt !== _EP.over) {
      _EP.over = tgt;
      _EP.ghost.classList.toggle('hit', !!tgt);
      try { _vttEmoteDropHalo(tgt); } catch { /* stage absent */ }
      const small = _EP.ghost.querySelector('small');
      if (small) small.textContent = tgt ? `→ ${VS.tokens[tgt]?.data?.name || '?'}` : 'Lâche sur un token';
    }
  }, true);

  document.addEventListener('pointercancel', e => {
    if (_EP?.pointerId === e.pointerId) _emoteEndDrag();
  }, true);
  document.addEventListener('pointerup', (e) => {
    if (_EP?.pointerId !== e.pointerId) return;
    const { name, big, drag, over } = _EP;
    _emoteEndDrag();
    if (drag) {
      if (over) _vttSendEmote(name, { big, targetTokenId: over });
      else showNotif('Glisse l\'émote sur un token pour le viser', 'info');
    } else {
      _vttSendEmote(name, { big });
    }
  }, true);

  // ── Roue (E maintenu) + touches 1-8 ──
  document.addEventListener('keydown', (e) => {
    if (_arrange || e.defaultPrevented || e.repeat || e.isComposing || e.shiftKey || _emoteTyping(e) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key.toLowerCase() === 'e') {
      if (!_emoteInCanvas()) return;
      e.preventDefault(); _emoteOpenWheel();
    } else if (digitKey(e)) {
      if (!_emoteInCanvas()) return;
      const n = _getFavs()[digitKey(e) - 1];
      if (n) { e.preventDefault(); _vttSendEmote(n); }
    }
  });
  window.addEventListener('blur', _emoteEndDrag);
}

// ── Roue rapide des 12 premiers favoris (raccourcis clavier sur les 8 premiers) ──
function _emoteOpenWheel() {
  const favs = _wheelFavorites();
  if (!favs.length) {
    if (!document.getElementById('vtt-emote-picker')?.classList.contains('open')) _vttToggleEmotePicker();
    showNotif('Ajoute une émote à tes favoris pour la retrouver dans la roue.', 'info');
    return;
  }
  const id = _emoteEmitterId();
  if (!id) { showNotif('Sélectionne un personnage pour envoyer une émote.', 'info'); return; }
  const name = _esc(_emoteTokenName(VS.tokens[id].data));
  const page = VS.activePage?.id;
  holdWheel({
    origin:_emoteMouse, key:'e', kind:'emote', size:Math.min(_EMOTE_WHEEL_MAX_SIZE, 330 + favs.length * 11),
    valid:() => _emoteInCanvas() && VS.activePage?.id === page && _emoteEmitterId() === id,
    choices:favs.map((em, i) => `<img src="${_esc(em.url)}" alt="${_esc(em.name)}" draggable="false">${i < _EMOTE_SHORTCUT_LIMIT ? `<kbd>${i + 1}</kbd>` : ''}`),
    center:i => `<strong>${name}</strong>${i === null ? '<b>Émotes</b><span>Souris ou ← → · relâche E</span>' :
      `<img src="${_esc(favs[i].url)}" alt=""><b>${_esc(favs[i].name)}</b><span>Relâche E</span>`}`,
    send:i => _vttSendEmote(favs[i].name),
  });
}

export async function _ouvrirGestionEmotes() {
  await _loadEmotes();
  const { openEmoteAdminModal } = await import('./vtt-emote-admin.js');
  await openEmoteAdminModal({
    emotes: _emotes,
    save: _saveEmotes,
    onSaved: _renderEmotePickerIfOpen,
  });
}
