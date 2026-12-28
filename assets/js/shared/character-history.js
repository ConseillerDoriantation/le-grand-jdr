// Trace courte et bornée jointe à l'écriture de la fiche. Les mouvements
// d'inventaire ont déjà leur journal ; ne pas les compter une deuxième fois.
import { _norm, utf8Length } from './html.js';
import { sameJsonData } from './clone.js';
import { inventoryHistoryEntries, inventoryHistoryTypeMeta } from './inventory-history.js';

const fields = ['niveau','titres','deck_sorts','stats','equipement','relations','activeBuildId','lifeStatus'];
export const tracksCharacterChange = patch => patch && fields.some(key => Object.hasOwn(patch,key));
const text = s => String(s ?? '').replace(/\s+/g,' ').trim().slice(0,84);
const name = o => text(o?.nom || o?.name || o?.titre);
const labels = {force:'FOR', dexterite:'DEX', intelligence:'INT', constitution:'CON', sagesse:'SAG', charisme:'CHA'};
const list = a => Array.isArray(a) ? a.filter(Boolean) : [];
const identity = x => x.id || x.uid || x.npcId || x.charId || name(x);
const spellKey = s => [name(s),s.runes,s.runeV2,s.pmOverride,s.pm,s.costResource,s.degats,s.soin,
  s.toucherStat,s.degatsStat,s.effet,s.description,s.portee,s.cooldownTurns,s.noyauTypeId,s.types,s.consumable];
const relationKey = r => [name(r),r.sent,r.sentiment,r.affinite,r.role,r.type,r.label,r.attitude,r.posture,r.etiquette];

export function characterHistoryPatch(before, patch, at = Date.now()) {
  if (!before || !tracksCharacterChange(patch)) return patch;
  const changes = [];
  function add(kind,title,detail) {
    changes.push({ at,kind,title:text(title),detail:text(detail) });
  }
  const switching = patch.activeBuildId && patch.activeBuildId !== (before.activeBuildId || 'main');
  if (switching) {
    const build = list(patch.builds || before.builds).find(b => b.id === patch.activeBuildId);
    if (build) add('gear','Build activé',name(build));
  }
  if (Number(patch.niveau)>0 && +patch.niveau !== Number(before.niveau||1)) {
    add('progress','Niveau',`${before.niveau||1} → ${patch.niveau}`);
  }
  if (patch.lifeStatus && patch.lifeStatus !== (before.lifeStatus || 'alive')) {
    add('progress','État du personnage',({alive:'En vie',dead:'Mort',other:'Autre'})[patch.lifeStatus] || patch.lifeStatus);
  }
  if (Array.isArray(patch.titres)) {
    for (const t of patch.titres) if (t && !list(before.titres).includes(t)) add('progress','Titre obtenu',t);
    for (const t of list(before.titres)) if (!patch.titres.includes(t)) add('progress','Titre retiré',t);
  }
  if (!switching && patch.stats && before.stats) {
    const stats = Object.keys(labels).filter(k => Number.isFinite(+patch.stats[k]) && Number.isFinite(+before.stats[k])
      && +patch.stats[k] !== +before.stats[k]);
    if (stats.length) add('progress','Caractéristiques',stats.map(k => `${labels[k]} ${before.stats[k]} → ${patch.stats[k]}`).join(' · '));
  }
  if (!switching && patch.equipement) {
    for (const [slot,item] of Object.entries(patch.equipement)) {
      if (name(item) && name(item) !== name(before.equipement?.[slot])) add('gear','Équipé · '+slot,name(item));
    }
  }
  for (const [field,kind,noun,signature] of [
    ['deck_sorts','magic','Sort',spellKey], ['relations','bonds','Lien',relationKey],
  ]) {
    if (!Array.isArray(patch[field])) continue;
    const previous = list(before[field]);
    const remaining = new Set(previous);
    for (const next of list(patch[field])) {
      const old = previous.find(item => remaining.has(item) && identity(next) === identity(item))
        || previous.find(item => remaining.has(item) && name(item) && name(item) === name(next));
      if (!old) add(kind,noun+' ajouté',name(next));
      else if (!sameJsonData(signature(next),signature(old))) add(kind,noun+' modifié',name(next));
      remaining.delete(old);
    }
    for (const old of remaining) add(kind,noun+' retiré',name(old));
  }
  if (!changes.length) return patch;
  const history = [...changes,...list(before.parcours)].slice(0,40);
  const enriched = {...patch,parcours:history};
  // Ne jamais sacrifier l'enregistrement d'une grosse fiche à son historique.
  return utf8Length(JSON.stringify({...before,...enriched})) < 930000 ? enriched : patch;
}

export function characterMilestones(c,groups = [],story = []) {
  const events = list(c.parcours).slice();
  for (const item of inventoryHistoryEntries(c.inventoryHistory)) {
    if (!['add','receive'].includes(item.type) || !item.at) continue;
    events.push({at:item.at,kind:'gear',title:inventoryHistoryTypeMeta(item.type).label,
      detail:text(item.name)+(item.qty>1 ? ' ×'+item.qty : '')});
  }
  const missions = new Map(list(story).map(m => [m.id,m]));
  for (const g of list(groups)) {
    if (!g.missionId || !list(g.participants).some(p => p.charId === c.id)) continue;
    const status = _norm(g.statut || g.status || '');
    const failed = /^(echoue|echouee|failed)$/.test(status);
    if (!failed && !/^(termine|terminee|reussi|reussie|done|completed)$/.test(status)) continue;
    const m = missions.get(g.missionId);
    if (!m || m.visibleJoueurs === false) continue;
    const date = g.doneAt || g.completedAt || g.dateFin || g.date || m.date;
    const at = date?.toMillis?.() || (typeof date === 'number' ? date
      : /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(date+'T12:00:00') : 0);
    events.push({at, kind:'missions', title:failed ? 'Mission échouée' : 'Mission terminée',
      detail:[name(m),name(g)].filter(Boolean).join(' · ')});
  }
  return events.sort((a,b) => (b.at||0)-(a.at||0));
}
