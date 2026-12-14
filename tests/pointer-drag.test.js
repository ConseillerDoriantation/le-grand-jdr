import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('../assets/js/shared/pointer-drag.js', import.meta.url), 'utf8');

function fixture() {
  const listeners = new Map();
  const frames = new Map();
  let nextFrame = 0;
  const window = { addEventListener(type, listener, options) { listeners.set(type, { listener, options }); } };
  const record = [];
  const bodyClasses = new Set();
  const body = { classList: { add: name => bodyClasses.add(name), remove: name => bodyClasses.delete(name) }, append: () => {} };
  const ghost = { style: {}, removeAttribute() {}, querySelectorAll: () => [], classList: { add() {} }, setAttribute() {}, remove: () => record.push('ghost removed') };
  let over;
  const row = id => ({
    id, isConnected: true, dataset: { pointerDrag: '' }, parentElement: null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 50, height: 50 }),
    contains: target => target?.id === id,
    closest: () => null,
    cloneNode: () => ghost,
    dispatchEvent(event) {
      if (event.type === 'dragstart') event.dataTransfer.setData('text/plain', id);
      if (event.type === 'drop') record.push([event.dataTransfer.getData('text/plain'), id]);
      if (event.type === 'dragend') record.push('ended');
      return event.type !== 'dragover';
    },
  });
  const first = row('first');
  first.closest = selector => selector.startsWith('[data-pointer-drag]') ? first : null;
  over = first;
  const document = { body, addEventListener() {}, elementFromPoint: () => over };
  runInNewContext(`${source.replace('export function', 'function')}\ninitPointerDrag();`, {
    window, document, PointerEvent: class {},
    DataTransfer: class { fields = new Map(); setData(key, value) { this.fields.set(key, value); } getData(key) { return this.fields.get(key); } },
    DragEvent: class { constructor(type, data) { Object.assign(this, { type, ...data }); } },
    requestAnimationFrame(fn) { frames.set(++nextFrame, fn); return nextFrame; },
    cancelAnimationFrame(id) { frames.delete(id); }, performance: { now: () => 10 },
  });
  const emit = (type, options = {}) => listeners.get(type)?.listener({
    target: first, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1,
    pointerId: 1, detail: 1, clientX: 20, clientY: 20, preventDefault() {}, stopImmediatePropagation() {}, ...options,
  });
  return {
    emit, record, bodyClasses, listeners, first, row,
    setTarget(target) { over = target; },
    tick() { [...frames].forEach(([id, fn]) => { frames.delete(id); fn(); }); },
  };
}

test('la molette est passive et un scroll reteste la cible avant le dépôt', () => {
  const f = fixture();
  f.emit('pointerdown');
  f.emit('pointermove', { clientY: 23 });
  assert.equal(f.bodyClasses.size, 0, 'un clic ne commence pas de drag');
  f.emit('pointermove', { clientY: 31 });
  f.tick();
  assert.equal(f.bodyClasses.has('app-pointer-drag-active'), true);
  assert.equal(f.listeners.get('wheel').options.passive, true);
  f.emit('wheel', { preventDefault: () => assert.fail('La molette doit rester native') });
  f.setTarget(f.row('after-scroll'));
  f.emit('scroll');
  f.tick();
  f.emit('pointerup', { clientY: 31 });
  assert.deepEqual(f.record, [['first', 'after-scroll'], 'ended', 'ghost removed']);
  assert.equal(f.bodyClasses.size, 0);
  let blocked = false;
  f.emit('click', { preventDefault: () => { blocked = true; } });
  assert.equal(blocked, true, 'déposer ne déclenche pas l’action de clic de la tuile');
});

test('Placer : la table fournit son portrait, sans clone de la ligne ni défilement du canevas', () => {
  const f = fixture();
  f.first.dataset.pointerGhost = 'none';
  f.first.cloneNode = () => assert.fail('Le portrait doit remplacer la ligne rectangulaire');
  const board = f.row('scene');
  board.closest = selector => selector === '[data-pointer-no-scroll]' ? board : null;
  Object.defineProperty(board, 'scrollHeight', { get: () => assert.fail('La carte gère sa caméra') });
  f.setTarget(board);
  f.emit('pointerdown');
  f.emit('pointermove', { clientY: 41 });
  f.tick();
  f.emit('pointerup', { clientY: 44 });
  assert.deepEqual(f.record, [['first', 'scene'], 'ended']);
  assert.equal(f.bodyClasses.size, 0);
});

test('Escape annule un déplacement et le glisser-déposer non marqué est laissé au navigateur', () => {
  const f = fixture();
  const external = f.row('external');
  f.emit('pointerdown', { target: external });
  f.emit('dragstart', { target: external, isTrusted: true, preventDefault: () => assert.fail('Drag natif externe non intercepté') });
  f.emit('pointermove', { clientY: 35, target: external });
  assert.equal(f.bodyClasses.size, 0);
  f.emit('pointerdown');
  f.emit('pointermove', { clientY: 35 });
  f.emit('keydown', { key: 'Escape' });
  f.emit('pointerup');
  assert.deepEqual(f.record, ['ended', 'ghost removed']);
  assert.equal(f.bodyClasses.size, 0);
});
