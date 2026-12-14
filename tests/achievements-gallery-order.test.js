import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { mergeGalleryCategoryOrder, moveGalleryCard, moveGalleryCardWithinDay } from '../assets/js/shared/achievement-gallery-sort.js';
import { buildFresqueLayout } from '../assets/js/shared/justified-layout.js';

const source = readFileSync(new URL('../assets/js/features/achievements.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../assets/css/features.css', import.meta.url), 'utf8');
const sortSrc = source.slice(source.indexOf('function _sortAchievementsByDate('), source.indexOf('function _achCategoryFor('));
const sortWithOrder = rank => runInNewContext(`${sortSrc}\n_sortAchievementsByDate`, {
  STORE: { sameDayOrder: rank }, parseDate: Date.parse,
});

test('insère avant ou après, et ne modifie rien si la destination est déjà correcte', () => {
  const ids = ['a', 'b', 'c', 'd'];
  assert.deepEqual(moveGalleryCard(ids, 'a', 'c', true), ['b', 'c', 'a', 'd']);
  assert.deepEqual(moveGalleryCard(ids, 'd', 'a', false), ['d', 'a', 'b', 'c']);
  assert.equal(moveGalleryCard(ids, 'b', 'c', false), ids);
  assert.equal(moveGalleryCard(ids, 'b', 'hors-catégorie', true), ids);
});

test('un tri remplit seulement les places de cette catégorie et préserve les autres', () => {
  const global = ['a', 'secret-externe', 'z', 'b', 'y', 'c'];
  const ids = ['a', 'z', 'b', 'y', 'c', 'nouveau'];
  assert.deepEqual(
    mergeGalleryCategoryOrder(global, ids, new Set(['a', 'b', 'c', 'nouveau']), ['c', 'a', 'b']),
    ['c', 'secret-externe', 'z', 'a', 'y', 'b', 'nouveau'],
  );
});

test('dans Tous, le glisser départage une même date, y compris entre deux catégories', () => {
  const items = [
    { id: 'a', date: '2026-12-05', categorie: 'epique' },
    { id: 'b', date: '2026-12-05', categorie: 'drole' },
    { id: 'c', date: '2026-12-06', categorie: 'epique' },
    { id: 'd', date: '2026-12-06', categorie: 'drole' },
  ];
  const rank = ['d', 'c'];
  const visible = new Set(items.map(item => item.id));
  const dayOf = item => item.date;
  assert.equal(moveGalleryCardWithinDay(items, rank, visible, dayOf, 'a', 'c', false), rank);
  const next = moveGalleryCardWithinDay(items, rank, visible, dayOf, 'b', 'a', false);
  assert.deepEqual(next, ['d', 'c', 'b', 'a']);
  assert.deepEqual(items.map(item => item.id), ['a', 'b', 'c', 'd']);

  const sort = sortWithOrder(next);
  assert.deepEqual([...sort(items)].map(item => item.id), ['b', 'a', 'd', 'c']);
  assert.deepEqual([...sort(items, true)].map(item => item.id), ['c', 'd', 'a', 'b']);
  assert.deepEqual([...sortWithOrder([])(items, true)].map(item => item.id), ['d', 'c', 'b', 'a']);
});

test('un glisser en Plus récents d’abord suit le sens visible, puis s’inverse au changement de tri', () => {
  const items = ['a', 'b', 'c'].map(id => ({ id, date: '2026-12-05' }));
  const rank = ['a', 'b', 'c'];
  const visible = new Set(rank);
  const dayOf = item => item.date;
  // À l'écran : [c, b, a]. Déposer a avant c.
  const next = moveGalleryCardWithinDay(items, rank, visible, dayOf, 'a', 'c', false, { descending: true });
  const sort = sortWithOrder(next);
  assert.deepEqual([...sort(items, true)].map(item => item.id), ['a', 'c', 'b']);
  assert.deepEqual([...sort(items)].map(item => item.id), ['b', 'c', 'a']);
  const leftToRight = descending => buildFresqueLayout(sort(items, descending), {
    width: 900, height: 225, preserveOrder: true,
  }).cells.slice().sort((a, b) => a.x - b.x).map(cell => cell.id);
  assert.deepEqual(leftToRight(false), ['b', 'c', 'a']);
  assert.deepEqual(leftToRight(true), ['a', 'c', 'b']);
  assert.equal(moveGalleryCardWithinDay(items, rank, visible, dayOf, 'c', 'b', false, { descending: true }), rank);
  assert.match(source, /moveGalleryCardWithinDay\([\s\S]*?descending: STORE\.galleryOrder === 'desc'/);
});

test('réordonner une vue filtrée ne déplace pas les cartes masquées de cette date', () => {
  const items = ['a', 'masque', 'b'].map(id => ({ id, date: '2026-12-05' }));
  const rank = [];
  const dayOf = item => item.date;
  assert.deepEqual(moveGalleryCardWithinDay(items, rank, new Set(['a', 'b']), dayOf, 'b', 'a', false), ['b', 'masque', 'a']);
  assert.equal(moveGalleryCardWithinDay(items, rank, new Set(['a', 'b']), dayOf, 'masque', 'a', false), rank);
  assert.match(source, /tryDoc\('achievements_meta', 'order', \{ sameDayOrder \}\)/);
});

test('faire glisser la barre des dates défile sans sélectionner de texte', () => {
  const listeners = new Map(), order = [];
  let captured;
  const track = {
    getBoundingClientRect: () => ({ top: 100, height: 300 }),
    setPointerCapture: id => { captured = id; order.push('capture'); },
    hasPointerCapture: id => captured === id,
    addEventListener: (type, fn) => listeners.set(type, fn),
    closest: () => null,
  };
  const body = source.slice(source.indexOf('function _achBindRail('), source.indexOf('function _achResetSeries('));
  const bind = runInNewContext(`
    let _achRailCleanup, _achRailActiveId, _achRailTrackHeight, _achRailThumbHeight;
    ${body}\n_achBindRail
  `, {
    document: { querySelector: () => ({ querySelector: () => track }) },
    _achScrollMetrics: () => ({ host: { scrollTo: ({ top }) => order.push(top) }, height: 200, total: 1400 }),
    ResizeObserver: class { observe(el) { assert.equal(el, track); } },
    _achUpdateRailUi: () => {},
  });
  bind();
  const pointer = { isPrimary: true, button: 0, target: track, pointerId: 1, clientY: 250, preventDefault: () => order.push('no-selection') };
  listeners.get('pointerdown')(pointer);
  listeners.get('pointermove')({ ...pointer, clientY: 400 });
  assert.deepEqual(order, ['no-selection', 'capture', 600, 1200]);
  assert.match(css, /\.ach-rail \{[^}]*user-select:none/);

  // Un clic sur une date ne fait pas défiler la piste sous le bouton.
  const marker = {
    closest: () => marker,
    setPointerCapture: () => order.push('marker'),
    hasPointerCapture: id => id === 2,
  };
  order.length = 0;
  const onDate = { ...pointer, pointerId: 2, target: marker };
  listeners.get('pointerdown')(onDate);
  listeners.get('pointermove')({ ...onDate, clientY: 252 });
  assert.deepEqual(order, ['no-selection', 'marker']);
  listeners.get('pointermove')({ ...onDate, clientY: 325 });
  assert.deepEqual(order, ['no-selection', 'marker', 'capture', 900]);
});
