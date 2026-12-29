import { _esc as esc } from '../../shared/html.js';
import { confirmModal } from '../../shared/modal.js';
import { sceneBackdrop } from './vtt-scene-utils.js';
import { resolveMapImageUrl } from './vtt-map-library-utils.js';
import { entryPoint } from './vtt-placement.js';
import { planArrival, routeViewers, duplicateTraveler } from './vtt-transition.js';

const percent = (n,total) => (100*n/total)+'%';
const locationStyle = ({col,row,w=1,h=1},page) =>
  `left:${percent(col,page.cols)};top:${percent(row,page.rows)};width:${percent(w,page.cols)};height:${percent(h,page.rows)}`;

// La vignette respecte le repère du quadrillage, y compris si le fond a
// été décalé par le MJ. Les coordonnées lisibles démarrent à 1.
function entryBoard(page) {
  const bg = sceneBackdrop(page.backgroundImages || []);
  const url = bg && resolveMapImageUrl(bg);
  const x = Number(bg?.x) || 0, y = Number(bg?.y) || 0;
  const w = Number(bg?.w) || page.cols, h = Number(bg?.h) || page.rows;
  const size = `--cols:${page.cols};--rows:${page.rows};--ratio:${page.cols/page.rows}`;
  return `<button type="button" class="vt-grid" style="${size}" aria-label="Choisir la case d’arrivée sur la carte">
    ${url ? `<img draggable="false" alt="" src="${esc(url)}" style="${locationStyle({col:x,row:y,w,h},page)}">` : ''}
    <span class="vt-pieces"></span><i class="vt-entry"></i></button>`;
}

export function mountEntry(root,page,initial,notify) {
  const point = entryPoint(page,initial) || entryPoint(page);
  if (!point) {
    root.replaceChildren();
    return null;
  }
  root.innerHTML = `${entryBoard(page)}<div class="vt-fields">
    <strong>Arrivée</strong><small>${page.cols} × ${page.rows} cases</small>
    <label>Colonne<input data-no-dirty-guard name="arrivalX" required type="number" step="1" min="1" max="${page.cols}" value="${point.col+1}"></label>
    <label>Ligne<input data-no-dirty-guard name="arrivalY" required type="number" step="1" min="1" max="${page.rows}" value="${point.row+1}"></label>
    <button type="button" data-middle>Au centre</button>
    </div>`;
  const x = root.querySelector('[name=arrivalX]'), y = root.querySelector('[name=arrivalY]');
  const map = root.querySelector('.vt-grid'), pin = root.querySelector('.vt-entry');
  const read = () => entryPoint(page,{col:x.valueAsNumber-1,row:y.valueAsNumber-1});
  function render() {
    const chosen = read();
    pin.hidden = !chosen;
    if (chosen) pin.style.cssText = locationStyle(chosen,page);
  }
  function place(p) {
    x.value = p.col+1;
    y.value = p.row+1;
    render();
    notify?.();
  }
  x.oninput = y.oninput = () => { render(); notify?.(); };
  map.onclick = e => {
    if (!e.detail) return x.focus();
    const box = map.getBoundingClientRect();
    const col = Math.floor((e.clientX-box.left)*page.cols/box.width);
    const row = Math.floor((e.clientY-box.top)*page.rows/box.height);
    if (entryPoint(page,{col,row})) place({col,row});
  };
  root.querySelector('[data-middle]').onclick = () => place(entryPoint(page));
  render();
  return {read,draw(occupied,moving,plan) {
    map.querySelector('.vt-pieces').innerHTML = occupied.map(p =>
      `<i class="taken" style="${locationStyle(p,page)}"></i>`).join('') + (plan?.targets || []).map((p,i) =>
      `<i class="arriving" style="${locationStyle({...moving[i],...p},page)}">${i+1}</i>`).join('');
  }};
}

// Le même écran est utilisé lors d’une demande de joueur, d’un passage
// libre du MJ et du regroupement. Aucune écriture avant sa confirmation.
export async function confirmTravel({from,page,origin,candidates,actorId,occupied,session,reunite=false}) {
  const hasActor = candidates.some(t => t.id === actorId);
  const fields = candidates.map((t,i) => `<label>
    <input type="checkbox" data-index="${i}"${t.id === actorId ? ' checked disabled' : !hasActor && t.accounts.length ? ' checked' : ''}>
    <span><b>${esc(t.name)}</b><small>${esc(t.label)}</small></span><output></output>
  </label>`).join('');
  const question = confirmModal(`<div class="vt-confirm">
    <div class="vt-to"><span>${reunite ? 'Lieu de rassemblement' : 'Destination'}</span><b>${esc(page.name || 'Sans nom')}</b></div>
    <div class="vt-destination"></div>
    ${reunite ? '<div>Tous les joueurs retrouveront la même scène. Coche les pions à ramener.</div>'
      : `<label>Qui change de scène ?
        <select name="scope">
          <option value="scene">Tous les joueurs de cette scène</option>
          ${fields ? `<option value="group"${hasActor ? ' selected' : ''}>Seulement ceux des pions cochés</option>` : ''}
          <option value="view">Partager la carte sans déplacer les pions</option>
        </select></label>`}
    ${fields ? `<section class="vt-travelers">
      <div><strong>Pions à déplacer</strong>
        <button type="button" data-pick="all">Tous</button>
        <button type="button" data-pick="none">${hasActor ? 'Demandeur seul' : 'Aucun'}</button>
      </div>
      ${fields}</section>` : '<small>Aucun personnage à transférer. Seule la vue des joueurs changera.</small>'}
    <p role="status" data-feedback></p>
  </div>`,{title:reunite ? 'Réunir le groupe' : 'Franchir le passage',compact:true,confirmLabel:'Confirmer',danger:false});
  const root = document.querySelector('#cm-message .vt-confirm');
  const confirm = document.getElementById('cm-confirm');
  const scope = root.querySelector('[name=scope]');
  const picks = [...root.querySelectorAll('input[data-index]')];
  const destination = root.querySelector('.vt-destination');
  const roster = root.querySelector('.vt-travelers');
  const feedback = root.querySelector('[data-feedback]');
  confirm.parentElement.prepend(feedback);
  const entry = mountEntry(destination,page,origin,update);
  let result = null;
  function update() {
    const view = scope?.value === 'view' || !candidates.length;
    const mode = reunite ? 'all' : view ? 'scene' : scope.value;
    if (roster) roster.hidden = view;
    destination.hidden = view;
    const pieces = view ? [] : candidates.filter((_,i) => picks[i].checked);
    const uids = [...new Set(pieces.flatMap(p => p.accounts))];
    const route = routeViewers(session,{from,to:page.id,mode,uids});
    const origin = entry?.read();
    const duplicate = duplicateTraveler(occupied,pieces);
    const plan = pieces.length && origin ? planArrival(page,occupied,pieces,origin) : null;
    const issue = !view && !reunite && !pieces.length ? 'Coche au moins un personnage ou partage la carte sans pions.'
      : mode === 'group' && pieces.some(t => !t.accounts.length) ? 'Un pion coché n’a pas de joueur sur cette scène.'
      : !route ? 'La répartition des joueurs a changé.'
      : duplicate ? duplicate.name + ' aurait deux pions à l’arrivée. Décoche une copie ou garde les pions sur place.'
      : pieces.length && !origin ? 'Choisis une case dans la grille.'
      : pieces.length && !plan ? 'Pas assez de cases libres. Aucun pion ne sera déplacé.'
      : '';
    result = !issue ? {pieces,targets:plan?.targets || [],origin,mode,uids,route} : null;
    confirm.disabled = !!issue;
    confirm.textContent = !pieces.length ? 'Partager la carte' : reunite ? 'Réunir ici' : 'Franchir le passage';
    const split = mode === 'group';
    const hint = split ? `${uids.length} ${uids.length>1?'comptes suivront les pions cochés':'compte suivra la sélection'}. Les autres restent ici.`
      : reunite ? 'Fin de la répartition sur plusieurs scènes.' : 'Les autres scènes ne changent pas.';
    feedback.textContent = issue || [
      plan && pieces.length > 1 ? plan.formation ? 'Formation conservée.' : 'Placement regroupé sur les cases libres.' : '',
      split && candidates.some(t => !pieces.includes(t) && t.accounts.some(uid => uids.includes(uid)))
        ? 'Un joueur laisse aussi un pion ici. Il verra la destination.' : hint,
    ].filter(Boolean).join(' ');
    feedback.classList.toggle('vt-warning',!!issue);
    picks.forEach((input,i) => {
      const index = pieces.indexOf(candidates[i]);
      const target = plan?.targets[index];
      input.parentElement.querySelector('output').textContent = target ?
        `${index+1} · ${target.col+1}, ${target.row+1}` : '';
    });
    entry?.draw(occupied,pieces,plan);
  }
  root.onchange = e => {
    // Cocher le dernier pion ne doit pas embarquer les spectateurs.
    if (scope && e.target.matches('[data-index]') && !e.target.checked) scope.value = 'group';
    update();
  };
  root.onclick = e => {
    const pick = e.target.dataset.pick;
    if (!pick) return;
    for (const input of picks) if (!input.disabled) input.checked = pick === 'all';
    if (!reunite && pick === 'none' && hasActor) scope.value = 'group';
    update();
  };
  update();
  return await question ? result : null;
}
