import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminHeading, mountAdminList } from '../assets/js/shared/admin-ui.js';
import { setActionPending, clearActionPending } from '../assets/js/shared/action-pending.js';

test('ouverture différée : conserver le focus sans autoriser un second déclenchement', () => {
  const btn = {
    dataset: { actionKeepFocus: '' }, disabled: false,
    setAttribute() {}, removeAttribute() {}, classList: { add() {}, remove() {} },
  };
  assert.equal(setActionPending(btn), true);
  assert.equal(btn.disabled, false);
  assert.equal(setActionPending(btn), false);
  clearActionPending(btn);
  assert.equal(btn.dataset.actionPending, undefined);
  delete btn.dataset.actionKeepFocus;
  assert.equal(setActionPending(btn), true);
  assert.equal(btn.disabled, true);
  clearActionPending(btn);
  assert.equal(btn.disabled, false);
});

test('bandeau MJ : échappe les textes et garde la fermeture propre à l’éditeur', () => {
  const normal = adminHeading('shield', 'A & B', '<b>Exemple</b>');
  assert.match(normal, /<h2>A &amp; B<\/h2>/);
  assert.match(normal, /<p>&lt;b&gt;Exemple&lt;\/b&gt;<\/p>/);
  assert.match(normal, /data-action="close-modal" aria-label="Fermer"/);
  const specific = adminHeading('layers', 'Artisanat', '', 'data-action="_artCfgClose"', '<button>Simuler</button>');
  assert.match(specific, /<button>Simuler<\/button>/);
  assert.match(specific, /data-action="_artCfgClose"/);
  assert.doesNotMatch(specific, /data-action="close-modal"/);
});

test('sélecteur mobile MJ : la recherche garde la liste ouverte, un choix revient en haut du formulaire', t => {
  const previous = globalThis.document;
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  let toggle, open, choose;
  const attributes = new Map();
  const pane = { scrollTop: 140 };
  const row = { closest: selector => selector === '[data-select]' ? row : null };
  const list = {
    before: el => { toggle = el; },
    addEventListener: (_, listener) => { choose = listener; },
    contains: el => el === row,
    querySelector: () => null,
    nextElementSibling: pane,
  };
  globalThis.document = {
    activeElement: row,
    getElementById: id => id === 'choices' ? list : null,
    createElement: () => ({
      addEventListener: (_, listener) => { open = listener; },
      setAttribute: (key, value) => attributes.set(key, value),
      getAttribute: key => attributes.get(key),
      focus: () => { document.activeElement = toggle; },
    }),
  };
  mountAdminList('choices', 'Choisir', '[data-select]');
  assert.equal(attributes.get('aria-controls'), 'choices');
  assert.equal(attributes.get('aria-expanded'), 'false');
  open();
  choose({ target: { closest: () => null } });
  assert.equal(attributes.get('aria-expanded'), 'true');
  assert.equal(pane.scrollTop, 140);
  choose({ target: row });
  assert.equal(attributes.get('aria-expanded'), 'false');
  assert.equal(pane.scrollTop, 0);
  assert.equal(document.activeElement, toggle);
  // La création peut déjà avoir placé le curseur dans le nouveau champ.
  open();
  document.activeElement = pane;
  choose({ target: row });
  assert.equal(document.activeElement, pane);
});
