// Atelier MJ commun au bestiaire et à la table. Pas d'écoute ni de
// publication des futures vagues. Seule la vague validée quitte cet écran.
import { STATE } from '../core/state.js';
import { _esc as esc, _norm, normalizeImageUrl, plural } from '../shared/html.js';
import { jsonClone } from '../shared/clone.js';
import { lsJson } from '../shared/local-storage.js';
import { showNotif } from '../shared/notifications.js';
import { openModal, closeModal, confirmModal, setModalCloseGuard } from '../shared/modal.js';
import { getModFromScore } from '../shared/char-stats.js';
import { newEncounter, newWave, waveSize, waveLabel, waveEstimate, encounterFromFile, encounterRewards,
  WAVE_LIMIT, WAVES_LIMIT } from '../shared/encounters.js';

const format = 'grimorium-rencontre-1';
const number = (key,label,value,max,min=1) => `<label>${label}<input type="number" min="${min}" max="${max}" required data-num="${key}" value="${value}"></label>`;
const act = (key,label,attrs='') => `<button type="button" data-do="${key}" ${attrs}>${label}</button>`;
const avatar = b => {
  const img = normalizeImageUrl(b?.imageUrl || b?.photoURL || b?.photo || b?.avatar || b?.portraitUrl || '');
  return img ? `<img loading="lazy" src="${esc(img)}" alt="">` : `<i>${esc(b?.nom?.[0] || '?')}</i>`;
};
const pack = plan => ({...plan,format});
function download(plan) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([JSON.stringify(pack(plan))],{type:'application/json'}));
  link.download = 'rencontre-' + plan.name.replace(/[^\w-]/g,'-') + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href),1000);
}

export function openEncounters({ beasts, selected=[], table=null }) {
  const aid = STATE.adventure?.id, uid = STATE.user?.uid, page = STATE.currentPage;
  if (!aid || !uid || !STATE.isAdmin) return;
  const store = `grimorium:encounters:${aid}:${uid}`;
  const catalog = () => beasts().filter(b => b?.id).sort((a,b) => (a.nom || '').localeCompare(b.nom || '','fr'));
  const models = () => new Map(catalog().map(b => [b.id,b]));
  const saved = () => lsJson.get(store,[]);
  const plans = saved();
  if (!Array.isArray(plans)) return showNotif('Fichier de rencontres illisible.', 'warning');
  if (selected.length > WAVE_LIMIT) return showNotif(`Sélectionne au plus ${WAVE_LIMIT} créatures par vague.`,'info');
  let plan = selected.length || !plans.length ? newEncounter(selected) : jsonClone(plans[0]);
  let original = selected.length ? '' : JSON.stringify(plan);
  let index = 0, filter = '', busy = false, draw = null, mode = 'wave';
  const dirty = () => original !== JSON.stringify(plan);
  const warn = msg => showNotif(msg,'warning');
  const ask = async () => !dirty() || await confirmModal('Les modifications de cette rencontre ne sont pas enregistrées.',
    { title:'Abandonner les modifications ?', confirmLabel:'Abandonner', cancelLabel:'Continuer à préparer' });
  openModal('Rencontres', '<div class="enc-work"></div>', {subtitle:table ? 'Placer une vague sur la scène' : 'Préparer un combat'});
  const root = document.querySelector('#modal-body > .enc-work');
  const current = () => root?.isConnected && document.querySelector('#modal-overlay.show .enc-work') === root &&
    STATE.currentPage === page && uid === STATE.user?.uid && aid === STATE.adventure?.id && STATE.isAdmin && (!table || table.current());
  setModalCloseGuard(() => {
    if (!current()) return false;
    if (busy) return true;
    if (!dirty()) return false;
    ask().then(ok => { if (ok && current()) { original = JSON.stringify(plan); closeModal(); } });
    return true;
  });
  const wave = () => plan.waves[index];
  function write(list) {
    if (!current()) return false;
    if (JSON.stringify(saved()) !== JSON.stringify(plans)) {
      warn('Les rencontres ont changé dans un autre onglet. Exporte ta version avant de rouvrir.');
      return false;
    }
    if (!lsJson.set(store,list)) { warn('Stockage local indisponible. Exporte ta rencontre.'); return false; }
    plans.splice(0,plans.length,...list);
    return true;
  }
  function save() {
    if (!root.querySelector('form').reportValidity()) return false;
    if (!plan.name.trim()) { root.querySelector('[data-name]').focus(); warn('Donne un nom à cette rencontre.'); return false; }
    const empty = plan.waves.findIndex(w => !w.rows.length);
    if (empty >= 0) { index = empty; mode = 'wave'; render(); warn('Ajoute une créature à la vague vide.'); return false; }
    if (!encounterFromFile(pack(plan))) { warn('Vérifie les quantités et les valeurs du groupe.'); return false; }
    plan.name = plan.name.trim();
    const next = [jsonClone(plan), ...plans.filter(p => p.id !== plan.id)];
    if (!write(next)) return false;
    original = JSON.stringify(plan);
    return true;
  }
  function estimate() {
    const out = root.querySelector('[data-estimate]');
    if (!out) return;
    if (!waveSize(wave())) { out.textContent = 'Ajoute une créature pour estimer la première salve.'; return; }
    const stats = waveEstimate(wave(),models(),plan,getModFromScore);
    const notRated = stats.missing + stats.unknown;
    out.innerHTML = `<b>${stats.label}</b><span>${stats.hp} PV ennemis · ${stats.damage.toLocaleString('fr-FR',{maximumFractionDigits:1})} dégâts moyens, soit ${Math.round(100*stats.share)} % des PV du groupe</span>
      ${notRated ? `<small>${plural(notRated,'adversaire')} sans attaque chiffrable.</small>` : ''}`;
  }
  function results() {
    const out = root.querySelector('[data-results]');
    const list = catalog().filter(b => !filter || _norm([b.nom,b.type,b.rang].join(' ')).includes(_norm(filter)));
    out.innerHTML = list.slice(0,60).map(b => act('add', `${avatar(b)}<span><b>${esc(b.nom || 'Créature')}</b><small>${b.type ? esc(b.type) + ' · ' : ''}${esc(b.pvMax ?? '—')} PV · CA ${esc(b.ca ?? '—')}</small></span><strong>+</strong>`, `data-id="${esc(b.id)}"`)).join('')
      || '<small>Aucune créature trouvée.</small>';
    if (list.length > 60) out.insertAdjacentHTML('beforeend','<small>Précise ta recherche pour voir la suite.</small>');
  }
  function roster() {
    const map = models(), w = wave(), onBoard = table?.placed(plan.id,w.id) || [];
    const hidden = onBoard.filter(t => t.visible === false);
    return `<div class="enc-wrow"><input aria-label="Nom de la vague" data-wave-name maxlength="40" value="${esc(w.name)}" placeholder="${waveLabel(index)}">
      ${act('left','←',`aria-label="Avancer cette vague" ${index ? '' : 'disabled'}`)}
      ${act('right','→',`aria-label="Reculer cette vague" ${index+1 < plan.waves.length ? '' : 'disabled'}`)}
      ${plan.waves.length > 1 ? act('cut','Retirer') : ''}</div>
      <input data-note aria-label="Déclencheur ou note privée" maxlength="240" placeholder="Note MJ · ex. quand le chef perd la moitié de ses PV" value="${esc(w.note)}">
      <div class="enc-line"><label><input type="checkbox" data-hidden ${w.hidden ? 'checked':''}> Poser masqués</label>
        <small>${waveSize(w)} / ${WAVE_LIMIT} pions</small></div>
      <div class="enc-members">${w.rows.map((r,i) => {
        const b = map.get(r.beastId);
        return `<div data-idx="${i}">${avatar(b)}<span><b>${esc(b?.nom || r.name)}</b><small>${b ? esc(b.pvMax ?? '—') + ' PV · CA ' + esc(b.ca ?? '—') : 'Fiche introuvable'}</small></span>
          ${act('minus','−','aria-label="Réduire la quantité"')}<input type="number" aria-label="Nombre de ${esc(r.name)}" value="${r.qty}" min="1" max="${WAVE_LIMIT}" data-qty required>
          ${act('plus','+','aria-label="Augmenter la quantité"')}${act('remove','×','aria-label="Retirer de la vague"')}</div>`;
      }).join('') || '<p>Choisis les adversaires dans le bestiaire.</p>'}</div>
      ${onBoard.length ? `<div class="enc-line"><small>Sur la scène : ${onBoard.length} · masqués : ${hidden.length}</small>${hidden.length ? act('reveal','Révéler',`data-ids="${esc(JSON.stringify(hidden.map(t=>t.id)))}"`) : ''}</div>` : ''}
      <div class="enc-party">${number('party','Joueurs',plan.party,50)}${number('hp','PV par PJ',plan.hp,9999)}${number('ca','CA type',plan.ca,99,0)}</div>
      <div data-estimate aria-live="polite"></div><details><summary>Comment estimer le risque ?</summary>
      Une attaque par créature, la plus forte en moyenne contre cette CA. Salve soutenue dès 25 % des PV du groupe, très dangereuse dès 50 %. Hors sorts, critiques, effets et résistances. Chaque vague est évaluée séparément.</details>`;
  }
  function rewards() {
    return `<h3>Butin de la rencontre</h3>
      <div class="enc-line">${number('gold','Or garanti',plan.gold,999999,0)}
      ${act('shop','Ajouter un objet')}</div>
      ${plan.items.map((it,i)=>`<div class="enc-line" data-idx="${i}"><span>${esc(it.nom)}</span><b>× ${it.qty}</b>${act('removeItem','Retirer')}</div>`).join('')}
      <label><input type="checkbox" data-drops ${plan.drops?'checked':''}> Tirer aussi le butin des créatures</label>
      <small>Toutes les vagues de cette rencontre sont incluses, même celles qui n’ont pas été placées.</small>
      ${table ? `<div class="enc-line">${act('draw', draw ? 'Relancer' : 'Tirer le butin')}${draw && (draw.gold || draw.items.length) ? act('deposit','Déposer en réserve MJ','class="enc-primary"') : ''}</div>
        ${draw ? `<div data-estimate><b>${draw.gold} or</b>${draw.items.map(r=>`<span>${esc(r.nom)} × ${r.qty}</span>`).join('') || 'Aucun objet'}</div>` : ''}`
        : '<small>Sur la table, ouvre Placer → Rencontres → Butin pour effectuer le tirage et le vérifier avant dépôt.</small>'}`;
  }
  function render() {
    const known = plans.some(p => p.id === plan.id);
    const isWave = mode === 'wave';
    root.innerHTML = `<form>
      <div class="enc-actions"><select aria-label="Rencontres enregistrées" data-plan>
      ${!known ? '<option value="">Nouvelle rencontre</option>' : ''}
      ${plans.map(p=>`<option value="${esc(p.id)}" ${p.id === plan.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
      ${act('new','Nouvelle')}${act('import','Importer')}${act('export','Exporter')}${known ? act('delete','Supprimer','class="enc-danger"') : ''}
      <input type="file" accept=".json,application/json" hidden data-file></div>
      <input data-name aria-label="Nom de la rencontre" placeholder="Nom de la rencontre" required maxlength="80" value="${esc(plan.name)}">
      <nav aria-label="Vagues et butin">${plan.waves.map((w,i) => act('wave',`${esc(w.name || waveLabel(i))} <small>${waveSize(w)}</small>`,`data-to="${i}" aria-pressed="${isWave && index===i}"`)).join('')}
      ${plan.waves.length < WAVES_LIMIT ? act('addWave','+ Vague') : ''}${act('loot','Butin',`aria-pressed="${!isWave}"`)}</nav>
      <div class="enc-desk">${isWave ? `<aside><input type="search" aria-label="Chercher dans le bestiaire" data-search placeholder="Chercher une créature…" value="${esc(filter)}"><div data-results></div></aside>` : ''}
      <section>${isWave ? roster() : rewards()}</section></div>
      <footer><small>Privé · Sur cet appareil</small>${table?.events ? act('events','Événements de la scène') : ''}${act('save','Enregistrer', !table || !isWave ? 'class="enc-primary"' : '')}
      ${table && isWave ? act('place','Placer la vague','class="enc-primary"') : ''}</footer></form>`;
    if (isWave) { results(); estimate(); }
    root.querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});
  }
  function changeQty(i,qty) {
    const w=wave(), r=w.rows[i];
    if (qty < 1 || waveSize(w) - r.qty + qty > WAVE_LIMIT) {
      warn(`Entre 1 et ${WAVE_LIMIT} pions par vague.`); return;
    }
    r.qty=qty;
    draw=null;
  }
  function start(next, fresh=false) {
    plan=next; original=fresh ? '' : JSON.stringify(plan);
    filter=''; mode='wave'; index=0; draw=null; render();
    if (fresh || !plan.name) root.querySelector('[data-name]').focus();
  }
  root.onsubmit = e => { e.preventDefault(); };
  root.oninput = ({target:t}) => {
    if (busy || !current()) return;
    if (t.hasAttribute('data-search')) { filter = t.value; results(); return; }
    if (t.hasAttribute('data-name')) plan.name = t.value;
    if (t.hasAttribute('data-wave-name')) {
      wave().name = t.value;
      root.querySelector('[data-to][aria-pressed=true]').firstChild.textContent = (t.value || waveLabel(index))+' ';
    }
    if (t.hasAttribute('data-note')) wave().note=t.value;
    if (t.hasAttribute('data-hidden')) wave().hidden=t.checked;
    if (t.dataset.num && t.checkValidity()) {
      plan[t.dataset.num] = t.valueAsNumber;
      if (mode === 'wave') estimate();
    }
  };
  root.onchange = async ({target:t}) => {
    if (busy || !current()) return;
    if (t.hasAttribute('data-plan')) {
      const next = plans.find(p=>p.id === t.value);
      t.value = plans.some(p => p.id === plan.id) ? plan.id : '';
      if (next && await ask() && current()) start(jsonClone(next));
    } else if (t.hasAttribute('data-file')) {
      const file = t.files?.[0];
      if (!file) return;
      t.value = '';
      try {
        const next = file.size < 256000 && encounterFromFile(JSON.parse(await file.text()));
        if (!next) return warn('Fichier de rencontre invalide.');
        if (current() && await ask() && current()) start(next,true);
      } catch { warn('Impossible de lire cette rencontre.'); }
    } else if (t.hasAttribute('data-qty')) {
      const i = Number(t.closest('[data-idx]').dataset.idx);
      if (t.checkValidity()) changeQty(i,t.valueAsNumber);
      t.value = wave().rows[i].qty;
      estimate();
      root.querySelector('.enc-line small').textContent = waveSize(wave()) + ' / ' + WAVE_LIMIT + ' pions';
      root.querySelector('[data-to][aria-pressed=true] small').textContent=waveSize(wave());
    } else if (t.hasAttribute('data-drops') || t.dataset.num === 'gold') {
      if (t.hasAttribute('data-drops')) plan.drops=t.checked;
      if (draw) {
        draw=null;
        root.querySelector('[data-estimate]')?.remove();
        root.querySelector('[data-do=deposit]')?.remove();
        root.querySelector('[data-do=draw]').textContent='Tirer le butin';
      }
    }
  };
  root.onclick = async event => {
    const btn = event.target.closest('[data-do]');
    if (!btn || !current() || busy) return;
    const cmd = btn.dataset.do, w = wave(), i = Number(btn.closest('[data-idx]')?.dataset.idx);
    if (cmd === 'import') return root.querySelector('[data-file]').click();
    if (cmd === 'events' && table?.events) {
      if (await ask() && current()) {
        original = JSON.stringify(plan);
        closeModal();
        table.events();
      }
      return;
    }
    if (cmd === 'new') { if (await ask() && current()) start(newEncounter()); return; }
    if (cmd === 'delete') {
      if (await confirmModal('La rencontre « '+esc(plan.name)+' » sera retirée de cet appareil. Les pions déjà placés restent sur la table.',{title:'Supprimer la rencontre ?',confirmLabel:'Supprimer'})
          && write(plans.filter(p=>p.id !== plan.id))) start(jsonClone(plans[0] || newEncounter()));
      return;
    }
    if (cmd === 'export') {
      if (!encounterFromFile(pack(plan))) return warn('Nomme la rencontre et complète chaque vague avant l’export.');
      return download(plan);
    }
    if (cmd === 'save') {
      if (save()) { render(); showNotif('Rencontre enregistrée.', 'success'); }
      return;
    }
    if (cmd === 'shop') {
      const {openShopPicker} = await import('../shared/shop-picker.js');
      if (!current()) return;
      return openShopPicker({modalMode:'push',title:'Butin garanti',showQtyInput:true,
        alreadyPicked:()=>new Set(plan.items.map(r=>r.itemId)),onPick:(item,{qty})=>{
          if (!current()) return false;
          const old=plan.items.find(it=>it.itemId === item.id);
          if ((!old && plan.items.length >= 30) || qty + (old?.qty || 0) > 999) {
            warn('30 objets différents au maximum, 999 exemplaires chacun.'); return false;
          }
          if (old) old.qty+=qty;
          else plan.items.push({itemId:item.id, qty,nom:item.nom || 'Objet'});
          draw=null; render();
        }});
    }
    if (cmd === 'place' || cmd === 'reveal' || cmd === 'deposit') {
      if (!table || !current() || (dirty() && !save())) return;
      if (cmd === 'place' && table.placed(plan.id,w.id).length && !await confirmModal('Des pions de cette vague sont déjà sur la scène. Ajouter un nouvel exemplaire de la vague ?', {title:'Replacer la vague ?',confirmLabel:'Ajouter'})) return;
      if (cmd === 'deposit' && (!draw || !await confirmModal('Ce tirage sera ajouté au stock existant. Rien ne sera distribué automatiquement.', {title:'Déposer dans la réserve MJ ?',confirmLabel:'Déposer'}))) return;
      if (!current()) return;
      busy=true;
      btn.disabled=true;
      try {
        if (cmd === 'place') {
          if (table.place(plan,w)) { busy=false; closeModal(); }
        } else if (cmd === 'reveal') {
          await table.reveal(plan.id,w.id,JSON.parse(btn.dataset.ids));
          if (current()) render();
        } else {
          await table.deposit(draw);
          draw=null;
          if (current()) { render(); showNotif('Butin ajouté à la réserve MJ.', 'success'); }
        }
      } catch (error) {
        const missing = error?.missingDrop && draw?.items.find(it => it.itemId === error.missingDrop);
        if (missing && current()) {
          const hint = plan.items.some(it => it.itemId === missing.itemId)
            ? 'Retire cet article du butin garanti ou remplace-le.' : 'Vérifie le butin des créatures.';
          const out = root.querySelector('[data-estimate]');
          if (out) {
            const note = out.querySelector('[role=alert]') || document.createElement('small');
            note.setAttribute('role','alert');
            note.textContent = `Aucun dépôt. « ${missing.nom} » est introuvable en boutique. ${hint}`;
            out.prepend(note);
            return;
          }
        }
        console.warn('[rencontres] action sur la table',error);
        if (current()) warn('Action impossible. Vérifie la scène et les fiches liées.');
      } finally { busy=false; btn.disabled=false; }
      return;
    }
    const before = JSON.stringify(plan);
    if (cmd === 'loot') mode='loot';
    if (cmd === 'draw') {
      if (!root.querySelector('form').reportValidity()) return;
      draw = encounterRewards(plan,models());
      if (!draw) warn('Une créature manque. Corrige la composition ou décoche son butin.');
    }
    if (cmd === 'removeItem') plan.items.splice(i,1);
    if (cmd === 'addWave' && plan.waves.length < WAVES_LIMIT) {
      mode='wave'; index=plan.waves.length; plan.waves.push(newWave(index));
    }
    if (cmd === 'wave') { mode='wave'; index=Number(btn.dataset.to); }
    if (cmd === 'cut' && plan.waves.length > 1) {
      if (w.rows.length && !await confirmModal('Retirer cette vague et ses créatures de la préparation ?', {title:'Retirer la vague ?',confirmLabel:'Retirer'})) return;
      if (!current()) return;
      plan.waves.splice(index,1);
      index = Math.max(0,index-1);
    }
    if (cmd === 'left' || cmd === 'right') {
      const to = index + (cmd === 'left' ? -1 : 1);
      if (!plan.waves[to]) return;
      plan.waves.splice(index,1);
      plan.waves.splice(to,0,w);
      index=to;
    }
    if (cmd === 'add') {
      if (waveSize(w) >= WAVE_LIMIT) return warn('Cette vague est pleine.');
      const b = models().get(btn.dataset.id);
      if (!b) return warn('Créature introuvable.');
      const old = w.rows.find(r => r.beastId === b.id);
      if (old) old.qty++;
      else w.rows.push({beastId:b.id,name:b.nom || 'Créature',qty:1});
    }
    if (cmd === 'remove') w.rows.splice(i,1);
    if (cmd === 'minus' || cmd === 'plus') changeQty(i,w.rows[i].qty + (cmd === 'plus' ? 1 : -1));
    if (JSON.stringify(plan) !== before) draw=null;
    const top = root.querySelector('[data-results]')?.scrollTop || 0;
    const desk = root.querySelector('.enc-desk section')?.scrollTop || 0;
    render();
    if (isFinite(top) && root.querySelector('[data-results]')) root.querySelector('[data-results]').scrollTop=top;
    if (['remove','minus','plus'].includes(cmd)) root.querySelector('.enc-desk section').scrollTop=desk;
  };
  render();
}
