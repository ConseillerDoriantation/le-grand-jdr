import { STATE } from '../core/state.js';
import { commitAdventureCleanup, getCurrentAdventureId, readAdventureCleanupRecords, restoreAdventureRecords } from '../data/firestore.js';
import { keepRecovery, forgetRecovery, recoveryList, recoveryPayload } from './recovery-store.js';
import { kindNames, recoveryChange, recreate } from './recovery-plan.js';
import { showNotif } from './notifications.js';
import { _esc } from './html.js';
import { openModal } from './modal.js';
import { characterHistoryPatch } from './character-history.js';
import { restoreCharacterStatsMirror } from './stats.js';

function scope() {
  const adv = getCurrentAdventureId(), uid = STATE.user?.uid;
  if (!adv || !uid || STATE.adventure?.id !== adv) throw new Error('Choisis d’abord une aventure.');
  return JSON.stringify([adv,uid]);
}
const guard = entry => {
  if (entry.scope !== scope() || (!STATE.isAdmin && entry.kind !== 'spell')) throw new Error('Le compte, les droits ou l’aventure ont changé.');
};

async function forget(entry) {
  try { await forgetRecovery(entry); }
  catch (error) { console.warn('[corbeille] retrait de la copie locale impossible',error); }
}

export async function recoverableDelete(kind, title, tasks, remove) {
  const key = scope();
  guard({scope:key,kind});
  let entry;
  try { entry = await keepRecovery(key,kind,title,tasks); }
  catch (err) {
    console.warn('[corbeille] copie impossible',err);
    throw new Error('Suppression annulée : vérifie que le navigateur autorise le stockage local et dispose d’espace libre.');
  }
  try {
    guard(entry);
    if (await remove() === false) { await forget(entry); return null; }
    return entry;
  } catch (error) {
    await forget(entry);
    throw error;
  }
}

// Le catalogue et la Trame peuvent n'avoir chargé qu'un résumé ou un brouillon.
// On garde la version enregistrée complète, uniquement après confirmation.
export async function trashRecord(col,id) {
  const before = scope();
  guard({scope:before,kind:col});
  if (!['story','shop','npcs'].includes(col)) throw new Error('Type de fiche inconnu.');
  const adv = getCurrentAdventureId();
  const [record, affinities] = await Promise.all([
    readAdventureCleanupRecords(adv,col,{id}),
    col === 'npcs' ? readAdventureCleanupRecords(adv,'npc_affinites',{filter:['npcId','==',id]}) : [],
  ]);
  if (before !== scope() || !record) throw new Error('Cette fiche n’est plus disponible.');
  const tasks = [recreate(col,{ ...record,id }), ...affinities.map(a => recreate('npc_affinites',a))];
  return recoverableDelete(col,record.nom || record.title || record.titre || record.name || kindNames[col],tasks,
    () => commitAdventureCleanup(adv,tasks.map(t => ({col:t.col,id:t.id,type:'delete'})),{label:'Mise à la corbeille'}));
}

const restoring = new Set();
const permitted = {
  characters:['characters','players','npc_affinites','characterMedia','characterPages','characterPortraits','story','quests',
    'achievements','achievements_secret','bastion','bastionInvestments','bastionScopedInvestments','vtt','stats','statsRollups','settings'],
  npcs:['npcs','npc_affinites'], story:['story'], shop:['shop'], spell:['characters','npcs'],
};

export async function recoverEntry(entry) {
  guard(entry);
  if (restoring.has(entry.key)) throw new Error('Restauration déjà en cours.');
  restoring.add(entry.key);
  try {
    const tasks = await recoveryPayload(entry);
    if (!tasks?.length) throw new Error('Cette copie a expiré ou a déjà été restaurée.');
    const isSpell = entry.kind === 'spell';
    if (!tasks.every(t => permitted[entry.kind]?.includes(t.col)) ||
        (isSpell ? tasks.length !== 1 || tasks[0].type !== 'spell' : tasks[0].col !== entry.kind || tasks[0].type !== 'create')) {
      throw new Error('La copie est illisible.');
    }
    const { calcDeckMax } = isSpell ? await import('./char-stats.js') : {};
    guard(entry);
    const uid = STATE.user.uid;
    const adv = getCurrentAdventureId();
    const results = await restoreAdventureRecords(adv,uid,tasks,(task,current,index,remove) => {
      guard(entry);
      if (!STATE.isAdmin && (task.col !== 'characters' || !current ||
          (current.uid !== uid && !current.controlDelegates?.includes(uid)))) {
        throw new Error('Tu ne contrôles plus ce personnage.');
      }
      const op = recoveryChange(task,current,{
        primary:index === 0, remove,
        deckMax:isSpell && task.col === 'characters' && current ? calcDeckMax(current) : undefined,
      });
      if (isSpell && task.col === 'characters') op.data = characterHistoryPatch(current,op.data);
      return op;
    });
    const stats = tasks.findIndex(task => task.type === 'stats');
    if (stats >= 0 && results[stats]) {
      const { charId } = tasks[stats];
      restoreCharacterStatsMirror(adv,charId,results[stats].data[`chars.${charId}`]);
    }
    await forget(entry);
    const skipped = results.filter(r => !r).length;
    if (skipped) showNotif(`Fiche restaurée. ${skipped} référence(s) modifiée(s) ou absente(s) laissée(s) en l’état.`,'info');
    return { data:results[0].data, skipped };
  } finally { restoring.delete(entry.key); }
}

const date = value => new Date(value).toLocaleString('fr-FR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});

export async function openRecovery(onRestore) {
  const key = scope();
  openModal('Corbeille', `<section class="recovery-list">
    <p>${_esc(STATE.adventure?.name || STATE.adventure?.nom || 'Aventure active')} · Tes suppressions des 7 derniers jours, uniquement dans ce navigateur.</p>
    <div role="status">Lecture des copies locales…</div>
  </section>`);
  const box = document.querySelector('#modal-body .recovery-list > div');
  if (!box) return;
  const render = async () => {
    let entries;
    try { entries = (await recoveryList(key)).filter(e => STATE.isAdmin || e.kind === 'spell'); }
    catch (error) {
      console.warn('[corbeille] lecture locale impossible',error);
      box.textContent = 'Stockage local indisponible sur cet appareil.';
      return;
    }
    if (!box.isConnected || key !== scope()) return;
    box.innerHTML = entries.map((entry,i) => `<div class="recovery-row">
      <div><small>${kindNames[entry.kind]} · ${date(entry.at)}</small>
        <strong>${_esc(entry.title)}</strong><small>Expire le ${date(entry.expires)}</small></div>
      <button type="button" class="btn btn-sm" data-recover="${i}">Restaurer</button>
    </div>`).join('') || '<p>Aucun élément à restaurer.</p>';
    box.onclick = async event => {
      const btn = event.target.closest('[data-recover]');
      if (!btn || btn.disabled) return;
      const entry = entries[Number(btn.dataset.recover)];
      box.querySelectorAll('button').forEach(b => { b.disabled = true; });
      btn.textContent = 'Restauration…';
      try {
        const {skipped} = await recoverEntry(entry);
        if (!skipped) showNotif(`${entry.title} : restauration terminée.`,'success');
        onRestore?.();
        await render();
      } catch (error) {
        console.warn('[corbeille] restauration refusée',error);
        showNotif(error.code ? 'Restauration refusée. La copie reste disponible.' : error.message,'error');
        btn.textContent = 'Restaurer';
        box.querySelectorAll('button').forEach(b => { b.disabled = false; });
      }
    };
  };
  await render();
}
