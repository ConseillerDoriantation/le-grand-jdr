import { STATE } from '../../core/state.js';
import { canControlCharacter } from '../../shared/character-state.js';
import { showNotif } from '../../shared/notifications.js';
import { trainingRules } from './rules.js';
import { trainingHero, startingLayout } from './scenario.js';

export async function openTraining(character, { draft, index } = {}) {
  if (!canControlCharacter(character)) return showNotif('Cette fiche n’est pas sous ton contrôle.', 'error');
  if (document.querySelector('.training-dialog')) return;
  const adventure = STATE.adventure?.id, user = STATE.user.uid;
  const dialog = document.createElement('dialog');
  dialog.className = 'training-dialog';
  dialog.setAttribute('aria-label', 'Terrain d’entraînement privé');
  dialog.innerHTML = `<div class="training-loading"><b role="status">Préparation du terrain…</b>
    <button type="button">Retour à la fiche</button></div>`;
  document.body.append(dialog);
  const close = () => dialog.close();
  const dispose = () => {
    window.removeEventListener('pagehide', close);
    document.removeEventListener('app:page-changed', close);
    document.removeEventListener('app:adventure-changed', close);
    dialog.remove();
  };
  dialog.addEventListener('close', dispose, { once: true });
  dialog.querySelector('button').onclick = close;
  document.addEventListener('app:page-changed', close);
  document.addEventListener('app:adventure-changed', close);
  window.addEventListener('pagehide', close);
  dialog.showModal();

  const fail = err => {
    if (!dialog.open) return;
    console.error('[training] ouverture impossible', err);
    dialog.querySelector('[role=status]').textContent = 'Terrain indisponible. Ta fiche reste intacte.';
    dialog.querySelector('iframe')?.remove();
  };
  try {
    const seed = { ...trainingHero(character, draft, index), theme: document.documentElement.dataset.theme || 'dark',
      rules: await trainingRules() };
    function launch(layout) {
      if (!dialog.open) return;
      if (STATE.adventure?.id !== adventure || STATE.user?.uid !== user || !canControlCharacter(character)) return close();
      dialog.querySelector('iframe')?.remove();
      const frame = document.createElement('iframe');
      frame.title = 'Terrain d’entraînement';
      frame.src = new URL('../../../../training.html', import.meta.url).href;
      frame.addEventListener('load', async () => {
        if (!frame.isConnected || !dialog.open) return;
        try {
          const view = frame.contentWindow;
          if (view.location.href !== frame.src || typeof view.startTraining !== 'function') throw Error('Terrain non chargé');
          await view.startTraining({ ...seed, layout }, { close, restart: launch });
          if (!frame.isConnected || !dialog.open) return;
          frame.classList.add('is-ready');
          view.focus();
        } catch (err) {
          if (frame.isConnected) fail(err);
        }
      }, { once: true });
      dialog.append(frame);
    }
    launch(startingLayout());
  } catch (err) { fail(err); }
}
