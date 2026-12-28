// Le bilan est calculé à la demande, hors du cycle temps réel de la table.
import { STATE } from '../../core/state.js';
import { navigate } from '../../core/navigation.js';
import { getDocData, mutateInCol } from '../../data/firestore.js';
import { prepScope } from '../../shared/campaign-prep.js';
import { planningRoute } from '../../shared/campaign-session.js';
import { copyText } from '../../shared/clipboard.js';
import { isFeatureEnabled } from '../../shared/features.js';
import { localDayKey } from '../../shared/format.js';
import { _esc as esc, plural } from '../../shared/html.js';
import { lsJson } from '../../shared/local-storage.js';
import { closeModalDirect, openModal } from '../../shared/modal.js';
import { showNotif } from '../../shared/notifications.js';
import { markSessionPlayed, reviewSession } from '../../shared/session-review.js';
import { loadStats } from '../../shared/stats.js';
import { sessionLink } from '../../shared/table-session.js';
import { requestStatsScope } from '../pages.js';
import { peekTableLoot, _vttToggleLoot } from './vtt-loot.js';
import { VS } from './vtt-state.js';

export function showSessionReview(adventureId, key, context) {
  const uid = STATE.user?.uid;
  const active = () => STATE.isAdmin && uid && STATE.user?.uid === uid && STATE.adventure?.id === adventureId
    && STATE.currentPage === 'vtt' && !VS.session?.live && VS.session?.statsSessionKey === key;
  if (!key || !active() || document.getElementById('modal-overlay')?.classList.contains('show')) return;
  const link = sessionLink(context);
  const scope = prepScope(adventureId, uid);
  const draftKey = scope + 'draft:' + link?.groupId;
  const agenda = isFeatureEnabled('agenda');
  const planned = agenda && link?.agendaKey && link.agendaKey.split('|')[1] <= localDayKey();
  const button = (fn, label, cls = '') => `<button type="button" class="${cls}" data-review="${fn}">${label}</button>`;
  openModal('Bilan de séance', '<div class="vt-review" aria-live="polite">Calcul du bilan…</div>',
    { subtitle:[link?.group,link?.mission].filter(Boolean).join(' · ') || 'Séance libre' });
  const root = document.querySelector('#modal-body .vt-review');
  if (!root) return;
  let review, marked = false;
  const present = () => root.isConnected && active();
  async function render() {
    root.setAttribute('aria-busy', 'true');
    const [stats, stock] = await Promise.allSettled([
      loadStats({throwOnError:true}), peekTableLoot() || getDocData('vtt','loot',{throwOnError:true}),
    ]);
    if (!present()) return;
    root.removeAttribute('aria-busy');
    review = reviewSession(key, stats.value, VS.characters, stock.value);
    const { participants, events, transfers, pending, truncated, text } = review;
    const hasDraft = lsJson.get(draftKey)?.summary?.trim();
    const list = entries => entries.map(s => `<li>${esc(s)}</li>`).join('');
    root.innerHTML = `<header><span>Privé · Actualise si un dernier jet manque.</span>${button('reload','Actualiser')}</header>
      ${stats.status === 'rejected' ? '<p role="alert">Statistiques indisponibles. Tu peux réessayer sans relancer la séance.</p>' : ''}
      <section><h3>Participants détectés · ${participants.length}</h3>
        <p>${esc(participants.join(', ')) || 'Aucune activité enregistrée pour cette partie.'}</p>
        ${events.length ? `<ul>${list(events)}</ul>` : ''}</section>
      <section><h3>Récompenses distribuées</h3>
        ${stock.status === 'rejected' ? '<p role="alert">Butin indisponible.</p>' : transfers.length
          ? `<ul>${list(transfers)}</ul>` : '<p>Aucune distribution identifiée pour cette séance.</p>'}
        ${truncated ? '<small>Historique limité aux 20 dernières opérations du butin.</small>' : ''}
        ${pending.length ? `<p>Encore sur la table : ${esc(plural(pending.length,'lot'))}. ${button('loot','Ouvrir le butin')}</p>` : ''}</section>
      ${planned ? `<section><h3>Agenda</h3>${marked ? 'Séance marquée comme jouée.' : button('played','Marquer le créneau comme joué')}</section>` : ''}
      <footer>${link && text ? button('draft',hasDraft ? 'Ajouter au brouillon privé' : 'Préparer le point de reprise','primary') : ''}
        ${text ? button('copy','Copier') : ''}
        ${isFeatureEnabled('statistiques') && review.rows.length ? button('stats','Voir les statistiques') : ''}
        ${agenda ? button('next','Planifier la suite') : ''}</footer>`;
  }
  function prepareBrief() {
    if (!link || !review.text) return;
    const draft = lsJson.get(draftKey) || {};
    const old = String(draft.summary || '');
    const summary = old.includes(review.text) ? old : [old, review.text].filter(Boolean).join('\n\n');
    if (summary.length > 4000) return showNotif('Le brouillon dépasserait 4 000 caractères. Copie le bilan pour en choisir un extrait.', 'warning');
    if (!lsJson.set(draftKey, { ...draft, summary })) return showNotif('Enregistrement local impossible. Copie le bilan avant de quitter.', 'error');
    closeModalDirect();
    return navigate('dashboard',{sub:'reprise/' + link.groupId + '/editer'});
  }
  async function handle(action, control) {
    if (!present() || !review) return;
    if (action === 'reload') return render();
    if (action === 'copy') {
      const ok = await copyText(review.text);
      if (present()) showNotif(ok ? 'Bilan copié.' : 'Copie impossible.', ok ? 'success' : 'error');
    } else if (action === 'played' && planned && !marked) {
      const saved = await mutateInCol('agenda_session','next',doc => markSessionPlayed(doc,link.agendaKey));
      if (!present()) return;
      if (!saved) return showNotif('Créneau déplacé, déjà joué ou indisponible. Vérifie l’agenda.', 'warning');
      marked = true;
      control.replaceWith('Séance marquée comme jouée.');
    } else if (action === 'draft') return prepareBrief();
    else if (action === 'loot') {
      closeModalDirect();
      if (document.getElementById('vtt-loot-panel')?.dataset.open !== '1') _vttToggleLoot();
    } else if (action === 'stats') {
      closeModalDirect();
      requestStatsScope(key);
      return navigate('statistiques',{sub:'summary'});
    } else if (action === 'next') {
      closeModalDirect();
      return navigate('agenda',{sub:planningRoute(link?.groupId)});
    }
  }
  function failed(error) {
    console.warn('[bilan] séance', error);
    if (present()) showNotif('Bilan indisponible. La séance reste terminée.', 'error');
  }
  let busy = false;
  root.addEventListener('click', async event => {
    const control = event.target.closest('[data-review]');
    if (!control || busy) return;
    busy = control.disabled = true;
    try { await handle(control.dataset.review, control); }
    catch (error) { failed(error); }
    finally { busy = control.disabled = false; }
  });
  render().catch(failed);
}
