// Préparer la partie sans déclencher d'action de jeu. Les raccourcis ouvrent
// l'objet, le sort ou la page existante avec ses droits et ses contrôles.
import { _esc } from '../../shared/html.js';
import { ITEM_STAT_META, getItemEffectText, calcDeckMax, calcPalier } from '../../shared/char-stats.js';
import { getDeckUsage, spellValidationState } from '../../shared/spell-deck.js';
import { getEquipmentSlots, getPrimaryWeaponSlotId } from '../../shared/equipment-slots.js';
import { getMainWeapon, getArmorSetData } from './data.js';
import { spellVM } from './spells-calc.js';
import { spellActivation, spellCastFacts } from './spell-facts.js';
import { sheetInventoryEntries, sheetItemDetails, sheetItemImage } from './inventory.js';
import { spellEmblem } from './spell-composition.js';

const views = ['apercu', 'apercu-sorts', 'apercu-sac'];
export const isSheetOverview = tab => views.includes(tab);
const text = values => values.filter(Boolean).join(' · ');
const clean = value => String(value || '').replace(/<[^>]*>|&nbsp;/gi, ' ').replace(/\s+/g,' ').trim();
const glyph = name => `<svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-${name}"/></svg>`;
const link = (tab, label) => `<button type="button" class="prep-link" data-action="showCharTab" data-tab="${tab}">${label}${glyph('chevron')}</button>`;

function row({ tab, title, caption, symbol = '', key, idx, sub, end = '', details = '' }) {
  return `<button class="prep-row" type="button" data-action="sheetJump" data-tab="${tab}"
      ${idx != null ? `data-idx="${idx}"` : ''} ${key ? `data-key="${_esc(key)}"` : ''} ${sub ? `data-sub="${sub}"` : ''}>
    ${symbol}
    <span class="prep-copy"><strong>${_esc(title)}</strong>${caption ? `<small>${_esc(caption)}</small>` : ''}${details}</span>
    ${end}
  </button>`;
}

function section(icon, title, content, action = '', extra = '') {
  return `<section class="prep-block ${extra}" data-prep="${icon}">
    <header><h3>${glyph(icon)}${title}</h3>${action}</header>${content}
  </section>`;
}
const empty = label => `<p class="prep-empty">${label}</p>`;

// Seules les listes secondaires (sorts, ceinture) peuvent être repliées.
function preview(rows, limit, fallback) {
  if (!rows.length) return empty(fallback);
  const rest = rows.length - limit;
  if (rest <= 0) return rows.join('');
  return rows.slice(0, limit).join('') + `<details class="prep-more">
    <summary><span>Afficher ${rest === 1 ? 'la suite' : 'les ' + rest + ' autres'}</span><span>Réduire</span></summary>
    ${rows.slice(limit).join('')}
  </details>`;
}

function equipment(c, items) {
  const main = getPrimaryWeaponSlotId();
  return getEquipmentSlots().map(slot => {
    const worn = items.find(entry => entry.slotId === slot.id);
    const item = worn?.group.item || c.equipement?.[slot.id] || (slot.id === main && getMainWeapon(c));
    if (!item?.nom) return '';
    return row({ title:item.nom, caption:slot.label, symbol:sheetItemImage(item, 'prep-ic', c.equipement?.[slot.id]), details:sheetItemDetails(c, item, true),
      tab:worn ? 'inv' : 'combat', key:worn?.key });
  }).filter(Boolean);
}

function supplies(items) {
  return items.map(({group, key}) => row({
    tab:'inv', title:group.item.nom || 'Objet', key, symbol:sheetItemImage(group.item, 'prep-ic'),
    caption:clean(getItemEffectText(group.item) || group.item.description),
    end:`<span class="prep-number">×${_esc(group.qte)}</span>`,
  }));
}

function preparedSpells(c) {
  const delta = getArmorSetData(c).modifiers?.spellPmDelta || 0;
  return (c.deck_sorts || []).map((s, idx) => {
    if (!s?.actif || spellValidationState(s) !== 'ok') return '';
    const cost = spellVM(s, delta);
    const { label, action } = spellActivation(s);
    const caption = text([label, ...spellCastFacts(s, c).map(f => f.kind === 'item' ? 'Consomme ' + f.v : f.v)]);
    const price = cost.resource !== 'none' && cost.pm != null
      ? `<span class="prep-price is-${_esc(cost.resource)}">${cost.costReduced ? `<del>${cost.pmBase}</del> ` : ''}${cost.pm} ${_esc(cost.resLabel)}</span>` : '';
    const symbol = `<span class="prep-symbol" aria-hidden="true">${spellEmblem(s, action)}</span>`;
    return row({ tab:'sorts', idx, title:cost.nom, symbol, caption, end:price });
  }).filter(Boolean);
}

function notebook(c, canEdit) {
  const tasks = (c.quetes || []).map((q, idx) => ({q, idx})).filter(({q}) => q && !q.valide)
    .sort((a,b) => Number(!!b.q.urgent) - Number(!!a.q.urgent));
  const notes = (c.notesList || []).map((n, idx) => ({ n, idx })).filter(({n}) => n);
  const quests = tasks.slice(0, 3).map(({q, idx}) => row({
    tab:'journal', sub:'quetes', idx, title:q.nom || q.titre || 'Quête sans nom',
    caption:text([q.urgent && 'Prioritaire', q.contexte || q.type || 'Quête en cours']),
  })).join('');
  const diary = notes.slice(0, 2).map(({n, idx}) => row({
    tab:'journal', sub:'notes', idx, title:n.titre || 'Note sans titre',
    caption:text(['Note', clean(n.contenu).slice(0, 96) || n.date]),
  })).join('');
  const create = canEdit ? '<button type="button" class="prep-add" data-action="sheetAddNote"><span aria-hidden="true">+</span> Nouvelle note</button>' : '';
  return section('book', 'Carnet', (quests + diary || empty('Aucune quête en cours ni note.')) + create, link('journal', 'Journal'));
}

export function unspentStatPoints(c) {
  const spent = ITEM_STAT_META.reduce((sum, { full }) => sum + (Number.parseInt(c.statsLevelUps?.[full], 10) || 0), 0);
  return Math.max(0, (c.niveau || 1) - 1) - spent;
}

function preparation(c, canEdit) {
  if (!canEdit) return '';
  const deck = getDeckUsage(c.deck_sorts);
  const max = calcDeckMax(c);
  const room = max - deck.used;
  const spells = (c.deck_sorts || []).filter(Boolean);
  const free = spells.filter(s => !s.actif && spellValidationState(s) === 'ok');
  const pending = spells.filter(s => spellValidationState(s) !== 'ok').length;
  const items = [];
  const threshold = calcPalier(c.niveau || 1);
  if (threshold > 0 && c.exp >= threshold) {
    items.push(row({ tab:'xp', title:'Niveau supérieur prêt', caption:'Voir la progression' }));
  }
  const points = unspentStatPoints(c);
  if (points > 0) items.push(row({ tab:'stats', title:points + (points > 1 ? ' points à répartir' : ' point à répartir'), caption:'Ajuster les caractéristiques' }));
  if (room < 0 || (room > 0 && free.length)) {
    const count = Math.abs(room);
    items.push(row({ tab:'sorts', title:count + (count > 1 ? ' places' : ' place') + (room < 0 ? ' en trop' : count > 1 ? ' libres dans le deck' : ' libre dans le deck'),
      caption:room < 0 ? 'Capacité dépassée' : 'Choisir les sorts à préparer' }));
  }
  if (pending) items.push(row({ tab:'sorts', title:pending + (pending > 1 ? ' sorts non validés' : ' sort non validé'),
    caption:'Consulter les demandes' }));
  if (!items.length) return '';
  return section('clipboard', 'À préparer', items.join(''));
}

export function sheetOverviewHtml(c, tab, canEdit) {
  const items = sheetInventoryEntries(c);
  const belt = items.filter(item => item.key.startsWith('belt::'));
  const bag = items.filter(item => item.key.startsWith('bag::'));
  const equipmentHtml = section('shield', 'Équipement', equipment(c, items).join('') || empty('Aucune pièce équipée.'), link('combat', 'Combat'));
  const spells = section('sparkles', 'Sorts préparés', preview(preparedSpells(c), 4, 'Aucun sort préparé.'), link('sorts', 'Grimoire'));
  const inventory = section('bag', 'Ceinture', preview(supplies(belt), 3, 'Aucun objet à portée de main.'), link('inv', 'Inventaire'));
  // Conserver les liens directs historiques sans répéter la même information.
  const bagView = tab === 'apercu-sac';
  const spellsFirst = tab === 'apercu-sorts';
  const first = bagView ? section('bag', 'Sac', supplies(bag).join('') || empty('Sac vide.'), link('inv','Inventaire'))
    : spellsFirst ? spells : equipmentHtml;
  const second = bagView ? '' : spellsFirst ? equipmentHtml : spells;
  return `<div class="prep-grid">
    <div class="prep-stack prep-gear">${first}</div>
    <div class="prep-stack prep-play">${second}${inventory}</div>
    <div class="prep-stack prep-book">${preparation(c,canEdit)}${notebook(c,canEdit)}</div>
  </div>`;
}
