// État local de l'aperçu. Les indices du deck peuvent changer pendant un tri
// ou une mise à jour distante ; l'action doit encore viser le sort affiché.
import { _esc, foldText } from '../../shared/html.js';
import { signedNumber, textColor } from '../../shared/format.js';
import { isAlwaysPreparedSpell, spellValidationState } from '../../shared/spell-deck.js';
import { getDamageTypes } from '../../shared/damage-types.js';
import { spellVM, noyauTypesFor } from './spells-calc.js';
import { spellActivation, spellCastFacts, spellEffectLines } from './spell-facts.js';
import { spellBaseCostLines } from './spell-composition.js';
import { spellArt } from './spell-art.js';

export const spellKey = (s, i) => s.id ? 'spell:' + s.id : 'legacy:' + i + ':' + s.nom;
export const prepared = s => !!s?.actif && spellValidationState(s) === 'ok';

function elements(s) {
  const resolved = noyauTypesFor(s);
  if (resolved.length && !resolved[0].legacy) return resolved;
  const types = getDamageTypes();
  const ids = s.noyauTypeIds?.length && Array.isArray(s.noyauTypeIds) ? s.noyauTypeIds : [s.noyauTypeId];
  const known = ids.map(id => types.find(t => t.id === id)).filter(Boolean);
  return known.length ? known : resolved.map(t => types.find(d => foldText(d.label) === foldText(t.label)) || t);
}

export function overviewSpell(s, idx, armor) {
  const cores = elements(s);
  const vm = spellVM(s, armor.modifiers?.spellPmDelta || 0);
  const amount = vm.resource === 'none' ? 'Gratuit' : vm.pm == null ? '—' : `${vm.pm} ${vm.resLabel}`;
  return { s, idx, key:spellKey(s, idx), cores, vm, amount, ...spellActivation(s), art:spellArt(s) };
}

function spellBill({s, vm, amount}, armor) {
  if (vm.resource === 'none' || vm.pm == null) return '';
  const lines = spellBaseCostLines(s, vm);
  if (vm.costDelta) {
    const sets = armor.activeSets.filter(set => set.modifiers.spellPmDelta)
      .map(({set,type}) => set.label || type).join(', ');
    lines.push([sets ? 'Tenue ' + sets : 'Tenue', signedNumber(vm.costDelta)]);
  }
  return `<section class="prep-bill"><h4>Coût du sort</h4>
    <dl>${lines.map(([label, price]) => `<div><dt>${_esc(label)}</dt><dd${Number(price) < 0 ? ' class="discount"' : ''}>${_esc(String(price).replace(/^-/, '−'))} ${_esc(vm.resLabel)}</dd></div>`).join('')}
      <div class="prep-total"><dt>Coût final</dt><dd class="is-${_esc(vm.resource)}">${_esc(amount)}</dd></div>
    </dl></section>`;
}

export function spellDetail(entry, c, armor, canEdit) {
  const {s, vm, cores, amount, art, label, concentration, key, idx} = entry;
  const [range, consumable] = spellCastFacts(s, c);
  const elements = cores.map(t => {
    const color = /^#[\da-f]{3,8}$/i.test(t.color) ? textColor(t.color) : 'inherit';
    return `<strong style="color:${_esc(color)}">${_esc(t.label)}</strong>`;
  });
  const activation = [_esc(label), ...elements, _esc(range.v), concentration && 'Concentration'].filter(Boolean).join(' · ');
  const info = String(vm.effet || '').replace(/<[^>]*>|&nbsp;/gi, ' ').trim();
  const lines = spellEffectLines(s, c).filter(l => l.label && l.label !== info);
  const tags = lines.map(l => l.label).slice(0, 2).join(' · ');
  const effects = lines.length ? `<details class="prep-effects" data-view-state-key="effects:${_esc(key)}"${art ? '' : ' open'}>
    <summary>Effets <span>${_esc(tags)}${lines.length > 2 ? '…' : ''}</span></summary>
    ${lines.map(l => `<p><b>${_esc(l.label)}</b>${l.detail ? `<span>${_esc(l.detail)}</span>` : ''}</p>`).join('')}
  </details>` : '';
  const always = isAlwaysPreparedSpell(s);
  const action = `data-key="${_esc(key)}" data-idx="${idx}"`;
  return `${art ? `<img class="prep-art" referrerpolicy="no-referrer" src="${_esc(art)}" alt="">` : ''}
    <div class="prep-body">
      <div class="prep-title"><h3>${_esc(vm.nom)}</h3><span class="is-${_esc(vm.resource)}">${_esc(amount)}</span></div>
      <p class="prep-meta">${activation}</p>
      ${info ? `<p class="prep-story">${_esc(info)}</p>` : ''}
      ${consumable ? `<p class="prep-supply">Consomme : ${_esc(consumable.v)}</p>` : ''}
      ${effects}
      ${spellBill(entry, armor)}
      ${always ? '<p class="prep-meta">Toujours prêt · ne prend pas de place dans le deck</p>' : ''}
      <footer>
        ${canEdit ? `<button type="button" class="prep-primary" data-action="sheetEditSpell" ${action}><svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-pencil"/></svg>Modifier le sort</button>
          ${always ? '' : `<button type="button" class="prep-secondary" data-action="sheetRemoveSpell" ${action}>Retirer du deck</button>`}`
          : `<button type="button" class="prep-secondary" data-action="sheetJump" data-tab="sorts" data-idx="${idx}">Voir dans les sorts</button>`}
      </footer>
    </div>`;
}
