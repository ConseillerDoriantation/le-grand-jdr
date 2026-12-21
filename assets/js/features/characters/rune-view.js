import { _esc } from '../../shared/html.js';
import { STAT_META } from '../../shared/char-stats.js';
import {
  RUNE_PATHS, RUNE_TRIGGERS, RUNE_GATES, allowedGates, runeRanks, pathRunes, runePathsFor,
  runeEffect, runeTransferOnly, allowedTriggers, sealDuration, weaveText,
} from '../../shared/rune-forge.js';
import { pulseText } from '../../shared/rune-pulses.js';
import { RUNE_META } from './spell-composition.js';

const start = ['strike','heal','guard','weaken','move','area','terrain','enchant','summon'];
const icon = rune => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${rune.path}"/></svg>`;
const meta = name => RUNE_META.find(r => r.nom === name);
const need = keys => keys.join(' + ');

export function runeModels({limit, matrices, price, library, light}) {
  const button = id => {
    const path = RUNE_PATHS[id];
    const keys = pathRunes(id);
    const rune = meta(keys[0]);
    const reason = matrices?.combos?.[path.native]?.enabled === false ? 'Désactivé par le MJ'
      : id === 'light' && !light ? 'Choisis un noyau lumineux' : keys.length > limit ? 'Limite de runes atteinte' : '';
    return `<button type="button" class="fc-start" data-action="_runeRoute" data-kind="${id}" style="--c:${rune.color}" ${reason ? 'disabled' : ''}>
      ${icon(rune)}<span><b>${path.name}</b><small>${reason || need(keys)}</small></span><em>${reason ? '' : _esc(price(id,keys))}</em>
    </button>`;
  };
  return `<div class="rv-start"><p>${library ? 'Choisis une recette pour voir ses effets et l’ajuster.' : 'Commence par un effet ou ajoute une rune à gauche.'}</p>
    <div class="fc-starts">${start.map(button).join('')}</div>
    <button class="rv-more" type="button" data-action="_runeModels" aria-expanded="${!!library}">${library ? 'Masquer les combinaisons' : 'Explorer les combinaisons'} <span>${library ? '−' : '+'}</span></button>
    ${library ? ['terrain','damage','heal','mana','ward','move','bane','utility','summon','enchant'].map(kind => {
      const paths = Object.keys(RUNE_PATHS).filter(k => RUNE_PATHS[k].kind === kind && !start.includes(k));
      if (!paths.length) return '';
      // Les effets complexes restent accessibles en une seule sélection.
      return `<h4>${({terrain:'Terrains',damage:'Attaque',heal:'Soin',mana:'Magie',ward:'Protection',move:'Mobilité',bane:'Entrave',utility:'Utilitaire',summon:'Invocation',enchant:'Enchantement'})[kind]}</h4>
        <div class="fc-starts rv-library">${paths.map(button).join('')}</div>`;
    }).join('') : ''}</div>`;
}

function choice(field, label, pairs, selected, placeholder = '') {
  return `<label class="rv-field"><span>${label}</span><select data-change="_runeTune" data-field="${field}">
    ${placeholder ? `<option value="">${placeholder}</option>` : ''}
    ${pairs.map(([value,name]) => `<option value="${_esc(String(value))}"${value === selected ? ' selected' : ''}>${_esc(name)}</option>`).join('')}
  </select></label>`;
}

function controls(w, path, states) {
  const fields = [];
  if (path.seal) {
    const allowed = allowedTriggers(path);
    const watched = allowed.length > 1;
    fields.push(watched ? choice('trigger','Quand',allowed.map(k => [k,RUNE_TRIGGERS[k]]),w.trigger)
      : `<div class="rv-field"><span>Quand</span><strong>${RUNE_TRIGGERS[w.trigger]}</strong></div>`);
    if (w.trigger === 'threshold') fields.push(choice('threshold','Seuil de PV',[25,50,75].map(n => [n,n+' %']),w.threshold));
    fields.push(choice('gate','Seulement si',allowedGates(w).map(k => [k,RUNE_GATES[k]]),w.gate));
    if (w.effect !== 'spread' && (w.gate === 'state' || ['gained','lost'].includes(w.trigger))) {
      fields.push(choice('state','État à surveiller',states.watch,w.state,'Choisir un état'));
    }
  }
  if (w.effect === 'bond') fields.push(choice('save','Sauvegarde partagée',STAT_META.map(s => [s.key,s.label]),w.save));
  if (path.chooseState) {
    const labels = { dome:'Bénédiction du dôme', ground:'État du sol', spread:'État à propager', returnState:'Ton état à renvoyer' };
    fields.push(choice('condition',labels[w.effect] || 'État à retirer',states.alter,w.condition,'Choisir un état'));
  }
  if (!fields.length) return '';
  return `<div class="rv-settings">${fields.join('')}</div>`;
}

export function runeRoutePanel(spell,{help,matrices,limit,states,issue,light}) {
  const w = spell.runeV2;
  if (!w.runes.length) return '';
  const ranks = runeRanks(w.runes);
  const routes = runePathsFor(w.runes,matrices,limit,light);
  const chosen = runeEffect(spell);
  const ready = routes.filter(p => !p.missing.length);
  const additions = routes.filter(p => p.missing.length);
  const variants = w.effect === 'terrain' ? additions.filter(p => p.path.kind === 'terrain') : [];
  const possible = additions.filter(p => !variants.includes(p));
  const row = ({id,path,missing}) => {
    const on = w.effect === id;
    const hint = missing.length ? `<small>+ ${need(missing)}</small>` : '';
    return `<button type="button" class="rv-path" data-action="_runeRoute" data-kind="${id}" aria-pressed="${on}">
      <span><b>${path.name}</b>${hint}</span>${on ? '' : `<span>${_esc(!missing.length && help ? help(id) : path.help)}</span>`}</button>`;
  };
  const msg = issue ? `<p class="rv-issue" role="status">${_esc(issue)}</p>` : '';
  const more = possible.length ? `<details class="rv-possible" ${!ready.length ? 'open' : ''}><summary>${!ready.length ? 'Compléter avec' : 'Autres combinaisons possibles'} · ${possible.length}</summary>
    <div class="rv-options">${possible.map(row).join('')}</div></details>` : '';
  if (!chosen) return msg + (ready.length ? `<div class="rv-options">${ready.map(row).join('')}</div>` : '') + more;
  const sealInfo = chosen.seal
    ? `1 réaction à confirmer · ${sealDuration(ranks)} tours` : '';
  const pulse = pulseText(w);
  const title = ready.length > 1 ? `<div class="rv-pick">${ready.map(({id,path}) =>
    `<button type="button" data-action="_runeRoute" data-kind="${id}" aria-pressed="${w.effect === id}" title="${_esc(help?.(id) || path.help)}">${path.name}</button>`).join('')}</div>`
    : `<h4>${chosen.name}</h4>`;
  const echo = ranks.Écho ? 'Ancienne recette · Écho : +50 % sur la première cible touchée, arrondi à l’inférieur. Aucun nouveau jet.' : '';
  const risk = ranks.Sacrifice ? 'Ancienne recette · Sacrifice : un dé en plus, coût en PV. Tu dois garder au moins 1 PV.' : '';
  const mana = w.effect === 'mana'
    ? (runeTransferOnly(spell) ? 'Vers un autre allié uniquement. Donne au maximum les PM dépensés moins 1. ' : '') + 'Recharge minimale : 2 tours.'
    : runeTransferOnly(spell) ? 'Don à un autre allié : au maximum les PV réellement payés. Tu dois garder au moins 1 PV.'
      : w.balance && ['drain','transfer'].includes(w.effect) && spell.costResource === 'pv'
        ? 'Le soin ne peut pas dépasser les PV réellement payés.' : '';
  return `${title}<p class="rv-help">${_esc(help?.(w.effect) || chosen.help)}</p>
    ${variants.length ? `<div class="rv-options">${variants.map(row).join('')}</div>` : ''}
    ${controls(w,chosen,states)}
    ${chosen.kind === 'terrain' && states.ground ? `<p class="rv-note">${_esc(states.ground)}</p>` : ''}
    ${[pulse,sealInfo,echo,risk,mana].filter(Boolean).map(note => `<p class="rv-note">${note}</p>`).join('')}
    ${msg}${more}`;
}

export function forgePathName(s, label) {
  const name = weaveText(s,label);
  return [name,pulseText(s.runeV2)].filter(Boolean).join(' · ');
}
