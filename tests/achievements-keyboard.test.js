import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { isTypingTarget } from '../assets/js/shared/typing-target.js';

const source = readFileSync(new URL('../assets/js/features/achievements.js', import.meta.url), 'utf8');

function lightbox() {
  const teardown = source.slice(source.indexOf('function _achClearLightboxKeyHandler()'), source.indexOf('function _achLightboxStripHtml('));
  const handler = source.slice(source.indexOf('_achLightboxKeyHandler = (e) =>'), source.indexOf('document.body.appendChild(overlay);', source.indexOf('_achLightboxKeyHandler = (e) =>')));
  const listeners = new Set(), cleared = [], actions = [];
  const overlay = new EventTarget();
  overlay.isConnected = true;
  overlay.remove = () => { overlay.isConnected = false; };
  const document = {
    addEventListener: (type, cb) => { if (type === 'keydown') listeners.add(cb); },
    removeEventListener: (type, cb) => { if (type === 'keydown') listeners.delete(cb); },
    getElementById: id => id === 'ach-lightbox' && overlay.isConnected ? overlay : null,
  };
  const dismiss = runInNewContext(`
    let _achLightboxKeyHandler = null, _achSlideshowTimer = 17, _achLightboxReturnId = 'card';
    ${teardown}
    ${handler}
    _achDismissLightbox;
  `, { document, overlay, Event, isTypingTarget, clearTimeout: id => cleared.push(id),
    _achToggleSlideshow: () => actions.push('slideshow'), close: () => actions.push('close'),
    prevItem: { id: 'prev' }, nextItem: { id: 'next' }, _achOpenLightbox: id => actions.push(id),
  });
  return { overlay, listeners, cleared, actions, dismiss };
}

function press(handler, key, target = null) {
  const event = { key, target, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
  handler(event);
  return event.defaultPrevented;
}

test('la visionneuse laisse passer les espaces et les flèches dans une description', () => {
  const { overlay, listeners, actions } = lightbox();
  const [handler] = listeners;
  const textarea = { nodeType: 1, closest: selector => selector.includes('textarea') ? textarea : null };
  assert.equal(press(handler, ' ', textarea), false);
  assert.equal(press(handler, 'ArrowLeft', textarea), false);
  assert.deepEqual(actions, []);
  assert.equal(press(handler, ' '), true, 'le raccourci reste actif dans la visionneuse');
  assert.equal(press(handler, 'ArrowRight'), true);
  overlay.remove();
  assert.equal(press(handler, ' '), false, 'une visionneuse démontée ne capte plus la frappe');
  assert.deepEqual(actions, ['slideshow', 'next']);
});

test('ouvrir l’éditeur coupe le diaporama et désabonne le clavier de la visionneuse', () => {
  assert.match(source, /function editAchievement\(id\)\s*\{[\s\S]*?openAchievementModal\(id\);/);
  assert.match(source, /function openAchievementModal\(id = null, preset = \{\}\)\s*\{\s*_achDismissLightbox\(\);/);
  const { overlay, listeners, cleared, dismiss } = lightbox();
  dismiss();
  assert.equal(overlay.isConnected, false);
  assert.equal(listeners.size, 0);
  assert.deepEqual(cleared, [17]);
});
