// ══════════════════════════════════════════════════════════════════════════════
// ITEM-FORGE.JS — Création d'objets par le joueur (et le MJ) depuis la fiche.
//
// Permet de forger un objet « maison » sans passer par la boutique : arme,
// armure, accessoire ou objet. Les champs proposés suivent les RÈGLES de
// l'aventure courante (formats d'armes, emplacements d'équipement, types
// d'armure, raretés) — rien n'est codé en dur. L'objet est ajouté directement
// à l'inventaire du personnage (source: 'custom') → aucune surface Firestore
// nouvelle, la garde d'écriture du perso couvre déjà propriétaire + MJ.
// ══════════════════════════════════════════════════════════════════════════════
import { STATE } from '../../core/state.js';
import { charSession } from '../../shared/char-session.js';
import { registerActions } from '../../core/actions.js';
import { trySave } from '../../shared/crud.js';
import { openModal, closeModal } from '../../shared/modal.js';
import { showNotif } from '../../shared/notifications.js';
import { _esc } from '../../shared/html.js';
import { buildRaretePicker, loadRarities } from '../../shared/rarity.js';
import { canControlCharacter, getCharacterById } from '../../shared/character-state.js';
import { loadEquipmentSlots, getEquipmentItemOptions } from '../../shared/equipment-slots.js';
import { loadWeaponFormats } from '../../shared/weapon-formats.js';
import { WEAPON_HANDS_OPTIONS, resolveWeaponFamily, weaponHandsLabel } from '../../shared/weapon-family.js';
import { loadArmorSetSettings, getArmorTypeOptions } from '../../shared/armor-set-settings.js';
import { syncEquipmentAfterInventoryMutation } from '../../shared/equipment-utils.js';
import { inventoryHistoryPayload, makeInventoryHistoryEntry } from '../../shared/inventory-history.js';
import { ITEM_STATS } from '../shop-item-stats.js';
import { cleanNonRecyclableTraits, nonRecyclableTraitNames } from '../../shared/trait-recycling.js';

const FORGE_CATS = [
  { id: 'arme',   label: 'Arme',       icon: '⚔️' },
  { id: 'armure', label: 'Armure',     icon: '🛡️' },
  { id: 'bijou',  label: 'Accessoire', icon: '💍' },
  { id: 'objet',  label: 'Objet',      icon: '📦' },
];
const DERIVED_BONUSES = [
  ['caBonus', 'CA'], ['pvMaxBonus', 'PV'], ['pmMaxBonus', 'PM'],
  ['vitesseBonus', 'Vit.'], ['initiativeBonus', 'Init.'],
];

// Lecture defensive d'une regle d'aventure : jamais bloquante, jamais fatale.
const _safeList = (read) => {
  try {
    const out = read();
    return Array.isArray(out) ? out : [];
  } catch (err) {
    console.warn('[forge] regle d’aventure illisible', err);
    return [];
  }
};

let _actionsBound = false;
let _forge = null;

function _blankDraft() {
  return {
    nom: '', rarete: 0, description: '',
    // arme
    format: '', mains: '', degats: '', degatsStats: [], toucherStat: '', portee: '', traits: '',
    // armure / accessoire
    slotArmure: '', typeArmure: '', ca: '', slotBijou: '',
    // bonus (stats + dérivés)
    for: '', dex: '', in: '', sa: '', co: '', ch: '',
    caBonus: '', pvMaxBonus: '', pmMaxBonus: '', vitesseBonus: '', initiativeBonus: '',
    // objet
    type: '', quantite: 1,
    // Noms exacts des traits qui ne donnent jamais de fragment.
    nonRecyclableTraits: '',
  };
}

// Reconstruit un brouillon a partir d'un objet deja en inventaire (inverse de
// _buildItem) pour permettre sa MODIFICATION.
function _draftFromItem(item = {}) {
  const d = _blankDraft();
  d.nom         = item.nom || '';
  d.rarete      = parseInt(item.rarete) || 0;
  d.description = item.description || '';
  d.format      = resolveWeaponFamily(_forge?.formats || [], item)?.label || item.format || '';
  d.mains       = item.mains || (item.format ? weaponHandsLabel(item) : '');
  d.degats      = item.degats || '';
  d.degatsStats = Array.isArray(item.degatsStats)
    ? [...item.degatsStats]
    : (item.degatsStat ? [item.degatsStat] : []);
  d.toucherStat = item.toucherStat || '';
  d.portee      = item.portee || '';
  d.traits      = Array.isArray(item.traits) ? item.traits.join(', ') : (item.traits || '');
  d.slotArmure  = item.slotArmure || '';
  d.typeArmure  = item.typeArmure || '';
  d.ca          = item.ca ?? '';
  d.slotBijou   = item.slotBijou || '';
  d.type        = item.type || '';
  d.quantite    = 1;
  d.nonRecyclableTraits = nonRecyclableTraitNames(item).join(', ');
  ITEM_STATS.forEach(st => { if (item[st.store] != null) d[st.store] = item[st.store]; });
  DERIVED_BONUSES.forEach(([k]) => { if (item[k] != null) d[k] = item[k]; });
  return d;
}

// Categorie d'onglet correspondant a un objet existant.
function _catFromItem(item = {}) {
  const tpl = String(item.template || '').toLowerCase();
  return ['arme', 'armure', 'bijou'].includes(tpl) ? tpl : 'objet';
}

const _opt = (value, label, sel) =>
  `<option value="${_esc(value)}" ${String(sel) === String(value) ? 'selected' : ''}>${_esc(label)}</option>`;

// Pastilles de stat : multi (dégâts) ou choix unique (toucher).
function _statChips(action, isOn) {
  const kind = action === '_forgeToucherPick' ? 'touch' : 'dmg';
  return `<div class="forge-chips">` + ITEM_STATS.map(s =>
    `<button type="button" class="forge-chip forge-chip--${kind} ${isOn(s.key) ? 'is-on' : ''}" data-action="${action}" data-stat="${s.key}">${s.short}</button>`
  ).join('') + `</div>`;
}

// ── Briques de champ ─────────────────────────────────────────────────────────
const _fRow = (label, inner) => `<label class="forge-field"><span>${label}</span>${inner}</label>`;
const _section = (title, inner) => `<section class="forge-sec"><h4 class="forge-sec-t">${title}</h4>${inner}</section>`;
const _row2 = (a, b) => `<div class="forge-row2">${a}${b}</div>`;
const _fText = (f, ph = '') =>
  `<input class="input-field" data-forge-field="${f}" value="${_esc(_forge.draft[f] ?? '')}" placeholder="${_esc(ph)}">`;
const _fNum = (f, ph = '') =>
  `<input class="input-field" type="number" data-forge-field="${f}" value="${_esc(_forge.draft[f] ?? '')}" placeholder="${_esc(ph)}">`;
const _fArea = (f) =>
  `<textarea class="input-field" data-forge-field="${f}" rows="2" placeholder="Description, effet…">${_esc(_forge.draft[f] || '')}</textarea>`;
const _fSelect = (f, optionsHtml) => `<select class="input-field" data-forge-field="${f}">${optionsHtml}</select>`;
const _advanced = (title, inner) => `<details class="forge-adv"><summary>${title}</summary>${inner}</details>`;

function _statBonusGrid() {
  return `<div class="forge-grid forge-grid--6">` + ITEM_STATS.map(s =>
    `<label class="forge-mini"><span>${s.short}</span>` +
    `<input class="input-field" type="number" data-forge-field="${s.store}" value="${_esc(_forge.draft[s.store] || '')}" placeholder="0"></label>`
  ).join('') + `</div>`;
}
function _derivedBonusGrid() {
  return `<div class="forge-grid forge-grid--5">` + DERIVED_BONUSES.map(([k, l]) =>
    `<label class="forge-mini"><span>${l}</span>` +
    `<input class="input-field" type="number" data-forge-field="${k}" value="${_esc(_forge.draft[k] || '')}" placeholder="0"></label>`
  ).join('') + `</div>`;
}

// Emplacement : liste déroulante des catégories de l'aventure (garantit
// l'équipabilité) ; repli en champ libre si l'aventure n'en définit aucune.
function _slotField(field, options) {
  if (options.length) {
    return _fSelect(field, `<option value="">—</option>` +
      options.map(v => _opt(v, v, _forge.draft[field])).join(''));
  }
  return _fText(field, 'Ex. Torse, Anneau…');
}

function _catBody() {
  const d = _forge.draft, cat = _forge.cat;
  const identity = _section('Identité',
    _row2(
      _fRow('Nom', _fText('nom', 'Nom de l’objet')),
      _fRow('Rareté', buildRaretePicker('forge', d.rarete)),
    ));

  if (cat === 'arme') {
    const formatOpts = `<option value="">—</option>` +
      _forge.formats.map(fm => _opt(fm.label, fm.label, d.format)).join('');
    return identity +
      _section('Combat',
        _row2(
          _fRow('Type d’arme', _fSelect('format', formatOpts)),
          _fRow('Maniement', _fSelect('mains', `<option value="">—</option>` + WEAPON_HANDS_OPTIONS.map(v => _opt(v, v, d.mains)).join(''))),
        ) +
        _row2(
          _fRow('Dégâts', _fText('degats', 'Ex. 1d8')),
          _fRow('Portée', _fText('portee', 'Ex. 1, 18/54…')),
        ) +
        _fRow('Stats de dégâts', _statChips('_forgeStatToggle', k => d.degatsStats.includes(k))) +
        _fRow('Stat de toucher', _statChips('_forgeToucherPick', k => d.toucherStat === k))) +
      _section('Détails',
        _fRow('Traits', _fText('traits', 'Séparés par des virgules')) +
        (STATE.isAdmin ? _fRow('Traits non recyclables', _fText('nonRecyclableTraits', 'Noms exacts, séparés par des virgules')) : '') +
        _advanced('Bonus de stats', _statBonusGrid()) +
        _advanced('Bonus dérivés', _derivedBonusGrid()) +
        _fRow('Description', _fArea('description')));
  }

  if (cat === 'armure') {
    return identity +
      _section('Protection',
        _row2(
          _fRow('Emplacement', _slotField('slotArmure', _forge.armorSlots)),
          _fRow('Type d’armure', `<input class="input-field" data-forge-field="typeArmure" list="forge-armor-types" value="${_esc(d.typeArmure || '')}" placeholder="Ex. Légère, Lourde…">`),
        ) +
        _fRow('CA', _fNum('ca', '0'))) +
      _section('Bonus & détails',
        _advanced('Bonus de stats', _statBonusGrid()) +
        _advanced('Bonus dérivés', _derivedBonusGrid()) +
        _fRow('Description', _fArea('description'))) +
      `<datalist id="forge-armor-types">${_forge.armorTypes.map(t => `<option value="${_esc(t)}">`).join('')}</datalist>`;
  }

  if (cat === 'bijou') {
    return identity +
      _section('Accessoire', _fRow('Emplacement', _slotField('slotBijou', _forge.accSlots))) +
      _section('Bonus & détails',
        _advanced('Bonus de stats', _statBonusGrid()) +
        _advanced('Bonus dérivés', _derivedBonusGrid()) +
        _fRow('Description', _fArea('description')));
  }

  // objet
  return identity +
    _section('Objet',
      _row2(
        _fRow('Type', _fText('type', 'Ex. Potion, Matériau…')),
        _fRow('Quantité', _fNum('quantite', '1')),
      ) +
      _fRow('Description', _fArea('description')));
}

function _renderForge() {
  const tabs = FORGE_CATS.map(c =>
    `<button type="button" class="forge-tab ${_forge.cat === c.id ? 'is-active' : ''}" data-action="_forgeTab" data-cat="${c.id}">${c.icon} ${c.label}</button>`
  ).join('');
  const body = `
    <div class="forge">
      <div class="forge-tabs">${tabs}</div>
      <div class="forge-body">${_catBody()}</div>
      <div class="forge-actions">
        <button type="button" class="btn btn-outline btn-sm" data-action="_forgeClose">Annuler</button>
        <button type="button" class="btn btn-gold btn-sm" data-action="_forgeSave">${_forge.editIndex != null ? 'Enregistrer' : 'Créer l’objet'}</button>
      </div>
    </div>`;
  const edition = _forge.editIndex != null;
  openModal(edition ? '🛠️ Modifier l’objet' : '🛠️ Créer un objet', body, {
    subtitle: edition
      ? 'Les modifications remplacent l’objet dans l’inventaire'
      : 'Défini selon les règles de cette aventure',
  });
}

// Relit les champs présents dans le DOM vers le brouillon (avant un changement
// d'onglet ou l'enregistrement) → aucun handler par frappe.
function _syncDraftFromDom() {
  if (!_forge) return;
  document.querySelectorAll('[data-forge-field]').forEach(el => {
    _forge.draft[el.dataset.forgeField] = el.type === 'checkbox' ? el.checked : el.value;
  });
  // Le sélecteur d'étoiles (rarity.js) écrit dans un input caché #forge-rarete.
  const rar = document.getElementById('forge-rarete');
  if (rar) _forge.draft.rarete = parseInt(rar.value) || 0;
}

function _pickStatBonuses(d) {
  const out = {};
  ITEM_STATS.forEach(s => { const v = parseInt(d[s.store]) || 0; if (v) out[s.store] = v; });
  return out;
}
function _pickDerivedBonuses(d) {
  const out = {};
  DERIVED_BONUSES.forEach(([k]) => { const v = parseInt(d[k]) || 0; if (v) out[k] = v; });
  return out;
}
function _parseTraits(raw) {
  return String(raw || '').split(',').map(t => t.trim()).filter(Boolean).slice(0, 12);
}

function _buildItem() {
  const d = _forge.draft, cat = _forge.cat;
  const base = {
    nom: String(d.nom || '').trim(),
    rarete: parseInt(d.rarete) || 0,
    description: String(d.description || '').trim(),
    source: 'custom',
    createdBy: STATE.user?.uid || '',
  };

  if (cat === 'arme') {
    const stats = (d.degatsStats || []).filter(Boolean);
    const traits = _parseTraits(d.traits);
    return {
      ...base, template: 'arme',
      format: d.format || '',
      // Type d'arme = format ; sousType synchronisé pour les maîtrises et filtres.
      ...(d.format ? { sousType: d.format, formatId: _forge.formats.find(fm => fm.label === d.format)?.id || '' } : {}),
      mains: d.mains || '',
      degats: String(d.degats || '').trim(),
      degatsStats: stats,
      degatsStat: stats[0] || '',
      toucherStat: d.toucherStat || '',
      statAttaque: d.toucherStat || stats[0] || '',
      portee: String(d.portee || '').trim(),
      traits,
      nonRecyclableTraits: cleanNonRecyclableTraits(traits, _parseTraits(d.nonRecyclableTraits)),
      ..._pickStatBonuses(d), ..._pickDerivedBonuses(d),
    };
  }
  if (cat === 'armure') {
    return {
      ...base, template: 'armure',
      slotArmure: d.slotArmure || '',
      typeArmure: String(d.typeArmure || '').trim(),
      ca: parseInt(d.ca) || 0,
      ..._pickStatBonuses(d), ..._pickDerivedBonuses(d),
    };
  }
  if (cat === 'bijou') {
    return {
      ...base, template: 'bijou',
      slotBijou: d.slotBijou || '',
      ..._pickStatBonuses(d), ..._pickDerivedBonuses(d),
    };
  }
  return { ...base, type: String(d.type || '').trim() };
}

async function _saveForge() {
  if (!_forge) return;
  _syncDraftFromDom();
  const c = getCharacterById(_forge.charId) || STATE.activeChar;
  if (!c) { showNotif('Personnage introuvable.', 'error'); return; }

  const item = _buildItem();
  if (!item.nom) { showNotif('Donne un nom à ton objet.', 'error'); return; }
  if (_forge.cat === 'arme' && !item.degats) { showNotif('Indique les dégâts (ex. 1d8).', 'error'); return; }
  if (_forge.cat === 'armure' && !item.slotArmure) { showNotif('Choisis un emplacement d’armure.', 'error'); return; }
  if (_forge.cat === 'bijou' && !item.slotBijou) { showNotif('Choisis un emplacement d’accessoire.', 'error'); return; }

  const invActuel = Array.isArray(c.inventaire) ? c.inventaire : [];
  const edition = _forge.editIndex != null && invActuel[_forge.editIndex];

  let inv;
  let count = 1;
  if (edition) {
    // Remplacement en place : on conserve les champs propres a l'exemplaire
    // (quantite, note personnelle) que la forge ne gere pas.
    const ancien = invActuel[_forge.editIndex];
    const remplacant = { ...item, qte: parseInt(ancien.qte) || 1 };
    if (ancien.quantite != null) remplacant.quantite = ancien.quantite;
    if (ancien.notePerso) remplacant.notePerso = ancien.notePerso;
    if (ancien.createdBy) remplacant.createdBy = ancien.createdBy;
    inv = invActuel.map((it, i) => (i === _forge.editIndex ? remplacant : it));
  } else {
    count = _forge.cat === 'objet'
      ? Math.max(1, Math.min(999, parseInt(_forge.draft.quantite) || 1))
      : 1;
    inv = [...invActuel, ...Array.from({ length: count }, () => ({ ...item, qte: 1 }))];
  }

  const historyPatch = !edition
    ? inventoryHistoryPayload(c, makeInventoryHistoryEntry('add', item, count, {
      actorUid: STATE.user?.uid || '',
      actorName: STATE.user?.pseudo || STATE.user?.displayName || STATE.user?.email || '',
      source: 'Forge',
    }))
    : {};

  // Un objet MODIFIE peut etre porte : la copie equipee doit etre reconstruite,
  // sinon le personnage garde les anciennes stats jusqu'au prochain rehabillage.
  const patch = { inventaire: inv, ...historyPatch };
  if (edition) {
    const invAvant = c.inventaire;
    c.inventaire = inv;
    const sync = syncEquipmentAfterInventoryMutation(c, []);
    c.inventaire = invAvant;                 // pas de mutation avant l'ecriture reussie
    if (sync.changed) {
      patch.equipement = sync.equipement;
      patch.statsBonus = sync.statsBonus;
    }
  }

  if (await trySave('characters', c.id, patch)) {
    if (patch.equipement) { c.equipement = patch.equipement; c.statsBonus = patch.statsBonus; }
    c.inventaire = inv;
    if (historyPatch.inventoryHistory) c.inventoryHistory = historyPatch.inventoryHistory;
    if (STATE.activeChar?.id === c.id) STATE.activeChar.inventaire = inv;
    const stChar = (STATE.characters || []).find(x => x.id === c.id);
    if (STATE.activeChar?.id === c.id && historyPatch.inventoryHistory) STATE.activeChar.inventoryHistory = historyPatch.inventoryHistory;
    if (stChar) {
      stChar.inventaire = inv;
      if (historyPatch.inventoryHistory) stChar.inventoryHistory = historyPatch.inventoryHistory;
    }
    closeModal();
    showNotif(edition
      ? `« ${item.nom} » mis à jour.`
      : count > 1
        ? `×${count} « ${item.nom} » ajoutés à l’inventaire.`
        : `« ${item.nom} » créé et ajouté à l’inventaire.`, 'success');
    charSession.renderSheet?.(c, 'inventaire');
  }
}

function _ensureForgeActions() {
  if (_actionsBound) return;
  _actionsBound = true;
  registerActions({
    _forgeTab: (btn) => { _syncDraftFromDom(); _forge.cat = btn.dataset.cat; _renderForge(); },
    _forgeStatToggle: (btn) => {
      _syncDraftFromDom();
      const key = btn.dataset.stat;
      const arr = _forge.draft.degatsStats;
      const i = arr.indexOf(key);
      if (i >= 0) arr.splice(i, 1); else arr.push(key);
      _renderForge();
    },
    _forgeToucherPick: (btn) => {
      _syncDraftFromDom();
      const key = btn.dataset.stat;
      _forge.draft.toucherStat = _forge.draft.toucherStat === key ? '' : key;
      _renderForge();
    },
    _forgeClose: () => closeModal(),
    _forgeSave: () => _saveForge(),
  });
}

export async function openCreateItemModal(charId, options = {}) {
  const c = charId ? getCharacterById(charId) : STATE.activeChar;
  if (!c) { showNotif('Aucun personnage actif.', 'error'); return; }
  // Même règle que celle qui AFFICHE le bouton (characters.js) : appliquée au
  // personnage réellement forgé, pas à l'état de session. `charSession` reflète
  // la dernière fiche rendue et vaut `false` tant qu'aucune fiche n'a été rendue
  // par le chemin habituel (démarrage direct sur la page, mini-fiche VTT, fiche
  // supprimée…) → le bouton s'affichait mais la forge refusait, sans rien ouvrir.
  const canEdit = canControlCharacter(c);
  if (!canEdit) { showNotif('Tu ne peux pas modifier ce personnage.', 'error'); return; }

  _ensureForgeActions();
  // La modale s'ouvre IMMEDIATEMENT, avec les valeurs par defaut des getters.
  // Les regles de l'aventure (emplacements, formats, types, raretes) sont un
  // confort : les attendre rendait l'ouverture dependante de la latence d'une
  // lecture Firestore — et carrement impossible quand l'une d'elles ne revenait
  // jamais. Elles sont chargees en tache de fond puis injectees a l'arrivee.
  // Modification d'un objet deja cree : on repart de son contenu et on retiendra
  // sa position pour le REMPLACER au lieu d'en ajouter un nouveau.
  const editIndex = Number.isInteger(options.index) ? options.index : null;
  const existant = editIndex != null ? (c.inventaire || [])[editIndex] : null;
  if (editIndex != null && !existant) { showNotif('Objet introuvable.', 'error'); return; }

  _forge = {
    charId: c.id,
    editIndex: existant ? editIndex : null,
    cat: existant ? _catFromItem(existant) : 'arme',
    draft: existant ? _draftFromItem(existant) : _blankDraft(),
    formats: [],
    armorSlots: _safeList(() => getEquipmentItemOptions('armor')),
    accSlots: _safeList(() => getEquipmentItemOptions('accessory')),
    armorTypes: _safeList(() => getArmorTypeOptions()),
  };
  _renderForge();
  _hydrateForgeRules(c.id);
}

// Charge les regles d'aventure sans bloquer, puis re-rend la forge SI elle est
// toujours ouverte sur le meme personnage et si les listes ont reellement change
// (sinon on volerait le focus a la saisie en cours pour rien).
async function _hydrateForgeRules(charId) {
  const [, formats] = await Promise.all([
    loadEquipmentSlots().catch(() => null),
    loadWeaponFormats().catch(() => []),
    loadArmorSetSettings().catch(() => null),
    loadRarities().catch(() => null),
  ]);
  if (!_forge || _forge.charId !== charId) return;      // modale fermee ou changee
  if (!document.querySelector('.forge')) return;

  const frais = {
    formats: Array.isArray(formats) ? formats : [],
    armorSlots: _safeList(() => getEquipmentItemOptions('armor')),
    accSlots: _safeList(() => getEquipmentItemOptions('accessory')),
    armorTypes: _safeList(() => getArmorTypeOptions()),
  };
  const inchange = Object.keys(frais)
    .every(k => JSON.stringify(frais[k]) === JSON.stringify(_forge[k]));
  if (inchange) return;

  _syncDraftFromDom();                                   // ne pas perdre la saisie
  Object.assign(_forge, frais);
  _renderForge();
}
