// La météo est une ambiance visuelle partagée ; elle ne change pas la visibilité tactique.
import { db, setDoc } from '../../config/firebase.js';
import { sceneWeather } from './vtt-atmosphere.js';
import { saveAtmosphere } from './vtt-scene-atmosphere.js';
import { STATE } from '../../core/state.js';
import { lsJson } from '../../shared/local-storage.js';
import { showNotif } from '../../shared/notifications.js';
import { VS } from './vtt-state.js';
import { _sesRef } from './vtt-refs.js';
import { vttShouldReduceEffects } from './vtt-fog-performance.js';
import { bandPanel, showBandPanel, closeBandPanel } from './vtt-band-panel.js';

const cloud = '<path d="M7 15a4.5 4.5 0 0 1-.7-8.94A6 6 0 0 1 17.5 8a3.5 3.5 0 0 1 .5 7z"/>';
export const WEATHER = [
  ['clear','Dégagé','<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 5l1.5 1.5m11.2 11.1 1.5 1.5M4.9 19l1.5-1.5M17.6 6.4l1.5-1.5"/>'],
  ['rain','Pluie',cloud + '<path d="M6 18l-1 3m7-3-1 3m7-3-1 3"/>'],
  ['storm','Orage',cloud + '<path d="M14 11l-5 7h5l-3 5"/>'],
  ['wind','Vent','<path d="M3 8h9a3 3 0 1 0-3-3M2 12h17a2.5 2.5 0 1 0-2.5-2.5M5 16h9a3 3 0 1 1-3 3"/>'],
  ['snow','Neige','<path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 4l3 3 3-3M9 20l3-3 3 3M4 10l4-.5L7 6M4 14l4 .5L7 18M20 10l-4-.5L17 6M20 14l-4 .5 1 3"/>'],
  ['fog','Brume','<path d="M3 5h12m3 0h2M2 10h6m3 0h10M4 15h13m2 0h2M7 20h12"/>'],
].map(([id,label,art]) => ({ id, label, icon:`<svg viewBox="0 0 24 24" aria-hidden="true">${art}</svg>` }));
const _wMeta = id => WEATHER.find(w => w.id === id) || WEATHER[0];
const _current = () => sceneWeather(VS.activePage,VS.session);
const _curWeather = () => _current().id;
const _strength = () => _current().level;
const _prefKey = () => 'vtt.weather.display.' + (STATE.user?.uid || 'guest');
const _pref = () => lsJson.get(_prefKey(), 'auto');
const _reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
  vttShouldReduceEffects(navigator.deviceMemory, navigator.hardwareConcurrency);
let preview = null;


function _renderWeatherBtn() {
  if (preview && (preview.pageId !== VS.activePage?.id || preview.local !== _current().local)) closeBandPanel();
  const el = document.getElementById('vtt-weather');
  if (!el) return;
  const w = _wMeta(_curWeather());
  const hidden = !STATE.isAdmin && w.id === 'clear';
  el.style.display = hidden ? 'none' : '';
  if (hidden) {
    if (bandPanel('weather')) closeBandPanel();
    el.replaceChildren();
    return;
  }
  if (!el.firstElementChild) el.innerHTML = '<button type="button" class="vtt-weather-ic" data-vtt-fn="_vttWeatherToggle" aria-controls="vtt-band-panel" aria-expanded="false"></button>';
  const btn = el.firstElementChild;
  if (btn.dataset.id !== w.id) {
    btn.dataset.id = w.id;
    btn.innerHTML = w.icon + `<span>${w.label}</span>`;
    btn.title = `Météo : ${w.label}`;
    btn.setAttribute('aria-label', btn.title);
  }
  if (preview && !preview.pending && (_curWeather() !== preview.from || _strength() !== preview.fromLevel)) {
    closeBandPanel();
    showNotif('La météo vient de changer.', 'info');
  }
  const info = bandPanel('weather')?.querySelector('[data-weather-state]');
  if (info) info.textContent = w.label;
}

function _vttWeatherToggle() {
  const mj = STATE.isAdmin;
  const config = mj ? `<div class="vtt-weather-grid">
    ${WEATHER.map(w => `<button type="button" data-weather="${w.id}">${w.icon}${w.label}</button>`).join('')}
  </div>
  <div data-weather-intensity>
    <h4>Intensité</h4>
    <div class="vtt-band-segment">${['Légère','Normale','Forte'].map((l,i) =>
      `<button type="button" data-intensity="${i+1}">${l}</button>`).join('')}</div>
  </div>` : '';
  const local = _current().local;
  const sceneControl = mj && VS.activePage && !db.training ?
    '<button type="button" class="vtt-atmo-link" data-vtt-fn="_vttAtmosphere">Ambiance et météo de la scène…</button>' : '';
  const panel = showBandPanel('weather', document.querySelector('#vtt-weather button'), local ? 'Météo de la scène' : 'Météo de la table', `
    <p>En cours : <b data-weather-state>${_wMeta(_curWeather()).label}</b></p>
    ${config}
    ${sceneControl}
    <h4>Sur mon écran</h4>
    <div class="vtt-band-segment">
      <button type="button" data-fx="auto">Auto</button>
      <button type="button" data-fx="soft">Réduit</button>
      <button type="button" data-fx="off">Masqué</button>
    </div>
    <p data-weather-note></p>
    ${mj ? `<footer><button type="button" data-cancel>Annuler</button><button type="button" class="vtt-band-main">${local?'Appliquer à la scène':'Météo générale'}</button></footer>` : ''}
  `, () => { preview = null; _applyWeather(); });
  if (!panel) return;
  const id = _curWeather();
  const level = _strength();
  if (mj) preview = { id, level, from:id, fromLevel:level, pageId:VS.activePage?.id, local };
  const sync = () => {
    const pref = _pref();
    const chosen = preview?.id || _curWeather();
    const changed = mj && (chosen !== id || (chosen !== 'clear' && preview.level !== level));
    if (mj) {
      panel.querySelectorAll('[data-weather]').forEach(btn => btn.setAttribute('aria-pressed',String(btn.dataset.weather === chosen)));
      panel.querySelectorAll('[data-intensity]').forEach(btn => btn.setAttribute('aria-pressed',String(Number(btn.dataset.intensity) === preview.level)));
      panel.querySelector('[data-weather-intensity]').hidden = chosen === 'clear';
      panel.querySelector('.vtt-band-main').disabled = !changed;
    }
    panel.querySelectorAll('[data-fx]').forEach(btn => btn.setAttribute('aria-pressed',String(btn.dataset.fx === pref)));
    const note = pref === 'off' ? 'Effets masqués sur ton écran.'
      : _reduced() && pref === 'auto' ? 'Animations réduites sur ton écran.'
        : chosen === 'fog' ? 'La brume ne cache pas les cases.' : '';
    panel.querySelector('[data-weather-note]').textContent = changed
      ? 'Aperçu privé. ' + (note || 'La table garde sa météo tant que tu ne valides pas.')
      : note || 'Ce choix d’affichage ne concerne que toi.';
    _applyWeather();
  };
  panel.addEventListener('click', event => {
    const btn = event.target.closest('button');
    if (!btn || !panel.isConnected) return;
    if (btn.hasAttribute('data-cancel')) { closeBandPanel(true); return; }
    if (btn.dataset.fx) lsJson.set(_prefKey(), btn.dataset.fx);
    if (mj && preview && !preview.pending) {
      if (btn.dataset.weather) preview.id = btn.dataset.weather;
      if (btn.dataset.intensity) preview.level = Number(btn.dataset.intensity);
      if (btn.classList.contains('vtt-band-main')) { void _vttSetWeather(preview.id, preview.level); return; }
    }
    sync();
  });
  sync();
}

async function _vttSetWeather(id, level = _strength()) {
  if (!STATE.isAdmin || _wMeta(id).id !== id || ![1,2,3].includes(level)) return;
  if (id === _curWeather() && level === _strength()) return;
  const pending = preview;
  if (pending) pending.pending = true;
  try {
    if (_current().local) await saveAtmosphere(VS.activePage,{weather:id,weatherLevel:level});
    else await setDoc(_sesRef(), { weather:id, weatherLevel:level }, { merge:true });
  } catch (error) {
    console.warn('[vtt] changement météo', error);
    showNotif('La météo n’a pas pu être modifiée.', 'error');
  } finally {
    if (pending && pending === preview) closeBandPanel(true);
  }
}

// Un seul calque non interactif. Les snapshots de combat ne recréent pas ses particules.
function _applyWeather() {
  const wrap = VS.stage?.container();
  if (!wrap) return;
  let layer = wrap.querySelector('.vtt-weather-fx');
  const id = preview?.id || _curWeather();
  const level = preview?.level || _strength();
  const pref = _pref();
  if (id === 'clear' || pref === 'off') { layer?.remove(); return; }
  const reduced = pref === 'soft' || _reduced();
  if (!layer) {
    layer = document.createElement('div');
    layer.className = 'vtt-weather-fx';
    layer.setAttribute('aria-hidden','true');
    wrap.appendChild(layer);
  }
  const key = [id,level,reduced].join('-');
  if (layer.dataset.built === key) return;
  layer.dataset.w = id;
  layer.dataset.built = key;
  layer.dataset.level = level;
  layer.classList.toggle('static', reduced);
  layer.innerHTML = reduced ? '' : _weatherInner(id, level);
}

function _weatherInner(id, level) {
  const scale = level === 1 ? .55 : level === 3 ? 1.5 : 1;
  const rnd = (a, b) => (a + Math.random() * (b - a));
  if (id === 'rain' || id === 'storm') {
    const n = Math.round((id === 'storm' ? 44 : 30) * scale);
    let s = '';
    for (let i = 0; i < n; i++) {
      s += `<span class="wd" style="left:${rnd(0, 100).toFixed(2)}%;animation-duration:${rnd(0.4, 0.9).toFixed(2)}s;animation-delay:-${rnd(0, 2).toFixed(2)}s;opacity:${rnd(.4, .85).toFixed(2)}"></span>`;
    }
    return s + (id === 'storm' ? '<span class="wflash"></span>' : '');
  }
  if (id === 'snow') {
    let s = '';
    for (let i = 0; i < 36 * scale; i++) {
      const sz = rnd(2, 6).toFixed(1);
      s += `<span class="ws" style="left:${rnd(0, 100).toFixed(2)}%;width:${sz}px;height:${sz}px;animation-duration:${rnd(5, 11).toFixed(2)}s;animation-delay:-${rnd(0, 8).toFixed(2)}s;opacity:${rnd(.5, .9).toFixed(2)}"></span>`;
    }
    return s;
  }
  if (id === 'wind') {
    return Array.from({ length:Math.round(15 * scale) }, () =>
      `<span class="wgust" style="top:${rnd(0,100).toFixed(2)}%;animation-delay:-${rnd(0,4).toFixed(2)}s;animation-duration:${rnd(1.7,3.8).toFixed(2)}s"></span>`).join('');
  }
  if (id === 'fog') return '<span class="wfog"></span><span class="wfog wfog2"></span>';
  return '';
}

export { _renderWeatherBtn, _applyWeather, _vttWeatherToggle, _vttSetWeather };
