// ══════════════════════════════════════════════════════════════════════════════
// VTT-COMBAT-TRACKER.JS — Overlay d'ordre de combat (Table de Jeu Virtuelle)
// ══════════════════════════════════════════════════════════════════════════════
// Extrait de vtt.js (Phase 1 du découpage, voir docs/vtt-decomposition.md).
// Overlay haut-gauche visible quand un combat est actif. Rendu d'après les tokens
// (VS.tokens, données effectives via _live) et l'état de combat (VS.session).
// Les contrôles MJ (démarrer/tour/flags) sont des handlers data-vtt-fn de vtt.js.
// ══════════════════════════════════════════════════════════════════════════════

import { STATE } from '../../core/state.js';
import { VS } from './vtt-state.js';
import { _esc } from '../../shared/html.js';
import { _live } from './vtt-effective.js';   // données effectives (leaf)
import { CONDITION_BY_ID, creatureAuraPreview, _canControlToken, _vttSelectFromTray } from './vtt.js';
import { tokenPlayerNames } from './vtt-token-control.js';
import { normalizeTokenTurnOrder, tokenHealthMeta, roundEffects, ribbonLayout, turnParticipants, turnCursor } from './vtt-token-visual.js';
import { effectRound } from './vtt-effect-clock.js';
import { _vttMoveTurnOrder } from './vtt-combat-turns.js';
import { isTurnFinished, finishTurnKey } from './vtt-turn-flags.js';
import { clockText, turnClockValue, turnSeconds } from './vtt-clock.js';
import { showBandPanel, bandPanel, closeBandPanel } from './vtt-band-panel.js';
import { makeSortable } from '../../shared/sortable-helper.js';

let _showOrder = false;
let _turnTimerKey = null;
export let _turnTimerStartMs = 0;
const _fmtDur = s => { const m = Math.floor(s / 60), r = s % 60; return m && r ? `${m} min ${r}` : m ? `${m} min` : `${r} s`; };
const TURN_TIMER_PRESETS = [30, 60, 90, 120, 180, 300];

// COMBAT TRACKER — overlay haut-gauche, visible quand combat actif
// ═══════════════════════════════════════════════════════════════════
function _trackerPortrait(ld, t) {
  // Photo prioritaire : fiche perso/PNJ via _live (champ displayImage)
  const url = ld.displayImage || null;
  if (url) return `<img class="vct-photo" src="${_esc(url)}" alt="">`;
  const init = ((ld.displayName || t.name || '?').trim()[0] || '?').toUpperCase();
  return `<div class="vct-photo vct-photo-init theme-night">${_esc(init)}</div>`;
}
const _orderIcon = d => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${d}"/></svg>`;
function _trackerRow(t, index, total) {
  const ld = _live(t);
  const admin = STATE.isAdmin;
  const active = VS.session?.combat?.activeTokenId === t.id;
  const name = _esc(ld.displayName || t.name || 'Sans nom');
  const id = _esc(t.id);
  const note = t.visible === false ? 'Masqué' : isTurnFinished(t, VS.session.combat) ? 'Tour terminé' : active ? (!admin && _canControlToken(t) ? 'Ton tour' : 'En cours') : '';
  const status = (field, label, title) => {
    const spent = field === 'movedThisTurn' ? !!t.movedThisTurn || t.movedCells > 0 : !!t[field];
    const used = field === 'attackedThisTurn' || field === 'reactionThisTurn' ? 'utilisée' : 'utilisé';
    const hint = `${name} · ${title} ${spent ? used : 'disponible'}`;
    const cls = `class="vtt-order-usage${spent ? ' spent' : ''}"`;
    return admin && field !== 'movedThisTurn'
      ? `<button type="button" ${cls} data-vtt-fn="_vttToggleTurnFlag" data-vtt-args="${id}|${field}"
          aria-pressed="${spent}" aria-label="${name} · ${title} ${used}" title="${hint} · Cliquer pour modifier">${label}</button>`
      : `<span ${cls} title="${hint}" aria-label="${hint}">${label}</span>`;
  };
  const button = (fn, title, icon, delta = 0, disabled = false) => `<button type="button"
    data-vtt-fn="${fn}" data-vtt-args="${id}${delta ? '|' + delta : ''}" ${delta ? '' : `aria-pressed="${active}"`}
    title="${title}" aria-label="${title} · ${name}" ${disabled ? 'disabled' : ''}>${_orderIcon(icon)}</button>`;
  return `<div class="vtt-order-item" data-tok="${id}" aria-current="${active ? 'step' : 'false'}">
    <span class="vtt-order-rank" ${admin ? 'title="Glisser pour réordonner"' : ''}>
      ${admin ? _orderIcon('M8 5h.2M8 12h.2M8 19h.2M16 5h.2M16 12h.2M16 19h.2') : ''}${index + 1}
    </span>
    <button type="button" class="vtt-order-focus" data-vtt-fn="_vttTrackerFocus" data-vtt-args="${id}"
        aria-label="Centrer sur ${name}" title="Centrer sur ${name}">
      ${_trackerPortrait(ld,t)}
      <b>${name}</b>${note ? `<small>${note}</small>` : ''}
    </button>
    <div class="vtt-order-flags">
      ${status('movedThisTurn','Dépl.','Déplacement')}
      ${status('attackedThisTurn','Action','Action')}
      ${status('bonusActionThisTurn','Bonus','Bonus')}
      ${status('reactionThisTurn','Réaction','Réaction')}
    </div>
    ${admin ? `<div class="vtt-order-tools">
      ${button('_vttMoveTurnOrder','Monter','m6 15 6-6 6 6',-1,index === 0)}
      ${button('_vttMoveTurnOrder','Descendre','m6 9 6 6 6-6',1,index === total - 1)}
      ${button('_vttSetActiveTurn',active ? 'Retirer le tour actif' : 'Donner le tour',active ? 'M7 7h10v10H7z' : 'M7 5v14l11-7z')}
    </div>` : ''}
  </div>`;
}
// Le second niveau se lit sans légende : joueur, action consommée ou tour.
// Le détail d'utilisation des quatre ressources reste dans l'ordre déplié.
function _iniEntry(t, turnPosition, ld = _live(t), mine = false, player = '') {
  const isActive = VS.session?.combat?.activeTokenId === t.id;
  const moved = !!t.movedThisTurn || (t.movedCells || 0) > 0;
  const acted = !!t.attackedThisTurn;
  const bonusActed = !!t.bonusActionThisTurn;
  const reacted = !!t.reactionThisTurn;
  const done = isTurnFinished(t, VS.session.combat);
  const camp = t.type === 'enemy' ? 'var(--c-enemy)' : t.type === 'npc' ? 'var(--c-npc)' : 'var(--c-player)';
  const name = _esc(ld.displayName || t.name || '—');
  const init = ((ld.displayName || t.name || '?').trim()[0] || '?').toUpperCase();
  const health = tokenHealthMeta(ld.displayHp, ld.displayHpMax);
  const hpPct = Math.round((health.ratio || 0) * 100);
  const style = `--c:${camp}${health.known ? `;--hpc:${health.color}` : ''}`;
  const av = ld.displayImage ? `<img src="${_esc(ld.displayImage)}" alt="">` : `<span>${_esc(init)}</span>`;
  const spent = [moved && 'Déplacement', acted && 'Action', bonusActed && 'Bonus', reacted && 'Réaction'].filter(Boolean);
  const state = acted && bonusActed ? 'Action + bonus' : acted ? 'Action utilisée' : bonusActed ? 'Bonus utilisé'
    : reacted ? 'A réagi' : moved ? 'Déplacé' : '';
  const fallback = t.type === 'enemy' ? 'Adversaire' : t.type === 'npc' ? 'PNJ' : 'Personnage';
  const note = t.visible === false ? 'Masqué' : done ? 'Terminé' : isActive ? (mine ? 'Ton tour' : 'Tour actif')
    : health.isDown ? 'À terre' : state || _esc(player || fallback);
  const usage = spent.length ? ' · Utilisé : ' + spent.join(', ') : '';
  const hint = `${turnPosition}. ${name} · ${note}${usage}`;
  return `
    <button type="button" class="vtt-ini ${isActive ? 'active' : ''} ${done ? 'done' : ''}" style="${style}"
         data-vtt-fn="_vttTrackerFocus" data-vtt-args="${_esc(t.id)}" aria-current="${isActive ? 'step' : 'false'}"
         aria-label="${hint} · Centrer" title="${hint} · Cliquer pour centrer">
      <span class="vtt-ini-av">
        ${av}
        ${t.visible === false ? `<span class="vtt-ini-hidden">${_orderIcon('M3 3l18 18 M10 5.3c5-1.1 9 2 12 6.7a18 18 0 0 1-3 3.8M6 6.8A21 21 0 0 0 2 12q6 10 15 5 M9 9a4 4 0 0 0 6 6')}</span>` : ''}
        <span class="vtt-ini-ini" title="Position dans l’ordre de passage">${turnPosition}</span>
        ${health.known ? `<span class="vtt-ini-hp"><b style="width:${hpPct}%"></b></span>` : ''}
      </span>
      <span class="vtt-ini-name">${name}</span>
      <span class="vtt-ini-turn">${done && t.visible !== false ? '✓ ' : ''}${note}</span>
    </button>`;
}

// Le bandeau ne remonte pas au premier token quand les PV changent.
// Seuls les portraits et les lignes réellement modifiés sont remplacés.
const _ribbonContent = new WeakMap();
function _syncTrack(track, list, ranks, active, mine) {
  const prior = new Map(Array.from(track.children, child => [child.dataset.vttArgs, child]));
  for (const [index, t] of list.entries()) {
    const live = _live(t);
    const rank = ranks.get(t.id);
    const isActive = t.id === active;
    const player = t.type === 'player' ? tokenPlayerNames(t, VS.characters, STATE.adventure, VS.presence).active : '';
    let item = prior.get(t.id);
    const next = [rank, player, isActive, isActive && mine, live.displayName, live.displayImage, live.displayHp,
      live.displayHpMax, t.name, t.type, t.visible, t.movedThisTurn, t.movedCells, t.attackedThisTurn, t.bonusActionThisTurn, t.reactionThisTurn, isTurnFinished(t, VS.session.combat)];
    const prev = _ribbonContent.get(item);
    if (!prev || next.some((value, i) => value !== prev[i])) {
      const wasFocused = item === document.activeElement;
      const template = document.createElement('template');
      template.innerHTML = _iniEntry(t, rank, live, mine, player);
      const replacement = template.content.firstElementChild;
      if (item) item.replaceWith(replacement);
      item = replacement;
      _ribbonContent.set(item, next);
      if (wasFocused) item.focus({ preventScroll:true });
    }
    prior.delete(t.id);
    if (item !== track.children[index]) track.insertBefore(item,track.children[index] || null);
  }
  for (const child of prior.values()) child.remove();
  if (!list.length) track.innerHTML = '<div class="vtt-ribbon-empty">Personne<span> sur cette scène</span></div>';
  const position = String(ranks.get(active) ?? '');
  const changed = track.dataset.active !== active || track.dataset.position !== position || track.dataset.count !== String(list.length);
  if (changed) {
    track.dataset.position = position;
    track.dataset.active = active;
    track.dataset.count = list.length;
    track.fitTurns(true);
  }
}

// Réadapter le nombre de places seulement si la largeur ou le groupe change.
// Un dégât sur un autre pion ne doit pas recentrer une file que l'on parcourt.
// La rangée de scènes peut être ouverte, le jeu en immersion ou la
// navigation mobile visible : utiliser l'espace réel au-dessous du ruban.
function _fitOrder(ribbon) {
  const panel = ribbon?.querySelector('#vtt-order');
  if (!panel || !_showOrder) return;
  const root = ribbon.closest('#vtt-root');
  const room = root.getBoundingClientRect().bottom - ribbon.getBoundingClientRect().bottom - 14;
  panel.style.setProperty('--order-room', Math.max(80, Math.floor(room)) + 'px');
}

let _watchTrack = null;
function _attachTurnTrack(track) {
  _watchTrack?.disconnect();
  const frame = track.parentElement;
  const before = frame.querySelector('[data-step="-1"]');
  const after = frame.querySelector('[data-step="1"]');
  let lastWidth = 0, lastCount = -1, step = 0, page = 1, snapTimer;
  const align = offset => {
    if (!step || !track.isConnected) return;
    const dest = Math.round(offset / step) * step;
    track.scrollLeft = dest;
  };
  const edges = () => {
    before.disabled = track.scrollLeft < 1;
    after.disabled = track.scrollWidth - track.scrollLeft - track.clientWidth < 1;
  };
  const slide = dir => {
    const start = Math.round(track.scrollLeft / step);
    track.scrollLeft = (start + dir * page) * step;
    edges();
  };
  before.onclick = () => slide(-1);
  after.onclick = () => slide(1);
  track.addEventListener('scroll', () => {
    edges();
    clearTimeout(snapTimer);
    const x = track.scrollLeft;
    if (step && x % step && !after.disabled) snapTimer = setTimeout(() => align(x), 160);
  }, {passive:true});
  track.addEventListener('wheel', ev => {
    if (ev.ctrlKey || ev.deltaX || !ev.deltaY || track.scrollWidth <= track.clientWidth) return;
    ev.preventDefault();
    track.scrollLeft += ev.deltaY * (ev.deltaMode ? 22 : 1);
  }, {passive:false});
  track.addEventListener('keydown', ev => {
    if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    const items = Array.from(track.children);
    const i = items.indexOf(ev.target);
    if (i < 0) return;
    const next = {ArrowLeft:i-1, ArrowRight:i+1, Home:0, End:items.length-1}[ev.key];
    if (next === undefined) return;
    ev.preventDefault();
    ev.stopPropagation();
    items[next]?.focus({ preventScroll:true });
    reveal(items[next]);
  });
  const reveal = item => {
    if (!item || track.scrollWidth <= track.clientWidth) return;
    const i = Array.prototype.indexOf.call(track.children, item);
    if (i * step < track.scrollLeft || (i+1) * step - 4 > track.scrollLeft + track.clientWidth) {
      track.scrollLeft = (i - Math.floor(page / 2)) * step;
    }
  };
  const fit = (force = false) => {
    const width = frame.clientWidth;
    const count = Number(track.dataset.count) || 0;
    if (!width || (!force && width === lastWidth && count === lastCount)) return;
    lastWidth = width;
    lastCount = count;
    const {compact, arrows, visible, slot} = ribbonLayout(width,count);
    const previous = step ? Math.round(track.scrollLeft / step) : 0;
    step = slot + 4;
    page = visible;
    frame.toggleAttribute('data-small', compact);
    frame.toggleAttribute('data-arrows', arrows);
    track.style.setProperty('--vtt-turn-slot', slot+'px');
    // La sélection reste sur la carte ; ici seul le défilement change.
    clearTimeout(snapTimer);
    align(previous * step);
    reveal(track.querySelector('.active'));
    edges();
  };
  track.fitTurns = fit;
  if (typeof ResizeObserver === 'function') {
    const ribbon = track.closest('#vtt-ribbon');
    _watchTrack = new ResizeObserver(() => { fit(); _fitOrder(ribbon); });
    _watchTrack.observe(frame);
    for (const el of [ribbon.closest('#vtt-root'),document.getElementById('vtt-scene-reel')]) {
      if (el) _watchTrack.observe(el);
    }
  }
}


// Conserver la ligne active, le focus et le défilement pendant les mises à
// jour du combat. Les PV seuls ne changent pas le détail de l’ordre.
function _syncOrderPanel(panel, list, activeId, admin) {
  const rows = panel.querySelector('.vtt-order-list');
  if (rows._dragging) return;
  if (admin && !rows._sortable) {
    rows._sortable = makeSortable(rows,{
      prefix:'vtt-order', handle:'.vtt-order-rank', draggable:'.vtt-order-item',
      fallbackOnBody:false, scrollSensitivity:48, scrollSpeed:12,
      onStart() { rows._dragging = true; },
      async onEnd({item, oldIndex, newIndex}) {
        try {
          if (rows.isConnected && newIndex !== oldIndex) {
            await _vttMoveTurnOrder(item.dataset.tok,newIndex - oldIndex);
          }
        } finally {
          rows._dragging = false;
          _renderCombatTrackerSoon();
        }
      },
    });
  }
  const previous = new Map(Array.from(rows.children, el => [el.dataset.tok,el]));
  const focus = rows.contains(document.activeElement) ? document.activeElement : null;
  let refocus = null;
  let active;
  for (const [i,t] of list.entries()) {
    let row = previous.get(t.id);
    const html = _trackerRow(t,i,list.length);
    if (!row || _ribbonContent.get(row) !== html) {
      const template = document.createElement('template');
      template.innerHTML = html;
      const next = template.content.firstElementChild;
      if (row && focus && row.contains(focus)) {
        const buttons = Array.from(next.querySelectorAll('button'));
        refocus = buttons.find(btn => btn.dataset.vttFn === focus.dataset.vttFn && btn.dataset.vttArgs === focus.dataset.vttArgs);
        if (refocus?.disabled) refocus = buttons.find(btn => !btn.disabled && btn.dataset.vttFn === focus.dataset.vttFn);
      }
      if (row) row.replaceWith(next);
      row = next;
      _ribbonContent.set(row,html);
    }
    previous.delete(t.id);
    if (row !== rows.children[i]) rows.insertBefore(row,rows.children[i] || null);
    if (t.id === activeId) active = row;
  }
  for (const child of previous.values()) child.remove();
  panel.querySelector('.vtt-order-empty').hidden = !!list.length;
  if (refocus) refocus.focus({preventScroll:true});
  if (rows.dataset.active !== activeId || refocus) {
    rows.dataset.active = activeId;
    const target = refocus?.closest('.vtt-order-item') || active;
    if (target) {
      const rect = target.getBoundingClientRect(), bounds = rows.getBoundingClientRect();
      if (rect.top < bounds.top || rect.bottom > bounds.bottom) {
        rows.scrollTop += rect.top - bounds.top - (bounds.height - rect.height)/2;
      }
    }
  }
}

function _syncNextTurn(el, order, active, round) {
  const { pos, last, next } = turnCursor(order,active);
  const nextButton = el.querySelector('.vtt-next-turn');
  const nextRound = el.querySelector('.vtt-next-round');
  const token = VS.tokens[next]?.data;
  const name = token && (_live(token).displayName || token.name);
  const label = last ? 'Reprendre' : pos < 0 ? 'Premier tour' : 'Suivant';
  const hint = !next ? 'Aucun participant' : last
    ? 'Revenir au début sans changer de round' : pos < 0 ? 'Commencer par' : 'Donner le tour à';
  nextButton.title = name ? `${hint} : ${name}` : hint;
  nextButton.setAttribute('aria-label',nextButton.title);
  nextButton.disabled = !next || (last && order.length === 1);
  nextButton.classList.toggle('is-primary',!last);
  nextRound.classList.toggle('is-primary',last);
  const captions = [label, name || '', `Round ${Number(round)+1}`];
  for (const [index, node] of el.querySelectorAll('[data-turn-label]').entries()) {
    if (node.textContent !== captions[index]) node.textContent = captions[index];
  }
}

// L'acteur choisi ne suit pas le tour automatiquement : un joueur peut
// préparer une réaction ou jouer un personnage délégué. N'indiquer que
// le tour d'un autre de ses personnages visibles.
export function _syncRollTurnHints() {
  const combat = VS.session?.combat;
  for (const id of ['vtt-dice-turn','vtt-atk-turn']) {
    const hint = document.getElementById(id);
    if (!hint) continue;
    const t = VS.tokens[hint.dataset.actor]?.data;
    const turn = VS.tokens[combat?.activeTokenId]?.data;
    const notes = [];
    if (t && combat?.active && t.pageId === VS.activePage?.id) {
      if (!STATE.isAdmin && turn && turn.visible !== false && turn.type !== 'enemy'
          && turn.pageId === t.pageId && turn.id !== t.id && _canControlToken(turn)) {
        notes.push(`Tour de ${_live(turn).displayName || turn.name || 'ton autre personnage'}`);
      }
      const usage = hint.dataset.usage;
      if (usage && t[usage]) {
        const label = usage === 'reactionThisTurn' ? 'Réaction' : usage === 'bonusActionThisTurn' ? 'Action bonus' : 'Action';
        notes.push(label + ' déjà utilisée');
      }
    }
    const label = notes.join(' · ');
    if (hint.textContent !== label) hint.textContent = label;
    hint.hidden = !label;
  }
}

// Le décompte est calculé localement à partir du début de tour partagé. Le
// minuteur n'est jamais autorisé à passer un tour ou à dépenser une action.
let _turnTimeout = null;
export function disposeTurnClock() {
  _watchTrack?.disconnect();
  _watchTrack = null;
  clearTimeout(_turnTimeout);
  _turnTimeout = null;
  _turnTimerKey = null;
  if (bandPanel('turn')) closeBandPanel();
  document.removeEventListener('visibilitychange', _wakeTurnClock);
}

function _wakeTurnClock() {
  clearTimeout(_turnTimeout);
  if (!document.hidden) _renderCombatTrackerSoon();
}

export function _vttTurnClockMenu() {
  const combat = VS.session?.combat;
  if (!STATE.isAdmin || !combat?.active) return;
  const anchor = document.querySelector('#vtt-ribbon .vtt-round-clock button');
  const body = `<div class="vtt-turn-draft">
    <div><time></time><span></span></div>
    <div class="vtt-turn-adjust">
      <button type="button" class="vtt-band-main" data-vtt-fn="_vttSetTurnTimer" data-turn-pause></button>
      <button type="button" data-vtt-fn="_vttSetTurnTimer" data-vtt-args="extend">+ 30 s</button>
      <button type="button" data-vtt-fn="_vttSetTurnTimer" data-vtt-args="restart">Relancer</button>
    </div>
    <label>Durée par tour
      <select aria-label="Durée indicative d’un tour" data-vtt-fn="_vttSetTurnTimer" data-vtt-on="change" data-vtt-args="$value">
        ${[...new Set([...TURN_TIMER_PRESETS, turnSeconds(combat)])].sort((a,b) => a-b).map(s => `<option value="${s}">${_fmtDur(s)}</option>`).join('')}
      </select>
    </label>
    <p>Les 30 s supplémentaires ne valent que pour ce tour. À zéro, tu gardes la main.</p>
  </div>`;
  if (showBandPanel('turn', anchor, 'Temps du tour', body)) _syncTurnClock(document.getElementById('vtt-ribbon'), combat);
}

function _refreshClockMenu(combat, value, text) {
  const panel = bandPanel('turn');
  if (!panel) return;
  const base = turnSeconds(combat);
  const added = value.duration - base;
  const pause = panel.querySelector('[data-turn-pause]');
  const extra = panel.querySelector('[data-vtt-args=extend]');
  const duration = panel.querySelector('select');
  const output = panel.querySelector('time');
  const subtitle = panel.querySelector('.vtt-turn-draft span');
  if (output.textContent !== text) output.textContent = text;
  output.dataset.tone = value.tone;
  const info = [!value.remaining ? 'Écoulé' : combat.turnPaused ? 'En pause' : 'Restant', added ? `+ ${added} s` : ''].filter(Boolean).join(' · ');
  if (subtitle.textContent !== info) subtitle.textContent = info;
  const command = combat.turnPaused ? 'resume' : 'pause';
  if (pause.dataset.vttArgs !== command) {
    pause.dataset.vttArgs = command;
    pause.textContent = combat.turnPaused ? 'Reprendre' : 'Pause';
  }
  pause.disabled = !value.remaining && !combat.turnPaused;
  extra.disabled = added >= 600;
  if (duration.value !== String(base)) duration.value = String(base);
}

function _syncTurnClock(el, combat, own = null) {
  const turn = [finishTurnKey(combat), combat.round, combat.activeTokenId].join(':');
  if (turn !== _turnTimerKey) {
    _turnTimerStartMs = Date.now();
    if (bandPanel('turn')) closeBandPanel();
  }
  _turnTimerKey = turn;
  const clock = el.querySelector('.vtt-round-clock');
  const remaining = clock.querySelector('time'), status = clock.querySelector('small');
  const jump = clock.querySelector('.vtt-clock-focus');
  const actor = own && !isTurnFinished(own, combat) ? own : null;
  const personal = actor && _live(actor);
  const name = personal?.displayName || actor?.name || 'ton personnage';
  const elsewhere = actor && VS.selected !== actor.id;
  if (jump) {
    jump.hidden = !actor;
    clock.toggleAttribute('data-mine', !!actor);
    if (actor) {
      jump.dataset.vttArgs = actor.id;
      jump.setAttribute('aria-label', 'Centrer sur ' + name + ' et le sélectionner');
    } else {
      delete jump.dataset.vttArgs;
      jump.removeAttribute('aria-label');
    }
    const portrait = clock.querySelector('.vtt-clock-actor');
    const src = personal?.displayImage || '';
    if (src && portrait.getAttribute('src') !== src) portrait.setAttribute('src',src);
    if (!src) portrait.removeAttribute('src');
    portrait.hidden = !src;
  }
  const dial = clock.querySelector('circle:last-child');
  const tick = () => {
    clearTimeout(_turnTimeout);
    if (!clock.isConnected || document.hidden) return;
    const value = turnClockValue(combat, _turnTimerStartMs);
    const time = clockText(value.remaining);
    if (remaining.textContent !== time) remaining.textContent = time;
    const offset = String(100 - 100 * value.remaining / value.duration);
    if (dial.style.strokeDashoffset !== offset) dial.style.strokeDashoffset = offset;
    if (clock.dataset.tone !== value.tone) clock.dataset.tone = value.tone;
    const label = value.tone === 'expired' ? 'Temps écoulé' : value.tone === 'paused' ? 'En pause'
      : elsewhere ? '↗ ' + name : actor ? 'Ton tour' : value.tone === 'urgent' ? 'Dernières sec.' : 'Temps du tour';
    if (status.textContent !== label) status.textContent = label;
    _refreshClockMenu(combat, value, time);
    if (value.remaining && !combat.turnPaused) _turnTimeout = setTimeout(tick, value.nextIn + 12);
  };
  const { duration } = turnClockValue(combat, _turnTimerStartMs);
  clock.title = (actor ? 'Ton tour · Centrer sur ' + name + ' · ' : '') +
    'Durée indicative : ' + _fmtDur(duration) + (STATE.isAdmin ? ' · Cliquer pour régler' : '') + '. Le tour reste manuel.';
  document.addEventListener('visibilitychange', _wakeTurnClock);
  tick();
}

function _currentReport() {
  const report = VS.roundReport;
  const combat = VS.session?.combat;
  return STATE.isAdmin && report && report.turn === effectRound(combat)
    && report.round === combat?.round && report.active === !!combat?.active ? report : null;
}

// Même présentation dans le ruban (combat) et depuis le lien de fin de
// tour (hors combat). Pas de navigation forcée en cas de pion disparu.
function _reportContent(report, interactive) {
  const groups = new Map();
  for (const entry of report.entries) {
    if (!groups.has(entry.id)) groups.set(entry.id, []);
    groups.get(entry.id).push(entry);
  }
  const lines = report.failures.length
    ? [`<p class="vtt-report-warning">À vérifier · effets non appliqués sur ${_esc(report.failures.join(', '))}.</p>`] : [];
  if (groups.size) lines.push(`<h4>${report.active ? 'Round ' + report.round : 'Hors combat'} · effets appliqués</h4>`);
  for (const items of groups.values()) {
    const { id, name, page } = items[0];
    const t = VS.tokens[id]?.data;
    const here = page === VS.activePage?.id;
    const link = interactive && here && t?.pageId === page;
    const opener = link
      ? `<button type="button" class="vtt-effect-pawn" data-tok="${_esc(id)}" data-vtt-fn="_vttTrackerFocus" data-vtt-args="${_esc(id)}" title="Centrer sur ${_esc(name)}">`
      : '<div class="vtt-effect-pawn">';
    const photo = t ? _trackerPortrait(_live(t),t) : _trackerPortrait({}, { name });
    const suffix = !here ? '<small>Autre scène</small>' : !t ? '<small>Retiré</small>'
      : t.visible === false ? '<small>Masqué</small>' : '';
    lines.push(`${opener}
      <span class="vtt-effect-name">${photo}<b>${_esc(name)}</b>${suffix}${link ? _orderIcon('m9 6 6 6-6 6') : ''}</span>
      ${items.map(item => `<span class="vtt-effect-line" data-tone="${item.tone}">
        <span>${_esc(item.label)}</span><strong>${_esc(item.value)}</strong></span>`).join('')}
      ${link ? '</button>' : '</div>'}`);
  }
  return lines.join('');
}

export function openRoundReport(report) {
  if (!report || _currentReport() !== report) return;
  if (!report.active) {
    const anchor = document.querySelector('.vtt-combat-start [data-vtt-fn="_vttNextRound"]');
    showBandPanel('round', anchor, 'Bilan du tour', `<div class="vtt-order-effects">${_reportContent(report,false)}</div>`);
    return;
  }
  const panel = document.getElementById('vtt-order');
  if (!panel) return;
  _showOrder = true;
  panel.dataset.view = 'report';
  _renderCombatTracker();
  panel.querySelector('[data-round-tab="report"]')?.focus({preventScroll:true});
}

function _roundAuras(list, turn) {
  const risks = new Map();
  for (const owner of list) {
    if (!owner.beastId) continue;
    for (const {target, aura, info} of creatureAuraPreview(owner, turn, list)) {
      if (!risks.has(target.id)) risks.set(target.id, []);
      const name = _live(owner).displayName || owner.name;
      risks.get(target.id).push({ label:[aura.nom || 'Aura', name].filter(Boolean).join(' · '),
        next:info, tone:'negative', due:true });
    }
  }
  return risks;
}

function _roundDetails(panel, list, activeId, admin, combat) {
  const box = panel.querySelector('.vtt-order-effects');
  const report = _currentReport();
  if (panel.dataset.view === 'report' && !report) panel.dataset.view = 'effects';
  const view = panel.dataset.view || 'order';
  const effects = view !== 'order';
  for (const btn of panel.querySelectorAll('[data-round-tab]')) {
    if (btn.dataset.roundTab === 'report') btn.hidden = !report;
    btn.setAttribute('aria-pressed',String(btn.dataset.roundTab === view));
  }
  box.hidden = !effects;
  panel.querySelector('.vtt-order-list').hidden = effects;
  const help = panel.querySelector('.vtt-order-help');
  if (help) help.hidden = effects;
  if (!effects) {
    _syncOrderPanel(panel, list, activeId, admin);
    return;
  }
  panel.querySelector('.vtt-order-empty').hidden = true;
  const fresh = view !== box.dataset.view || (view === 'report' && box._report !== report);
  box.dataset.view = view;
  box._report = report;
  if (view === 'report') {
    _syncEffectRows(box, _reportContent(report,true), fresh);
    return;
  }
  const turn = effectRound(combat);
  const risks = admin ? _roundAuras(list,turn+1) : null;
  const rows = [];
  for (const t of list) {
    if (!admin && (t.type !== 'player' || !_canControlToken(t))) continue;
    const model = admin && t.beastId ? VS.bestiary[t.beastId] : null;
    const items = roundEffects(t, CONDITION_BY_ID, turn, model?.armesNaturelles, model?.traits);
    if (risks?.has(t.id)) items.unshift(...risks.get(t.id));
    if (!items.length) continue;
    const live = _live(t);
    const name = _esc(live.displayName || t.name || 'Sans nom');
    const changes = items.some(item => item.due);
    const html = `<button type="button" class="vtt-effect-pawn" data-tok="${_esc(t.id)}"
      data-vtt-fn="_vttTrackerFocus" data-vtt-args="${_esc(t.id)}" title="Centrer sur ${name}">
      <span class="vtt-effect-name">${_trackerPortrait(live,t)}<b>${name}</b>
        ${t.visible === false ? '<small>Masqué</small>' : ''}${_orderIcon('m9 6 6 6-6 6')}</span>
      ${items.map(item => `<span class="vtt-effect-line" data-tone="${item.tone || 'neutral'}">
        <span>${_esc(item.label)}</span>
        <strong>${_esc(item.next)}</strong></span>`).join('')}
    </button>`;
    rows.push({ html, changes });
  }
  const group = (title, items) => items.length
    ? `<h4>${title}</h4>` + items.map(item => item.html).join('') : '';
  const html = rows.length
    ? group(`Round ${Number(combat.round || 1) + 1} · à venir`,rows.filter(r => r.changes))
      + group('Autres effets en cours',rows.filter(r => !r.changes))
      + (risks?.size ? '<p>Les auras dépendent de la position des pions au prochain tour.</p>' : '')
      + '<p>Les durées incluent le tour en cours.</p>'
    : `<p>Aucun effet actif ${admin ? 'sur cette scène' : 'sur tes personnages dans cette scène'}.</p>`;
  _syncEffectRows(box, html, fresh);
}

function _syncEffectRows(box, html, fresh) {
  if (box._rendered === html) return;
  box._rendered = html;
  const focus = box.contains(document.activeElement) && document.activeElement.dataset.tok;
  const y = fresh ? 0 : box.scrollTop;
  box.innerHTML = html;
  if (focus) Array.from(box.querySelectorAll('button')).find(b => b.dataset.tok === focus)?.focus({preventScroll:true});
  box.scrollTop = y;
}

function _renderCombatTracker() {
  _syncRollTurnHints();
  const el = document.getElementById('vtt-ribbon');
  const root = document.getElementById('vtt-root');
  if (!el || !root) return;
  const combat = VS.session?.combat;
  const mj = STATE.isAdmin;
  // En consultant une sauvegarde, ne pas afficher le ruban du groupe
  // actuellement en combat par-dessus les pions de l’autre groupe.
  const active = !!combat?.active && (mj || !!VS.activePage?.id)
    && !VS.session?.combatHolds?.[VS.activePage?.id];
  root.dataset.combat = active ? 'on' : mj ? 'idle' : 'off';
  el.setAttribute('aria-hidden', String(!active));
  el.toggleAttribute('inert', !active);
  if (!active) {
    _showOrder = false;
    disposeTurnClock();
    el.querySelector('.vtt-order-list')?._sortable?.destroy();
    if (el.firstChild) el.replaceChildren();
    return;
  }

  const pageId = VS.activePage?.id;
  const round = combat.round ?? 1;
  if (el.dataset.scene !== (pageId || '')) {
    _showOrder = false;
    el.dataset.scene = pageId || '';
    const panel = el.querySelector('#vtt-order');
    if (panel) {
      delete panel.dataset.view;
      panel.querySelector('.vtt-order-effects').scrollTop = 0;
    }
  }
  const list = turnParticipants(VS.tokens, pageId, mj);
  const order = normalizeTokenTurnOrder(combat.turnOrders?.[pageId] || [], list, t => _live(t).displayName || t.name || t.id);
  const ranks = new Map(order.map((id,i) => [id, i+1]));
  list.sort((a,b) => ranks.get(a.id) - ranks.get(b.id));
  const current = list.find(t => t.id === combat.activeTokenId);
  const mine = !!current && !mj && _canControlToken(current);
  if (!el.firstElementChild || el.dataset.role !== (mj ? 'mj' : 'player')) {
    el.querySelector('.vtt-order-list')?._sortable?.destroy();
    el.dataset.role = mj ? 'mj' : 'player';
    _showOrder = false;
    _turnTimerKey = null;
    el.innerHTML = `
      <button type="button" class="vtt-ribbon-round" data-vtt-fn="_vttToggleOrderPanel" title="Afficher l’ordre de passage" aria-controls="vtt-order">
        <span>Round</span><strong><b></b>${_orderIcon('m6 9 6 6 6-6')}</strong>
        <small class="vtt-turn-count" hidden></small>
      </button>
      <section id="vtt-order" class="vtt-ribbon-order" aria-label="Ordre de passage" tabindex="-1" hidden>
        <div class="vtt-ribbon-order-hd">
          <div class="vtt-order-views" role="group" aria-label="Suivi du round">
            <button type="button" data-round-tab="order" aria-pressed="true">Ordre de passage</button>
            <button type="button" data-round-tab="effects" aria-pressed="false">${mj ? 'Effets' : 'Mes effets'}</button>
          ${mj ? '<button type="button" data-round-tab="report" aria-pressed="false" hidden>Bilan</button>' : ''}
          </div>
          <button type="button" data-vtt-fn="_vttToggleOrderPanel" aria-label="Fermer">${_orderIcon('M6 6l12 12M6 18 18 6')}</button></div>
        <div class="vtt-order-list"></div>
        <p class="vtt-order-empty" hidden>Aucun participant visible</p>
        <div class="vtt-order-effects" hidden></div>
        ${mj ? '<p class="vtt-order-help">Glisse un numéro pour changer l’ordre. Clique sur une action pour la cocher ou la rétablir.</p>' : ''}
      </section>
      <div class="vtt-turn-queue">
        <button type="button" data-step="-1" aria-label="Voir les participants précédents">${_orderIcon('m15 6-6 6 6 6')}</button>
        <div class="vtt-ribbon-track" aria-label="Ordre de passage"></div>
        <button type="button" data-step="1" aria-label="Voir les participants suivants">${_orderIcon('m9 6 6 6-6 6')}</button>
      </div>
      <div class="vtt-round-clock">
        <svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="13"/><circle cx="16" cy="16" r="13" pathLength="100" stroke-dasharray="100"/></svg>
        <time role="timer" aria-label="Temps restant"></time><small aria-live="polite"></small>
        ${mj ? '<button type="button" aria-label="Régler ou suspendre le temps du tour" aria-controls="vtt-band-panel" aria-expanded="false" aria-haspopup="dialog" data-vtt-fn="_vttTurnClockMenu"></button>' : '<img alt="" class="vtt-clock-actor" hidden><button type="button" class="vtt-clock-focus" data-vtt-fn="_vttTrackerFocus" hidden></button>'}
      </div>
      ${mj ? `<div class="vtt-ribbon-acts">
        <button type="button" class="vtt-chip vtt-next-turn" data-vtt-fn="_vttNextActiveTurn">
          <span data-turn-label></span><b data-turn-label></b>${_orderIcon('M5 5l9 7-9 7zM18 5v14')}
        </button>
        <button type="button" class="vtt-chip vtt-next-round" data-vtt-fn="_vttNextRound" title="Round suivant : réinitialiser déplacements et actions, appliquer les effets périodiques" aria-label="Round suivant">
          ${_orderIcon('M4 10a8 8 0 1 1 2 8M4 4v6h6')}<span data-turn-label></span>
        </button>
        <button type="button" class="vtt-chip vtt-fight-hold" data-vtt-fn="_vttPauseFight" title="Sauvegarder et suspendre le combat" aria-label="Suspendre le combat">${_orderIcon('M5 4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v17l-7-4-7 4ZM10 7v5m4-5v5')}<span>Suspendre</span></button>
        <button type="button" class="vtt-chip vtt-chip--danger" data-vtt-fn="_vttToggleCombat" title="Terminer le combat" aria-label="Terminer le combat"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2" fill="currentColor"/></svg></button>
      </div>` : ''}`;
    _attachTurnTrack(el.querySelector('.vtt-ribbon-track'));
    el.querySelector('.vtt-order-views').addEventListener('click', event => {
      const button = event.target.closest('[data-round-tab]');
      if (!button || button.getAttribute('aria-pressed') === 'true') return;
      const panel = button.closest('#vtt-order');
      panel.dataset.view = button.dataset.roundTab;
      delete panel.querySelector('.vtt-order-list').dataset.active;
      _renderCombatTracker();
    });
  }
  const roundButton = el.querySelector('.vtt-ribbon-round');
  const number = roundButton.querySelector('b');
  if (number.textContent !== String(round)) number.textContent = round;
  const characters = list.filter(t => t.type === 'player' && t.visible !== false);
  const completed = characters.filter(t => isTurnFinished(t, combat)).length;
  const count = roundButton.querySelector('.vtt-turn-count');
  count.hidden = !characters.length;
  count.textContent = `✓ ${completed} / ${characters.length}`;
  count.title = 'Personnages ayant terminé ce round';
  count.classList.toggle('all-done', characters.length === completed);
  roundButton.setAttribute('aria-label',`Round ${round} · ${completed} sur ${characters.length} personnages ont terminé · Ordre de passage`);
  if (mj) _syncNextTurn(el,order,current?.id,round);
  roundButton.setAttribute('aria-expanded',String(_showOrder));
  _syncTrack(el.querySelector('.vtt-ribbon-track'), list, ranks, current?.id || '', mine);
  const panel = el.querySelector('.vtt-ribbon-order');
  if (_showOrder && panel.hidden) {
    delete panel.querySelector('.vtt-order-list').dataset.active;
    _fitOrder(el);
  }
  panel.hidden = !_showOrder;
  if (_showOrder) _roundDetails(panel,list,current?.id || '',mj,combat);
  _syncTurnClock(el, combat, mine ? current : null);
}
// Re-render groupé via microtask (évite les multi-rerender lors d'un batch reset)
let _trackerDirty = false;
function _renderCombatTrackerSoon() {
  if (_trackerDirty) return;
  _trackerDirty = true;
  queueMicrotask(() => { _trackerDirty = false; _renderCombatTracker(); });
}

function _vttToggleOrderPanel() {
  const panel = document.getElementById('vtt-order');
  if (!panel) return;
  const returnFocus = _showOrder && panel.contains(document.activeElement);
  _showOrder = !_showOrder;
  _renderCombatTracker();
  if (returnFocus) document.querySelector('.vtt-ribbon-round')?.focus({preventScroll:true});
}
function _vttTrackerFocus(tokId) {
  const t = VS.tokens[tokId]?.data;
  if (!t || t.pageId !== VS.activePage?.id || (!STATE.isAdmin && (t.type === 'enemy' || t.visible === false))) return;
  if (_showOrder) _vttToggleOrderPanel();
  _vttSelectFromTray(tokId);
}

export {
  _renderCombatTracker,
  _renderCombatTrackerSoon,
  _trackerPortrait,
  _trackerRow,
  _iniEntry,
  _vttToggleOrderPanel,
  _vttTrackerFocus,
};
