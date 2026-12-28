import { _esc, plural } from '../../shared/html.js';
import { levelPointBudget, calcPVMax, calcPMMax, calcDeckMax, calcVitesse, calcCA } from '../../shared/char-stats.js';
import { getPrimaryWeaponSlotId, getSecondaryWeaponSlotId } from '../../shared/equipment-slots.js';
import { talentStatus } from '../../shared/character-talents.js';
import { weaponDisciplines } from './weapon-progress.js';

const measures = [
  ['PV max',calcPVMax],['PM max',calcPMMax],['Deck',calcDeckMax],['CA',calcCA],['Vitesse',calcVitesse],
];

// Les mêmes formules et prérequis que la fiche. Une hausse du maximum
// n'est pas un soin. Une spécialité éligible n'est pas acquise d'office.
export function levelSummary(c,formats=[],destination) {
  const from = Number.parseInt(c.niveau,10) || 1, to=destination ?? from+1;
  const before = {...c,niveau:from}, after={...c,niveau:to};
  const changes = measures.map(([label,calc])=>({label,before:calc(before),after:calc(after)}))
    .filter(row=>row.before !== row.after);
  const talents = new Set(), techniques = new Set(), choices = new Set();
  for (const cap of Array.isArray(c.capacites) ? c.capacites : []) {
    const min = talentStatus(after,cap).minLevel;
    if (min > from && min <= to) talents.add(cap.nom || 'Capacité');
  }
  const held = [c.equipement?.[getPrimaryWeaponSlotId()], c.equipement?.[getSecondaryWeaponSlotId()]];
  for (const d of weaponDisciplines(after,formats || [],held)) {
    if (!d.inHand) continue;
    for (const {t,access} of d.rows) {
      if (!(Number(t.minLevel) > from && Number(t.minLevel) <= to) || !access.eligible) continue;
      (access.exclusive && !access.selected ? choices : techniques).add(t.label);
    }
  }
  const points=levelPointBudget(after).earned - levelPointBudget(before).earned;
  return {from,to,points,changes,talents:[...talents],techniques:[...techniques],choices:[...choices]};
}

// Le dernier passage validé reste consultable quelques minutes sur les deux
// fiches. Pas de nouveau champ personnage, ni d'historique de données privées.
let last = null;
const scope = (c,state) => JSON.stringify([state.adventure?.id,state.user?.uid,c.id]);

export function prepareLevelGain(c,formats,state,destination) {
  const identity=scope(c,state);
  const recap=destination != null && destination <= (Number(c.niveau)||1) ? null : levelSummary(c,formats,destination);
  return () => {
    if (identity !== scope(c,state)) return;
    if (recap) last={identity,recap,expires:Date.now()+15*60_000};
    else if (last?.identity === identity) last=null;
  };
}

function gainsHtml(summary,after) {
  const gains = summary.changes.map(row=>`<div><span>${row.label}</span>
    <span>${row.before} → <b>${row.after}</b></span></div>`).join('');
  const texts = [['Capacité',summary.talents], ['Technique',summary.techniques], ['Au choix',summary.choices]]
    .filter(([,names])=>names.length)
    .map(([label,names])=>`<p><b>${label} :</b> ${_esc(names.join(' · '))}</p>`).join('');
  return `<div class="lvl-summary${after ? ' lvl-won' : ''}">
    <strong>${after ? 'Niveau '+summary.to+' atteint' : 'Au niveau '+summary.to}</strong>
    <div><span>Caractéristique</span><b>+${plural(summary.points,'point')}</b></div>
    ${gains}${texts}
  </div>`;
}

export function levelSummaryHtml(c,formats,state,{allocate=false}={}) {
  const gained = last && last.expires > Date.now() && last.identity === scope(c,state) &&
    last.recap.to === Number(c.niveau) && last.recap;
  const upcoming=levelSummary(c,formats);
  const remaining=levelPointBudget(c).remaining;
  const button=allocate && remaining > 0
    ? `<button type="button" class="lvl-allocate" data-action="sheetLevelPoints">Répartir ${plural(remaining,'point')} →</button>` : '';
  return gained ? `${gainsHtml(gained,true)}${button}<details class="lvl-upcoming">
    <summary>Prochain niveau · ${upcoming.to}</summary>${gainsHtml(upcoming,false)}</details>`
    : gainsHtml(upcoming,false)+button;
}
