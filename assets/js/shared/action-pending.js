// ══════════════════════════════════════════════════════════════════════════════
// action-pending.js — État « action en cours » d'un bouton + événement de fin.
//
// Source unique pour les trois dispatchers d'actions (core/actions.js,
// shared/scoped-actions.js, features/vtt/vtt.js), qui en avaient chacun une
// copie identique.
//   setActionPending(el)   → désactive l'élément, aria-busy, classes CSS
//                            `is-action-pending` (+ `-visible` après 180 ms)
//   clearActionPending(el) → restaure l'état d'origine (disabled compris)
//   dispatchActionSettled  → émet `app:action-settled` sur document
// ══════════════════════════════════════════════════════════════════════════════

const VISIBLE_DELAY_MS = 180;

/** Marque l'élément comme occupé. Renvoie false s'il l'était déjà. */
export function setActionPending(el) {
  if (!el || el.dataset.actionPending === 'true') return false;
  el.dataset.actionPending = 'true';
  el.dataset.pendingWasDisabled = el.disabled ? 'true' : 'false';
  el.setAttribute('aria-busy', 'true');
  // Désactiver le bouton qui ouvre une fenêtre après un import lui retire
  // le focus avant qu’elle puisse retenir où le rendre. Le dispatcher filtre
  // déjà les doubles clics sur data-action-pending.
  if ('disabled' in el && el.dataset.actionKeepFocus === undefined) el.disabled = true;
  el.classList.add('is-action-pending');
  el._pendingTimer = setTimeout(() => {
    if (el.dataset.actionPending === 'true') el.classList.add('is-action-pending-visible');
  }, VISIBLE_DELAY_MS);
  return true;
}

/** Rend l'élément à son état d'avant `setActionPending`. */
export function clearActionPending(el) {
  clearTimeout(el?._pendingTimer);
  if (!el || el.dataset.actionPending !== 'true') return;
  delete el._pendingTimer;
  if ('disabled' in el && el.dataset.actionKeepFocus === undefined && el.dataset.pendingWasDisabled !== 'true') el.disabled = false;
  delete el.dataset.pendingWasDisabled;
  delete el.dataset.actionPending;
  el.removeAttribute('aria-busy');
  el.classList.remove('is-action-pending', 'is-action-pending-visible');
}

/** Émet `app:action-settled` ({ element, action, ok, error }) sur document. */
export function dispatchActionSettled(el, action, ok, error = null) {
  if (typeof document.dispatchEvent !== 'function' || typeof CustomEvent !== 'function') return;
  document.dispatchEvent(new CustomEvent('app:action-settled', {
    detail: { element: el, action, ok, error },
  }));
}

/**
 * Exécute un handler d'action : état « en cours » le temps d'une promesse,
 * événement de fin, et échec signalé (console + toast) au lieu d'un rejet muet.
 * @param {Function} handler      (el, event) => any
 * @param {object}   opts
 * @param {string}   opts.tag     préfixe des logs console (ex. 'action')
 * @param {boolean} [opts.pending=true] afficher l'état « en cours » si promesse
 */
export function runActionHandler(handler, el, event, action, { tag, pending = true }) {
  const fail = (error) => {
    console.error(`[${tag}] ${action}`, error);
    dispatchActionSettled(el, action, false, error);
    import('./notifications.js')
      .then(({ showNotif }) => showNotif('Action impossible — voir la console.', 'error'))
      .catch(() => {});
  };
  try {
    const output = handler(el, event);
    if (output && typeof output.then === 'function') {
      if (pending) setActionPending(el);
      Promise.resolve(output)
        .then(result => dispatchActionSettled(el, action, result !== false))
        .catch(fail)
        .finally(() => clearActionPending(el));
    } else {
      dispatchActionSettled(el, action, output !== false);
    }
  } catch (error) {
    fail(error);
  }
}
