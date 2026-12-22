// ══════════════════════════════════════════════════════════════════════════════
// BASTION-MARKET-UI — Marché du Bastion : mise en vente, achat, retrait, onglet
// ──────────────────────────────────────────────────────────────────────────────
// Une vente est une annonce « Offre » du mur qui porte l'objet vendu ; il reste
// dans l'inventaire du vendeur jusqu'à l'achat (règles pures :
// shared/bastion-market.js). Ce module rend sa carte dans le fil,
// l'onglet Marché (une liste + une fiche, comme l'Inventaire v11) et la modale de
// mise en vente — ouvrable aussi depuis la fiche objet de l'Inventaire, sans que
// le Bastion soit chargé. bastion.js injecte son contexte (initBastionMarket).
// Chaque opération = UNE transaction (annonce + fiches) : tout ou rien.
// ══════════════════════════════════════════════════════════════════════════════
import { STATE } from '../core/state.js';
import { registerActions } from '../core/actions.js';
import { _ensureFeatureCss } from '../core/navigation.js';
import { addToCol, getCachedCollection, loadCollectionWhere } from '../data/firestore.js';
import { newDocId, runDocsTransaction, subscribeWhereEquals } from '../data/firestore-transactions.js';
import { showNotif, notifySaveError } from '../shared/notifications.js';
import { openModal, closeModalDirect, confirmModal, promptModal, updateModalContent } from '../shared/modal.js';
import { _esc, _searchIncludes, plural } from '../shared/html.js';
import { timeAgo } from '../shared/relative-time.js';
import { characterAvatarHtml } from '../shared/portraits.js';
import { calcOr, getDefaultCharForUser, getItemEffectText, statShort } from '../shared/char-stats.js';
import { shopSymbol } from './shop-visuals.js';
import { RARETE_NAMES, _rareteColor } from '../shared/rarity.js';
import {
  getInventoryItemImage, getInventoryItemResaleValue, getInventoryItemValue, getInventoryReadableDocument,
} from '../shared/inventory-utils.js';
import { getItemTraits, resolveEquippedInventoryIndices } from '../shared/equipment-utils.js';
import { getVisibleCharacters } from '../shared/character-state.js';
import { charSession } from '../shared/char-session.js';
import { touchBastionWallActivity } from '../shared/bastion-signal.js';
import { normalizeBastionWallPost } from '../shared/bastion-wall.js';
import { weaponHandsLabel } from '../shared/weapon-family.js';
import { getUpgradeSettings, hasUpgrades, loadUpgradeSettings } from '../shared/upgrade-settings.js';
import { upgradeResaleBonus } from '../shared/upgrade-value.js';
import { upgradedItemValue, upgradedValueTipRows, valueTipAttrs } from '../shared/item-value-tip.js';
import {
  ITEM_FAMILIES, isArmorItem, isQuestItem, isWeaponItem, itemBonuses, itemChips, itemCompareRows,
  itemCompareSlot, itemDamageText, itemFamily, itemGroupKey, itemKind, itemRarity, itemSigned,
} from '../shared/item-facts.js';
import {
  MARKET_PRICE_MAX, MARKET_QTY_MAX, MarketError, buildMarketListing, isMarketListing, marketAvailability,
  marketItemKey, marketListingView, marketMinBid, planMarketBid, planMarketClose,
  mergeMarketPosts, normalizeMarketPrice, planMarketListing, planMarketPrice, planMarketPurchase,
  planMarketWithdraw, sortMarketViews,
} from '../shared/bastion-market.js';
import { goldLabel as _gold } from '../shared/format.js';

export { isMarketListing };

// Vente qui tient quelque chose en dépôt : l'objet (v1, déjà sorti de
// l'inventaire) ou l'or bloqué d'une offre d'enchère → à rendre si on supprime.
export const isEscrowListing = post => {
  if (!isMarketListing(post)) return false;
  const view = marketListingView(post);
  return view.escrow || (view.auction && !!view.bid);
};

const COL = 'bastionAnnonces';
const marketUi = () => ({ family: 'all', mode: 'all', query: '', sort: 'recent', sel: '', sheetOpen: false, activity: false, history: false });
const MK = {
  // Contexte injecté par bastion.js ; valeurs neutres hors de la page Bastion.
  ctx: {
    posts: () => [],
    scopeChar: () => null,
    rerender: () => {},
    patchPost: () => {},
    onPosted: () => {},
    openPost: () => {},
    openTab: () => {},
    draftText: () => '',
    clearDraft: () => {},
  },
  offers: [],      // ventes ouvertes (flux dédié, page Bastion seulement)
  stopFeed: null,
  ui: marketUi(),
  busy: false,
  sell: null,      // état de la modale de mise en vente
  ownPosts: new Map(), // charId → ses annonces (modale ouverte hors Bastion)
};

export function initBastionMarket(ctx = {}) {
  MK.ctx = { ...MK.ctx, ...ctx };
}

// Changement d'aventure : rien ne doit survivre d'une table à l'autre.
export function resetBastionMarket() {
  MK.stopFeed?.();
  MK.offers = [];
  MK.ui = marketUi();
  MK.ownPosts = new Map();
  _upgradeLoad = null;
}

// Le mur ne garde que ses 80 posts récents : ce flux borné aux ventes OUVERTES
// garantit qu'une vieille vente ne quitte jamais le Marché (ni ne reste
// ouverte sans bouton Retirer). Deux égalités, aucun tri → index
// mono-champ fusionnés, rien à créer. Coupé à la navigation suivante.
export function startMarketFeed() {
  MK.stopFeed?.();
  const stop = subscribeWhereEquals(COL, { type: 'offre', status: 'active' }, { max: 100 }, docs => {
    MK.offers = (docs || []).map(normalizeBastionWallPost).filter(isMarketListing);
    _rerender();
  }, { onUnavailable: () => { MK.offers = []; MK.ctx.requestHistory?.(); } });
  const own = () => {
    stop();
    if (MK.stopFeed === own) MK.stopFeed = null;
  };
  MK.stopFeed = own;
  document.addEventListener('app:page-changed', own, { once: true });
}

// ── Données ───────────────────────────────────
const _uid = () => STATE.user?.uid || '';
const _today = () => new Date().toLocaleDateString('fr-FR');
const _actor = () => ({
  actorUid: _uid(),
  actorName: STATE.user?.pseudo || STATE.user?.displayName || STATE.user?.email || '',
});
const _rerender = () => { if (STATE.currentPage === 'bastion') MK.ctx.rerender(); };
const _char = id => (STATE.characters || []).find(c => c.id === id) || null;
const _catalog = item => (item?.itemId ? MK.ctx.catalogItem?.(item.itemId) || (getCachedCollection('shop') || []).find(entry => entry.id === item.itemId) : null) || null;
const _lot = view => `${view.name}${view.qty > 1 ? ` ×${view.qty}` : ''}`;

// Vente v2 ouverte : l'objet montré est l'exemplaire ACTUEL du vendeur (celui
// que l'achat prendra : rangé d'abord), améliorations comprises — pas la copie
// faite à la mise en vente. Vente close ou v1 : la copie de l'annonce.
function _liveItem(view) {
  if (view.escrow || view.state !== 'open') return view.item;
  const seller = _char(view.sellerCharId);
  const inventory = Array.isArray(seller?.inventaire) ? seller.inventaire : [];
  // Même choix d'exemplaire que l'achat (bastion-market.js, _units) : le même
  // exemplaire d'abord ; une vente d'objet neuf retrouve un exemplaire amélioré depuis.
  const key = marketItemKey(view.item);
  const identity = itemGroupKey(view.item, { upgrades: false });
  const loose = identity === key;
  const worn = new Set(resolveEquippedInventoryIndices(seller || {}).values());
  const matching = inventory.map((item, index) => ({ item, index }))
    .filter(({ item }) => item && typeof item === 'object'
      && (marketItemKey(item) === key || (loose && itemGroupKey(item, { upgrades: false }) === identity)))
    .sort((a, b) => Number(marketItemKey(a.item) !== key) - Number(marketItemKey(b.item) !== key));
  return (matching.find(m => !worn.has(m.index)) || matching[0])?.item || view.item;
}
function _view(post) {
  const view = marketListingView(post);
  const item = _liveItem(view);
  return item === view.item ? view : { ...view, item, rarity: itemRarity(item) };
}

// Revente d'un exemplaire : même calcul que l'Inventaire (prix de reprise +
// part de ses améliorations au tarif actuel).
const _resale = item => getInventoryItemResaleValue(item, _catalog(item)) + upgradeResaleBonus(item, getUpgradeSettings());
// Tarifs d'amélioration (world/upgrade_settings) lus une fois, seulement si un
// objet affiché est amélioré ; `onLoaded` redessine si les tarifs ont changé.
let _upgradeLoad = null;
function _ensureUpgradeSettings(items, onLoaded = _rerender) {
  if (!items.some(item => hasUpgrades(item))) return;
  const shown = getUpgradeSettings();
  _upgradeLoad ||= loadUpgradeSettings().catch(() => shown);
  _upgradeLoad.then(settings => { if (settings !== shown) onLoaded(); });
}

function _posts() {
  return mergeMarketPosts(MK.offers, (MK.ctx.posts() || []).filter(isMarketListing)).filter(isMarketListing);
}
const _post = id => _posts().find(post => post.id === id) || null;
function _views() {
  return _posts().map(_view);
}
const _isMine = view => !!view && view.sellerUid === _uid();
const _canManage = view => _isMine(view) || !!STATE.isAdmin;
const _canAdjudicate = (view, seller = _char(view.sellerCharId)) => !!STATE.isAdmin
  || (!!_uid() && (view.authorUid === _uid() || (view.authorCharId === view.sellerCharId && seller?.uid === _uid())));
const _isSellerAuction = view => view.auction && !STATE.isAdmin && _canAdjudicate(view);
const _isMyListing = view => _isMine(view) || _isSellerAuction(view);

// Acheteur = personnage « Je joue » du Bastion (sinon le personnage principal).
function _buyer() {
  const scoped = MK.ctx.scopeChar();
  if (scoped) return scoped;
  const chars = getVisibleCharacters({ sorted: true });
  return getDefaultCharForUser(chars, _uid()) || chars[0] || null;
}

function _familyOf(item) {
  return itemFamily(item, { readable: !!getInventoryReadableDocument(item, _catalog(item)) });
}

// Mise à jour locale immédiate (les listeners confirment ensuite).
function _patchLocalChar(id, patch) {
  const current = charSession.getCurrentChar?.();
  new Set([
    _char(id),
    STATE.activeChar?.id === id ? STATE.activeChar : null,
    current?.id === id ? current : null,
  ].filter(Boolean)).forEach(c => Object.assign(c, patch));
}
function _patchLocalPost(id, patch) {
  MK.offers = MK.offers.map(post => (post.id === id ? normalizeBastionWallPost({ ...post, ...patch }) : post));
  MK.ctx.patchPost(id, patch);
}

function _txError(error, fallback) {
  if (error instanceof MarketError || error?.name === 'MarketError') {
    showNotif(error.message, 'error');
    return;
  }
  if (error?.code === 'permission-denied') {
    console.warn('[marché] refusé par les règles Firestore (voir docs/firestore-rules.md)', error);
    showNotif('Refusé par Firestore : le MJ doit déployer les règles du Marché du Bastion.', 'error');
    return;
  }
  notifySaveError(error, fallback);
}

// ── Petits rendus partagés ────────────────────
const _notable = rare => rare >= 2 && !!RARETE_NAMES[rare];
const _rareName = rare => (_notable(rare) ? RARETE_NAMES[rare] : (RARETE_NAMES[1] || 'Commun'));
function _marketKind(item) {
  const name = String(itemKind(item) || 'Objet').trim();
  const labels = { materiau: 'Matériau', materiaux: 'Matériaux', equipement: 'Équipement', ingredient: 'Ingrédient', quete: 'Quête', elixir: 'Élixir' };
  const key = name.toLowerCase();
  return Object.hasOwn(labels, key) ? labels[key] : name.charAt(0).toUpperCase() + name.slice(1);
}
const _rareAttrs = rare => (_notable(rare) ? ` data-r="${rare}" style="--mk-rc:${_rareteColor(RARETE_NAMES[rare]) || '#7a8fa8'}"` : '');
const _chipHtml = chip => `<i class="bs-mk-chip ${chip.cls}">${_esc(chip.t)}</i>`;
const _fact = (label, value, attrs = '') => ((value === '' || value == null) ? '' : `<div${attrs}><span>${_esc(label)}</span><b>${_esc(String(value))}</b></div>`);
// Prix de base + améliorations au tarif actuel (même calcul que l'Inventaire).
const _upgradedValue = (value, item) => upgradedItemValue(value, item, getUpgradeSettings());
// Aussi utilisé depuis la fiche personnage, avant toute ouverture du Bastion.
export function bastionItemThumb(item, catalogItem, cls = 'bs-item-image') {
  const image = getInventoryItemImage(item, catalogItem);
  return `<span class="${cls}" aria-hidden="true">${image
    ? `<img src="${_esc(image)}" alt="" loading="lazy" decoding="async">`
    : shopSymbol({ ...catalogItem, ...item })}</span>`;
}

const _icon = item => bastionItemThumb(item, _catalog(item), 'bs-mk-ic');
const _ago = ts => timeAgo(ts, { invalid: '', prefix: 'il y a ' });

// Prix affiché : offre en cours (ou départ) pour une enchère.
const _shown = view => (view.auction && view.bid ? view.bid.amount : view.price);
const _bidCount = view => (view.bidCount ? `${plural(view.bidCount, 'offre')}` : 'aucune offre');
function _auctionLine(view) {
  if (!view.auction || view.state !== 'open') return '';
  const offer = view.bid ? `Meilleure offre ${_esc(_gold(view.bid.amount))} · ${_esc(view.bid.name)}` : `Départ ${_esc(_gold(view.price))}`;
  return `<span class="bs-mk-auc">${offer} · ${_bidCount(view)}</span>`;
}

function _stateLine(view) {
  if (view.auction && view.state === 'sold') return `✓ Adjugée à ${_esc(view.buyerName || '?')} · ${_esc(_gold(view.bid?.amount || view.price))}`;
  if (view.auction && view.state === 'withdrawn') return view.unsold ? 'Enchère sans offre' : view.failed ? 'Enchère annulée : objet indisponible' : 'Enchère annulée';
  if (view.state === 'sold') return `✓ Vendu à ${_esc(view.buyerName || '?')}${view.soldAt ? ` · ${_ago(view.soldAt)}` : ''}`;
  if (view.state === 'withdrawn') return 'Retirée de la vente';
  const who = _isMine(view) ? (view.auction ? 'Ton enchère' : 'Ta vente') : `Vendu par ${_esc(view.sellerName)}`;
  return `${who}${view.ts ? ` · ${_ago(view.ts)}` : ''}`;
}

// L'objet est-il encore achetable (présent et rangé chez le vendeur) ? Lu sur la
// fiche locale ; la transaction d'achat revérifie sur la fiche fraîche.
const _avail = view => marketAvailability(view, _char(view.sellerCharId));
function _availWarn(view) {
  if (view.state !== 'open') return '';
  const { ok, reason } = _avail(view);
  if (ok) return '';
  const mine = _isMine(view);
  if (reason === 'worn' && view.auction) return mine ? 'Tu portes cet objet : range-le pour pouvoir l’adjuger.' : `${view.sellerName} porte encore cet objet : il devra le ranger pour l’adjuger.`;
  if (reason === 'worn') return mine ? 'Tu portes cet objet : déséquipe-le pour qu’il puisse être acheté.' : `${view.sellerName} porte encore cet objet : achat possible quand il l’aura rangé.`;
  return mine ? 'Cet objet n’est plus dans ton inventaire : retire la vente.' : `${view.sellerName} n’a plus cet objet.`;
}

// Bouton d'achat : désactivé (avec la raison) plutôt qu'une erreur au clic.
function _buyButton(view, cls = '') {
  const buyer = _buyer();
  if (!buyer) return '';
  const price = view.auction ? view.buyNow : view.price;
  const label = view.auction ? `Achat immédiat · ${_esc(_gold(price))}` : 'Acheter';
  const ownBid = view.bid && view.bid.charId === buyer.id ? view.bid.amount : 0;
  const missing = price - calcOr(buyer) - ownBid;
  const warn = _availWarn(view);
  if (warn) return `<button type="button" class="bs-w-btn bs-w-go ${cls}" disabled title="${_esc(warn)}">${label}</button>`;
  return missing > 0
    ? `<button type="button" class="bs-w-btn bs-w-go ${cls}" disabled title="Il manque ${_esc(_gold(missing))} à ${_esc(buyer.nom || 'ce personnage')}">${label}</button>`
    : `<button type="button" class="bs-w-btn bs-w-go ${cls}" data-action="_mkBuy" data-id="${_esc(view.id)}" data-price="${price}" title="Acheter avec ${_esc(buyer.nom || 'ce personnage')}">${label}</button>`;
}

// Enchère : bouton « Enchérir » (offre minimale proposée) + achat immédiat.
function _bidButtons(view, cls = '') {
  const buyer = _buyer();
  if (!buyer || view.state !== 'open') return '';
  const min = marketMinBid(view);
  const self = view.bid && view.bid.charId === buyer.id;
  const missing = min - calcOr(buyer) - (self ? view.bid.amount : 0);
  const bid = missing > 0
    ? `<button type="button" class="bs-w-btn ${cls}" disabled title="Il manque ${_esc(_gold(missing))} à ${_esc(buyer.nom || 'ce personnage')}">Enchérir</button>`
    : `<button type="button" class="bs-w-btn bs-mk-bid ${cls}" data-action="_mkBid" data-id="${_esc(view.id)}" data-min="${min}" title="${self ? 'Relever ta propre offre' : `Enchérir avec ${_esc(buyer.nom || 'ce personnage')}`}">${self ? 'Relever' : 'Enchérir'} · ${_esc(_gold(min))}</button>`;
  const lead = self && cls !== 'bs-mk-buy' ? '<span class="bs-mk-lead">✓ Tu mènes</span>' : '';
  return lead + bid + (view.buyNow > _shown(view) ? _buyButton(view, cls) : '');
}

// Bouton « Adjuger » (vendeur ou MJ) : désactivé, avec la raison, si l'objet
// n'est pas rangé chez le vendeur.
function _adjudicateButton(view, cls = 'bs-w-go', label = 'Accepter l’offre') {
  if (!view.auction || !view.bid || !_canAdjudicate(view)) return '';
  const warn = _availWarn(view);
  return warn
    ? `<button type="button" class="bs-w-btn ${cls}" disabled title="${_esc(warn)}">${label} · ${_esc(_gold(view.bid.amount))}</button>`
    : `<button type="button" class="bs-w-btn ${cls}" data-action="_mkAdjudicate" data-id="${_esc(view.id)}" data-amount="${view.bid.amount}" title="Accepter l’offre de ${_esc(view.bid.name)}">${label} · ${_esc(_gold(view.bid.amount))}</button>`;
}

// Actions du vendeur : modifier (prix ; enchère : départ et achat immédiat),
// retirer, et pour une enchère adjuger quand l'offre lui convient.
function _sellerButtons(view, cls = '') {
  return `${_adjudicateButton(view, `bs-w-go ${cls}`)}<button type="button" class="bs-w-btn ${cls}" data-action="_mkPrice" data-id="${_esc(view.id)}">${view.auction ? 'Modifier' : 'Modifier le prix'}</button><button type="button" class="bs-w-btn ${cls}" data-action="_mkWithdraw" data-id="${_esc(view.id)}">Retirer</button>`;
}

// ══════════════════════════════════════════════
// FIL DU MUR — l'objet joint à l'annonce
// ══════════════════════════════════════════════
export function marketWallBlockHtml(post) {
  const view = _view(post);
  const item = view.item;
  _ensureUpgradeSettings([item]);
  const chips = itemChips(item).map(_chipHtml).join('');
  let actions = '';
  if (view.state === 'open') {
    actions = _isMine(view) ? _sellerButtons(view, 'bs-w-sm')
      : _isSellerAuction(view) ? _adjudicateButton(view, 'bs-w-go bs-w-sm')
      : view.auction ? _bidButtons(view, 'bs-w-sm') : _buyButton(view, 'bs-w-sm');
  } else {
    actions = `<span class="bs-mk-state is-${view.state}">${_stateLine(view)}</span>`;
  }
  return `<div class="bs-mk-lot${view.state !== 'open' ? ' is-closed' : ''}"${_rareAttrs(view.rarity)}>
    <button type="button" class="bs-mk-lot-item" data-action="_mkOpenListing" data-id="${_esc(view.id)}" title="Voir la fiche au Marché">
      ${_icon(item)}
      <span class="bs-mk-txt"><span class="bs-mk-name"><b>${_esc(view.name)}</b>${view.qty > 1 ? `<em>×${view.qty}</em>` : ''}</span><span class="bs-mk-line">${_esc(_rareName(view.rarity))} · ${_esc(_marketKind(item))}</span></span>
      ${chips ? `<span class="bs-mk-chips">${chips}</span>` : ''}
    </button>
    <div class="bs-mk-lot-ft">
      <span class="bs-mk-price">${_esc(_gold(_shown(view)))}${view.qty > 1 && !view.auction ? `<small>${_esc(_gold(view.unitPrice))} / u.</small>` : ''}</span>
      <span class="bs-mk-lot-acts">${actions}</span>
    </div>
    ${_auctionLine(view) ? `<p class="bs-mk-auc-row">${_auctionLine(view)}</p>` : ''}
    ${_availWarn(view) ? `<p class="bs-mk-warn">⚠ ${_esc(_availWarn(view))}</p>` : ''}
  </div>`;
}

// Ligne courte de la colonne « Offres & demandes ».
export function marketSideLabel(post) {
  const view = _view(post);
  return view.auction ? `${_lot(view)} · enchère ${_gold(_shown(view))}` : `${_lot(view)} · ${_gold(view.price)}`;
}

export function marketOpenCount() {
  return _views().filter(view => view.state === 'open').length;
}

// ══════════════════════════════════════════════
// ONGLET MARCHÉ — une liste + une fiche
// ══════════════════════════════════════════════
function _matches(view, mode = MK.ui.mode) {
  if (mode === 'mine' && !_isMyListing(view)) return false;
  if (mode === 'auction' && !view.auction) return false;
  if (mode === 'fixed' && view.auction) return false;
  if (MK.ui.family !== 'all' && _familyOf(view.item) !== MK.ui.family) return false;
  return _searchIncludes(`${view.name} ${_marketKind(view.item)} ${view.item.type || ''} ${view.sellerName}`, MK.ui.query);
}

function _resetFilters() {
  MK.ui.family = MK.ui.mode = 'all';
  MK.ui.query = '';
}

function _rowHtml(view, buyerId) {
  const sel = MK.ui.sel === view.id;
  const chips = itemChips(view.item).map(_chipHtml).join('');
  const live = view.state === 'open';
  const warning = live && _isMine(view) ? _availWarn(view) : '';
  const mine = _isMyListing(view);
  const ahead = view.auction && !!buyerId && view.bid?.charId === buyerId;
  const label = !view.auction ? 'Prix fixe' : !live ? 'Enchère'
    : ahead ? 'Ton offre en tête' : mine && view.bid ? 'Offre reçue' : `Enchère · ${_bidCount(view)}`;
  const seller = [view.sellerName, view.ts ? _ago(view.ts) : ''].filter(Boolean).join(' · ');
  return `<button type="button" class="bs-mk-row${sel ? ' is-sel' : ''}${live ? '' : ' is-closed'}"${_rareAttrs(view.rarity)} data-action="_mkSelect" data-id="${_esc(view.id)}" aria-pressed="${sel}">
    ${_icon(view.item)}
    <span class="bs-mk-txt">
      <span class="bs-mk-name"><b>${_esc(view.name)}</b>${view.qty > 1 ? `<em>×${view.qty}</em>` : ''}</span>
      <span class="bs-mk-line">${_esc(_marketKind(view.item))}${_notable(view.rarity) ? ` · ${_esc(_rareName(view.rarity))}` : ''}</span>
    </span>
    ${chips ? `<span class="bs-mk-chips">${chips}</span>` : ''}
    <span class="bs-mk-owner">${live ? _esc(seller) : _stateLine(view)}${warning ? `<span class="bs-mk-row-warn">${_esc(warning)}</span>` : ''}</span>
    <span class="bs-mk-price"><small class="${view.auction ? 'is-bid' : ''}">${label}</small><strong>${_esc(_gold(_shown(view)))}</strong></span>
  </button>`;
}

function _section(title, views, buyerId, empty = '') {
  if (!views.length && !empty) return '';
  return `<section class="bs-mk-sec"><h3 class="bs-mk-sh">${title}<span>${views.length}</span></h3>
    ${views.length ? `<div class="bs-mk-rows">${views.map(view => _rowHtml(view, buyerId)).join('')}</div>` : `<p class="bs-mk-empty">${empty}</p>`}
  </section>`;
}

function _listHtml(all) {
  const buyerId = _buyer()?.id;
  const open = sortMarketViews(all.filter(view => view.state === 'open' && _matches(view)), MK.ui.sort);
  const closed = all.filter(view => view.state !== 'open' && _matches(view))
    .sort((a, b) => (b.soldAt || b.ts) - (a.soldAt || a.ts)).slice(0, 30);
  const filtering = MK.ui.family !== 'all' || MK.ui.mode !== 'all' || !!MK.ui.query;
  const forSale = open.filter(view => !_isMyListing(view));
  const mine = open.filter(_isMyListing);
  const emptyForSale = all.some(view => view.state === 'open')
    ? (filtering ? 'Aucune vente ne correspond. <button type="button" class="bs-link" data-action="_mkClear">Effacer les filtres</button>' : 'Aucune vente d’un autre aventurier pour l’instant.')
    : 'Le marché est vide. Mets un objet en vente : il apparaîtra ici et sur le mur.';
  const ready = MK.ctx.historyReady?.();
  const openHistory = MK.ui.history;
  const detail = closed.length ? `<div class="bs-mk-rows">${closed.map(view => _rowHtml(view, buyerId)).join('')}</div>`
    : `<p class="bs-mk-empty">${ready ? 'Aucune vente passée parmi les dernières annonces.' : 'Chargement des annonces…'}</p>`;
  return `${_section('En vente', forSale, buyerId, mine.length ? '' : emptyForSale)}
    ${_section('Mes ventes', mine, buyerId)}
    <section class="bs-mk-sec">
      <button type="button" class="bs-mk-sh bs-mk-hist-toggle" data-action="_mkHistory" aria-expanded="${openHistory}">${MK.ctx.icon('history')} Historique récent${ready ? `<span>${closed.length}</span>` : ''}${MK.ctx.icon('down')}</button>
      ${openHistory ? detail : ''}
    </section>`;
}

function _compareHtml(buyer, item) {
  const slot = itemCompareSlot(buyer, item);
  if (!slot) return '';
  const occupant = buyer.equipement?.[slot.id] || null;
  const rows = itemCompareRows(item, occupant);
  const fmt = v => (typeof v === 'number' ? itemSigned(v) : v);
  return `<section class="bs-mk-part bs-mk-cmp"><h4>Si ${_esc(buyer.nom || 'ton personnage')} l’équipe</h4>
    <p>${occupant ? `Remplace <b>${_esc(occupant.nom || 'objet')}</b> <small>(${_esc(slot.label)})</small>` : `Emplacement libre <small>(${_esc(slot.label)})</small>`}</p>
    ${rows.length ? `<ul>${rows.map(([k, a, b]) => {
      const dir = typeof a === 'number' ? (b > a ? 'up' : 'down') : '';
      return `<li${dir ? ` class="is-${dir}"` : ''}><span>${_esc(k)}</span><s>${_esc(fmt(a))}</s><i>→</i><b>${_esc(fmt(b))}</b>${dir ? `<em>${dir === 'up' ? '▲' : '▼'}</em>` : ''}</li>`;
    }).join('')}</ul>` : '<p class="bs-mk-dim">Aucun changement de bonus.</p>'}
  </section>`;
}

function _sheetActions(view) {
  const jump = `<button type="button" class="bs-w-btn bs-w-sm bs-mk-ghost" data-action="_mkJumpPost" data-id="${_esc(view.id)}">Voir l’annonce</button>`;
  if (view.state !== 'open') return `<footer class="bs-mk-acts"><div class="bs-mk-acts-row">${jump}</div></footer>`;
  const buyer = _buyer();
  let main = '';
  let hint = '';
  if (_isMine(view) || _isSellerAuction(view)) {
    main = _isMine(view) ? _sellerButtons(view) : _adjudicateButton(view);
    hint = _esc(_availWarn(view)) || (!view.auction ? 'Ta vente : l’objet reste dans ton inventaire jusqu’à l’achat.'
      : view.bid ? `Adjuge quand l’offre te convient : l’objet part à ${_esc(view.bid.name)} et ${_esc(_gold(view.bid.amount))} arrivent dans ta bourse.`
        : 'Ton enchère : l’objet reste dans ton inventaire jusqu’à ce que tu l’adjuges.');
  } else if (buyer && view.auction) {
    main = _bidButtons(view, 'bs-mk-buy');
    hint = _esc(_availWarn(view)) || 'L’or est réservé tant que ton offre est en tête. Une surenchère ou un retrait le libère.';
  } else if (buyer) {
    const missing = view.price - calcOr(buyer);
    main = _buyButton(view, 'bs-mk-buy');
    hint = _esc(_availWarn(view)) || (missing > 0
      ? `Il manque ${_esc(_gold(missing))} à ${_esc(buyer.nom || 'ce personnage')}.`
      : `${_esc(buyer.nom || 'Ton personnage')} : ${_esc(_gold(calcOr(buyer)))} → ${_esc(_gold(calcOr(buyer) - view.price))}`);
  } else {
    hint = 'Il faut un personnage de cette aventure pour acheter.';
  }
  const moderate = !_isMine(view) && STATE.isAdmin
    ? `${_adjudicateButton(view, 'bs-w-sm bs-mk-ghost', 'Adjuger (MJ)')}<button type="button" class="bs-w-btn bs-w-sm bs-mk-ghost" data-action="_mkPrice" data-id="${_esc(view.id)}">Modifier (MJ)</button><button type="button" class="bs-w-btn bs-w-sm bs-mk-ghost" data-action="_mkWithdraw" data-id="${_esc(view.id)}">${view.auction && view.bid ? 'Annuler l’enchère (MJ)' : 'Retirer (MJ)'}</button>` : '';
  return `<div class="bs-mk-acts">
    <div class="bs-mk-acts-price">
      <b>${_esc(_gold(_shown(view)))}</b>
      ${view.auction ? `<small>${view.bid ? `En tête : ${_esc(view.bid.name)}` : 'Prix de départ'} · ${_bidCount(view)}</small>`
        : view.qty > 1 ? `<small>${_esc(_gold(view.unitPrice))} / u.</small>` : ''}
    </div>
    ${main ? `<div class="bs-mk-acts-main">${main}</div>` : ''}
    ${hint ? `<p class="bs-mk-hint">${hint}</p>` : ''}
    <div class="bs-mk-acts-row">${jump}${moderate}</div>
  </div>`;
}

const _sheetClose = () => `<button type="button" class="bs-mk-sheet-x" data-action="_mkCloseSheet" aria-label="Fermer la fiche" title="Fermer (Échap)">${MK.ctx.icon('close')}</button>`;

// Les objets actuels ont des traits textuels ; quelques imports incluent une fiche par trait.
function _traitLine(trait) {
  const clean = value => typeof value === 'string' ? value.trim() : '';
  const label = clean(trait) || clean(trait?.nom) || clean(trait?.name);
  const effect = clean(trait?.desc) || clean(trait?.description) || clean(trait?.effet);
  if (!label && !effect) return '';
  return `<li><b>${_esc(label || effect)}</b>${label && effect && effect !== label ? `<span>${_esc(effect)}</span>` : ''}</li>`;
}

function _sheetHtml(view) {
  const item = view.item;
  const cat = _catalog(item);
  const bonuses = itemBonuses(item);
  const armor = isArmorItem(item);
  const traits = getItemTraits(item).map(_traitLine).join('');
  const effect = String(getItemEffectText(item) || '').trim();
  const description = String(item.description || '').trim();
  const value = getInventoryItemValue(item, cat);
  const upgraded = _upgradedValue(value, item);
  const resale = _resale(item);
  const buyer = view.state === 'open' && !_isMine(view) ? _buyer() : null;
  const per = view.qty > 1 ? ' / u.' : '';
  const facts = [
    _fact('Dégâts', item.degats ? itemDamageText(item) : ''),
    _fact('Toucher', item.toucher || (item.toucherStat ? statShort(item.toucherStat) : '')),
    _fact('Portée', item.portee),
    _fact('Maniement', isWeaponItem(item) ? weaponHandsLabel(item) : ''),
    _fact('CA', armor ? itemSigned(bonuses.find(b => b.k === 'CA')?.v || 0) : ''),
    _fact('Set', item.set),
    _fact('Valeur', value || upgraded.upgrades ? _gold(value) + per : '', valueTipAttrs(upgradedValueTipRows(upgraded, _gold, per))),
    _fact('Revente', resale ? _gold(resale) + per : ''),
  ].join('');
  const bonusHtml = bonuses.filter(b => b.v && !(armor && b.k === 'CA'))
    .map(b => _chipHtml({ t: `${b.k} ${itemSigned(b.v)}`, cls: b.cls })).join('');
  return `<aside class="bs-mk-sheet"${_rareAttrs(view.rarity)} data-selected="${_esc(view.id)}" data-scroll-key="market-${_esc(view.id)}" id="bs-mk-sheet" aria-label="Fiche de ${_esc(view.name)}">
    <div class="bs-mk-caption"><h3 class="bs-trade-title">${view.auction ? 'Enchère' : 'Prix fixe'}</h3>${_sheetClose()}</div>
    <header class="bs-mk-head">
      ${_icon(item)}
      <div class="bs-mk-id">
        <span class="bs-mk-kicker"><b>${_esc(_rareName(view.rarity))}</b> · ${_esc(_marketKind(item))}</span>
        <h3>${_esc(view.name)}${view.qty > 1 ? ` <em>×${view.qty}</em>` : ''}</h3>
        <span class="bs-mk-status is-${view.state}">${_stateLine(view)}</span>
      </div>
    </header>
    ${_sheetActions(view)}
    ${view.text ? `<blockquote class="bs-mk-quote">${_esc(view.text)}</blockquote>` : ''}
    ${facts ? `<div class="bs-mk-facts">${facts}</div>` : ''}
    ${bonusHtml ? `<section class="bs-mk-part"><h4>Bonus</h4><div class="bs-mk-tags">${bonusHtml}</div></section>` : ''}
    ${traits ? `<section class="bs-mk-part"><h4>Traits</h4><ul class="bs-mk-traits">${traits}</ul></section>` : ''}
    ${effect ? `<section class="bs-mk-part"><h4>Effet</h4><p>${_esc(effect)}</p></section>` : ''}
    ${description && description !== effect ? `<section class="bs-mk-part"><h4>Description</h4><p class="is-edito">${_esc(description)}</p></section>` : ''}
    ${buyer ? _compareHtml(buyer, item) : ''}
  </aside>`;
}

function _summarySheetHtml(all) {
  const buyer = _buyer();
  const open = all.filter(view => view.state === 'open');
  const offers = buyer ? open.filter(view => view.auction && view.bid?.charId === buyer.id) : [];
  const locked = offers.reduce((sum, view) => sum + view.bid.amount, 0);
  const mine = open.filter(_isMyListing);
  const adjudicate = mine.filter(view => view.auction && view.bid);
  const links = (title, items) => items.length ? `<section class="bs-mk-tracker">
    <h4>${title}</h4>
    ${items.map(view => `<button type="button" data-action="_mkTracked" data-id="${_esc(view.id)}">
      ${_icon(view.item)}<span>${_esc(_lot(view))}</span><b>${_esc(_gold(view.bid.amount))}</b>${MK.ctx.icon('right')}
    </button>`).join('')}</section>` : '';
  return `<aside class="bs-mk-sheet is-summary" id="bs-mk-sheet" aria-label="Activité du Marché">
    <h3 class="bs-trade-title">Mon activité</h3>
    <button class="bs-mk-brief" type="button" aria-expanded="${MK.ui.activity}" data-action="_mkActivity">
      Mon activité <span>${adjudicate.length ? `${plural(adjudicate.length, 'offre')} à examiner` : buyer ? _esc(_gold(calcOr(buyer))) : ''}</span>${MK.ctx.icon('down')}
    </button>
    ${buyer ? `<header class="bs-mk-wallet">
      ${characterAvatarHtml(buyer, { size: 44, radius: '50%', border: '0' })}
      <div><span>Solde disponible</span><strong>${_esc(buyer.nom || 'Personnage')}</strong></div>
      <b>${_esc(_gold(calcOr(buyer)))}</b>
    </header>` : '<p class="bs-overview-note">Sélectionne un personnage pour acheter ou vendre.</p>'}
    <dl class="bs-mk-totals">
      <div><dt>Mes ventes en cours</dt><dd>${mine.length}</dd></div>
      ${buyer ? `<div><dt>Or engagé aux enchères</dt><dd>${_esc(_gold(locked))}</dd></div>` : ''}
    </dl>
    ${links('Offres à examiner', adjudicate)}
    ${links('En tête des enchères', offers)}
    <div class="bs-mk-info">
      <p>Choisis un objet pour consulter ses effets et le comparer à ton équipement.</p>
      <details>
        <summary>Ventes et enchères</summary>
        <p>À prix fixe, l’objet reste chez le vendeur jusqu’à l’achat. Il doit être déséquipé pour pouvoir changer de main.</p>
        <p>Aux enchères, la meilleure offre bloque l’or jusqu’à l’adjudication. Une surenchère ou un retrait le rend aussitôt disponible.</p>
      </details>
    </div>
  </aside>`;
}


function _marketModes(all) {
  const open = all.filter(view => view.state === 'open' && _matches(view, 'all'));
  const filters = [
    ['all', 'Tout', open.length],
    ['fixed', 'Prix fixe', open.filter(view => !view.auction).length],
    ['auction', 'Enchères', open.filter(view => view.auction).length],
    ['mine', 'Mes ventes', open.filter(_isMyListing).length],
  ];
  return filters.map(([id,label,count]) => `<button type="button" data-action="_mkMode" data-mode="${id}" aria-pressed="${MK.ui.mode === id}">${label} <span>${count}</span></button>`).join('');
}

export function renderMarketTab() {
  const all = _views();
  MK.ctx.displayItems?.(all.map(view => view.item?.itemId));
  _ensureUpgradeSettings(all.map(view => view.item));
  const sel = all.find(view => view.id === MK.ui.sel && _matches(view) && (view.state === 'open' || MK.ui.history)) || null;
  if (!sel) {
    MK.ui.sel = '';
    MK.ui.sheetOpen = false;
  }
  const open = all.filter(view => view.state === 'open');
  const counts = { all: open.length };
  open.forEach(view => { const f = _familyOf(view.item); counts[f] = (counts[f] || 0) + 1; });
  const families = ITEM_FAMILIES.filter(f => counts[f.id] || MK.ui.family === f.id);
  const sorts = [['recent', 'Plus récentes'], ['price-asc', 'Prix croissant'], ['price-desc', 'Prix décroissant'], ['rarity', 'Rareté']];
  return `<div class="bs-mk${sel && MK.ui.sheetOpen ? ' is-sheet-open' : ''}">
    <section class="bs-mk-browser">
      <header class="bs-section-head">
        <h2>Marché</h2>
        ${_buyer() ? `<button type="button" class="bs-btn is-primary" data-action="_mkOpenSell">${MK.ctx.icon('plus')} Mettre en vente</button>` : ''}
      </header>
      <div class="bs-mk-tools">
        <label class="bs-search">${MK.ctx.icon('search')}<input id="bs-mk-q" type="search" placeholder="Objet ou vendeur…" value="${_esc(MK.ui.query)}" data-input="_mkSearch" autocomplete="off" aria-label="Rechercher au Marché"></label>
        <select class="bs-select" data-change="_mkFamily" aria-label="Famille d’objets">
          <option value="all">Toutes catégories</option>
          ${families.map(f => `<option value="${_esc(f.id)}"${MK.ui.family === f.id ? ' selected' : ''}>${_esc(f.label)} (${counts[f.id] || 0})</option>`).join('')}
        </select>
        <select class="bs-select" data-change="_mkSort" aria-label="Trier les ventes">${sorts.map(([id, label]) => `<option value="${id}"${MK.ui.sort === id ? ' selected' : ''}>${label}</option>`).join('')}</select>
      </div>
      <div class="bs-mk-modes" role="group" aria-label="Filtrer les ventes">
        ${_marketModes(all)}
      </div>
      <div class="bs-mk-list" id="bs-mk-list">${_listHtml(all)}</div>
    </section>
    ${sel && MK.ui.sheetOpen ? '<button type="button" class="bs-mk-dismiss" tabindex="-1" data-action="_mkCloseSheet" aria-label="Retour au marché"></button>' : ''}
    ${sel ? _sheetHtml(sel) : _summarySheetHtml(all)}
  </div>`;
}


function _focusListing() {
  const close = document.querySelector('.bs-mk.is-sheet-open .bs-mk-sheet-x');
  close?.focus({ preventScroll: true });
}

function _select(id) {
  MK.ui.sel = id;
  MK.ui.sheetOpen = true;
  _rerender();
  _focusListing();
}

function _closeSheet() {
  const id = MK.ui.sel;
  MK.ui.sel = '';
  MK.ui.sheetOpen = false;
  _rerender();
  const button = document.querySelector(`[data-action="_mkTracked"][data-id="${CSS.escape(id)}"]`);
  const card = document.querySelector(`[data-action="_mkSelect"][data-id="${CSS.escape(id)}"]`);
  (card || button || document.getElementById('bs-mk-q'))?.focus({ preventScroll: true });
}

// Depuis le fil : l'onglet Marché s'ouvre sur la fiche de l'objet.
function _openListing(id) {
  const view = _views().find(entry => entry.id === id);
  if (view && view.state !== 'open') MK.ui.history = true;
  _resetFilters();
  MK.ui.sel = id;
  MK.ui.sheetOpen = true;
  MK.ctx.openTab('marche');
  _focusListing();
}

document.addEventListener('keydown', event => {
  if (STATE.currentPage !== 'bastion' || !MK.ui.sheetOpen || event.defaultPrevented) return;
  if (event.key !== 'Escape' && event.key !== 'Tab') return;
  const panel = document.querySelector('.bs-mk.is-sheet-open .bs-mk-sheet');
  if (!panel || document.getElementById('modal-overlay')?.classList.contains('show')) return;
  if (event.key === 'Escape') {
    if (event.target.closest?.('input,textarea,select,.bs-command[open]')) return;
    _closeSheet();
    return;
  }
  // Sur téléphone la fiche recouvre la vitrine : on ne tabule pas derrière.
  if (getComputedStyle(panel).position !== 'fixed') return;
  const controls = panel.querySelectorAll('button:not(:disabled),a[href]');
  const first = controls[0];
  const last = controls[controls.length - 1];
  if (!first) return;
  if (!panel.contains(event.target) || (event.shiftKey ? event.target === first : event.target === last)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
});

// ══════════════════════════════════════════════
// TRANSACTIONS — achat, retrait, prix
// ══════════════════════════════════════════════
async function _buy(id, shownPrice) {
  if (MK.busy) return;
  const post = _post(id);
  const view = post ? marketListingView(post) : null;
  const buyer = _buyer();
  if (!view || view.state !== 'open') { showNotif('Cette vente n’est plus disponible.', 'error'); return; }
  if (!buyer) { showNotif('Choisis le personnage qui achète (« Je joue »).', 'error'); return; }
  const expectedPrice = Number.isFinite(Number(shownPrice)) ? Number(shownPrice) : (view.auction ? view.buyNow : view.price);
  const balance = calcOr(buyer) + (view.bid && view.bid.charId === buyer.id ? view.bid.amount : 0);
  const ok = await confirmModal(`<b>${_esc(_lot(view))}</b> vendu par <b>${_esc(view.sellerName)}</b><br>
    <span style="display:inline-block;margin-top:.45rem">Bourse de ${_esc(buyer.nom || '?')} : ${_esc(_gold(balance))} → <b>${_esc(_gold(balance - expectedPrice))}</b></span>`, {
    title: 'Acheter au Marché',
    confirmLabel: `Acheter · ${_gold(expectedPrice)}`,
    danger: false,
    icon: '🪙',
  }).catch(() => false);
  if (!ok) return;
  MK.busy = true;
  const now = Date.now();
  try {
    const prevId = view.bid && view.bid.charId !== buyer.id ? view.bid.charId : '';
    const result = await runDocsTransaction([
      { col: COL, id },
      { col: 'characters', id: buyer.id },
      { col: 'characters', id: view.sellerCharId },
      ...(prevId ? [{ col: 'characters', id: prevId }] : []),
    ], ([freshPost, freshBuyer, freshSeller, freshPrev]) => {
      const plan = planMarketPurchase({
        post: freshPost, buyer: freshBuyer, seller: freshSeller, prevBidder: freshPrev, buyerUid: _uid(),
        expectedPrice, now, date: _today(), actor: _actor(),
      });
      return {
        writes: [
          { col: 'characters', id: buyer.id, data: plan.buyerPatch },
          { col: 'characters', id: view.sellerCharId, data: plan.sellerPatch },
          ...(plan.refund ? [{ col: 'characters', id: plan.refund.charId, data: plan.refund.patch }] : []),
          { col: COL, id, data: plan.postPatch },
        ],
        result: { ...plan, sellerOwnerUid: String(freshSeller?.uid || '') },
      };
    });
    _patchLocalChar(buyer.id, result.buyerPatch);
    _patchLocalChar(view.sellerCharId, result.sellerPatch);
    if (result.refund) {
      _patchLocalChar(result.refund.charId, result.refund.patch);
      void _notify(result.refund.uid, { actor: buyer, postId: id, kind: 'outbid', text: `${_lot(result.view)} · acheté immédiatement, ton offre t’est rendue` });
    }
    _patchLocalPost(id, result.postPatch);
    void _notifySale(result.view, buyer, id, result.sellerOwnerUid || result.view.sellerUid);
    showNotif(`🪙 ${_lot(result.view)} rejoint l’inventaire de ${buyer.nom || '?'} · −${_gold(result.view.price)}`, 'success');
  } catch (error) {
    _txError(error, 'L’achat n’a pas abouti.');
  } finally {
    MK.busy = false;
    _rerender();
  }
}

// Cloche du mur : `actor` = personnage affiché comme auteur de l'événement.
async function _notify(targetUid, { actor, postId, kind, text }) {
  if (!targetUid || targetUid === _uid()) return;
  await addToCol('bastionWallNotifications', {
    targetUid,
    actorUid: _uid(),
    actorCharId: actor?.id || actor?.charId || '',
    actorName: actor?.nom || actor?.name || 'Personnage',
    postId,
    kind,
    text: String(text || '').slice(0, 180),
    ts: Date.now(),
  }, { silent: true }).catch(error => console.debug('[marché] notification indisponible', error?.code || error));
}
// Le propriétaire du personnage vendeur est prévenu par la cloche du mur.
const _notifySale = (view, buyer, postId, targetUid) =>
  _notify(targetUid, { actor: buyer, postId, kind: 'sale', text: `${_lot(view)} · ${_gold(view.price)}` });

// Enchérir : l'or est bloqué, l'enchérisseur battu remboursé (même transaction).
async function _bid(id, minShown) {
  if (MK.busy) return;
  const post = _post(id);
  const view = post ? marketListingView(post) : null;
  const bidder = _buyer();
  if (!view || view.state !== 'open') { showNotif('Cette enchère n’est plus ouverte.', 'error'); return; }
  if (!bidder) { showNotif('Choisis le personnage qui enchérit (« Je joue »).', 'error'); return; }
  const min = Math.max(marketMinBid(view), Number(minShown) || 0);
  const value = await promptModal(`<b>${_esc(_lot(view))}</b> — ${view.bid ? `offre actuelle ${_esc(_gold(view.bid.amount))} (${_esc(view.bid.name)})` : `départ ${_esc(_gold(view.price))}`}.<br>Ton offre, en or (minimum ${_esc(_gold(min))}). L’or de ${_esc(bidder.nom || '?')} est bloqué tant que l’offre est la meilleure.`, {
    title: 'Enchérir', default: String(min), confirmLabel: 'Enchérir', required: true,
  }).catch(() => null);
  if (value == null) return;
  MK.busy = true;
  const now = Date.now();
  try {
    const prevId = view.bid && view.bid.charId !== bidder.id ? view.bid.charId : '';
    const plan = await runDocsTransaction([
      { col: COL, id },
      { col: 'characters', id: bidder.id },
      ...(prevId ? [{ col: 'characters', id: prevId }] : []),
    ], ([freshPost, freshBidder, freshPrev]) => {
      const result = planMarketBid({ post: freshPost, bidder: freshBidder, prevBidder: freshPrev, amount: value, buyerUid: _uid(), now, date: _today() });
      return {
        writes: [
          { col: 'characters', id: bidder.id, data: result.bidderPatch },
          ...(result.refund ? [{ col: 'characters', id: result.refund.charId, data: result.refund.patch }] : []),
          { col: COL, id, data: result.postPatch },
        ],
        result,
      };
    });
    _patchLocalChar(bidder.id, plan.bidderPatch);
    if (plan.refund) _patchLocalChar(plan.refund.charId, plan.refund.patch);
    _patchLocalPost(id, plan.postPatch);
    if (plan.outbid) void _notify(plan.outbid.uid, { actor: bidder, postId: id, kind: 'outbid', text: `${_lot(plan.view)} · ${_gold(plan.amount)} (ton offre t’est rendue)` });
    void _notify(plan.view.sellerUid, { actor: bidder, postId: id, kind: 'bid', text: `${_lot(plan.view)} · ${_gold(plan.amount)}` });
    showNotif(`⚖ Offre de ${_gold(plan.amount)} sur ${_lot(plan.view)}`, 'success');
  } catch (error) {
    _txError(error, 'L’offre n’a pas abouti.');
  } finally {
    MK.busy = false;
    _rerender();
  }
}

// Adjuger : le vendeur (ou le MJ) accepte la meilleure offre, quand il le
// décide. L'objet passe au gagnant, son or bloqué au vendeur (une transaction).
async function _adjudicate(id, shownAmount) {
  if (MK.busy) return;
  const post = _post(id);
  const view = post ? marketListingView(post) : null;
  if (!view || view.state !== 'open' || !view.auction || !view.bid) { showNotif('Aucune offre à accepter.', 'error'); return; }
  if (!_canAdjudicate(view)) { showNotif('Seul le vendeur (ou le MJ) peut adjuger cette enchère.', 'error'); return; }
  const expectedBid = Number(shownAmount) || view.bid.amount;
  const ok = await confirmModal(`Adjuger <b>${_esc(_lot(view))}</b> à <b>${_esc(view.bid.name)}</b> pour <b>${_esc(_gold(expectedBid))}</b> ?<br>
    <span style="display:inline-block;margin-top:.45rem">${view.escrow ? 'L’objet en dépôt rejoint le gagnant' : `L’objet quitte l’inventaire de ${_esc(view.sellerName)}`} et l’or arrive dans la bourse du vendeur.</span>`, {
    title: 'Adjuger l’enchère', confirmLabel: `Adjuger · ${_gold(expectedBid)}`, danger: false, icon: '⚖',
  }).catch(() => false);
  if (!ok || MK.busy) return;
  MK.busy = true;
  try {
    const winnerId = view.bid.charId;
    const plan = await runDocsTransaction([
      { col: COL, id },
      { col: 'characters', id: view.sellerCharId },
      { col: 'characters', id: winnerId },
    ], ([freshPost, freshSeller, freshWinner]) => {
      if (freshPost && !_canAdjudicate(marketListingView(freshPost), freshSeller)) throw new MarketError('seller', 'Ce personnage ne peut plus adjuger cette enchère.');
      const result = planMarketClose({
        post: freshPost, seller: freshSeller, winner: freshWinner, expectedBid, now: Date.now(), date: _today(), actor: _actor(),
      });
      return {
        writes: [
          { col: 'characters', id: view.sellerCharId, data: result.sellerPatch },
          { col: 'characters', id: winnerId, data: result.winnerPatch },
          { col: COL, id, data: result.postPatch },
        ],
        result: { ...result, sellerOwnerUid: String(freshSeller?.uid || view.sellerUid) },
      };
    });
    _patchLocalChar(view.sellerCharId, plan.sellerPatch);
    _patchLocalChar(winnerId, plan.winnerPatch);
    _patchLocalPost(id, plan.postPatch);
    const lot = _lot(plan.view);
    const amount = _gold(plan.view.bid.amount);
    void _notify(plan.view.bid.uid, { actor: { id: view.sellerCharId, nom: view.sellerName }, postId: id, kind: 'won', text: `${lot} · ${amount}` });
    // MJ qui adjuge pour un vendeur : le vendeur est prévenu (cloche « vente »).
    void _notify(plan.sellerOwnerUid, { actor: plan.view.bid, postId: id, kind: 'sale', text: `${lot} · ${amount} (enchère)` });
    showNotif(`⚖ ${lot} adjugé à ${plan.view.bid.name} · +${amount}`, 'success');
  } catch (error) {
    _txError(error, 'L’adjudication n’a pas abouti.');
  } finally {
    MK.busy = false;
    _rerender();
  }
}

// Retire la vente (l'objet n'a pas bougé ; une vente v1 rend son dépôt, une
// enchère rembourse sa meilleure offre). `confirm: false` : appelant qui a déjà
// demandé ; `deleting` : l'annonce va être supprimée avec ses notifications,
// le remboursement est donc signalé sans lien vers elle. Renvoie true si c'est fait.
export async function withdrawMarketListing(id, { confirm = true, deleting = false } = {}) {
  if (MK.busy) return false;
  const post = _post(id);
  const view = post ? marketListingView(post) : null;
  if (!view || view.state !== 'open') return false;
  if (!_canManage(view)) { showNotif('Seul le vendeur (ou le MJ) peut retirer cette vente.', 'error'); return false; }
  if (confirm) {
    const ok = await confirmModal(`Retirer <b>${_esc(_lot(view))}</b> de la vente ?<br>${view.auction && view.bid ? `L’offre de ${_esc(view.bid.name)} (${_esc(_gold(view.bid.amount))}) lui est remboursée.` : view.escrow ? `L’objet revient dans l’inventaire de ${_esc(view.sellerName)}.` : 'L’objet reste dans l’inventaire, rien ne change sur la fiche.'}`, {
      title: 'Retirer de la vente', confirmLabel: 'Retirer', danger: true, icon: '↩️',
    }).catch(() => false);
    if (!ok) return false;
  }
  MK.busy = true;
  try {
    const bidderId = view.auction && view.bid ? view.bid.charId : '';
    const reads = [
      { col: COL, id },
      { col: 'characters', id: view.escrow ? view.sellerCharId : (bidderId || view.sellerCharId) },
    ];
    const plan = await runDocsTransaction(reads, ([freshPost, freshChar]) => {
      const result = planMarketWithdraw({
        post: freshPost, seller: view.escrow ? freshChar : null, bidder: bidderId ? freshChar : undefined,
        now: Date.now(), date: _today(), actor: _actor(),
      });
      return {
        writes: [
          ...(result.sellerPatch ? [{ col: 'characters', id: view.sellerCharId, data: result.sellerPatch }] : []),
          ...(result.refund ? [{ col: 'characters', id: result.refund.charId, data: result.refund.patch }] : []),
          { col: COL, id, data: result.postPatch },
        ],
        result,
      };
    });
    if (plan.sellerPatch) _patchLocalChar(view.sellerCharId, plan.sellerPatch);
    if (plan.refund) {
      _patchLocalChar(plan.refund.charId, plan.refund.patch);
      const actor = _isMine(view) ? { id: view.sellerCharId, nom: view.sellerName } : { nom: 'Le MJ' };
      void _notify(plan.refund.uid, { actor, postId: deleting ? '' : id, kind: 'auction-failed', text: `${_lot(plan.view)} · ton or t’est rendu` });
    }
    _patchLocalPost(id, plan.postPatch);
    showNotif(plan.sellerPatch ? `↩️ ${_lot(plan.view)} est revenu dans l’inventaire de ${view.sellerName}.` : `Vente de ${_lot(plan.view)} retirée.`, 'success');
    return true;
  } catch (error) {
    _txError(error, 'Le retrait n’a pas abouti.');
    return false;
  } finally {
    MK.busy = false;
    _rerender();
  }
}

// Prix fixe : une saisie. Enchère : modale départ + achat immédiat.
async function _editPrice(id) {
  if (MK.busy) return;
  const post = _post(id);
  const view = post ? marketListingView(post) : null;
  if (!view || view.state !== 'open' || !_canManage(view)) return;
  if (view.auction) { _openAuctionEdit(view); return; }
  const value = await promptModal(`Nouveau prix de <b>${_esc(_lot(view))}</b>, en or :`, {
    title: 'Modifier le prix', default: String(view.price), confirmLabel: 'Enregistrer', required: true,
  }).catch(() => null);
  if (value == null) return;
  const price = normalizeMarketPrice(value);
  if (!price) { showNotif(`Indique un prix entre 1 et ${_gold(MARKET_PRICE_MAX)}.`, 'error'); return; }
  if (price === view.price) return;
  await _savePrices(id, { price });
}

function _openAuctionEdit(view) {
  const field = (label, input, hint) => `<label class="bs-mk-field"><span>${label}</span>
    <span class="bs-mk-price-in">${input}<b>or</b></span><small>${hint}</small></label>`;
  const num = (id, value, extra = '') => `<input id="${id}" type="number" min="1" max="${MARKET_PRICE_MAX}" step="1" inputmode="numeric" value="${_esc(value)}"${extra}>`;
  openModal('Modifier l’enchère', `<div class="bs-mk-sell">
    <p class="bs-mk-note">${view.bid ? `Meilleure offre : <b>${_esc(_gold(view.bid.amount))}</b> (${_esc(view.bid.name)}) · ${_bidCount(view)}.` : 'Aucune offre pour l’instant : tout se modifie.'}</p>
    ${field('Prix de départ', num('bs-mk-edit-price', view.price, view.bid ? ' disabled' : ' data-modal-initial-focus'),
      view.bid ? 'Des offres ont été faites : le départ ne change plus.' : 'La première offre doit l’atteindre.')}
    ${field('Achat immédiat <em>facultatif</em>', num('bs-mk-edit-buynow', view.buyNow || '', ` placeholder="—"${view.bid ? ' data-modal-initial-focus' : ''}`),
      `Doit dépasser ${view.bid ? `la meilleure offre (${_esc(_gold(view.bid.amount))})` : 'le prix de départ'}. Vide = pas d’achat immédiat.`)}
    <div class="bs-mk-sell-ft">
      <button type="button" class="bs-w-btn" data-action="close-modal">Annuler</button>
      <button type="button" class="bs-w-btn bs-w-go" data-action="_mkAuctionSave" data-id="${_esc(view.id)}">Enregistrer</button>
    </div>
  </div>`, { subtitle: `${_lot(view)} · vendu par ${view.sellerName}`, accent: '#22c38e' });
}

// Vérifié d'abord sur la copie locale (la modale reste ouverte pour corriger),
// puis dans la transaction sur l'annonce fraîche (une offre a pu arriver).
async function _saveAuctionEdit(id) {
  if (MK.busy) return;
  const post = _post(id);
  if (!post) return;
  const view = marketListingView(post);
  const price = view.bid ? view.price : document.getElementById('bs-mk-edit-price')?.value;
  const buyNow = document.getElementById('bs-mk-edit-buynow')?.value ?? '';
  try {
    const local = planMarketPrice({ post, price, buyNow });
    if (local.price === view.price && local.buyNow === view.buyNow) { closeModalDirect(); return; }
  } catch (error) {
    _txError(error, 'Le prix n’a pas été modifié.');
    return;
  }
  if (await _savePrices(id, { price, buyNow })) closeModalDirect();
}

async function _savePrices(id, { price, buyNow }) {
  MK.busy = true;
  try {
    const plan = await runDocsTransaction([{ col: COL, id }], ([fresh]) => {
      const result = planMarketPrice({ post: fresh, price, buyNow, now: Date.now() });
      return { writes: [{ col: COL, id, data: result.postPatch }], result };
    });
    _patchLocalPost(id, plan.postPatch);
    showNotif(plan.view.auction
      ? `Enchère mise à jour : départ ${_gold(plan.price)} · ${plan.buyNow ? `achat immédiat ${_gold(plan.buyNow)}` : 'sans achat immédiat'}.`
      : `Nouveau prix : ${_gold(plan.price)}.`, 'success');
    return true;
  } catch (error) {
    _txError(error, 'Le prix n’a pas été modifié.');
    return false;
  } finally {
    MK.busy = false;
    _rerender();
  }
}

// ══════════════════════════════════════════════
// MISE EN VENTE — modale (Bastion, composeur du mur ou fiche Inventaire)
// ══════════════════════════════════════════════
// Exemplaires de chaque lot déjà proposés dans les ventes ouvertes (v2) du perso.
function _reserved(charId) {
  const out = new Map();
  const loaded = (MK.ownPosts.get(charId) || []).map(normalizeBastionWallPost).filter(isMarketListing);
  mergeMarketPosts(loaded, _posts()).map(marketListingView)
    .filter(v => v.state === 'open' && !v.escrow && v.sellerCharId === charId)
    .forEach(v => { const key = marketItemKey(v.item); out.set(key, (out.get(key) || 0) + v.qty); });
  return out;
}

// Depuis le Mur ou l'inventaire, le flux des ventes en cours n'est pas forcément
// ouvert. Lire uniquement les annonces du vendeur pour ne pas réserver deux fois le lot.
async function _loadOwnPosts(charId) {
  if (!charId || (STATE.currentPage === 'bastion' && MK.stopFeed) || MK.ownPosts.has(charId)) return;
  const docs = await loadCollectionWhere(COL, 'charId', '==', charId).catch(() => []);
  MK.ownPosts.set(charId, docs || []);
  if (MK.sell?.charId === charId && _sellOpen()) _paintSell();
}

function _sellGroups(char) {
  const inventory = Array.isArray(char?.inventaire) ? char.inventaire : [];
  const worn = new Set(resolveEquippedInventoryIndices(char || {}).values());
  const reserved = _reserved(char?.id);
  const groups = new Map();
  inventory.forEach((item, index) => {
    if (!item || typeof item !== 'object' || isQuestItem(item)) return;
    const key = marketItemKey(item);
    const group = groups.get(key) || { key, item, count: 0, worn: 0 };
    group.count += 1;
    if (worn.has(index)) group.worn += 1;
    groups.set(key, group);
  });
  return [...groups.values()]
    .map(g => ({ ...g, reserved: reserved.get(g.key) || 0, count: g.count - (reserved.get(g.key) || 0) }))
    .filter(g => g.count > 0)
    .sort((a, b) => itemRarity(b.item) - itemRarity(a.item)
    || String(a.item.nom || '').localeCompare(String(b.item.nom || ''), 'fr', { sensitivity: 'base' }));
}

function _sellHtml() {
  const s = MK.sell;
  const chars = getVisibleCharacters({ sorted: true });
  const char = _char(s.charId) || chars[0];
  const groups = _sellGroups(char);
  const group = groups.find(g => g.key === s.key) || null;
  s.limit = group ? Math.min(group.count, MARKET_QTY_MAX) : 0;
  const cat = group ? _catalog(group.item) : null;
  const value = group ? getInventoryItemValue(group.item, cat) : 0;
  const resale = group ? _resale(group.item) : 0;
  if (group) _ensureUpgradeSettings([group.item], () => { if (MK.sell && _sellOpen()) _paintSell(); });
  const upgraded = group ? _upgradedValue(value, group.item) : { upgrades: 0, total: value };
  const refs = [
    value ? `valeur ${_gold(value)}` : '',
    upgraded.upgrades ? `améliorée ${_gold(upgraded.total)}` : '',
    resale ? `revente boutique ${_gold(resale)}` : '',
  ].filter(Boolean).join(' · ');
  const wornTaken = group ? Math.max(0, s.qty - (group.count - group.worn)) : 0;
  const canSubmit = !!group && _saleReady(s);
  const auction = s.mode === 'auction';
  const modeBtn = (id, label) => `<button type="button" class="bs-mk-seg-btn${s.mode === id ? ' on' : ''}" data-action="_mkSellMode" data-mode="${id}" aria-pressed="${s.mode === id}">${label}</button>`;
  return `<div class="bs-mk-sell bs-mk-publish">
    <div class="bs-mk-inventory">
      ${chars.length > 1 ? `<label class="bs-mk-field"><span>Vendeur</span><select class="bs-select" data-change="_mkSellChar">${chars.map(c => `<option value="${_esc(c.id)}"${c.id === char?.id ? ' selected' : ''}>${_esc(c.nom || '?')} · ${_esc(_gold(calcOr(c)))}</option>`).join('')}</select></label>` : ''}
      <div class="bs-mk-field"><span>Objet à vendre</span>
        ${groups.length > 6 ? `<input class="bs-mk-find" type="search" aria-label="Filtrer les objets à vendre" data-input="_mkSellFind" placeholder="Rechercher dans la besace…" value="${_esc(s.query)}">` : ''}
        <div class="bs-mk-pick" role="listbox" aria-label="Objet à vendre">
          ${groups.map(g => `<button type="button" role="option" aria-selected="${g.key === s.key}" class="bs-mk-pick-row${g.key === s.key ? ' on' : ''}"${_rareAttrs(itemRarity(g.item))} data-action="_mkSellItem" data-key="${_esc(g.key)}">
            ${_icon(g.item)}
            <span class="bs-mk-txt"><span class="bs-mk-name"><b>${_esc(g.item.nom || 'Sans nom')}</b></span><span class="bs-mk-line">${_esc(_marketKind(g.item))}${g.worn ? ' · porté' : ''}</span></span>
            <span class="bs-mk-pick-q">×${g.count}</span>
          </button>`).join('') || `<p class="bs-mk-empty">${_reserved(char?.id).size
            ? `Tout ce que ${_esc(char?.nom || 'ce personnage')} peut vendre est déjà en vente.`
            : `Rien à vendre dans l’inventaire de ${_esc(char?.nom || 'ce personnage')} (les objets de quête ne se vendent pas).`}</p>`}
          <p class="bs-mk-empty" id="bs-mk-no-results" hidden>Aucun objet trouvé.</p>
        </div>
      </div>
    </div>
    <div class="bs-mk-terms">
      <div class="bs-mk-seg" role="group" aria-label="Type de vente">${modeBtn('fixed', 'Prix fixe')}${modeBtn('auction', 'Enchère')}</div>
      ${group ? `<div class="bs-mk-chosen">
        <b>${_esc(group.item.nom || 'Sans nom')}</b>
        ${refs ? `<span>Par unité : ${_esc(refs)}</span>` : ''}
      </div>
      <div class="bs-mk-sell-row">
        <div class="bs-mk-field"><span>Quantité</span>
          <div class="bs-mk-qty"><div class="bs-step">
            <button type="button" class="bs-btn" data-action="_mkSellQty" data-delta="-1" aria-label="Retirer une unité"${s.qty <= 1 ? ' disabled' : ''}>−</button>
            <input type="number" id="bs-mk-quantity" inputmode="numeric" min="1" max="${s.limit}" step="1" required
              value="${_esc(s.qty)}" aria-label="Quantité à vendre" data-free="${Math.max(0,group.count - group.worn)}" data-input="_mkSellQtyInput">
            <button type="button" class="bs-btn" data-action="_mkSellQty" data-delta="1" aria-label="Ajouter une unité"${s.qty >= s.limit ? ' disabled' : ''}>+</button>
          </div><button type="button" class="bs-link" data-action="_mkSellQty" data-max="true">Max. ${s.limit}</button></div>
          <small id="bs-mk-unit-price" aria-live="polite"></small>
        </div>
        <label class="bs-mk-field"><span>${auction ? 'Prix de départ' : 'Prix du lot'}</span>
          <span class="bs-mk-price-in"><input id="bs-mk-sell-price" type="number" min="1" max="${MARKET_PRICE_MAX}" step="1" inputmode="numeric" value="${_esc(s.price)}" placeholder="${upgraded.total || resale || ''}" data-input="_mkSellPrice" data-modal-initial-focus><b>or</b></span>
        </label>
      </div>
      ${auction ? `<label class="bs-mk-field">
        <span>Achat immédiat <em>facultatif, au-dessus du prix de départ</em></span>
        <span class="bs-mk-price-in"><input type="number" min="1" max="${MARKET_PRICE_MAX}" step="1" inputmode="numeric" value="${_esc(s.buyNow)}" placeholder="—" data-input="_mkSellBuyNow"><b>or</b></span>
      </label>` : ''}
      <label class="bs-mk-field"><span>Message <em>facultatif</em></span><textarea class="input-field" rows="2" maxlength="1000" data-input="_mkSellText" placeholder="Un mot sur l’objet…">${_esc(s.text)}</textarea></label>
      <p class="bs-mk-note"><span id="bs-mk-worn"${wornTaken ? '' : ' hidden'}><b>Objet porté.</b> Déséquipe-le pour conclure la vente. </span>Le lot reste chez ${_esc(char?.nom || '?')} jusqu’à ${auction ? 'l’acceptation de la meilleure offre. Un retrait rembourse l’enchérisseur.' : 'l’achat.'}${group.reserved ? ` (${group.reserved} déjà en vente.)` : ''}</p>` : `<p class="bs-mk-await">${groups.length ? 'Sélectionne un objet dans la besace pour fixer son prix et la quantité à vendre.' : 'Aucun objet disponible pour cette vente.'}</p>`}
    </div>
    <div class="bs-mk-sell-ft">
      <button type="button" class="bs-w-btn" data-action="close-modal">Annuler</button>
      <button type="button" class="bs-w-btn bs-w-go" id="bs-mk-sell-go" data-action="_mkSellSubmit"${canSubmit ? '' : ' disabled'}>${auction ? 'Lancer l’enchère' : 'Mettre en vente'}</button>
    </div>
  </div>`;
}

const _SELL_TITLE = 'Mettre en vente';
const _SELL_OPTS = { subtitle: 'Publication sur le Mur et au Marché' };
// Modale de mise en vente encore affichée (repeinte après un chargement async).
// Repérée à son bouton : la modale « Modifier l'enchère » a la même mise en page.
const _sellOpen = () => !!document.querySelector('#modal-overlay.show #modal-body #bs-mk-sell-go');
function _paintSell({ open = false } = {}) {
  const before = !open && document.querySelector('.bs-mk-pick');
  const scroll = before?.scrollTop || 0;
  if (open) openModal(_SELL_TITLE, _sellHtml(), _SELL_OPTS);
  else updateModalContent(_SELL_TITLE, _sellHtml(), _SELL_OPTS);
  _filterSellChoices();
  _refreshSellSubmit();
  const pick = document.querySelector('.bs-mk-pick');
  if (pick) {
    pick.scrollTop = scroll;
    const selected = pick.querySelector('[aria-selected="true"]:not([hidden])');
    if (selected) {
      const row = selected.getBoundingClientRect();
      const bounds = pick.getBoundingClientRect();
      if (row.top < bounds.top) pick.scrollTop += row.top - bounds.top;
      else if (row.bottom > bounds.bottom) pick.scrollTop += row.bottom - bounds.bottom;
    }
  }
}

// `charId` + `indices` : depuis la fiche Inventaire (objet présélectionné).
// `fromComposer` : le texte du composeur du mur devient le message.
export async function openMarketSellModal({ charId = '', indices = [], fromComposer = false } = {}) {
  const chars = getVisibleCharacters({ sorted: true });
  if (!chars.length) { showNotif('Il faut un personnage de cette aventure pour vendre.', 'error'); return; }
  const char = chars.find(c => c.id === charId)
    || (fromComposer || !charId ? MK.ctx.scopeChar() : null)
    || getDefaultCharForUser(chars, _uid()) || chars[0];
  const first = Array.isArray(indices) && indices.length ? char.inventaire?.[indices[0]] : null;
  await _ensureFeatureCss('bastion').catch(err => console.warn('[bastion] Affichage du marché', err));
  MK.sell = {
    charId: char.id,
    key: first ? marketItemKey(first) : '',
    qty: 1,
    price: '',
    mode: 'fixed',
    query: '',
    buyNow: '',
    text: fromComposer ? String(MK.ctx.draftText() || '') : '',
    fromComposer,
  };
  _paintSell({ open: true });
  void _loadOwnPosts(char.id);
}

function _filterSellChoices() {
  const rows = document.querySelectorAll('.bs-mk-pick-row');
  let visible = 0;
  rows.forEach(row => {
    row.hidden = !_searchIncludes(row.textContent, MK.sell?.query || '');
    if (!row.hidden) visible++;
  });
  const empty = document.getElementById('bs-mk-no-results');
  if (empty) empty.hidden = !rows.length || visible > 0;
}

function _saleReady(s) {
  const valid = value => Number(value) === normalizeMarketPrice(value) && Number(value) > 0;
  return Number.isInteger(s.qty) && s.qty > 0 && s.qty <= s.limit && valid(s.price)
    && (s.mode !== 'auction' || !s.buyNow || (valid(s.buyNow) && Number(s.buyNow) > Number(s.price)));
}

function _sellQty(button) {
  const input = document.getElementById('bs-mk-quantity');
  if (!input || !MK.sell) return;
  if (button) {
    const n = button.dataset.max ? MK.sell.limit : Math.trunc(Number(input.value)) + Number(button.dataset.delta);
    input.value = Math.max(1, Math.min(MK.sell.limit, n));
  }
  MK.sell.qty = input.value === '' ? '' : Number(input.value);
  const step = input.parentElement;
  step.firstElementChild.disabled = MK.sell.qty <= 1;
  step.lastElementChild.disabled = MK.sell.qty >= MK.sell.limit;
  const note = document.getElementById('bs-mk-worn');
  if (note) note.hidden = MK.sell.qty <= Number(input.dataset.free);
  _refreshSellSubmit();
}

function _refreshSellSubmit() {
  const go = document.getElementById('bs-mk-sell-go');
  const s = MK.sell;
  if (go) go.disabled = !s?.key || !_saleReady(s);
  const price = document.getElementById('bs-mk-unit-price');
  if (!price || !s) return;
  const invalid = !Number.isInteger(s.qty) || s.qty < 1 || s.qty > s.limit;
  price.classList.toggle('is-error', invalid);
  price.textContent = invalid ? `Entre 1 et ${s.limit} unités.`
    : s.qty > 1 && normalizeMarketPrice(s.price) && Number.isInteger(Number(s.price))
      ? `${(s.price / s.qty).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} or par unité` : '';
}

async function _submitSell() {
  if (!MK.sell || MK.busy || !_saleReady(MK.sell)) return;
  const s = { ...MK.sell };
  const char = _char(s.charId);
  const price = normalizeMarketPrice(s.price);
  if (!char || !s.key) { showNotif('Choisis l’objet à vendre.', 'error'); return; }
  if (!price) { showNotif(`Indique un prix entre 1 et ${_gold(MARKET_PRICE_MAX)}.`, 'error'); return; }
  const identity = {
    uid: _uid(),
    charId: char.id,
    charName: char.nom || 'Personnage',
    // Un portrait base64 alourdirait l'annonce : URL courte seulement (comme le mur).
    charImage: /^https?:/i.test(char.photo || char.image || '') ? (char.photo || char.image) : '',
  };
  const id = newDocId(COL);
  const now = Date.now();
  const go = document.getElementById('bs-mk-sell-go');
  if (go) go.disabled = true;
  MK.busy = true;
  try {
    const result = await runDocsTransaction([{ col: 'characters', id: char.id }], ([fresh]) => {
      if (!fresh) throw new MarketError('seller', 'Personnage introuvable.');
      // Rien ne quitte la fiche : on vérifie seulement qu'il reste assez d'exemplaires.
      const plan = planMarketListing({ seller: fresh, key: s.key, qty: s.qty, price, reserved: _reserved(char.id).get(s.key) || 0 });
      const post = {
        kind: 'post', ...identity, type: 'offre', text: String(s.text || '').trim().slice(0, 4000),
        mediaId: '', imageCount: 0, imagePreview: '',
        status: 'active', pinned: false, commentCount: 0, reactions: {}, ts: now,
        listing: buildMarketListing({
          items: plan.items, price: plan.price, sellerUid: identity.uid, sellerCharId: char.id,
          auction: s.mode === 'auction' ? { buyNow: s.buyNow } : null,
        }),
      };
      return {
        writes: [{ col: COL, id, data: post, op: 'set' }],
        result: { post, plan },
      };
    });
    const created = { id, ...result.post };
    MK.offers = mergeMarketPosts(MK.offers, [normalizeBastionWallPost(created)]);
    MK.ctx.onPosted(created);
    touchBastionWallActivity(created.ts);
    if (s.fromComposer) MK.ctx.clearDraft();
    MK.sell = null;
    closeModalDirect();
    MK.ui.sel = id;
    MK.ui.sheetOpen = false;
    const lot = `${result.plan.items[0]?.nom || 'Objet'}${result.plan.qty > 1 ? ` ×${result.plan.qty}` : ''}`;
    showNotif(`🪙 ${lot} mis en vente au Bastion · ${_gold(result.plan.price)}${result.plan.worn ? ` — pense à le déséquiper avant ${s.mode === 'auction' ? 'de l’adjuger' : 'l’achat'}` : ''}`, 'success');
    _rerender();
  } catch (error) {
    _txError(error, 'La mise en vente n’a pas abouti.');
    _refreshSellSubmit();
  } finally {
    MK.busy = false;
  }
}

registerActions({
  _mkSelect:      (btn) => _select(btn.dataset.id || ''),
  _mkCloseSheet:  () => _closeSheet(),
  _mkOpenListing: (btn) => _openListing(btn.dataset.id || ''),
  _mkJumpPost:    (btn) => MK.ctx.openPost(btn.dataset.id || '', _post(btn.dataset.id)),
  _mkFamily:      el => { MK.ui.family = el.value || 'all'; _rerender(); },
  _mkActivity:    btn => {
    MK.ui.activity = !MK.ui.activity;
    btn.setAttribute('aria-expanded', String(MK.ui.activity));
  },
  _mkMode:        btn => { MK.ui.mode = btn.dataset.mode || 'all'; _rerender(); },
  _mkClear:       () => { _resetFilters(); _rerender(); },
  _mkTracked:     btn => {
    const target = _views().find(view => view.id === btn.dataset.id);
    if (!target) return;
    if (!_matches(target)) _resetFilters();
    _select(target.id);
  },
  _mkSort:        (el) => { MK.ui.sort = el.value || 'recent'; _rerender(); },
  _mkHistory:     () => {
    MK.ui.history = !MK.ui.history;
    if (MK.ui.history) MK.ctx.requestHistory?.();
    _rerender();
  },
  // Saisie : seule la liste est redessinée (le champ garde le focus).
  _mkSearch:      (el) => {
    MK.ui.query = el.value || '';
    const list = document.getElementById('bs-mk-list');
    const all = _views();
    if (!list) return;
    const root = list.closest('.bs-mk');
    if (MK.ui.sel && !all.some(view => view.id === MK.ui.sel && _matches(view))) {
      MK.ui.sel = '';
      MK.ui.sheetOpen = false;
      root.classList.remove('is-sheet-open');
      root.querySelector('.bs-mk-dismiss')?.remove();
      const sheet = root.querySelector('.bs-mk-sheet');
      if (sheet) sheet.outerHTML = _summarySheetHtml(all);
    }
    root.querySelector('.bs-mk-modes').innerHTML = _marketModes(all);
    list.innerHTML = _listHtml(all);
  },
  _mkBuy:         (btn) => _buy(btn.dataset.id || '', btn.dataset.price),
  _mkBid:         (btn) => _bid(btn.dataset.id || '', btn.dataset.min),
  _mkAdjudicate:  (btn) => _adjudicate(btn.dataset.id || '', btn.dataset.amount),
  _mkWithdraw:    (btn) => withdrawMarketListing(btn.dataset.id || ''),
  _mkPrice:       (btn) => _editPrice(btn.dataset.id || ''),
  _mkAuctionSave: (btn) => _saveAuctionEdit(btn.dataset.id || ''),
  _mkOpenSell:    (btn) => openMarketSellModal({ fromComposer: btn?.dataset?.from === 'composer' }),
  _mkSellFind:    (el) => { if (MK.sell) { MK.sell.query = el.value; _filterSellChoices(); } },
  _mkSellChar:    (el) => { if (MK.sell) { MK.sell = { ...MK.sell, charId: el.value, key: '', query: '', price: '', buyNow: '', qty: 1 }; _paintSell(); void _loadOwnPosts(el.value); } },
  _mkSellItem:    (btn) => { if (MK.sell) { MK.sell.key = btn.dataset.key || ''; MK.sell.qty = 1; _paintSell(); } },
  _mkSellQty:      _sellQty,
  _mkSellQtyInput: () => _sellQty(),
  _mkSellPrice:   (el) => { if (MK.sell) { MK.sell.price = el.value; _refreshSellSubmit(); } },
  _mkSellText:    (el) => { if (MK.sell) MK.sell.text = el.value || ''; },
  _mkSellMode:    (btn) => { if (MK.sell) { MK.sell.mode = btn.dataset.mode === 'auction' ? 'auction' : 'fixed'; _paintSell(); } },
  _mkSellBuyNow:  (el) => { if (MK.sell) { MK.sell.buyNow = el.value || ''; _refreshSellSubmit(); } },
  _mkSellSubmit:  () => _submitSell(),
});
