// ══════════════════════════════════════════════════════════════════════════════
// SAVE-STATUS — Bandeau global « sauvegarde non enregistrée »
// ──────────────────────────────────────────────────────────────────────────────
// Les erreurs d'écriture passent déjà par notifySaveError → un toast de ~6 s.
// Mais sous quota Firestore (resource-exhausted) ou permission-denied, l'écriture
// échoue VRAIMENT et le joueur peut rater le toast : il croit son action
// enregistrée alors qu'elle sera perdue au rechargement. Ce bandeau PERSISTE
// jusqu'à ce que le joueur recharge ou le ferme — justement parce que la donnée
// a pu être perdue : il ne disparaît pas tout seul.
//
// Découplé : notifySaveError émet `app:data-write-failed` (aucun import croisé) ;
// ce module écoute. L'état est pur (createSaveAlertState) → testable sans DOM.
// ══════════════════════════════════════════════════════════════════════════════
import { _esc } from './html.js';

// Contrôleur d'état pur (sans DOM), testable.
//  - fail  : une écriture a échoué → bandeau alarmant (efface l'état « reprise »).
//  - recover: une écriture a RÉUSSI après un échec → on garde le bandeau (la
//    donnée perdue reste signalée) mais adouci (« les sauvegardes ont repris »).
//  - dismiss: le joueur ferme → tout remis à zéro.
export function createSaveAlertState() {
  let count = 0;
  let lastCode = '';
  let recovered = false;
  return {
    fail(code = '') { count += 1; if (code) lastCode = String(code); recovered = false; return this.get(); },
    recover() { if (count > 0) recovered = true; return this.get(); },
    dismiss() { count = 0; lastCode = ''; recovered = false; return this.get(); },
    get() { return { count, lastCode, recovered, open: count > 0 }; },
  };
}

const _state = createSaveAlertState();
let _el = null;
let _bound = false;

function _mount() {
  if (_el || typeof document === 'undefined' || !document.body) return;
  _el = document.createElement('div');
  _el.id = 'save-alert';
  _el.className = 'save-alert';
  _el.setAttribute('role', 'alert');
  _el.setAttribute('aria-live', 'assertive');
  document.body.appendChild(_el);
}

function _render() {
  _mount();
  if (!_el) return;
  const s = _state.get();
  if (!s.open) { _el.classList.remove('show'); _el.classList.remove('recovered'); _el.innerHTML = ''; return; }
  _el.classList.toggle('recovered', s.recovered);
  const headline = s.recovered ? 'Sauvegardes reprises' : `Sauvegarde non enregistrée${s.count > 1 ? ` (${s.count})` : ''}`;
  const detail = s.recovered
    ? 'Les écritures repassent. Certaines de tes actions précédentes ont pu être perdues — recharge pour vérifier.'
    : `Une modification n'a pas pu être écrite${s.lastCode ? ` · ${_esc(s.lastCode)}` : ''}. Tes dernières actions ne sont peut-être pas sauvegardées — recharge pour vérifier.`;
  _el.innerHTML =
    `<span class="save-alert-ico" aria-hidden="true">${s.recovered ? '↻' : '⚠️'}</span>` +
    `<span class="save-alert-txt"><b>${headline}</b><small>${detail}</small></span>` +
    '<button type="button" class="save-alert-reload">↻ Recharger</button>' +
    '<button type="button" class="save-alert-x" aria-label="Ignorer" title="Ignorer">×</button>';
  _el.querySelector('.save-alert-reload')?.addEventListener('click', () => { try { location.reload(); } catch { /* noop */ } });
  _el.querySelector('.save-alert-x')?.addEventListener('click', () => { _state.dismiss(); _render(); });
  _el.classList.add('show');
}

// À appeler une fois au bootstrap. Un échec lève le bandeau (alarmant) ; une
// écriture réussie APRÈS un échec l'adoucit (« reprises ») sans le fermer — la
// donnée perdue reste signalée jusqu'à une action explicite (recharger/fermer).
export function initSaveStatus() {
  if (_bound || typeof document === 'undefined') return;
  _bound = true;
  document.addEventListener('app:data-write-failed', (event) => {
    _state.fail(event?.detail?.code || '');
    _render();
  });
  document.addEventListener('app:data-written', () => {
    // Ne re-rend que si le bandeau est ouvert et pas déjà en mode « reprise ».
    const before = _state.get();
    if (!before.open || before.recovered) return;
    _state.recover();
    _render();
  });
}
