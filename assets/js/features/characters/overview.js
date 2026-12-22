// Préparer la partie sans déclencher d'action de jeu. Les raccourcis ouvrent
// l'objet, le sort ou la page existante avec ses droits et ses contrôles.
import { _esc, foldText } from '../../shared/html.js';
import { ITEM_STAT_META, getItemEffectText, calcDeckMax, calcPalier } from '../../shared/char-stats.js';
import { getDeckUsage, spellValidationState } from '../../shared/spell-deck.js';
import { getEquipmentSlots, getPrimaryWeaponSlotId } from '../../shared/equipment-slots.js';
import { signedNumber } from '../../shared/format.js';
import { itemBonuses, itemPassives } from '../../shared/item-facts.js';
import { getMainWeapon, getArmorSetData, getWeaponDegatsParts } from './data.js';
import { spellCastFacts } from './spell-facts.js';
import { hydrateSheetArt, inventoryArt } from '../../shared/inventory-art.js';
import { sheetInventoryEntries, sheetItemDetails } from './inventory.js';
import { prepared, overviewSpell, spellDetail } from './overview-spell.js';
import { journalEntries } from './journal-index.js';
import { _shopIcon, itemSymbolName } from '../shop-visuals.js';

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
    <header><h3>${icon === 'bookmark' ? glyph(icon) : ''}${title}</h3>${action}</header>${content}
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

let focus = {};

// Une seule sélection par fiche/build. Garder la clé, jamais une ancienne
// copie du personnage : les prix et les bonus suivent la fiche en direct.
function overviewEntries(c) {
  const items = sheetInventoryEntries(c);
  const main = getPrimaryWeaponSlotId();
  const armor = getArmorSetData(c);
  const spells = (c.deck_sorts || []).flatMap((s, i) => prepared(s) ? [overviewSpell(s, i, armor)] : []);
  const gear = getEquipmentSlots().flatMap(slot => {
    const worn = items.find(entry => entry.slotId === slot.id);
    const fitted = worn?.group.item || c.equipement?.[slot.id];
    const item = fitted?.nom ? fitted : slot.id === main && getMainWeapon(c);
    return item?.nom && !item.isDefault ? [{slot, item, worn, key:'gear:' + slot.id}] : [];
  });
  return { items, armor, spells, gear };
}

function pick(entry, body) {
  const chosen = focus.key === entry.key;
  return `<button type="button" class="prep-pick" data-action="sheetInspect" data-key="${_esc(entry.key)}"
    aria-expanded="${chosen}" aria-controls="prep-reader">${body}</button>`;
}

// Le pictogramme de la boutique reste visible tant que la vraie image ne
// l'est pas (ancienne référence, chargement différé ou URL indisponible).
function gearImage(item, worn) {
  const { src, deferred } = inventoryArt(item, worn);
  const image = src ? `<img class="prep-ic" src="${_esc(src)}" alt="" loading="lazy">`
    : deferred ? `<span class="prep-ic item-outline"${deferred} aria-hidden="true"></span>` : '';
  return `<span class="prep-symbol">${image}${_shopIcon(itemSymbolName(item), 'nav-icon')}</span>`;
}

function gearRow(c, e) {
  const {item, slot} = e;
  const dmg = getWeaponDegatsParts(c, item, item.statAttaque || item.toucherStat || 'force');
  const facts = itemBonuses(item).filter(b => b.v);
  const traits = itemPassives(item);
  const note = clean(getItemEffectText(item));
  if (note && !traits.includes(note)) traits.push(note);
  return pick(e, `${gearImage(item, c.equipement?.[slot.id])}
    <span class="prep-copy"><strong>${_esc(item.nom)}</strong>
      ${traits.length ? `<small>${_esc(traits.join(' · '))}</small>` : ''}</span>
    <span class="prep-bonuses">
      ${dmg ? `<b class="is-damage">${_esc(dmg.roll.replace(/ ([+-])(?=\d+$)/, ' $1 '))} (${_esc(dmg.suppressed ? 'sans mod.' : dmg.statLabel.toUpperCase())})</b>` : ''}
      ${facts.map(b => `<b class="${_esc(b.cls || '')}">${_esc(b.k)} ${signedNumber(b.v)}</b>`).join('')}
      ${!facts.length && !dmg ? `<small>${_esc(slot.label)}</small>` : ''}
    </span>`);
}

function spellRow(entry, c) {
  const { s, vm, label, action, art, amount } = entry;
  const pictogram = action === 'reaction' ? 'reply' : action === 'action_bonus' ? 'plus' : 'bolt';
  const custom = String(s.icon || s.icone || '').trim();
  const icon = custom === '✦' || custom.length > 12 ? '' : custom;
  const core = entry.cores[0];
  const byType = { feu:'flame', vent:'wind', air:'wind', foudre:'bolt', physique:'sword', soin:'heart' };
  const fallback = byType[core?.id] || byType[foldText(core?.label || '')]
    || (s.runeV2?.effect === 'move' ? 'wind' : s.runeV2?.effect === 'heal' ? 'heart' : 'sparkles');
  const symbol = `<span class="prep-symbol" aria-hidden="true">
    ${art ? `<img class="prep-ic" referrerpolicy="no-referrer" src="${_esc(art)}" alt="" loading="lazy">` : ''}
    ${icon ? `<span class="prep-icon">${_esc(icon)}</span>` : glyph(fallback)}</span>`;
  const reagent = spellCastFacts(s, c).find(f => f.kind === 'item');
  return pick(entry, `${symbol}<span class="prep-copy"><strong>${_esc(vm.nom)}</strong>
    ${reagent ? `<small>Consomme ${_esc(reagent.v)}</small>` : ''}</span>
    <span class="prep-action">${glyph(pictogram)}${_esc(label)}</span>
    <span class="prep-price is-${_esc(vm.resource)}">${vm.costReduced ? `<del>${vm.pmBase}</del> ` : ''}${_esc(amount)}</span>`);
}

function gearDetail({ item, slot, worn }, c) {
  const jump = worn ? `data-tab="inv" data-key="${_esc(worn.key)}"` : 'data-tab="combat"';
  return `<div class="prep-body prep-item">
    <div class="prep-item-head">${gearImage(item, c.equipement?.[slot.id])}
      <div><p class="prep-meta">${_esc(slot.label)}</p><h3>${_esc(item.nom)}</h3></div>
    </div>
    ${item.description ? `<p class="prep-story">${_esc(clean(item.description))}</p>` : ''}
    <div class="prep-benefits">${sheetItemDetails(c, item, true)}</div>
    <footer><button type="button" class="prep-primary" data-action="sheetJump" ${jump}>${worn ? 'Voir dans l’inventaire' : 'Voir l’équipement'}${glyph('chevron')}</button></footer>
  </div>`;
}

function reader(selection, c, armor, canEdit) {
  return `<button type="button" class="prep-close" data-action="sheetCloseDetail" aria-label="Fermer le détail">×</button>`
    + (selection.s ? spellDetail(selection, c, armor, canEdit) : gearDetail(selection, c));
}

function supplies(items) {
  return items.map(({group, key}) => row({
    tab:'inv', title:group.item.nom || 'Objet', key, symbol:gearImage(group.item),
    caption:clean(getItemEffectText(group.item) || group.item.description),
    end:`<span class="prep-number">×${_esc(group.qte)}</span>`,
  }));
}

function notebook(c, canEdit) {
  // Les indices du document restent les mêmes après le tri des priorités.
  const tasks = (c.quetes || []).map((data, index) => ({data, index})).filter(({ data }) => data && !data.valide)
    .sort((a, b) => Number(!!b.data.urgent) - Number(!!a.data.urgent));
  const notes = journalEntries(c.notesList?.slice(0, 2), 'notes');
  const quests = tasks.slice(0, 3).map(({ data, index }) => row({
    tab:'journal', sub:'quetes', idx:index, title:data.nom || data.titre || 'Quête sans nom', caption:data.contexte || data.type,
    symbol:`<span class="prep-kicker${data.urgent ? ' is-urgent' : ''}">${data.urgent ? 'Quête prioritaire' : 'Quête en cours'}</span>`,
  })).join('');
  const diary = notes.map(({ index, title, body, data }) => row({
    tab:'journal', sub:'notes', idx:index, title, caption:body?.slice(0, 180) || data.date,
    symbol:'<span class="prep-kicker">Note</span>',
  })).join('');
  const create = canEdit ? `<button type="button" class="prep-add" data-action="sheetAddNote">${glyph('plus')}Nouvelle note</button>` : '';
  return section('bookmark', 'Carnet', (quests + diary || empty('Aucune quête en cours ni note.')) + create,
    link('journal', 'Journal'), 'prep-notebook');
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
  const { items, armor, spells, gear } = overviewEntries(c);
  const scope = JSON.stringify([c.id, c.activeBuildId, tab]);
  if (focus.scope !== scope) focus = {scope};
  const bagView = tab === 'apercu-sac';
  const choices = bagView ? gear : [...gear, ...spells];
  const selection = choices.find(e => e.key === focus.key);
  focus.key = selection?.key;

  const belt = items.filter(item => item.key.startsWith('belt::'));
  const bag = items.filter(item => item.key.startsWith('bag::'));
  const { used, free } = getDeckUsage(c.deck_sorts);
  const deck = `<button type="button" class="prep-cap" data-action="toggleCharDerivative" data-calc="deck"
    data-id="${_esc(c.id)}" aria-haspopup="dialog" aria-expanded="false" aria-controls="cs-brk-panel"
    title="Capacité du deck${free ? ' · ' + free + ' toujours prêts hors limite' : ''}"><b>${used}</b> / ${calcDeckMax(c)}${free ? `<small>+ ${free}</small>` : ''}</button>`;
  const spellList = section('sparkles', 'Sorts préparés', preview(spells.map(e => spellRow(e, c)), 4,
    'Aucun sort préparé. ' + link('sorts', 'Voir les sorts')), deck, 'prep-spells');
  const equipmentHtml = section('layers', 'Équipement', gear.map(e => gearRow(c, e)).join('') ||
    empty('Aucune pièce équipée. ' + link('combat', 'Équiper')), '', 'prep-equipment');
  const inventory = section('bag', 'Ceinture', preview(supplies(belt), 3, 'Aucun objet à portée de main.'), link('inv', 'Inventaire'));
  const secondary = bagView ? section('bag', 'Sac', supplies(bag).join('') || empty('Sac vide.'), link('inv','Inventaire')) : spellList;
  return `<div class="prep-grid">
    <div class="prep-master">
      <div class="prep-scores"></div>
      <div class="prep-loadout">${equipmentHtml}${secondary}</div>
    </div>
    <div class="prep-extra">${notebook(c,canEdit)}${inventory}${preparation(c,canEdit)}</div>
    <aside id="prep-reader" data-view-state-key="reader:${_esc(selection?.key || '')}" aria-label="Détail de la sélection" aria-live="polite" ${selection ? '' : 'hidden'}>${selection ? reader(selection, c, armor, canEdit) : ''}</aside>
  </div>`;
}

function dismissReader(grid, current) {
  const panel = grid.querySelector('#prep-reader');
  current?.setAttribute('aria-expanded', 'false');
  delete focus.key;
  panel.hidden = true;
  panel.replaceChildren();
  grid.append(panel);
}

export function mountOverview(root) {
  if (!root) {
    focus = {};
    return;
  }
  const grid = root.querySelector('.prep-grid');
  if (!grid) return;
  const current = grid.querySelector('.prep-pick[aria-expanded=true]');
  if (current) current.after(grid.querySelector('#prep-reader'));
  const extra = grid.querySelector('.prep-spells .prep-more');
  if (extra) {
    extra.open = !!focus.more || !!extra.querySelector('[aria-expanded=true]');
    extra.ontoggle = () => {
      if (!extra.isConnected) return;
      focus.more = extra.open;
      const selected = extra.querySelector('.prep-pick[aria-expanded=true]');
      if (!extra.open && selected) dismissReader(grid, selected);
    };
  }
}

export function inspectOverview(btn, c, canEdit) {
  const grid = btn.closest('.prep-grid');
  if (!grid || grid.closest('#char-tab-content')?.dataset.renderedCharId !== c?.id) return;
  const panel = grid.querySelector('#prep-reader');
  const current = grid.querySelector('.prep-pick[aria-expanded=true]');
  if (btn === current || btn.closest('#prep-reader')) {
    dismissReader(grid, current);
    current?.focus({preventScroll:true});
    return;
  }
  const { armor, spells, gear } = overviewEntries(c);
  const entry = [...gear, ...spells].find(e => e.key === btn.dataset.key);
  if (!entry) return;
  const before = btn.getBoundingClientRect().top;
  current?.setAttribute('aria-expanded', 'false');
  focus.key = entry.key;
  btn.setAttribute('aria-expanded', 'true');
  panel.dataset.viewStateKey = 'reader:' + entry.key;
  panel.innerHTML = reader(entry, c, armor, canEdit);
  btn.after(panel);
  panel.hidden = false;
  if (!entry.s) hydrateSheetArt(panel);

  // Quand un détail précédent se replie plus haut, garder la ligne sous
  // le pointeur. Au bas de l'écran, dégager juste le début du détail.
  const sheet = grid.closest('#char-sheet-area');
  const scroller = sheet.scrollHeight > sheet.clientHeight ? sheet : document.scrollingElement;
  const bottom = Math.min(window.innerHeight, sheet.getBoundingClientRect().bottom);
  const target = Math.min(before, bottom - btn.offsetHeight - Math.min(150, panel.offsetHeight));
  scroller.scrollTop += btn.getBoundingClientRect().top - target;
}
