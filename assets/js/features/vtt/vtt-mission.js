// Repère de jeu facultatif : seulement pour une table ouverte depuis la Trame.
import { STATE } from '../../core/state.js';
import { getDocData, subscribeCollection, subscribeDoc } from '../../data/firestore.js';
import { isFeatureEnabled } from '../../shared/features.js';
import { _esc } from '../../shared/html.js';
import { storyDay, visibleMission } from '../story-reading.js';
import { showBandPanel } from './vtt-band-panel.js';
import { VS } from './vtt-state.js';
import { tableCheck, checkInvitation } from './vtt-checks.js';
import { requestTableCheck } from './vtt-chat.js';

// Lire uniquement le texte des notes : pas de média, de lien actif ni de commandes
// du document dans la table. Le contenu du template ne rejoint jamais le DOM.
function scenarioSteps(html) {
  const tpl = document.implementation.createHTMLDocument('').createElement('template');
  tpl.innerHTML = html || '';
  const src = tpl.content;
  src.querySelectorAll('script,style,iframe,object,embed,svg,template').forEach(n => n.remove());
  for (const br of src.querySelectorAll('br')) br.replaceWith('\n');
  for (const el of src.querySelectorAll('p,div,li,blockquote,pre,h1,h2,h3,h4,tr')) {
    if (el.localName === 'li') el.prepend('• ');
    el.after('\n');
  }
  for (const td of src.querySelectorAll('th,td')) td.after(' · ');
  const steps = [];
  let title = 'Introduction';
  function add(fragment) {
    const checks = [];
    function render(node) {
      if (node.nodeType === 3) return _esc(node.data.replace(/\u200b/g, ''));
      if (node.nodeType !== 1 && node.nodeType !== 11) return '';
      if (node.matches?.('.htag--dice')) {
        const { skill, stat, dd } = node.dataset;
        const idx = checks.push({ name:skill, stat:stat || '', dd:Number(dd) }) - 1;
        return `<button type="button" class="vmi-check" data-vmi-check="${idx}" aria-expanded="false" title="Demander le jet à la table">${_esc(node.textContent.trim().replace(/\s+/g,' '))}</button>`;
      }
      const text = [...node.childNodes].map(render).join('');
      if (!text || node.nodeType === 11) return text;
      if (node.matches('h1,h2,h3,h4,b,strong,.htag')) return `<strong>${text}</strong>`;
      if (node.matches('em,i')) return `<em>${text}</em>`;
      return text;
    }
    const notes = render(fragment).trim().replace(/\n{3,}/g, '\n\n');
    if (notes || steps.length || title !== 'Introduction') steps.push({ title, notes, checks });
  }
  const range = src.ownerDocument.createRange();
  range.selectNodeContents(src);
  for (const marker of src.querySelectorAll('.hist-scene-marker')) {
    range.setEndBefore(marker);
    add(range.cloneContents());
    title = marker.textContent.trim() || 'Scène sans titre';
    range.setStartAfter(marker);
    range.setEnd(src, src.childNodes.length);
  }
  add(range.cloneContents());
  return steps;
}

function recap(mission) {
  const { acte, axe, lieu, date, titre, description, visibleJoueurs } = mission;
  const when = [lieu, storyDay(date)].filter(Boolean).join(' · ');
  return `<div class="vmi-meta">${_esc([acte || 'Acte I', axe].filter(Boolean).join(' · '))}</div>
    <h4>${_esc(titre || 'Sans titre')}</h4>
    ${visibleJoueurs === false ? '<strong class="vmi-private">Masquée aux joueurs</strong>' : ''}
    <p>${_esc(when)}</p>
    <p class="vmi-copy">${_esc(description || 'Aucun résumé pour cette mission.')}</p>`;
}

export function mountTableMission(band, id) {
  if (!isFeatureEnabled('story')) return;
  const anchor = document.createElement('button');
  anchor.id = 'vtt-mission';
  anchor.className = 'vtt-btn-sm';
  anchor.type = 'button';
  anchor.title = 'Consulter la mission';
  anchor.setAttribute('aria-label', anchor.title);
  anchor.setAttribute('aria-expanded', 'false');
  anchor.setAttribute('aria-controls', 'vtt-band-panel');
  anchor.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 6C8 3 4 4 2 5v14c3-1 6-1 10 1 4-2 7-2 10-1V5c-2-1-6-2-10 1v14"/></svg><span>Mission</span>';
  band.querySelector('#vtt-band-tools').prepend(anchor);

  const adv = STATE.adventure?.id, user = STATE.user?.uid;
  let step = 0;
  anchor.addEventListener('click', () => {
    let stop = null;
    let mission, steps, pending = false;
    const panel = showBandPanel('mission', anchor, 'Mission',
      '<div class="vmi-body" aria-live="polite">Lecture de la mission…</div>', () => stop?.());
    if (!panel) return;
    const body = panel.querySelector('.vmi-body');
    const active = () => panel.isConnected && STATE.adventure?.id === adv &&
      STATE.user?.uid === user && STATE.currentPage === 'vtt' && isFeatureEnabled('story');
    const view = () => {
      body.innerHTML = recap(mission) + `
        <footer>
          <button type="button" data-navigate="story" data-nav-sub="apercu/${_esc(id)}">Revenir à la Trame</button>
          ${STATE.isAdmin ? '<button type="button" class="vtt-band-main" data-vmi-script>Scénario MJ</button>' : ''}
        </footer>`;
    };

    function invite(button, index) {
      const row = body.querySelector('.vmi-request');
      const current = body.querySelector('.vmi-check[aria-expanded=true]');
      current?.setAttribute('aria-expanded', 'false');
      row.hidden = current === button;
      row.replaceChildren();
      if (row.hidden) return;
      button.setAttribute('aria-expanded', 'true');
      const check = tableCheck(steps[step].checks[index], VS.diceSkills);
      if (!check) {
        row.textContent = 'Test introuvable. Vérifie le nom et la caractéristique dans l’éditeur.';
        return;
      }
      row.innerHTML = `<strong>Envoyer au journal de la table</strong>
        <span class="vmi-public" role="status"></span>
        ${check.dd ? `<label><input type="checkbox"> Révéler le DD ${check.dd}</label>` : ''}
        <button type="button" class="vtt-band-main">Envoyer</button>`;
      const send = row.querySelector('button');
      const reveal = row.querySelector('input');
      const sample = row.querySelector('.vmi-public');
      const preview = () => {
        sample.textContent = checkInvitation(check, [check], reveal?.checked)?.text;
      };
      preview();
      reveal?.addEventListener('change', preview);
      send.addEventListener('click', async () => {
        if (!active() || !mission || !STATE.isAdmin || send.disabled) return;
        send.disabled = true;
        if (reveal) reveal.disabled = true;
        send.textContent = 'Envoi…';
        const ok = await requestTableCheck(check, reveal?.checked);
        if (!active() || !send.isConnected) return;
        if (!ok) {
          send.textContent = 'Réessayer';
          send.disabled = false;
          if (reveal) reveal.disabled = false;
        } else {
          row.innerHTML = '<strong role="status">Demande envoyée au journal.</strong>';
          button.focus({ preventScroll:true });
        }
      });
      (reveal || send).focus();
    }

    function showStep() {
      if (!active() || !mission || !STATE.isAdmin) return;
      step = Math.min(step, Math.max(0, steps.length - 1));
      const sequence = steps.length > 1 ? `<div class="vmi-step">
        <button type="button" aria-label="Repère précédent" data-vmi-jump="-1"${step === 0 ? ' disabled' : ''}>‹</button>
        <select aria-label="Repère du scénario">${steps.map((s, i) =>
          `<option value="${i}"${i === step ? ' selected' : ''}>${i+1}. ${_esc(s.title)}</option>`).join('')}</select>
        <button type="button" aria-label="Repère suivant" data-vmi-jump="1"${step+1 === steps.length ? ' disabled' : ''}>›</button>
      </div>` : '';
      const focus = document.activeElement?.dataset.vmiJump;
      const picker = document.activeElement?.matches('.vmi-step select');
      body.innerHTML = `<div class="vmi-meta">${_esc(mission.titre || 'Mission')}</div>
        <strong class="vmi-private">Scénario · MJ uniquement</strong>
        ${sequence || (steps.length ? `<h4>${_esc(steps[step].title)}</h4>` : '')}
        <p class="vmi-copy" tabindex="0">${!steps.length ? 'Aucun scénario rédigé.' : steps[step].notes || 'Ce repère ne contient pas de notes.'}</p>
        <div class="vmi-request" hidden></div>
        <footer>
          <button type="button" data-vmi-summary>Résumé</button>
          <button type="button" data-navigate="histoire" data-nav-sub="${_esc(id)}">Ouvrir l’éditeur</button>
        </footer>`;
      if (picker || focus) {
        const btn = body.querySelector(`[data-vmi-jump="${focus}"]:not(:disabled)`) || body.querySelector('select');
        btn?.focus({ preventScroll:true });
      }
    }

    async function readScenario() {
      if (!active() || !mission || !STATE.isAdmin || pending) return;
      pending = true;
      const btn = body.querySelector('[data-vmi-script]');
      btn.disabled = true;
      btn.textContent = 'Lecture…';
      try {
        const doc = await getDocData('story_histories', id, { throwOnError:true });
        if (!btn.isConnected || !active() || !mission || !STATE.isAdmin) return;
        steps = scenarioSteps(doc?.content);
        showStep();
      } catch (error) {
        console.warn('[vtt] Lecture du scénario impossible', error);
        btn.textContent = 'Réessayer';
        btn.disabled = false;
      } finally { pending = false; }
    }

    body.addEventListener('change', e => {
      if (e.target.matches('select') && steps) {
        step = e.target.selectedIndex;
        showStep();
      }
    });
    body.addEventListener('click', e => {
      if (!active() || !mission) return;
      const command = e.target.closest('button')?.dataset;
      if (!command) return;
      if ('vmiScript' in command) readScenario();
      if ('vmiCheck' in command && steps && STATE.isAdmin) invite(e.target.closest('button'), Number(command.vmiCheck));
      if ('vmiSummary' in command) { steps = null; view(); }
      if (command.vmiJump && steps && STATE.isAdmin) {
        step += Number(command.vmiJump);
        showStep();
      }
    });

    const update = rows => {
      if (!active()) return;
      const item = rows.find(m => m.id === id);
      if (!visibleMission(item, STATE.isAdmin)) {
        mission = steps = null;
        body.textContent = 'Cette mission n’est plus disponible.';
      } else {
        mission = item;
        if (!steps && (!pending || !body.querySelector('[data-vmi-script]'))) view();
      }
    };
    // La Trame est déjà en mémoire après la navigation ordinaire. Sur un lien
    // direct, lire seulement ce document et arrêter l'écoute dès la fermeture.
    stop = subscribeCollection('story', update, { onlyIfLive:true }) ??
      subscribeDoc('story', id, item => update(item ? [item] : []), {
        serverConfirmed:true, onError:() => update([]),
      });
  });
}
