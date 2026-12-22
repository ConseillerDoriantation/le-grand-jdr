import { STATE, setFirebase } from '../../core/state.js';
import { initEventDelegation } from '../../core/navigation.js';
import { registerActions } from '../../core/actions.js';
import { closeModal } from '../../shared/modal.js';
import { setCurrentAdventure } from '../../data/firestore.js';
import { db as mappedDb } from '../../config/firebase.js';
import * as local from './memory.js';
import { calcPVMax, calcPMMax } from '../../shared/char-stats.js';
import { normalizeCharacterBuilds, switchBuild } from '../../shared/character-builds.js';
import { showNotif } from '../../shared/notifications.js';
import { trainingRules } from './rules.js';
import { BOARD, START } from './scenario.js';
import { floorPlan, targetImage } from './board.js';
import { canPlace, obstacleWalls, trainingCell } from './placement.js';
import { renderVttPage, _deselect, _select, VTT_ACTIONS } from '../vtt/vtt.js';
import { _vttNextRound } from '../vtt/vtt-combat-turns.js';
import { VS } from '../vtt/vtt-state.js';
import { CELL } from '../vtt/vtt-constants.js';
import { frameScene, sceneSize } from '../vtt/vtt-camera.js';

const ref = path => local.doc(local.db, 'adventures/training', path);
const page = ref('vttPages/arena');
const heroToken = ref('vttTokens/hero');
const controls = document.getElementById('training-controls');
const terrain = blocks => ({ walls: obstacleWalls(blocks), backgroundImages: floorPlan(blocks, CELL) });
const icon = name => `<svg aria-hidden="true"><use href="./assets/img/icons.svg#icon-${name}"/></svg>`;

function mannequin({ col, row, kind }, number) {
  const ally = kind === 'ally';
  return {
    id: 'target' + number, pageId: 'arena', col, row, visible: true, size: 1,
    type: ally ? 'npc' : 'enemy', name: (ally ? 'Allié ' : 'Cible ') + number,
    imageUrl: targetImage(ally), hp: ally ? 20 : 60, hpMax: 60, defense: 12, movement: 6,
  };
}

async function prepare({ rules, hero, layout }) {
  // Le terrain ne doit jamais pouvoir démarrer avec le client de l'application.
  if (local.db !== mappedDb || !mappedDb.training) throw Error('Table non isolée');
  setFirebase(local.auth, local.db, local);
  setCurrentAdventure('training');
  const profile = { pseudo: 'Toi', uid: 'solo' };
  Object.assign(STATE, {
    user: local.auth.currentUser, profile, currentPage: 'vtt',
    adventure: { id: 'training', nom: 'Entraînement', players: ['solo'], admins: [], memberProfiles: { solo: profile } },
  });
  const world = local.writeBatch();
  for (const [id, data] of Object.entries(rules)) world.set(ref('world/' + id), data);
  await world.commit();
  await trainingRules();
  Object.assign(hero, normalizeCharacterBuilds(hero));
  if (layout.buildId) switchBuild(hero, layout.buildId);
  hero.hp = hero.pvActuel = calcPVMax(hero);
  hero.pm = hero.pmActuel = calcPMMax(hero);
  STATE.characters = [hero];
  STATE.activeChar = hero;
  const batch = local.writeBatch();
  batch.set(ref('characters/hero'), hero);
  batch.set(ref('vtt/session'), {
    activePageId: 'arena', playerPages: {}, combat: { active: true, round: 1, effectRound: 1 },
  });
  batch.set(page, {
    ...BOARD, name: 'Entraînement', order: 0, fogEnabled: false, ...terrain(layout.blocks),
  });
  batch.set(heroToken, {
    id: 'hero', characterId: 'hero', pageId: 'arena', type: 'player', ownerId: 'solo',
    ...START, name: hero.nom || 'Personnage', visible: true, size: 1,
    hp: hero.pvActuel, hpMax: hero.pvActuel, pm: hero.pmActuel, pmMax: hero.pmActuel,
  });
  layout.targets.forEach((t, i) => batch.set(ref('vttTokens/target' + (i + 1)), mannequin(t, i + 1)));
  await batch.commit();
}

export async function start(seed, { close, restart }) {
  await prepare(seed);
  const { hero, layout } = seed;
  initEventDelegation();
  registerActions({ 'close-modal': () => closeModal() });
  controls.innerHTML = `<div class="tr-title">${icon('swords')}<div><strong>Entraînement</strong>
    <small>Privé · Fiche inchangée</small></div></div>
    <div class="tr-context">
      <select data-char="hero" aria-label="Build"></select>
      <button type="button" id="tr-cast" hidden></button>
    </div>
    <div id="tr-tools" role="group" aria-label="Modifier le terrain">
      <button type="button" data-kind="enemy">${icon('sword')}Ennemi</button><button type="button" data-kind="ally">${icon('shield')}Allié</button>
      <button type="button" data-kind="wall">${icon('cube')}Obstacle</button><button type="button" data-kind="remove">${icon('minus')}Retirer</button>
    </div>
    <div class="tr-turn"><b id="tr-round" aria-live="polite">Tour 1</b>
      <button type="button" id="tr-next" title="Avancer d’un tour (Espace)">Tour suivant${icon('arrow-right')}</button></div>
    <button type="button" id="tr-reset" title="Recommencer avec la même disposition" aria-label="Recommencer">${icon('refresh')}<span>Recommencer</span></button>
    <button type="button" id="tr-close" title="Quitter l’entraînement" aria-label="Quitter l’entraînement">${icon('x')}<span>Quitter</span></button>`;
  const build = controls.querySelector('select');
  for (const b of hero.builds) build.add(new Option(b.name, b.id));
  build.value = hero.activeBuildId;
  build.hidden = build.length < 2;
  build.onchange = () => VTT_ACTIONS._vttSwitchCharacterBuild(build);
  const next = document.getElementById('tr-next');
  next.onclick = async () => {
    // La modale conserve son ancien contenu une fois masquée.
    if (document.querySelector('#modal-overlay.show')) return showNotif('Termine ou annule le jet en cours.', 'info');
    next.disabled = true;
    try {
      await _vttNextRound();
      _select('hero');
    }
    finally { next.disabled = false; }
  };
  local.onSnapshot(ref('vtt/session'), snap => {
    document.getElementById('tr-round').textContent = 'Tour ' + snap.data().combat.round;
  });
  document.getElementById('tr-reset').onclick = () => restart({ ...layout, buildId: build.value });
  document.getElementById('tr-close').onclick = close;
  await renderVttPage();
  for (let i = 0; i < 180 && !VS.tokens.hero?.shape; i++) {
    await new Promise(resolve => requestAnimationFrame(resolve));
  }
  if (!VS.tokens.hero?.shape) throw Error('Personnage absent du terrain');
  const journal = document.getElementById('vtt-slide');
  if (getComputedStyle(journal).getPropertyValue('--journal-inline').trim() === '1' && window.innerWidth >= 1280) {
    VTT_ACTIONS._vttSlidePin();
  }
  document.getElementById('vtt-slide-title').textContent = 'Journal d’essai';
  // Sur téléphone, viser une case au doigt doit rester possible. Le bouton
  // « Tout voir » conserve le cadrage d'ensemble natif de la table.
  function frameForPhone() {
    if (!VS.stage || VS.stage.width() >= 640 || VS.stage.scaleX() * CELL >= 44) return;
    const view = frameScene(VS.stage.size(), sceneSize(BOARD, CELL), {
      x: (START.col + 2.5) * CELL, y: (START.row + .5) * CELL, scale:44 / CELL,
    });
    VS.stage.scale({ x:view.scale, y:view.scale });
    VS.stage.position({ x:view.x, y:view.y });
  }
  frameForPhone();
  const phone = window.matchMedia('(max-width: 640px)');
  phone.addEventListener('change', () => {
    if (phone.matches) requestAnimationFrame(() => requestAnimationFrame(frameForPhone));
  });
  _select('hero');
  setupPlacement(layout);
  if (seed.spellIndex >= 0) {
    const spell = hero.deck_sorts[seed.spellIndex];
    const button = document.getElementById('tr-cast');
    button.textContent = spell.nom;
    button.title = 'Viser avec ' + spell.nom;
    button.hidden = false;
    button.onclick = () => VTT_ACTIONS._vttActBarCat('hero', 'spells', 0, 'id:' + spell.id);
    await button.onclick();
  }
}

function setupPlacement(layout) {
  const panel = document.getElementById('tr-tools');
  const wrap = document.getElementById('vtt-canvas-wrap');
  const surface = document.createElement('div');
  surface.className = 'training-place';
  const cursor = document.createElement('span');
  cursor.hidden = true;
  surface.append(cursor);
  const bar = document.createElement('div');
  bar.className = 'tr-placement-bar';
  bar.innerHTML = `<span role="status"></span><button type="button">Terminé ${icon('check')}</button>`;
  bar.querySelector('button').onclick = () => choose('');
  const hint = bar.querySelector('span');
  const help = {
    enemy:'Placer un ennemi · 60 PV, CA 12',
    ally:'Placer un allié · 20/60 PV, CA 12',
    wall:'Ajouter un obstacle par case',
    remove:'Retirer un mannequin ou un obstacle',
  };
  let mode = '';
  let last = layout.targets.length;
  layout.targets.forEach((t, i) => { t.id = 'target' + (i + 1); });
  function choose(kind) {
    if (kind && !mode) _deselect();
    mode = kind;
    for (const b of panel.children) b.setAttribute('aria-pressed', b.dataset.kind === mode);
    cursor.hidden = true;
    if (mode) {
      hint.textContent = help[mode];
      wrap.append(surface);
      wrap.parentElement.append(bar);
    } else {
      surface.remove();
      bar.remove();
      _select('hero');
    }
  }
  panel.onclick = e => {
    const button = e.target.closest('button');
    if (button) choose(button.dataset.kind === mode ? '' : button.dataset.kind);
  };
  document.addEventListener('click', e => {
    if (mode && !panel.contains(e.target) && !surface.contains(e.target) && !bar.contains(e.target)) choose('');
  }, true);
  window.addEventListener('keydown', e => {
    if (!mode || e.key === 'Tab') return;
    if (e.key === 'Escape') choose('');
    if (e.target.closest?.('button') && ['Enter',' '].includes(e.key)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);

  function site(e) {
    const box = wrap.getBoundingClientRect();
    const cell = trainingCell({ x: e.clientX - box.left, y: e.clientY - box.top }, VS.stage, CELL);
    const same = p => p.col === cell.col && p.row === cell.row;
    const tokens = Object.values(VS.tokens).map(t => t.data);
    const current = tokens.find(same);
    const valid = mode === 'remove'
      ? (current ? layout.targets.some(t => t.id === current.id) : layout.blocks.some(same))
      : canPlace(cell, BOARD, [...tokens, ...layout.targets, START], layout.blocks);
    return { cell, same, current, valid };
  }
  surface.onpointerleave = () => { cursor.hidden = true; };
  surface.onpointermove = e => {
    const { cell, valid } = site(e);
    const size = CELL * VS.stage.scaleX();
    cursor.hidden = !canPlace(cell, BOARD);
    cursor.classList.toggle('is-invalid', !valid);
    cursor.style.width = cursor.style.height = size + 'px';
    cursor.style.transform = `translate(${VS.stage.x() + cell.col * size}px,${VS.stage.y() + cell.row * size}px)`;
    hint.textContent = help[mode];
  };
  surface.onclick = async e => {
    const { cell, same, current, valid } = site(e);
    cursor.hidden = true;
    if (!valid) {
      hint.textContent = mode === 'remove' ? help.remove : 'Choisis une case libre hors des positions de départ.';
      return;
    }
    if (mode === 'remove') {
      if (current) {
        layout.targets = layout.targets.filter(t => t.id !== current.id);
        await local.deleteDoc(ref('vttTokens/' + current.id));
      } else {
        layout.blocks = layout.blocks.filter(b => !same(b));
        await local.updateDoc(page, terrain(layout.blocks));
      }
    } else if (mode === 'wall') {
      layout.blocks.push(cell);
      await local.updateDoc(page, terrain(layout.blocks));
    } else {
      const target = { ...cell, kind: mode, id: 'target' + (++last) };
      layout.targets.push(target);
      await local.setDoc(ref('vttTokens/' + target.id), mannequin(target, last));
    }
  };
}
