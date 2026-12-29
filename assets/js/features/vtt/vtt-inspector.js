// ==============================================================================
// VTT — Inspecteur de token (panneau de détails de la sélection)
// ------------------------------------------------------------------------------
// Rend le panneau du token sélectionné (stats, PV/PM, CA, états, buffs, actions,
// équipement, sorts, inventaire). Lecture seule + boutons data-vtt-fn (résolus au
// clic). Extrait de vtt.js (cf. docs/vtt-decomposition.md). Imports circulaires
// runtime vers vtt.js (helpers combat/contrôle).
// ==============================================================================
import { VS } from './vtt-state.js';
import { isExtra } from './vtt-extras.js';
import { caChange, defenseCaption } from './vtt-defense.js';
import { summonExpired, effectRound, effectIsActive, effectTurnsLeft } from './vtt-effect-clock.js';
import { isInnateEffect } from './vtt-creature-uses.js';
import { domeStateText } from '../../shared/rune-states.js';
import { STATE } from '../../core/state.js';
import { isTurnFinished, canSignalTurn, finishTurnKey } from './vtt-turn-flags.js';
import { lastTurn, turnBrief } from './vtt-turn-brief.js';
import { _chatMsgs, turnReactionOptions } from './vtt-chat.js';
import { ACTION_KEYS } from './vtt-command-keys.js';
import { sceneFolders } from './vtt-scene-list.js';
import { sharedScene } from './vtt-scene-state.js';
import { PRESENCE_TTL_MS } from '../../shared/presence-ttl.js';
import { _esc, _searchIncludes, plural } from '../../shared/html.js';
import { textColor } from '../../shared/format.js';
import { statShort, calcGardeMax, STAT_META } from '../../shared/char-stats.js';
import { normalizeDiceSkills } from '../../shared/dice-skills.js';
import { prepareChecks, checkModeLabel } from './vtt-checks.js';
import { buildSelect } from './vtt-builds.js';
import { getCharacterDelegates } from '../../shared/character-state.js';
import { hpColor, _STAT_COLOR, _STAT_KEY } from './vtt-constants.js';
import { getDamageTypeById } from '../../shared/damage-types.js';
import { CR_STATS } from '../../shared/creature-rules.js';
import { creatureSheet, wireCreatureSheet } from './vtt-creature-sheet.js';
import { explainTokenStat, summarizeTokenEffects, tokenEffectTone } from '../../shared/token-effects-summary.js';
import { _live, tokenDisplayName } from './vtt-effective.js';
import { turnParticipants, creatureLineup, sceneRoster, sceneTokenSearch, tokenActiveEffects } from './vtt-token-visual.js';
import { _renderDicePanel } from './vtt-dice.js';
import { _vttPanelError } from './vtt-utils.js';
import { tokenPlayerNames, charactersWithoutPawn, controlledCharacterTokens, invocableCharacterTokens, resolveVttRollActor, VTT_ROLL_WITHOUT_TOKEN } from './vtt-token-control.js';
import { controlRelay, relaySelector } from '../../shared/control-relay.js';
import {
  _creaturePlays, creatureAuraPreview, creatureAimPreview, _canControlToken, _npcCombat, _tokenStatMod, terrainToken, terrainExposure, _conditionStatRollMode, _manualBuffVal, _signed,
  CONDITION_BY_ID, _resolveUidName, _getCombatMoveOrigin, _vttClearBuffs, _requestSceneCatalog, releaseCreatureView,
} from './vtt.js'; // circ. (runtime)

let _insTab = null;             // bulle ouverte : stats | effets | gerer | bestiaire
let _creatureSide = null;
// (Le panneau « Jets » a été fusionné dans le lanceur de dés du dock — vtt-dice.js.)
let _inspectorDirty = false;    // coalescing des rafales de snapshots → 1 render/tick
let _skillFilter = '';          // filtre live du panneau « Jets de compétences »
let _openResourceKey = null;    // PV / PM / Garde : reste ouvert pendant une série de réglages
let _resourceOutsideBound = false;
let _inspectorPopoverBound = false;
let _conditionPickerOpen = false;
let _manageSendOpen = false;
let _sendLoading = null;
let _sendFailure = false;
let _manageDelegateOpen = false;
let _purgeArmedUntil = 0;
let _purgeTimer = null;
let _lastAnimatedPopover = null;

const _INS_ICONS = {
  stats: '<path d="M5 20V11M12 20V5M19 20v-6"/>',
  effects: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6"/>',
  manage: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/>',
  move: '<path d="M13 4a1.6 1.6 0 110 .01M9 20l2.5-6 3 2.5V21M8 11l3-3 3.5 2 2.5 3.5M11.5 8L9.5 13"/>',
  shield: '<path d="M12 3l7 3v5.5c0 4.3-3 7.7-7 9.5-4-1.8-7-5.2-7-9.5V6z"/>',
  range: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
  sword: '<path d="M14.5 4H20v5.5L10 19.5 4.5 14z"/><path d="M7 16.5L3.5 20M5 12.5l6.5 6.5"/>',
  pin: '<path d="M12 21s-6-5.6-6-11a6 6 0 0112 0c0 5.4-6 11-6 11z"/><circle cx="12" cy="10" r="2.2"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 010 11H11"/>',
  reset: '<path d="M4 12a8 8 0 108-8H9"/><path d="M11 1L8 4l3 3"/>',
  book: '<path d="M4 5.5A2.5 2.5 0 016.5 3H20v15H6.5A2.5 2.5 0 004 20.5z"/><path d="M4 20.5A2.5 2.5 0 016.5 18H20v3H6.5"/>',
  sheet: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M3 3l18 18"/><path d="M10.6 5.1A10.4 10.4 0 0112 5c6.4 0 10 7 10 7a17.4 17.4 0 01-3.2 4.2M6.6 6.6C3.9 8.4 2 12 2 12s3.6 7 10 7c1.6 0 3-.4 4.3-1"/><path d="M9.9 9.9a3 3 0 004.2 4.2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4.5-6 8-6s7 2 8 6"/>',
  wand: '<path d="M4 20L15 9M14 4v2M18 6l-1.4 1.4M20 10h-2M12 8l4 4"/>',
  bag: '<path d="M5 8h14l-1 13H6z"/><path d="M9 8V6a3 3 0 016 0v2"/>',
  paw: '<circle cx="7" cy="10" r="2"/><circle cx="17" cy="10" r="2"/><circle cx="10" cy="5.5" r="1.8"/><circle cx="14" cy="5.5" r="1.8"/><path d="M8 17c0-2.5 1.8-4.5 4-4.5s4 2 4 4.5-1.8 3-4 3-4-.5-4-3z"/>',
  map: '<path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14M15 6v14"/>',
  out: '<path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  edit: '<path d="M4 20l1-4L16 5l3 3L8 19z"/>',
  dice: '<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9" r="1.2" fill="currentColor"/><circle cx="15" cy="15" r="1.2" fill="currentColor"/><circle cx="15" cy="9" r="1.2" fill="currentColor"/><circle cx="9" cy="15" r="1.2" fill="currentColor"/>',
  turn: '<path d="M20 12a8 8 0 11-3-6.2"/><path d="M20 4v5h-5"/>',
  finish: '<path d="M5 12l4 4L19 6"/><path d="M20 12v5a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3h7"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  chevron: '<path d="M9 6l6 6-6 6"/>',
  dots: '<circle cx="5.5" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
};

export function _insIcon(name, className = '') {
  return `<svg class="vtt-ins-icon${className ? ` ${className}` : ''}" viewBox="0 0 24 24" aria-hidden="true">${_INS_ICONS[name] || ''}</svg>`;
}

export function effectIcon(type, icon) {
  return type === 'ca' ? _insIcon('shield', 'vtt-armor-icon') : _esc(icon || '✨');
}

function _sendPages(t) {
  if (!_manageSendOpen) return '';
  const groups = sceneFolders(Object.values(VS.pages).filter(p => p.id !== t.pageId), VS.session?.pageFolderOrder || []);
  const pages = groups.flatMap(({folder,pages}) => pages.map(page => {
    const active = sharedScene(VS.session,page.id);
    const hint = [folder, active ? 'Joueurs' : ''].filter(Boolean).join(' · ');
    const title = page.name || 'Sans titre';
    return `<button type="button" data-vtt-fn="_vttMoveTokenToPage" data-vtt-args="${_esc(t.id)}|${_esc(page.id)}"
      title="Envoyer vers ${_esc(title)}${hint ? ' · ' + _esc(hint) : ''}">
      <span>${_esc(title)}${hint ? `<small>${_esc(hint)}</small>` : ''}</span>
      <b>Envoyer${_insIcon('out')}</b></button>`;
  }));
  const status = _sendLoading ? 'Chargement des scènes…' : _sendFailure ? 'Catalogue indisponible. Referme puis réessaie.'
    : !pages.length ? 'Aucune autre scène.' : 'Aucune scène correspondante.';
  return `<div class="vtt-manage-pages">
    ${pages.length > 5 ? '<input type="search" aria-label="Filtrer les destinations" placeholder="Scène ou dossier…" autocomplete="off">' : ''}
    <div class="vtt-destinations">${pages.join('')}<p role="status"${pages.length ? ' hidden' : ''}>${status}</p></div>
  </div>`;
}

function _wireDestinationSearch(el, previous) {
  const box = el.querySelector('.vtt-manage-pages input');
  if (!box) return;
  const list = el.querySelector('.vtt-destinations');
  function filter() {
    let count = 0;
    for (const button of list.querySelectorAll('button')) {
      button.hidden = !_searchIncludes(button.title, box.value.trim());
      if (!button.hidden) count++;
    }
    list.querySelector('p').hidden = count > 0;
    list.scrollTop = 0;
    _syncInspectorPopoverGeometry();
  }
  box.addEventListener('input', filter);
  box.value = previous?.value || '';
  if (box.value) filter();
  if (previous?.focused) {
    box.focus({preventScroll:true});
    box.setSelectionRange(previous.start, previous.end);
  }
  list.scrollTop = previous?.scroll || 0;
}

export function _renderInspectorSoon() {
  if (_inspectorDirty) return;
  _inspectorDirty = true;
  queueMicrotask(() => {
    _inspectorDirty = false;
    // Ne pas reconstruire le panneau pendant que le joueur tape dans le filtre de
    // compétences (perte de focus + reset). On diffère le rendu tant qu'il a le focus.
    if (document.activeElement?.matches?.('.vtt-skill-filter-input, .vtt-vital-input')) {
      document.activeElement.addEventListener('blur', _renderInspectorSoon, { once:true });
      return;
    }
    // Pour un joueur, le panneau peut présenter son personnage même avant une
    // sélection explicite. Le MJ reste piloté uniquement par la sélection.
    const t = VS.selected ? (VS.tokens[VS.selected]?.data ?? null) : _defaultInspectorToken(null);
    _renderInspector(t);
    // L'ouverture du HUD d'actions est volontairement explicite via le bouton Actions.
  });
}

// ── Frontière d'erreur par panneau VTT → vtt-utils.js (importé en haut) ───────

// Suit la dernière sélection rendue pour n'animer l'entrée de l'inspecteur QU'au
// changement de token (pas à chaque re-render dû à un +/- de PV, un tour, etc.).
let _insLastSelKey = null;

function _defaultInspectorToken(t) {
  if (t) return t;
  if (STATE.isAdmin) return null;              // MJ : panneau piloté par la sélection
  const uid = STATE.user?.uid; if (!uid) return null;
  const pageId = VS.activePage?.id;
  const controlled = controlledCharacterTokens(VS.tokens, token => _canControlToken(token, uid));
  const onPage = pageId ? controlled.filter(token => token.pageId === pageId && token.visible !== false) : [];
  // Un token en réserve ne doit pas apparaître comme s'il était déjà posé :
  // l'état vide du pupitre propose alors explicitement de l'invoquer.
  return onPage.find(token => {
    const character = VS.characters[token.characterId];
    return character?.uid === uid && character?.isDefault;
  }) || onPage.find(token => VS.characters[token.characterId]?.uid === uid)
    || onPage.find(token => VS.characters[token.characterId]?.isDefault)
    || onPage[0] || null;
}

function _wireResourceEditors(el) {
  const editors = [...el.querySelectorAll('details.vtt-resource[data-resource]')];
  editors.forEach(editor => editor.addEventListener('toggle', () => {
    const key = editor.dataset.resource || null;
    if (editor.open) {
      _openResourceKey = key;
      editors.forEach(other => { if (other !== editor) other.open = false; });
    } else if (_openResourceKey === key) {
      _openResourceKey = null;
    }
  }));

  if (_resourceOutsideBound) return;
  _resourceOutsideBound = true;
  document.addEventListener('pointerdown', event => {
    const openEditor = document.querySelector('#vtt-inspector details.vtt-resource[open]');
    if (!openEditor || openEditor.contains(event.target)) return;
    _openResourceKey = null;
    openEditor.open = false;
  }, true);
}

export function _syncInspectorPopoverGeometry() {
  if (!_insTab) return;
  const panel = document.querySelector('#vtt-inspector .vtt-fiche-panel');
  const fiche = document.querySelector('#vtt-inspector .vtt-fiche');
  const dock = document.querySelector('.vtt-fiche-dock');
  const anchor = document.querySelector(`#vtt-inspector [data-ins-anchor="${_insTab || ''}"]`);
  if (!panel || !fiche || !dock || !anchor) return;
  const topbar = document.querySelector('.vtt-band, .vtt-toolbar, .vtt-topbar, .vtt-session-bar');
  // Les scènes, l’ordre d’initiative et le journal réduisent la surface réelle.
  const canvas = document.getElementById('vtt-canvas-wrap')?.getBoundingClientRect();
  const usefulTop = Math.max(8, topbar?.getBoundingClientRect?.().bottom || 8, (canvas?.top || 0) + 6);
  const left = (canvas?.left || 0) + 6;
  // La palette passe de une à deux colonnes lorsque la carte manque de hauteur.
  const rail = document.getElementById('vtt-tool-rail')?.getBoundingClientRect();
  const edge = (canvas?.right || window.innerWidth) - 6;
  const right = rail?.width && rail.left > left ? Math.min(edge, rail.left - 6) : edge;
  const widths = { stats:340, effets:340, gerer:310, bestiaire:448 };
  const width = Math.max(0, Math.min(widths[_insTab] || 340, right - left));
  const ficheRect = fiche.getBoundingClientRect();
  const dockRect = dock.getBoundingClientRect();
  const anchorRect = anchor.getBoundingClientRect();
  const anchorCenter = anchorRect.left + anchorRect.width / 2;
  // Décider une seule fois à l’ouverture : le pion cliqué reste visible,
  // les flèches ne changent pas de côté au fil des exemplaires.
  if (_insTab === 'bestiaire' && !_creatureSide && canvas && VS.stage) {
    const shape = VS.tokens[VS.selected]?.shape;
    const pawnX = shape ? canvas.left + VS.stage.x() + shape.x() * VS.stage.scaleX() : left;
    _creatureSide = pawnX > (left + right) / 2 && right - left - width >= 150 ? 'left' : 'right';
  }
  const viewportLeft = _insTab === 'bestiaire' ? (_creatureSide === 'left' ? left : right - width)
    : Math.max(left, Math.min(right - width, anchorCenter - width / 2));
  const above = ficheRect.top - usefulTop - 12;
  // Sous le format d'une fiche lisible, recouvrir temporairement le
  // pupitre au lieu de n'afficher que les jauges au-dessus des actions.
  const overlay = above < (_insTab === 'bestiaire' ? 450 : 176);
  panel.classList.toggle('is-overlay', overlay);
  panel.style.width = `${width}px`;
  panel.style.left = `${Math.round(viewportLeft - dockRect.left)}px`;
  panel.style.bottom = overlay ? '0px' : `${Math.round(dockRect.bottom - ficheRect.top + 12)}px`;
  const available = Math.max(0, Math.floor(overlay ? dockRect.bottom - usefulTop : above));
  panel.style.setProperty('max-height', available + 'px', 'important');
  panel.classList.toggle('is-short', available < 335);
  panel.style.setProperty('--ax', `${Math.max(18, Math.min(width - 18, anchorCenter - viewportLeft))}px`);
}

function _closeInspectorPopoverDom() {
  _insTab = null;
  _creatureSide = null;
  _conditionPickerOpen = false;
  _manageSendOpen = false;
  _manageDelegateOpen = false;
  _lastAnimatedPopover = null;
  document.querySelector('#vtt-inspector .vtt-fiche-panel')?.remove();
  document.querySelectorAll('#vtt-inspector [data-ins-anchor]:is(.active,[aria-expanded=true])').forEach(anchor => {
    anchor.classList.remove('active');
    anchor.setAttribute('aria-expanded', 'false');
  });
}

export function closeTurnBrief() {
  if (_insTab === 'tour') _closeInspectorPopoverDom();
}

function _wireInspectorPopover() {
  if (_insTab) requestAnimationFrame(_syncInspectorPopoverGeometry);
  if (_inspectorPopoverBound) return;
  _inspectorPopoverBound = true;
  document.addEventListener('pointerdown', event => {
    if (!_insTab || event.target.closest('#vtt-inspector .vtt-fiche-panel, #vtt-inspector [data-ins-anchor]')) return;
    _closeInspectorPopoverDom();
    releaseCreatureView(event);
  }, true);
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !_insTab) return;
    if (_conditionPickerOpen) {
      _conditionPickerOpen = false;
      const t = VS.selected ? (VS.tokens[VS.selected]?.data ?? null) : _defaultInspectorToken(null);
      _renderInspector(t);
      return;
    }
    _insTab = null;
    _lastAnimatedPopover = null;
    const t = VS.selected ? (VS.tokens[VS.selected]?.data ?? null) : _defaultInspectorToken(null);
    _renderInspector(t);
  });
}

export function _vttInsFilterConditionPicker(value = '') {
  document.querySelectorAll('#vtt-inspector .vtt-condition-pick').forEach(button => {
    button.hidden = !_searchIncludes(button.dataset.search || '', value);
  });
}
// Les mêmes modificateurs servent au pupitre et au rechargement de l'historique.
export function _prepareTokenChecks(token) {
  const character = token?.characterId ? VS.characters[token.characterId] : null;
  return prepareChecks(character, {
    mode:VS.rollMode || 'normal', bonus:VS.rollBonus || 0,
    statMod:key => token ? _tokenStatMod(token,key) : 0,
    conditionMode:key => token ? _conditionStatRollMode(token,key,'check') : '',
  });
}

function _abilityChoices(token, check = _prepareTokenChecks(token)) {
  if (!token?.characterId || !VS.characters[token.characterId]) return [];
  return STAT_META.map(({ key, label }) => {
    const stat = statShort(key).toUpperCase();
    const { mod, totalModifier, effectiveRollMode, armorRollMode, conditionRollMode } = check(key,label,true);
    return { name:label, stat, modStr:_signed(mod), statColor:_STAT_COLOR[stat], totalModifier, effectiveRollMode, armorRollMode, conditionRollMode };
  });
}
function _canUndoMovement(t) {
  const origin = _getCombatMoveOrigin(t);
  return !!origin && origin.round === (VS.session?.combat?.round ?? 0)
    && origin.pageId === (t.pageId || VS.activePage?.id || null);
}

function _manualBadge(t, key) {
  const value = _manualBuffVal(t, key);
  return value ? `<sup class="${value > 0 ? 'positive' : 'negative'}">${value > 0 ? '+' : ''}${value}</sup>` : '';
}

function _moveReadout(t, base = 6) {
  const combat = !!VS.session?.combat?.active;
  const max = combat ? base + (t.bonusMvt || 0) : base;
  const left = Math.max(0, max - (t.movedCells || 0));
  const color = textColor(left === 0 ? '#f87171' : left <= 2 ? '#f59e0b' : '#4ade80');
  return `${combat ? _insIcon('move') : ''}<b${combat ? ` style="color:${color}"` : ''}>${combat ? `${left}<small>/${max}</small>` : max}${_manualBadge(t,'vitesse')}</b><em>${combat ? 'cases' : 'Dépl.'}</em>`;
}

// Un pas ne change ni l'identité, ni le lanceur de dés, ni la fiche ouverte.
// Préserver les champs actifs et les raccourcis sous le pointeur.
export function patchMovementReadout(t) {
  const panel = document.getElementById('vtt-inspector');
  if (!t || panel?.dataset.tokenId !== t.id || _insTab === 'stats' || _insTab === 'tour' || VS.selectedMulti.size > 1) return false;
  const value = panel.querySelector('.vtt-fiche-readouts > span:first-child');
  const controls = panel.querySelector('.vtt-turn-controls .vtt-turn-state');
  if (!value || !!controls !== !!VS.session?.combat?.active || !_canControlToken(t)) return false;
  if (!controls) return true;
  value.innerHTML = _moveReadout(t, _live(t).displayMovement ?? 6);
  const undo = _canUndoMovement(t);
  if (!!controls.querySelector('[data-vtt-fn="_vttUndoMove"]') !== undo) controls.outerHTML = _moveUndo(t,undo);
  return true;
}

function _moveUndo(token, canUndo) {
  return `<div class="vtt-turn-state"${canUndo ? '' : ' hidden'}>
    ${canUndo ? `<button type="button" data-vtt-fn="_vttUndoMove" data-vtt-args="${_esc(token.id)}" title="Annuler mon déplacement" aria-label="Annuler mon déplacement">${_insIcon('undo')}</button>` : ''}
  </div>`;
}

function _turnFilters(token) {
  const flag = (field, kind, label) => {
    const used = !!token[field];
    const hint = `Filtrer : ${kind === 'bonus' ? 'Action bonus' : label} · ${used ? 'utilisée' : 'disponible'}`;
    return `<button type="button" class="vtt-turn-filter" data-vtt-fn="_vttActBarCat" data-vtt-args="${_esc(token.id)}|${kind}"
      title="${hint}" aria-label="${hint}"><span class="${used ? 'spent' : ''}"><i></i>${label}</span></button>`;
  };
  return `<div class="vtt-turn-state" aria-label="Disponibilité ce tour">
    ${flag('attackedThisTurn','action','Action')}${flag('bonusActionThisTurn','bonus','Bonus')}${flag('reactionThisTurn','reaction','Réaction')}
  </div>`;
}

function _turnBriefHtml(token, live, effects) {
  const combat = VS.session.combat;
  const mark = lastTurn(STATE.adventure?.id + ':' + STATE.user?.uid, token.id, combat);
  const rows = turnBrief(_chatMsgs,token,combat,mark);
  const { shields, reactions } = turnReactionOptions(token);
  const move = Math.max(0, (live.displayMovement ?? 6) + (token.bonusMvt || 0) - (token.movedCells || 0));
  const heading = mark ? 'Depuis ta fin de tour' : combat.round > 1 ? 'Les deux derniers rounds' : 'Ce round';
  return `<div class="vtt-turn-brief">
    ${_turnFilters(token)}
    <div class="vtt-brief-move">${_insIcon('move')}${plural(move,'case')} de déplacement restante${move > 1 ? 's' : ''}</div>
    ${effects.length ? `<button type="button" class="vtt-brief-states" data-vtt-fn="_vttInsTab" data-vtt-args="effets">
      <b>Effets actifs →</b>${effects.map(e => `<span>${_esc(e.label)}${e.remaining != null ? ' · ' + (e.remaining <= 1 ? 'dernier tour' : plural(e.remaining,'tour')) : ''}</span>`).join('')}
    </button>` : ''}
    <h4>${heading}</h4>
    ${rows.map(m => {
      const shield=shields.get(m.id);
      return `<div class="vtt-brief-event"><span>${_esc(m.label)}</span><b class="${m.tone || ''}">${_esc(m.result)}</b></div>
        ${shield || reactions.has(m.id) ? `<div class="vtt-brief-offer">
        ${shield ? `<button type="button" data-vtt-fn="_vttShieldCancelAttack" data-vtt-args="${_esc(m.id)}">${_esc(shield.name)} · +${shield.hp} PV · ${_esc(shield.price)}</button>` : ''}
        ${reactions.has(m.id) ? `<button type="button" data-vtt-fn="_vttOpenReactions" data-vtt-args="${_esc(m.id)}">Choisir une réaction →</button>` : ''}
      </div>` : ''}`;
    }).join('')
      || '<small>Aucun événement reçu dans le journal récent.</small>'}
  </div>`;
}

function _finishButton(token, name, compact = false) {
  const combat = VS.session?.combat;
  // Appel uniquement depuis la fiche d'un pion contrôlable. Ne pas basculer
  // sur le pion d'un autre joueur quand la sélection change.
  if (!canSignalTurn(token, combat, VS.activePage?.id, true)) return '';
  const done = isTurnFinished(token, combat);
  const label = done ? 'Reprendre' : 'Fin de tour';
  const hint = done ? 'Annuler la fin du tour' : 'Signaler que le tour est terminé';
  return `<button type="button" class="${compact ? 'vtt-pocket-finish' : 'vtt-finish-turn'}" data-vtt-fn="_vttFinishTurn"
      data-vtt-args="${_esc(token.id)}|${finishTurnKey(combat)}|${done}"
      aria-pressed="${done}" aria-label="${label} · ${_esc(name)}" aria-keyshortcuts="Space"
      title="${hint} · ${_esc(name)} (Espace)">
    ${_insIcon(done ? 'undo' : 'finish')}<b>${label}</b><kbd aria-hidden="true">Espace</kbd>
  </button>`;
}

// Attaquer vise directement si le choix est unique. On conserve les
// contrôles de portée, de ressources, de recharge et de deck du moteur.
function _actionChoices(token, name, canUndo) {
  if (VS.session?.combat?.active) {
    const hint = 'Choisir une action · A : attaquer, S : sorts, O : objets, B : manœuvres';
    return `<section class="vtt-turn-controls" aria-label="Actions de ${_esc(name)}">
      ${_moveUndo(token, canUndo)}
      <button class="vtt-act-open" type="button" data-vtt-fn="_vttActBarCat" data-vtt-args="${_esc(token.id)}|all"
        title="${hint}" aria-label="Agir · ${_esc(name)}" aria-controls="vtt-action-hud">
        <svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-swords"/></svg>Agir
      </button>
    </section>`;
  }
  const button = (cat, label, icon) => `<button type="button" data-vtt-fn="_vttActBarCat" data-vtt-args="${_esc(token.id)}|${cat}" aria-keyshortcuts="${ACTION_KEYS[cat]}" title="${label} · ${ACTION_KEYS[cat]}" aria-label="${label} · ${_esc(name)}">
    ${_insIcon(icon)}${label}<kbd aria-hidden="true">${ACTION_KEYS[cat]}</kbd></button>`;
  return `<section class="vtt-turn-controls" aria-label="Actions de ${_esc(name)}">
    <div class="vtt-play-actions">
      ${button('weapons','Attaquer','sword')}
      ${token.characterId || token.npcId ? button('spells','Sorts','wand')
        : token.summonActions?.length || VS.bestiary[token.beastId]?.actions?.length ? button('spells','Pouvoirs','wand') : ''}
      ${token.characterId ? button('items','Objets','bag') : ''}
      ${button('basic','Manœuvres','move')}
    </div>
  </section>`;
}

function _renderActorTray(activeId) {
  const tray = document.getElementById('vtt-actor-tray');
  if (!tray) return;
  const pageId = VS.activePage?.id;
  const tokens = pageId ? controlledCharacterTokens(VS.tokens, token => token.pageId === pageId
    && (STATE.isAdmin || token.visible !== false) && _canControlToken(token)) : [];
  tray.hidden = tokens.length < 2;
  const html = tokens.map(token => {
    const live = _live(token);
    const name = _esc(live.displayName || token.name || 'Personnage');
    const src = live.displayImage || token.imageUrl;
    const current = VS.session?.combat?.active && token.id === VS.session.combat.activeTokenId;
    const done = isTurnFinished(token, VS.session?.combat);
    const hint = name + (token.visible === false ? ' · Masqué' : done ? ' · Tour terminé' : current ? ' · Tour actif' : '');
    return `<button type="button" class="${done ? 'done' : ''}" aria-label="${hint}" aria-pressed="${token.id === activeId}" title="${hint}" aria-current="${current ? 'step' : 'false'}"
      data-vtt-fn="_vttSelectFromTray" data-vtt-args="${_esc(token.id)}">
      ${src ? `<img src="${_esc(src)}" alt="">` : _insIcon('user')}<span>${name}</span></button>`;
  }).join('');
  const visible = tray.hidden ? '' : html;
  if (tray._lastHtml === visible) return;
  tray._lastHtml = visible;
  const offset = tray.scrollLeft;
  tray.innerHTML = visible;
  tray.scrollLeft = offset;
  const selected = tray.querySelector('[aria-pressed=true]');
  if (selected) {
    const x = selected.offsetLeft;
    if (x < offset || x + selected.offsetWidth > offset + tray.clientWidth) tray.scrollLeft = x - 5;
  }
}

// Le pupitre peut rester replié : les commandes de sélection n'occupent
// alors qu'une ligne, sans ouvrir la liste ni rogner la carte.
function syncGroupActions() {
  const bar = document.getElementById('vtt-group-actions');
  if (!bar) return;
  const tokens = STATE.isAdmin && VS.activePage && VS.selectedMulti.size > 1
    ? [...VS.selectedMulti].map(id => VS.tokens[id]?.data).filter(t => t?.pageId === VS.activePage.id)
    : [];
  bar.hidden = tokens.length < 2;
  if (bar.hidden) return;
  const html = groupButtons(tokens);
  if (bar._markup !== html) {
    bar.innerHTML = html;
    bar._markup = html;
  }
}

function groupButtons(tokens) {
  const hidden = tokens.filter(t => t.visible === false).length;
  const visible = tokens.length - hidden;
  const button = (cmd, icon, label, count) => `<button type="button" data-vtt-fn="_vttGroupAction"
    data-vtt-args="$this" data-group-cmd="${cmd}" ${count === 0 ? 'disabled' : ''}>
    ${_insIcon(icon)}${label}${count != null ? ` <b>${count}</b>` : ''}</button>`;
  return button('reveal', 'eye', 'Révéler', hidden)
    + button('hide', 'eyeoff', 'Masquer', visible)
    + button('condition', 'plus', 'État');
}

// Le MJ retrouve et sélectionne n’importe quel pion posé. Un joueur sans
// sélection ne voit ici que ses propres personnages, jamais le bestiaire du MJ.
function _sceneRoster(el, multi = false) {
  const page = VS.activePage;
  const previous = el.querySelector('#vtt-idle-roster');
  // Le pupitre replié n'a besoin que de son ancre CSS. La liste, parfois
  // très longue, est construite à l'ouverture, sur l'état courant de la table.
  if (document.getElementById('vtt-pocket')?.getAttribute('aria-expanded') === 'false') {
    if (!previous) el.innerHTML = '<section class="vtt-roster" id="vtt-idle-roster"></section>';
    return;
  }
  const tokens = page ? Object.values(VS.tokens).map(entry => entry.data).filter(t =>
    t?.pageId === page.id && (!multi || VS.selectedMulti.has(t.id))
      && (STATE.isAdmin || (t.visible !== false && _canControlToken(t)))) : [];
  const count = tokens.length;
  const canInvoke = page && !STATE.isAdmin && invocableCharacterTokens(
    VS.tokens, page.id, token => _canControlToken(token),
  ).length > 0;
  const canRequest = page && !STATE.isAdmin && !count && !canInvoke &&
    charactersWithoutPawn(VS.characters,VS.tokens,STATE.user?.uid,page.id).length > 0;
  const now = Date.now();
  const sorted = sceneRoster(tokens, page?.id, tokenDisplayName);
  const sceneGroups = [
    ['Personnages', sorted.filter(({token:t}) => t.type === 'player' || t.characterId)],
    ['PNJ', sorted.filter(({token:t}) => !t.characterId && t.type === 'npc')],
    ['Adversaires', sorted.filter(({token:t}) => !t.characterId && t.type === 'enemy')],
    ['Autres', sorted.filter(({token:t}) => !t.characterId && !['player','npc','enemy'].includes(t.type))],
  ];
  const renderRow = ({token,base,ordinal}) => {
    const live = _live(token);
    const character = VS.characters[token.characterId];
    const uid = token.ownerId || character?.uid;
    const online = uid && VS.presence?.[uid] && now - (VS.presence[uid].lastSeen || 0) < PRESENCE_TTL_MS;
    const owner = token.type === 'player'
      ? tokenPlayerNames(token, VS.characters, STATE.adventure, VS.presence).active : '';
    const name = _esc(ordinal == null ? live.displayName || token.name || 'Sans nom' : base + ' ' + ordinal);
    const src = live.displayImage || token.imageUrl;
    const known = Number.isFinite(+live.displayHp) && live.displayHp != null && +live.displayHpMax > 0;
    const percent = known ? Math.max(0, Math.min(100, 100 * live.displayHp / live.displayHpMax)) : 0;
    const current = VS.session?.combat?.active && token.id === VS.session.combat.activeTokenId;
    const detail = [current && 'Tour actif', token.visible === false && 'Masqué', owner].filter(Boolean).join(' · ');
    return `<button type="button" class="vtt-roster-person${current ? ' is-turn' : ''}"
      data-vtt-fn="_vttSelectFromTray" data-vtt-args="${_esc(token.id)}" data-ordinal="${ordinal ?? ''}" title="Centrer sur ${name}">
      <span class="vtt-roster-face">${src ? `<img src="${_esc(src)}" alt="" decoding="async" loading="lazy">` : _insIcon('user')}
        ${online ? '<i title="En ligne"></i>' : ''}</span>
      <span class="vtt-roster-id"><b>${name}</b>${detail ? `<small>${_esc(detail)}</small>` : ''}</span>
      ${token.visible === false ? `<span class="vtt-roster-concealed" aria-label="Masqué aux joueurs">${_insIcon('eyeoff')}</span>` : ''}
      ${known ? `<span class="vtt-roster-hp${percent <= 25 ? ' is-low' : ''}">
        <span>${+live.displayHp}<small> / ${+live.displayHpMax} PV</small></span><i style="--health:${percent}%"></i>
      </span>` : ''}
    </button>`;
  };
  const groups = sceneGroups.filter(([,group]) => group.length);
  const items = groups.flatMap(([,group]) => group);
  const previousSearch = previous?.querySelector('#vtt-roster-search');
  const sameScene = previous?.dataset.scene === page?.id;
  const query = sameScene ? previousSearch?.value || '' : '';
  const searchable = count >= 8 || !!query;
  const html = `<section class="vtt-roster" id="vtt-idle-roster">
    <header><h3>${multi ? 'Sélection' : 'Sur la scène'}${count ? `<span>${count}</span>` : ''}</h3>
      ${STATE.isAdmin && page && !multi ? `<button type="button" data-vtt-fn="_vttDistributionToggle">${_insIcon('plus')} Placer</button>` : ''}
    </header>
    ${multi && STATE.isAdmin && count > 1
      ? `<div class="vtt-group-controls" role="group" aria-label="Actions sur la sélection">${groupButtons(tokens)}</div>`
      : multi ? '<p>Déplace un pion pour déplacer la sélection.</p>' : ''}
    ${!count ? `<p>${!page ? 'Aucune scène active.' : STATE.isAdmin ? 'Place les personnages et les créatures sur la carte.' : canInvoke ? 'Place ton personnage sur la carte pour accéder à sa fiche.' : 'Aucun personnage à contrôler sur cette scène.'}</p>` : ''}
    ${canInvoke ? `<button type="button" class="vtt-empty-invoke" data-vtt-fn="_vttInvokeMyToken">${_insIcon('plus')} Placer mon personnage</button>` : ''}
    ${canRequest ? `<button type="button" class="vtt-empty-invoke" data-vtt-fn="_vttMyTeam">Demander mon pion</button>` : ''}
    ${searchable ? '<input type="search" id="vtt-roster-search" autocomplete="off" placeholder="Nom, numéro, joueur…" aria-label="Filtrer les pions de la scène">' : ''}
    <div class="vtt-roster-scroll"></div>
    <p data-roster-empty role="status" hidden>Aucun pion ne correspond.</p>
  </section>`;
  const source = JSON.stringify([html, groups.map(([name,group]) => [name,group.map(row => row.token.id)])]);
  const rows = items.map(renderRow);
  if (sameScene && previous?._source === source) {
    // Une mise à jour des PV ne doit pas remplacer la recherche ni les autres pions.
    let changed = false;
    previous._buttons.forEach((button,i) => {
      if (previous._rows[i] === rows[i]) return;
      const template = document.createElement('template');
      template.innerHTML = rows[i];
      const next = template.content.firstElementChild;
      button.title = next.title;
      button.dataset.ordinal = next.dataset.ordinal;
      button.classList.toggle('is-turn', next.classList.contains('is-turn'));
      button.replaceChildren(...next.childNodes);
      changed = true;
    });
    previous._rows = rows;
    if (changed && query) _filterSceneRoster(previous, query);
    return;
  }
  const editing = previousSearch && previousSearch === document.activeElement;
  const offset = sameScene ? previous?.querySelector('.vtt-roster-scroll')?.scrollTop || 0 : 0;
  let index = 0;
  el.innerHTML = html;
  const root = el.firstElementChild;
  const scroll = root.querySelector('.vtt-roster-scroll');
  scroll.innerHTML = groups.map(([name, group]) =>
    `<section><h4>${name}<span>${group.length}</span></h4>${group.map(() => rows[index++]).join('')}</section>`
  ).join('');
  root.dataset.scene = page?.id || '';
  root._source = source;
  root._rows = rows;
  root._buttons = scroll.querySelectorAll('.vtt-roster-person');
  const search = root.querySelector('#vtt-roster-search');
  if (search) {
    search.value = query;
    if (query) _filterSceneRoster(root, query);
    if (editing) {
      search.focus({preventScroll:true});
      search.setSelectionRange(previousSearch.selectionStart,previousSearch.selectionEnd);
    }
    search.oninput = () => { _filterSceneRoster(root, search.value); scroll.scrollTop = 0; };
    search.onkeydown = e => {
      if (e.isComposing || !['Enter','ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      const matches = scroll.querySelectorAll('button:not([hidden])');
      if (matches.length === 1 && e.key === 'Enter') matches[0].click();
      else matches[0]?.focus();
    };
  }
  if (offset) scroll.scrollTop = offset;
}

function _filterSceneRoster(root, query) {
  const search = sceneTokenSearch(query);
  let total = 0;
  root.querySelectorAll('.vtt-roster-scroll section').forEach(section => {
    let count = 0;
    for (const button of section.querySelectorAll('button')) {
      const match = search(button.querySelector('.vtt-roster-id').textContent,
        button.dataset.ordinal ? Number(button.dataset.ordinal) : null);
      if (match) count++;
      button.hidden = !match;
    }
    section.hidden = !count;
    section.querySelector('h4 span').textContent = count;
    total += count;
  });
  root.querySelector('[data-roster-empty]').hidden = total !== 0;
}

export function refreshSceneRoster() {
  syncGroupActions();
  const panel = document.getElementById('vtt-idle-roster');
  if (panel?.parentElement) _sceneRoster(panel.parentElement, VS.selectedMulti.size > 1);
}

function _syncPocketBar(t) {
  syncGroupActions();
  const button = document.getElementById('vtt-pocket');
  if (!button) return;
  const multi = VS.selectedMulti.size > 1;
  const live = t && !multi && _live(t);
  const title = multi ? `${VS.selectedMulti.size} pions` : live?.displayName || t?.name || 'Sur la scène';
  const face = live?.displayImage || (!multi && t?.imageUrl);
  const pocketEnd = document.getElementById('vtt-pocket-end');
  if (pocketEnd) {
    const observe = !STATE.isAdmin && t?.beastId && !multi && t.visible !== false;
    const html = t && !multi && _canControlToken(t) ? _finishButton(t, title, true)
      : observe ? `<button type="button" class="vtt-pocket-carnet" data-vtt-fn="_vttOpenCarnet" data-vtt-args="$this" data-token="${_esc(t.id)}" data-carnet="${_esc(t.beastId)}">${_insIcon('book')}<b>Carnet</b></button>` : '';
    if (pocketEnd._content !== html) {
      pocketEnd._content = html;
      pocketEnd.innerHTML = html;
    }
  }
  const known = live && live.displayHp != null && live.displayHpMax > 0;
  const portrait = face ? `<img src="${_esc(face)}" alt="">` : _insIcon('user');
  const stats = [];
  if (known) stats.push(`${+live.displayHp}/${+live.displayHpMax} PV`);
  if (live && (live.caBadge !== '?' || live.caAdjustment || t.beastId)) {
    const tone = live.caAdjustment < 0 ? 'negative' : live.caAdjustment > 0 ? 'positive' : '';
    stats.push(`CA ${_esc(live.caBadge)}${tone ? ` <b class="${tone}">${caChange(live.caAdjustment)}</b>` : ''}`);
  }
  const round = effectRound(VS.session?.combat);
  const count = live && [...(terrainToken(t)?.conditions || []), ...(t.buffs || [])].filter(effect => !isInnateEffect(effect) && effectIsActive(effect, round)).length;
  if (count) stats.push(plural(count, 'effet'));
  const info = stats.length ? `<span>${stats.join(' · ')}</span>` : '';
  const label = `${portrait}<strong>${_esc(title)}${info}</strong>
    <small>${t && !multi ? 'Fiche' : 'Voir'}</small>${_insIcon('chevron','pocket-caret')}`;
  if (button._content !== label) {
    button._content = label;
    button.title = title;
    button.innerHTML = label;
    button.setAttribute('aria-label', [title, button.querySelector('strong span')?.textContent].filter(Boolean).join(', '));
  }
}

function _creatureSteps(actor) {
  const pack = creatureLineup(Object.values(VS.tokens).map(entry => entry.data), actor, tokenDisplayName);
  const position = pack.findIndex(row => row.token.id === actor.id);
  if (position < 0 || pack.length < 2) return '';
  const arrow = offset => {
    const row = pack[(position + offset + pack.length) % pack.length];
    const label = (offset < 0 ? 'Précédente' : 'Suivante') + ' : ' + _esc(row.full)
      + (row.token.visible === false ? ' (masquée)' : '');
    return `<button type="button" data-vcd-step="${offset}" data-vtt-fn="_vttSelectFromTray"
      data-vtt-args="${_esc(row.token.id)}|creature" aria-label="${label}" title="${label}">${_insIcon('chevron')}</button>`;
  };
  return `<div class="vcd-steps" role="group" aria-label="Exemplaires de la même créature sur cette scène">
    ${arrow(-1)}<output title="${position + 1} sur ${pack.length} sur cette scène">${pack[position].ordinal != null
      ? 'N° ' + pack[position].ordinal : `${position + 1}/${pack.length}`}</output>${arrow(1)}</div>`;
}

// Mettre à jour uniquement les cibles quand un autre pion se déplace.
export function refreshCreatureReach() {
  if (!STATE.isAdmin || _insTab !== 'bestiaire') return;
  const panel = document.querySelector('#vtt-inspector .vcd');
  const slots = panel?.querySelectorAll('section:not([hidden]) [data-vcd-aura]');
  const choices = panel?.querySelectorAll('section:not([hidden]) details[open] [data-vcd-direct]');
  if (!slots?.length && !choices?.length) return;
  const owner = VS.tokens[panel.dataset.actor]?.data;
  if (!owner || owner.pageId !== VS.activePage?.id) return;
  const turn = effectRound(VS.session?.combat) + 1;
  const targets = turnParticipants(VS.tokens, owner.pageId, true);
  for (const slot of choices) {
    const aim = creatureAimPreview(owner,slot._option,targets);
    if (!aim) continue;
    const label = aim.friendly ? 'Alliés' : 'Adversaires';
    const none = aim.friendly ? 'Aucun allié à portée' : 'Aucun adversaire à portée';
    _paintCreatureReach(slot,owner,aim.hits,label + ' à portée',none);
  }
  if (!slots.length) return;
  const hits = creatureAuraPreview(owner, turn, targets);
  for (const slot of slots) {
    const affected = new Map(hits.filter(h => h.aura.index === Number(slot.dataset.vcdAura))
      .map(h => [h.target.id,h.target]));
    const idle = _live(owner)?.displayHp <= 0 ? 'Inactive · K.O.'
      : summonExpired(owner,turn) ? 'Dissipation au prochain tour'
        : 'Aucune cible à portée';
    _paintCreatureReach(slot,owner,Array.from(affected.values(),target=>({target})),'À portée',idle);
  }
}

function _paintCreatureReach(slot, owner, hits, label, idle) {
  const html = hits.length ? `<span>${label}</span>` + hits.map(({ target:t, distance }) => {
    const name = _esc(t.id === owner.id ? 'Soi' : _live(t).displayName || t.name || 'Pion');
    const info = distance > 0 ? ' · ' + plural(distance,'case') : '';
    return `<button type="button" data-tok="${_esc(t.id)}" data-vtt-fn="_vttFrameCreatureTarget"
      data-vtt-args="$this" title="Repérer ${name}${info} sans changer de sélection" aria-label="Repérer ${name}${info}">
      ${_insIcon('pin')}<span>${name}</span>${distance > 0 ? `<small>${distance} c.</small>` : ''}</button>`;
  }).join('') : `<span>${idle}</span>`;
  if (slot._markup === html) return;
  const focused = slot.contains(document.activeElement) && document.activeElement?.dataset.tok;
  slot.innerHTML = html;
  slot._markup = html;
  if (focused) [...slot.querySelectorAll('button')].find(btn => btn.dataset.tok === focused)?.focus({ preventScroll:true });
}

export function _renderInspector(t, options) {
  const available = t && t.pageId === VS.activePage?.id && (STATE.isAdmin || t.visible !== false);
  const resolved = available ? t : !STATE.isAdmin && !VS.selected ? _defaultInspectorToken(null) : null;
  try {
    const result = _renderInspectorImpl(resolved, options);
    if (_insTab !== 'bestiaire') releaseCreatureView();
    _syncPocketBar(resolved);
    _renderActorTray(resolved?.id);
    // La désélection MJ doit immédiatement remplacer les modificateurs de l'ancien
    // token par les jets neutres MJ, même si _renderInspectorImpl sort tôt.
    if (document.getElementById('vtt-dice-panel')?.dataset.open === '1') {
      try { _renderDicePanel(); } catch (err) { console.warn('[vtt-inspector] rendu du panneau de dés', err); }
    }
    return result;
  }
  catch (e) { _vttPanelError('Inspecteur', e, 'vtt-inspector'); }
}
export function _renderInspectorImpl(t, { openCreature = false } = {}) {
  const el=document.getElementById('vtt-inspector'); if (!el) return;
  const previousScroll = t?.id === el.dataset.tokenId && document.querySelector('#vtt-inspector .vtt-fiche-panel-body')?.scrollTop || 0;
  const previousBodyScroll = t?.id === el.dataset.tokenId ? el.querySelector('.vtt-fiche')?.scrollTop : 0;
  const actorStep = openCreature && STATE.isAdmin && t?.beastId && VS.bestiary[t.beastId];
  if (!actorStep && _insTab !== 'bestiaire') _creatureSide = null;
  const focusStep = el.contains(document.activeElement) && document.activeElement?.dataset?.vcdStep;
  // Entrée animée : uniquement quand la sélection CHANGE (≠ re-render PV/tour).
  const _selKey = VS.selectedMulti.size>1 ? `multi:${VS.selectedMulti.size}` : (t?.id || null);
  if (_selKey !== _insLastSelKey) {
    _openResourceKey = null;
    _insTab = null;
    _conditionPickerOpen = false;
    document.getElementById('vtt-pocket')?.setAttribute('aria-expanded', 'false');
    _manageSendOpen = false;
    _manageDelegateOpen = false;
    _lastAnimatedPopover = null;
  }
  if (actorStep) {
    document.getElementById('vtt-pocket')?.setAttribute('aria-expanded', 'true');
    _insTab = 'bestiaire';
    _lastAnimatedPopover = 'bestiaire';
  }
  if (!actorStep && _selKey && _selKey !== _insLastSelKey) {
    el.classList.remove('vtt-ins-enter');
    void el.offsetWidth;                 // reflow → (re)joue l'anim
    el.classList.add('vtt-ins-enter');
    el.addEventListener('animationend', () => el.classList.remove('vtt-ins-enter'), { once: true });
  }
  _insLastSelKey = _selKey;
  if (VS.selectedMulti.size > 1 || !t) {
    delete el.dataset.tokenId;
    _sceneRoster(el, VS.selectedMulti.size > 1);
    return;
  }
  el.dataset.tokenId = t.id || '';
  const ld=_live(t);
  // PV inconnus (joueur sur un ennemi sans estimation) : « ? », jamais un 20/20 inventé.
  const hpKnown = ld.displayHp != null && ld.displayHpMax != null;
  const hp = hpKnown ? ld.displayHp : '?', hpm = hpKnown ? ld.displayHpMax : '?';
  const rat = hpKnown && hpm > 0 ? Math.max(0, hp / hpm) : (hpKnown ? 1 : 0);
  const hpCol = hpKnown ? hpColor(rat) : '#64748b';
  const icon={player:'🧑',enemy:'👹',npc:'👤'}[t.type]??'🎭';
  const img=ld.displayImage;
  const _ctrl = _canControlToken(t);
  const _inCombat = !!VS.session?.combat?.active;
  const canUndo = _inCombat && _ctrl && _canUndoMovement(t);

  const search = _manageSendOpen && el.querySelector('.vtt-manage-pages input');
  const previousDestination = search && {
    value:search.value, start:search.selectionStart, end:search.selectionEnd,
    focused:document.activeElement === search, scroll:el.querySelector('.vtt-destinations')?.scrollTop,
  };
  const _r = effectRound(VS.session?.combat);
  const _effectIsActive = effect => !isInnateEffect(effect) && effectIsActive(effect, _r);

  // Précalcul du bloc stats (évite l'imbrication de backticks dans le template)
  // coreStatsHtml = onglet Stats
  let turnStatsHtml = '', coreStatsHtml = '';
  if (_insTab === 'stats' && !STATE.isAdmin && t.type === 'enemy' && t.beastId) {
    const track    = VS.bstTracker[t.beastId] || {};
    const pvMax    = track.pvActuel !== undefined ? parseInt(track.pvActuel) : null;
    const caLabel = defenseCaption(ld);
    const vitLabel = track.vitEstimee !== undefined && track.vitEstimee !== '' ? String(track.vitEstimee)+' cases' : '?';
    coreStatsHtml =
      `<div class="vtt-ins-player-hint">${_insIcon('book')}<span>Valeurs de ton carnet.${ld.caAdjustment ? `<br>Sur ce pion : <b>CA ${_esc(caLabel)}</b>` : ''}</span></div>` +
      '<div class="vtt-stat-grid vtt-stat-grid--estimates">' +
        `<div class="vtt-stat-card"><div class="vtt-stat-card-hd">${_insIcon('shield')}CA estimée</div><div class="vtt-stat-card-v">${_esc(ld.caBadge)}</div></div>` +
        `<div class="vtt-stat-card"><div class="vtt-stat-card-hd">${_insIcon('move')}Vitesse est.</div><div class="vtt-stat-card-v">${_esc(vitLabel)}</div></div>` +
        `<div class="vtt-stat-card"><div class="vtt-stat-card-hd">${_insIcon('effects')}PV estimés</div><div class="vtt-stat-card-v">${pvMax !== null ? _esc(String(pvMax)) : '?'}</div></div>` +
      '</div>';
  } else if (_insTab === 'stats') {
    const npcCombat = t.npcId ? _npcCombat(VS.npcs[t.npcId]) : {};
    const npcWeapon = npcCombat.weapon || {};
    const atkLabel = t.npcId
      ? (npcWeapon.nom || npcCombat.weaponName ? (npcWeapon.nom || npcCombat.weaponName) + ' · ' : '') + (ld.displayAttackDice || '1d6') + _signed(ld.displayAttack ?? 0)
      : (ld.displayAttackDice || (ld.displayAttack??5));
    const _canEditToken = _ctrl;
    // Les ajustements sont déjà chiffrés dans le détail, pas dans le total.
    const _steps = (k) => _canEditToken
      ? `<span class="vtt-ins-stat-steps">`+
          `<button type="button" class="vtt-ins-stat-step" data-vtt-fn="_vttTokenBonus" data-vtt-args="${t.id}|${k}|-1" title="−1">−</button>`+
          `<button type="button" class="vtt-ins-stat-step" data-vtt-fn="_vttTokenBonus" data-vtt-args="${t.id}|${k}|1" title="+1">+</button>`+
        `</span>` : '';
    coreStatsHtml = (() => {
      const baseMvt = ld.displayMovement ?? 6;   // inclut déjà le buff move_bonus manuel
      const maxMvt  = baseMvt + (t.bonusMvt||0);
      const rem     = _inCombat ? Math.max(0, maxMvt - (t.movedCells||0)) : null;
      const mvCol   = _inCombat ? textColor(rem===0?'#f87171':rem<=2?'#f59e0b':'#4ade80') : 'var(--text)';
      const caVal = ld.caBadge ?? (ld.displayDefense ?? 0);
      const explainedConditions = (terrainToken(t)?.conditions || []).filter(_effectIsActive).map(condition => {
        const lib = CONDITION_BY_ID[condition.id] || {};
        return { ...condition, label: lib.label || condition.label || condition.id, effects: { ...(lib.effects || {}), ...(condition.effects || {}) } };
      });
      const explain = (kind, value, manualKey) => explainTokenStat(kind, {
        armor: kind === 'ca' ? { baseChange:ld.caBaseChange, override:t.defense != null, trait:ld.caTrait } : null,
        value,
        conditions: explainedConditions,
        buffs: (t.buffs || []).filter(_effectIsActive),
        manual: _manualBuffVal(t, manualKey),
      });
      const why = result => {
        if (result.zeroBy) return `Vitesse 0 · ${result.zeroBy}`;
        if (result.parts.length < 2) return '';
        return result.parts.map(([delta, label], index) => index === 0
          ? `${delta} ${label}`
          : `${delta >= 0 ? '+' : '−'}${Math.abs(delta)} ${label}`).join(' · ');
      };
      const _row = (iconName, label, value, unit, manualKey, explained, color = '') => `
        <div class="vtt-stat-line">
          <span class="vtt-stat-line-icon">${_insIcon(iconName)}</span>
          <span class="vtt-stat-line-key"><b>${label}</b>${why(explained) ? `<small>${_esc(why(explained))}</small>` : ''}</span>
          <span class="vtt-stat-line-value"${color ? ` style="color:${color}"` : ''}>${_esc(value)}<i>${_esc(unit)}</i></span>
          ${_steps(manualKey)}
        </div>`;
      const movementCells = _inCombat
        ? Array.from({ length: Math.max(0, maxMvt) }, (_, index) => `<i class="${index < rem ? 'filled' : ''}"></i>`).join('')
        : '';
      const turnHtml = _inCombat ? `<section class="vtt-ins-drawer-section">
        <div class="vtt-ins-section-heading"><span>Tour</span></div>
        <div class="vtt-stat-turn">
          <div class="vtt-stat-turn-value" style="color:${mvCol}">${rem}<small>/${maxMvt}</small></div>
          <div class="vtt-stat-turn-progress"><span>cases restantes <small>${t.movedCells||0} utilisée${(t.movedCells||0)>1?'s':''} ce tour</small></span><div>${movementCells}</div></div>
          ${canUndo ? `<button type="button" class="vtt-ins-ghost" data-vtt-fn="_vttUndoMove" data-vtt-args="${_esc(t.id)}">${_insIcon('undo')}Annuler</button>` : (t.attackedThisTurn ? '<span class="vtt-ins-chip positive">A attaqué</span>' : '')}
        </div>
      </section>` : '';
      turnStatsHtml = turnHtml;
      const moveValue = ld.displayMovement ?? 6;
      const rangeValue = ld.displayRange ?? 1;
      const rows = _row('move', 'Déplacement', moveValue, 'cases', 'vitesse', explain('move', moveValue, 'vitesse'))
        + _row('shield', 'Défense', caVal, 'CA', caVal === '?' ? '' : 'ca', explain('ca', caVal === '?' ? 0 : caVal, 'ca'))
        + _row('range', 'Portée', rangeValue, 'cases', 'portee', explain('range', rangeValue, 'portee'))
        + `<div class="vtt-stat-line vtt-stat-line--readonly"><span class="vtt-stat-line-icon">${_insIcon('sword')}</span><span class="vtt-stat-line-key"><b>Attaque</b></span><span class="vtt-stat-line-attack">${_esc(atkLabel)}</span></div>`;
      const manual = [['vitesse','Dépl.'],['ca','CA'],['portee','Portée']]
        .map(([key, label]) => [label, _manualBuffVal(t, key)]).filter(([, value]) => value);
      const footer = _canEditToken && manual.length
        ? `<div class="vtt-stat-manual"><span>Manuel : ${manual.map(([label, value]) => `${label} ${value > 0 ? '+' : ''}${value}`).join(' · ')}</span><button type="button" class="vtt-stat-reset" data-vtt-fn="_vttTokenResetBonus" data-vtt-args="${t.id}">${_insIcon('reset')}Réinitialiser</button></div>`
        : (_canEditToken ? '<p class="vtt-ins-help">− et + modifient ce pion jusqu’à réinitialisation.</p>' : '');
      return `<div class="vtt-stat-lines">${rows}</div>${footer}`;
    })();
  }

  // Réservée au MJ. Les joueurs ne reçoivent ici que l’entrée du carnet.
  const beast = STATE.isAdmin && _insTab === 'bestiaire' && t.beastId ? VS.bestiary[t.beastId] : null;
  const plays = beast ? _creaturePlays(t,ld) : [];
  const _creatureHtml = beast ? creatureSheet({
    beast, token:t, live:ld, combat:VS.session?.combat, icon:_insIcon,
    damageTypes:VS.damageTypes || [], conditions:Object.values(CONDITION_BY_ID),
    scores:Object.fromEntries(CR_STATS.map(([key]) => [key,_tokenStatMod(t,key)])),
    plays,
    effects:tokenActiveEffects(terrainToken(t), CONDITION_BY_ID, _r),
    previous:el.querySelector('.vcd'),
    receipts:VS.creatureDrops.get(t.id),
  }) : '';

  // ── États + effets : résumé tactique et liste unifiée ───────────────────
  const _activeBuffs = (t.buffs || []).map((buff, index) => ({ buff, index })).filter(({ buff }) =>
    _effectIsActive(buff));
  const _conds = terrainToken(t).conditions || [];
  const _activeConds = _conds.map((cond, index) => ({ cond, index })).filter(({ cond }) => _effectIsActive(cond));
  const _BUFF_LABEL = {
    ca: 'Classe d’armure', dot: 'Dégâts / tour', regen: 'Régénération', dmg_bonus: 'Dégâts bonus',
    move_bonus: 'Déplacement', move_debuff: 'Déplacement', range_bonus: 'Portée',
    shield_reactive: 'Bouclier réactif', enchantment: 'Enchantement', affliction: 'Affliction',
    suspended_spell: 'Sort suspendu',
  };
  const _buffDetail = bf => bf.type === 'dmg_bonus' ? `+${bf.formula}`
    : ['move_bonus','move_debuff','range_bonus'].includes(bf.type) ? `${_signed(bf.bonus)} case${Math.abs(bf.bonus) > 1 ? 's' : ''}`
    : bf.type === 'ca' ? `${_signed(bf.bonus)} CA`
    : bf.type === 'dmg_reduction' ? `−${bf.value} dégâts par coup`
    : bf.type === 'spell_light' ? (bf.bonus ? `Éclairage +${bf.bonus} cases` : `Rayon ${bf.radius} cases`)
    : bf.type === 'dmg_weakness' ? `×2 ${(VS.damageTypes || []).find(type => type.id === bf.element)?.label || 'élément'}`
    : bf.type === 'dot' || bf.type === 'regen' ? `${bf.formula} / tour`
    : bf.type === 'shield_reactive' ? `${bf.charges || 1} charge · ${bf.tier || ''}`.trim()
    : bf.effect || '';
  const _duration = (remaining, total) => {
    if (remaining == null) return '<span class="vtt-effect-duration infinite">∞</span>';
    const left = Math.max(1, Number(remaining) || 1);
    const count = Math.min(12, Math.max(left, Number(total) || left));
    return `<span class="vtt-effect-duration${left === 1 ? ' last' : ''}"><b>${left === 1 ? 'Dernier tour' : `${left} tours`}</b><span>${Array.from({ length: count }, (_, index) => `<i class="${index < left ? 'filled' : ''}"></i>`).join('')}</span></span>`;
  };
  const _effectSummary = _insTab === 'effets' && summarizeTokenEffects(
    _activeConds.map(({ cond }) => ({ ...cond, effects: { ...(CONDITION_BY_ID[cond.id]?.effects || {}), ...(cond.effects || {}) } })),
    _activeBuffs.map(({ buff }) => buff),
  );
  const _tileItems = [
    ..._activeConds.map(({ cond }) => { const lib = CONDITION_BY_ID[cond.id] || {}; const remaining = effectTurnsLeft(cond, _r); return { icon:lib.icon || '❓', label:lib.label || cond.id, remaining, tone:tokenEffectTone({ kind:'condition', effects:{ ...(lib.effects || {}), ...(cond.effects || {}) } }) }; }),
    ..._activeBuffs.map(({ buff }) => ({ type:buff.type, icon:buff.icon, label:buff.type === 'ca' ? _buffDetail(buff) : buff.sortLabel || buff.label || _BUFF_LABEL[buff.type] || 'Effet', remaining:effectTurnsLeft(buff, _r), tone:tokenEffectTone({ ...buff, kind:'effect' }) })),
  ];
  _tileItems.sort((a,b) => Number(b.remaining === 1) - Number(a.remaining === 1));
  const expiring = _tileItems.filter(item => item.remaining === 1).map(item => item.label);
  const deadline = expiring.length ? 'Dernier tour : ' + expiring.join(' · ') : '';
  const _effectsHtml = _insTab !== 'effets' ? '' : (() => {
    const rows = _activeConds.map(({ cond, index }) => {
      const baseLib = CONDITION_BY_ID[cond.id] || { label: cond.id, icon: '❓', color: '#888', desc: '' };
      const lib = cond.element
        ? { ...baseLib, label: `${baseLib.label} ${getDamageTypeById(VS.damageTypes, cond.element)?.label || ''}`.trim() }
        : cond.aggroName ? { ...baseLib, label: `${baseLib.label} → ${cond.aggroName}` }
        : baseLib;
      const remaining = effectTurnsLeft(cond, _r);
      const tone = tokenEffectTone({ kind:'condition', effects:{ ...(lib.effects || {}), ...(cond.effects || {}) } });
      const saveLbl = cond.saveDC && cond.saveStat
        ? `${statShort(cond.saveStat) || cond.saveStat} DD ${cond.saveDC}` : null;
      const ctrls = STATE.isAdmin && !cond.terrain ? `
        <div class="vtt-effect-actions">
          ${saveLbl ? `<button type="button" class="vtt-effect-save" data-vtt-fn="_vttConditionSave" data-vtt-args="${t.id}|${index}|$this" title="Lancer le jet de sauvegarde">${_insIcon('dice')}JS ${saveLbl}</button>` : ''}
          <button type="button" class="vtt-ins-ghost" data-vtt-fn="_vttConditionEdit" data-vtt-args="${t.id}|${index}">${_insIcon('edit')}Modifier</button>
          <button type="button" class="vtt-ins-ghost danger" data-vtt-fn="_vttConditionRemove" data-vtt-args="${t.id}|${index}">${_insIcon('close')}Retirer</button>
        </div>` : '';
      return `<details class="vtt-effect-item tone-${tone}" name="vtt-token-effects" style="--effect-color:${lib.color}">
        <summary><span class="vtt-effect-icon">${_esc(lib.icon)}</span><span class="vtt-effect-name"><b>${_esc(lib.label)}</b><small><i class="${tone}">${cond.dome ? 'Dôme' : cond.terrain ? 'Sol' : 'État'}</i>${_esc(cond.dome ? domeStateText(lib) : lib.desc || '')}</small></span>${_duration(remaining, cond.pendingDuration || remaining)}</summary>
        <div class="vtt-effect-body"><p>${_esc(lib.desc || '')}</p>${cond.source ? `<span>Source : ${_esc(cond.source)}</span>` : ''}${ctrls}</div>
      </details>`;
    }).join('') + _activeBuffs.map(({ buff, index }) => {
      const label = buff.type === 'ca' && (buff.manual || !buff.sortLabel || ['Effet manuel', 'Classe d’armure'].includes(buff.sortLabel))
        ? (Number(buff.bonus) < 0 ? 'Malus de CA' : 'Bonus de CA')
        : buff.sortLabel || buff.label || _BUFF_LABEL[buff.type] || buff.type || 'Effet';
      const detail = _buffDetail(buff);
      const tone = tokenEffectTone({ ...buff, kind:'effect' });
      const color = tone === 'negative' ? '#fb7185' : tone === 'neutral' ? '#818cf8' : '#22c38e';
      const remaining = effectTurnsLeft(buff, _r);
      return `<details class="vtt-effect-item tone-${tone}" name="vtt-token-effects" style="--effect-color:${color}">
        <summary><span class="vtt-effect-icon">${effectIcon(buff.type, buff.icon)}</span><span class="vtt-effect-name"><b>${_esc(label)}</b><small><i class="${tone}">Effet</i>${_esc(detail)}</small></span>${_duration(remaining, buff.totalDuration || remaining)}</summary>
        <div class="vtt-effect-body"><p>${_esc(detail || label)}</p>${buff.source ? `<span>Source : ${_esc(buff.source)}</span>` : ''}${buff.type === 'suspended_spell' ? '<p>La version gratuite du sort est disponible dans tes actions.</p>' : ''}${STATE.isAdmin ? `<div class="vtt-effect-actions"><button type="button" class="vtt-ins-ghost danger" data-vtt-fn="_vttRemoveBuff" data-vtt-args="${t.id}|${index}">${_insIcon('close')}Retirer</button></div>` : ''}</div>
      </details>`;
    }).join('');
    const applied = new Set(_activeConds.map(({ cond }) => cond.id));
    const picker = STATE.isAdmin && _conditionPickerOpen ? `<div class="vtt-condition-picker">
      <div class="vtt-condition-picker-body">
        <input class="vtt-ins-field" type="search" placeholder="Rechercher un état…" data-vtt-fn="_vttInsFilterConditionPicker" data-vtt-on="input" data-vtt-args="$value">
        <div class="vtt-condition-picker-grid">${Object.values(CONDITION_BY_ID).map(condition => `<button type="button" class="vtt-condition-pick" style="--effect-color:${condition.color || '#888'}" data-search="${_esc(String(condition.label || '').toLocaleLowerCase('fr'))}" data-vtt-fn="_vttConditionApply" data-vtt-args="${t.id}|${_esc(condition.id)}" ${applied.has(condition.id) ? 'disabled' : ''}><span>${_esc(condition.icon || '❓')}</span><b>${_esc(condition.label || condition.id)}</b></button>`).join('')}</div>
        <div class="vtt-condition-picker-foot"><button type="button" class="vtt-ins-ghost" data-vtt-fn="_vttAddBuffPrompt" data-vtt-args="${t.id}">${_insIcon('wand')}Effet manuel…</button><button type="button" class="vtt-ins-heading-action" data-vtt-fn="_vttConditionConfig">${_insIcon('manage')}Réglages</button></div>
      </div>
    </div>` : '';
    const empty = `<div class="vtt-effect-empty"><b>Aucun état ni effet</b><span>${STATE.isAdmin ? 'Ajoute un état depuis la liste ou applique un sort.' : 'Rien n’affecte ce token pour le moment.'}</span></div>`;
    const grounds = terrainExposure(t).map(({zone,detail,lib}) => `<div class="vtt-effect-body"><b>${_esc(zone.label)} · ${_esc(lib.label)}</b><p>${_esc(detail)}</p></div>`).join('');
    return `${deadline ? `<p class="vtt-expiring">${_esc(deadline)}</p>` : ''}${grounds}${_effectSummary.length ? `<section class="vtt-ins-drawer-section"><div class="vtt-ins-section-heading"><span>Ce que ça change</span></div><div class="vtt-effect-impact">${_effectSummary.map(item => `<span class="${item.tone}">${_esc(item.label)}</span>`).join('')}</div></section>` : ''}
      ${picker}<section class="vtt-ins-drawer-section"><div class="vtt-effect-list">${rows || empty}</div></section>`;
  })();

  // NB : le corps « Jets » (compétences + actions de combat + créature) est
  // désormais construit par _vttBuildJetsBody() et rendu par le LANCEUR DE DÉS
  // du dock (vtt-dice.js) — plus de panneau « Jets » au-dessus de l'identité.

  const _delegateHtml = _insTab !== 'gerer' ? '' : (() => {
    // Délégation de contrôle — visible pour propriétaire OU MJ
    const uid = STATE.user?.uid;
    const tokenOwnerUid = t.ownerId || (t.characterId ? VS.characters[t.characterId]?.uid : null);
    const isOwner = uid && tokenOwnerUid === uid;
    if (!isOwner && !STATE.isAdmin) return '';
    const linkedCharacter = t.characterId ? VS.characters[t.characterId] : null;
    const dels = getCharacterDelegates(linkedCharacter || t);
    const lookupName = _resolveUidName;
    const memberInfo = memberUid => {
      const character = Object.values(VS.characters || {}).find(entry => entry?.uid === memberUid);
      const name = lookupName(memberUid);
      return { uid:memberUid, name, photo:character?.photo || character?.portraitUrl || character?.imageUrl || '' };
    };
    const avatar = member => member.photo
      ? `<span class="vtt-delegate-avatar"><img src="${_esc(member.photo)}" alt=""></span>`
      : `<span class="vtt-delegate-avatar">${_esc(String(member.name || '?').trim().slice(0, 1).toUpperCase())}</span>`;
    const chips = dels.length
      ? dels.map(u => { const member = memberInfo(u); return `<span class="vtt-delegate-chip">
            ${avatar(member)}
            <span>${_esc(lookupName(u))}</span>
            <button type="button" class="vtt-delegate-x" data-vtt-fn="_vttRemoveTokenDelegate"
              data-vtt-args="${t.id}|${u}" title="Retirer">${_insIcon('close')}</button>
          </span>`; }).join('')
      : '';
    const adventure = STATE.adventure || {};
    const admins = new Set(adventure.admins || []);
    const candidates = [...new Set([...(adventure.players || []), ...(adventure.admins || [])])]
      .filter(memberUid => memberUid && memberUid !== tokenOwnerUid && memberUid !== uid && !dels.includes(memberUid))
      .map(memberInfo)
      .filter(member => member.name && (admins.has(member.uid) || Object.values(VS.characters || {}).some(character => character?.uid === member.uid)));
    const add = candidates.length
      ? `<button type="button" class="vtt-delegate-chip vtt-delegate-add-inline${_manageDelegateOpen ? ' active' : ''}" data-vtt-fn="_vttInsToggleManage" data-vtt-args="delegates">${_insIcon('plus')}Ajouter</button>`
      : '';
    const candidateHtml = _manageDelegateOpen && candidates.length
      ? `<div class="vtt-delegate-candidates">${candidates.map(member => `<button type="button" class="vtt-delegate-chip candidate" data-vtt-fn="_vttToggleTokenDelegate" data-vtt-args="${t.id}|${_esc(member.uid)}">${avatar(member)}<span>${_esc(member.name)}</span></button>`).join('')}</div>`
      : '';
    return `<section class="vtt-ins-drawer-section">
        <div class="vtt-ins-section-heading"><span>Contrôle partagé</span></div>
        <p class="vtt-ins-help">${tokenOwnerUid ? `Propriétaire : <b>${_esc(lookupName(tokenOwnerUid))}</b>.` : 'Contrôlé par le MJ.'} ${dels.length ? 'Peuvent aussi le déplacer :' : 'Personne d’autre ne le contrôle.'}</p>
        <div class="vtt-delegate-list">${chips}${add}</div>${candidateHtml}
      </section>`;
  })();

  const _sendPageHtml = STATE.isAdmin && _insTab === 'gerer' ? `
      <section class="vtt-ins-drawer-section">
        <div class="vtt-ins-presence-row">${_insIcon(t.visible !== false ? 'eye' : 'eyeoff')}<span><b>Visible des joueurs</b><small>${t.visible !== false ? 'Tout le monde voit ce token' : 'Seul le MJ le voit'}</small></span><button type="button" class="vtt-ins-switch${t.visible !== false ? ' active' : ''}" data-vtt-fn="_vttToggleVisible" data-vtt-args="${t.id}" role="switch" aria-checked="${t.visible !== false}" aria-label="Visible des joueurs"><i></i></button></div>
        <div class="vtt-manage-fold">
          <button type="button" class="vtt-manage-row" data-vtt-fn="_vttInsToggleManage" data-vtt-args="pages" aria-expanded="${_manageSendOpen}">
            ${_insIcon('map')}<span><b>Envoyer vers une scène</b><small>Actuellement : ${_esc(VS.pages[t.pageId]?.name || 'Réserve')}</small></span>
            ${_insIcon('chevron', _manageSendOpen ? 'rotated' : '')}
          </button>
          ${_sendPages(t)}
        </div>
      </section>` : '';

  const _sourceLinksHtml = STATE.isAdmin && _insTab === 'gerer' ? (() => {
    const links = [];
    if (t.characterId) {
      const charId = _esc(t.characterId);
      links.push(`<button type="button" class="vtt-source-link" data-vtt-fn="_vttOpenSource" data-vtt-args="char|${charId}|combat" title="Ouvrir la fiche personnage">${_insIcon('user')}<b>Fiche</b></button>`);
      links.push(`<button type="button" class="vtt-source-link" data-vtt-fn="_vttOpenSource" data-vtt-args="char|${charId}|sorts" title="Modifier les sorts du personnage">${_insIcon('wand')}<b>Sorts</b></button>`);
      links.push(`<button type="button" class="vtt-source-link" data-vtt-fn="_vttOpenSource" data-vtt-args="char|${charId}|inv" title="Modifier l'inventaire du personnage">${_insIcon('bag')}<b>Inventaire</b></button>`);
    } else if (t.npcId) {
      links.push(`<button type="button" class="vtt-source-link" data-vtt-fn="_vttOpenSource" data-vtt-args="npc|${_esc(t.npcId)}" title="Ouvrir la page des PNJ">${_insIcon('user')}<b>Fiche PNJ</b></button>`);
    } else if (t.beastId) {
      links.push(`<button type="button" class="vtt-source-link" data-vtt-fn="_vttOpenSource" data-vtt-args="bestiary|${_esc(t.beastId)}" title="Ouvrir le bestiaire">${_insIcon('paw')}<b>Bestiaire</b></button>`);
    }
    links.push(`<button type="button" class="vtt-source-link" data-vtt-fn="_vttEditToken" data-vtt-args="${t.id}" title="Modifier les statistiques de combat">${_insIcon('edit')}<b>Stats combat</b></button>`);
    return `<section class="vtt-ins-drawer-section">
        <div class="vtt-ins-section-heading"><span>Ouvrir la source</span></div>
        <div class="vtt-source-links">${links.join('')}</div>
      </section>`;
  })() : '';

  const _purgeArmed = _purgeArmedUntil > Date.now();
  const _footerHtml = STATE.isAdmin && _insTab === 'gerer' ? `
      <section class="vtt-ins-drawer-section">
        <div class="vtt-ins-section-heading"><span>Actions MJ</span></div>
        <div class="vtt-ins-actions">
          ${VS.session?.combat?.active?`<button type="button" class="vtt-ins-ghost" data-vtt-fn="_vttResetTurn" data-vtt-args="${t.id}" title="Réinitialiser le tour de ce token">${_insIcon('turn')}Réinitialiser le tour</button>`:''}
          ${t.pageId?`<button type="button" class="vtt-ins-ghost" data-vtt-fn="_vttRetireToken" data-vtt-args="${t.id}" title="Retirer de la carte">${_insIcon('out')}Retirer de la carte</button>`:''}
          ${isExtra(t) ? `<button type="button" class="vtt-ins-ghost" data-vtt-fn="_vttPromoteImprovised" data-vtt-args="${t.id}|${t.type === 'enemy' ? 'bestiary' : 'npc'}" title="Conserver durablement ce figurant">★ ${t.type === 'enemy' ? 'Ajouter au bestiaire' : 'Garder dans les PNJ'}</button>` : ''}
          ${isExtra(t) ? `<button type="button" class="vtt-ins-ghost danger" data-vtt-fn="_vttDeleteExtra" data-vtt-args="${_esc(t.id)}">${_insIcon('trash')}Supprimer le figurant</button>` : ''}
          ${_activeBuffs.length?`<button type="button" class="vtt-ins-ghost danger${_purgeArmed ? ' armed' : ''}" data-vtt-fn="_vttInsPurge" data-vtt-args="${t.id}" title="Supprimer tous les effets actifs">${_insIcon('trash')}${_purgeArmed ? 'Confirmer la purge' : 'Purger les effets'} <em>${_activeBuffs.length}</em></button>`:''}
        </div>
      </section>` : '';

  // ── Lectures directes + bulles ancrées ────────────────────────────────
  const _ownerUid = t.ownerId || (t.characterId ? VS.characters[t.characterId]?.uid : null);
  const _isOwner = !!(STATE.user?.uid && _ownerUid === STATE.user.uid);
  const _canManage = STATE.isAdmin || _isOwner;
  const _effectCount = _activeConds.length + _activeBuffs.length;
  const badge = beast ? [
    t.visible === false ? 'Masqué' : '', beast.type, beast.rang && ({ classique:'Classique', elite:'Élite', boss:'Boss' }[beast.rang] || ''),
    beast.niveau ? `Niv. ${beast.niveau}` : '',
  ].filter(Boolean).join(' · ') : '';
  const relayCharacter = t.characterId && _ctrl ? VS.characters[t.characterId] : null;
  const relay = controlRelay(relayCharacter, STATE.adventure, STATE.user?.uid);
  const relayHtml = relay && _insTab === 'stats' ? relaySelector(relayCharacter, STATE.adventure, STATE.user?.uid, { compact: true }) : '';
  const showBrief = _ctrl && _inCombat && !!t.characterId && t.visible !== false;
  if (!showBrief && _insTab === 'tour') _insTab = null;
  const _sections = [
    { k:'tour', title:ld.displayName || t.name, sub:`Mon tour · Round ${VS.session?.combat?.round || 1}`,
      html:showBrief && _insTab === 'tour' ? _turnBriefHtml(t,ld,_tileItems) : '', allowed:showBrief },
    { k:'stats', title:'Statistiques', sub:VS.session?.combat?.active ? `Round ${VS.session?.combat?.round || 1}` : 'Hors combat', html:relayHtml + (_ctrl && _inCombat && _insTab === 'stats' ? _turnFilters(t) : '') + turnStatsHtml + coreStatsHtml, allowed:_ctrl || (!STATE.isAdmin && t.type === 'enemy' && !!t.beastId) },
    { k:'effets', title:'États', sub:_effectCount ? `${plural(_effectCount, 'actif')}` : '', html:_effectsHtml, allowed:_effectCount > 0 || STATE.isAdmin || terrainExposure(t).length > 0,
      actions:`<button type="button" class="vtt-ins-pop-action" data-vtt-fn="_vttConditionGlossary">${_insIcon('book')}Glossaire</button>${STATE.isAdmin ? `<button type="button" class="vtt-ins-pop-action${_conditionPickerOpen ? ' active' : ''}" data-vtt-fn="_vttInsTogglePicker">${_insIcon('plus')}Ajouter</button>` : ''}` },
    { k:'gerer', title:'Gérer', sub:_esc(ld.displayName ?? t.name), html:_sendPageHtml + (t.type !== 'enemy' ? _delegateHtml : '') + _sourceLinksHtml + _footerHtml, allowed:_canManage },
    { k:'bestiaire', title:ld.displayName ?? t.name, sub:_esc(badge), html:_creatureHtml, allowed:STATE.isAdmin && !!t.beastId && !!VS.bestiary[t.beastId],
      actions:`${beast ? _creatureSteps(t) : ''}<button type="button" class="vtt-ins-pop-action" title="Ouvrir dans le Bestiaire" aria-label="Ouvrir dans le Bestiaire" data-vtt-fn="_vttOpenSource" data-vtt-args="bestiary|${_esc(t.beastId || '')}">${_insIcon('out')}<span>Bestiaire</span></button>` },
  ].filter(section => section.allowed);
  const _availableSections = new Set(_sections.map(section => section.k));
  const _deployed = _sections.find(section => section.k === _insTab && section.html) || null;
  // Mini-feuille disponible depuis l'identité dès que le token est lié à un
  // personnage, y compris si son joueur est momentanément hors ligne. L'id du
  // personnage est transmis pour les comptes qui en possèdent plusieurs.
  const _sheetUid = t.characterId
    ? (t.ownerId || VS.characters[t.characterId]?.uid || null)
    : null;
  const _sheetOpen = !!(_sheetUid && VS.miniUid === _sheetUid && VS.miniCharId === t.characterId);
  const _identitySheetBtn = (_sheetUid && _ctrl)
    ? `<button type="button" class="vtt-who-sheet${_sheetOpen ? ' active' : ''}" data-vtt-fn="_vttToggleMiniSheet" data-vtt-args="${_esc(_sheetUid)}|${_esc(t.characterId)}" data-mini-uid="${_esc(_sheetUid)}" data-mini-char="${_esc(t.characterId)}" title="Ouvrir la mini-feuille de ${_esc(ld.displayName ?? t.name)}" aria-label="Ouvrir la mini-feuille du personnage" aria-pressed="${_sheetOpen}">${_insIcon('sheet')}<b>Fiche</b><kbd>C</kbd></button>`
    : '';
  const caTone = ld.caAdjustment < 0 ? 'negative' : ld.caAdjustment > 0 ? 'positive' : '';
  const shownArmor = `<span class="vtt-current-ca ${caTone}"><b>${_esc(ld.caBadge)}</b>${ld.caAdjustment ? `<small>${caChange(ld.caAdjustment)}</small>` : ''}</span>`;
  const _readouts = _ctrl ? `<button type="button" class="vtt-fiche-readouts${_insTab === 'stats' ? ' active' : ''}" data-ins-anchor="stats" data-vtt-fn="_vttInsTab" data-vtt-args="stats" aria-expanded="${_insTab === 'stats'}" title="Statistiques du tour">
      <span>${_moveReadout(t,ld.displayMovement ?? 6)}</span>
      <span title="CA : ${_esc(defenseCaption(ld))}">${_inCombat ? _insIcon('shield') : ''}${shownArmor}<em>CA</em></span>
      <span><b>${_esc(ld.displayRange ?? 1)}${_manualBadge(t,'portee')}</b><em>Portée</em></span>
    </button>` : !STATE.isAdmin && t.type === 'enemy' ? `<button type="button" class="vtt-observed-ca ${caTone}" title="CA estimée : ${_esc(defenseCaption(ld))}" ${t.beastId ? `data-ins-anchor="stats" data-vtt-fn="_vttInsTab" data-vtt-args="stats" aria-expanded="${_insTab === 'stats'}"` : 'disabled'}>
      ${_insIcon('shield')}<span>CA</span>${shownArmor}
    </button>` : '';
  const _shownTiles = _tileItems.length > 4 ? _tileItems.slice(0, 3) : _tileItems;
  const _tile = item => `<span class="vtt-effect-tile ${item.tone}" title="${_esc(item.label)} · ${item.remaining == null ? 'sans fin' : item.remaining === 1 ? 'dernier tour' : `${item.remaining} tours`}">${effectIcon(item.type, item.icon)}${item.remaining != null ? `<em class="${item.remaining === 1 ? 'last' : ''}">${Math.max(1, item.remaining)}</em>` : ''}</span>`;
  const compactCount = _tileItems.length > 1
    ? `${_tileItems.length > 2 ? `<span class="vtt-effect-tile more compact">+${_tileItems.length - 1}</span>` : ''}<span class="vtt-effect-tile more total">${_insIcon('effects')}${_tileItems.length}</span>` : '';
  const _effectAnchor = _tileItems.length
    ? `<button type="button" class="vtt-fiche-effects${_insTab === 'effets' ? ' active' : ''}" style="--tile-count:${Math.min(4, _tileItems.length)}" data-ins-anchor="effets" data-vtt-fn="_vttInsTab" data-vtt-args="effets" aria-expanded="${_insTab === 'effets'}" title="${_esc(deadline || 'États et effets')}" aria-label="États et effets : ${_tileItems.length}${deadline ? '. '+_esc(deadline) : ''}">${_shownTiles.map(_tile).join('')}${_tileItems.length > 4 ? `<span class="vtt-effect-tile more">+${_tileItems.length - 3}</span>` : ''}${compactCount}</button>`
    : (STATE.isAdmin ? `<button type="button" class="vtt-fiche-effects add${_insTab === 'effets' ? ' active' : ''}" data-ins-anchor="effets" data-vtt-fn="_vttInsTab" data-vtt-args="effets" aria-expanded="${_insTab === 'effets'}" title="Ajouter un état"><span class="vtt-effect-tile add">${_insIcon('plus')}</span><b>État</b></button>` : '');
  const _tactic = _readouts || _effectAnchor ? `<div class="vtt-fiche-tactic">${_readouts}${_effectAnchor}</div>` : '';
  const journalOpen = !STATE.isAdmin && t.beastId && document.querySelector('.vtt-notebook:not(.is-mini)')?.dataset.creature === t.beastId;
  const _creatureAction = t.beastId && (STATE.isAdmin ? _availableSections.has('bestiaire') : t.visible !== false)
    ? (STATE.isAdmin
      ? `<button type="button" class="vtt-who-sheet${_insTab === 'bestiaire' ? ' active' : ''}" data-ins-anchor="bestiaire" title="Fiche de créature" aria-label="Fiche de créature" data-vtt-fn="_vttInsTab" data-vtt-args="bestiaire" aria-expanded="${_insTab === 'bestiaire'}">${_insIcon('paw')}<b>Bestiaire</b></button>`
      : `<button type="button" class="vtt-who-sheet vtt-who-carnet" data-ins-anchor="notes" data-vtt-fn="_vttOpenCarnet" data-vtt-args="$this" data-token="${_esc(t.id)}" data-carnet="${_esc(t.beastId)}" aria-expanded="${!!journalOpen}" title="Renseigner mon carnet du Bestiaire">${_insIcon('book')}<b>Carnet</b></button>`)
    : '';
  const _manageButton = _availableSections.has('gerer') ? `<button type="button" class="vtt-fiche-more${_insTab === 'gerer' ? ' active' : ''}" data-ins-anchor="gerer" data-vtt-fn="_vttInsTab" data-vtt-args="gerer" aria-expanded="${_insTab === 'gerer'}" title="Gérer le token" aria-label="Gérer le token">${_insIcon('dots')}</button>` : '';
  const _panelHtml = _deployed
    ? `<div class="vtt-fiche-panel${_lastAnimatedPopover === _deployed.k ? '' : ' is-opening'}" data-view="${_deployed.k}" role="region" aria-label="${_esc(_deployed.title)}">
         <div class="vtt-fiche-panel-hd"><span><b title="${_esc(_deployed.title)}">${_esc(_deployed.title)}</b>${_deployed.sub ? `<small>${_deployed.sub}</small>` : ''}</span>${_deployed.actions || ''}<button type="button" class="vtt-fiche-panel-x" data-vtt-fn="_vttInsTab" data-vtt-args="${_deployed.k}" title="Replier" aria-label="Replier">${_insIcon('close')}</button></div>
         <div class="vtt-fiche-panel-body">${_deployed.html}</div>
       </div>`
    : '';

  // ── Bloc d'identité (présentation Claude Design) + boutons Max ──
  const _char = t.characterId ? VS.characters[t.characterId] : null;
  const _camp = t.type === 'enemy' ? 'var(--c-enemy)' : t.type === 'npc' ? 'var(--c-npc)' : 'var(--c-player)';
  const _pm = ld.displayPm ?? null, _pmMax = ld.displayPmMax ?? null;
  const _ed = _ctrl;
  const _resource = (kind, label, current, max, pct, color, options = {}) => {
    const setter = options.setter || (kind === 'PV' ? '_vttSetHp' : '_vttSetPm');
    const direct = !!options.direct;
    const prefix = options.prefix || t.id;
    const setArgs = `${prefix}|$value`;
    const stepButton = (delta, disabled) => direct
      ? `<button type="button" class="vtt-resource-step" data-vtt-fn="${setter}" data-vtt-args="${prefix}|${Math.max(0, Math.min(max, current + delta))}" aria-label="${delta < 0 ? 'Retirer' : 'Ajouter'} 1 ${kind}" title="${delta < 0 ? '−' : '+'}1 ${kind}" ${disabled ? 'disabled' : ''}>${delta < 0 ? '−' : '+'}</button>`
      : `<button type="button" class="vtt-resource-step" data-vtt-fn="_vttAdjustVital" data-vtt-args="${t.id}|${kind}|${delta}" aria-label="${delta < 0 ? 'Retirer' : 'Ajouter'} 1 ${kind}" title="${delta < 0 ? '−' : '+'}1 ${kind}" ${disabled ? 'disabled' : ''}>${delta < 0 ? '−' : '+'}</button>`;
    const resourceKey = kind.toLowerCase();
    const summary = `<span class="vtt-resource-summary vtt-resource-summary--${resourceKey}">
      <span class="vtt-resource-value"><b>${kind}</b> ${current}/${max}</span>
      <span class="vtt-dbar-t" role="progressbar" aria-label="${label}" aria-valuenow="${current}" aria-valuemin="0" aria-valuemax="${max}"><b class="vtt-dbar-f" style="width:${Math.max(0, Math.min(100, pct))}%;background:${color}"></b></span>
    </span>`;
    // Valeur inconnue (« ? ») : lecture seule, rien à régler.
    if (!_ed || !Number.isFinite(Number(current))) return `<div class="vtt-resource vtt-resource--${resourceKey} vtt-resource--readonly" style="--vtt-resource-color:${color}">${summary}</div>`;
    const controls = `<div class="vtt-resource-controls" aria-label="Modifier les ${label}">
           ${stepButton(-1, current <= 0)}
           <input class="vtt-ins-input vtt-vital-input" type="number" inputmode="numeric" value="${current}" min="0" max="${max}" aria-label="${label} actuels" title="Saisir la valeur puis appuyer sur Entrée ou quitter le champ" data-vtt-fn="${setter}" data-vtt-on="change" data-vtt-args="${setArgs}">
           <span class="vtt-resource-total">/ ${max}</span>
           ${stepButton(1, current >= max)}
           <button type="button" class="vtt-ins-max-btn" data-vtt-fn="${setter}" data-vtt-args="${prefix}|${max}" title="Remettre les ${label} au maximum" ${current === max ? 'disabled' : ''}>Max</button>
         </div>`;
    return `<details class="vtt-resource vtt-resource--${resourceKey}" data-resource="${resourceKey}" style="--vtt-resource-color:${color}" ${_openResourceKey === resourceKey ? 'open' : ''}>
      <summary title="Modifier les ${label}">${summary}</summary>
      <div class="vtt-resource-editor">${controls}</div>
    </details>${direct ? '' : `<div class="vtt-resource-instant">${stepButton(-1, current <= 0)}${stepButton(1, current >= max)}</div>`}`;
  };
  const _gardeMax = _char ? calcGardeMax(_char) : 0;
  const turnControls = _ctrl ? _actionChoices(t, ld.displayName || t.name, canUndo) : '';
  const playerName = relay?.active.label || (_sheetUid && _resolveUidName(_sheetUid));
  const _gardeCur = _gardeMax > 0 ? Math.max(0, Math.min(_gardeMax, parseInt(_char?.garde, 10) || 0)) : 0;
  const actorType = t.type === 'enemy' ? 'Ennemi' : t.type === 'npc' ? 'PNJ' : 'En jeu';
  const turn = _inCombat && VS.tokens[VS.session.combat.activeTokenId]?.data;
  const myTurn = !STATE.isAdmin && turn && turn.visible !== false && turn.type !== 'enemy'
    && turn.pageId === t.pageId && _canControlToken(turn);
  const mismatch = myTurn && turn.id !== t.id;
  const turnLabel = isTurnFinished(t, VS.session?.combat) ? 'Tour terminé' : t.id === turn?.id ? (myTurn ? 'Ton tour' : 'Tour actif') : mismatch ? 'Hors tour' : '';
  const delegated = !STATE.isAdmin && _ctrl && _char?.uid && _char.uid !== STATE.user?.uid;
  const actorLabel = _esc(delegated
    ? [turnLabel, 'Délégué', _char.ownerPseudo || playerName].filter(Boolean).join(' · ')
    : turnLabel ? [turnLabel, playerName].filter(Boolean).join(' · ')
      : [playerName, actorType].filter(Boolean).join(' · '));
  const labelClass = `vtt-actor-label${delegated ? ' is-delegated' : ''}${mismatch ? ' is-other-turn' : ''}`;
  const actorTag = showBrief
    ? `<button type="button" data-ins-anchor="tour" data-vtt-fn="_vttInsTab" data-vtt-args="tour" class="${labelClass} vtt-brief-open" aria-expanded="${_insTab==='tour'}" aria-label="Mon tour · ${_esc(ld.displayName || t.name)}" title="${actorLabel} · Voir mon tour, mes effets et mes réactions">${_insIcon('turn')}<span>${actorLabel || 'Mon tour'}</span>${_insIcon('chevron')}</button>`
    : _ctrl ? `<small class="${labelClass}" title="${actorLabel}">${actorLabel}</small>` : '';
  const _summary = `<div class="vtt-fiche-id" style="--c:${_camp}">
      <div class="vtt-who-av">${img ? `<img src="${_esc(img)}" alt="">` : `<span>${icon}</span>`}${t.visible === false ? `<i class="vtt-who-hidden" title="Masqué aux joueurs">${_insIcon('eyeoff')}</i>` : ''}</div>
      <div class="vtt-fiche-main">
        <div class="vtt-who-b">${actorTag}<span class="vtt-who-name">${_esc(ld.displayName ?? t.name)}</span>${relay ? `<span class="vtt-relay-label" title="Passer le relais dans Statistiques">${relay.active.mine ? 'À toi' : _esc(relay.active.label)}</span>` : ''}${buildSelect(relayCharacter)}</div>
        <div class="vtt-bars vtt-bars--compact">
          ${_resource('PV', 'points de vie', hp, hpm, Math.round(rat * 100), hpCol)}
          ${(_ctrl && _pm !== null && _pmMax !== null) ? _resource('PM', 'points de mana', _pm, _pmMax, _pmMax > 0 ? Math.round(Math.max(0, _pm) / _pmMax * 100) : 0, '#7b87f5') : ''}
          ${_ctrl && _gardeMax > 0 ? _resource('Garde', 'points de Garde', _gardeCur, _gardeMax, Math.round(_gardeCur / _gardeMax * 100), '#5fb0c8', {
            setter: '_vttMsSetGarde', direct: true, prefix: `${_char.id}|${_char.uid || _sheetUid || ''}`,
          }) : ''}
        </div>
      </div>
    </div>`;

  el.innerHTML = `
    ${_panelHtml}
    <div class="vtt-fiche vtt-fiche--compact${_ctrl && _inCombat ? ' vtt-fiche--duel' : ''}">
      ${_summary}
      ${_tactic ? `<span class="vtt-fiche-actions-separator" aria-hidden="true"></span>${_tactic}` : ''}
      ${(_identitySheetBtn || _creatureAction || _manageButton) ? `<span class="vtt-fiche-actions-separator" aria-hidden="true"></span><div class="vtt-fiche-actions">${_identitySheetBtn}${_creatureAction}${_manageButton}</div>` : ''}
      ${turnControls}
      ${_ctrl ? _finishButton(t, ld.displayName || t.name) : ''}

    </div>`;

  _wireResourceEditors(el);
  if (_manageSendOpen) _wireDestinationSearch(el, previousDestination);
  if (previousBodyScroll) el.querySelector('.vtt-fiche').scrollTop = previousBodyScroll;
  _wireInspectorPopover();
  const currentPanel = el.querySelector('.vtt-fiche-panel-body');
  if (beast) {
    wireCreatureSheet(currentPanel,plays,refreshCreatureReach);
    refreshCreatureReach();
  }
  if (currentPanel && _lastAnimatedPopover === _insTab) currentPanel.scrollTop = previousScroll;
  if (focusStep && beast) el.querySelector(`[data-vcd-step="${focusStep}"]`)?.focus({ preventScroll:true });
  if (_deployed) _lastAnimatedPopover = _deployed.k;
  if (_conditionPickerOpen) requestAnimationFrame(() => el.querySelector('.vtt-condition-picker input')?.focus());
}

export function _vttInsTab(tab) {
  _insTab = (_insTab === tab) ? null : tab;   // re-clic sur l'icône = replie
  _creatureSide = null;
  // Si le pupitre passe au format de poche pendant la consultation
  // (rotation, panneau latéral), garder le détail déjà ouvert à l'écran.
  if (_insTab) document.getElementById('vtt-pocket')?.setAttribute('aria-expanded','true');
  _conditionPickerOpen = _insTab === 'effets' && STATE.isAdmin
    && !(document.querySelector('#vtt-inspector .vtt-fiche-effects')?.querySelector('.vtt-effect-tile:not(.add)'));
  _manageSendOpen = false;
  _manageDelegateOpen = false;
  if (!_insTab) _lastAnimatedPopover = null;
  const t = VS.selected ? (VS.tokens[VS.selected]?.data ?? null) : _defaultInspectorToken(null);
  _renderInspector(t);
}

export function _vttInsTogglePicker() {
  _conditionPickerOpen = !_conditionPickerOpen;
  const t = VS.selected ? (VS.tokens[VS.selected]?.data ?? null) : _defaultInspectorToken(null);
  _renderInspector(t);
}

export function _vttInsToggleManage(section) {
  if (section === 'pages') {
    _manageSendOpen = !_manageSendOpen;
    if (_manageSendOpen) {
      _sendFailure = false;
      const task = _sendLoading = _requestSceneCatalog();
      task.then(ok => {
        if (task !== _sendLoading) return;
        _sendLoading = null;
        _sendFailure = !ok;
        if (_manageSendOpen) _renderInspectorSoon();
      });
    }
  }
  if (section === 'delegates') _manageDelegateOpen = !_manageDelegateOpen;
  const t = VS.selected ? (VS.tokens[VS.selected]?.data ?? null) : _defaultInspectorToken(null);
  _renderInspector(t);
}

export async function _vttInsPurge(tokenId) {
  if (_purgeArmedUntil > Date.now()) {
    clearTimeout(_purgeTimer);
    _purgeArmedUntil = 0;
    await _vttClearBuffs(tokenId, { confirm:false });
    _renderInspectorSoon();
    return;
  }
  _purgeArmedUntil = Date.now() + 3000;
  const t = VS.selected ? (VS.tokens[VS.selected]?.data ?? null) : _defaultInspectorToken(null);
  _renderInspector(t);
  clearTimeout(_purgeTimer);
  _purgeTimer = setTimeout(() => {
    if (_purgeArmedUntil > Date.now()) return;
    _purgeArmedUntil = 0;
    const current = VS.selected ? (VS.tokens[VS.selected]?.data ?? null) : _defaultInspectorToken(null);
    _renderInspector(current);
  }, 3050);
}

// Filtre live du panneau « Jets de compétences » : masque/affiche les boutons et
// les groupes de caractéristiques sans reconstruire le panneau (garde le focus).
export function _vttSkillFilter(raw) {
  _skillFilter = raw || '';
  let total = 0;
  document.querySelectorAll('.vtt-ins-skills .vtt-sk-group').forEach(grp => {
    let vis = 0;
    grp.querySelectorAll('.vtt-skill-btn').forEach(btn => {
      const show = _searchIncludes(btn.dataset.skill || '', _skillFilter);
      btn.style.display = show ? '' : 'none';
      if (show) vis++;
    });
    grp.style.display = vis ? '' : 'none';
    total += vis;
  });
  document.querySelector('.vtt-ins-skills .vtt-sk-empty')
    ?.style.setProperty('display', total ? 'none' : '');
  document.querySelector('.vtt-skill-filter-clr')?.classList.toggle('hide', !_skillFilter);
}

export function _vttSkillFilterClear() {
  _skillFilter = '';
  const inp = document.querySelector('.vtt-skill-filter-input');
  if (inp) { inp.value = ''; }
  _vttSkillFilter('');
  inp?.focus();
}

// ── Données « Compétences » pour le LANCEUR DE DÉS du dock (vtt-dice.js) ──
// Renvoie une LISTE STRUCTURÉE (pas du HTML) — vtt-dice.js rend la grille + la barre
// partagée. Le calcul (statMod + eqBonus + profBonus) et le title détaillé restent
// ICI, inchangés. Contrat setJetsBuilder conservé : aucun import de vtt-dice.js.
//   → { hasSkills, who:{name,initial}, skills:[{name,stat,statKey,statColor,mod,
//        modStr,level,eqBonus,title}] }.
// Sans token contrôlable, un joueur conserve seulement les dés libres ; le MJ garde
// toutes les compétences avec un modificateur neutre et le bonus contextuel du lanceur.
// Les « Actions de combat » (Courir) et « Actions de la créature »
// NE sont plus ici : elles vivent dans la modale « Action tactique ».
export function _vttBuildJetsBody(explicitId) {
  const uid = STATE.user?.uid;
  const { token: t, actorId, candidates } = resolveVttRollActor(
    VS.selected, VS.tokens, VS.activePage?.id, token => _canControlToken(token, uid),
    { explicitId, isAdmin: STATE.isAdmin },
  );
  const genericMjRoll = STATE.isAdmin && actorId === VTT_ROLL_WITHOUT_TOKEN;
  const describe = token => {
    const ld = token ? _live(token) : null;
    const name = token ? (ld?.displayName || token.name || 'Personnage') : genericMjRoll ? 'Maître du jeu' : 'Sans personnage';
    return {
      id: token?.id || actorId,
      relay: controlRelay(VS.characters[token?.characterId], STATE.adventure, uid)?.active,
      name,
      initial: genericMjRoll ? 'MJ' : (token ? name.trim().slice(0, 1).toUpperCase() || '?' : '—'),
      avatar: token ? (ld?.displayImage || token.imageUrl || null) : genericMjRoll
        ? (STATE.profile?.photoURL || STATE.profile?.photo || STATE.profile?.avatar || null) : null,
      delegated: !!(token && !STATE.isAdmin && token.ownerId !== uid && VS.characters[token.characterId]?.uid !== uid),
    };
  };
  const who = actorId ? describe(t) : null;
  // Ne pas recalculer la fiche de toute la scène à chaque lettre tapée.
  // Seul le personnage actif a besoin de son portrait et de ses modificateurs.
  const choices = STATE.isAdmin ? candidates.map(pion => ({
    id:pion.id, hidden:pion.visible === false, position:` · case ${pion.col+1}, ${pion.row+1}`,
    group:pion.characterId ? 'Personnages' : pion.npcId ? 'PNJ' : 'Créatures',
    name:VS.characters[pion.characterId]?.nom || VS.npcs[pion.npcId]?.nom || pion.name || VS.bestiary[pion.beastId]?.nom || 'Pion',
  })) : (candidates.length > 1 || (explicitId && !t)) ? candidates.map(describe) : [];
  const check = _prepareTokenChecks(t);
  const abilities = _abilityChoices(t, check);
  if ((!t && !genericMjRoll) || !VS.diceSkills.length) return { hasSkills: false, who, choices, abilities, token: t };

  // Le lanceur applique le tri choisi après avoir réuni les tests et les caractéristiques.
  const skills = normalizeDiceSkills(VS.diceSkills, [])
    .map((s) => {
      const statKey = _STAT_KEY[s.stat] || '';
      const { mod:statMod, equipSkillBonus:eqBonus, level, skillProfBonus:profBonus, base:mod,
        totalModifier, effectiveRollMode, armorRollMode, conditionRollMode, skillSource } = check(statKey,s.name);
      const modStr = mod > 0 ? `+${mod}` : mod < 0 ? `${mod}` : '±0';
      const parts = genericMjRoll
        ? ['Jet MJ sans token', 'base +0']
        : [`base ${statMod >= 0 ? '+' : ''}${statMod}`];
      if (eqBonus) parts.push(`équip. ${eqBonus > 0 ? '+' : ''}${eqBonus}`);
      if (profBonus) parts.push(`${level === 'expert' ? 'expertise' : 'maîtrise'} +${profBonus}`);
      if (skillSource) parts.push(`Talent : ${skillSource}`);
      if (armorRollMode) parts.push(`Armure : ${checkModeLabel(armorRollMode)}`);
      if (conditionRollMode) parts.push(`États : ${checkModeLabel(conditionRollMode)}`);
      parts.push(`Jet : ${checkModeLabel(effectiveRollMode)}`);
      return {
        name: s.name,
        stat: s.stat || '',
        statKey,
        statColor: _STAT_COLOR[s.stat] || 'var(--text-dim)',
        mod, modStr, level, eqBonus, totalModifier, effectiveRollMode,
        title: parts.join(' · '),
      };
    });

  return { hasSkills: skills.length > 0, who, choices, abilities, token: t, skills };
}
