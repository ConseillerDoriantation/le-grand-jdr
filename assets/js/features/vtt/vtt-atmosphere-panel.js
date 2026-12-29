import { _esc as esc, foldText } from '../../shared/html.js';
import { openModal, closeModalDirect } from '../../shared/modal.js';
import { showNotif } from '../../shared/notifications.js';
import { sceneAtmosphere, validAmbienceId } from './vtt-atmosphere.js';
import { saveAtmosphere } from './vtt-scene-atmosphere.js';
import { sceneSounds } from './vtt-music.js';
import { WEATHER } from './vtt-weather.js';

export function openAtmosphere(page,current) {
  const before = sceneAtmosphere(page.atmosphere);
  const local = Object.hasOwn(before,'ambienceSoundId');
  openModal('Ambiance et météo',`<div class="vtt-workbench vtt-cues vtt-atmosphere">
    <form>
      <div class="vb-line"><div><small>Uniquement dans cette scène</small><strong>${esc(page.name || 'Sans nom')}</strong></div>
        <button type="button" data-reset>Reprendre les réglages de la table</button></div>
      <fieldset><legend>Météo</legend>
        <div class="vt-skies">
          <button type="button" data-sky="">Suivre la table</button>
          ${WEATHER.map(w => `<button type="button" data-sky="${w.id}">${w.icon}${w.label}</button>`).join('')}
        </div>
        <label data-level>Intensité<select name="intensity"><option value="1">Légère</option><option value="2">Normale</option><option value="3">Forte</option></select></label>
      </fieldset>
      <fieldset><legend>Ambiance sonore</legend>
        <div class="vt-amb">
          <button type="button" data-source="default">Suivre la table</button>
          <button type="button" data-source="mute">Silence</button>
          <button type="button" data-source="sound">Son en boucle</button>
        </div>
        <div data-library hidden>
          <input type="search" placeholder="Rechercher un son…" aria-label="Rechercher un son" autocomplete="off">
          <select aria-label="Son d’ambiance" size="4"></select>
          <small role="status"></small>
        </div>
        <small>La musique et les sons ponctuels continuent. L’ambiance change à l’arrivée sur la scène, au volume de chacun.</small>
      </fieldset>
      <footer class="vb-actions"><button type="button" data-cancel>Annuler</button>
      <button type="submit" class="enc-primary">Enregistrer</button></footer>
    </form>
  </div>`);
  const root = document.querySelector('#modal-body > .vtt-atmosphere');
  const form = root.querySelector('form'), library = root.querySelector('[data-library]');
  const intensity = form.elements.intensity;
  intensity.value = String(before.weatherLevel || 2);
  const search = library.querySelector('input'), list = library.querySelector('select');
  const status = library.querySelector('small'), save = form.querySelector('[type=submit]');
  let weather = before.weather || '', sound = before.ambienceSoundId || '';
  let source = local ? sound ? 'sound' : 'mute' : 'default';
  let sounds, loading = false, saving = false;
  function showPick(count) {
    const picked = sounds.find(s => s.id === sound);
    status.textContent = !sounds.length ? 'Aucun son. Ajoute une ambiance dans Musique.'
      : !count ? 'Aucun son correspondant.'+(picked ? ' · Sélection : '+picked.name : '')
      : picked ? 'Sélection : '+picked.name :
      sound ? 'Ancien son introuvable. Choisis une autre ambiance.' : 'Sélectionne un son de ta bibliothèque.';
  }
  function choices() {
    const term = foldText(search.value).trim();
    const filtered = sounds.filter(item => foldText(item.name).includes(term));
    list.innerHTML = filtered.map(s => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('');
    list.value = sound;
    list.size = Math.min(4, Math.max(2, filtered.length));
    showPick(filtered.length);
  }
  async function load() {
    loading = true;
    status.textContent = 'Chargement des sons…';
    try {
      const entries = await sceneSounds();
      if (!current() || !root.closest('#modal-overlay.show')) return;
      if (!entries) {
        status.textContent = 'Ouvre une première fois le panneau Musique pour préparer la bibliothèque.';
        return;
      }
      sounds = entries.filter(s => validAmbienceId(s.id) && typeof s.name === 'string').sort((a,b) => a.name.localeCompare(b.name,'fr'));
      choices();
      paint();
    } catch (error) {
      console.warn('[vtt] ambiance de scène',error);
      status.textContent = 'Bibliothèque indisponible. Réessaie en cliquant sur « Son en boucle ».';
    } finally { loading = false; }
  }
  function paint() {
    for (const btn of root.querySelectorAll('[data-sky]')) btn.setAttribute('aria-pressed',String(btn.dataset.sky === weather));
    for (const btn of root.querySelectorAll('[data-source]')) btn.setAttribute('aria-pressed',String(btn.dataset.source === source));
    root.querySelector('[data-level]').hidden = !weather || weather === 'clear';
    library.hidden = source !== 'sound';
    save.disabled = saving || (!library.hidden && (!sound || (sounds && !sounds.some(s => s.id === sound))));
    if (!library.hidden && !loading && !sounds) void load();
  }
  search.oninput = () => { if (sounds) choices(); };
  search.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); list.focus(); } };
  list.onchange = () => { sound = list.value; showPick(list.options.length); paint(); };
  root.onclick = e => {
    const btn = e.target.closest('button[type=button]');
    if (!btn) return;
    if (btn.hasAttribute('data-cancel')) return closeModalDirect();
    if (btn.hasAttribute('data-reset')) { weather = ''; source = 'default'; }
    if (btn.hasAttribute('data-sky')) weather = btn.dataset.sky;
    if (btn.hasAttribute('data-source')) source = btn.dataset.source;
    paint();
  };
  form.onsubmit = async e => {
    e.preventDefault();
    if (save.disabled) return;
    if (!current()) return showNotif('Cette scène n’est plus disponible.','info');
    saving = save.disabled = true;
    root.setAttribute('aria-busy','true');
    const saved = await saveAtmosphere(page,{weather,weatherLevel:Number(intensity.value),
      ambienceSoundId:source === 'default' ? undefined : source === 'mute' ? null : sound});
    saving = false;
    root.removeAttribute('aria-busy');
    if (root.closest('#modal-overlay.show') && saved) {
      closeModalDirect();
      showNotif('Ambiance de la scène enregistrée.','success');
    } else paint();
  };
  paint();
}
