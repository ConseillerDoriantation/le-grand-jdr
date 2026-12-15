// ══════════════════════════════════════════════════════════════════════════════
// SHOP-EXPORT.JS — Export / Import de la boutique (JSON / CSV / Markdown)
//
// Extrait de shop.js. Module leaf : ne connaît pas l'état privé de shop.js, il
// reçoit un contexte injecté à l'ouverture de la modale :
//   openShopExport({ getCats, getItems, onImported })
// Les handlers (tab/export/import) réutilisent ce contexte mémorisé.
// ══════════════════════════════════════════════════════════════════════════════
import { openModal, closeModalDirect, setModalCloseGuard } from '../shared/modal.js';
import { showNotif } from '../shared/notifications.js';
import { _esc, plural } from '../shared/html.js';
import { localDayKey } from '../shared/format.js';
import { randomId } from '../shared/ids.js';
import { sanitizeRichTextHtml } from '../shared/rich-text.js';
import { shopArchiveGroups, exportShopArchive, readShopArchive, shopArchiveBatches } from '../shared/shop-archive.js';
import { _shopIcon } from './shop-visuals.js';
import { RARETE_NAMES } from '../shared/rarity.js';
import { statShort as _statShort } from '../shared/char-stats.js';
import { batchSaveInCol, getCurrentAdventureId, getDocData } from '../data/firestore.js';
import { _formatStatBonuses, ITEM_STATS, shopDisplayStats } from './shop-item-stats.js';

// Contexte injecté par shop.js (getters live + callback de re-render).
// Mémorisé pour les handlers déclenchés après l'ouverture.
let _ctx = { getCats: () => [], getItems: () => [], onImported: () => {} };
let _importData = null;
let _pending = null;

// Texte de stock (∞ / épuisé / n dispo) — utilisé uniquement par l'export Markdown.
function _getItemStockText(dispo) {
  if (dispo == null || !Number.isFinite(dispo) || dispo < 0) return '∞ Illimité';
  if (dispo === 0) return 'Épuisé';
  return `${dispo} dispo`;
}

function _rows(cats, importing = false) {
  return cats.map((cat, i) => {
    const n = cat.items.length;
    return `<label><input type="checkbox" class="sh-${importing ? 'import' : 'export'}-cat-cb" value="${importing ? i : _esc(cat.id)}" data-n="${n}" checked>
      <span>${_esc(cat.nom)}${cat.masquee ? _shopIcon('eyeOff') : ''}</span>
      <small>${plural(n,'article')}</small></label>`;
  }).join('') || '<p>Aucune catégorie à exporter.</p>';
}

export function openShopExport(ctx) {
  _ctx = { ...ctx };
  _importData = null;
  _pending = null;
  const cats = shopArchiveGroups(ctx.getCats(), ctx.getItems());
  const format = (id, title, note) => `<label><input type="radio" name="sh-export-fmt" value="${id}" ${id === 'json' ? 'checked' : ''}>
    <span><b>${title}</b><small>${note}</small></span></label>`;
  openModal('Transférer le catalogue', `
    <section class="shx" data-tab="export">
      <header><h2>Transférer le catalogue</h2><button type="button" data-sh-action="closeModal" aria-label="Fermer">${_shopIcon('x')}</button></header>
      <nav aria-label="Sens du transfert">
        <button type="button" data-sh-action="tabSwitch" data-tab="export" aria-pressed="true">Exporter</button>
        <button type="button" data-sh-action="tabSwitch" data-tab="import" aria-pressed="false">Importer</button>
      </nav>
      <div class="shx-scroll">
        <div id="sh-tab-export">
          <div class="shx-formats">${format('json','JSON','Réimportable')}${format('csv','CSV','Tableur')}${format('md','Markdown','Document')}</div>
          <div class="shx-group"><strong>Catégories</strong>
            <button type="button" data-sh-action="exportSelectAll" data-all="true">Tout</button>
            <button type="button" data-sh-action="exportSelectAll" data-all="false">Aucune</button></div>
          <div class="shx-rows">${_rows(cats)}</div>
          <p id="shx-hint"></p>
        </div>
        <div id="sh-tab-import" hidden>
          <label class="shx-file">${_shopIcon('plus')}<span><b>Choisir un fichier JSON</b><small>ou le déposer ici</small></span>
            <input id="sh-import-file" type="file" accept=".json,application/json" data-sh-action="previewImport" data-sh-on="change"></label>
          <p>Les catégories sont ajoutées sans remplacer les tiennes. Un nom déjà pris reçoit la mention « copie ».</p>
          <div id="sh-import-preview"></div>
        </div>
        <p class="shx-error" role="alert"></p>
      </div>
      <footer><span aria-live="polite"></span>
        <button type="button" class="shx-primary" data-sh-action="doExport">Télécharger</button>
        <button type="button" class="shx-primary" data-sh-action="doImport" hidden disabled>Importer</button></footer>
    </section>`);
  const root = document.querySelector('#modal-body > .shx');
  _ctx.adventureId = getCurrentAdventureId();
  root.addEventListener('change', () => _summary(root));
  setModalCloseGuard(() => root.getAttribute('aria-busy') === 'true');
  _summary(root);
}

function _summary(root) {
  const imp = root.dataset.tab === 'import';
  const selection = [...root.querySelectorAll(`.sh-${root.dataset.tab}-cat-cb:checked`)];
  const count = selection.reduce((n, cb) => n + Number(cb.dataset.n), 0);
  root.querySelector('footer span').textContent = imp && !_importData ? 'Fichier JSON uniquement'
    : `${plural(selection.length, 'catégorie')} · ${plural(count, 'article')}`;
  root.querySelectorAll('footer button').forEach(button => {
    button.hidden = (button.dataset.shAction === 'doImport') !== imp;
    button.disabled = !selection.length || (imp && !_importData);
  });
  const fmt = root.querySelector('input[type="radio"]:checked').value;
  root.querySelector('#shx-hint').textContent = fmt === 'json'
    ? 'Inclut les images, actions et textes à lire. Les recettes et les accès se gèrent dans Recettes.'
    : 'Ce format sert à la consultation. Pour réimporter les articles avec leurs images, choisis JSON.';
}

export function switchShopExportTab(tab) {
  const root = document.querySelector('.shx');
  root.dataset.tab = tab;
  root.querySelectorAll('nav button').forEach(btn => btn.setAttribute('aria-pressed', btn.dataset.tab === tab));
  root.querySelector('#sh-tab-export').hidden = tab !== 'export';
  root.querySelector('#sh-tab-import').hidden = tab !== 'import';
  root.querySelector('.shx-scroll').scrollTop = 0;
  root.querySelector('.shx-error').textContent = '';
  _summary(root);
}

export function selectAllShopExport(checked) {
  const root = document.querySelector('.shx');
  root.querySelectorAll('.sh-export-cat-cb').forEach(cb => { cb.checked = checked; });
  _summary(root);
}

function _setBusy(root, value, note = '') {
  root.setAttribute('aria-busy', String(value));
  root.querySelectorAll('button,input').forEach(el => { el.disabled = value; });
  root.querySelector('.shx-error').textContent = '';
  if (value) root.querySelector('footer span').textContent = note;
  else _summary(root);
}

// ── Formateurs ─────────────────────────────────────────────────────────────────
function _shopExportToJson(data) {
  return JSON.stringify(data, null, 2);
}

function _shopExportToCsv(data) {
  const cols = [
    'categorie','template','nom','type','rarete','degats','degatsStats','toucherStat',
    'portee','format','sousType','slotArmure','typeArmure','slotBijou','ca',
    ...ITEM_STATS.map(stat => stat.store),'traits','effet','description',
    'readableTitle','readableContent','prix','dispo',
  ];
  const esc = v => {
    let s = v == null ? '' : String(v);
    if (typeof v === 'string' && /^\s*[=+@-]/.test(s)) s = "'" + s;
    return s.includes(',') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = [cols.join(',')];
  data.categories.forEach(cat => {
    cat.items.forEach(item => {
      const stats = shopDisplayStats(item);
      rows.push(cols.map(c => {
        if (c === 'categorie') return esc(cat.nom);
        if (c === 'template') return esc(item.template || cat.template);
        if (Object.hasOwn(stats, c)) return esc(stats[c] || (item[c] === 0 ? 0 : ''));
        if (c === 'traits')    return esc(Array.isArray(item.traits) ? item.traits.join(' | ') : (item.traits || ''));
        if (c === 'degatsStats') return esc(Array.isArray(item.degatsStats) ? item.degatsStats.join('+') : (item.degatsStats || ''));
        return esc(item[c]);
      }).join(','));
    });
  });
  return rows.join('\n');
}

function _shopExportToMd(data) {
  const rarName = r => RARETE_NAMES[parseInt(r)] || '';
  const lines = [
    `# Export Boutique`,
    `*Exporté le ${new Date().toLocaleDateString('fr-FR')} — ${data.categories.reduce((a, c) => a + c.items.length, 0)} articles*`,
    '',
  ];
  data.categories.forEach(cat => {
    lines.push(`## ${cat.emoji || ''} ${cat.nom}`.trim(), '');
    if (!cat.items.length) { lines.push('*Aucun article.*', ''); return; }
    cat.items.forEach(item => {
      lines.push(`### ${item.nom}`);
      if (item.rarete)      lines.push(`- **Rareté** : ${rarName(item.rarete)}`);
      if (item.type)        lines.push(`- **Type** : ${item.type}`);
      if (item.degats) {
        const mods = Array.isArray(item.degatsStats) ? item.degatsStats.map(s => `+${_statShort(s)}`).join('') : '';
        lines.push(`- **Dégâts** : ${item.degats}${mods}`);
      }
      if (item.toucherStat) lines.push(`- **Toucher** : +${_statShort(item.toucherStat)}`);
      if (item.portee)      lines.push(`- **Portée** : ${item.portee}`);
      if (item.ca)          lines.push(`- **CA bonus** : ${item.ca}`);
      if (item.slotArmure)  lines.push(`- **Emplacement** : ${item.slotArmure} (${item.typeArmure || ''})`);
      if (item.slotBijou)   lines.push(`- **Slot** : ${item.slotBijou}`);
      const bonuses = _formatStatBonuses(item);
      if (bonuses.length)   lines.push(`- **Bonus** : ${bonuses.join(' · ')}`);
      const traits = Array.isArray(item.traits) ? item.traits : [];
      if (traits.length)    lines.push(`- **Traits** : ${traits.join(', ')}`);
      if (item.effet)       lines.push(`- **Effet** : ${item.effet}`);
      if (item.description && item.description !== item.effet) lines.push(`- **Description** : ${item.description}`);
      if (item.readableTitle) lines.push(`- **Titre du document** : ${item.readableTitle}`);
      if (item.readableContent) lines.push('', item.readableContent, '');
      const dispo = item.dispo !== undefined && item.dispo !== '' ? parseInt(item.dispo) : null;
      lines.push(`- **Prix** : ${item.prix || 0} or · **Stock** : ${_getItemStockText(dispo)}`);
      lines.push('');
    });
  });
  return lines.join('\n');
}

function _shopDownload(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 500);
}

export async function doShopExport() {
  const root = document.querySelector('#modal-body > .shx');
  if (!root || root.getAttribute('aria-busy') === 'true' || getCurrentAdventureId() !== _ctx.adventureId) return;
  const ids = new Set([...root.querySelectorAll('.sh-export-cat-cb:checked')].map(cb => cb.value));
  if (!ids.size) return;
  const fmt = root.querySelector('input[type="radio"]:checked').value;
  _setBusy(root, true, 'Préparation du fichier…');
  let error;
  try {
    const loadText = id => {
      if (_ctx.adventureId !== getCurrentAdventureId()) throw new Error('L’aventure a changé.');
      return getDocData('shopContent', id);
    };
    const groups = shopArchiveGroups(_ctx.getCats(), _ctx.getItems()).filter(cat => ids.has(cat.id));
    const data = await exportShopArchive(groups, fmt === 'json' ? loadText : null);
    if (!root.isConnected) return;
    const filename = `boutique-${localDayKey()}.${fmt}`;
    if (fmt === 'json') _shopDownload(filename, _shopExportToJson(data), 'application/json');
    else if (fmt === 'csv') _shopDownload(filename, _shopExportToCsv(data), 'text/csv;charset=utf-8');
    else _shopDownload(filename, _shopExportToMd(data), 'text/markdown;charset=utf-8');
    showNotif('Fichier exporté.', 'success');
  } catch (e) {
    error = e;
  } finally {
    _setBusy(root, false);
    if (error) root.querySelector('.shx-error').textContent = error.message || 'Impossible de préparer le fichier.';
  }
}

export async function previewShopImport(input) {
  const root = input.closest('.shx');
  const file = input.files?.[0];
  const preview = root.querySelector('#sh-import-preview');
  _importData = null;
  _pending = null;
  preview.textContent = '';
  root.querySelector('.shx-error').textContent = '';
  _summary(root);
  if (!file) return;
  try {
    const text = await file.text();
    if (!root.isConnected || file !== input.files[0]) return;
    _importData = readShopArchive(JSON.parse(text), _ctx.getCats(), sanitizeRichTextHtml);
    preview.innerHTML = `<strong>${_esc(file.name)}</strong><div class="shx-rows">${_rows(_importData, true)}</div>`;
  } catch (err) {
    if (file !== input.files[0]) return;
    preview.textContent = err instanceof SyntaxError ? 'Ce fichier ne contient pas de JSON valide.' : err.message;
    input.value = '';
  }
  _summary(root);
}

export async function doShopImport() {
  const root = document.querySelector('#modal-body > .shx');
  if (!_importData || !root || root.getAttribute('aria-busy') === 'true') return;
  const selected = [...root.querySelectorAll('.sh-import-cat-cb:checked')].map(cb => _importData[Number(cb.value)]);
  if (!selected.length) return;
  _setBusy(root, true, 'Import du catalogue…');
  const label = root.querySelector('footer span');
  try {
    const start = _ctx.getCats().reduce((n,c) => Math.max(n, (Number(c.ordre) || 0) + 1), 0);
    _pending ??= shopArchiveBatches(selected, start, randomId);
    while (_pending.length) {
      if (_ctx.adventureId !== getCurrentAdventureId()) throw new Error('L’aventure a changé.');
      label.textContent = `Import · ${plural(_pending.length, 'lot')} à enregistrer`;
      await batchSaveInCol(_pending[0], { label: 'Import du catalogue' });
      _pending.shift();
    }
  } catch (e) {
    _setBusy(root, false);
    if (_pending?.length) {
      root.querySelectorAll('input,nav button').forEach(el => { el.disabled = true; });
      root.querySelector('[data-sh-action="doImport"]').textContent = 'Reprendre';
    }
    const error = root.querySelector('.shx-error');
    error.textContent = _pending?.length ? 'Transfert interrompu. Reprends les lots restants ici pour éviter les doublons.' : e.message;
    error.scrollIntoView({ block: 'nearest' });
    return;
  }
  _setBusy(root, false);
  _importData = null;
  _pending = null;
  closeModalDirect();
  await _ctx.onImported();
  showNotif(`Import terminé · ${plural(selected.length, 'catégorie')}.`, 'success');
}
