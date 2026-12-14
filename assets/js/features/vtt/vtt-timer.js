// Le MJ partage uniquement les commandes ; chaque client calcule l'heure affichée.
import { setDoc } from '../../config/firebase.js';
import { STATE } from '../../core/state.js';
import { VS } from './vtt-state.js';
import { _esc } from '../../shared/html.js';
import { showNotif } from '../../shared/notifications.js';
import { _sesRef } from './vtt-refs.js';
import { bandPanel, showBandPanel, closeBandPanel } from './vtt-band-panel.js';
import { clockValue, clockText, nextClock } from './vtt-clock.js';

const _timerElapsedMs = () => clockValue(VS.session?.timer || {}).elapsed;
const _timerFmt = ms => clockText(Math.floor(Math.max(0, ms) / 1000));
let _timerTick = null;
let _saving = false;

const clock = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
const actionIcon = running => running
  ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14m8-14v14" stroke-width="3"/></svg>'
  : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5v14l11-7z" fill="currentColor"/></svg>';
const actionLabel = t => t.running ? 'Pause' : t.expired ? 'Relancer' : t.elapsed ? 'Reprendre' : 'Démarrer';
const stateLabel = t => t.expired ? 'Temps écoulé' : t.running ? 'En cours' : t.elapsed ? 'En pause' : 'À l’arrêt';
const timerOf = () => VS.session?.timer || {};

function _renderTimer() {
  const el = document.getElementById('vtt-timer');
  if (!el) return;
  const timer = timerOf();
  const t = clockValue(timer);
  const title = t.duration ? 'Compte à rebours' : 'Chronomètre';
  const label = String(timer.label || '').slice(0, 40);
  const mj = STATE.isAdmin;
  const hidden = !mj && !t.running && !t.elapsed && !label && !t.duration;
  const signature = JSON.stringify([mj, hidden, title, stateLabel(t), label]);
  if (el.dataset.timer !== signature) {
    el.dataset.timer = signature;
    el.classList.toggle('running', t.running);
    el.classList.toggle('expired', t.expired);
    const desc = [title, label, stateLabel(t)].filter(Boolean).join(' · ');
    if (hidden) el.replaceChildren();
    else {
      if (!el.firstElementChild || el.dataset.mj !== String(mj)) {
        el.dataset.mj = String(mj);
        el.innerHTML = `<button type="button" class="vtt-time-read" data-vtt-fn="_vttTimerLabel" aria-expanded="false" aria-controls="vtt-band-panel">
          ${clock}<span class="vtt-timer-val" role="timer"></span><span class="vtt-timer-label"></span></button>
          ${mj ? '<button type="button" class="vtt-time-act" data-vtt-fn="_vttTimerToggle"></button>' : ''}`;
      }
      el.querySelector('.vtt-time-read').title = desc;
      el.querySelector('.vtt-timer-label').textContent = label;
      const btn = el.querySelector('.vtt-time-act');
      if (btn) {
        btn.title = actionLabel(t);
        btn.setAttribute('aria-label', actionLabel(t));
        btn.innerHTML = actionIcon(t.running);
      }
    }
  }
  const time = clockText(t.seconds);
  const digits = el.querySelector('.vtt-timer-val');
  if (digits && digits.textContent !== time) digits.textContent = time;
  const panel = bandPanel('timer');
  if (panel) {
    const preview = panel.dataset.clockPreview;
    const editing = preview != null;
    panel.querySelector('output').textContent = editing ? preview : time;
    panel.querySelector('[data-clock-status]').textContent = editing
      ? 'Aperçu · ' + (panel.dataset.countdown === 'yes' ? 'Compte à rebours' : 'Chronomètre')
      : title + ' · ' + stateLabel(t);
    panel.querySelector('progress').value = t.duration ? t.elapsed / t.duration : 0;
    panel.querySelector('progress').hidden = editing || !t.duration;
    const play = panel.querySelector('[data-clock-toggle]');
    if (play && play.textContent !== actionLabel(t)) play.textContent = actionLabel(t);
  }
  clearTimeout(_timerTick);
  if (!document.hidden && t.running) {
    const untilNext = t.duration ? (t.duration - t.elapsed) % 1000 : 1000 - t.elapsed % 1000;
    _timerTick = setTimeout(_renderTimer, (untilNext || 1000) + 10);
  }
}

function _timerStartTick() {
  document.addEventListener('visibilitychange', _renderTimer);
  _renderTimer();
}
function _timerStopTick() {
  clearTimeout(_timerTick);
  document.removeEventListener('visibilitychange', _renderTimer);
}

async function _writeTime(timer) {
  if (!STATE.isAdmin || _saving) return false;
  _saving = true;
  try {
    await setDoc(_sesRef(), { timer }, { merge:true });
    return true;
  } catch (error) {
    console.warn('[vtt] enregistrement du chronomètre', error);
    showNotif('Chronomètre non enregistré.', 'error');
    return false;
  } finally { _saving = false; }
}

function _vttTimerToggle() {
  return _writeTime(nextClock(timerOf(), 'toggle'));
}
function _vttTimerReset() {
  return _writeTime(nextClock(timerOf(), 'reset'));
}

function _vttTimerLabel() {
  const button = document.querySelector('#vtt-timer .vtt-time-read');
  const current = timerOf();
  const t = clockValue(current);
  const title = STATE.isAdmin ? 'Temps de jeu' : (t.duration ? 'Compte à rebours' : 'Chronomètre');
  const shared = `<div class="vtt-time-display">
    <div><output role="timer" aria-live="off"></output><small data-clock-status></small></div>
    ${STATE.isAdmin ? '<button type="button" class="vtt-band-main" data-clock-toggle></button>' : ''}
    <progress max="1" value="0" aria-label="Temps écoulé"></progress>
  </div>`;
  if (!STATE.isAdmin) {
    showBandPanel('timer', button, title, shared + (current.label ? `<p>${_esc(current.label)}</p>` : ''));
    _renderTimer();
    return;
  }
  const total = Math.floor((t.duration || 300000) / 1000);
  const panel = showBandPanel('timer', button, title, shared + `
    <form class="vtt-time-form">
      <div class="vtt-band-segment" role="group" aria-label="Mode">
        <button type="button" data-count="no">Chronomètre</button>
        <button type="button" data-count="yes">Compte à rebours</button>
      </div>
      <div class="vtt-time-duration">
        <div class="vtt-time-fields">
          <label><input type="number" inputmode="numeric" name="minutes" min="0" max="1440" value="${Math.floor(total / 60)}"> min</label>
          <label><input type="number" inputmode="numeric" name="seconds" min="0" max="59" value="${total % 60}"> s</label>
        </div>
        <div class="vtt-band-segment" role="group" aria-label="Durées préréglées">${[1,3,5,10,15].map(n => `<button type="button" data-preset="${n}">${n} min</button>`).join('')}</div>
      </div>
      <label class="vtt-band-field">Libellé visible par la table
        <input name="label" type="text" maxlength="40" value="${_esc(current.label || '')}" placeholder="Ex. : Énigme de la crypte">
      </label>
      <p data-clock-hint></p>
      <footer>
        <button type="button" data-clock-reset>Réinitialiser</button>
        <button type="submit" class="vtt-band-main">Enregistrer</button>
      </footer>
    </form>`);
  if (!panel) return;
  const form = panel.querySelector('form');
  const { minutes, seconds, label } = form.elements;
  const reset = form.querySelector('[data-clock-reset]');
  const submit = form.querySelector('[type=submit]');
  const hint = form.querySelector('[data-clock-hint]');
  let countdown = !!t.duration;
  let confirmReset = false;
  const duration = () => countdown ? (60 * Number(minutes.value) + Number(seconds.value)) * 1000 : 0;
  const syncForm = () => {
    confirmReset = false;
    minutes.disabled = seconds.disabled = !countdown;
    form.querySelector('.vtt-time-duration').hidden = !countdown;
    form.querySelectorAll('[data-count]').forEach(el => el.setAttribute('aria-pressed', String(countdown === (el.dataset.count === 'yes'))));
    form.querySelectorAll('[data-preset]').forEach(el => el.setAttribute('aria-pressed', String(duration() === Number(el.dataset.preset) * 60000)));
    const newTime = countdown !== !!t.duration || duration() !== t.duration;
    const valid = !countdown || (duration() > 0 && duration() <= 86400000 && form.checkValidity());
    panel.querySelector('[data-clock-toggle]').hidden = newTime;
    reset.textContent = newTime ? 'Annuler' : 'Réinitialiser';
    if (newTime) {
      panel.dataset.clockPreview = valid ? clockText(duration() / 1000) : '—:—';
      panel.dataset.countdown = countdown ? 'yes' : 'no';
    } else delete panel.dataset.clockPreview;
    _renderTimer();
    submit.disabled = !valid || (!newTime && label.value.trim() === (current.label || ''));
    submit.textContent = newTime ? (countdown ? 'Lancer le décompte' : 'Lancer le chrono') : 'Enregistrer';
    hint.textContent = !valid ? 'Choisis une durée entre 1 seconde et 24 heures.'
      : newTime && (t.elapsed || t.running) ? 'Le nouveau départ remplacera le temps actuel pour toute la table.' : '';
  };
  panel.querySelector('[data-clock-toggle]').addEventListener('click', () => { syncForm(); void _vttTimerToggle(); });
  form.addEventListener('input', syncForm);
  form.addEventListener('click', event => {
    const btn = event.target.closest('button');
    if (!btn || btn.type !== 'button') return;
    if (btn === reset) {
      if (panel.dataset.clockPreview != null) {
        countdown = !!t.duration;
        minutes.value = Math.floor(total / 60);
        seconds.value = total % 60;
        syncForm();
        return;
      }
      if (!confirmReset) {
        confirmReset = true;
        reset.textContent = 'Confirmer';
        hint.textContent = 'Arrêter et remettre le compteur à sa valeur initiale ?';
      } else {
        syncForm();
        void _vttTimerReset();
      }
      return;
    }
    if (btn.dataset.count) countdown = btn.dataset.count === 'yes';
    if (btn.dataset.preset) { minutes.value = btn.dataset.preset; seconds.value = 0; }
    syncForm();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const editing = timerOf();
    if (clockValue(editing).duration !== t.duration || editing.label !== current.label) {
      showNotif('La minuterie a changé. Rouvre-la avant de modifier ses réglages.', 'info');
      closeBandPanel(true);
      return;
    }
    const timer = { label:label.value.trim().slice(0,40) };
    if (duration() !== t.duration) Object.assign(timer, { durationMs:duration(), running:true, accumulated:0, startedAt:Date.now() });
    if (await _writeTime(timer) && panel.isConnected) closeBandPanel(true);
  });
  syncForm();
}

export {
  _renderTimer,
  _timerElapsedMs,
  _timerFmt,
  _timerStartTick,
  _timerStopTick,
  _vttTimerLabel,
  _vttTimerReset,
  _vttTimerToggle,
};
