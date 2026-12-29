// ══════════════════════════════════════════════════════════════════════════════
// VTT-MUSIC.JS — Sons & musique d'ambiance de la Table de Jeu Virtuelle
// ══════════════════════════════════════════════════════════════════════════════
// Extrait de vtt.js (Phase 1 du découpage, voir docs/vtt-decomposition.md).
// État local (sons, playlists, lecture) ; lit l'état partagé via VS.
// Points entrants depuis vtt.js : _syncMusicPlayback (listener Firestore),
// _killAudio (teardown), handlers _vtt* (registre VTT_ACTIONS).
// ══════════════════════════════════════════════════════════════════════════════

import { db, doc, collection, addDoc, getDoc, setDoc, updateDoc, deleteDoc, onSnapshot, serverTimestamp, Timestamp, writeBatch, deleteField, arrayRemove } from '../../config/firebase.js';
import { makeSortable } from '../../shared/sortable-helper.js';
import { getDocData } from '../../data/firestore.js';
import { STATE } from '../../core/state.js';
import { VS, aid } from './vtt-state.js';
import { _esc, _norm } from '../../shared/html.js';
import { openModal, confirmModal, closeModalDirect, promptModal } from '../../shared/modal.js';
import { showNotif } from '../../shared/notifications.js';
import { _showCtxMenu } from './vtt-utils.js';   // menu contextuel générique (leaf)
import { openVttSessionDockPanel, registerVttSessionDockPanel, syncVttSessionDock } from './vtt-session-dock.js';
import { createVttAudioPreferences } from './vtt-audio-preferences.js';
import { playlistOrder, playlistStep, musicResumePosition as _musicResumePosition, restoreMusicTimeline as _restoreMusicTimeline } from './vtt-music-timeline.js';
import { randomId } from '../../shared/ids.js';
import { sceneMixer } from './vtt-atmosphere.js';
import { saveAtmosphere } from './vtt-scene-atmosphere.js';

// ── État local musique ──────────────────────────────────────────────
// — Musique / sons
let _sounds        = [];     // [{id, name, url, createdAt}]
let _playlists     = [];     // [{id, name, color, soundIds[]}]
let _musicState    = {};     // état Firestore courant
let _musicReady = false, _sceneReady = false;
const _mix = () => sceneMixer(VS.activePage,_musicState);
let _musicCatalogStarted = false;
let _musicCatalogLoading = false;
let _musicCatalogReady   = null;
const _musicSoundLoads     = new Map(); // soundId → Promise lecture doc ciblée
let _sceneSoundsPromise = null, _musicMount = 0;
const _missingAmbiences = new Set();
let _audioEl       = null;   // HTMLAudioElement actif
let _musicSearch   = ''; // filtre texte de recherche, persisté en session
let _musicSel      = 'all'; // sélection du rail : 'all' | 'pool' | <playlistId>
 // ResizeObserver → bascule .compact selon la largeur
let _musicCloseOut = null;
let _musicSortables = [];   // instances Sortable actives
let _previewEl     = null;  // aperçu local MJ (non diffusé)
let _ambienceEl    = null;  // 2ᵉ canal : ambiance en boucle, jouée EN PLUS de la musique
const _oneShotEls  = new Set(); // 3ᵉ canal : effets ponctuels superposés aux deux autres
let _oneShotStateSeen = false;  // ignore l'ancien effet conservé dans le doc au premier snapshot
let _lastOneShotRequestId = null;
let _lastAppliedSeek = 0;   // dernier seekVersion appliqué (évite de re-seeker à chaque resync)
let _autoplayArmed = false; // reprise auto au 1er geste si l'autoplay est bloqué (refresh)
let _autoplayResumeHandler = null;
const _AUTOPLAY_RESUME_EVENTS = ['pointerdown', 'click', 'keydown', 'touchstart'];
const _audioPrefs = createVttAudioPreferences();

function _refreshMusicDockTrigger(ms = _mix()) {
  const trigger = document.getElementById('vtt-music-trigger');
  if (!trigger) return;
  const live = !!((ms?.playing && ms?.currentSoundId && !ms?.paused) || ms?.ambienceSoundId);
  trigger.classList.toggle('live', live);
}

// ── Refs Firestore (sons / playlists / état musique) ────────────────
const _sonsCol       = ()  => collection(db, `adventures/${aid()}/vttSons`);
const _sonRef        = id  => doc(db, `adventures/${aid()}/vttSons/${id}`);
const _playlistsCol  = ()  => collection(db, `adventures/${aid()}/vttPlaylists`);
const _playlistRef   = id  => doc(db, `adventures/${aid()}/vttPlaylists/${id}`);
const _musicStateRef = ()  => doc(db, `adventures/${aid()}/vtt/music`);

// ── Index de la bibliothèque de sons (vtt/soundsIndex) ───────────────
// 1 doc { complete, sounds: { id: { name, url, createdAt, hideTitle?, addedBy? } } } :
// le panneau Musique lit 1 document au lieu de toute la collection vttSons
// (≈ 640 lectures facturées). Toute écriture de son passe par _writeSound, qui met
// le son ET l'index à jour dans le même batch. Index absent ou incomplet (pas de
// complete:true) → repli sur la collection, et le client MJ reconstruit l'index.
const _soundsIndexRef = ()  => doc(db, `adventures/${aid()}/vtt/soundsIndex`);
const _SOUND_INDEX_FIELDS = ['name', 'url', 'createdAt', 'hideTitle', 'addedBy'];
const _soundIndexEntry = data => Object.fromEntries(
  _SOUND_INDEX_FIELDS.filter(k => data?.[k] !== undefined).map(k => [k, data[k]]));

// kind : 'add' (id ignoré, nouvel id auto) | 'update' | 'delete'.
function _writeSound(kind, id, data = {}) {
  const ref = kind === 'add' ? doc(_sonsCol()) : _sonRef(id);
  const batch = writeBatch(db);
  if (kind === 'add') batch.set(ref, data);
  else if (kind === 'update') batch.update(ref, data);
  else batch.delete(ref);
  batch.set(_soundsIndexRef(), {
    sounds: { [ref.id]: kind === 'delete' ? deleteField() : _soundIndexEntry(data) },
  }, { merge: true });
  return batch.commit();
}

// Reconstruit l'index complet depuis la liste lue dans la collection (MJ, 1 écriture).
function _rebuildSoundsIndex(list) {
  const sounds = Object.fromEntries(list.map(snd => [snd.id, _soundIndexEntry(snd)]));
  return setDoc(_soundsIndexRef(), { complete: true, sounds })
    .catch(e => console.warn('[vtt music] index des sons non reconstruit:', e?.code || e));
}

// ── Sprite SVG du panneau (injecté une fois) + helper d'icône ────────
const _MUSIC_SPRITE = `<svg id="vtt-ms-sprite" width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
<symbol id="i-play" viewBox="0 0 24 24"><path d="M7 4.5v15l12.5-7.5z"/></symbol>
<symbol id="i-pause" viewBox="0 0 24 24"><rect x="6" y="4.5" width="4" height="15" rx="1"/><rect x="14" y="4.5" width="4" height="15" rx="1"/></symbol>
<symbol id="i-prev" viewBox="0 0 24 24"><path d="M18 6v12L9 12z"/><line x1="6" y1="6" x2="6" y2="18"/></symbol>
<symbol id="i-next" viewBox="0 0 24 24"><path d="M6 6v12l9-6z"/><line x1="18" y1="6" x2="18" y2="18"/></symbol>
<symbol id="i-stop" viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2"/></symbol>
<symbol id="i-loop" viewBox="0 0 24 24"><path d="M17 2l4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/></symbol>
<symbol id="i-shuffle" viewBox="0 0 24 24"><path d="M16 3h5v5"/><path d="M4 20L21 3"/><path d="M21 16v5h-5"/><path d="M15 15l6 6"/><path d="M4 4l5 5"/></symbol>
<symbol id="i-eye" viewBox="0 0 24 24"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></symbol>
<symbol id="i-eyeoff" viewBox="0 0 24 24"><path d="M9.9 5.2A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-2.6 3.4"/><path d="M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/><line x1="2" y1="2" x2="22" y2="22"/></symbol>
<symbol id="i-fog" viewBox="0 0 24 24"><path d="M3 8h13a3 3 0 1 0-3-3"/><path d="M3 12h17a3 3 0 1 1-3 3"/><path d="M3 16h8"/></symbol>
<symbol id="i-phones" viewBox="0 0 24 24"><path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1v-6h3zM3 19a2 2 0 0 0 2 2h1v-6H3z"/></symbol>
<symbol id="i-more" viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="19" cy="12" r="1.3" fill="currentColor"/></symbol>
<symbol id="i-x" viewBox="0 0 24 24"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></symbol>
<symbol id="i-search" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.6" y2="16.6"/></symbol>
<symbol id="i-plus" viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></symbol>
<symbol id="i-note" viewBox="0 0 24 24"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></symbol>
<symbol id="i-bolt" viewBox="0 0 24 24"><path d="M13 2L4.5 13H11l-1 9L19.5 10H13z"/></symbol>
<symbol id="i-inbox" viewBox="0 0 24 24"><path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5h13L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z"/></symbol>
<symbol id="i-grip" viewBox="0 0 24 24"><circle cx="9" cy="6" r="1" fill="currentColor"/><circle cx="15" cy="6" r="1" fill="currentColor"/><circle cx="9" cy="12" r="1" fill="currentColor"/><circle cx="15" cy="12" r="1" fill="currentColor"/><circle cx="9" cy="18" r="1" fill="currentColor"/><circle cx="15" cy="18" r="1" fill="currentColor"/></symbol>
</defs></svg>`;
function _ensureMusicSprite() {
  if (!document.getElementById('vtt-ms-sprite')) {
    const wrap = document.createElement('div');
    wrap.innerHTML = _MUSIC_SPRITE;
    document.body.appendChild(wrap.firstElementChild);
  }
}
// Icône SVG du panneau musique (classe .i pour le style commun de vtt.css).
const _mi = (n, cls = '') => `<svg class="i ${cls}"><use href="#i-${n}"></use></svg>`;
const _MS_WAVE = `<span class="wave"><i></i><i></i><i></i></span>`;

function _vttPlColorSelect(btn) {
  document.querySelectorAll('.vtt-pl-color-btn').forEach(b => {
    b.classList.remove('sel');
    b.setAttribute('aria-pressed', 'false');
  });
  btn.classList.add('sel');
  btn.setAttribute('aria-pressed', 'true');
}

// ═══════════════════════════════════════════════════════════════════
// MUSIQUE / SONS
// ═══════════════════════════════════════════════════════════════════

function _sortSoundsByCreatedAt(list) {
  return [...(list || [])].sort((a, b) => (a.createdAt?.toMillis?.() ?? 0) - (b.createdAt?.toMillis?.() ?? 0));
}

function _startMusicCatalogListeners() {
  if (_musicCatalogStarted) return _musicCatalogReady || Promise.resolve();
  _musicCatalogStarted = true;
  _musicCatalogLoading = true;

  _musicCatalogReady = new Promise(resolve => {
    let soundsReady = false;
    let playlistsReady = false;
    const done = () => {
      if (!soundsReady || !playlistsReady) return;
      _musicCatalogLoading = false;
      if (document.getElementById('vtt-music-panel')?.dataset.open === '1') _renderMusicPanel();
      if (_musicState?.currentSoundId) _syncMusicPlayback(_musicState);
      resolve();
    };

    const applySounds = list => {
      _sounds = _sortSoundsByCreatedAt(list);
      soundsReady = true;
      if (document.getElementById('vtt-music-panel')?.dataset.open === '1') _renderMusicPanel();
      done();
    };
    // Repli (index absent/incomplet) : collection complète, comme avant ; le MJ
    // en profite pour écrire l'index → 1 lecture aux prochains chargements.
    let fromCollection = false;
    const useCollection = () => {
      if (fromCollection) return;
      fromCollection = true;
      let indexed = false, first = true;
      // includeMetadataChanges : si vttSons est déjà en cache et identique, la
      // confirmation serveur n'est qu'un changement de métadonnées ; sans elle,
      // le MJ ne republiait jamais l'index manquant.
      VS.unsubs.push(onSnapshot(_sonsCol(), { includeMetadataChanges: true }, snap => {
        const list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        if (first || snap.docChanges().length) { first = false; applySounds(list); }
        if (STATE.isAdmin && !indexed && !snap.metadata.fromCache) { indexed = true; void _rebuildSoundsIndex(list); }
      }, err => { console.warn('[vtt music] lecture vttSons refusée/échouée:', err?.code || err); soundsReady = true; done(); }));
    };
    // Quota : le cache IndexedDB peut livrer d'abord un index absent ou ancien
    // (incomplet). En ligne, on attend la réponse du serveur avant de basculer
    // sur la collection complète (≈ 1 lecture par son) — comme collection-index.js.
    // includeMetadataChanges : sinon la confirmation serveur d'un état inchangé
    // n'est jamais livrée et le repli ne partirait pas.
    // Serveur injoignable alors que navigator.onLine dit « en ligne » : repli
    // sur la collection (cache) après SERVER_WAIT_MS plutôt qu'un panneau figé.
    const SERVER_WAIT_MS = 8000;
    let indexJson, waitTimer = null;
    const stopWaiting = () => { clearTimeout(waitTimer); waitTimer = null; };
    const armWaiting = () => { waitTimer ??= setTimeout(() => { waitTimer = null; useCollection(); }, SERVER_WAIT_MS); };
    VS.unsubs.push(stopWaiting);
    armWaiting();   // dès l'écoute : le SDK peut ne rien livrer tant que le serveur ne répond pas
    VS.unsubs.push(onSnapshot(_soundsIndexRef(), { includeMetadataChanges: true }, snap => {
      if (fromCollection) return;               // la collection fait foi pour cette session
      const d = snap.data();
      const usable = d?.complete === true;
      if (!usable && snap.metadata.fromCache && navigator.onLine) { armWaiting(); return; }
      stopWaiting();
      const json = JSON.stringify(d ?? null);
      if (json === indexJson) return;           // métadonnées seules : rien à refaire
      indexJson = json;
      if (!usable) { useCollection(); return; }
      applySounds(Object.entries(d.sounds || {}).map(([id, snd]) => ({ id, ...snd })));
    }, err => { console.warn('[vtt music] index des sons illisible:', err?.code || err); stopWaiting(); useCollection(); }));

    VS.unsubs.push(onSnapshot(_playlistsCol(), snap => {
      _playlists = snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        // Ordre manuel (drag) prioritaire ; à défaut, ancienneté de création.
        .sort((a, b) => ((a.order ?? 1e9) - (b.order ?? 1e9))
          || ((a.createdAt?.toMillis?.() ?? 0) - (b.createdAt?.toMillis?.() ?? 0)));
      playlistsReady = true;
      if (document.getElementById('vtt-music-panel')?.dataset.open === '1') _renderMusicPanel();
      done();
    }, err => { console.warn('[vtt music] lecture vttPlaylists refusée/échouée:', err?.code || err); playlistsReady = true; done(); }));
  });

  return _musicCatalogReady;
}

// Une édition de météo ne doit pas démarrer les deux abonnements du lecteur.
// Pour choisir un son, on lit uniquement l’index s’il n’est pas déjà chargé.
export async function sceneSounds() {
  if (!STATE.isAdmin || !aid() || db.training) return [];
  if (_musicCatalogStarted) {
    await _startMusicCatalogListeners();
    return _sounds;
  }
  const mount = _musicMount;
  _sceneSoundsPromise ??= getDocData('vtt','soundsIndex',{throwOnError:true}).then(data => {
    if (mount !== _musicMount || !STATE.isAdmin) return [];
    if (!data?.complete) {
      _sceneSoundsPromise = null;
      return null;
    }
    return Object.entries(data.sounds || {}).map(([id,s]) => ({id,name:s.name}));
  }).catch(error => {
    if (mount === _musicMount) _sceneSoundsPromise = null;
    throw error;
  });
  return _sceneSoundsPromise;
}

function _loadMusicSoundById(soundId) {
  if (!soundId) return Promise.resolve(null);
  const existing = _sounds.find(s => s.id === soundId);
  if (existing) return Promise.resolve(existing);
  if (_musicSoundLoads.has(soundId)) return _musicSoundLoads.get(soundId);

  const mount = _musicMount;
  const promise = getDoc(_sonRef(soundId))
    .then(snap => {
      if (!snap.exists() || mount !== _musicMount) return null;
      const sound = { id: snap.id, ...snap.data() };
      _sounds = _sortSoundsByCreatedAt([..._sounds.filter(s => s.id !== sound.id), sound]);
      return sound;
    })
    .catch(e => {
      console.debug('[vtt music] son introuvable:', soundId, e?.code || e);
      return null;
    })
    .finally(() => { if (_musicSoundLoads.get(soundId) === promise) _musicSoundLoads.delete(soundId); });
  _musicSoundLoads.set(soundId, promise);
  return promise;
}

function _closeMusicPanel() {
  const panel = document.getElementById('vtt-music-panel');
  if (panel) { panel.dataset.open='0'; panel.style.display='none'; panel.setAttribute('aria-hidden', 'true'); }
  const trigger = document.getElementById('vtt-music-trigger');
  trigger?.classList.remove('active');
  trigger?.setAttribute('aria-expanded', 'false');
  if (_musicCloseOut) { document.removeEventListener('mousedown', _musicCloseOut, true); _musicCloseOut=null; }
  _musicSortables.forEach(s => s.destroy()); _musicSortables=[];
  _stopMusicDropTracking();
  _stopPreview();
  syncVttSessionDock();
}

function _stopPreview() {
  if (_previewEl) { _previewEl.pause(); _previewEl.src=''; _previewEl=null; }
  document.querySelectorAll('.vtt-mact-preview.on').forEach(b => b.classList.remove('on'));
}

// Le volume personnel ne modifie jamais l'état audio partagé avec la table.
function _localAudioVolume(channel, soundId) {
  return _audioPrefs.effective(STATE.user?.uid, aid(), channel, soundId);
}

function _applyPersonalVolume(channel, soundId, value) {
  const uid = STATE.user?.uid;
  if (soundId) _audioPrefs.setTrack(uid, aid(), soundId, value);
  else _audioPrefs.setMaster(uid, channel, value);
  const apply = (el, elChannel) => {
    if (!el || (soundId ? el.dataset.soundId !== soundId : elChannel !== channel)) return;
    if (el._fadeTimer) { clearInterval(el._fadeTimer); el._fadeTimer = null; }
    el.volume = _localAudioVolume(elChannel, el.dataset.soundId);
  };
  apply(_audioEl, 'music');
  apply(_previewEl, 'music');
  _oneShotEls.forEach(el => apply(el, 'music'));
  apply(_ambienceEl, 'ambience');
}

function _vttPreview(soundId, btn) {
  const sound = _sounds.find(s=>s.id===soundId); if (!sound) return;
  // Même son → stop
  if (_previewEl && _previewEl.dataset.soundId===soundId) { _stopPreview(); return; }
  _stopPreview();
  const el = new Audio(sound.url);
  el.dataset.soundId = soundId;
  el.volume = _localAudioVolume('music', soundId);
  el.addEventListener('ended', _stopPreview);
  el.play().catch(() => showNotif('Impossible de lire ce son', 'error'));
  _previewEl = el;
  btn?.classList.add('on');
}

function _vttToggleMusic() {
  const panel = document.getElementById('vtt-music-panel'); if (!panel) return;
  if (panel.dataset.open==='1') { _closeMusicPanel(); return; }
  openVttSessionDockPanel('music');
  panel.dataset.open='1'; panel.style.display='flex'; panel.setAttribute('aria-hidden', 'false');
  const trigger = document.getElementById('vtt-music-trigger');
  trigger?.classList.add('active');
  trigger?.setAttribute('aria-expanded', 'true');
  if (STATE.isAdmin) void _startMusicCatalogListeners();
  _renderMusicPanel();
  syncVttSessionDock();
  _musicCloseOut = e => {
    const f = document.querySelector('.vtt-music-float');
    const ctx = document.getElementById('vtt-ctx-menu');
    if (e.target.closest?.('.modal:has(.vtt-ms-volume-dialog)')) return;
    if (f && !f.contains(e.target) && !ctx?.contains(e.target)) _closeMusicPanel();
  };
  document.addEventListener('mousedown', _musicCloseOut, true);
}

// ── Rendu du panel ──────────────────────────────────────────────────
function _renderMusicPanel() {
  const panel = document.getElementById('vtt-music-panel'); if (!panel) return;
  _ensureMusicSprite();
  const mj = STATE.isAdmin;
  const ms = _mix();
  const playing = !!(ms.playing && ms.currentSoundId);
  const curSound = playing ? _sounds.find(s => s.id === ms.currentSoundId) : null;
  const live = (playing && !ms.paused) || ms.ambienceSoundId;

  // Mémorise défilement liste + rail + focus/caret de la recherche (re-render).
  const prevScroll = document.getElementById('vtt-music-list')?.scrollTop || 0;
  const prevRailScroll = document.getElementById('vtt-music-rail')?.scrollTop || 0;
  const searchActive = document.activeElement === document.getElementById('vtt-music-search');
  const caret = searchActive ? document.getElementById('vtt-music-search').selectionStart : null;

  panel.classList.toggle('player', !mj);
  _applyMusicCompact();

  const header = `<header class="vtt-ms-hd">
    <h2>${mj ? 'Diffusion' : 'Musique'}</h2>
    ${live ? '<span class="pill live"><i></i>En direct</span>' : ''}
    <span class="grow"></span>
    ${mj ? `<button type="button" class="vtt-ms-lib-switch" aria-pressed="${panel.dataset.library === '1'}">${_mi('note')} Sons</button>
    <button type="button" class="vtt-ms-mix-switch" aria-pressed="${panel.dataset.mix === '1'}">${_mi('phones')} Volumes</button>` : ''}
    ${mj ? `<button type="button" class="ib${ms.hideTitle ? ' on' : ''}" data-vtt-fn="_vttMusicToggleHideTitle" data-tip="${ms.hideTitle ? 'Réafficher les titres' : 'Masquer tous les titres'}" aria-label="Masquer les titres">${_mi(ms.hideTitle ? 'eyeoff' : 'eye')}</button>
    <button type="button" class="ib" data-vtt-fn="_vttMusicToolsMenu" data-vtt-args="$event" data-tip="Outils" aria-haspopup="menu" aria-label="Outils">${_mi('more')}</button>` : ''}
    <button type="button" class="ib" data-vtt-fn="_vttToggleMusic" data-tip="Fermer · Échap" aria-label="Fermer">${_mi('x')}</button>
  </header>`;

  panel.innerHTML = header + _renderAir(curSound, ms, mj)
    + (mj ? `<div class="lib">${_renderRail()}${_renderTracks()}</div>
      <footer class="ft"><span><kbd>Espace</kbd>pause</span><span><kbd>←</kbd><kbd>→</kbd>piste</span><span><kbd>/</kbd>chercher</span><span class="grow"></span><span>Glisser un son sur une playlist pour l'y ranger</span></footer>` : '');

  // Reflet « en cours » sur le bouton de la barre de session.
  // Centralisé pour conserver aussi l'état actif lorsqu'une ambiance seule joue.
  _refreshMusicDockTrigger(ms);

  const library = panel.querySelector('.vtt-ms-lib-switch');
  if (library) library.onclick = () => {
    if (panel.dataset.mix === '1') {
      panel.dataset.mix = '0';
      switcher?.setAttribute('aria-pressed', 'false');
    }
    panel.dataset.library = panel.dataset.library === '1' ? '0' : '1';
    library.setAttribute('aria-pressed', String(panel.dataset.library === '1'));
  };
  const switcher = panel.querySelector('.vtt-ms-mix-switch');
  if (switcher) switcher.onclick = () => {
    if (panel.dataset.library === '1') library.click();
    panel.dataset.mix = panel.dataset.mix === '1' ? '0' : '1';
    switcher.setAttribute('aria-pressed', String(panel.dataset.mix === '1'));
  };
  // Seule la liste change : ni le champ ni la lecture en cours ne perdent leur état.
  const sf = document.getElementById('vtt-music-search');
  if (sf) {
    sf.value = _musicSearch || '';
    sf.oninput = () => {
      _musicSearch = sf.value;
      const tracks = sf.closest('.tracks');
      tracks.querySelector('.sec-hd')?.remove();
      tracks.querySelector('.list')?.remove();
      tracks.insertAdjacentHTML('beforeend', _renderTracks(true));
      _bindMusicCatalogue(panel);
    };
  }
  // Mixage personnel : deux canaux généraux et le volume des pistes actives.
  _bindMusicFaders();

  // Raccourcis clavier (scopés au panneau) : Espace = pause · ←/→ = piste ·
  // « / » = focus recherche.
  panel.onkeydown = (e) => {
    if (e.target.closest('input, textarea, select, [contenteditable]')) {
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    if (!mj || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
    if (e.key === '/') {
      e.preventDefault();
      const search = document.getElementById('vtt-music-search');
      if (search && !search.getClientRects().length && panel.dataset.library !== '1') library?.click();
      search?.focus();
      return;
    }
    const bar = e.target.closest('.vtt-music-prog-bar');
    if (bar && ['Home', 'End', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) _vttSeek(e, bar);
      return;
    }
    if ((e.key === 'Enter' || e.code === 'Space') && e.target.matches('[role="button"]')) {
      e.preventDefault();
      if (!e.repeat) e.target.click();
      return;
    }
    if (!_musicState.currentSoundId || (e.code === 'Space' && e.target.closest('button'))) return;
    if (e.code === 'Space') { e.preventDefault(); _vttToggleMusicPause(); }
    else if (e.key === 'ArrowRight' && _musicState.currentPlaylistId) { e.preventDefault(); _vttMusicNext(); }
    else if (e.key === 'ArrowLeft'  && _musicState.currentPlaylistId) { e.preventDefault(); _vttMusicPrev(); }
  };

  _updateMusicProg();

  // DnD + clic droit (piste → menu son ; entrée de rail playlist → menu playlist).
  if (mj) _bindMusicCatalogue(panel);

  // Restaure défilement (liste + rail) + focus/caret de la recherche.
  const list = document.getElementById('vtt-music-list');
  if (list) list.scrollTop = prevScroll;
  const railEl = document.getElementById('vtt-music-rail');
  if (railEl) railEl.scrollTop = prevRailScroll;
  if (searchActive) {
    const n = document.getElementById('vtt-music-search');
    if (n) { n.focus(); try { n.setSelectionRange(caret, caret); } catch { /* noop */ } }
  }
}

function _bindMusicCatalogue(panel) {
  for (const btn of panel.querySelectorAll('button[data-tip]:not([aria-label])')) btn.setAttribute('aria-label', btn.dataset.tip);
  _initMusicSortable();
  panel.querySelectorAll('.pl-grip,.t-grip').forEach(grip => {
    grip.onclick = e => { e.preventDefault(); e.stopPropagation(); };
  });
  panel.querySelectorAll('.t[data-sound-id]').forEach(row => {
    // Clic sur la ligne = lecture, sauf sur un bouton ou juste après un drag.
    row.onclick = e => {
      if (_musicDragActive || e.target.closest('button, a, input, .t-grip')) return;
      if (row.classList.contains('cur')) _vttToggleMusicPause();
      else if (row.dataset.plctx) _vttPlayPlaylist(row.dataset.plctx, false, row.dataset.soundId);
      else _vttPlaySound(row.dataset.soundId, false);
    };
    row.oncontextmenu = e => {
      e.preventDefault();
      _vttSoundCtxMenu(e, row.dataset.soundId, row.dataset.plctx || undefined);
    };
  });
  panel.querySelectorAll('.pl[data-pl-id]').forEach(el => {
    el.oncontextmenu = e => { e.preventDefault(); _vttPlaylistCtxMenu(e, el.dataset.plId); };
  });
}

const _volumeControlSelector = 'input[data-vtt-volume-channel]';
function _syncVolumeControl(input) {
  const { vttVolumeChannel: channel, vttVolumeSound: soundId } = input.dataset;
  const uid = STATE.user?.uid;
  const level = soundId ? _audioPrefs.track(uid, aid(), soundId) : _audioPrefs.master(uid, channel);
  const pct = Math.round(level * 100);
  input.value = pct;
  input.style.setProperty('--v', `${pct}%`);
  const out = input.parentElement.querySelector('output');
  if (out) out.textContent = `${pct}%`;
}

// Relié après le rendu du panneau, de la zone « à l'antenne », ou du réglage
// d'une piste de la bibliothèque. Déplacer un curseur ne rerend aucun panneau.
function _bindMusicFaders(root = document.getElementById('vtt-music-panel')) {
  root?.querySelectorAll(_volumeControlSelector).forEach(input => {
    _syncVolumeControl(input);
    input.oninput = () => {
      const { vttVolumeChannel: channel, vttVolumeSound: soundId } = input.dataset;
      _applyPersonalVolume(channel, soundId, input.valueAsNumber / 100);
      _refreshVolumeControls();
    };
  });
}

function _refreshVolumeControls() {
  document.querySelectorAll(_volumeControlSelector).forEach(_syncVolumeControl);
}

function _renderTrackVolume(soundId, channel, label = 'Cette piste') {
  const name = channel === 'ambience' ? 'Volume de cette ambiance' : 'Volume de cette piste';
  return `<label class="vtt-ms-track-vol ${channel === 'ambience' ? 'a' : 'm'}">
    <span>${label}</span><input type="range" min="0" max="100" step="1" data-vtt-volume-channel="${channel}" data-vtt-volume-sound="${_esc(soundId)}" aria-label="${name}"><output aria-hidden="true"></output>
  </label>`;
}

function _openTrackVolume(sound) {
  openModal('Volume personnel de la piste', `<div class="vtt-ms-volume-dialog">
    <strong>${_esc(sound.name)}</strong>
    <p>S’applique uniquement à votre écoute, en plus des volumes généraux.</p>
    ${_renderTrackVolume(sound.id, 'music', 'Volume')}
    <button type="button" class="btn btn-outline btn-sm" data-reset-track-volume>Revenir à 100 %</button>
  </div>`);
  const dialog = document.querySelector('.vtt-ms-volume-dialog');
  _bindMusicFaders(dialog);
  dialog?.querySelector('[data-reset-track-volume]')?.addEventListener('click', () => {
    _applyPersonalVolume('music', sound.id, 1);
    _refreshVolumeControls();
  });
}

// En-tête d'une playlist sélectionnée (bouton Lire/Pause + aléatoire + options).
// Extrait pour être régénéré seul lors d'un reflet de lecture, sans reconstruire
// toute la liste.
function _playlistSecHd(p, ms) {
  const active = ms.playing && ms.currentPlaylistId === p.id;
  return `<span class="dot" style="background:${p.color || '#6366f1'}"></span><h3>${_esc(p.name)}</h3>
    <button type="button" class="btn${active ? ' ghost' : ''}" data-vtt-fn="_vttPlayPlaylist" data-vtt-args="${p.id}|false">${_mi(active && !ms.paused ? 'pause' : 'play')}${active ? (ms.paused ? 'Reprendre' : 'Pause') : 'Lire'}</button>
    <button type="button" class="ib${active && ms.shuffle ? ' on' : ''}" data-vtt-fn="_vttPlayPlaylist" data-vtt-args="${p.id}|true" data-tip="Lecture aléatoire">${_mi('shuffle')}</button>
    <button type="button" class="ib" data-vtt-fn="_vttPlaylistCtxMenu" data-vtt-args="$event|${p.id}" data-tip="Renommer, couleur, supprimer" aria-haspopup="menu">${_mi('more')}</button>`;
}

// Reflet LÉGER de l'état de lecture : ne reconstruit NI la liste des pistes NI
// les Sortable (coûteux quand « Tous les sons » est affiché → c'est ce qui
// faisait tout ramer tant qu'on n'avait pas réduit la vue à une playlist).
// Met uniquement à jour la zone « air », les reflets « en cours » (lignes, rail,
// en-tête de playlist) et le bouton de session. Retombe sur un rendu complet si
// la structure attendue n'est pas là.
function _reflectPlaybackUi() {
  const panel = document.getElementById('vtt-music-panel');
  if (!panel || panel.dataset.open !== '1') return;
  const air = panel.querySelector('.air');
  if (!air) { _renderMusicPanel(); return; }   // structure inattendue → rendu complet

  const mj = STATE.isAdmin;
  const ms = _mix();
  const playing = !!(ms.playing && ms.currentSoundId);
  const curSound = playing ? _sounds.find(s => s.id === ms.currentSoundId) : null;
  const live = (playing && !ms.paused) || ms.ambienceSoundId;

  // 1) Zone « air » (en cours + contrôles + prog + ambiance + faders).
  air.outerHTML = _renderAir(curSound, ms, mj);
  _bindMusicFaders();
  _updateMusicProg();

  // 2) En-tête : pastille « Diffusé » + reflet du bouton de la barre de session.
  const hd = panel.querySelector('.vtt-ms-hd');
  if (hd) {
    const existing = hd.querySelector('.pill.live');
    if (live && !existing) hd.querySelector('h2')?.insertAdjacentHTML('afterend', '<span class="pill live"><i></i>En direct</span>');
    else if (!live && existing) existing.remove();
    const hideTitleBtn = hd.querySelector('[data-vtt-fn="_vttMusicToggleHideTitle"]');
    if (hideTitleBtn) {
      hideTitleBtn.classList.toggle('on', !!ms.hideTitle);
      hideTitleBtn.innerHTML = _mi(ms.hideTitle ? 'eyeoff' : 'eye');
      hideTitleBtn.dataset.tip = ms.hideTitle ? 'Réafficher les titres' : 'Masquer tous les titres';
    }
  }
  _refreshMusicDockTrigger(ms);

  // 3) Lignes de pistes : classes cur/isamb + icône lecture/pause (pas de rebuild).
  panel.querySelectorAll('.t[data-sound-id]').forEach(row => {
    const id = row.dataset.soundId;
    const inPlaylist = row.dataset.plctx || null;
    const isCurrent = ms.playing && ms.currentSoundId === id &&
      (inPlaylist ? ms.currentPlaylistId === inPlaylist : true);
    row.classList.toggle('cur', !!isCurrent);
    const isAmb = ms.ambienceSoundId === id;
    row.classList.toggle('isamb', isAmb);
    const ambBtn = row.querySelector('.ib.amb');
    if (ambBtn) {
      ambBtn.classList.toggle('on', isAmb);
      ambBtn.dataset.tip = isAmb ? 'Couper l’ambiance' : 'En ambiance (par-dessus)';
      ambBtn.setAttribute('aria-label', ambBtn.dataset.tip);
    }
    const ph = row.querySelector('.n .ph');
    if (ph) ph.innerHTML = _mi(isCurrent && !ms.paused ? 'pause' : 'play');
  });

  // 4) Rail : onde « en cours » sur la playlist active.
  panel.querySelectorAll('.pl[data-pl-id]').forEach(row => {
    const on = ms.playing && ms.currentPlaylistId === row.dataset.plId && !ms.paused;
    const wave = row.querySelector(':scope > .wave');
    if (on && !wave) row.querySelector(':scope > .ct')?.insertAdjacentHTML('beforebegin', _MS_WAVE);
    else if (!on && wave) wave.remove();
  });

  // 5) En-tête de la playlist ouverte (bouton Lire/Pause/aléatoire).
  if (!_musicSearch) {
    const p = _playlists.find(x => x.id === _musicSel);
    if (p) { const sh = panel.querySelector('.sec-hd'); if (sh) sh.innerHTML = _playlistSecHd(p, ms); }
  }
}

// Bascule automatique en disposition compacte selon la largeur disponible.
let _musicResizeBound = false;
function _applyMusicCompact() {
  const panel = document.getElementById('vtt-music-panel'); if (!panel) return;
  panel.classList.toggle('compact', STATE.isAdmin && window.innerWidth < 660);
  if (!_musicResizeBound) {
    _musicResizeBound = true;
    let raf = 0;
    window.addEventListener('resize', () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const p = document.getElementById('vtt-music-panel');
        if (p && p.dataset.open === '1') p.classList.toggle('compact', STATE.isAdmin && window.innerWidth < 660);
      });
    });
  }
}

function _setMusicSel(sel) { _musicSel = sel; _musicSearch = ''; _renderMusicPanel(); }

function _trackTiming() {
  const ms = _musicState;
  const live = _audioEl?.dataset.soundId === ms.currentSoundId ? _audioEl : null;
  const duration = live?.duration || _durCache.get(ms.currentSoundId) || _sounds.find(s => s.id === ms.currentSoundId)?.duration;
  const d = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const c = ms.paused && Number.isFinite(ms.pauseSeconds) ? ms.pauseSeconds : live?.currentTime || 0;
  return { c, d };
}

function _updateMusicProg() {
  if (document.hidden || document.getElementById('vtt-music-panel')?.dataset.open !== '1') return;
  const fill = document.getElementById('vtt-music-prog-fill');
  const time = document.getElementById('vtt-music-prog-time');
  const bar = fill?.closest('.vtt-music-prog-bar');
  if (!bar) return;
  const { c, d } = _trackTiming();
  fill.style.width = d ? `${Math.min(100, (c/d)*100)}%` : '0%';
  time.textContent = `${_fmtTime(c)} / ${d ? _fmtTime(d) : '—'}`;
  if (STATE.isAdmin) {
    bar.setAttribute('aria-valuemax', String(Math.floor(d)));
    bar.setAttribute('aria-valuenow', String(Math.floor(Math.min(c, d))));
    bar.setAttribute('aria-valuetext', time.textContent);
    bar.setAttribute('aria-disabled', String(!d));
  }
}

function _fmtTime(s) {
  if (!isFinite(s)) return '0:00';
  const m = Math.floor(s/60), sec = Math.floor(s%60);
  return `${m}:${String(sec).padStart(2,'0')}`;
}

// Durée d'une piste : champ Firestore `duration`, sinon cache client (rempli
// GRATUITEMENT quand le son est joué, cf. loadedmetadata de _audioEl), sinon « — ».
// NB : pas de sondage de fond de toute la bibliothèque — charger les métadonnées
// de tous les sons saturait le réseau/pipeline média et faisait tout ramer tant
// que ce n'était pas fini.
const _durCache = new Map();   // soundId → secondes
function _msDur(s) {
  const d = (s && s.duration > 0) ? s.duration : _durCache.get(s?.id);
  return d > 0 ? _fmtTime(d) : '—';
}

// Anti-« clic-lecture » après un glisser-déposer (le clic de fin de drag doit
// être ignoré). Posé par Sortable onStart, relâché peu après onEnd.
let _musicDragActive = false;
let _musicDropPlaylist = null;
const _musicPointerEvents = ['pointermove', 'touchmove'];
let _musicDraggedSoundId = null;
let _musicTrackDropMarker = null;

function _clearMusicTrackDropMarker() {
  _musicTrackDropMarker?.element?.classList.remove('drop-before', 'drop-after');
  _musicTrackDropMarker = null;
}

function _markMusicTrackDrop(element, after) {
  if (_musicTrackDropMarker?.element === element && _musicTrackDropMarker.after === after) return;
  _clearMusicTrackDropMarker();
  if (!element?.matches?.('.t[data-sound-id]')) return;
  element.classList.add(after ? 'drop-after' : 'drop-before');
  _musicTrackDropMarker = { element, after };
}

function _stopMusicDropTracking() {
  _musicPointerEvents.forEach(name => window.removeEventListener(name, _updateMusicPlaylistDropTarget, true));
  _musicDropPlaylist?.classList.remove('drop');
  _musicDropPlaylist = null;
  _musicDraggedSoundId = null;
  _clearMusicTrackDropMarker();
}

function _musicPlaylistUnderPointer(event) {
  const point = event?.changedTouches?.[0] || event?.touches?.[0] || event;
  if (!Number.isFinite(point?.clientX) || !Number.isFinite(point?.clientY)) return null;
  return document.elementFromPoint(point.clientX, point.clientY)?.closest('.vtt-music-panel .pl[data-drop]') || null;
}

function _updateMusicPlaylistDropTarget(event) {
  if (!_musicDraggedSoundId) return;
  const next = _musicPlaylistUnderPointer(event);
  if (next === _musicDropPlaylist) return;
  _musicDropPlaylist?.classList.remove('drop');
  _musicDropPlaylist = next;
  next?.classList.add('drop');
}

function _finishMusicDrag() {
  _stopMusicDropTracking();
  setTimeout(() => { _musicDragActive = false; }, 60);
}

async function _addMusicSoundToPlaylist(playlistId, soundId) {
  const pl = _playlists.find(p => p.id === playlistId);
  if (!pl || !soundId) return;
  if ((pl.soundIds || []).includes(soundId)) {
    showNotif('Déjà dans cette playlist.', 'info');
    return;
  }
  const previous = [...(pl.soundIds || [])];
  pl.soundIds = [...previous, soundId];
  await updateDoc(_playlistRef(playlistId), { soundIds: pl.soundIds }).catch(error => {
    pl.soundIds = previous;
    _renderMusicPanel();
    console.error('[vtt music] classement du titre:', error);
    showNotif('Impossible de ranger ce titre.', 'error');
  });
}

function _vttMusicSelectRail(sel) { _setMusicSel(sel); }

// Rail gauche : Tous / Non classés / séparateur / playlists.
function _renderRail() {
  const used = new Set(_playlists.flatMap(p => p.soundIds || []));
  const poolCount = _sounds.filter(s => !used.has(s.id)).length;
  const railRow = (sel, name, color, count, icon, plId) => {
    const playing = plId && _musicState.playing && _musicState.currentPlaylistId === plId && !_musicState.paused;
    return `<div class="pl${_musicSel === sel ? ' sel' : ''}" data-vtt-fn="_vttMusicSelectRail" role="button" data-vtt-args="${sel}"${plId ? ` data-drop="${plId}" data-pl-id="${plId}"` : ''} tabindex="0">
      ${plId ? `<span class="pl-grip" title="Déplacer la catégorie" aria-label="Déplacer la catégorie">${_mi('grip')}</span>` : ''}
      ${icon ? _mi(icon) : `<span class="dot" style="background:${color || '#6366f1'}"></span>`}
      <span class="nm">${_esc(name)}</span>${playing ? _MS_WAVE : ''}<span class="ct">${count}</span>
      ${plId ? `<span class="pl-acts">
        <button type="button" class="ib sm" data-vtt-fn="_vttPlayPlaylist" data-vtt-args="${plId}|false" data-tip="Lire">${_mi('play')}</button>
        <button type="button" class="ib sm" data-vtt-fn="_vttPlayPlaylist" data-vtt-args="${plId}|true" data-tip="Aléatoire">${_mi('shuffle')}</button>
        <button type="button" class="ib sm" data-vtt-fn="_vttPlaylistCtxMenu" data-vtt-args="$event|${plId}" data-tip="Options" aria-haspopup="menu">${_mi('more')}</button>
      </span>` : ''}
    </div>`;
  };
  return `<aside class="rail">
    <div class="rail-hd">Bibliothèque</div>
    <div class="pls" id="vtt-music-rail">
      ${railRow('all', 'Tous les sons', null, _sounds.length, 'note', null)}
      ${railRow('pool', 'Non classés', null, poolCount, 'inbox', null)}
      <div class="pl-sep"></div>
      ${_playlists.map(p => railRow(p.id, p.name, p.color, (p.soundIds || []).length, null, p.id)).join('')}
    </div>
    <button type="button" class="rail-add" aria-label="Nouvelle playlist" data-vtt-fn="_vttCreatePlaylist">${_mi('plus')}Nouvelle playlist</button>
  </aside>`;
}

// Colonne droite : recherche + Ajouter + en-tête de sélection + liste de pistes.
function _renderTracks(resultsOnly = false) {
  const mj = STATE.isAdmin;
  const q = _norm((_musicSearch || '').trim());
  const snd = id => _sounds.find(s => s.id === id);
  const poolSounds = () => { const used = new Set(_playlists.flatMap(p => p.soundIds || [])); return _sounds.filter(s => !used.has(s.id)); };

  let head = '', body = '', listAttr = '';
  if (!_sounds.length && !_playlists.length) {
    head = `<div class="sec-hd"><h3>Bibliothèque</h3></div>`;
    body = `<div class="empty">${_musicCatalogLoading ? 'Chargement des sons…' : 'Aucun son — ajoutez une URL ou importez depuis GitHub.'}</div>`;
  } else if (q) {
    head = `<div class="sec-hd"><h3>Résultats</h3></div>`;
    const match = s => s && _norm(s.name).includes(q);
    const groups = [
      ..._playlists.map(p => ({ t: p.name, c: p.color || '#6366f1', ctx: p.id, items: (_norm(p.name).includes(q) ? (p.soundIds || []) : (p.soundIds || []).filter(id => match(snd(id)))).map(snd).filter(Boolean) })),
      { t: 'Non classés', c: 'var(--text-dim)', ctx: 'pool', items: poolSounds().filter(match) },
    ].filter(g => g.items.length);
    body = groups.length
      ? groups.map(g => `<div class="grp"><span class="dot" style="background:${g.c}"></span>${_esc(g.t)}</div>` + g.items.map((s, i) => _trackRow(s, g.ctx, i, mj)).join('')).join('')
      : `<div class="empty">Aucun son ne correspond à « ${_esc(_musicSearch)} ».</div>`;
  } else if (_musicSel === 'all') {
    head = `<div class="sec-hd"><h3>Tous les sons</h3><span class="pill">${_sounds.length}</span></div>`;
    body = _sounds.length ? _sounds.map((s, i) => _trackRow(s, 'all', i, mj)).join('') : `<div class="empty">Aucun son.</div>`;
  } else if (_musicSel === 'pool') {
    const ps = poolSounds();
    head = `<div class="sec-hd"><h3>Non classés</h3><span class="pill">${ps.length}</span></div>`;
    body = ps.length ? ps.map((s, i) => _trackRow(s, 'pool', i, mj)).join('') : `<div class="empty">Tous les sons sont rangés.</div>`;
  } else {
    const p = _playlists.find(x => x.id === _musicSel);
    if (!p) { _musicSel = 'all'; return _renderTracks(resultsOnly); }
    head = `<div class="sec-hd">${_playlistSecHd(p, _musicState)}</div>`;
    const sounds = (p.soundIds || []).map(snd).filter(Boolean);
    body = sounds.length ? sounds.map((s, i) => _trackRow(s, p.id, i, mj)).join('') : `<div class="empty">Glissez des sons ici depuis « Tous les sons ».</div>`;
    listAttr = ` data-pl-id="${p.id}"`;
  }

  const results = `${head}<div class="list" id="vtt-music-list"${listAttr}>${body}</div>`;
  if (resultsOnly) return results;
  const tools = `<div class="tr-hd">
    <label class="search">${_mi('search')}<input id="vtt-music-search" type="search" placeholder="Rechercher un son, une playlist…" value="${_esc(_musicSearch || '')}" autocomplete="off"><kbd>/</kbd></label>
    ${mj ? `<button type="button" class="btn" data-vtt-fn="_vttMusicAddMenu" data-vtt-args="$event" aria-haspopup="menu">${_mi('plus')}Ajouter</button>` : ''}
  </div>`;
  return `<div class="tracks">${tools}${results}</div>`;
}

// Ligne de piste. ctx : 'all' | 'pool' | <playlistId>. Clic = lecture.
function _trackRow(s, ctx, i, mj) {
  const ms = _mix();
  const inPlaylist = (ctx !== 'all' && ctx !== 'pool') ? ctx : null;
  const isCurrent = ms.playing && ms.currentSoundId === s.id &&
    (inPlaylist ? ms.currentPlaylistId === inPlaylist : (ctx === 'all' || !ms.currentPlaylistId));
  const paused = !!ms.paused;
  const isAmb = ms.ambienceSoundId === s.id;
  const titleHidden = s.hideTitle === true;
  const previewing = _previewEl && _previewEl.dataset.soundId === s.id;
  return `<div class="t${isCurrent ? ' cur' : ''}${isAmb ? ' isamb' : ''}" role="button" tabindex="0" data-sound-id="${s.id}"${inPlaylist ? ` data-plctx="${inPlaylist}"` : ''} title="${_esc(s.name)}">
    ${mj ? `<span class="t-grip" title="Déplacer le titre" aria-label="Déplacer le titre">${_mi('grip')}</span>` : ''}
    <span class="n"><span class="num">${i + 1}</span><span class="ph">${_mi(isCurrent && !paused ? 'pause' : 'play')}</span>${_MS_WAVE}</span>
    <span class="nm"><span>${_esc(s.name)}</span>${mj && titleHidden ? _mi('eyeoff') : ''}</span>
    ${mj ? `<span class="qa">
      <button type="button" class="ib sm" data-vtt-fn="_vttPlayOneShot" data-vtt-args="${s.id}" data-tip="Jouer une fois par-dessus">${_mi('bolt')}</button>
      <button type="button" class="ib sm" data-vtt-fn="_vttPlaySound" data-vtt-args="${s.id}|true" data-tip="Jouer en boucle">${_mi('loop')}</button>
      <button type="button" class="ib sm amb${isAmb ? ' on' : ''}" data-vtt-fn="_vttPlayAmbience" data-vtt-args="${s.id}" data-tip="${isAmb ? "Couper l'ambiance" : 'En ambiance (par-dessus)'}">${_mi('fog')}</button>
      <button type="button" class="ib sm prev${previewing ? ' on' : ''}" data-vtt-fn="_vttPreview" data-vtt-args="${s.id}|$this" data-tip="Pré-écoute (vous seul)">${_mi('phones')}</button>
      <button type="button" class="ib sm" data-vtt-fn="_vttSoundCtxMenu" data-vtt-args="$event|${s.id}${inPlaylist ? '|' + inPlaylist : ''}" data-tip="Plus" aria-haspopup="menu">${_mi('more')}</button>
    </span>` : ''}
    <span class="dur">${_msDur(s)}</span>
  </div>`;
}

// ── Initialisation Sortable ────────────────────────────────────────
function _initMusicSortable() {
  _musicSortables.forEach(s => s.destroy()); _musicSortables = [];
  _stopMusicDropTracking();
  // Le fallback de Sortable laisse la molette disponible pendant le déplacement.
  const dragOpts = {
    fallbackOnBody: true, fallbackClass: 'vtt-ms-drag',
    animation: 100, easing: 'cubic-bezier(.22,.61,.36,1)',
    fallbackTolerance: 4, delay: 100, delayOnTouchOnly: true, touchStartThreshold: 4,
    scrollSensitivity: 48, scrollSpeed: 12, bubbleScroll: false,
  };

  // Rail : une seule instance pour réordonner les catégories.
  const rail = document.getElementById('vtt-music-rail');
  if (rail) {
    _musicSortables.push(makeSortable(rail, {
      ...dragOpts, ghostClass: 'vtt-sort-ghost', chosenClass: 'vtt-sort-chosen',
      draggable: '.pl[data-pl-id]', handle: '.pl-grip', filter: '.ib,.pl-acts',
      scroll: rail, direction: () => rail.closest('.vtt-music-panel')?.classList.contains('compact') ? 'horizontal' : 'vertical',
      swapThreshold: 0.62,
      onStart: () => { _musicDragActive = true; },
      onEnd: async evt => {
        _finishMusicDrag();
        if (evt.oldDraggableIndex === evt.newDraggableIndex) return;
        const ids = [...rail.children]
          .filter(el => el.matches?.('.pl[data-pl-id]'))
          .map(el => el.dataset.plId).filter(Boolean);
        const previous = [..._playlists];
        const byId = new Map(previous.map(p => [p.id, p]));
        _playlists = ids.map((id, order) => ({ ...byId.get(id), order })).filter(p => p.id);
        const batch = writeBatch(db);
        ids.forEach((id, order) => batch.update(_playlistRef(id), { order }));
        await batch.commit().catch(error => {
          _playlists = previous;
          _renderMusicPanel();
          console.error('[vtt music] ordre des catégories:', error);
          showNotif("Impossible d'enregistrer l'ordre des catégories.", 'error');
        });
      },
    }));
  }

  // Liste de pistes : seconde et dernière instance. Elle réordonne une playlist
  // ouverte ; le dépôt sur une autre catégorie est géré sous le pointeur.
  const list = document.getElementById('vtt-music-list');
  const plId = list?.dataset.plId || null;
  if (list) {
    _musicSortables.push(makeSortable(list, {
      ...dragOpts, animation: 70, ghostClass: 'vtt-sort-ghost', chosenClass: 'vtt-sort-chosen',
      sort: !!plId, scroll: list,
      draggable: '.t[data-sound-id]', handle: '.t-grip', filter: '.ib,.btn,.qa,.grp,.empty,.sec-hd',
      direction: 'vertical', swapThreshold: 1,
      onStart: evt => {
        _musicDragActive = true;
        _musicDraggedSoundId = evt.item?.dataset?.soundId || null;
        _musicPointerEvents.forEach(name => window.addEventListener(name, _updateMusicPlaylistDropTarget, { capture: true, passive: true }));
      },
      onMove: (evt, originalEvent) => {
        const related = evt.related;
        if (!plId || !related?.matches?.('.t[data-sound-id]') || related === evt.dragged) {
          _clearMusicTrackDropMarker();
          return;
        }
        const pointer = originalEvent?.touches?.[0] || originalEvent?.changedTouches?.[0] || originalEvent;
        const y = Number(pointer?.clientY);
        const rect = evt.relatedRect;
        if (!Number.isFinite(y) || !rect) return;
        const after = y >= rect.top + rect.height / 2;
        _markMusicTrackDrop(related, after);
        // Sortable suit exactement le repère affiché, sans zone de permutation
        // approximative dépendant de la vitesse du pointeur.
        return after ? 1 : -1;
      },
      onEnd: async evt => {
        const marker = _musicTrackDropMarker
          ? { soundId:_musicTrackDropMarker.element?.dataset?.soundId, after:_musicTrackDropMarker.after }
          : null;
        // Évalue la catégorie au relâchement, même si la molette a déplacé le
        // rail sans aucun mouvement intermédiaire de souris.
        const event = evt.originalEvent;
        const cancelled = event?.type?.endsWith('cancel');
        const targetPlaylistId = !cancelled && _musicPlaylistUnderPointer(event)?.dataset.drop;
        _finishMusicDrag();
        if (cancelled) return;
        const soundId = evt.item?.dataset?.soundId;
        if (targetPlaylistId && targetPlaylistId !== plId) {
          await _addMusicSoundToPlaylist(targetPlaylistId, soundId);
          return;
        }
        if (!plId) return;
        const pl = _playlists.find(p => p.id === plId); if (!pl) return;
        const previous = [...(pl.soundIds || [])];
        let ids;
        if (marker?.soundId && marker.soundId !== soundId) {
          ids = previous.filter(id => id !== soundId);
          const relatedIndex = ids.indexOf(marker.soundId);
          ids.splice(Math.max(0, relatedIndex + (marker.after ? 1 : 0)), 0, soundId);
        } else {
          if (evt.oldDraggableIndex === evt.newDraggableIndex) return;
          ids = [...list.querySelectorAll('.t[data-sound-id]')].map(e => e.dataset.soundId).filter(Boolean);
        }
        if (ids.length === previous.length && ids.every((id, index) => id === previous[index])) return;
        pl.soundIds = ids;
        await updateDoc(_playlistRef(plId), { soundIds: ids }).catch(error => {
          pl.soundIds = previous;
          _renderMusicPanel();
          console.error('[vtt music] ordre des titres:', error);
          showNotif("Impossible d'enregistrer l'ordre des titres.", 'error');
        });
      },
    }));
  }
}

// Zone Diffusion : canal Musique + canal Ambiance + table de mixage (faders).
function _renderAir(curSound, ms, mj) {
  const pl = ms.currentPlaylistId ? _playlists.find(p => p.id === ms.currentPlaylistId) : null;
  const hiddenForSound = typeof ms.currentTitleHidden === 'boolean' ? ms.currentTitleHidden : curSound?.hideTitle === true;
  const hidden = !!ms.hideTitle || hiddenForSound;
  const paused = !!ms.paused;

  // ── Canal Musique ──
  let title;
  if (!curSound) title = `<div class="np-title idle"><b>${ms.playing && ms.currentSoundId ? (paused ? 'Piste en pause' : 'Piste indisponible') : 'Aucune piste'}</b></div>`;
  else if (!mj && hidden) title = `<div class="np-title">${_MS_WAVE}<b>Titre masqué</b></div>`;
  else title = `<div class="np-title">${_MS_WAVE}<b>${_esc(curSound.name)}</b>${mj && hidden ? `<span class="masked">${_mi('eyeoff')}Masqué</span>` : ''}</div>`;

  const src = (curSound && mj)
    ? `<div class="np-src">${pl
        ? `<span class="dot" style="background:${pl.color || '#6366f1'}"></span>${_esc(pl.name)} <em>· ${(ms.playlistIndex || 0) + 1}/${(pl.soundIds || []).length}${ms.shuffle ? ' · aléatoire' : ''}</em>`
        : `<em>Piste seule${ms.loop ? ' · en boucle' : ''}</em>`}</div>`
    : '';

  const prog = curSound ? `<div class="prog">
      <div class="vtt-music-prog-bar prog-bar"${mj ? ' role="slider" tabindex="0" aria-label="Position de lecture" aria-valuemin="0" data-vtt-fn="_vttSeek" data-vtt-args="$event|$this"' : ' style="cursor:default"'}><div><b class="vtt-music-prog-fill" id="vtt-music-prog-fill" style="width:0%"></b></div></div>
      <time class="vtt-music-prog-time" id="vtt-music-prog-time">0:00 / 0:00</time>
    </div>` : '';

  // L'arrêt reste accessible pendant le chargement ou si le son est absent.
  const ctrls = (mj && ms.playing && ms.currentSoundId) ? `<div class="ctrls">
      ${pl ? `<button type="button" class="ib" data-vtt-fn="_vttMusicPrev" data-tip="Précédent · ←">${_mi('prev')}</button>` : ''}
      <button type="button" class="play" data-vtt-fn="_vttToggleMusicPause" aria-label="${paused ? 'Reprendre' : 'Pause'}">${_mi(paused ? 'play' : 'pause')}</button>
      ${pl ? `<button type="button" class="ib" data-vtt-fn="_vttMusicNext" data-tip="Suivant · →">${_mi('next')}</button>` : ''}
      <span class="sep"></span>
      ${pl
        ? `<button type="button" class="ib${ms.shuffle ? ' on' : ''}" data-vtt-fn="_vttPlayPlaylist" data-vtt-args="${pl.id}|true" data-tip="Aléatoire">${_mi('shuffle')}</button>`
        : `<button type="button" class="ib${ms.loop ? ' on' : ''}" data-vtt-fn="_vttToggleLoop" data-tip="Boucle">${_mi('loop')}</button>`}
      ${curSound ? `<button type="button" class="ib${hiddenForSound ? ' on' : ''}" data-vtt-fn="_vttMusicToggleSoundTitle" data-vtt-args="${curSound.id}" data-tip="${hiddenForSound ? 'Afficher le titre aux joueurs' : 'Masquer le titre aux joueurs'}">${_mi(hiddenForSound ? 'eyeoff' : 'eye')}</button>` : ''}
      <button type="button" class="ib" data-vtt-fn="_vttStopMusic" data-tip="Arrêter" aria-label="Arrêter la musique">${_mi('stop')}</button>
    </div>` : '';

  const trackVol = ms.playing && ms.currentSoundId ? _renderTrackVolume(ms.currentSoundId, 'music', 'Piste') : '';
  const music = `<div class="vtt-ms-channel music${paused ? ' paused' : ''}">
    <div class="vtt-ms-caption"><span>${paused ? 'En pause' : 'Musique'}</span>${src}</div>
    ${title}${prog}${ctrls}
  </div>`;
  const ambId = ms.ambienceSoundId || null;
  const ambSound = ambId ? _sounds.find(s => s.id === ambId) : null;
  const ambName = ambId ? (mj && ambSound ? _esc(ambSound.name) : 'En boucle') : 'Aucune';
  const amb = `<div class="vtt-ms-channel amb">
    ${mj && VS.activePage && !db.training ? `<button type="button" class="vtt-atmo-link" data-vtt-fn="_vttAtmosphere" title="Ambiance et météo de la scène">${ms.sceneAmbience?'Scène':'Ambiance'} ↗</button>` : '<span>Ambiance</span>'}
    <div class="amb-row${ambId ? '' : ' idle'}">${ambId ? _MS_WAVE : ''}<b>${ambName}</b></div>
    ${mj && ambId ? `<button type="button" class="ib sm" data-vtt-fn="_vttStopAmbience" aria-label="Couper l’ambiance" data-tip="Couper l’ambiance">${_mi('stop')}</button>` : ''}
  </div>`;
  const master = (id, channel, label) => `<label class="vtt-ms-master ${channel}">
    <span>${label}</span>
    <input type="range" id="${id}" min="0" max="100" step="1" data-vtt-volume-channel="${channel}" aria-label="Volume général : ${label}">
    <output id="${id}-out" aria-hidden="true"></output>
  </label>`;
  const mix = `<section class="vtt-ms-mixer" aria-label="Mes volumes">
    <strong>${_mi('phones')} Mon écoute</strong>
    <div>${master('vtt-music-vol', 'music', 'Musique')}${trackVol}</div>
    <div>${master('vtt-music-amb-vol', 'ambience', 'Ambiance')}${ambId ? _renderTrackVolume(ambId, 'ambience', 'Piste') : ''}</div>
  </section>`;
  return `<div class="air"><div class="air-chs">${music}${amb}</div>${mix}</div>`;
}

// ── Seek sur clic barre de progression (MJ) ────────────────────────
// Seul le MJ change la position commune. Pendant une pause, la nouvelle
// position reste figée jusqu'à la reprise, quel que soit le mode de lecture.
async function _vttSeek(e, bar) {
  if (!STATE.isAdmin || !_musicState.playing) return;
  const { c, d } = _trackTiming();
  if (!d) return;
  const rect = bar.getBoundingClientRect();
  const raw = e.key ? ({ Home:0, End:d, ArrowLeft:c-5, ArrowDown:c-5,
    ArrowRight:c+5, ArrowUp:c+5 }[e.key]) : d * (e.clientX - rect.left) / rect.width;
  if (!Number.isFinite(raw)) return;
  const target = Math.max(0, Math.min(d - 0.05, raw));
  const seekVersion = (_musicState.seekVersion || 0) + 1;
  await _setMusicState(_musicState.paused
    ? { pauseSeconds:target, seekVersion }
    : { startedAt:Timestamp.fromMillis(Date.now() - Math.round(target * 1000)), seekVersion });
  if (e.key) document.querySelector('#vtt-music-panel [role="slider"].prog-bar')?.focus({ preventScroll:true });
}

// ── Lecture / contrôles ─────────────────────────────────────────────
async function _vttPlaySound(soundId, loop) {
  const ms = _musicState;
  const sound = _sounds.find(s => s.id === soundId);
  // Toggle si même son sans playlist
  if (ms.playing && ms.currentSoundId===soundId && !ms.currentPlaylistId && !!ms.loop===!!loop)
    return _vttStopMusic();
  await _setMusicState({ playing:true, paused:false, currentSoundId:soundId,
    currentPlaylistId:null, loop:!!loop, shuffle:false,
    currentTitleHidden:sound?.hideTitle === true,
    startedAt:serverTimestamp() });
}

async function _vttPlayPlaylist(playlistId, shuffle, startId = null) {
  const pl = _playlists.find(p => p.id === playlistId);
  if (!pl?.soundIds?.length) return;
  const ms = _musicState;
  const active = ms.playing && ms.currentPlaylistId === playlistId;
  // Le bouton lecture pilote la pause ; le bouton aléatoire change seulement la suite.
  if (active && !startId) {
    if (!shuffle) return _vttToggleMusicPause();
    const order = playlistOrder(pl.soundIds, { shuffle:!ms.shuffle, currentId:ms.currentSoundId, slot:ms.playlistIndex });
    return _setMusicState({ shuffle:!ms.shuffle, shuffleOrder:order });
  }
  const random = startId ? !!(active && ms.shuffle) : !!shuffle;
  const order = playlistOrder(pl.soundIds, { shuffle:random });
  const index = startId ? order.indexOf(pl.soundIds.indexOf(startId)) : order.findIndex(i => _sounds.some(s => s.id === pl.soundIds[i]));
  const sound = _sounds.find(s => s.id === pl.soundIds[order[index]]);
  if (!sound) return showNotif('Cette playlist ne contient aucun son disponible.', 'info');
  await _setMusicState({ playing:true, paused:false,
    currentSoundId:sound.id, currentPlaylistId:playlistId,
    loop:false, shuffle:random, shuffleOrder:order, playlistIndex:index,
    currentTitleHidden:sound.hideTitle === true, startedAt:serverTimestamp() });
}

function _stepMusicPlaylist(step) {
  const ms = _musicState;
  const pl = _playlists.find(p => p.id === ms.currentPlaylistId);
  if (!pl) return;
  const next = playlistStep(pl.soundIds || [], ms, step, new Set(_sounds.map(s => s.id)));
  if (!next) return _vttStopMusic();
  const sound = _sounds.find(s => s.id === next.currentSoundId);
  return _setMusicState({ ...next, paused:false, currentTitleHidden:sound?.hideTitle === true, startedAt:serverTimestamp() });
}

function _vttMusicNext() { return _stepMusicPlaylist(1); }
function _vttMusicPrev() { return _stepMusicPlaylist(-1); }

// Bascule la boucle du son courant (mode single uniquement — appliquée en direct
// via _syncMusicPlayback sans redémarrer la piste).
async function _vttToggleLoop() {
  const ms = _musicState;
  if (!ms.currentSoundId || ms.currentPlaylistId) return;
  await _setMusicState({ loop: !ms.loop });
}

async function _vttToggleMusicPause() {
  if (!_musicState.currentSoundId) return;
  const paused = !_musicState.paused;
  const current = _audioEl?.dataset.soundId === _musicState.currentSoundId ? _audioEl : null;
  const position = paused ? current?.currentTime : (_musicState.pauseSeconds ?? current?.currentTime);
  // Le temps passé en pause ne doit pas compter comme du temps de lecture.
  if (!Number.isFinite(position)) return _setMusicState({ paused, pauseSeconds:null });
  return _setMusicState(paused
    ? { paused, pauseSeconds:position }
    : { paused, pauseSeconds:null, startedAt:Timestamp.fromMillis(Date.now() - Math.round(position * 1000)) });
}

async function _vttStopMusic() {
  // Pas de _killAudio() ici : l'arrêt passe par l'état → _syncMusicPlayback applique
  // un fondu de sortie (identique pour le MJ et les joueurs).
  await _setMusicState({ playing:false, paused:false, currentSoundId:null, currentPlaylistId:null });
}

// MJ : lance/arrête un son sur le canal Ambiance (boucle, en plus de la musique).
// Re-cliquer sur le son d'ambiance courant l'arrête.
async function _vttPlayAmbience(soundId) {
  if (!STATE.isAdmin) return;
  const mix = _mix();
  const next = mix.ambienceSoundId === soundId ? null : soundId;
  if (mix.sceneAmbience) return saveAtmosphere(VS.activePage,{ambienceSoundId:next});
  await _setMusicState({ ambienceSoundId: next });
}

// MJ : diffuse un effet ponctuel sans toucher à la musique ni à l'ambiance.
// Chaque clic porte un identifiant unique : deux déclenchements rapprochés du
// même fichier restent deux lectures distinctes sur tous les clients.
function _vttPlayOneShot(soundId) {
  if (!STATE.isAdmin || !soundId) return Promise.resolve();
  const requestId = randomId();
  const oneShot = { soundId, requestId, requestedAt: Date.now() };

  // Lecture locale immédiate, avant le retour réseau. Le marqueur empêche
  // l'écho du snapshot Firestore de la rejouer une seconde fois chez le MJ.
  _oneShotStateSeen = true;
  _lastOneShotRequestId = requestId;
  void _playOneShotById(soundId);
  return _setMusicState({ oneShot });
}
async function _vttStopAmbience() {
  if (!STATE.isAdmin) return;
  if (_mix().sceneAmbience) return saveAtmosphere(VS.activePage,{ambienceSoundId:null});
  await _setMusicState({ ambienceSoundId: null });
}

// MJ : masque / affiche tous les titres côté joueurs.
async function _vttMusicToggleHideTitle() {
  if (!STATE.isAdmin) return;
  await _setMusicState({ hideTitle: !_musicState.hideTitle });
}

// MJ : masque / affiche uniquement le titre de la piste choisie côté joueurs.
// L'UI et l'état partagé sont optimistes : la latence du document catalogue ne
// doit jamais bloquer le bouton ni retarder son reflet dans le lecteur.
function _vttMusicToggleSoundTitle(soundId) {
  if (!STATE.isAdmin) return;
  const sound = _sounds.find(s => s.id === soundId);
  if (!sound) return;
  const previous = sound.hideTitle === true;
  const hideTitle = sound.hideTitle !== true;
  sound.hideTitle = hideTitle;
  if (_musicState.currentSoundId === soundId) _setMusicState({ currentTitleHidden: hideTitle });
  else if (document.getElementById('vtt-music-panel')?.dataset.open === '1') _renderMusicPanel();
  showNotif(hideTitle ? 'Titre masqué aux joueurs' : 'Titre affiché aux joueurs', 'success');

  _writeSound('update', soundId, { hideTitle }).catch(error => {
    // Échec rare : remettre l'état visible en cohérence avec Firestore.
    if (sound.hideTitle === hideTitle) sound.hideTitle = previous;
    if (_musicState.currentSoundId === soundId && _musicState.currentTitleHidden === hideTitle) {
      _setMusicState({ currentTitleHidden: previous });
    } else if (document.getElementById('vtt-music-panel')?.dataset.open === '1') {
      _renderMusicPanel();
    }
    console.error('[vtt music] title visibility:', error);
    showNotif('Impossible de modifier la visibilité du titre', 'error');
  });
}

function _killAudio() {
  if (_audioEl) {
    _audioEl.pause();
    if (_audioEl._fadeTimer) clearInterval(_audioEl._fadeTimer);
    if (_audioEl._endedHandler)  _audioEl.removeEventListener('ended', _audioEl._endedHandler);
    if (_audioEl._errorHandler)  _audioEl.removeEventListener('error', _audioEl._errorHandler);
    _audioEl.src=''; _audioEl=null;
  }
}

function _killAmbience() {
  if (_ambienceEl) {
    if (_ambienceEl._fadeTimer) clearInterval(_ambienceEl._fadeTimer);
    if (_ambienceEl._errorHandler) _ambienceEl.removeEventListener('error', _ambienceEl._errorHandler);
    _ambienceEl.pause(); _ambienceEl.src=''; _ambienceEl=null;
  }
}

function _disposeOneShot(el) {
  if (!el) return;
  _oneShotEls.delete(el);
  if (el._endedHandler) el.removeEventListener('ended', el._endedHandler);
  if (el._errorHandler) el.removeEventListener('error', el._errorHandler);
  try { el.pause(); el.src = ''; } catch { /* lecteur déjà libéré */ }
}

function _killOneShots() {
  [..._oneShotEls].forEach(_disposeOneShot);
}

async function _playOneShotById(soundId) {
  const sound = _sounds.find(s => s.id === soundId) || await _loadMusicSoundById(soundId);
  if (!sound?.url) return;

  const el = new Audio(sound.url);
  el.dataset.soundId = soundId;
  el.loop = false;
  el.volume = _localAudioVolume('music', soundId);
  el._endedHandler = () => _disposeOneShot(el);
  el._errorHandler = () => {
    console.error('[vtt music] effet ponctuel injouable:', el.error?.code, sound.url);
    if (STATE.isAdmin) showNotif(`🔇 Effet « ${sound.name} » injouable — vérifier l'URL`, 'error');
    _disposeOneShot(el);
  };
  el.addEventListener('ended', el._endedHandler, { once:true });
  el.addEventListener('error', el._errorHandler, { once:true });
  _oneShotEls.add(el);
  el.play().then(_disarmAutoplayWhenReady).catch(err => {
    if (err?.name === 'NotAllowedError') _armAutoplayResume();
    else { console.error('[vtt music] effet play():', err?.name || err); _disposeOneShot(el); }
  });
}

function _syncOneShot(ms) {
  const request = ms?.oneShot;
  const requestId = request?.requestId || null;

  // Le document conserve volontairement le dernier déclenchement. À l'arrivée
  // sur le VTT (ou après un refresh), on le mémorise sans rejouer un vieux son.
  if (!_oneShotStateSeen) {
    _oneShotStateSeen = true;
    _lastOneShotRequestId = requestId;
    return;
  }
  if (!requestId || requestId === _lastOneShotRequestId || !request?.soundId) return;
  _lastOneShotRequestId = requestId;
  void _playOneShotById(request.soundId);
}

function _disarmAutoplayResume() {
  if (_autoplayResumeHandler) {
    _AUTOPLAY_RESUME_EVENTS.forEach(ev => document.removeEventListener(ev, _autoplayResumeHandler, true));
  }
  _autoplayResumeHandler = null;
  _autoplayArmed = false;
}

function _autoplayStillBlocked() {
  const musicBlocked = !!(_audioEl?.paused && _musicState?.playing && !_musicState?.paused);
  const ambienceBlocked = !!(_ambienceEl?.paused && _mix().ambienceSoundId);
  const oneShotBlocked = [..._oneShotEls].some(el => el.paused && !el.ended);
  return musicBlocked || ambienceBlocked || oneShotBlocked;
}

function _disarmAutoplayWhenReady() {
  if (!_autoplayStillBlocked()) _disarmAutoplayResume();
}

// Autoplay bloqué (ex. après un rafraîchissement de page : le navigateur exige
// un geste utilisateur avant de jouer du son). Le premier geste disponible
// relance la piste + l'ambiance. Si le navigateur refuse encore, l'écoute reste
// armée jusqu'à une reprise effective au lieu d'abandonner silencieusement.
function _armAutoplayResume() {
  if (_autoplayArmed) return;
  _autoplayArmed = true;
  _autoplayResumeHandler = () => {
    const attempts = [];
    if (_audioEl && _audioEl.paused && _musicState?.playing && !_musicState?.paused) attempts.push(_audioEl.play());
    if (_ambienceEl && _ambienceEl.paused && _mix().ambienceSoundId) attempts.push(_ambienceEl.play());
    _oneShotEls.forEach(el => { if (el.paused && !el.ended) attempts.push(el.play()); });
    if (!attempts.length) { _disarmAutoplayResume(); return; }
    Promise.all(attempts).then(_disarmAutoplayWhenReady).catch(err => {
      if (err?.name !== 'NotAllowedError') console.debug('[vtt music] reprise différée:', err?.name || err);
    });
  };
  _AUTOPLAY_RESUME_EVENTS.forEach(ev => document.addEventListener(ev, _autoplayResumeHandler, true));
}

// ── Fondus (fade in/out + crossfade) ─────────────────────────────────
const _FADE_MS     = 700;   // musique principale
const _AMB_FADE_MS = 900;   // ambiance (un peu plus douce)

// Rampe linéaire du volume d'un élément audio vers `target` sur `ms`.
function _fade(el, target, ms, onDone) {
  if (!el) { onDone?.(); return; }
  if (el._fadeTimer) { clearInterval(el._fadeTimer); el._fadeTimer = null; }
  const start = el.volume;
  const t0 = performance.now();
  if (ms <= 0 || start === target) { el.volume = Math.max(0, Math.min(1, target)); onDone?.(); return; }
  el._fadeTimer = setInterval(() => {
    const k = Math.min(1, (performance.now() - t0) / ms);
    el.volume = Math.max(0, Math.min(1, start + (target - start) * k));
    if (k >= 1) { clearInterval(el._fadeTimer); el._fadeTimer = null; onDone?.(); }
  }, 40);
}

// Fait disparaître un élément (fade → 0) puis le libère. Détache ses handlers
// pour que sa fin/erreur pendant le fondu ne déclenche pas l'auto-avance.
function _fadeOutAndDispose(el, ms) {
  if (!el) return;
  if (el._endedHandler) el.removeEventListener('ended', el._endedHandler);
  if (el._errorHandler) el.removeEventListener('error', el._errorHandler);
  _fade(el, 0, ms, () => { try { el.pause(); el.src = ''; } catch { /* lecteur déjà arrêté */ } });
}

// Fondu de sortie de la piste principale courante, puis nettoyage.
function _fadeOutCurrent(ms) {
  const el = _audioEl;
  _audioEl = null;
  _fadeOutAndDispose(el, ms);
}

// Applique l'état ambiance (ms.ambienceSoundId) au 2ᵉ canal audio, indépendamment
// de la musique principale (elle peut jouer ou non). En boucle, volume dédié.
export function refreshSceneAmbience(ready = true) {
  _sceneReady = ready;
  if (!ready) return;
  const mix = _mix();
  _refreshMusicDockTrigger(mix);
  _syncAmbience(mix);
  if (document.getElementById('vtt-music-panel')?.dataset.open === '1') _reflectPlaybackUi();
}

function _syncAmbience(ms) {
  // Entre deux instantanés, ne pas intercaler l'ambiance générale (ni
  // interrompre une même boucle au retour sur la table).
  if (!_sceneReady || (!_musicReady && !ms.sceneAmbience)) return;
  const id = ms?.ambienceSoundId || null;
  if (!id) { const el = _ambienceEl; _ambienceEl = null; _fadeOutAndDispose(el, _AMB_FADE_MS); return; }
  // Même ambiance déjà en cours → rien à faire (juste garder le volume à jour).
  if (_ambienceEl && _ambienceEl.dataset.soundId === id && !_ambienceEl.ended) {
    if (!_ambienceEl._fadeTimer) _ambienceEl.volume = _localAudioVolume('ambience', id);
    return;
  }
  const sound = _sounds.find(s => s.id === id);
  if (!sound) {
    if (ms.sceneAmbience && _missingAmbiences.has(id)) { _killAmbience(); return; }
    // Catalogue pas encore ouvert (joueur, ou MJ sans le panneau Musique) : 1 lecture
    // pour le son ciblé au lieu de toute la bibliothèque (≈ 640 docs). Le catalogue
    // complet ne se charge qu'à l'ouverture du panneau.
    const loader = _musicCatalogStarted
      ? _startMusicCatalogListeners().then(() => _sounds.find(s => s.id === id) || null)
      : _loadMusicSoundById(id);
    const adventure = aid(), mount = _musicMount;
    loader.then(found => {
      if (mount !== _musicMount || adventure !== aid() || _mix().ambienceSoundId !== id) return;
      if (found) _syncAmbience(_mix());
      else if (_mix().sceneAmbience) {
        if (_missingAmbiences.has(id)) return;
        if (navigator.onLine) _missingAmbiences.add(id);
        _killAmbience();
        if (STATE.isAdmin) showNotif('Le son associé à cette scène n’est plus disponible.','warning');
      }
    });
    return;
  }
  const old = _ambienceEl;
  const el = new Audio(sound.url);
  el.dataset.soundId = id;
  el.loop = true;
  el.volume = 0;   // fondu d'entrée
  // Handler nommé + stocké sur l'élément : _fadeOutAndDispose / _killAmbience le
  // retirent avant `src=''` pour ne pas déclencher une fausse « injouable » à l'arrêt.
  const onAmbErr = () => {
    console.error('[vtt music] ambiance audio error:', el.error?.code, sound.url);
    if (STATE.isAdmin) showNotif(`🔇 Ambiance « ${sound.name} » injouable — vérifier l'URL`, 'error');
    _killAmbience();
  };
  el._errorHandler = onAmbErr;
  el.addEventListener('error', onAmbErr, { once: true });
  el.addEventListener('playing', () => _fade(el, _localAudioVolume('ambience', id), _AMB_FADE_MS), { once:true });
  el.play().then(_disarmAutoplayWhenReady).catch(err => {
    if (err.name === 'NotAllowedError') _armAutoplayResume();   // reprise auto silencieuse
    else console.error('[vtt music] ambiance play():', err.name, err.message);
  });
  _ambienceEl = el;
  if (old && old !== el) _fadeOutAndDispose(old, _AMB_FADE_MS);   // crossfade
}

// Reset de l'état musique au (re)montage de la VTT (appelé depuis vtt.js).
// `keepAudio` : conserve la lecture en cours à travers un remontage de la table
// (retour sur l'onglet). La musique ne se coupe donc pas : les éléments audio
// survivent, et _syncMusicPlayback les reconnaît (dataset.soundId) sans les
// recréer. On préserve aussi _lastAppliedSeek pour éviter un re-seek parasite.
// Le catalogue/état est quand même réinitialisé → les listeners se ré-abonnent
// proprement, puis la lecture est reconciliée sans redémarrage.
function _resetMusicState(keepAudio = false) {
  _musicMount++;
  _musicReady = _sceneReady = false;
  _sceneSoundsPromise = null;
  _missingAmbiences.clear();
  if (!keepAudio) {
    _disarmAutoplayResume();
    _killAudio();
    _killAmbience();
    _killOneShots();
    _lastAppliedSeek = 0;
  }
  _sounds = []; _playlists = []; _musicState = {};
  _oneShotStateSeen = false; _lastOneShotRequestId = null;
  _musicCatalogStarted = false; _musicCatalogLoading = false; _musicCatalogReady = null;
  _musicSoundLoads.clear();
}

// Écriture optimiste : le lecteur et son panneau réagissent dans la même frame,
// puis Firestore propage l'état à la table. S'appuyer seulement sur onSnapshot
// introduisait plusieurs secondes de latence selon le réseau/cache local.
function _setMusicState(patch) {
  if (!STATE.isAdmin || !aid()) return Promise.resolve();
  _syncMusicPlayback({ ..._musicState, ...patch });
  setDoc(_musicStateRef(), patch, { merge: true }).catch(err => {
    console.warn('[vtt] diffusion', err);
    showNotif('Diffusion non synchronisée avec la table.', 'error');
  });
  return Promise.resolve();
}

// ── Sync lecture ────────────────────────────────────────────────────
function _syncMusicPlayback(state) {
  _musicState = state;
  _musicReady = true;
  const ms = _mix();
  _refreshMusicDockTrigger(ms);
  const panel = document.getElementById('vtt-music-panel');

  // Effets ponctuels : canal indépendant, donc aucune altération de la piste
  // principale ni de l'ambiance en boucle.
  _syncOneShot(ms);

  // Canal Ambiance : géré à chaque changement d'état, indépendamment de la
  // musique principale (l'ambiance continue même si la musique est arrêtée).
  _syncAmbience(ms);

  if (!ms.playing || !ms.currentSoundId) {
    _fadeOutCurrent(_FADE_MS);   // fondu de sortie plutôt qu'une coupure sèche
    if (panel?.dataset.open==='1') _reflectPlaybackUi();
    return;
  }

  if (ms.paused) {
    if (_audioEl && !_audioEl.paused) _audioEl.pause();
    if (_audioEl?.dataset.soundId === ms.currentSoundId) _restoreMusicTimeline(_audioEl, ms);
    if (panel?.dataset.open==='1') _reflectPlaybackUi();
    return;
  }

  const sound = _sounds.find(s=>s.id===ms.currentSoundId);
  if (!sound) {
    const loader = _musicCatalogStarted
      ? _startMusicCatalogListeners().then(() => _sounds.find(s => s.id === ms.currentSoundId) || null)
      : _loadMusicSoundById(ms.currentSoundId);
    loader.then(found => {
      if (found && _musicState?.currentSoundId === ms.currentSoundId) _syncMusicPlayback(_musicState);
      else if (panel?.dataset.open==='1') _renderMusicPanel();
    });
    if (panel?.dataset.open==='1') _renderMusicPanel();
    return;
  }

  // Même titre à la même position dans la même playlist → conserver le
  // lecteur. Le même titre lancé depuis une autre playlist a sa propre fin.
  const playlistId = ms.currentPlaylistId || '';
  const playlistIndex = String(playlistId ? (ms.playlistIndex ?? 0) : 0);
  if (_audioEl && _audioEl.dataset.soundId === ms.currentSoundId && !_audioEl.ended
    && _audioEl.dataset.playlistId === playlistId && _audioEl.dataset.playlistIndex === playlistIndex) {
    _audioEl.loop = ms.loop ?? false;
    // Au retour du Timestamp résolu (ou après un remontage), le lecteur existe
    // déjà : il doit quand même être recalé s'il était parti de zéro.
    _restoreMusicTimeline(_audioEl, ms, (ms.seekVersion || 0) !== _lastAppliedSeek);
    _lastAppliedSeek = ms.seekVersion || 0;
    if (_audioEl.paused) {
      _audioEl.play().then(_disarmAutoplayWhenReady).catch(err => {
        if (err.name === 'NotAllowedError') _armAutoplayResume();
        else console.error('[vtt music] reprise play():', err.name, err.message);
      });
    }
    if (panel?.dataset.open==='1') _reflectPlaybackUi();
    return;
  }

  // Nouveau son — crossfade avec l'ancien (fondu de sortie) + fondu d'entrée.
  const _prevEl = _audioEl;
  const el = new Audio(sound.url);
  el.dataset.soundId = ms.currentSoundId;
  el.dataset.playlistId = playlistId;
  el.dataset.playlistIndex = playlistIndex;
  el.volume = 0;                 // montée au démarrage réel (voir 'playing')
  el.loop = ms.loop ?? false;
  _lastAppliedSeek = ms.seekVersion || 0; // la position initiale est déjà gérée via startedAt
  const isCurrent = () => _audioEl === el && _musicState.playing && _musicState.currentSoundId === el.dataset.soundId;

  // Reprend à la position partagée, y compris au milieu d'une piste bouclée.
  // Certains hébergeurs ne fournissent une durée exploitable qu'à `canplay` ou
  // `durationchange`, donc on réessaie sur ces événements sans jamais repartir
  // arbitrairement à zéro.
  const restoreTimeline = () => { if (isCurrent()) _restoreMusicTimeline(el, _musicState); };
  el.addEventListener('loadedmetadata', restoreTimeline);
  el.addEventListener('durationchange', restoreTimeline);
  el.addEventListener('canplay', restoreTimeline, {once:true});

  // Auto-avance playlist (MJ uniquement pour éviter les doublons)
  if (ms.currentPlaylistId && STATE.isAdmin) {
    el._endedHandler = () => {
      if (isCurrent() && el.ended && !_musicState.paused && _musicState.currentPlaylistId === ms.currentPlaylistId) {
        void _vttMusicNext();
      }
    };
    el.addEventListener('ended', el._endedHandler, { once:true });
  }

  // Erreur de chargement (URL inaccessible, format non supporté…)
  el._errorHandler = () => {
    if (!isCurrent()) return;
    const codes = {1:'Chargement interrompu', 2:'Erreur réseau', 3:'Décodage impossible', 4:'URL inaccessible'};
    const msg = codes[el.error?.code] ?? 'Erreur audio inconnue';
    console.error('[vtt music] audio error:', el.error?.code, el.error?.message, sound.url);
    showNotif(`🔇 ${msg} — vérifier l'URL du son`, 'error');
    _killAudio();
    if (document.getElementById('vtt-music-panel')?.dataset.open==='1') _renderMusicPanel();
  };
  el.addEventListener('error', el._errorHandler, {once:true});

  // Rien à minuter hors du panneau : la piste signale sa progression.
  el.addEventListener('timeupdate', _updateMusicProg);
  el.addEventListener('loadedmetadata', () => {
    if (!isCurrent()) return;
    _updateMusicProg();
    // Mémorise la durée du son joué (gratuit) → s'affiche dans la bibliothèque.
    if (el.duration > 0) {
      _durCache.set(el.dataset.soundId, Math.round(el.duration));
      const txt = _fmtTime(el.duration);
      try { document.querySelectorAll(`.vtt-music-panel .t[data-sound-id="${(window.CSS && CSS.escape) ? CSS.escape(el.dataset.soundId) : el.dataset.soundId}"] .dur`).forEach(c => { c.textContent = txt; }); } catch { /* noop */ }
    }
  }, {once:true});

  // Fondu d'entrée au démarrage réel de la lecture.
  el.addEventListener('playing', () => {
    if (isCurrent()) _fade(el, _localAudioVolume('music', el.dataset.soundId), _FADE_MS);
  }, { once:true });

  _audioEl = el;
  el.play().then(_disarmAutoplayWhenReady).catch(err => {
    if (!isCurrent()) return;
    if (err.name === 'NotAllowedError')
      _armAutoplayResume();   // reprise silencieuse au premier geste autorisé
    else
      console.error('[vtt music] play() error:', err.name, err.message);
  });
  if (_prevEl && _prevEl !== el) _fadeOutAndDispose(_prevEl, _FADE_MS);   // crossfade
  if (panel?.dataset.open==='1') _reflectPlaybackUi();
}

registerVttSessionDockPanel('music', 'vtt-music-panel', '#vtt-music-trigger', _closeMusicPanel);

// Icône œil pour le menu contextuel : dimensionnée en inline car le menu est
// monté sur <body>, hors `.vtt-music-panel` (où `svg.i` est stylé).
function _ctxEye(off) {
  const p = off
    ? '<path d="M9.9 5.2A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-2.6 3.4"/><path d="M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/><line x1="2" y1="2" x2="22" y2="22"/>'
    : '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>';
  return `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px;margin-right:.55rem" aria-hidden="true">${p}</svg>`;
}

// ── Menu contextuel son (clic droit / bouton ⋯) ──────────────────────
// currentPlId : playlist affichée d'où vient le clic (undefined = pool / tous).
function _vttSoundCtxMenu(e, soundId, currentPlId) {
  const sound = _sounds.find(s=>s.id===soundId); if (!sound) return;
  const hidden = sound.hideTitle === true;

  const items = [
    { label: 'Volume pour moi…', fn: () => _openTrackVolume(sound) },
    { label: 'Renommer', fn: () => _vttRenameSound(soundId) },
    { label: `${_ctxEye(!hidden)}${hidden ? 'Montrer le titre aux joueurs' : 'Masquer le titre aux joueurs'}`,
      fn: () => _vttMusicToggleSoundTitle(soundId) },
    '---',
  ];

  // Toutes les playlists : carré de couleur + ✓ si le son y est ; clic = bascule.
  _playlists.forEach(pl => {
    const inPl = (pl.soundIds || []).includes(soundId);
    items.push({
      label: `<span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${pl.color || '#6366f1'};vertical-align:middle;margin-right:.55rem"></span>${inPl ? '✓ ' : ''}${_esc(pl.name)}`,
      fn: () => (inPl ? _vttRemoveSoundFromPlaylist(pl.id, soundId) : _vttAddSoundToPlaylist(pl.id, soundId)),
    });
  });

  items.push('---');
  const cur = currentPlId ? _playlists.find(p => p.id === currentPlId) : null;
  if (cur && (cur.soundIds || []).includes(soundId)) {
    items.push({ label: `Retirer de « ${_esc(cur.name)} »`, fn: () => _vttRemoveSoundFromPlaylist(cur.id, soundId) });
  }
  items.push({ label: `<span style="color:var(--crimson)">Supprimer le son</span>`, fn: () => _vttDeleteSound(soundId) });

  _showCtxMenu(e.clientX, e.clientY, items);
}

// ── Menu contextuel catégorie/playlist (MJ) — clic droit sur l'en-tête ──
function _vttPlaylistCtxMenu(e, plId) {
  const pl = _playlists.find(p => p.id === plId); if (!pl) return;
  _showCtxMenu(e.clientX, e.clientY, [
    { label: '✏️ Renommer / couleur', fn: () => _vttRenamePlaylist(plId) },
    { label: '🗑 Supprimer', fn: () => _vttDeletePlaylist(plId) },
  ]);
}

// Menu déroulant « ＋ » (barre de recherche) : ajouter un son / importer / catégorie.
function _vttMusicAddMenu(e) {
  if (!STATE.isAdmin) return;
  _showCtxMenu(e.clientX, e.clientY, [
    { label: '🔗 Ajouter un son par URL', fn: () => _vttAddSonUrl() },
    { label: '📥 Importer depuis GitHub', fn: () => _vttImportGithubRelease() },
    '---',
    { label: '📁 Nouvelle catégorie', fn: () => _vttCreatePlaylist() },
  ]);
}

// Menu déroulant « ⋯ » (en-tête) : outils MJ (masquage global, nettoyage).
function _vttMusicToolsMenu(e) {
  if (!STATE.isAdmin) return;
  const hideOn = !!_musicState.hideTitle;
  _showCtxMenu(e.clientX, e.clientY, [
    { label: hideOn ? `${_ctxEye(false)}Réafficher tous les titres aux joueurs` : `${_ctxEye(true)}Masquer tous les titres aux joueurs`, fn: () => _vttMusicToggleHideTitle() },
    { label: '🧹 Nettoyer les sons manquants', fn: () => _vttCleanMissingSounds() },
  ]);
}

// ── Import GitHub Release ────────────────────────────────────────────
async function _vttImportGithubRelease() {
  const LS_REPO = 'vtt-music-gh-repo', LS_TAG = 'vtt-music-gh-tag';
  const defRepo = localStorage.getItem(LS_REPO) || 'ConseillerDoriantation/le-grand-jdr';
  const defTag  = localStorage.getItem(LS_TAG)  || 'sounds-v1';
  const repo = (await promptModal('Repo GitHub (owner/repo) :', { title: 'Importer depuis GitHub', default: defRepo, placeholder: 'owner/repo' }))?.trim(); if (!repo) return;
  const tag  = (await promptModal('Tag de la release :', { title: 'Importer depuis GitHub', default: defTag }))?.trim();          if (!tag)  return;
  localStorage.setItem(LS_REPO, repo); localStorage.setItem(LS_TAG, tag);

  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/tags/${tag}`);
    if (!res.ok) { showNotif(`Release introuvable (${res.status})`, 'error'); return; }
    const data = await res.json();
    const audioExts = /\.(mp3|ogg|wav|flac|m4a|aac)$/i;
    const assets = (data.assets||[]).filter(a => audioExts.test(a.name));
    if (!assets.length) { showNotif('Aucun fichier audio dans cette release', 'info'); return; }

    const existingUrls = new Set(_sounds.map(s => s.url));
    const newAssets = assets.filter(a => !existingUrls.has(a.browser_download_url));
    if (!newAssets.length) { showNotif('Tous ces sons sont déjà importés', 'info'); return; }

    for (const a of newAssets) {
      const name = a.name.replace(/\.[^.]+$/, '').replace(/[._-]+/g, ' ').trim();
      await _writeSound('add', null, { name, url: a.browser_download_url, createdAt: serverTimestamp(), addedBy: STATE.user?.uid||null });
    }
    showNotif(`✅ ${newAssets.length} son(s) importé(s)`, 'success');
  } catch(e) {
    console.error('[vtt music] github import:', e);
    showNotif('Erreur lors de l\'import GitHub', 'error');
  }
}

// ── Ajout d'un son par URL ───────────────────────────────────────────
async function _vttAddSonUrl() {
  const url  = (await promptModal('URL directe du fichier audio (mp3, ogg, wav…) :', { title: 'Ajouter un son', placeholder: 'https://…/son.mp3', required: true }))?.trim();
  if (!url) return;
  const name = (await promptModal('Nom du son :', { title: 'Ajouter un son', default: url.split('/').pop()?.replace(/\.[^.]+$/,'') || 'Son' }))?.trim();
  if (!name) return;
  await _writeSound('add', null, { name, url, createdAt:serverTimestamp(), addedBy:STATE.user?.uid||null });
  showNotif(`✅ "${name}" ajouté`, 'success');
}

async function _vttRenameSound(soundId) {
  const s = _sounds.find(x=>x.id===soundId); if (!s) return;
  const name = (await promptModal('Nom du son :', { title: 'Renommer le son', default: s.name || '', required: true }))?.trim();
  if (!name || name === s.name) return;
  // Le snapshot (index ou vttSons) déclenche le re-rendu ; pas de MAJ optimiste nécessaire.
  await _writeSound('update', soundId, { name })
    .catch(err => { console.error('[vtt music] renommage du son:', err); showNotif('Impossible de renommer le son', 'error'); });
}

async function _vttDeleteSound(soundId) {
  const s = _sounds.find(x=>x.id===soundId); if (!s) return;
  if (!await confirmModal(`Supprimer "${s.name}" ?`)) return;
  if (_musicState.currentSoundId===soundId) await _vttStopMusic();
  if (_musicState.ambienceSoundId===soundId) await _setMusicState({ ambienceSoundId:null });
  for (const pl of _playlists.filter(p=>(p.soundIds||[]).includes(soundId)))
    await updateDoc(_playlistRef(pl.id), { soundIds:(pl.soundIds||[]).filter(id=>id!==soundId) }).catch(()=>{});
  await _writeSound('delete', soundId).catch(()=>{});
}

// Teste si une URL audio est encore joignable via un élément Audio (marche en
// cross-origin, contrairement à fetch bloqué par CORS sur GitHub Pages/releases).
// Résout true=OK, false=fichier introuvable/erreur, 'timeout'=non vérifiable.
function _probeSoundUrl(url, timeoutMs = 10000) {
  return new Promise(resolve => {
    if (!url) { resolve(false); return; }
    const a = new Audio();
    let done = false;
    const finish = (v) => {
      if (done) return; done = true; clearTimeout(t);
      a.onloadedmetadata = a.oncanplay = a.onerror = null;
      try { a.src = ''; a.removeAttribute('src'); a.load(); } catch { /* lecteur déjà arrêté */ }
      resolve(v);
    };
    const t = setTimeout(() => finish('timeout'), timeoutMs);
    a.preload = 'metadata';
    a.onloadedmetadata = () => finish(true);
    a.oncanplay       = () => finish(true);
    a.onerror         = () => finish(false);
    try { a.src = url; a.load(); } catch { finish(false); }
  });
}

// Nettoyage MJ : détecte les sons dont le fichier source n'existe plus (ex.
// supprimé du dépôt GitHub) et les retire de la bibliothèque + des playlists.
async function _vttCleanMissingSounds() {
  if (!STATE.isAdmin) return;
  if (!_sounds.length) { showNotif('Aucun son à vérifier.', 'info'); return; }
  showNotif(`Vérification de ${_sounds.length} son(s)…`, 'info');
  const results = await Promise.all(_sounds.map(async s => ({ s, state: await _probeSoundUrl(s.url) })));
  const dead = results.filter(r => r.state === false).map(r => r.s);
  const uncertain = results.filter(r => r.state === 'timeout').length;
  if (!dead.length) {
    showNotif(uncertain
      ? `Aucun son manquant détecté (${uncertain} non vérifiable·s).`
      : '✅ Tous les sons sont disponibles.', 'success');
    return;
  }
  const list = dead.map(s => `• ${_esc(s.name)}`).join('<br>');
  const ok = await confirmModal(
    `<b>${dead.length} son(s) introuvable(s)</b> (fichier supprimé côté source) seront retirés de la bibliothèque et des playlists :<br><br>${list}` +
    (uncertain ? `<br><br><small>${uncertain} son(s) non vérifiable(s) — conservé(s).</small>` : ''),
    { title: '🧹 Nettoyer les sons manquants', confirmLabel: 'Supprimer', icon: '🗑️' });
  if (!ok) return;
  let removed = 0;
  const deadIds = new Set(dead.map(s => s.id));
  if (deadIds.has(_musicState.currentSoundId)) await _vttStopMusic();
  if (deadIds.has(_musicState.ambienceSoundId)) await _setMusicState({ ambienceSoundId:null });
  // Quota : une écriture par playlist touchée, pas une par couple son–playlist.
  // `arrayRemove` ne retire que les sons morts (un ajout concurrent est conservé).
  let playlistFailures = 0;
  for (const pl of _playlists.filter(p => (p.soundIds||[]).some(id => deadIds.has(id)))) {
    const ids = (pl.soundIds||[]).filter(id => deadIds.has(id));
    await updateDoc(_playlistRef(pl.id), { soundIds: arrayRemove(...ids) }).catch(error => {
      playlistFailures++;
      console.warn('[vtt-music] nettoyage de playlist', pl.id, error?.code || error);
    });
  }
  for (const s of dead) {
    if (await _writeSound('delete', s.id).then(() => true).catch(() => false)) removed++;
  }
  showNotif(`🧹 ${removed} son(s) supprimé(s).`, 'success');
  if (playlistFailures) showNotif(`${playlistFailures} playlist(s) n'ont pas pu être nettoyée(s).`, 'warning');
}

// ── Playlists ───────────────────────────────────────────────────────
const PL_COLORS = ['#6366f1','#22c38e','#f59e0b','#ef4444','#8b5cf6','#06b6d4','#f97316','#ec4899'];
let _musicEditPlId = null;   // catégorie en cours d'édition (modal renommage)

// Corps de modal commun à la création et au renommage (nom + sélecteur couleur).
function _plModalBody(name, color, submitFn, submitLabel) {
  return `
    <div class="vtt-pl-modal-form">
      <div class="vtt-pl-modal-field">
        <label class="vtt-pl-modal-lbl">Nom</label>
        <input id="vtt-pl-name-inp" type="text" class="vtt-pl-modal-inp"
          placeholder="Ex : Donjon, Combat, Ambiance…" value="${_esc(name || '')}"
          data-vtt-fn="${submitFn}" data-vtt-on="keydown-enter">
      </div>
      <div class="vtt-pl-modal-field">
        <label class="vtt-pl-modal-lbl">Couleur</label>
        <div class="vtt-pl-color-row">
          ${PL_COLORS.map(c=>`<button type="button" class="vtt-pl-color-btn${c===color?' sel':''}"
            data-color="${c}" style="background:${c}"
            aria-label="Couleur ${c}" aria-pressed="${c === color}"
            data-vtt-fn="_vttPlColorSelect" data-vtt-args="$this">
          </button>`).join('')}
        </div>
      </div>
      <button type="button" class="vtt-pl-modal-submit" data-vtt-fn="${submitFn}">${submitLabel}</button>
    </div>`;
}

function _vttCreatePlaylist() {
  const defColor = PL_COLORS[_playlists.length % PL_COLORS.length];
  openModal('Nouvelle playlist', _plModalBody('', defColor, '_vttCreatePlaylistConfirm', 'Créer la playlist'));
  setTimeout(() => { document.getElementById('vtt-pl-name-inp')?.focus(); }, 60);
}

async function _vttCreatePlaylistConfirm() {
  const name  = document.getElementById('vtt-pl-name-inp')?.value?.trim(); if (!name) return;
  const color = document.querySelector('.vtt-pl-color-btn.sel')?.dataset.color || '#6366f1';
  closeModalDirect();
  await addDoc(_playlistsCol(), { name, color, soundIds:[], order:_playlists.length, createdAt:serverTimestamp() });
}

async function _vttDeletePlaylist(plId) {
  const pl = _playlists.find(p=>p.id===plId); if (!pl) return;
  if (!await confirmModal(`Supprimer la playlist "${pl.name}" ?`)) return;
  if (_musicState.currentPlaylistId===plId) await _vttStopMusic();
  await deleteDoc(_playlistRef(plId)).catch(()=>{});
}

function _vttRenamePlaylist(plId) {
  const pl = _playlists.find(p => p.id === plId); if (!pl) return;
  _musicEditPlId = plId;
  openModal('Modifier la catégorie', _plModalBody(pl.name || '', pl.color || '#6366f1', '_vttRenamePlaylistConfirm', 'Enregistrer'));
  setTimeout(() => { const i = document.getElementById('vtt-pl-name-inp'); i?.focus(); i?.select(); }, 60);
}

async function _vttRenamePlaylistConfirm() {
  const plId = _musicEditPlId; if (!plId) return;
  const pl = _playlists.find(p => p.id === plId); if (!pl) return;
  const name  = document.getElementById('vtt-pl-name-inp')?.value?.trim(); if (!name) return;
  const color = document.querySelector('.vtt-pl-color-btn.sel')?.dataset.color || pl.color || '#6366f1';
  closeModalDirect();
  _musicEditPlId = null;
  if (name === pl.name && color === pl.color) return;
  await updateDoc(_playlistRef(plId), { name, color }).catch(() => showNotif('Erreur lors de l\'enregistrement', 'error'));
}

async function _vttAddSoundToPlaylist(plId, soundId) {
  if (!soundId) return;
  const pl = _playlists.find(p=>p.id===plId);
  const sound = _sounds.find(s=>s.id===soundId);
  if (!pl || !sound) {
    showNotif('Playlist ou son introuvable', 'error');
    return;
  }
  const previousIds = [...(pl.soundIds || [])];
  if (previousIds.includes(soundId)) {
    showNotif(`« ${sound.name} » est déjà dans ${pl.name}`, 'info');
    return;
  }

  // Retour immédiat : "Non classés" est calculé depuis les playlists, le son
  // doit donc en disparaître dès le choix du menu, sans attendre le snapshot.
  const nextIds = [...previousIds, soundId];
  pl.soundIds = nextIds;
  try { _renderMusicPanel(); }
  catch (error) { console.warn('[vtt music] rafraîchissement optimiste:', error); }
  try {
    // setDoc + merge reste valide même si le document affiché vient encore du
    // cache local et n'existe plus côté serveur ; updateDoc échouait alors.
    await setDoc(_playlistRef(plId), { soundIds: nextIds }, { merge:true });
    showNotif(`✅ « ${sound.name} » ajouté à ${pl.name}`, 'success');
  } catch (error) {
    pl.soundIds = previousIds;
    try { _renderMusicPanel(); } catch (err) { console.warn('[vtt-music] rendu du panneau musique', err); }
    console.error('[vtt music] ajout à la playlist:', error);
    // Surface la raison réelle (permission-denied, not-found, hors-ligne…) pour diagnostiquer.
    const why = error?.code || error?.message || String(error);
    showNotif(`Ajout impossible : ${why}`, 'error');
  }
}

async function _vttRemoveSoundFromPlaylist(plId, soundId) {
  if (!STATE.isAdmin) return;
  const pl = _playlists.find(p=>p.id===plId); if (!pl) return;
  const previousIds = [...(pl.soundIds || [])];
  const nextIds = previousIds.filter(id=>id!==soundId);
  pl.soundIds = nextIds;
  _renderMusicPanel();
  try {
    await updateDoc(_playlistRef(plId), { soundIds: nextIds });
  } catch (error) {
    pl.soundIds = previousIds;
    _renderMusicPanel();
    console.error('[vtt music] retrait de la playlist:', error);
    showNotif('Impossible de retirer ce son de la playlist', 'error');
  }
}

export {
  _closeMusicPanel,
  _refreshMusicDockTrigger,
  _fmtTime,
  _initMusicSortable,
  _killAudio,
  _musicResumePosition,
  _resetMusicState,
  _loadMusicSoundById,
  _musicStateRef,
  _renderMusicPanel,
  _setMusicState,
  _sortSoundsByCreatedAt,
  _startMusicCatalogListeners,
  _stopPreview,
  _syncMusicPlayback,
  _updateMusicProg,
  _vttAddSonUrl,
  _vttCleanMissingSounds,
  _vttPlayAmbience,
  _vttPlayOneShot,
  _vttStopAmbience,
  _vttPlaylistCtxMenu,
  _vttMusicAddMenu,
  _vttMusicToolsMenu,
  _vttAddSoundToPlaylist,
  _vttCreatePlaylist,
  _vttCreatePlaylistConfirm,
  _vttDeletePlaylist,
  _vttDeleteSound,
  _vttImportGithubRelease,
  _vttMusicNext,
  _vttMusicPrev,
  _vttToggleLoop,
  _vttMusicToggleHideTitle,
  _vttMusicToggleSoundTitle,
  _vttMusicSelectRail,
  _vttPlColorSelect,
  _vttRenamePlaylistConfirm,
  _vttPlayPlaylist,
  _vttPlaySound,
  _vttPreview,
  _vttRemoveSoundFromPlaylist,
  _vttSeek,
  _vttSoundCtxMenu,
  _vttStopMusic,
  _vttToggleMusic,
  _vttToggleMusicPause,
};
