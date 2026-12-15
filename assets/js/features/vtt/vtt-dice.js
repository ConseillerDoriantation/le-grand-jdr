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
import { checkModeLabel, groupRollChoices, checkInvitation } from './vtt-checks.js';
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
const _clampBonus = (n) => Math.max(-20, Math.min(20, n | 0));
const _sn = (n) => (n > 0 ? `+${n}` : n < 0 ? `${n}` : '±0');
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
  const s = String(raw || '').toLowerCase().replace(/\s+/g, '').replace(/d%/g, 'd100');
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
    // ⏎ dans la barre de commande = lancer le jet courant. Écouteur au niveau
    // document (survit à un remontage du dock ; le dispatcher VTT ignore keydown
    // sur ce champ car il est en data-vtt-on="input").
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.repeat && !e.isComposing && e.target?.id === 'vtt-dice-cmd') { e.preventDefault(); _vttDiceCmdEnter(); }
    });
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
  _renderDicePanel();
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
  _renderDicePanel();
  const body = document.querySelector('#vtt-dice-panel .vtt-dice-body');
  if (body) body.scrollTop = 0;
}
function _vttDiceCmdInput(v) {
  _diceQuery = String(v || '');
  if (_diceQuery) { _diceSel = null; _diceFormula = {}; }
  _renderDicePanel();
}
function _vttDiceCmdEnter() { document.querySelector('#vtt-dice-panel .vtt-dice-go:not([disabled])')?.click(); }
function _vttDiceChooseActor(id) {
  if (_diceActorId !== id) _resetSimulatedRoll();
  _displayedActor = null;
  _diceActorId = id || null;
  _diceActorPage = VS.activePage?.id || null;
  _renderDicePanel();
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

function _vttDiceSelectSkill(name, stat, kind = 'skill') {
  _dicePane = 'tests';
  const ability = kind === 'ability';
  _diceSel = (_diceSel?.name === name && _diceSel.ability === ability && _diceSel.stat === stat)
    ? null : { name, stat, ability };
  _diceFormula = {}; _diceQuery = '';
  _renderDicePanel();
}
function _vttDiceAddDie(f) {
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
function _vttDiceRemoveDie(f) { if (_diceFormula[f] > 1) _diceFormula[f]--; else delete _diceFormula[f]; _renderDicePanel(); }
function _vttDiceClear() { _diceFormula = {}; _renderDicePanel(); }
function _vttDiceMode(m) { VS.rollMode = m; _renderDicePanel(); }               // PARTAGÉ
function _vttDiceBonusStep(d) { VS.rollBonus = _clampBonus((VS.rollBonus || 0) + (+d)); _renderDicePanel(); }
function _vttDiceBonusSet(v) {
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

// Cible du jet courant (ce que « Lancer » va lancer) : formule tapée > compétence
// sélectionnée > dés du plateau. `go` porte le data-vtt-fn délégué du bouton.
function _currentRoll(skills, actorId, abilities = []) {
  const p = _parseFormula(_diceQuery);
  if (p) {
    const fstr = _facesStr(p.faces) + (p.bonus ? ` ${p.bonus > 0 ? '+' : ''}${p.bonus}` : '');
    return { kind: 'free', source: 'Dés libres', label: fstr, ico: '🧮', color: 'var(--arcane)',
             formula: fstr, d20: p.faces[20] === 1, go: { fn: '_vttDiceRollTyped', args: actorId || '' } };
  }
  if (_diceSel) {
    // Un ancien historique de jet brut rappelle désormais le jet MJ correspondant.
    const configured = skills.find(s => s.stat === _diceSel.stat && foldText(s.name) === foldText(_diceSel.name));
    const sk = configured || (_diceSel.ability && abilities.find(s => s.stat === _diceSel.stat));
    if (!sk) return null;
    const raw = !configured;
    return { kind: 'skill', source: _diceSel.requested ? (_diceSel.dd ? `Demande · DD ${_diceSel.dd}` : 'Jet demandé') : raw ? 'Caractéristique' : 'Compétence', label: sk.name, ico: '🎯',
             color: sk.statColor, formula: `1d20 ${_sn(sk.totalModifier)}`, effectiveRollMode:sk.effectiveRollMode,
             details:sk.title || '',
             d20: true, go: { fn: '_vttRollSkill', args: `${sk.name}|${sk.stat}|${actorId}${raw ? '|ability' : ''}` } };
  }
  if (_hasDice()) {
    return { kind: 'free', source: 'Dés libres', label: 'Jet libre', ico: '🎲', color: 'var(--arcane)',
             formula: _facesStr(_diceFormula) || '—', d20: _diceFormula[20] === 1, go: { fn: '_vttDiceRoll', args: `keep|${actorId || ''}` } };
  }
  return null;
}

function _renderDicePanel() {
  const el = document.getElementById('vtt-dice-panel'); if (!el) return;
  if (el.dataset.open !== '1') return;
  const jets = _diceActors();
  _displayedActor = jets.token ? {
    id:jets.token.id, key:rollActorKey(jets.token, VS.characters), pageId:jets.token.pageId,
  } : null;
  const hasSkills = !!jets.hasSkills;
  const skills = Array.isArray(jets.skills) ? jets.skills : [];
  const who = jets.who || null;
  const choices = jets.choices || [];
  const detected = _parseFormula(_diceQuery);
  const query = _diceQuery.trim();

  // Compétences filtrées par la barre de commande (sauf si une formule est détectée).
  const _fold = foldText;
  const nq = _fold(query);
  const { shortcuts, other } = groupRollChoices(jets.abilities, skills);
  const visAbilities = detected ? [] : shortcuts.filter(s =>
    !nq || _fold(s.name).includes(nq) || _fold(s.stat).includes(nq));
  const visSkills = (hasSkills && !detected)
    ? other.filter(s => !nq || _fold(s.name).includes(nq) || _fold(s.stat).includes(nq))
    : [];
  const cur = _currentRoll(skills, who?.id, jets.abilities);

  const isMj = !!STATE.isAdmin;
  const concealed = isMj && jets.token?.visible === false;
  if (concealed && VS.rollSimulated) _resetSimulatedRoll();
  const simulationSlots = isMj && cur ? _simulationSlots(cur) : [];
  if (VS.rollSimulated) _syncSimulationValues(cur, simulationSlots);
  const simulationTooLarge = simulationSlots.length > MAX_SIMULATED_DICE;
  const simulatedValues = VS.rollSimulated && !simulationTooLarge
    ? validateSimulatedValues(simulationSlots, VS.rollSimValues)
    : null;
  const simulatedReady = !VS.rollSimulated || !!simulatedValues;

  // ── Barre de commande ──
  const whoAv = who
    ? (who.avatar
        ? `<img class="vtt-dice-who-av vtt-dice-who-img" src="${_esc(who.avatar)}" alt="">`
        : `<span class="vtt-dice-who-av">${_esc(who.initial)}</span>`)
    : '<span class="vtt-dice-who-av vtt-dice-who-mj">?</span>';
  const canChoose = choices.length > 0 || (!who && _diceActorId);
  const turnHint = `<small id="vtt-dice-turn" data-actor="${_esc(who?.id || '')}" role="status" hidden></small>`;
  const whoLabel = who?.relay && !canChoose
    ? `Personnage qui lance · ${who.relay.mine ? 'À toi' : _esc(who.relay.label) + ' a la main'}`
    : 'Personnage qui lance';
  const actorOption = (choice, suffix = '') => {
    const relay = choice.relay && (choice.relay.mine ? 'À toi' : choice.relay.label + ' a la main');
    const label = [choice.name + suffix, choice.delegated && 'Délégué', relay, choice.hidden && 'Masqué'].filter(Boolean).join(' · ');
    return `<option value="${_esc(choice.id)}" ${choice.id === who?.id ? 'selected' : ''}>${_esc(label)}</option>`;
  };
  const accountOption = `<option value="${VTT_ROLL_WITHOUT_TOKEN}" ${who?.id === VTT_ROLL_WITHOUT_TOKEN ? 'selected' : ''}>${isMj ? 'Maître du jeu' : 'Sans personnage (dés libres)'}</option>`;
  const actorOptions = isMj ? accountOption + ['Personnages','PNJ','Créatures'].map(group => {
    const members = choices.filter(c => c.group === group).sort((a,b) => a.name.localeCompare(b.name,'fr',{numeric:true}));
    if (!members.length) return '';
    const options = members.map((c,i) => {
      const repeated = c.name === members[i-1]?.name || c.name === members[i+1]?.name;
      return actorOption(c, repeated ? c.position : '');
    });
    return `<optgroup label="${group}">${options.join('')}</optgroup>`;
  }).join('') : choices.map(choice => actorOption(choice)).join('') + accountOption;
  const whoField = canChoose ? `<label for="vtt-dice-actor">${whoLabel}${turnHint}</label>
    <select id="vtt-dice-actor" data-vtt-fn="_vttDiceChooseActor" data-vtt-on="change" data-vtt-args="$value">
      <option value="" disabled ${who ? '' : 'selected'}>${_diceActorId === CHOOSE_AGAIN ? 'Lanceur modifié · choisir à nouveau' : 'Choisir un personnage'}</option>
      ${actorOptions}
    </select>` : `<span>${whoLabel}${turnHint}</span><b>${_esc(who?.name || 'Choisir un personnage')}</b>`;
  const requested = _diceSel?.requested;
  const titleHtml = `<header class="vtt-roll-title"><strong>${requested ? 'Jet demandé' : 'Dés et tests'}</strong>
    ${requested ? '<button type="button" class="vtt-all-checks" data-vtt-fn="_vttDicePane" data-vtt-args="tests">Tous les jets</button>' : ''}
    <button type="button" class="vtt-roll-close" data-vtt-fn="_closeDicePanel" title="Fermer (Échap)" aria-label="Fermer le lanceur de dés">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14m0-14L5 19"/></svg>
    </button></header>`;
  const whoHtml = `<div class="vtt-dice-who${who ? '' : ' needs-choice'}">${whoAv}<div class="vtt-dice-who-text">${whoField}</div>${who?.delegated && !canChoose ? '<span class="vtt-dice-delegated">Délégué</span>' : ''}</div>`;
  const placeholder = hasSkills || jets.abilities?.length ? 'Force, perception, 2d6+3…' : 'Formule : 2d6+3…';
  const cmdHtml = `${titleHtml}${whoHtml}<div class="vtt-dice-cmd">
      <div class="vtt-dice-bar">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6"/><path d="m15 15 6 6"/></svg>
        <input id="vtt-dice-cmd" type="text" value="${_esc(_diceQuery)}" aria-label="Chercher un test ou saisir une formule" placeholder="${placeholder}" autocomplete="off"
          data-vtt-fn="_vttDiceCmdInput" data-vtt-on="input" data-vtt-args="$value">
        <button type="button" title="Effacer" aria-label="Effacer" data-vtt-fn="_vttDiceCmdInput" data-vtt-args="" ${!query ? 'hidden' : ''}>×</button>
      </div>
    </div>`;

  const detectHtml = detected ? `<div class="vtt-dice-detect"><b>${_esc(cur.formula)}</b><em>${who ? 'Entrée pour lancer' : 'Choisis qui lance'}</em></div>` : '';
  const abilitiesSec = visAbilities.length ? `<section class="vtt-dice-sec">
    <div class="vtt-dice-sec-hd"><span>Caractéristiques</span></div>
    <div class="vtt-roll-abilities">${visAbilities.map(item => {
      const active = _diceSel && _diceSel.stat === item.stat && _fold(_diceSel.name) === _fold(item.name);
      const mark = item.effectiveRollMode === 'advantage' ? ' ↑' : item.effectiveRollMode === 'disadvantage' ? ' ↓' : '';
      return `<button type="button" class="vtt-ability" aria-pressed="${!!active}"
        data-vtt-fn="_vttDiceSelectSkill" data-vtt-args="${_esc(item.name)}|${item.stat}${item.ability ? '|ability' : ''}" title="${_esc(item.name)} · ${_esc(item.title || checkModeLabel(item.effectiveRollMode))}">
        <span>${_esc(item.name)}</span><b>${_sn(item.totalModifier)}${mark}</b></button>`;
    }).join('')}</div>
  </section>` : '';
  const skillsSec = (hasSkills && !detected && visSkills.length) ? `<section class="vtt-dice-sec">
      <div class="vtt-dice-sec-hd"><span>Compétences</span></div>
      <div class="vtt-dice-skills">${visSkills.map(s => {
        const dot = s.level === 'expert' ? ' <i style="color:var(--amber)" title="Expertise · +2 et avantage avant effets">◉</i>'
                  : s.level === 'forme'  ? ' <i style="color:var(--gold-2)" title="Maîtrisée — +2">◐</i>' : '';
        const eqDot = s.eqBonus ? ' <i style="color:var(--emerald)" title="Bonus d\'équipement">●</i>' : '';
        const chosen = !_diceSel?.ability && _diceSel?.name === s.name && _diceSel.stat === s.stat;
        return `<button type="button" class="vtt-skill-btn${chosen ? ' on' : ''}" aria-pressed="${chosen}" style="--c:${s.statColor}"
            data-vtt-fn="_vttDiceSelectSkill" data-vtt-args="${_esc(s.name)}|${_esc(s.stat)}" title="${_esc(s.title)}">
            <span class="vtt-sk-name">${_esc(s.name)}${eqDot}${dot}</span>
            <span class="vtt-sk-mod" style="color:${s.statColor}">${_esc(s.stat)} ${_sn(s.totalModifier)}${s.effectiveRollMode === 'advantage' ? ' ↑' : s.effectiveRollMode === 'disadvantage' ? ' ↓' : ''}</span>
          </button>`;
      }).join('')}</div>
    </section>` : '';

  const empty = query && !detected && !skillsSec && !abilitiesSec
    ? '<div class="vtt-dice-empty">Aucun test trouvé. Pour un jet libre, saisis une formule comme 2d6+3.</div>' : '';
  const diceSec = !query ? `<section class="vtt-dice-sec">
      <div class="vtt-dice-sec-hd"><span>Dés libres</span>${_hasDice() ? `<button type="button" class="vtt-dice-sec-btn vtt-dice-sec-btn--danger" data-vtt-fn="_vttDiceClear">Vider</button>` : ''}</div>
      <div class="vtt-free-grid">${_ALL_DICE.map(f => {
        const cnt = _diceFormula[f] || 0;
        const lbl = `d${f}`;
        return `<div class="vtt-die-line" data-selected="${cnt > 0}">
          <button type="button" class="vtt-dice-die-btn" data-die="${f}" data-vtt-fn="_vttDiceAddDie" data-vtt-args="${f}" aria-label="Ajouter un ${lbl}" title="Ajouter un ${lbl} · clic droit pour retirer" ${cnt >= 99 ? 'disabled' : ''}>
            <strong>${lbl}</strong><span>${cnt || '–'}</span><b>+</b>
          </button>
          <button type="button" class="vtt-remove-die" data-vtt-fn="_vttDiceRemoveDie" data-vtt-args="${f}" aria-label="Retirer un ${lbl}" ${cnt ? '' : 'disabled'}>−</button>
        </div>`;
      }).join('')}</div>
      <p class="vtt-dice-help">Combine plusieurs dés ou saisis une formule, par exemple 2d6+3.</p>
    </section>` : '';

  const histSec = VS.rollHistory.length ? `<section class="vtt-dice-sec">
      <div class="vtt-recent">${VS.rollHistory.slice(0, _ROLL_HIST_MAX).map((h, i) => {
        const reroll = canRepeatRoll(h, who?.id, _displayedActor?.key);
        return `<div class="vtt-recent-line">
          <button type="button" data-vtt-fn="_vttDiceUseHistory" data-vtt-args="${i}" title="Préparer sans lancer">
            <strong>${h.kind === 'skill' ? _esc(h.label || 'Compétence') : 'Dés libres'}${h.simulated ? ' · Simulé' : h.gmOnly ? ' · Privé' : ''}</strong>
            <small>${h.actorName ? _esc(h.actorName) + ' · ' : ''}${_esc(h.formulaStr || '')}${h.natural != null ? ` · dé ${h.natural}` : ''}</small>
            <b class="${h.crit ? 'crit' : h.fail ? 'fail' : ''}">${_esc(String(h.total))}</b>
          </button>
          <button type="button" data-vtt-fn="${reroll ? '_vttDiceRerollHistory' : '_vttDiceUseHistory'}" data-vtt-args="${i}">${reroll ? 'Relancer' : 'Préparer'}</button>
        </div>`;
      }).join('')}</div>
    </section>` : '';

  // ── Barre de jet partagée ──
  const modeLocked = !(cur && cur.d20);
  const bonus = detected ? detected.bonus : VS.rollBonus || 0;
  const actualMode = cur?.effectiveRollMode || VS.rollMode || 'normal';
  const simulationHtml = isMj && !concealed ? `<div class="vtt-dice-simulation${VS.rollSimulated ? ' active' : ''}">
      <button type="button" class="vtt-dice-sim-toggle" data-vtt-fn="_vttDiceSimToggle" aria-pressed="${VS.rollSimulated}" ${cur || VS.rollSimulated ? '' : 'disabled'}>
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
  const rollHtml = `<div class="vtt-dice-roll" style="--sc:${cur ? cur.color : 'var(--text-muted)'}">
      <div class="vtt-dice-sel${cur ? '' : ' none'}">
        <span class="vtt-dice-sel-b" title="${_esc(cur?.details || '')}"><s>${cur ? cur.source + (cur.d20 ? ' · ' + checkModeLabel(actualMode) : '') : 'Préparer un jet'}</s><b>${cur ? _esc(cur.label) : 'Choisis un test ou des dés'}</b></span>
        ${cur ? `<span class="vtt-dice-sel-f">${_esc(cur.formula)}${bonus && cur.kind === 'free' && !detected ? ` <em>${_sn(bonus)}</em>` : ''}</span>` : ''}
      </div>
      ${simulationHtml}
      <div class="vtt-dice-knobs">
        <div class="vtt-dice-mode${modeLocked ? ' locked' : ''}" role="group" aria-label="Mode de lancer" title="${modeLocked ? 'Disponible sur un jet à 1d20' : 'Avantage / normal / désavantage'}">
          ${[['disadvantage', 'Désavantage', 'Garde le plus bas'], ['normal', 'Normal', 'Jet simple'], ['advantage', 'Avantage', 'Garde le plus haut']].map(([m, s, t]) =>
            `<button type="button" data-m="${m}" class="${VS.rollMode === m ? 'on' : ''}" data-vtt-fn="_vttDiceMode" data-vtt-args="${m}" title="${t}" aria-pressed="${VS.rollMode === m}" ${modeLocked ? 'disabled' : ''}>${s}</button>`).join('')}
        </div>
        ${detected ? '<span class="vtt-inline-bonus">Bonus inclus</span>' : `<div class="vtt-dice-bonus${bonus ? ' set' : ''}" title="Bonus contextuel">
          <button aria-label="Diminuer le bonus" type="button" data-vtt-fn="_vttDiceBonusStep" data-vtt-args="-1">−</button>
          <input id="vtt-bonus-val" type="number" aria-label="Bonus ou malus du jet" value="${bonus}" min="-20" max="20" data-vtt-fn="_vttDiceBonusSet" data-vtt-on="input" data-vtt-args="$value">
          <button aria-label="Augmenter le bonus" type="button" data-vtt-fn="_vttDiceBonusStep" data-vtt-args="1">＋</button>
        </div>`}
        ${concealed ? '<span class="vtt-dice-public-lock" title="Pion masqué : résultat réservé au MJ">MJ seul</span>' : isMj ? (VS.rollSimulated
          ? `<span class="vtt-dice-public-lock" title="Un dé simulé est toujours visible par tous">Public</span>`
          : `<button type="button" class="vtt-dice-hide${VS.rollHidden ? ' on' : ''}" id="vtt-roll-hide-btn" data-vtt-fn="_vttToggleRollHidden" aria-pressed="${VS.rollHidden}" title="${VS.rollHidden ? 'Jet privé : seul le MJ verra le résultat' : 'Jet public : les joueurs verront le résultat'}"><span>${VS.rollHidden ? 'MJ seul' : 'Public'}</span></button>`) : ''}
        <button type="button" class="vtt-dice-go${cur && cur.kind !== 'skill' ? ' free' : ''}${VS.rollSimulated ? ' simulated' : ''}" ${cur && who ? `data-vtt-fn="${requested ? '_vttAnswerCheck' : cur.go.fn}" data-vtt-args="${requested ? '$this' : _esc(cur.go.args)}" data-actor="${_esc(who.id)}"${!_diceSel?.busy && simulatedReady && !simulationTooLarge ? '' : ' disabled'}` : 'disabled'}>${who ? (cur ? (VS.rollSimulated ? 'Publier le jet simulé' : cur.kind === 'skill' ? `Lancer ${_esc(cur.label)}` : `Lancer ${_esc(cur.formula)}`) : 'Lancer') : 'Choisir qui lance d’abord'}${who && cur ? `<small>${who.id === VTT_ROLL_WITHOUT_TOKEN && !isMj ? 'Sans personnage' : `Jet de ${_esc(who.name)}`}</small>` : ''}</button>
      </div>
    </div>`;

  // Un snapshot ou des frappes rapides ne doivent ni retirer le focus ni
  // remplacer le champ actif (notamment le « − » transitoire d’un nombre).
  const doc = document.createElement('template');
  const previous = el.querySelector('.vtt-dice-body');
  const top = previous?.scrollTop || 0;
  const pane = !who || (!hasSkills && !shortcuts.length) ? (_dicePane === 'recent' ? 'recent' : 'free') : _dicePane;
  const tabs = [['tests','Tests'],['free','Dés libres'],['recent','Récents']];
  const switcher = !query ? `<div class="vtt-roll-tabs" role="group" aria-label="Type de jet">
    ${tabs.filter(([id]) => id !== 'tests' || hasSkills || shortcuts.length).map(([id,label]) => `<button type="button" aria-pressed="${pane === id}" data-vtt-fn="_vttDicePane" data-vtt-args="${id}">${label}</button>`).join('')}
  </div>` : '';
  const content = query ? detectHtml + abilitiesSec + skillsSec + empty
    : pane === 'recent' ? histSec || '<p class="vtt-dice-empty">Tes six derniers jets apparaîtront ici.</p>'
    : pane === 'free' ? diceSec : abilitiesSec + skillsSec;
  const needActor = who && (who.id !== VTT_ROLL_WITHOUT_TOKEN || isMj) ? 'Ce test ne figure plus dans le catalogue.'
    : canChoose ? 'Choisis le personnage qui fera le jet.' : 'Un pion que tu contrôles doit être présent sur la scène.';
  doc.innerHTML = requested ? `${titleHtml}${whoHtml}
    <div class="vtt-dice-body vtt-request-actor"${cur ? ' hidden' : ''}>
      <strong>${_esc(_diceSel.name)}${_diceSel.dd ? ` · DD ${_diceSel.dd}` : ''}</strong>
      <span>${needActor}</span>
    </div>${cur ? rollHtml : ''}`
    : `${cmdHtml}<div class="vtt-dice-body">${switcher}${content}</div>${rollHtml}`;
  const fresh = doc.content;
  const active = el.contains(document.activeElement) && document.activeElement;
  const activeId = active?.id;
  // Quand une autre personne a la main ou que l’on change de pion au
  // clavier, la barre de saisie peut toujours avoir le focus.
  if ((activeId === 'vtt-dice-cmd' || activeId === 'vtt-bonus-val')
      && el.querySelector('#vtt-dice-turn')?.dataset.actor !== (who?.id || '')) {
    el.querySelector('.vtt-dice-who')?.replaceWith(fresh.querySelector('.vtt-dice-who'));
  }
  if (activeId === 'vtt-dice-cmd') {
    // Réutiliser la barre dans le DOM : la sélection et la composition IME restent intactes.
    el.querySelector('.vtt-dice-bar button').hidden = !query;
    el.querySelector('.vtt-dice-body').replaceWith(fresh.querySelector('.vtt-dice-body'));
    el.querySelector('.vtt-dice-roll').replaceWith(fresh.querySelector('.vtt-dice-roll'));
    if (active.value !== _diceQuery) active.value = _diceQuery;
  } else if (activeId === 'vtt-bonus-val' && fresh.querySelector('#vtt-bonus-val')) {
    const current = el.querySelector('.vtt-dice-knobs');
    const next = fresh.querySelector('.vtt-dice-knobs');
    const value = Number(active.value);
    if ((value && value !== bonus) || (!value && bonus)) active.value = bonus;
    current.querySelector('.vtt-dice-bonus').classList.toggle('set', !!bonus);
    current.querySelector('.vtt-dice-go').replaceWith(next.querySelector('.vtt-dice-go'));
    previous.replaceWith(fresh.querySelector('.vtt-dice-body'));
    el.querySelector('.vtt-dice-sel').replaceWith(fresh.querySelector('.vtt-dice-sel'));
  } else {
    el.replaceChildren(fresh);
    if (activeId) document.getElementById(activeId)?.focus({ preventScroll:true });
  }
  _syncRollTurnHints();
  el.querySelector('.vtt-dice-body').scrollTop = activeId === 'vtt-dice-cmd' ? 0 : top;
}

// ── Historique : recharger / relancer ───────────────────────────────
function _vttDiceUseHistory(idx) {
  const h = VS.rollHistory[+idx]; if (!h) return;
  _resetSimulatedRoll();
  _dicePane = h.kind === 'skill' ? 'tests' : 'free';
  if (h.kind === 'skill') { _diceSel = { name: h.skillName || h.label, stat: h.stat || '', ability: h.ability }; _diceFormula = {}; _diceQuery = ''; }
  else { _diceQuery = (h.formulaStr || '').replace(/\s/g, ''); _diceSel = null; }
  VS.rollMode = h.requestedMode || h.mode || 'normal';
  VS.rollBonus = _clampBonus(h.bonus || 0);
  if (STATE.isAdmin && h.gmOnly) VS.rollHidden = true;
  _renderDicePanel();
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
