// ══════════════════════════════════════════════════════════════════════════════
// VTT-DICE.JS — Lanceur de dés & compétences (popover du dock 🎲)
// ══════════════════════════════════════════════════════════════════════════════
// Un seul lanceur pour les caractéristiques, les compétences et les jets libres.
// Ouvrir depuis la fiche prépare le même choix que depuis la liste : seul le
// bouton de validation appelle le moteur. Mode, bonus et historique sont partagés.
//
// Le jet est diffusé dans le log VTT (rendu local immédiat puis Firestore).
// ══════════════════════════════════════════════════════════════════════════════

import { addDoc, serverTimestamp } from '../../config/firebase.js';
import { STATE } from '../../core/state.js';
import { showNotif } from '../../shared/notifications.js';
import { _esc, foldText } from '../../shared/html.js';
import { VS } from './vtt-state.js';
import { lsJson } from '../../shared/local-storage.js';
import { diceDirectory } from './vtt-dice-directory.js';
import { checkModeLabel, checkInvitation } from './vtt-checks.js';
import { _chatMsgs, _vttPublishOptimisticLog } from './vtt-chat.js';
import { _vttRollSkill } from './vtt-emotes.js';
import { _logGmCol } from './vtt-refs.js';
import { _syncRollTurnHints } from './vtt-combat-tracker.js';
import { canRepeatRoll, rollActorKey, VTT_ROLL_WITHOUT_TOKEN } from './vtt-token-control.js';
import { openVttSessionDockPanel, registerVttSessionDockPanel, syncVttSessionDock } from './vtt-session-dock.js';
import {
  MAX_SIMULATED_DICE, rollDiceGroups, simulatedDiceSlots, validateSimulatedValues,
} from './vtt-dice-simulation.js';

// ── État local (partie « dés libres » + sélection) ──────────────────
let _diceFormula = {};          // { faces→count } ex: { 20:2, 6:1 }
let _diceQuery   = '';          // texte de la barre de commande (filtre OU formule)
let _dicePane = 'tests';
let _diceSort = 'stat';
const SORTS = [['stat','Par carac.'], ['name','A–Z'], ['bonus','Par bonus']];
const _sortKey = () => 'vtt-dice-sort:' + (STATE.user?.uid || 'local');
let _diceSel     = null;        // { name, stat } compétence sélectionnée
let _diceActorId = null;        // choix explicite, pour l'ouverture courante
let _diceActorPage = null;
let _displayedActor = null;
const CHOOSE_AGAIN = '@choose';
let _diceCloseOut = null;
let _histWired   = false;       // écouteur d'évènement d'historique posé une fois
let _simSignature = '';
const _ROLL_HIST_MAX = 6;
// Mode/bonus PARTAGÉS : VS.rollMode / VS.rollBonus (lus aussi par _vttRollSkill).

// Builder de compétences injecté depuis vtt.js (contrat setJetsBuilder conservé).
let _jetsBuilder = null;
export function setJetsBuilder(fn) { _jetsBuilder = fn; }

// Les brouillons et les résultats privés appartiennent à cette table et ce rôle.
let _diceContext = null;
export function enterDiceContext(adventureId, hidden) {
  const key = JSON.stringify([adventureId, STATE.user?.uid, STATE.isAdmin]);
  if (key === _diceContext) return;
  _diceContext = key;
  const sort = lsJson.get(_sortKey());
  _diceSort = SORTS.some(([id]) => id === sort) ? sort : 'stat';
  _diceSel = null;
  _diceQuery = '';
  _diceFormula = {};
  _dicePane = 'tests';
  _diceActorId = null;
  _diceActorPage = null;
  _displayedActor = null;
  VS.rollBonus = 0;
  VS.rollMode = 'normal';
  VS.rollHidden = !!STATE.isAdmin && !!hidden;
  VS.rollHistory = [];
  _resetSimulatedRoll();
}

const _ALL_DICE = [4, 6, 8, 10, 12, 20, 100];
const _clampBonus = n => Math.max(-20, Math.min(20, Math.trunc(Number(n) || 0)));
const _sn = n => n >= 0 ? `+${n}` : String(n);
const icon = name => `<svg aria-hidden="true" class="vtt-roll-ico"><use href="./assets/img/icons.svg#icon-${name}"/></svg>`;
const _hasDice = (formula = _diceFormula) => Object.values(formula).some(v => v > 0);

// Formule lisible d'un objet {faces→count} : "2d6 + 1d4".
function _facesStr(formula) {
  return Object.keys(formula).map(Number).sort((a, b) => b - a)
    .filter(f => formula[f] > 0).map(f => `${formula[f]}d${f === 100 ? '%' : f}`).join(' + ');
}

// Parseur de formule aligné sur _diceFormula ({faces→count} + bonus entier).
// Accepte 2d6+3, 1d20+5, 2d6+1d4+2, d100/d%. Refuse SILENCIEUSEMENT le reste
// (→ le texte reste un filtre de compétence). Dés en `+` uniquement, un seul
// bonus plat final (positif ou négatif).
function _parseFormula(raw) {
  const s = String(raw || '').toLowerCase().replace(/\s+/g, '').replace(/−/g, '-').replace(/d%/g, 'd100');
  if (!s || !/^\d*d\d+(\+\d*d\d+)*([+-]\d+)?$/.test(s)) return null;
  let dicePart = s, bonus = 0;
  const tail = s.match(/[+-]\d+$/);
  if (tail) { bonus = parseInt(tail[0], 10) || 0; dicePart = s.slice(0, -tail[0].length); }
  const faces = {};
  for (const term of dicePart.split('+')) {
    if (!term) continue;
    const m = term.match(/^(\d*)d(\d+)$/);
    if (!m) return null;
    const count = m[1] ? parseInt(m[1], 10) : 1;
    const f = parseInt(m[2], 10);
    if (!count || count > 99 || f < 2 || f > 1000) return null;   // bornes de sécurité
    faces[f] = (faces[f] || 0) + count;
    if (faces[f] > 99) return null;
  }
  if (!Object.keys(faces).length) return null;
  return { faces, bonus:_clampBonus(bonus) };
}

// ── Ouverture / fermeture du popover ────────────────────────────────
function _closeDicePanel() {
  const panel = document.getElementById('vtt-dice-panel');
  const btn   = document.getElementById('vtt-dice-trigger');
  if (panel?.contains(document.activeElement)) btn?.focus({ preventScroll:true });
  if (panel) { panel.dataset.open = '0'; panel.style.display = 'none'; panel.setAttribute('aria-hidden', 'true'); }
  btn?.classList.remove('active');
  btn?.setAttribute('aria-expanded', 'false');
  if (_diceCloseOut) { document.removeEventListener('mousedown', _diceCloseOut, true); _diceCloseOut = null; }
  _resetSimulatedRoll();
  if (_diceSel?.requested) _diceSel = null;
  _diceActorId = null;
  _diceActorPage = null;
  _displayedActor = null;
  syncVttSessionDock();
}

function _vttToggleDice() {
  const panel = document.getElementById('vtt-dice-panel'); if (!panel) return;
  // Rafraîchit le panneau quand l'état de jet partagé change (jet de compétence
  // poussé dans l'historique, bascule visibilité MJ) — via évènement DOM émis par
  // vtt-emotes.js, sans import croisé (évite la dépendance circulaire).
  if (!_histWired) {
    _histWired = true;
    document.addEventListener('vtt-roll-history', () => {
      const p = document.getElementById('vtt-dice-panel');
      if (p?.dataset.open === '1') _renderDicePanel();
    });
    document.addEventListener('keydown', _diceKeys);
    // Dés libres : clic gauche = +1 (data-vtt-fn), clic droit = −1 (ici, sans menu).
    document.addEventListener('contextmenu', (e) => {
      const die = e.target?.closest?.('#vtt-dice-panel .vtt-dice-die-btn[data-die]');
      if (die) { e.preventDefault(); _vttDiceRemoveDie(+die.dataset.die); }
    });
  }
  if (panel.dataset.open === '1') { _closeDicePanel(); return; }
  openVttSessionDockPanel('dice');
  panel.dataset.open = '1'; panel.style.display = 'flex'; panel.setAttribute('aria-hidden', 'false');
  const trigger = document.getElementById('vtt-dice-trigger');
  trigger?.classList.add('active');
  trigger?.setAttribute('aria-expanded', 'true');
  syncVttSessionDock();
  _renderDicePanel(true);
  if (!window.matchMedia('(pointer:coarse)').matches) {
    const first = panel.querySelector('#vtt-dice-cmd,.vtt-actor-option')
      || panel.querySelector('#vtt-dice-actor,.vtt-dice-go:not(:disabled)') || panel.querySelector('.vtt-roll-close');
    first?.focus({ preventScroll:true });
  }
  _diceCloseOut = e => { const f = document.querySelector('.vtt-dice-float'); if (f && !f.contains(e.target)) _closeDicePanel(); };
  document.addEventListener('mousedown', _diceCloseOut, true);
}

registerVttSessionDockPanel('dice', 'vtt-dice-panel', '#vtt-dice-trigger', _closeDicePanel);

// ── Handlers ────────────────────────────────────────────────────────
function _vttDicePane(pane) {
  if (pane === 'free' || _diceSel?.requested) _diceSel = null;
  if (pane === 'tests') _diceFormula = {};
  _dicePane = pane;
  _diceQuery = '';
  _renderDicePanel(true);
}
function _vttDiceSort(order) {
  if (!SORTS.some(([id]) => id === order)) return;
  _diceSort = order;
  lsJson.set(_sortKey(), order);
  _renderDicePanel(true);
}
function _vttDiceCmdInput(v) {
  _diceQuery = String(v || '');
  if (_diceQuery) { _diceSel = null; _diceFormula = {}; }
  _renderDicePanel(true);
  if (!v) document.getElementById('vtt-dice-cmd')?.focus({ preventScroll:true });
}
function _vttDiceCmdEnter() {
  const panel = document.getElementById('vtt-dice-panel');
  if (!panel) return;
  const first = panel.querySelector('[data-check]');
  if (_diceQuery.trim() && first) {
    first.click();
    panel.querySelector('.vtt-dice-go')?.focus({ preventScroll:true });
  } else panel.querySelector('.vtt-dice-go:not([disabled])')?.click();
}
function _diceKeys(e) {
  const panel = e.target?.closest?.('#vtt-dice-panel[data-open="1"]');
  if (!panel || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
  const field = panel.querySelector('#vtt-dice-cmd');
  if (e.target === field && e.key === 'Enter') {
    e.preventDefault();
    if (!e.repeat) _vttDiceCmdEnter();
  } else if (e.key === '/' && field && !e.target.closest('input,select')) {
    e.preventDefault();
    field.focus();
    field.select();
  } else if (['ArrowDown','ArrowUp'].includes(e.key) && (e.target === field || e.target.hasAttribute('data-check'))) {
    const rows = [...panel.querySelectorAll('[data-check]')];
    if (!rows.length) return;
    e.preventDefault();
    const next = rows.indexOf(e.target) + (e.key === 'ArrowDown' ? 1 : -1);
    const target = next < 0 ? field : rows[next] || rows.at(-1);
    target.focus({ preventScroll:true });
    target.scrollIntoView({ block:'nearest' });
  }
}
function _vttDiceChooseActor(id) {
  const picker = document.querySelector('#vtt-dice-panel .vtt-actor-picker');
  if (_diceActorId !== id) _resetSimulatedRoll();
  _displayedActor = null;
  _diceActorId = id || null;
  _diceActorPage = VS.activePage?.id || null;
  _renderDicePanel();
  if (picker && !picker.isConnected && !window.matchMedia('(pointer:coarse)').matches) {
    document.getElementById('vtt-dice-cmd')?.focus({ preventScroll:true });
  }
}

// Une modification à distance ne doit pas transférer un jet en préparation
// au nouveau personnage du pion, ni au premier autre pion encore contrôlé.
export function syncDiceActor(canControl) {
  if (!_displayedActor) return;
  const { id, key, pageId } = _displayedActor;
  const token = VS.tokens[id]?.data;
  if (token && pageId === VS.activePage?.id && token.pageId === pageId
      && (STATE.isAdmin || token.visible !== false) && canControl(token)
      && key && key === rollActorKey(token, VS.characters)) return;
  _vttDiceChooseActor(CHOOSE_AGAIN);
}

function _diceActors() {
  if (_diceActorPage !== (VS.activePage?.id || null)) _diceActorId = null;
  return _jetsBuilder?.(_diceActorId) || {};
}
// Invitation publique : même préparation, même sélection explicite du personnage
// et même lancer que depuis « Tests ». Le clic sur le journal ne lance rien.
export function _vttPrepareCheck(button) {
  const panel = document.getElementById('vtt-dice-panel');
  const message = _chatMsgs.find(m => m.id === button?.dataset.entry && m.type === 'chat' && !m._optimistic);
  const invitation = checkInvitation(message?.checkRequest, VS.diceSkills, true);
  if (!panel || !invitation || invitation.text !== message.text) {
    showNotif('Cette demande n’est plus disponible.', 'info');
    return;
  }
  _resetSimulatedRoll();
  _dicePane = 'tests';
  _diceSel = { ...invitation.checkRequest, requested:message.id, ability:false };
  _diceFormula = {};
  _diceQuery = '';
  if (panel.dataset.open === '1') _renderDicePanel();
  else _vttToggleDice();
  const select = panel.querySelector('#vtt-dice-actor');
  if (select) select.focus({ preventScroll:true });
}

export async function _vttAnswerCheck(button) {
  const request = _diceSel;
  if (!request?.requested || request.busy || !button.isConnected) return;
  const message = _chatMsgs.find(m => m.id === request.requested && m.type === 'chat');
  const current = checkInvitation(message?.checkRequest, VS.diceSkills, true);
  if (!current || current.text !== message.text || request.name !== current.checkRequest.name ||
      request.stat !== current.checkRequest.stat || request.dd !== current.checkRequest.dd) {
    showNotif('Cette demande n’est plus disponible.', 'info');
    _closeDicePanel();
    return;
  }
  const who = _diceActors().who;
  if (!who || who.id !== button.dataset.actor) {
    _vttDiceChooseActor(CHOOSE_AGAIN);
    return;
  }
  request.busy = true;
  button.disabled = true;
  try {
    const ok = await _vttRollSkill(request.name, request.stat, who.id, 'skill', request.requested);
    if (ok && request === _diceSel) _closeDicePanel();
  } finally {
    request.busy = false;
    if (request === _diceSel) _renderDicePanel();
  }
}

function _vttDiceSelectSkill(button, event) {
  const { name, stat, kind } = button.dataset;
  const ability = kind === 'ability';
  if (_diceSel?.name === name && !!_diceSel.ability === ability && _diceSel.stat === stat) return;
  _diceSel = { name, stat, ability };
  _dicePane = 'tests';
  _diceFormula = {};
  _diceQuery = '';
  _renderDicePanel();
  document.querySelector('#vtt-dice-panel [data-check][aria-pressed=true]')?.scrollIntoView({ block:'nearest' });
  if (event?.detail === 0) document.querySelector('#vtt-dice-panel .vtt-dice-go')?.focus({ preventScroll:true });
}

// Les noms viennent du catalogue du MJ, pas de la grammaire des arguments
// du dispatcher : même « 1 | 2 » doit être transmis tel quel au moteur.
function _vttLaunchCheck(button) {
  const { who, skills, abilities } = _diceActors();
  const cur = _currentRoll(skills || [], who?.id, abilities);
  if (!who || who.id !== button.dataset.actor || cur?.kind !== 'skill' || cur.label !== button.dataset.name) {
    _renderDicePanel();
    return;
  }
  return _vttRollSkill(cur.label, cur.stat, who.id, cur.ability ? 'ability' : 'skill');
}
function _adoptTypedDice() {
  const typed = _parseFormula(_diceQuery);
  if (!typed) return;
  _diceFormula = typed.faces;
  VS.rollBonus = typed.bonus;
  _dicePane = 'free';
  _diceQuery = '';
}
function _vttDiceAddDie(f) {
  _adoptTypedDice();
  // Un premier dé libre démarre un nouveau jet : il ne doit pas hériter du
  // mode avantage/désavantage de la compétence précédemment sélectionnée.
  // Les clics suivants conservent en revanche le mode choisi pour ce jet libre.
  if (!_hasDice()) VS.rollMode = 'normal';
  if ((_diceFormula[f] || 0) >= 99) return;
  _dicePane = 'free';
  _diceFormula[f] = (_diceFormula[f] || 0) + 1;
  _diceSel = null;
  _diceQuery = '';
  _renderDicePanel();
}
function _vttDiceRemoveDie(f) { _adoptTypedDice(); if (_diceFormula[f] > 1) _diceFormula[f]--; else delete _diceFormula[f]; _renderDicePanel(); }
function _vttDiceClear() {
  _diceFormula = {};
  _diceQuery = '';
  VS.rollBonus = 0;
  VS.rollMode = 'normal';
  _resetSimulatedRoll();
  _renderDicePanel();
}
function _vttDiceMode(m) { VS.rollMode = m; _renderDicePanel(); }               // PARTAGÉ
function _vttDiceBonusStep(d) { _adoptTypedDice(); VS.rollBonus = _clampBonus((VS.rollBonus || 0) + (+d)); _renderDicePanel(); }
function _vttDiceBonusSet(v) {
  _adoptTypedDice();
  VS.rollBonus = _clampBonus(parseInt(v, 10) || 0);
  _renderDicePanel();
}

function _resetSimulatedRoll() {
  VS.rollSimulated = false;
  VS.rollSimValues = [];
  _simSignature = '';
}

function _simulationFormula(cur) {
  if (!cur) return {};
  if (cur.kind === 'skill') return { 20: 1 };
  return _parseFormula(_diceQuery)?.faces || _diceFormula;
}

function _simulationSlots(cur) {
  return simulatedDiceSlots(_simulationFormula(cur), cur.effectiveRollMode || VS.rollMode || 'normal');
}

function _syncSimulationValues(cur, slots) {
  const signature = `${cur?.kind || ''}:${cur?.label || ''}:${VS.rollMode || 'normal'}:${slots.map(slot => slot.faces).join(',')}`;
  if (_simSignature === signature && VS.rollSimValues.length === slots.length) return;
  _simSignature = signature;
  VS.rollSimValues = slots.map(() => null);
}

function _vttDiceSimToggle() {
  if (!STATE.isAdmin) return;
  VS.rollSimulated = !VS.rollSimulated;
  VS.rollSimValues = [];
  _simSignature = '';
  _renderDicePanel();
}

function _vttDiceSimSet(index, input) {
  if (!STATE.isAdmin || !VS.rollSimulated) return;
  const slotIndex = Number(index);
  if (!Number.isInteger(slotIndex) || slotIndex < 0) return;
  VS.rollSimValues[slotIndex] = String(input?.value ?? '').trim();
  // Ne jamais reconstruire le champ pendant la frappe : sur un input number,
  // le navigateur replace alors parfois le curseur au début ("20" devenait
  // "02"). On valide en place et on active le bouton sans toucher au focus.
  const fields = [...document.querySelectorAll('#vtt-dice-panel .vtt-dice-sim-values input')];
  fields.forEach(field => {
    const natural = Number(field.value);
    const valid = field.value !== '' && Number.isInteger(natural)
      && natural >= Number(field.min) && natural <= Number(field.max);
    field.closest('label')?.classList.toggle('invalid', field.value !== '' && !valid);
  });
  const ready = fields.length > 0 && fields.every(field => {
    const natural = Number(field.value);
    return field.value !== '' && Number.isInteger(natural)
      && natural >= Number(field.min) && natural <= Number(field.max);
  });
  const launch = document.querySelector('#vtt-dice-panel .vtt-dice-go');
  if (launch) launch.disabled = !ready || !launch.dataset.vttFn;
}

// Aperçu et envoi relisent la même compétence ; une formule tapée est un jet libre.
function _currentRoll(skills, actorId, abilities = []) {
  const typed = _parseFormula(_diceQuery);
  if (!typed && _diceSel) {
    const configured = skills.find(s => s.stat === _diceSel.stat && s.name === _diceSel.name)
      || (_diceSel.ability && skills.find(s => s.stat === _diceSel.stat && foldText(s.name) === foldText(_diceSel.name)));
    const sk = configured || (_diceSel.ability && abilities.find(s => s.stat === _diceSel.stat));
    if (!sk) return null;
    return {
      kind:'skill', label:sk.name, stat:sk.stat, ability:!configured, d20:true,
      formula:`1d20 ${sk.totalModifier < 0 ? '−' : '+'} ${Math.abs(sk.totalModifier)}`,
      effectiveRollMode:sk.effectiveRollMode, details:sk.title || '',
      go:{ fn:'_vttLaunchCheck', args:'$this' },
    };
  }
  const dice = typed?.faces || _diceFormula;
  if (!_hasDice(dice)) return null;
  const bonus = typed ? typed.bonus : VS.rollBonus || 0;
  return {
    kind:'free', label:'Dés libres', d20:dice[20] === 1,
    formula:_facesStr(dice) + (bonus ? ` ${bonus > 0 ? '+' : '−'} ${Math.abs(bonus)}` : ''),
    go:typed ? { fn:'_vttDiceRollTyped', args:actorId || '' } : { fn:'_vttDiceRoll', args:`keep|${actorId || ''}` },
  };
}

function _diceAvatar(who) {
  return who?.avatar
    ? `<img class="vtt-dice-who-av" src="${_esc(who.avatar)}" alt="">`
    : `<span class="vtt-dice-who-av" aria-hidden="true">${_esc(who?.initial || '?')}</span>`;
}

const closeButton = `<button type="button" class="vtt-roll-close" data-vtt-fn="_closeDicePanel" title="Fermer (Échap)" aria-label="Fermer le lanceur de dés">${icon('x')}</button>`;

function _dicePicker(choices) {
  const pick = (id, avatar, name, note) => `<button type="button" class="vtt-actor-option"
    value="${_esc(id)}" data-vtt-fn="_vttDiceChooseActor" data-vtt-args="$value">
      ${avatar}<span>${_esc(name)}<small>${_esc(note)}</small></span>${icon('chevron')}
    </button>`;
  return `<header class="vtt-roll-title"><b>Qui lance ?</b>${closeButton}</header>
    <div class="vtt-dice-body vtt-actor-picker">${choices.map(c => {
      const owner = c.delegated ? 'Délégué' : 'Ton personnage';
      const relay = c.relay && (c.relay.mine ? 'Tu as la main' : c.relay.label + ' a la main');
      return pick(c.id, _diceAvatar(c), c.name, [owner,relay].filter(Boolean).join(' · '));
    }).join('')}
    ${pick(VTT_ROLL_WITHOUT_TOKEN, icon('cube'), 'Sans personnage', 'Dés libres uniquement')}</div>`;
}

function _diceHeader({ who, choices = [] }, requested) {
  const actorOption = (choice, suffix = '') => {
    const relay = choice.relay && (choice.relay.mine ? 'À toi' : choice.relay.label + ' a la main');
    const label = [choice.name + suffix, choice.delegated && 'Délégué', relay, choice.hidden && 'Masqué'].filter(Boolean).join(' · ');
    return `<option value="${_esc(choice.id)}" ${choice.id === who?.id ? 'selected' : ''}>${_esc(label)}</option>`;
  };
  const accountOption = `<option value="${VTT_ROLL_WITHOUT_TOKEN}" ${who?.id === VTT_ROLL_WITHOUT_TOKEN ? 'selected' : ''}>${STATE.isAdmin ? 'Maître du jeu' : 'Sans personnage (dés libres)'}</option>`;
  const actorOptions = STATE.isAdmin ? accountOption + ['Personnages','PNJ','Créatures'].map(group => {
    const members = choices.filter(c => c.group === group).sort((a,b) => a.name.localeCompare(b.name,'fr',{numeric:true}));
    if (!members.length) return '';
    const options = members.map((c,i) => {
      const repeated = c.name === members[i-1]?.name || c.name === members[i+1]?.name;
      return actorOption(c, repeated ? c.position : '');
    });
    return `<optgroup label="${group}">${options.join('')}</optgroup>`;
  }).join('') : choices.map(choice => actorOption(choice)).join('') + accountOption;

  const canChoose = choices.length || (!who && _diceActorId);
  const title = who?.name || (_diceActorId === CHOOSE_AGAIN ? 'Choisir à nouveau' : 'Choisir un personnage');
  const relay = who?.relay && (who.relay.mine ? 'À toi' : who.relay.label + ' a la main');
  const note = [who?.delegated && 'Délégué', relay && !who.relay.mine && relay].filter(Boolean).join(' · ');
  return `<header class="vtt-roll-title">
    <div class="vtt-dice-who${who ? '' : ' needs-choice'}">
      <div class="vtt-roll-identity" title="${_esc([title, note].filter(Boolean).join(' · '))}">
        ${_diceAvatar(who)}<span><b>${_esc(title)}</b>${note ? `<small>${_esc(note)}</small>` : ''}</span>
        ${canChoose ? `${icon('chevron')}
          <select id="vtt-dice-actor" aria-label="Personnage qui lance" data-vtt-fn="_vttDiceChooseActor" data-vtt-on="change" data-vtt-args="$value">
            <option value="" disabled ${who ? '' : 'selected'}>Choisir un personnage</option>${actorOptions}
          </select>` : ''}
      </div>
    </div>
    <strong>${icon('cube')}${requested ? 'Jet demandé' : 'Lanceur de dés'}</strong>
    ${requested ? '<button type="button" class="vtt-all-checks" data-vtt-fn="_vttDicePane" data-vtt-args="tests">Tous les jets</button>' : ''}
    ${closeButton}
    <small id="vtt-dice-turn" data-actor="${_esc(who?.id || '')}" role="status" hidden></small>
  </header>`;
}

function _diceNavigation(pane, hasTests, query) {
  const tabs = [['tests','Tests'],['free','Dés libres'],['recent','Récents']];
  const placeholder = pane === 'free' ? 'Formule : 2d6+3…' : 'Rechercher un jet…';
  const nav = `<div class="vtt-roll-tabs" role="group" aria-label="Type de jet">
    ${tabs.filter(([id]) => id !== 'tests' || hasTests).map(([id,label]) => `<button type="button" aria-pressed="${pane === id}" data-vtt-fn="_vttDicePane" data-vtt-args="${id}">${label}</button>`).join('')}
  </div>`;
  if (pane === 'recent') return nav;
  return `${nav}<div class="vtt-dice-cmd">
    <div class="vtt-dice-bar">
      ${icon('search')}
      <input id="vtt-dice-cmd" type="text" value="${_esc(_diceQuery)}" aria-label="Chercher un test ou saisir une formule" placeholder="${placeholder}" autocomplete="off"
        data-vtt-fn="_vttDiceCmdInput" data-vtt-on="input" data-vtt-args="$value">
      <button type="button" title="Effacer" aria-label="Effacer" data-vtt-fn="_vttDiceCmdInput" ${!query ? 'hidden' : ''}>${icon('x')}</button>
    </div>
    ${pane === 'tests' ? `<label class="vtt-roll-sort" title="Trier les jets">
      ${icon('arrows-exchange')}
      <select aria-label="Trier les jets" id="vtt-dice-sort" data-vtt-fn="_vttDiceSort" data-vtt-on="change" data-vtt-args="$value">
        ${SORTS.map(([id,label]) => `<option value="${id}" ${_diceSort === id ? 'selected' : ''}>${label}</option>`).join('')}
      </select>
      ${icon('chevron')}
    </label>` : ''}
  </div>`;
}

function _checkButton(item, header = false, flat = false) {
  const active = _diceSel?.name === item.name && _diceSel.stat === item.stat;
  const mode = item.effectiveRollMode;
  const hint = item.level === 'expert' ? 'Expert' : item.level === 'forme' ? 'Maîtrise' : '';
  const equipment = item.eqBonus ? `<small class="vtt-check-equipment" aria-label="Équipement ${_sn(item.eqBonus)}">${icon('shield')}</small>` : '';
  const mark = mode === 'advantage' || mode === 'disadvantage'
    ? `<i class="roll-${mode}" aria-label="${checkModeLabel(mode)}">${icon('arrow-right')}</i>` : '';
  const info = [item.name, item.title || checkModeLabel(mode)].join(' · ');
  return `<button type="button" class="vtt-check${header ? ' is-stat' : ''}" aria-pressed="${active}" title="${_esc(info)}"
      data-vtt-fn="_vttDiceSelectSkill" data-vtt-args="$this|$event" data-check data-name="${_esc(item.name)}"
      data-stat="${_esc(item.stat)}" data-kind="${item.ability ? 'ability' : 'skill'}">
    <span class="vtt-check-icon">${active ? icon('check') : header ? icon('cube') : ''}</span>
    <span class="vtt-check-name">${_esc(item.name)}${hint ? ` <small>${hint}</small>` : ''}${equipment}</span>
    ${flat ? `<span class="vtt-check-stat" style="--ink:${item.statColor}">${_esc(item.stat)}</span>` : ''}
    <b>${mark}${_sn(item.totalModifier)}</b>
  </button>`;
}

function _testsList(jets, query) {
  const { columns, matches } = diceDirectory(jets.abilities, jets.skills, _diceSort, query);
  if (matches) return matches.length
    ? `<div class="vtt-check-list">${matches.map(row => _checkButton(row, false, true)).join('')}</div>`
    : '<p class="vtt-dice-empty">Aucun test trouvé. Essaie un nom, une caractéristique ou une formule comme 2d6+3.</p>';
  const family = ({ label, direct, color, rows }) =>
    `<section class="vtt-check-family" style="--ink:${color}" aria-label="${_esc(label)}">
      ${direct ? _checkButton(direct, true) : `<h3>${_esc(label)}</h3>`}
      ${rows.map(row => _checkButton(row)).join('')}
    </section>`;
  const short = columns.every(column => column.reduce((n, g) => n + 1 + g.rows.length, 0) <= 7);
  return `<div class="vtt-check-columns${short ? ' is-short' : ''}">${columns.map(column => `<div>${column.map(family).join('')}</div>`).join('')}</div>`;
}

function _freeDice(typed, invalid = false) {
  const formula = typed?.faces || _diceFormula;
  const types = [...new Set([..._ALL_DICE, ...Object.keys(formula).map(Number)])];
  return `<section class="vtt-free-grid" aria-label="Dés à ajouter">${types.map(f => {
    const count = formula[f] || 0;
    const label = `d${f}`;
    return `<div class="vtt-die-line" data-selected="${count > 0}">
      <button type="button" class="vtt-dice-die-btn" data-die="${f}" data-vtt-fn="_vttDiceAddDie" data-vtt-args="${f}" aria-label="Ajouter un ${label}" title="Ajouter un ${label} · clic droit pour retirer" ${count >= 99 ? 'disabled' : ''}>
        <strong>${label}</strong><span>${count}</span>${icon('plus')}
      </button>
      <button type="button" class="vtt-remove-die" data-vtt-fn="_vttDiceRemoveDie" data-vtt-args="${f}" aria-label="Retirer un ${label}" ${count ? '' : 'disabled'}>${icon('minus')}</button>
    </div>`;
  }).join('')}
  <button type="button" class="vtt-roll-clear" data-vtt-fn="_vttDiceClear" ${_hasDice(formula) || invalid ? '' : 'disabled'}>Vider</button></section>
  <p class="vtt-dice-help" role="status">${invalid
    ? 'Formule à compléter. Exemples : 1d20, 2d6+3 ou 1d8+1d4−2.'
    : 'Clique sur un dé pour l’ajouter ou saisis une formule, par exemple 2d6+3.'}</p>`;
}

function _recentRolls(who) {
  if (!VS.rollHistory.length) return '<p class="vtt-dice-empty">Tes six derniers jets apparaîtront ici.</p>';
  return VS.rollHistory.slice(0, _ROLL_HIST_MAX).map((h, i) => {
    const reroll = canRepeatRoll(h, who?.id, _displayedActor?.key);
    const label = h.kind === 'skill' ? h.label || 'Compétence' : 'Dés libres';
    const details = [h.actorName, h.formulaStr, h.natural != null && `dé ${h.natural}`].filter(Boolean);
    return `<div class="vtt-recent-line">
      <button type="button" data-vtt-fn="_vttDiceUseHistory" data-vtt-args="${i}" title="Préparer sans lancer">
        <strong>${_esc(label)}${h.simulated ? ' · Simulé' : h.gmOnly ? ' · Privé' : ''}</strong>
        <small>${_esc(details.join(' · '))}</small>
        <b class="${h.crit ? 'crit' : h.fail ? 'fail' : ''}">${_esc(String(h.total))}</b>
      </button>
      <button type="button" data-vtt-fn="${reroll ? '_vttDiceRerollHistory' : '_vttDiceUseHistory'}" data-vtt-args="${i}">${reroll ? 'Relancer' : 'Préparer'}</button>
    </div>`;
  }).join('');
}

function _rollControls(cur, who, jets, typed) {
  const requested = _diceSel?.requested;
  const bonus = typed ? typed.bonus : VS.rollBonus || 0;
  const mode = VS.rollMode || 'normal';
  const actual = cur?.effectiveRollMode || mode;
  const adjustment = actual === 'normal' ? 'Avantage et désavantage s’annulent'
    : actual === 'advantage' ? 'Avantage automatique · meilleur des 2 d20' : 'Désavantage automatique · moins bon des 2 d20';
  const isMj = !!STATE.isAdmin;
  const concealed = isMj && jets.token?.visible === false;
  if (concealed && VS.rollSimulated) _resetSimulatedRoll();
  const simulationSlots = isMj && VS.rollSimulated && cur ? _simulationSlots(cur) : [];
  if (VS.rollSimulated) _syncSimulationValues(cur, simulationSlots);
  const simulationTooLarge = simulationSlots.length > MAX_SIMULATED_DICE;
  const simulatedValues = VS.rollSimulated && !simulationTooLarge
    ? validateSimulatedValues(simulationSlots, VS.rollSimValues)
    : null;
  const simulatedReady = !VS.rollSimulated || !!simulatedValues;

  const simulationHtml = isMj && !concealed ? `<div class="vtt-dice-simulation${VS.rollSimulated ? ' active' : ''}">
      <button type="button" class="vtt-dice-sim-toggle" id="vtt-roll-fix" data-vtt-fn="_vttDiceSimToggle" aria-pressed="${VS.rollSimulated}" ${cur || VS.rollSimulated ? '' : 'disabled'}>
        <b>Fixer les dés</b><span>${VS.rollSimulated ? 'Activé' : 'MJ'}</span>
      </button>
      ${VS.rollSimulated ? `<div class="vtt-dice-sim-content">
        <p><strong>Jet public</strong> · signalé dans le chat · ignoré par les statistiques</p>
        ${simulationTooLarge
          ? `<div class="vtt-dice-sim-warning">Maximum ${MAX_SIMULATED_DICE} dés par test simulé.</div>`
          : `<div class="vtt-dice-sim-values">${simulationSlots.map((slot, index) => {
              const value = VS.rollSimValues[index] ?? '';
              const valid = value !== '' && Number.isInteger(Number(value)) && Number(value) >= 1 && Number(value) <= slot.faces;
              return `<label class="${value !== '' && !valid ? 'invalid' : ''}"><span>${_esc(slot.label)}</span><input id="vtt-sim-die-${index}" type="number" inputmode="numeric" min="1" max="${slot.faces}" value="${_esc(value)}" placeholder="1–${slot.faces}" data-vtt-fn="_vttDiceSimSet" data-vtt-on="input" data-vtt-args="${index}|$this"></label>`;
            }).join('')}</div>`}
      </div>` : ''}
    </div>` : '';

  const visibility = concealed ? '<span class="vtt-dice-public-lock" title="Pion masqué : résultat réservé au MJ">MJ seul</span>'
    : VS.rollSimulated ? '<span class="vtt-dice-public-lock">Public</span>'
    : `<button type="button" class="vtt-dice-hide" id="vtt-roll-hide-btn" data-vtt-fn="_vttToggleRollHidden" aria-pressed="${VS.rollHidden}" title="${VS.rollHidden ? 'Jet privé : seul le MJ verra le résultat' : 'Jet public : les joueurs verront le résultat'}">${VS.rollHidden ? 'MJ seul' : 'Public'}</button>`;
  const actor = who?.id === VTT_ROLL_WITHOUT_TOKEN && !isMj ? 'Sans personnage' : who?.name;
  const label = !who ? 'Choisir qui lance' : VS.rollSimulated ? 'Publier le jet simulé'
    : actor === 'Sans personnage' ? 'Lancer sans personnage' : `Lancer pour ${actor}`;
  const action = cur && who ? `data-vtt-fn="${requested ? '_vttAnswerCheck' : cur.go.fn}" data-vtt-args="${requested ? '$this' : _esc(cur.go.args)}" data-actor="${_esc(who.id)}" data-name="${_esc(cur.label)}"` : '';
  const allow = action && !_diceSel?.busy && simulatedReady && !(VS.rollSimulated && simulationTooLarge);
  const title = cur?.label || (who ? 'Choisis un jet' : 'Choisis un personnage');
  const controls = [['disadvantage','Garde le plus bas'],['normal','Jet simple'],['advantage','Garde le plus haut']];
  return `<footer class="vtt-dice-roll">
    <div class="vtt-dice-sel" role="status">
      <strong title="${_esc(cur?.details || title)}">${_esc(title)}${requested && _diceSel.dd ? ` · DD ${_diceSel.dd}` : ''}</strong>
      ${cur?.d20 && actual !== mode ? `<small title="${_esc(cur.details)}">${adjustment}</small>` : ''}
      ${cur ? `<b title="${_esc(cur.formula)}">${_esc(cur.formula)}</b>` : ''}
    </div>
    ${isMj ? `<div class="vtt-dice-admin">${simulationHtml}${visibility}</div>` : ''}
    <div class="vtt-dice-mode" role="group" aria-label="Mode de lancer" title="Appliqué à un d20 seul">
      ${controls.map(([m, tip]) => `<button type="button" data-m="${m}" aria-pressed="${mode === m}" data-vtt-fn="_vttDiceMode" data-vtt-args="${m}" title="${tip}" ${!cur?.d20 ? 'disabled' : ''}>${checkModeLabel(m)}</button>`).join('')}
    </div>
    <div class="vtt-dice-knobs">
      <div class="vtt-dice-bonus${bonus ? ' set' : ''}" title="Bonus ou malus supplémentaire">
        <button aria-label="Diminuer le bonus" type="button" data-vtt-fn="_vttDiceBonusStep" data-vtt-args="-1">${icon('minus')}</button>
        <input id="vtt-bonus-val" type="number" aria-label="Bonus ou malus du jet" value="${bonus}" min="-20" max="20" data-vtt-fn="_vttDiceBonusSet" data-vtt-on="input" data-vtt-args="$value">
        <button aria-label="Augmenter le bonus" type="button" data-vtt-fn="_vttDiceBonusStep" data-vtt-args="1">${icon('plus')}</button>
      </div>
      <button type="button" class="vtt-dice-go${VS.rollSimulated ? ' simulated' : ''}" ${action} ${allow ? '' : 'disabled'} title="${_esc(label)}">${icon('cube')}<span>${_esc(label)}</span></button>
    </div>
  </footer>`;
}

// Conserver la saisie en cours même pendant une mise à jour distante du pion.
// En particulier, un « - » transitoire dans un champ numérique n'est pas zéro.
function _refreshDice(el, html, resetScroll) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const old = el.querySelector('.vtt-dice-body');
  const top = resetScroll ? 0 : old?.scrollTop || 0;
  const focus = el.contains(document.activeElement) ? document.activeElement : null;
  const sections = [...tpl.content.children];
  const sameLayout = el.children.length === sections.length &&
    sections.every((next, i) => el.children[i].tagName === next.tagName && el.children[i].classList.contains(next.classList[0]));
  if (!sameLayout) {
    el.replaceChildren(tpl.content);
  } else {
    sections.forEach((next, i) => {
      const current = el.children[i];
      if (current.isEqualNode(next)) return;
      if (current.contains(focus) && focus.id === 'vtt-dice-cmd') {
        if (focus.value !== _diceQuery) focus.value = _diceQuery;
        focus.placeholder = next.querySelector('input').placeholder;
        current.querySelector('button').hidden = !focus.value;
        const sort = current.querySelector('.vtt-roll-sort');
        const newSort = next.querySelector('.vtt-roll-sort');
        if (!newSort) sort?.remove();
        else if (!sort) current.append(newSort);
      } else if (current.contains(focus) && focus.id === 'vtt-bonus-val' && next.querySelector('#vtt-bonus-val')) {
        const value = next.querySelector('#vtt-bonus-val').value;
        if ((Number(focus.value) || 0) !== Number(value)) focus.value = value;
        current.querySelector('.vtt-dice-bonus').classList.toggle('set', !!Number(value));
        for (const selector of ['.vtt-dice-sel','.vtt-dice-admin','.vtt-dice-mode','.vtt-dice-go']) {
          current.querySelector(selector)?.replaceWith(next.querySelector(selector));
        }
      } else current.replaceWith(next);
    });
  }
  if (focus && !focus.isConnected) {
    const target = focus.id ? document.getElementById(focus.id) :
      [...el.querySelectorAll('button[data-vtt-fn]')].find(btn =>
        btn.dataset.vttFn === focus.dataset.vttFn && btn.dataset.vttArgs === focus.dataset.vttArgs &&
        btn.dataset.name === focus.dataset.name && btn.dataset.stat === focus.dataset.stat);
    if (target && el.contains(target)) target.focus({ preventScroll:true });
  }
  _syncRollTurnHints();
  const body = el.querySelector('.vtt-dice-body');
  if (body) body.scrollTop = top;
}

function _renderDicePanel(resetScroll = false) {
  const el = document.getElementById('vtt-dice-panel');
  if (el?.dataset.open !== '1') return;
  const jets = _diceActors();
  _displayedActor = jets.token ? {
    id:jets.token.id, key:rollActorKey(jets.token, VS.characters), pageId:jets.token.pageId,
  } : null;
  const { who, skills = [], abilities = [] } = jets;
  const requested = _diceSel?.requested;
  if (!who && !STATE.isAdmin && !requested) {
    _refreshDice(el, _dicePicker(jets.choices || []), true);
    return;
  }
  const typed = _parseFormula(_diceQuery);
  const query = _diceQuery.trim();
  const hasTests = who && (skills.length || abilities.length);
  const pane = _dicePane === 'recent' ? 'recent' : !hasTests ? 'free' : _dicePane;
  const cur = _currentRoll(skills, who?.id, abilities);
  const header = _diceHeader(jets, requested);

  if (requested) {
    const need = who && (who.id !== VTT_ROLL_WITHOUT_TOKEN || STATE.isAdmin)
      ? 'Ce test ne figure plus dans le catalogue.'
      : jets.choices?.length ? 'Choisis le personnage qui fera le jet.' : 'Un pion que tu contrôles doit être présent sur la scène.';
    const help = `<div class="vtt-dice-body vtt-request-actor">
      <strong>${_esc(_diceSel.name)}${_diceSel.dd ? ` · DD ${_diceSel.dd}` : ''}</strong>
      <span>${need}</span>
    </div>`;
    _refreshDice(el, header + (cur ? _rollControls(cur, who, jets, typed) : help), true);
    return;
  }
  const nav = _diceNavigation(pane, hasTests, query);
  const formula = pane === 'free' || typed || /^(?:\d+\s*(?:d|$)|d\s*[\d%])/i.test(query);
  const list = pane === 'recent' ? _recentRolls(who)
    : formula ? _freeDice(typed, !!query && !typed) : _testsList(jets, query);
  const roll = pane === 'recent' ? '' : _rollControls(cur, who, jets, typed);
  _refreshDice(el, `${header}${nav}<div class="vtt-dice-body">${list}</div>${roll}`, resetScroll);
}

function _vttDiceUseHistory(idx) {
  const h = VS.rollHistory[+idx]; if (!h) return;
  _resetSimulatedRoll();
  _dicePane = h.kind === 'skill' ? 'tests' : 'free';
  if (h.kind === 'skill') { _diceSel = { name: h.skillName || h.label, stat: h.stat || '', ability: h.ability }; _diceFormula = {}; _diceQuery = ''; }
  else { _diceQuery = (h.formulaStr || '').replace(/\s/g, ''); _diceFormula = {}; _diceSel = null; }
  VS.rollMode = h.requestedMode || h.mode || 'normal';
  VS.rollBonus = _clampBonus(h.bonus || 0);
  if (STATE.isAdmin && h.gmOnly) VS.rollHidden = true;
  _renderDicePanel(true);
  document.querySelector('#vtt-dice-panel [data-check][aria-pressed=true]')?.scrollIntoView({ block:'nearest' });
}
function _vttDiceRerollHistory(idx) {
  const entry = VS.rollHistory[+idx];
  _vttDiceUseHistory(idx);
  if (canRepeatRoll(entry, _diceActors().who?.id, _displayedActor?.key)) {
    document.querySelector('#vtt-dice-panel .vtt-dice-go:not([disabled])')?.click();
  }
}

// Formule tapée dans la barre → on remplit le plateau + bonus puis on lance,
// sans toucher à la logique de _vttDiceRoll.
function _vttDiceRollTyped(actorId) {
  const p = _parseFormula(_diceQuery); if (!p) return;
  _diceFormula = { ...p.faces };
  VS.rollBonus = _clampBonus(p.bonus);
  _diceQuery = ''; _diceSel = null;
  _dicePane = 'free';
  _vttDiceRoll(true, actorId);
}

// ── Jet de dés libre (logique INCHANGÉE ; source d'état = VS.rollMode/rollBonus) ──
function _vttDiceRoll(keepPanel, actorId) {
  const dice = _diceFormula;
  const faces = Object.keys(dice).map(Number).sort((a, b) => b - a);
  if (!faces.length && !VS.rollBonus) return;
  const { who, token } = _jetsBuilder?.(actorId) || {};
  if (!who || (actorId && who.id !== actorId)) {
    showNotif('Choisis qui lance le jet.', 'info');
    _renderDicePanel();
    return;
  }
  const authorName = STATE.profile?.pseudo || STATE.profile?.prenom || STATE.user?.displayName || 'Joueur';
  const mode = VS.rollMode || 'normal';
  const bonus = VS.rollBonus || 0;
  const simulated = !!(STATE.isAdmin && VS.rollSimulated);
  if (simulated && token?.visible === false) {
    showNotif('Pion masqué. Un jet simulé serait public.', 'warning');
    _renderDicePanel();
    return;
  }
  let rolled;
  try {
    rolled = rollDiceGroups(dice, mode, {
      simulatedValues: simulated ? VS.rollSimValues : null,
    });
  } catch (error) {
    showNotif(error.message, 'error');
    return;
  }
  const groups = rolled.groups;
  let total = rolled.total;
  total += bonus;

  const base = faces.map(f => `${dice[f]}d${f === 100 ? '%' : f}`).join('+');
  const formula = base + (bonus ? (base && bonus > 0 ? '+' : '') + bonus : '');

  const gmOnly = simulated ? false : STATE.isAdmin && (VS.rollHidden || token?.visible === false);
  const payload = {
    type: 'dice-free', authorId: STATE.user?.uid || null, authorName,
    ...(token ? { tokenId: token.id, characterId: token.characterId || null, characterName: who.name, characterImage: who.avatar } : {}),
    formula, groups, bonus, mode, total, gmOnly, simulated,
    statsExcluded: simulated || gmOnly,
    createdAt: serverTimestamp(),
  };
  const publish = gmOnly ? addDoc(_logGmCol(), payload) : _vttPublishOptimisticLog(payload);
  Promise.resolve(publish).catch(error => showNotif(`Erreur jet : ${error.message}`, 'error'));
  if (simulated) showNotif(`Jet simulé public : ${formula} = ${total}`, 'success');
  else if (gmOnly) showNotif(`Jet privé MJ : ${formula} = ${total} · invisible des joueurs`, 'success');

  // Historique UNIFIÉ (le plus récent en tête).
  VS.rollHistory.unshift({
    kind: 'free', label: 'Jet libre', actorId: who.id, actorKey:rollActorKey(token, VS.characters),
    actorName: who.name, formula: { ...dice }, bonus, mode, formulaStr: formula, total, simulated, gmOnly,
    natural:groups.find(g => g.faces === 20 && g.count === 1)?.subtotal,
  });
  if (VS.rollHistory.length > _ROLL_HIST_MAX) VS.rollHistory.length = _ROLL_HIST_MAX;

  if (simulated) _resetSimulatedRoll();
  if (keepPanel) _renderDicePanel();
  else _closeDicePanel();
}

export {
  _closeDicePanel,
  _renderDicePanel,
  _vttDiceAddDie,
  _vttDiceBonusSet,
  _vttDiceBonusStep,
  _vttDiceChooseActor,
  _vttDicePane,
  _vttDiceSort,
  _vttLaunchCheck,
  _vttDiceClear,
  _vttDiceCmdEnter,
  _vttDiceCmdInput,
  _vttDiceMode,
  _vttDiceRemoveDie,
  _vttDiceRerollHistory,
  _vttDiceRoll,
  _vttDiceRollTyped,
  _vttDiceSimSet,
  _vttDiceSimToggle,
  _vttDiceSelectSkill,
  _vttDiceUseHistory,
  _vttToggleDice,
};
