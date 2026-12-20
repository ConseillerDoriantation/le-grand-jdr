import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const layout = readFileSync(new URL('../assets/js/core/layout.js', import.meta.url), 'utf8');
const pins = layout.slice(layout.indexOf('const LS_PINS'), layout.indexOf('function _closePinPicker'));

function sidebar(saved) {
  const STATE = { isAdmin: false };
  const enabled = new Set(['story', 'agenda', 'map', 'bastion', 'vtt']);
  const host = {
    children: [],
    insertBefore(item, ref) {
      this.children = this.children.filter(other => other !== item);
      this.children.splice(ref ? this.children.indexOf(ref) : this.children.length, 0, item);
      item.parentElement = this;
    },
  };
  const document = {
    getElementById: id => id === 'sidebar-pins' ? host : null,
    querySelectorAll: () => [], querySelector: () => null,
  };
  const localStorage = {
    getItem: () => saved, setItem(key, value) { assert.equal(key, 'jdr-sidebar-pins'); saved = value; },
  };
  const api = runInNewContext(pins + '\n({ pages: _sidebarPages, read: _readPins, render: _renderSidebarPins, toggle: _togglePin })', {
    STATE, document, localStorage,
    isToggleable: id => id !== 'admin', isFeatureEnabled: id => enabled.has(id),
  });
  for (const id of [...enabled, 'admin']) {
    const slot = {
      prepend(item) {
        host.children = host.children.filter(other => other !== item);
        item.parentElement = this;
      },
    };
    const item = {
      id, classList: { contains: cls => cls === 'admin-only' && id === 'admin' },
      dataset: {}, closest: () => null, removeAttribute() {}, focus() {}, parentElement: slot,
    };
    api.pages.set(id, { id, slot, item });
  }
  return { ...api, host, STATE, enabled, order: () => host.children.map(it => it.id) };
}

test('la barre propose les trois raccourcis initiaux sans réinitialiser une liste vidée', () => {
  assert.deepEqual([...sidebar(null).read()], ['story', 'agenda', 'map']);
  for (const invalid of ['[]', '{', '{}']) assert.deepEqual([...sidebar(invalid).read()], []);
});

test('les épinglés conservent leur ordre et leurs boutons, même après déplacement et retrait', () => {
  const s = sidebar('["bastion","vtt","bastion",null,"absent"]');
  const bastion = s.pages.get('bastion');
  const table = s.pages.get('vtt').item;
  s.render();
  assert.deepEqual(s.order(), ['bastion', 'vtt']);
  assert.equal(s.host.children[0], bastion.item);
  assert.equal(bastion.slot.hidden, true);
  s.render(['vtt', 'bastion']);
  assert.equal(s.host.children[0], table);
  s.toggle('bastion');
  assert.deepEqual(s.order(), ['vtt']);
  assert.equal(bastion.item.parentElement, bastion.slot);
  assert.equal(bastion.slot.hidden, false);
  s.toggle('story');
  assert.deepEqual([...s.read()], ['vtt', 'absent', 'story']);
});

test('changement de rôle ou d’aventure : restaurer seulement les pages accessibles, sans perdre les choix', () => {
  const s = sidebar('["admin","map","story"]');
  s.enabled.delete('map');
  s.render();
  assert.deepEqual(s.order(), ['story']);
  assert.ok(s.pages.get('admin').slot.hidden);
  assert.ok(s.pages.get('map').slot.hidden);
  s.toggle('admin');
  s.toggle('map');
  s.STATE.isAdmin = true;
  s.enabled.add('map');
  s.render();
  assert.deepEqual(s.order(), ['admin', 'map', 'story']);
  s.STATE.isAdmin = false;
  s.render();
  assert.deepEqual(s.order(), ['map', 'story']);
  assert.ok(s.pages.get('admin').slot.hidden);
});
