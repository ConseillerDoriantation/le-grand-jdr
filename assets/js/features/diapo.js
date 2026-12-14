// ══════════════════════════════════════════════════════════════════════════════
// DIAPO.JS — Page « Diapo » : diaporama interactif plein écran (aventures Premium).
//
// Le MJ compose un diaporama (système free-page : multi-diapos, images, formes,
// tableaux, graphiques, interactivité — liens, fenêtres, navigation, audio,
// étiquettes, diapos protégées). Les joueurs le PARCOURENT (navigation + inter-
// activité) mais ne peuvent pas le modifier.
//
// Premium : la page est togglable et hors FREE_FEATURES → isPremiumFeature =
// vrai (garde faite par core/navigation.js). Édition : STATE.isAdmin (MJ) ; la
// vraie protection = règle Firestore diapo/{id} (écriture MJ).
// Stockage : diapo/main → { page } (doc dédié, budget 1 Mo propre).
// ══════════════════════════════════════════════════════════════════════════════
import { STATE } from '../core/state.js';
import PAGES from './pages.js';
import { registerActions } from '../core/actions.js';
import { getDocData, saveDoc } from '../data/firestore.js';
import { showNotif } from '../shared/notifications.js';
import { confirmModal } from '../shared/modal.js';
import {
  freePageEditorHtml, bindFreePageEditor, getFreePageData,
  renderFreePageHtml, hasFreePage, hasUnsavedFreePageChanges, fitFreePageToDoc,
} from '../shared/free-page.js';

const DOC_ID = 'main';
let _editing = false;
let _deck = null;

// Firestore plafonne un doc à 1 048 576 octets ; le diaporama a son doc dédié.
const SAFE_BYTES = 1_000_000;

async function renderDiapo() {
  const content = document.getElementById('main-content');
  if (!content) return;
  const adventure = STATE.adventure?.id;
  _editing = false;
  _deck = null;
  try {
    const doc = await getDocData('diapo', DOC_ID);
    if (STATE.currentPage !== 'diapo' || STATE.adventure?.id !== adventure) return;
    _deck = doc?.page || null;
    _paintDiapo(content);
  } catch (err) {
    if (STATE.currentPage !== 'diapo' || STATE.adventure?.id !== adventure) return;
    // Un échec de lecture n'est pas une présentation vide que le MJ peut écraser.
    console.warn('[diapo] chargement', err);
    content.innerHTML = `<div class="diapo-empty" role="alert">
      <p>Impossible de charger le diaporama.</p>
      <button type="button" class="dp-button" data-action="diapoReload">Réessayer</button>
    </div>`;
  }
}

function _paintDiapo(content = document.getElementById('main-content')) {
  if (!content || STATE.currentPage !== 'diapo') return;
  content.innerHTML = _renderShell();
  if (_editing) bindFreePageEditor(document.getElementById('diapo-root'));
}

function _renderShell() {
  const isAdmin = STATE.isAdmin;
  if (_editing && isAdmin) {
    return `<div class="diapo-shell is-editing" id="diapo-root" data-free-page-shell>
      <div class="diapo-topbar">
        <div class="diapo-title">Composition</div>
        <div class="diapo-actions">
          <span class="diapo-save-status" data-free-page-save-status role="status">Tout est enregistré</span>
          <button type="button" class="dp-button" data-action="diapoCancel">Annuler</button>
          <button type="button" class="dp-button is-primary" data-action="diapoSave" data-free-page-save title="Enregistrer (Ctrl+S)">
            Enregistrer <kbd>Ctrl S</kbd>
          </button>
        </div>
      </div>
      ${freePageEditorHtml({ id: 'diapo-editor', page: _deck })}
    </div>`;
  }

  const hasContent = hasFreePage(_deck);
  return `<div class="diapo-shell" id="diapo-root">
    ${hasContent ? `<div class="diapo-topbar">
      <div class="diapo-title">Présentation</div>
      <div class="diapo-actions">
        ${isAdmin ? '<button type="button" class="dp-button" data-action="diapoEdit">Modifier</button>' : ''}
        <button type="button" class="dp-button is-primary" data-action="diapoFullscreen" title="Présenter en plein écran">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5"/></svg>
          Plein écran
        </button>
      </div>
    </div>` : ''}
    <div class="diapo-stage" id="diapo-stage">
      ${hasContent
        ? renderFreePageHtml({ page: _deck, className: 'diapo-reader', keyboard: true })
        : `<div class="diapo-empty">
            <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M2 4h20M4 4v13h16V4M12 17v4M8 21h8M8 13l3-3 2 2 3-4"/></svg>
            <h2>Pas encore de diaporama</h2>
            ${isAdmin ? `<p>Réunis textes, illustrations et cartes pour les présenter à la table.</p>
              <button type="button" class="dp-button is-primary" data-action="diapoEdit">Créer le diaporama</button>`
              : '<p>La présentation du MJ apparaîtra ici.</p>'}
          </div>`}
    </div>
  </div>`;
}

function diapoEdit() {
  if (!STATE.isAdmin) return;
  _editing = true;
  _paintDiapo();
}

function diapoFullscreen() {
  const stage = document.getElementById('diapo-stage');
  if (!stage) return;
  if (document.fullscreenElement) { document.exitFullscreen?.(); return; }
  try { stage.requestFullscreen?.().catch(() => showNotif('Plein écran indisponible.', 'info')); }
  catch { showNotif('Plein écran indisponible.', 'info'); }
}

async function diapoCancel() {
  const editor = document.getElementById('diapo-editor');
  if (hasUnsavedFreePageChanges(editor)) {
    const confirmed = await confirmModal(
      'Des modifications ne sont pas enregistrées. Quitter l’éditeur les supprimera.',
      {
        title: 'Modifications non enregistrées',
        confirmLabel: 'Quitter sans enregistrer',
        cancelLabel: 'Continuer la modification',
        danger: true,
        icon: '⚠️',
      }
    );
    if (!confirmed) return;
  }
  if (!editor?.isConnected) return;
  _editing = false;
  _paintDiapo();
}

async function diapoSave() {
  if (!STATE.isAdmin) return;
  const editor = document.getElementById('diapo-editor');
  const adventure = STATE.adventure?.id;
  const page = getFreePageData(editor);
  if (!page) return showNotif('Éditeur de diaporama indisponible.', 'error');
  const fit = await fitFreePageToDoc(page, SAFE_BYTES);
  if (!editor.isConnected || STATE.adventure?.id !== adventure) return;
  if (!fit.fitted) {
    return showNotif(`Ce diaporama est trop lourd (~${Math.round(fit.bytes / 1024)} Ko pour une limite de ~${Math.round(SAFE_BYTES / 1024)} Ko). Retire une image ou une diapo.`, 'error');
  }
  try {
    await saveDoc('diapo', DOC_ID, { page: fit.page, updatedAt: Date.now() });
  } catch (e) {
    console.error('[diapo save]', e);
    const denied = String(e?.code || '') === 'permission-denied' || /permission|denied|insufficient/i.test(String(e?.message || ''));
    return showNotif(denied
      ? 'Écriture refusée : déploie la règle Firestore « diapo » (voir docs/firestore-rules.md).'
      : 'Le diaporama n’a pas pu être enregistré.', 'error');
  }
  if (STATE.adventure?.id !== adventure || !editor.isConnected) return;
  _deck = fit.page;
  if (JSON.stringify(getFreePageData(editor)) !== JSON.stringify(page)) {
    return showNotif('Diaporama enregistré. Les dernières modifications restent à enregistrer.', 'info');
  }
  _editing = false;
  if (fit.shrunk) showNotif('Images recompressées pour tenir dans la limite Firestore.', 'info');
  showNotif('Diaporama enregistré.', 'success');
  _paintDiapo();
}

PAGES.diapo = renderDiapo;

registerActions({
  diapoReload:     () => renderDiapo(),
  diapoEdit:       () => diapoEdit(),
  diapoCancel:     () => diapoCancel(),
  diapoSave:       () => diapoSave(),
  diapoFullscreen: () => diapoFullscreen(),
});
