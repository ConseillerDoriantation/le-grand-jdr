import { _esc } from '../../shared/html.js';
import { impactForecast } from './spell-composition.js';

const decimal = new Intl.NumberFormat('fr-FR', { maximumFractionDigits:2 });

function probabilityAt(stats, target) {
  if (target <= stats.min) return 1;
  if (target > stats.max) return 0;
  return stats.probability[target - stats.min];
}

function probabilityLabel(p) {
  if (p === 0) return '0 %';
  if (p < 0.001) return '< 0,1 %';
  if (p > 0.999 && p < 1 - 1e-8) return '> 99,9 %';
  return decimal.format(Math.round(p * 1000) / 10) + ' %';
}

// Une touche ou un soin réussi vaut au minimum 1 avant les résistances.
// On relève chaque résultat trop faible, pas seulement la moyenne du jet.
function projectedImpact(formula, maximum, floorAtOne, echo = false, cap = Infinity) {
  const stat = impactForecast(formula, maximum);
  if (!stat || (!echo && cap >= stat.max && (!floorAtOne || stat.min >= 1))) return stat;
  const transform = n => {
    const value = floorAtOne ? Math.max(1,n) : n;
    return Math.min(cap,value+(echo ? Math.floor(value/2) : 0));
  };
  const min = transform(stat.min), max = transform(stat.max);
  if (max === min) return {min,max,mean:max,probability:[]};
  if (!stat.probability.length) return null;
  // Écho saute certains résultats (2 → 3, 3 → 4, 4 → 6). Recalculer
  // l'inverse de chaque seuil, pas la moitié de la moyenne des dés.
  const probability = Array.from({length:max-min+1},(_,i) =>
    i === 0 ? 1 : probabilityAt(stat,echo ? Math.ceil(2*(min+i)/3) : min+i));
  return {min,max,probability,mean:min-1+probability.reduce((sum,p) => sum+p,0)};
}

export function forecastHtml({title, formula, maximum, unit = '', goal, price, context, floorAtOne, echo, cap, repeats = 1}) {
  const stat = projectedImpact(formula,maximum,floorAtOne,echo,cap);
  if (!stat) return '';
  const {min, mean, max, probability} = stat;
  // Un objectif choisi reste fixe même s’il devient impossible avec moins de runes.
  const target = Number.isSafeInteger(goal) ? goal : Math.ceil(mean);
  const chances = probabilityAt(stat, target);
  const low = Math.min(min, target), high = Math.max(max, target);
  const unitText = unit ? ' ' + unit : '';
  if (repeats > 1) context += ` Moyenne cumulée : ${decimal.format(mean * repeats)}${unitText}.`;
  const efficiency = price && price.pm > 0 && mean > 0
    ? `<span>${decimal.format((mean * repeats) / price.pm)}${_esc(unitText)} par ${_esc(price.resLabel)}</span>` : '';
  const range = chances != null && (probability.length || goal != null) ? `<div class="fc-chance">
    <label for="fc-goal">Au moins <b>${target}${_esc(unitText)}</b></label>
    <output for="fc-goal">${_esc(probabilityLabel(chances))}</output>
    <input type="range" id="fc-goal" min="${low}" max="${high}" value="${target}" data-unit="${_esc(unitText)}"
      data-formula="${_esc(formula)}" data-maximum="${maximum ? '1' : '0'}" data-floor="${floorAtOne ? 1 : 0}" data-echo="${echo ? 1 : 0}" data-ceiling="${Number.isFinite(cap) ? cap : ''}" aria-label="Seuil à atteindre"
      aria-valuetext="Au moins ${target}${_esc(unitText)} : ${_esc(probabilityLabel(chances))}">
    <small>Min. ${min}</small><small>Max. ${max}</small>
  </div>` : '';
  return `<section class="fc-forecast">
    <h3>${_esc(title)}</h3>
    <div class="fc-mean"><strong>${decimal.format(mean)}${_esc(unitText)}</strong>
      <span>${min !== max ? 'en moyenne' : maximum ? 'maximum imposé' : 'fixes'}</span>
      <b>${_esc(formula)}</b></div>
    ${range}
    <div class="fc-yield">${efficiency}<span>${_esc(context)}</span></div>
  </section>`;
}

export function changeForecastGoal(input) {
  const threshold = input.valueAsNumber;
  const stats = projectedImpact(input.dataset.formula, input.dataset.maximum === '1', input.dataset.floor === '1',
    input.dataset.echo === '1',input.dataset.ceiling ? Number(input.dataset.ceiling) : Infinity);
  const p = probabilityAt(stats, threshold);
  const panel = input.closest('.fc-chance');
  const label = threshold + input.dataset.unit;
  panel.querySelector('label b').textContent = label;
  panel.querySelector('output').textContent = probabilityLabel(p);
  input.setAttribute('aria-valuetext', `Au moins ${label} : ${probabilityLabel(p)}`);
}

export function forecastSource(lines, ctx, dot) {
  const by = id => lines.find(l => l.id === id);
  if (by('dmg')) return {
    title:'Dégâts par cible', formula:ctx.dmg.value, floorAtOne:true,
    context:'Sur une touche, avant résistances et hors critique.',
  };
  if (by('regen')) return {
    title:'Régénération par tour', formula:ctx.regen.value.split('/')[0].trim(),
    unit:'PV', context:'Par tour actif, avant la limite des PV.',
  };
  const restoration = lines.find(l => !l.drain && (l.id === 'soin' || (l.slot === 'prot' && ['soin','mana'].includes(l.mode))));
  if (restoration) {
    const mana = restoration.mode === 'mana';
    return {
      title:mana ? 'Magie restaurée' : 'Soins par cible', formula:ctx[restoration.id]?.value, unit:mana ? 'PM' : 'PV', floorAtOne:true,
      context:'Sur réussite, hors critique et avant le maximum de la cible.',
    };
  }
  if (by('affl') && dot) return {
    title:'Dégâts par tour', formula:dot, context:'Par tour actif, si la cible manque sa sauvegarde.',
  };
  return null;
}

// Une référence vit le temps de l’éditeur. Elle n’est ni un second sort,
// ni un brouillon Firestore. Seules les différences lisibles sont affichées.
export function forecastVersion({ impact, maximum, price, facts, details }) {
  const values = { Coût:price };
  const stat = impact && projectedImpact(impact.formula, maximum, impact.floorAtOne,impact.echo,impact.cap);
  if (stat) {
    values.Effet = impact.title;
    values.Formule = impact.formula;
    values.Moyenne = decimal.format(stat.mean) + (impact.unit ? ' ' + impact.unit : '');
  }
  for (const [k,v] of Object.entries(details)) if (v) values[k] = v;
  for (const {k,v} of facts) values[k === 'Zones' ? 'Zone' : k] = v;
  return { values, stat };
}

export function comparisonHtml(reference, current, target) {
  const a = reference.values, b = current.values;
  const rows = [];
  const row = (key, left, right) => {
    if (left === right) return;
    rows.push(`<tr><th scope="row">${_esc(key)}</th><td>${_esc(left ?? '—')}</td><td>${_esc(right ?? '—')}</td></tr>`);
  };
  const sameEffect = a.Effet === b.Effet;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (key === 'Moyenne' && !sameEffect) continue;
    row(key, a[key], b[key]);
    if (key === 'Moyenne' && Number.isSafeInteger(target) && reference.stat && current.stat) {
      const prior = probabilityAt(reference.stat, target), next = probabilityAt(current.stat, target);
      if (prior != null && next != null) row('≥ ' + target, probabilityLabel(prior), probabilityLabel(next));
    }
  }
  if (!rows.length) return '<p>Référence conservée. Modifie la composition pour voir les écarts.</p>';
  return `<table aria-label="Écarts par rapport à la version de référence">
    <thead><tr><th scope="col">Écarts</th><th scope="col">Référence</th><th scope="col">Actuel</th></tr></thead>
    <tbody>${rows.join('')}</tbody></table>`;
}
