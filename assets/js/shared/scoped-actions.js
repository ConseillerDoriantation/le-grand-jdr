// ══════════════════════════════════════════════════════════════════════════════
// scoped-actions.js — Délégation d'événements scopée par préfixe.
//
// Mutualise le boilerplate identique qui était dupliqué dans shop / bestiary /
// players. Une seule paire de listeners capture (click + input + change) par
// préfixe, idempotente.
//
//   const handlers = {};
//   bindScopedActions('sh', handlers);   // bind une seule fois
//   Object.assign(handlers, { open: (el, e) => … });  // peut être peuplé après
//
// Le HTML porte :
//   data-{prefix}-action="open"   → handlers.open(el, event)
//   data-{prefix}-on="input"      → (optionnel) ne réagit qu'à ce type d'event
//
// NB : le VTT a son propre dispatcher (data-vtt-fn + registre VTT_ACTIONS +
// parsing d'arguments) volontairement non mutualisé ici ; seul l'état « en
// cours » est partagé (action-pending.js).
// ══════════════════════════════════════════════════════════════════════════════

import { runActionHandler } from './action-pending.js';

const _bound = new Set();

// Seuls les clics affichent l'état « en cours » (une saisie ne bloque pas le champ).
const _runScopedHandler = (fn, el, event, action) =>
  runActionHandler(fn, el, event, action, { tag: 'scoped-action', pending: event.type === 'click' });

export function bindScopedActions(prefix, handlers) {
  if (_bound.has(prefix)) return;
  _bound.add(prefix);

  // dataset camelCase : data-sh-action → dataset.shAction, data-sh-on → dataset.shOn
  const actionKey = `${prefix}Action`;
  const onKey     = `${prefix}On`;
  const selector  = `[data-${prefix}-action]`;

  const dispatch = (e) => {
    const el = e.target.closest(selector);
    if (!el) return;
    // Laisse la navigation globale traiter Ctrl/⌘+clic comme un vrai lien.
    // Le listener scopé est en capture : sans cette garde, il ouvrirait aussi
    // la fiche dans l'onglet courant avant que le nouvel onglet soit créé.
    if (e.type === 'click' && (e.ctrlKey || e.metaKey)
      && el.closest('[data-nav-sub],[data-navigate]')) return;
    const action = el.dataset[actionKey];
    const fn = handlers[action];
    if (typeof fn !== 'function') return;
    // Filtre par type d'événement si data-{prefix}-on est précisé (ex: "input")
    const on = el.dataset[onKey];
    if (on && on !== e.type) return;
    if (el.dataset.actionPending === 'true') return;
    _runScopedHandler(fn, el, e, `${prefix}:${action}`);
  };

  document.addEventListener('click',  dispatch, true);
  document.addEventListener('input',  dispatch, true);
  document.addEventListener('change', dispatch, true);
}
