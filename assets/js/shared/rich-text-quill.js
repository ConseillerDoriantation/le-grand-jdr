// Éditeur enrichi partagé basé sur Quill 2.
// L'API publique est stable : les appelants manipulent toujours du HTML.
import { _esc, _norm, plural } from './html.js';
import { richTextIcon as icon, sanitizeRichTextHtml } from './rich-text.js';
import { CLOUDINARY_ENABLED, uploadCloudinary, hasCloudinaryConfig } from './upload-cloudinary.js';
import { showNotif } from './notifications.js';
import { STATE } from '../core/state.js';
import { ASSET_VERSION } from '../core/version.js';
import { getCachedCollection, loadCollection } from '../data/firestore.js';
import { normalizeRichTextMentionLabel, richTextMentionText } from './rich-text-mention.js';
import { diceFormula, documentText, editorTrigger, editorUrl, mentionMatches, textMatches } from './rich-text-tools.js';

const _instances = new Map();
const _states = new WeakMap();
let _loading = null;
let _formatsRegistered = false;
let _guardBound = false;
const catalogs = new Map();
if (typeof document !== 'undefined') document.addEventListener('app:adventure-changed', () => catalogs.clear());

const COLORS = ['#f4c430', '#7eb0ff', '#6fe0b8', '#ff7a95', '#ec4899', '#b9a2ff', '#8497b0'];
const HIGHLIGHTS = ['rgba(244,196,48,.28)', 'rgba(79,140,255,.30)', 'rgba(34,195,142,.28)', 'rgba(255,90,126,.28)', 'rgba(236,72,153,.30)', 'rgba(169,139,255,.30)', 'rgba(132,151,176,.28)'];
const COLOR_NAMES = ['Or', 'Bleu', 'Menthe', 'Corail', 'Rose', 'Violet', 'Gris'];
const fileUploadEnabled = () => CLOUDINARY_ENABLED && hasCloudinaryConfig();
const CALLOUTS = { voix: 'À lire à voix haute', note: 'Note', danger: 'Danger', secret: 'Secret MJ' };
const MENTION_TYPES = {
  personnage: { label: 'Personnages', mark: 'P' },
  joueur: { label: 'Joueurs', mark: 'J' },
  pnj: { label: 'PNJ', mark: 'N' },
  objet: { label: 'Objets', mark: 'O' },
  lieu: { label: 'Lieux', mark: 'L' },
};

const appIcon = name => `<svg class="rtq-ico" aria-hidden="true"><use href="./assets/img/icons.svg#icon-${name}"/></svg>`;
const tool = (attrs, title, body, cls = '') => `<button type="button" class="rtq-tool ${cls}" ${attrs} title="${_esc(title)}" aria-label="${_esc(title)}">${body}</button>`;
const formatIcon = (key, value = '') => `<span class="rtq-mark" aria-hidden="true" data-rtq-icon="${key}" data-value="${value}"></span>`;
function applyIcons(root) {
  const icons = window.Quill.import('ui/icons');
  root.querySelectorAll('[data-rtq-icon]').forEach(node => {
    const glyph = icons[node.dataset.rtqIcon];
    node.innerHTML = typeof glyph === 'string' ? glyph : glyph?.[node.dataset.value] || '';
  });
}

export function loadQuill() {
  if (window.Quill) return Promise.resolve(window.Quill);
  if (_loading) return _loading;
  const addCss = (id, href) => {
    if (document.getElementById(id)) return;
    const link = document.createElement('link'); link.id = id; link.rel = 'stylesheet'; link.href = href; document.head.appendChild(link);
  };
  _loading = new Promise((resolve, reject) => {
    addCss('quill-snow-css', './assets/css/vendor/quill.snow.css');
    addCss('quill-dark-css', `./assets/css/rich-text-quill.css?v=${ASSET_VERSION}`);
    const script = document.createElement('script'); script.src = './assets/js/vendor/quill-2.0.3.min.js';
    script.onload = () => resolve(window.Quill); script.onerror = () => reject(new Error('Quill introuvable')); document.head.appendChild(script);
  });
  return _loading;
}

function registerFormats(Quill) {
  if (_formatsRegistered) return;
  _formatsRegistered = true;
  const Embed = Quill.import('blots/embed');
  const Block = Quill.import('blots/block');
  const Parchment = Quill.import('parchment');
  // La couleur d’origine reste celle enregistrée par Quill. La feuille de
  // style peut ainsi en ajuster le contraste en fonction du thème du lecteur.
  const color = Quill.import('attributors/style/color');
  class Ink extends color.constructor {
    add(node,value) {
      if (!super.add(node,value)) return false;
      node.style.setProperty('--rtq-color',node.style.color);
      return true;
    }
    remove(node) {
      node.style.removeProperty('--rtq-color');
      super.remove(node);
    }
  }
  Quill.register(new Ink('color','color',{scope:Parchment.Scope.INLINE}),true);
  // Stocker la taille et la position dans le modèle de Quill. Une simple
  // mutation de classe se perdait à la réouverture et échappait à Ctrl+Z.
  const BaseImage = Quill.import('formats/image');
  class Illustration extends BaseImage {
    static formats(node) {
      const formats = super.formats(node);
      const size = ['s','m','l'].find(key => node.classList.contains('rt-img-'+key));
      if (size) formats['image-size'] = size;
      if (node.dataset.align) formats['image-align'] = node.dataset.align;
      return formats;
    }
    format(name,value) {
      if (name === 'image-size') {
        this.domNode.classList.remove('rt-img-s','rt-img-m','rt-img-l');
        if (['s','m','l'].includes(value)) this.domNode.classList.add('rt-img-'+value);
      } else if (name === 'image-align') {
        if (['left','center','right'].includes(value)) this.domNode.dataset.align = value;
        else delete this.domNode.dataset.align;
      } else super.format(name,value);
    }
  }
  Quill.register(Illustration,true);
  class Dice extends Embed {
    static blotName = 'dice'; static tagName = 'SPAN'; static className = 'rt-dice';
    static create(value) { const n = super.create(); const f = String(value || '1d20').replace(/\s/g, '').toLowerCase(); n.classList.add('rt-chip'); n.dataset.dice = f; n.contentEditable = 'false'; n.textContent = f; return n; }
    static value(n) { return n.dataset.dice || n.textContent; }
  }
  class Mention extends Embed {
    static blotName = 'mention'; static tagName = 'SPAN'; static className = 'rt-mention';
    static create(value = {}) { const n = super.create(); const label = normalizeRichTextMentionLabel(value.label || value.ref); n.classList.add('rt-chip'); n.dataset.kind = value.kind || 'personnage'; n.dataset.ref = value.ref || label; n.contentEditable = 'false'; n.textContent = richTextMentionText(label); return n; }
    static value(n) { return { kind: n.dataset.kind, ref: n.dataset.ref, label: normalizeRichTextMentionLabel(n.textContent) }; }
  }
  class Divider extends Embed { static blotName = 'divider'; static tagName = 'HR'; }
  class Callout extends Block {
    static blotName = 'callout'; static tagName = 'DIV'; static className = 'rt-callout';
    static create(value) { const n = super.create(); const k = value || 'note'; n.dataset.kind = k; n.dataset.label = CALLOUTS[k] || 'Note'; return n; }
    static formats(n) { return n.dataset.kind || 'note'; }
    format(name, value) { if (name === 'callout' && value) { this.domNode.dataset.kind = value; this.domNode.dataset.label = CALLOUTS[value] || 'Note'; } else super.format(name, value); }
  }
  Quill.register(Dice, true); Quill.register(Mention, true); Quill.register(Divider, true); Quill.register(Callout, true);
  Quill.register(new Parchment.ClassAttributor('rt-size', 'rt', { scope: Parchment.Scope.INLINE, whitelist: ['sm', 'lg'] }), true);
}

const LISTS = [
  ['bullet','Liste à puces · Ctrl+Maj+8'], ['ordered','Liste numérotée · Ctrl+Maj+7'], ['check','Liste à cocher · Ctrl+Maj+9'],
];
const BLOCKS = [['paragraph','Paragraphe','0'],['2','Titre','1'],['3','Sous-titre','2'],['blockquote','Citation','>']];
const ALIGN = [['','À gauche'],['center','Centré'],['right','À droite'],['justify','Justifié']];
const formatTools = () => [
  tool('data-rtq-command="bold"','Gras · Ctrl+B',formatIcon('bold')),
  tool('data-rtq-command="italic"','Italique · Ctrl+I',formatIcon('italic')),
  tool('data-rtq-command="underline"','Souligné · Ctrl+U',formatIcon('underline')),
].join('');
const colorTool = () => tool('data-rtq-menu="color"', 'Couleur et surlignage', formatIcon('color')+'<i class="rtq-ink"></i>');
const linkTool = () => tool('data-rtq-action="link"', 'Lien · Ctrl+K', icon('link'));
const moreTool = () => tool('data-rtq-menu="more"', 'Plus d’outils', icon('more'));

function toolbarHtml() {
  return `<div class="rtq-toolbar ql-toolbar ql-snow" role="toolbar" aria-label="Mise en forme">
    <span class="rtq-group rtq-history">
      ${tool('data-rtq-action="undo"','Annuler · Ctrl+Z',icon('undo'))}
      ${tool('data-rtq-action="redo"','Rétablir · Ctrl+Maj+Z',icon('redo'))}
    </span>
    <button type="button" class="rtq-style" data-rtq-menu="style" title="Style du paragraphe"><span data-rtq-style-label>Paragraphe</span>${icon('down')}</button>
    <span class="rtq-group rtq-writing">${formatTools()}${colorTool()}</span>
    <span class="rtq-group rtq-lists">
      ${LISTS.map(([key,label]) => tool(`data-rtq-command="${key}"`,label,icon(key))).join('')}
      ${tool('data-rtq-menu="align"', 'Alignement et retrait', formatIcon('align')+icon('down'))}
    </span>
    <span class="rtq-group rtq-add">${linkTool()}
      ${tool('data-rtq-menu="insert"','Insérer · /',icon('plus')+'<span class="rtq-insert-label">Insérer</span>'+icon('down'),'rtq-insert')}
    </span>
    <span class="rtq-group rtq-utils">
      ${moreTool()}
      ${tool('data-rtq-action="find"','Rechercher et remplacer · Ctrl+F',icon('find'))}
      ${tool('data-rtq-action="focus"','Mode concentration · Ctrl+Maj+F',icon('focus'))}
    </span>
  </div>`;
}

function swatches(values, attr) {
  return `<div class="rtq-swatches">${values.map((c,i) => `<button type="button" data-rtq-${attr}="${c}" style="--swatch:${c}" aria-label="${COLOR_NAMES[i]}" title="${COLOR_NAMES[i]}"></button>`).join('')}<button type="button" class="is-clear" data-rtq-${attr}="" aria-label="Effacer" title="Effacer">${icon('close')}</button></div>`;
}

const INSERTS = [
  ['mention','Mention','Personnage, joueur, PNJ, objet ou lieu','mention'],
  ['dice','Jet de dés','Formule cliquable dans le texte','dice'],
  ['table','Tableau','Rencontres, butin, tarifs','table'],
  ['image','Image','Adresse ou lien GitHub','image'],
  ['divider','Séparateur','Changement de scène','neutral'],
  ['callout:voix',CALLOUTS.voix,'Texte pour les joueurs','voice'],
  ['callout:note',CALLOUTS.note,'Rappel, règle, indice','note'],
  ['callout:danger',CALLOUTS.danger,'Piège ou menace','danger'],
  ['callout:secret',CALLOUTS.secret,'Masqué en lecture joueur','secret'],
];
const allowInsert = ([key]) => STATE.isAdmin || !['image','callout:secret'].includes(key);
const menuItem = (attrs, mark, label, key = '') =>
  `<button type="button" class="rtq-menu-item" ${attrs}><span class="rtq-menu-mark">${mark}</span><span>${label}</span>${key ? `<kbd>${key}</kbd>` : ''}</button>`;
function blockIcon(id) {
  if (id.startsWith('callout:')) return ({voix:icon('quote'),note:appIcon('bookmark'),danger:appIcon('bolt'),secret:appIcon('shield')})[id.slice(8)];
  return ({dice:appIcon('dice'),mention:appIcon('user'),divider:appIcon('more'),paragraph:formatIcon('align'),blockquote:icon('quote'),
    '2':formatIcon('header','1'),'3':formatIcon('header','2')})[id] || icon(id);
}

function popoversHtml(canImage) {
  const tableGrid = Array.from({length:48}, (_, i) => {
    const rows = 1 + Math.floor(i / 8), cols = i % 8 + 1;
    return `<button type="button" aria-label="${cols} colonnes et ${rows} lignes" data-rtq-table-size="${rows}x${cols}"></button>`;
  }).join('');
  return `<div class="rtq-pop" data-rtq-pop="style" hidden>
      ${BLOCKS.map(([key,label,shortcut]) => menuItem(`data-rtq-line="${key}"`,blockIcon(key),label,shortcut === '>' ? '>' : 'Ctrl Alt '+shortcut)).join('')}
      <section data-rtq-outline></section>
    </div>
    <div class="rtq-pop" data-rtq-pop="color" hidden><h4>Texte</h4>${swatches(COLORS, 'color')}
      <h4>Surlignage</h4>${swatches(HIGHLIGHTS, 'background')}
      ${menuItem('data-rtq-action="clean"',icon('clean'),'Effacer la mise en forme')}
    </div>
    <div class="rtq-pop" data-rtq-pop="align" hidden><h4>Alignement</h4>
      ${ALIGN.map(([key,label]) => menuItem(`data-rtq-align="${key}"`,formatIcon('align',key),label)).join('')}
      <h4>Retrait</h4>
      ${menuItem('data-rtq-indent="1"',formatIcon('indent','+1'),'Augmenter','Tab')}
      ${menuItem('data-rtq-indent="-1"',formatIcon('indent','-1'),'Diminuer','Maj Tab')}
    </div>
    <div class="rtq-pop rtq-pop--table" data-rtq-pop="table" hidden>
      <h4>Insérer un tableau</h4><div class="rtq-table-grid">${tableGrid}</div>
      <div class="rtq-table-options"><span class="rtq-table-caption">Choisis la taille</span><label><input type="checkbox" data-rtq-table-head> En-tête</label></div>
    </div>
    <div class="rtq-pop rtq-pop--insert" data-rtq-pop="insert" hidden>
      <h4>Insérer</h4>
      ${INSERTS.filter(allowInsert).map(([id,label,detail,tone]) =>
        `${id === 'callout:voix' ? '<h4>Encadrés</h4>' : ''}${menuItem(`data-rtq-insert="${id}" data-rtq-tone="${tone}"`,blockIcon(id),label+`<small>${detail}</small>`)}`
      ).join('')}
    </div>
    <div class="rtq-pop" data-rtq-pop="more" hidden>
      <div class="rtq-compact-tools">
        ${menuItem('data-rtq-action="undo"',icon('undo'),'Annuler','Ctrl Z')}
        ${menuItem('data-rtq-action="redo"',icon('redo'),'Rétablir','Ctrl Maj Z')}
      </div>
      <div class="rtq-compact-lists">
        ${LISTS.map(([key,label]) => menuItem(`data-rtq-command="${key}"`,icon(key),label.split(' ·')[0])).join('')}
        ${menuItem('data-rtq-menu="align"',formatIcon('align'),'Alignement et retrait')}
        ${menuItem('data-rtq-action="link"',icon('link'),'Lien','Ctrl K')}
      </div>
      <h4>Taille du texte</h4>
      <div class="rtq-segment"><button type="button" data-rtq-size="sm">Petit</button><button type="button" data-rtq-size="">Normal</button><button type="button" data-rtq-size="lg">Grand</button></div>
      ${menuItem('data-rtq-command="strike"',formatIcon('strike'),'Barré','Ctrl Maj X')}
      ${menuItem('data-rtq-script="super"',formatIcon('script','super'),'Exposant')}
      ${menuItem('data-rtq-script="sub"',formatIcon('script','sub'),'Indice')}
      ${menuItem('data-rtq-code',formatIcon('code'),'Code en ligne')}
      ${menuItem('data-rtq-action="clean"',icon('clean'),'Effacer la mise en forme')}
      <div class="rtq-compact-find">${menuItem('data-rtq-action="find"',icon('find'),'Rechercher et remplacer','Ctrl F')}</div>
      ${menuItem('data-rtq-menu="keys"',icon('help'),'Raccourcis','Ctrl /')}
    </div>
    <div class="rtq-pop rtq-pop--form" data-rtq-pop="link" hidden>
      <label>Texte du lien<input data-rtq-link-label placeholder="Facultatif"></label>
      <label>Adresse du lien<input type="url" data-rtq-link-input placeholder="https://…" autocomplete="off"></label>
      <p role="alert" hidden></p><div><button type="button" data-rtq-link-remove>Retirer</button><button type="button" class="is-primary" data-rtq-link-apply>Appliquer</button></div>
    </div>
    <div class="rtq-pop rtq-pop--form" data-rtq-pop="dice" hidden>
      <label>Formule du jet<input data-rtq-dice-input value="1d20" placeholder="2d6+3" autocomplete="off"></label>
      <div class="rtq-presets">${[4,6,8,10,12,20].map(n=> `<button type="button" data-rtq-faces="${n}">d${n}</button>`).join('')}</div>
      <p role="alert" hidden></p><div><button type="button" data-rtq-dice-roll hidden>Lancer dans le chat</button><button type="button" class="is-primary" data-rtq-dice-apply>Insérer le jet</button></div>
    </div>
    ${canImage ? `<div class="rtq-pop rtq-pop--form" data-rtq-pop="image" hidden>
      <label>Adresse de l’image<input data-rtq-image-url placeholder="URL directe ou lien GitHub" autocomplete="off"></label>
      <img class="rtq-image-preview" alt="" hidden>
      <label>Texte alternatif<input data-rtq-image-alt-input placeholder="Description, si utile"></label>
      <p role="alert" hidden></p><div>${fileUploadEnabled() ? '<button type="button" data-rtq-upload>Parcourir…</button>' : ''}<button type="button" class="is-primary" data-rtq-image-apply>Insérer</button></div>
    </div>` : ''}
    <div class="rtq-pop rtq-pop--results" data-rtq-pop="slash" hidden></div>
    <div class="rtq-pop rtq-pop--results" data-rtq-pop="mention" hidden>
      <label class="rtq-mention-search">${icon('find')}<input type="search" placeholder="Chercher dans l’aventure…" aria-label="Rechercher une mention" data-rtq-mention-input autocomplete="off"></label>
      <div class="rtq-mention-types">${[['','Tous'],...Object.entries(MENTION_TYPES).map(([k,v])=>[k,v.label])].map(([key,label])=>`<button type="button" data-rtq-mention-kind="${key}">${label}</button>`).join('')}</div>
      <div class="rtq-mention-results"></div>
      <small class="rtq-mention-hint" hidden>Choisis une catégorie pour charger les autres résultats.</small>
    </div>`;
}

function chromeHtml() {
  return `<div class="rtq-find" data-rtq-find hidden>
    <div class="rtq-find-field">${icon('find')}<input data-rtq-find-input aria-label="Rechercher" placeholder="Rechercher"><span data-rtq-find-count aria-live="polite">0 / 0</span><button type="button" data-rtq-find-case title="Respecter la casse" aria-pressed="false">Aa</button></div>
    ${tool('data-rtq-find-prev','Précédent · Maj+Entrée',icon('down'))}${tool('data-rtq-find-next','Suivant · Entrée',icon('down'))}
    <div class="rtq-find-field"><input data-rtq-replace-input aria-label="Remplacer par" placeholder="Remplacer par"></div>
    <button type="button" class="rtq-find-text" data-rtq-replace>Remplacer</button>
    <button type="button" class="rtq-find-text" data-rtq-replace-all>Tout remplacer</button>
    ${tool('data-rtq-find-close','Fermer · Échap',icon('close'))}
  </div>
  <div class="rtq-bubble" role="group" aria-label="Sélection" data-rtq-bubble hidden>${formatTools()}${colorTool()}${linkTool()}${moreTool()}</div>
  <div class="rtq-context" data-rtq-link-tools hidden>
    <div><a target="_blank" rel="noopener noreferrer">Ouvrir ↗</a><button type="button" data-rtq-link-edit>Modifier</button><button type="button" class="is-danger" data-rtq-link-remove>Retirer</button></div>
  </div>
  <div class="rtq-context rtq-context--table" data-rtq-table-tools hidden>
    <div><button type="button" data-rtq-table-expand aria-expanded="false">${icon('table')} Tableau ${icon('down')}</button><button type="button" data-rtq-table-op="insertRowBelow">+ Ligne</button><button type="button" data-rtq-table-op="insertColumnRight">+ Colonne</button></div>
    <div><span>Choisir</span><button type="button" data-rtq-table-select="row">Ligne</button><button type="button" data-rtq-table-select="column">Colonne</button><button type="button" data-rtq-table-select="table">Tout</button></div>
    <div><span>Ligne</span><button type="button" data-rtq-table-op="insertRowAbove">+ Avant</button><button type="button" data-rtq-table-op="insertRowBelow">+ Après</button><button type="button" class="is-danger" data-rtq-table-op="deleteRow">Retirer</button></div>
    <div><span>Colonne</span><button type="button" data-rtq-table-op="insertColumnLeft">+ Avant</button><button type="button" data-rtq-table-op="insertColumnRight">+ Après</button><button type="button" class="is-danger" data-rtq-table-op="deleteColumn">Retirer</button></div>
    <div class="rtq-table-tail"><button type="button" data-rtq-toggle-head>En-tête</button><button type="button" class="is-danger" data-rtq-table-op="deleteTable">Supprimer le tableau</button></div>
  </div>
  <div class="rtq-context rtq-context--image" data-rtq-image-tools hidden>
    <div><span>Largeur</span>${['33 %','50 %','100 %'].map((l,i)=>tool(`data-rtq-image-size="${'sml'[i]}"`,l,l)).join('')}</div>
    <div><span>Position</span>${ALIGN.slice(0,3).map(([v,label])=>tool(`data-rtq-image-align="${v || 'left'}"`,label,formatIcon('align',v))).join('')}</div>
    <div class="rtq-table-tail">${STATE.isAdmin ? '<button type="button" data-rtq-image-alt>Modifier l’image</button>' : ''}<button type="button" class="is-danger" data-rtq-image-delete>Retirer</button></div>
  </div>`;
}

function prepareHtmlForQuill(html) {
  const safe = sanitizeRichTextHtml(html || '');
  try {
    const doc = new DOMParser().parseFromString(`<div>${safe}</div>`, 'text/html');
    const root = doc.body.firstChild;
    root.querySelectorAll('table').forEach(table => {
      const headRows = [...table.querySelectorAll(':scope > thead > tr')];
      if (!headRows.length) return;
      const body = table.querySelector(':scope > tbody') || table.appendChild(doc.createElement('tbody'));
      headRows.reverse().forEach(row => {
        [...row.children].forEach(cell => {
          const td = doc.createElement('td');
          td.innerHTML = cell.innerHTML;
          [...cell.attributes].forEach(attr => td.setAttribute(attr.name, attr.value));
          cell.replaceWith(td);
        });
        body.prepend(row);
      });
      table.querySelector(':scope > thead')?.remove();
      table.classList.add('rt-table--header');
    });
    root.querySelectorAll('ul.rt-check').forEach(list => {
      const ordered = doc.createElement('ol');
      [...list.children].forEach(item => {
        item.setAttribute('data-list', item.dataset.checked === 'true' ? 'checked' : 'unchecked');
        item.removeAttribute('data-checked');
        ordered.appendChild(item);
      });
      list.replaceWith(ordered);
    });
    root.querySelectorAll('[style]').forEach(node => {
      const match = node.style.marginLeft.match(/^([\d.]+)rem$/);
      if (!match) return;
      const indent = Number(match[1])/1.5;
      if (Number.isInteger(indent) && indent>0 && indent<=8) node.classList.add('ql-indent-'+indent);
    });
    root.querySelectorAll('[data-rtq-selected-cell]').forEach(cell => cell.removeAttribute('data-rtq-selected-cell'));
    return root.innerHTML;
  } catch {
    return safe;
  }
}

export function quillEditorHtml({ id, html = '', placeholder = '', minHeight = 200 }) {
  const safe = prepareHtmlForQuill(html);
  return `<div class="rtq-wrap" data-rtq-wrap="${_esc(id)}" style="--rtq-min-h:${parseInt(minHeight, 10) || 200}px">
    ${toolbarHtml()}${chromeHtml()}<div class="rtq rtc" data-rtq-id="${_esc(id)}" data-rtq-placeholder="${_esc(placeholder)}">${safe}</div>
    <footer class="rtq-footer">
      <span class="rtq-save-state"><i></i><span data-rtq-status>Enregistré</span></span>
      <span data-rtq-count>0 mot</span><span data-rtq-reading></span>
      <span class="rtq-footer-hints">
        <button type="button" data-rtq-menu="insert" title="Insérer"><kbd>/</kbd><span>Insérer</span></button>
        <button type="button" data-rtq-action="mention" title="Mentionner"><kbd>@</kbd><span>Mentionner</span></button>
      </span>
    </footer>
    ${popoversHtml(!!STATE.isAdmin)}
    <div class="rtq-pop rtq-pop--keys" data-rtq-pop="keys" hidden><h4>Raccourcis</h4>
      <dl>${[
        ['Gras / italique / souligné','Ctrl B / I / U'],['Barré','Ctrl Maj X'],['Lien','Ctrl K'],
        ['Titre / sous-titre','# / ## + espace'], ['Liste / tâches','- / [] + espace'],['Citation','> + espace'],
        ['Insérer en début de ligne','/'],['Mention','@'],['Jet de dés','[1d20+3]'],['Séparateur','--- + Entrée'],
        ['Rechercher','Ctrl F'],['Concentration','Ctrl Maj F'],['Raccourcis','Ctrl /'],['Fermer','Échap'],
      ].map(([label,key])=>`<dt>${_esc(label)}</dt><dd><kbd>${_esc(key)}</kbd></dd>`).join('')}</dl>
    </div>
    <input type="file" data-rtq-file accept="image/*" hidden></div>`;
}

const rangeOf = s => s.quill.getSelection() || s.lastRange || { index: Math.max(0, s.quill.getLength() - 1), length: 0 };
const panel = (s, name) => s.wrap.querySelector(`[data-rtq-pop="${name}"]`);
const visiblePanel = s => s.wrap.querySelector('[data-rtq-pop]:not([hidden])');

function setRange(s, r, scroll = false) {
  const q = s.quill;
  const index = Math.max(0, Math.min(q.getLength()-1, r.index));
  const length = Math.min(r.length || 0,q.getLength()-index);
  s.lastRange = { index, length };
  const current = q.getSelection();
  if (!current || current.index !== index || current.length !== length) q.setSelection(index,length,'silent');
  if (scroll) q.scrollSelectionIntoView();
}

function closePops(s, except = '') {
  s.wrap.querySelectorAll('[data-rtq-pop], .rtq-bubble, .rtq-context').forEach(p => {
    if (p.dataset.rtqPop !== except) p.hidden = true;
  });
  s.wrap.querySelectorAll('[data-rtq-menu]').forEach(b => {
    const active = b.dataset.rtqMenu === except;
    b.classList.toggle('is-active',active);
    b.setAttribute('aria-expanded',String(active));
  });
  if (except !== 'mention') s.mentionRange = null;
  if (except !== 'slash') s.slashRange = null;
}

function caretAnchor(s, range = rangeOf(s)) {
  const b = s.quill.getBounds(range.index,range.length);
  const c = s.quill.container.getBoundingClientRect();
  if (!b) return c;
  return { left:c.left+b.left, right:c.left+b.right, top:c.top+b.top, bottom:c.top+b.bottom };
}

function position(pop, anchor, wrap) {
  if (!pop || !anchor) return;
  const target = anchor.getBoundingClientRect?.() || anchor;
  const box = wrap.getBoundingClientRect();
  const viewport = window.visualViewport;
  const bubble = pop.hasAttribute('data-rtq-bubble');
  pop.hidden = false;
  pop.style.removeProperty('max-height');
  const left = Math.max(box.left,viewport?.offsetLeft || 0)+6;
  const right = Math.min(box.right, viewport ? viewport.offsetLeft + viewport.width : innerWidth)-6;
  let top = Math.max(box.top,viewport?.offsetTop || 0)+5;
  let bottom = (viewport ? viewport.offsetTop + viewport.height : innerHeight)-7;
  if (!wrap.classList.contains('is-focus')) {
    for (let parent = wrap.parentElement; parent && parent !== document.documentElement; parent = parent.parentElement) {
      if (!/hidden|clip|auto|scroll/.test(getComputedStyle(parent).overflowY)) continue;
      const bounds = parent.getBoundingClientRect();
      if (!bounds.height) continue;
      top = Math.max(top, bounds.top+5);
      bottom = Math.min(bottom, bounds.bottom-5);
    }
    const nav = document.querySelector('.bottom-nav')?.getBoundingClientRect();
    if (nav?.height && !wrap.closest('.modal-overlay,dialog')) bottom = Math.min(bottom,nav.top-8);
  }
  const toolbar = wrap.querySelector('.rtq-toolbar').getBoundingClientRect();
  if (target.top >= toolbar.bottom) top = Math.max(top,toolbar.bottom);
  const above = target.top-top-7, below = bottom-target.bottom-7;
  const flip = (bubble && above >= pop.offsetHeight) || (pop.offsetHeight > below && above > below);
  const x = bubble ? (target.left+target.right-pop.offsetWidth)/2 : target.left;
  const room = Math.min(Math.max(96,Math.floor(flip ? above : below)),Math.max(96,bottom-top));
  if (pop.offsetHeight > room) pop.style.maxHeight = `${room}px`;
  const y = flip ? target.top-pop.offsetHeight-7 : target.bottom+7;
  pop.style.top = `${Math.round(Math.max(top,Math.min(y,bottom-pop.offsetHeight))-box.top)}px`;
  pop.style.left = `${Math.round(Math.max(left,Math.min(x,right-pop.offsetWidth))-box.left)}px`;
}

function openMenu(s, name, anchor, force = false) {
  const pop = panel(s,name);
  if (!pop) return;
  const open = !pop.hidden;
  s.lastRange = rangeOf(s);
  // Mesurer avant de masquer l’éventuel menu parent.
  const rect = anchor?.getBoundingClientRect?.() || anchor || caretAnchor(s);
  if (name === 'color') {
    const format = s.quill.getFormat(s.lastRange);
    for (const [key,values] of [['color',COLORS],['background',HIGHLIGHTS]]) {
      const current = format[key];
      const normalized = typeof current === 'string' ? current.toLowerCase().replace(/\s/g,'') : '';
      pop.querySelectorAll(`[data-rtq-${key}]`).forEach((button,i)=>{
        const selected = !!normalized && (values[i]?.toLowerCase() === normalized || button.style.backgroundColor.replace(/\s/g,'') === normalized);
        button.classList.toggle('is-current',selected);
        button.setAttribute('aria-pressed',String(selected));
      });
    }
  }
  if (open && !force) { closePops(s); setRange(s,s.lastRange); return; }
  if (name === 'style') {
    s.outline = [...s.quill.root.querySelectorAll('h2,h3')].filter(el=>el.textContent.trim());
    pop.querySelector('[data-rtq-outline]').innerHTML = !s.outline.length ? '' :
      '<h4>Aller à</h4>' + s.outline.map((node,i) =>
        `<button type="button" class="rtq-menu-item" data-rtq-jump="${i}" data-level="${node.tagName}">${_esc(node.textContent)}</button>`).join('');
  }
  closePops(s,name);
  position(pop,anchor?.closest?.('.rtq-bubble') ? caretAnchor(s) : rect,s.wrap);
  if (anchor?.matches?.(':focus-visible')) pop.querySelector('button')?.focus({preventScroll:true});
}

function markDirty(s) {
  s.wrap.dataset.quillDirty = 'true';
  const el = s.wrap.querySelector('[data-rtq-status]');
  if (el) el.textContent = 'Modifié';
  syncHistory(s);
  if (!s.countFrame) s.countFrame = requestAnimationFrame(() => { s.countFrame = 0; updateCount(s); });
}

function updateCount(s) {
  const text = s.quill.getContents().ops.map(({insert}) => typeof insert === 'string'
    ? insert : insert.mention?.label || insert.dice || ' ').join('');
  const words = text.match(/\S+/gu)?.length || 0;
  s.wrap.querySelector('[data-rtq-count]').textContent = plural(words,'mot');
  s.wrap.querySelector('[data-rtq-reading]').textContent = words > 180 ? `~${Math.ceil(words/220)} min${words > 220 ? ' de lecture' : ''}` : '';
  syncHistory(s);
}

function syncHistory(s) {
  for (const op of ['undo','redo']) {
    const stack = s.quill.history.stack?.[op];
    s.wrap.querySelectorAll(`[data-rtq-action="${op}"]`).forEach(b=> { b.disabled = stack?.length === 0; });
  }
}

function lineFormat(s, name, value) {
  const q = s.quill, r = rangeOf(s);
  closePops(s);
  setRange(s,r);
  if (name !== 'align' && (tableCellFromRange(s) || selectedTableCells(s).length)) {
    showNotif(name === 'list' ? 'Les listes ne peuvent pas être appliquées dans une cellule de tableau.'
      : 'Place le curseur hors du tableau pour changer de bloc.', 'info');
    return;
  }
  const format = q.getFormat(r);
  let changes;
  if (name === 'list') {
    const check = value === 'check';
    const on = check ? ['checked','unchecked'].includes(format.list) : value === format.list;
    changes = { list:on ? false : check ? 'unchecked' : value };
  } else if (name === 'style') {
    changes = value === 'paragraph' ? { header:false, blockquote:false, callout:false, list:false, 'code-block':false }
      : value === 'blockquote' ? {blockquote:!format.blockquote} : {header:Number(value)};
  } else if (name === 'indent') {
    changes = {indent:Math.min(8,Math.max(0,(Number(format.indent) || 0) + Number(value))) || false};
  } else changes = {[name]:value || false};
  q.formatLine(r.index,Math.max(1,r.length),changes,'user');
  setRange(s,r);
  selectionUi(s,r);
}

function formatInline(s,name,value) {
  const q = s.quill, r = rangeOf(s);
  closePops(s);
  if (formatSelectedTableCells(s,name,value)) return;
  setRange(s,r);
  const old = q.getFormat(r)[name];
  const next = value === undefined ? !old : (value === old && ['script','code'].includes(name)) ? false : value || false;
  if (r.length) q.formatText(r.index,r.length,name,next,'user');
  else q.format(name,next,'user');
  selectionUi(s,r);
}

// Une seule opération Quill par insertion : Ctrl+Z restitue aussi la
// sélection ou la commande qui vient d’être remplacée.
function replaceRange(s, range, value, formats) {
  const q = s.quill;
  const Delta = window.Quill.import('delta');
  const op = new Delta().retain(range.index).delete(range.length);
  if (value) op.insert(value,formats);
  const end = range.index+(typeof value === 'string' ? value.length : 1);
  q.history.cutoff();
  q.updateContents(op,'user');
  q.history.cutoff();
  closePops(s);
  setRange(s,{index:end,length:0},true);
}

function showForm(s,name,anchor) {
  const pop = panel(s,name);
  if (!pop) return;
  s.formAnchor = anchor?.getBoundingClientRect?.() || anchor || caretAnchor(s);
  pop.querySelector('[role="alert"]').hidden = true;
  openMenu(s,name,anchor,true);
  const input = pop.querySelector('input:not(:disabled):placeholder-shown') || pop.querySelector('input:not(:disabled)');
  input?.focus({preventScroll:true});
  input?.select();
}

function formError(input,message) {
  const error = input.closest('.rtq-pop').querySelector('[role="alert"]');
  error.textContent = message;
  error.hidden = false;
  input.focus({preventScroll:true});
}

function linkSelection(q,r) {
  const link = q.getFormat(r).link;
  if (!r.length && typeof link === 'string') {
    // Un lien peut traverser plusieurs fragments de texte en gras/italique.
    let index = 0, start = 0;
    for (const op of q.getContents().ops) {
      const end = index+(typeof op.insert === 'string' ? op.insert.length : 1);
      if (op.attributes?.link !== link) {
        if (index >= r.index) break;
        start = end;
      }
      index = end;
    }
    return {index:start,length:index-start};
  }
  return r;
}

function openLink(s, anchor, selection = linkSelection(s.quill,rangeOf(s))) {
  const q = s.quill, pop = panel(s,'link');
  const link = q.getFormat(selection).link;
  s.linkRange = selection;
  const label = pop.querySelector('[data-rtq-link-label]');
  label.value = q.getText(selection);
  label.disabled = label.value.includes('\n') || label.value.length !== selection.length;
  pop.querySelector('[data-rtq-link-input]').value = typeof link === 'string' ? link : '';
  pop.querySelector('[data-rtq-link-remove]').hidden = !link;
  showForm(s,'link',anchor);
}

function applyLink(s, remove = false) {
  const pop = panel(s,'link'), input = pop.querySelector('[data-rtq-link-input]');
  const url = remove ? false : editorUrl(input.value);
  if (!remove && !url) return formError(input,'Indique une adresse valide, par exemple https://exemple.fr.');
  const q = s.quill, r = s.linkRange;
  const field = pop.querySelector('[data-rtq-link-label]');
  const label = field.value || url;
  if (!remove && !field.disabled && label !== q.getText(r)) {
    replaceRange(s,r,label,{...q.getFormat(r.index,1),link:url});
  } else {
    q.formatText(r.index,r.length,'link',url,'user');
    closePops(s);
    setRange(s,{index:r.index+r.length});
  }
  q.format('link',false,'silent');
}

function openDice(s,anchor,dice = null) {
  const q = s.quill, pop = panel(s,'dice');
  s.diceRange = dice ? {index:q.getIndex(window.Quill.find(dice)),length:1} : rangeOf(s);
  pop.querySelector('[data-rtq-dice-input]').value = dice?.dataset.dice || diceFormula(q.getText(s.diceRange)) || '1d20';
  pop.querySelector('[data-rtq-dice-apply]').textContent = dice ? 'Modifier' : 'Insérer le jet';
  pop.querySelector('[data-rtq-dice-roll]').hidden = !dice;
  showForm(s,'dice',anchor);
}

function insertDice(s,roll = false) {
  const input = s.wrap.querySelector('[data-rtq-dice-input]');
  const formula = diceFormula(input.value);
  if (!formula) return formError(input,'Utilise une formule comme 1d20 ou 2d6+3.');
  if (roll) {
    closePops(s);
    document.dispatchEvent(new CustomEvent('app:rich-text-dice',{detail:{formula,source:'rich-text'}}));
    setRange(s,{index:s.diceRange.index+1});
  } else replaceRange(s,s.diceRange,{dice:formula});
}
// Ne pas initialiser cinq collections à chaque première mention. On utilise
// la session en cours et on ne charge que la catégorie explicitement demandée.
const mentionCollections = {personnage:'characters',joueur:'players',lieu:'places',pnj:'npcs',objet:'shop'};
function loadedEntities() {
  const cached = name => getCachedCollection(name) || [];
  const characters = STATE.characters?.length ? STATE.characters : cached('characters');
  const chars = characters.map(c => ({ label:c.nom || c.name || c.pseudo || 'Personnage', ref:c.id || c.uid || c.nom, kind:'personnage', detail:c.classe || c.race || 'Personnage' }));
  const places = [...(STATE.adventure?.locations || STATE.adventure?.lieux || []),...cached('places')]
    .map(p => ({ label:p.nom || p.name || (typeof p === 'string' ? p : ''), ref:p.id || p.nom || String(p), kind:'lieu', detail:'Lieu' }));
  const profiles = Object.entries(STATE.adventure?.memberProfiles || {}).map(([uid,p]) => ({...p,uid}));
  const players = [...(STATE.adventureMembers || []),...profiles,...cached('players')]
    .map(p => ({ label:p.joueur || p.pseudo || p.displayName || p.nom, ref:p.uid || p.userId || p.id, kind:'joueur', detail:'Joueur' }));
  return [...chars,...places,...players,
    ...characters.map(c => ({label:c.ownerPseudo || c.joueur,ref:c.ownerUid || c.uid,kind:'joueur',detail:'Joueur'})),
    ...cached('npcs').filter(n => STATE.isAdmin || n.embauchable !== false)
      .map(n => ({label:n.nom || n.name,ref:n.id || n.nom,kind:'pnj',detail:n.metier || 'PNJ'})),
    ...cached('shop').filter(item => STATE.isAdmin || (!item.hidden && item.visible !== false))
      .map(item => ({label:item.nom || item.name,ref:item.id || item.nom,kind:'objet',detail:item.categorie || item.type || 'Objet'})),
  ];
}

function loadMentionKind(kind) {
  const col = mentionCollections[kind];
  if (!col || getCachedCollection(col)) return;
  if (!catalogs.has(col)) {
    const req = col === 'shop' ? loadCollection('shop') : loadCollection(col);
    catalogs.set(col,req);
    req.catch(error=>console.warn('[éditeur] mentions',error)).finally(()=>{
      if (catalogs.get(col) !== req) return;
      catalogs.delete(col);
      // Une réponse tardive ne doit pas rouvrir le menu ni changer le curseur.
      for (const q of _instances.values()) {
        const view = _states.get(q);
        if (view?.wrap.isConnected && !panel(view,'mention').hidden) renderMention(view);
      }
    });
  }
}

function renderMention(s) {
  const pop = panel(s,'mention');
  const kind = s.mentionKind;
  const values = mentionMatches(loadedEntities(),s.mentionQuery,kind,MENTION_TYPES);
  pop.querySelectorAll('[data-rtq-mention-kind]').forEach(button => {
    const key = button.dataset.rtqMentionKind;
    button.classList.toggle('is-active',key===kind);
    button.setAttribute('aria-pressed',String(key===kind));
  });
  const result = pop.querySelector('.rtq-mention-results');
  const busy = catalogs.has(mentionCollections[kind]);
  const missing = !kind && ['pnj','objet','lieu','joueur'].some(key=>!getCachedCollection(mentionCollections[key]));
  result.innerHTML = values.map((x,i) => menuItem(`data-rtq-mention-index="${i}"`,
    `<span class="rtq-avatar" data-kind="${x.kind}">${_esc(x.label[0])}</span>`,
    `${_esc(richTextMentionText(x.label))}<small>${MENTION_TYPES[x.kind].label}${x.detail && x.detail !== 'Joueur' && x.detail !== 'PNJ' && x.detail !== 'Personnage' ? ' · '+_esc(x.detail) : ''}</small>`
  )).join('') + (busy || !values.length ? `<div class="rtq-mention-empty">${busy ? 'Chargement…' : 'Aucun résultat.'}</div>` : '');
  pop.querySelector('.rtq-mention-hint').hidden = !missing;
  s.mentionValues = values;
  result.firstElementChild?.classList.add('is-selected');
  result.scrollTop = 0;
  position(pop,s.mentionAnchor,s.wrap);
}

function showMention(s, trigger = null, anchor = null) {
  const pop = panel(s,'mention');
  const r = rangeOf(s);
  closePops(s,'mention');
  s.mentionRange = trigger ? {index:r.index-trigger.length,length:trigger.length} : r;
  s.mentionAnchor = anchor || caretAnchor(s);
  s.mentionKind = '';
  s.mentionQuery = trigger?.query || '';
  const input = pop.querySelector('input');
  input.parentElement.hidden = !!trigger;
  input.value = '';
  renderMention(s);
  if (!trigger) input.focus({preventScroll:true});
}

function insertMention(s, index) {
  const x = s.mentionValues?.[index];
  if (!x || !s.mentionRange) return;
  replaceRange(s,s.mentionRange,{mention:x});
}

const SLASH = [
  ...BLOCKS.map(([id,label])=>[id,label,'Mise en forme']),
  ...LISTS.map(([id,label])=>[id,label.split(' ·')[0],'Liste']),
  ...INSERTS,
];

function showSlash(s,trigger) {
  const items = SLASH.filter(allowInsert).filter(([,label,detail]) => _norm(label+' '+detail).includes(_norm(trigger.query)));
  closePops(s,'slash');
  const pop = panel(s,'slash');
  s.slashItems = items;
  s.slashRange = {index:rangeOf(s).index-trigger.length,length:trigger.length};
  if (!items.length) { pop.hidden = true; return; }
  pop.innerHTML = '<h4>Insérer un bloc</h4>'+items.map(([id,label,detail,tone],i) =>
    menuItem(`data-rtq-slash-index="${i}" data-rtq-tone="${tone || 'neutral'}"`,blockIcon(id),label+`<small>${detail}</small>`)
  ).join('');
  applyIcons(pop);
  pop.querySelector('button').classList.add('is-selected');
  pop.scrollTop = 0;
  position(pop,caretAnchor(s),s.wrap);
}

function runInsert(s, action, anchor = caretAnchor(s)) {
  const q = s.quill, r = rangeOf(s);
  closePops(s);
  setRange(s,r);
  if (['dice','mention','image'].includes(action)) return handleAction(s,action,anchor);
  if (tableCellFromRange(s)) {
    showNotif('Pour insérer un bloc, place le curseur hors du tableau.', 'info');
    return;
  }
  if (action === 'divider') {
    const Delta = window.Quill.import('delta');
    const [,offset] = q.getLine(r.index);
    const change = new Delta().retain(r.index).delete(r.length);
    if (offset) change.insert('\n');
    q.updateContents(change.insert({divider:true}).insert('\n'),'user');
    setRange(s,{index:r.index+(offset ? 3 : 2)},true);
  } else if (LISTS.some(([id])=>id===action)) lineFormat(s,'list',action);
  else if (BLOCKS.some(([id])=>id===action)) lineFormat(s,'style',action);
  else if (action === 'table') openMenu(s,'table',anchor);
  else if (action.startsWith('callout:')) lineFormat(s,'callout',action.slice(8));
}

function runSlash(s,index) {
  const item = s.slashItems?.[index];
  if (!item || !s.slashRange) return;
  replaceRange(s,s.slashRange,'');
  runInsert(s,item[0]);
}

function moveSuggestion(pop, key) {
  const options = [...pop.querySelectorAll('[data-rtq-mention-index],[data-rtq-slash-index]')];
  if (!options.length) return;
  const current = options.findIndex(item => item.classList.contains('is-selected'));
  if (key === 'Enter' || key === 'Tab') {
    options[Math.max(0,current)].click();
    return;
  }
  const i = (current+(key === 'ArrowUp' ? -1 : 1)+options.length)%options.length;
  options[current]?.classList.remove('is-selected');
  options[i].classList.add('is-selected');
  options[i].scrollIntoView({block:'nearest'});
}
let searchOwner = null;
function clearHighlights(s) {
  if (s !== searchOwner) return;
  window.CSS?.highlights?.delete('rtq-match');
  window.CSS?.highlights?.delete('rtq-current');
  searchOwner = null;
}

function closeFind(s,restore = true) {
  clearHighlights(s);
  s.wrap.querySelector('[data-rtq-find]').hidden = true;
  if (restore) setRange(s, s.foundRange || s.lastRange,true);
  s.findMatches = [];
  s.foundRange = null;
}

function openFind(s) {
  if (searchOwner && searchOwner !== s) closeFind(searchOwner,false);
  const bar = s.wrap.querySelector('[data-rtq-find]');
  const input = bar.querySelector('[data-rtq-find-input]');
  const r = rangeOf(s);
  s.lastRange = r;
  closePops(s);
  bar.hidden = false;
  const selected = s.quill.getText(r);
  if (selected && !selected.includes('\n') && selected.length < 80 && selected.length === r.length) input.value = selected;
  input.focus({preventScroll:true});
  input.select();
  doFind(s);
}

// Les surlignages sont extérieurs au document : aucun nœud, aucune
// sauvegarde et aucune entrée dans l’historique pour une simple recherche.
function matchRange(q,index,length) {
  const [a,start] = q.getLeaf(index+1);
  const [b,end] = q.getLeaf(index+length);
  if (a?.domNode.nodeType !== Node.TEXT_NODE || b?.domNode.nodeType !== Node.TEXT_NODE || !start) return null;
  const range = document.createRange();
  range.setStart(a.domNode,start-1);
  range.setEnd(b.domNode,end);
  return range;
}

function doFind(s,direction = 0,restart = true) {
  const bar = s.wrap.querySelector('[data-rtq-find]');
  if (bar.hidden) return;
  const query = bar.querySelector('[data-rtq-find-input]').value;
  if (!direction || s.findTimer) {
    clearTimeout(s.findTimer);
    s.findTimer = null;
    s.findMatches = query ? textMatches(s.quill.getContents().ops,query,s.findCase) : [];
    if (!direction && restart) s.findIndex = 0;
  }
  const n = s.findMatches.length;
  s.findIndex = n ? (s.findIndex + direction + n)%n : 0;
  bar.querySelector('[data-rtq-find-count]').textContent = n ? `${s.findIndex+1} / ${n}` : '0 / 0';
  bar.querySelectorAll('[data-rtq-replace],[data-rtq-replace-all],[data-rtq-find-prev],[data-rtq-find-next]').forEach(btn=>{btn.disabled=!n;});
  clearHighlights(s);
  s.foundRange = null;
  if (!n) return;
  const q = s.quill, index = s.findMatches[s.findIndex];
  const current = matchRange(q,index,query.length);
  if (!current) return;
  s.foundRange = {index,length:query.length};
  searchOwner = s;
  if (window.CSS?.highlights && window.Highlight) {
    const others = s.findMatches.slice(0,500).filter(i=>i!==index).map(i=>matchRange(q,i,query.length));
    CSS.highlights.set('rtq-match',new Highlight(...others.filter(Boolean)));
    CSS.highlights.set('rtq-current',new Highlight(current));
  } else {
    const input = document.activeElement;
    const pos = input?.selectionStart;
    setRange(s,s.foundRange,true);
    if (bar.contains(input)) { input.focus({preventScroll:true}); input.setSelectionRange?.(pos,pos); }
  }
  const rect = current.getBoundingClientRect();
  const top = bar.getBoundingClientRect().bottom+12;
  if (rect.top < top || rect.bottom > Math.min(innerHeight,q.container.getBoundingClientRect().bottom)-8) {
    current.startContainer.parentElement.scrollIntoView({block:'center',inline:'nearest'});
  }
}

function replaceFound(s,all) {
  // Ne jamais réutiliser les positions d’avant la dernière frappe.
  if (s.findTimer) doFind(s,0,false);
  const bar = s.wrap.querySelector('[data-rtq-find]');
  const query = bar.querySelector('[data-rtq-find-input]').value;
  const value = bar.querySelector('[data-rtq-replace-input]').value;
  if (!query || !s.findMatches.length) return;
  const indexes = all ? s.findMatches : [s.findMatches[s.findIndex]];
  const Delta = window.Quill.import('delta');
  const op = new Delta();
  let end = 0;
  for (const index of indexes) {
    op.retain(index-end).delete(query.length);
    if (value) op.insert(value,s.quill.getContents(index,1).ops[0]?.attributes);
    end = index+query.length;
  }
  s.quill.history.cutoff();
  s.quill.updateContents(op,'user');
  s.quill.history.cutoff();
  doFind(s,0,false);
}

function openImage(s,anchor,existing = null) {
  if (!STATE.isAdmin) return;
  const pop = panel(s,'image');
  const input = pop.querySelector('[data-rtq-image-url]');
  const preview = pop.querySelector('img');
  s.imageRange = existing ? {index:s.quill.getIndex(window.Quill.find(existing)),length:1} : rangeOf(s);
  s.imageOriginal = existing;
  input.value = existing?.getAttribute('src') || '';
  pop.querySelector('[data-rtq-image-alt-input]').value = existing?.alt || '';
  pop.querySelector('[data-rtq-image-apply]').textContent = existing ? 'Appliquer' : 'Insérer';
  preview.hidden = !existing;
  if (existing) preview.src = existing.src;
  else preview.removeAttribute('src');
  showForm(s,'image',anchor);
}

function previewImage(s) {
  const pop = panel(s,'image'), input = pop.querySelector('[data-rtq-image-url]');
  const preview = pop.querySelector('img');
  clearTimeout(s.previewTimer);
  preview.hidden = true;
  pop.querySelector('[role="alert"]').hidden = true;
  preview.removeAttribute('src');
  const url = editorUrl(input.value,true);
  if (!url) return;
  s.previewTimer = setTimeout(()=>{
    if (pop.hidden || editorUrl(input.value,true) !== url) return;
    preview.onload = () => {
      if (!pop.hidden && preview.getAttribute('src')===url) {
        preview.hidden = false;
        position(pop,s.formAnchor,s.wrap);
      }
    };
    preview.onerror = () => {
      if (!pop.hidden && preview.getAttribute('src')===url) {
        const error = pop.querySelector('[role="alert"]');
        error.textContent = 'Image inaccessible. Vérifie le lien.';
        error.hidden = false;
      }
    };
    preview.src = url;
  },300);
}

function applyImage(s) {
  if (!STATE.isAdmin) return;
  const pop = panel(s,'image'), input = pop.querySelector('[data-rtq-image-url]');
  const url = editorUrl(input.value,true);
  const old = s.imageOriginal;
  const unchanged = old && old.getAttribute('src') === input.value;
  const alt = pop.querySelector('[data-rtq-image-alt-input]').value.trim();
  if (unchanged) {
    s.quill.formatText(s.imageRange.index,1,'alt',alt || false,'user');
    closePops(s);
    setRange(s,{index:s.imageRange.index+1});
  } else {
    if (!url) return formError(input,'Utilise une adresse d’image directe ou un lien GitHub valide.');
    if (pop.querySelector('img').hidden) {
      return formError(input,'Attends l’aperçu ou vérifie l’adresse de l’image.');
    }
    const attrs = old ? s.quill.getContents(s.imageRange.index,1).ops[0]?.attributes : {};
    replaceRange(s,s.imageRange,{image:url},{...attrs,alt:alt || undefined});
  }
  s.imageOriginal = null;
}

async function uploadImage(s,file,range = rangeOf(s)) {
  if (!file?.type?.startsWith('image/') || !STATE.isAdmin) return;
  if (!fileUploadEnabled()) {
    openImage(s,caretAnchor(s));
    showNotif('Import de fichiers désactivé : colle le lien de l’image.', 'info');
    return;
  }
  try {
    showNotif('Envoi de l’image…','info');
    const {url} = await uploadCloudinary(file,{folder:'rich-text',tags:['rich-text']});
    if (s.wrap.isConnected) replaceRange(s,range,{image:url});
  } catch (error) {
    showNotif('Envoi impossible : '+error.message,'error');
  }
}

// Le popover natif échappe au découpage des modales et des colonnes sans
// déplacer l’éditeur : les formulaires retrouvent donc toujours leur contenu.
function toggleFocus(s) {
  const { wrap } = s;
  s.lastRange = rangeOf(s);
  closePops(s);
  const on = wrap.classList.toggle('is-focus');
  if (wrap.showPopover) {
    if (on) {
      wrap.setAttribute('popover','manual');
      wrap.showPopover();
    } else {
      if (wrap.matches(':popover-open')) wrap.hidePopover();
      wrap.removeAttribute('popover');
    }
  }
  const button = wrap.querySelector('[data-rtq-action="focus"]');
  button.setAttribute('aria-pressed',String(on));
  button.title = on ? 'Quitter le mode concentration · Échap' : 'Mode concentration · Ctrl+Maj+F';
  button.setAttribute('aria-label',button.title);
  setRange(s,s.lastRange,true);
}

function selectionUi(s, range) {
  const bubble = s.wrap.querySelector('[data-rtq-bubble]');
  if (!range) { bubble.hidden = true; return; }
  s.lastRange = range;
  const format = s.quill.getFormat(range);
  const style = format.callout ? CALLOUTS[format.callout] : format.header === 2 ? 'Titre'
    : format.header === 3 ? 'Sous-titre' : format.blockquote ? 'Citation' : '';
  const label = s.wrap.querySelector('[data-rtq-style-label]');
  label.textContent = style || 'Paragraphe';
  label.dataset.short = format.callout ? 'Encadré' : style || 'Texte';
  label.parentElement.setAttribute('aria-label','Style : '+label.textContent);
  s.wrap.querySelectorAll('.rtq-ink').forEach(mark => { mark.style.background = typeof format.color === 'string' ? format.color : ''; });
  const commands = { ...format, bullet:format.list==='bullet',ordered:format.list==='ordered',
    check:['unchecked','checked'].includes(format.list), link:!!format.link };
  for (const button of s.wrap.querySelectorAll('[data-rtq-command],[data-rtq-action="link"],[data-rtq-code],[data-rtq-script],[data-rtq-size],[data-rtq-align],[data-rtq-line]')) {
    const d = button.dataset;
    const active = d.rtqSize !== undefined ? d.rtqSize === (format['rt-size'] || '')
      : d.rtqAlign !== undefined ? d.rtqAlign === (format.align || '')
      : d.rtqLine ? d.rtqLine === (format.blockquote ? 'blockquote' : String(format.header || 'paragraph'))
      : d.rtqScript ? d.rtqScript===format.script
      : !!commands[d.rtqCommand || d.rtqAction || 'code'];
    button.classList.toggle('is-active',active);
    button.setAttribute('aria-pressed',String(active));
  }
  const align = s.wrap.querySelector('.rtq-toolbar [data-rtq-icon="align"]');
  if (align && align.dataset.value !== (format.align || '')) {
    align.dataset.value = format.align || '';
    applyIcons(align.parentElement);
  }
  if (!range.length || visiblePanel(s) || selectedTableCells(s).length || !s.wrap.querySelector('[data-rtq-find]').hidden
    || document.getSelection()?.isCollapsed) {
    bubble.hidden = true;
    return;
  }
  position(bubble,caretAnchor(s,range),s.wrap);
}
function tableCellFromRange(s) {
  const range = rangeOf(s);
  const [leaf] = s.quill.getLeaf(Math.max(0, range.index));
  const node = leaf?.domNode;
  const found = (node?.nodeType === Node.TEXT_NODE ? node.parentElement : node)?.closest?.('td,th');
  return found && s.quill.root.contains(found) ? found : null;
}

function selectedTableCells(s, table = null) {
  return [...s.quill.root.querySelectorAll('[data-rtq-selected-cell]')]
    .filter(cell => !table || cell.closest('table') === table);
}

function clearTableSelection(s) {
  s.quill.root.querySelectorAll('[data-rtq-selected-cell]').forEach(cell => cell.removeAttribute('data-rtq-selected-cell'));
}

function selectTableRectangle(s, startCell, endCell = startCell) {
  const table = startCell?.closest('table');
  if (!table || endCell?.closest('table') !== table) return [];
  const rowStart = Math.min(startCell.parentElement.rowIndex, endCell.parentElement.rowIndex);
  const rowEnd = Math.max(startCell.parentElement.rowIndex, endCell.parentElement.rowIndex);
  const colStart = Math.min(startCell.cellIndex, endCell.cellIndex);
  const colEnd = Math.max(startCell.cellIndex, endCell.cellIndex);
  clearTableSelection(s);
  const selected = [];
  [...table.rows].forEach((row, rowIndex) => {
    if (rowIndex < rowStart || rowIndex > rowEnd) return;
    [...row.cells].forEach((cell, colIndex) => {
      if (colIndex < colStart || colIndex > colEnd) return;
      cell.setAttribute('data-rtq-selected-cell', 'true');
      selected.push(cell);
    });
  });
  s.activeTableCell = startCell;
  s.quill.root.focus({ preventScroll: true });
  return selected;
}

function selectTableArea(s, mode) {
  const cell = s.activeTableCell || tableCellFromRange(s);
  const table = cell?.closest('table');
  if (!table) return false;
  if (mode === 'row') {
    const row = cell.parentElement;
    selectTableRectangle(s, row.cells[0], row.cells[row.cells.length - 1]);
  } else if (mode === 'column') {
    const lastRow = table.rows[table.rows.length - 1];
    selectTableRectangle(s, table.rows[0].cells[Math.min(cell.cellIndex, table.rows[0].cells.length - 1)], lastRow.cells[Math.min(cell.cellIndex, lastRow.cells.length - 1)]);
  } else {
    const lastRow = table.rows[table.rows.length - 1];
    selectTableRectangle(s, table.rows[0].cells[0], lastRow.cells[lastRow.cells.length - 1]);
  }
  return true;
}

function tableCellRange(s, cell) {
  const Quill = window.Quill;
  const blot = Quill?.find?.(cell);
  if (!blot) return null;
  const index = s.quill.getIndex(blot);
  return { index, length: Math.max(0, blot.length() - 1) };
}

function formatSelectedTableCells(s, name, value) {
  const cells = selectedTableCells(s);
  if (!cells.length) return false;
  const ranges = cells.map(cell => tableCellRange(s, cell)).filter(Boolean);
  if (!ranges.length) return false;
  const next = value === undefined
    ? !ranges.every(range => !!s.quill.getFormat(range)[name])
    : value;
  ranges.forEach(range => s.quill.formatText(range.index, range.length, name, next || false, 'user'));
  cells.forEach(cell => cell.isConnected && cell.setAttribute('data-rtq-selected-cell', 'true'));
  markDirty(s);
  return true;
}

function tableSelectionMatrix(s) {
  const cells = selectedTableCells(s);
  if (!cells.length) return null;
  const table = cells[0].closest('table');
  const sameTable = cells.filter(cell => cell.closest('table') === table);
  const rows = sameTable.map(cell => cell.parentElement.rowIndex);
  const cols = sameTable.map(cell => cell.cellIndex);
  const rowStart = Math.min(...rows), rowEnd = Math.max(...rows);
  const colStart = Math.min(...cols), colEnd = Math.max(...cols);
  const selected = new Set(sameTable);
  return Array.from({ length: rowEnd - rowStart + 1 }, (_, rowOffset) =>
    Array.from({ length: colEnd - colStart + 1 }, (_, colOffset) => {
      const cell = table.rows[rowStart + rowOffset]?.cells[colStart + colOffset];
      return cell && selected.has(cell) ? cell : null;
    }));
}

function copyTableSelection(s, event, cut = false) {
  const matrix = tableSelectionMatrix(s);
  if (!matrix || !event.clipboardData) return false;
  event.preventDefault();
  event.stopImmediatePropagation();
  event.clipboardData.setData('text/plain', matrix.map(row => row.map(cell => cell?.innerText?.trim() || '').join('\t')).join('\n'));
  event.clipboardData.setData('text/html', `<table>${matrix.map(row => `<tr>${row.map(cell => `<td>${cell?.innerHTML || ''}</td>`).join('')}</tr>`).join('')}</table>`);
  if (cut) {
    matrix.flat().filter(Boolean)
      .map(cell => tableCellRange(s, cell)).filter(Boolean)
      .sort((a, b) => b.index - a.index)
      .forEach(range => s.quill.deleteText(range.index, range.length, 'user'));
    markDirty(s);
  }
  return true;
}

function clipboardTableMatrix(event) {
  const html = event.clipboardData?.getData('text/html') || '';
  if (html && /<table[\s>]/i.test(html)) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const table = doc.querySelector('table');
    const rows = table ? [...table.rows].map(row => [...row.cells].map(cell => cell.innerHTML)) : [];
    if (rows.length) return rows;
  }
  const text = event.clipboardData?.getData('text/plain') || '';
  if (!/[\t\r\n]/.test(text)) return null;
  return text.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map(row => row.split('\t').map(value => `<p>${_esc(value) || '<br>'}</p>`));
}

function ensureTableSpace(s, table, rowCount, colCount) {
  const module = s.quill.getModule('table');
  if (!module) return table;
  while (table.rows.length < rowCount) {
    const previous = table.rows.length;
    const lastCell = table.rows[table.rows.length - 1]?.cells[0];
    const range = tableCellRange(s, lastCell);
    if (!range || !module.insertRowBelow) break;
    s.quill.setSelection(range.index, 0, 'silent');
    module.insertRowBelow();
    if (previous >= table.rows.length) break;
  }
  while (Math.max(...[...table.rows].map(row => row.cells.length)) < colCount) {
    const firstRow = table.rows[0];
    const lastCell = firstRow?.cells[firstRow.cells.length - 1];
    const range = tableCellRange(s, lastCell);
    if (!range || !module.insertColumnRight) break;
    const previous = firstRow.cells.length;
    s.quill.setSelection(range.index, 0, 'silent');
    module.insertColumnRight();
    if (previous >= firstRow.cells.length) break;
  }
  return table;
}

function tableCellText(html) {
  const doc = new DOMParser().parseFromString(sanitizeRichTextHtml(html || ''), 'text/html');
  doc.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
  return (doc.body.textContent || '').replace(/\s*\n\s*/g, ' ').trim();
}

function pasteTableMatrix(s, event) {
  const matrix = clipboardTableMatrix(event);
  const active = event.target?.closest?.('td,th') || tableCellFromRange(s);
  const table = active?.closest('table');
  if (!matrix || !table || !matrix.length) return false;
  event.preventDefault();
  event.stopImmediatePropagation();
  const startRow = active.parentElement.rowIndex;
  const startCol = active.cellIndex;
  ensureTableSpace(s, table, startRow + matrix.length, startCol + Math.max(...matrix.map(row => row.length)));
  const replacements = [];
  matrix.forEach((row, rowOffset) => row.forEach((html, colOffset) => {
    const cell = table.rows[startRow + rowOffset]?.cells[startCol + colOffset];
    const range = cell && tableCellRange(s, cell);
    if (range) replacements.push({ ...range, text: tableCellText(html) });
  }));
  replacements.sort((a, b) => b.index - a.index).forEach(({ index, length, text }) => {
    if (length) s.quill.deleteText(index, length, 'user');
    if (text) s.quill.insertText(index, text, 'user');
  });
  const endRow = table.rows[Math.min(table.rows.length - 1, startRow + matrix.length - 1)];
  const endCell = endRow?.cells[Math.min(endRow.cells.length - 1, startCol + Math.max(...matrix.map(row => row.length)) - 1)];
  if (endCell) selectTableRectangle(s, table.rows[startRow].cells[startCol], endCell);
  markDirty(s);
  return true;
}

function updateContext(s,target) {
  const tools = s.wrap.querySelector('[data-rtq-table-tools]');
  const imageTools = s.wrap.querySelector('[data-rtq-image-tools]');
  const linkTools = s.wrap.querySelector('[data-rtq-link-tools]');
  const image = target?.closest?.('img');
  const link = target?.closest?.('a[href]');
  const cell = target?.closest?.('td,th');
  tools.hidden = imageTools.hidden = linkTools.hidden = true;
  s.activeTableCell = cell;
  s.activeImage = image;
  if (image) {
    for (const btn of imageTools.querySelectorAll('[data-rtq-image-size],[data-rtq-image-align]')) {
      const size = btn.dataset.rtqImageSize;
      btn.classList.toggle('is-active',size ? image.classList.contains('rt-img-'+size)
        : image.dataset.align===btn.dataset.rtqImageAlign);
    }
    const rect = image.getBoundingClientRect();
    position(imageTools,{...rect.toJSON(),bottom:Math.min(rect.bottom,rect.top+16)},s.wrap);
  } else if (link && !rangeOf(s).length) {
    const blot = window.Quill.find(link);
    if (!blot) return;
    // Au bord du lien, Quill renvoie parfois le format du caractère avant lui.
    const index = s.quill.getIndex(blot);
    s.linkRange = linkSelection(s.quill,{index:index+1,length:0});
    if (!s.linkRange.length) s.linkRange = {index,length:blot.length()};
    const open = linkTools.querySelector('a');
    const url = editorUrl(link.getAttribute('href'));
    open.hidden = !url;
    if (url) open.href = open.title = url;
    else open.removeAttribute('href');
    position(linkTools,link,s.wrap);
  } else if (cell) {
    tools.querySelector('[data-rtq-toggle-head]').setAttribute('aria-pressed',String(cell.closest('table').classList.contains('rt-table--header')));
    tools.classList.remove('is-expanded');
    position(tools,cell,s.wrap);
  }
}

function handleAction(s,action,anchor) {
  const q = s.quill;
  const r = rangeOf(s);
  s.lastRange = r;
  const rect = anchor?.getBoundingClientRect?.() || anchor || caretAnchor(s);
  if (action === 'link') return openLink(s,rect);
  if (action === 'image') return openImage(s,rect);
  if (action === 'dice') return openDice(s,rect);
  if (action === 'mention') return showMention(s,null,rect);
  if (action === 'find') return openFind(s);
  if (action === 'focus') return toggleFocus(s);
  closePops(s);
  if (action === 'undo' || action === 'redo') {
    q.history[action]();
    syncHistory(s);
    q.focus({preventScroll:true});
  }
  if (action === 'clean') {
    setRange(s,r);
    // removeFormat retire également les embeds. Ne jamais perdre les jets,
    // les mentions, les images ou la structure d’un tableau à cette occasion.
    const empty = {bold:false,italic:false,underline:false,strike:false,background:false,
      color:false,code:false,script:false,'rt-size':false,font:false,size:false};
    const cells = selectedTableCells(s);
    if (cells.length) cells.forEach(cell=>{
      const range = tableCellRange(s,cell);
      if (range?.length) q.formatText(range.index,range.length,empty,'user');
    });
    else if (r.length) q.formatText(r.index,r.length,empty,'user');
    else Object.keys(empty).forEach(key=>q.format(key,false,'user'));
    selectionUi(s,r);
  }
}

function insertTable(s,btn) {
  const q = s.quill, r = rangeOf(s);
  if (tableCellFromRange(s)) return showNotif('Place le curseur hors du tableau.', 'info');
  const [rows,cols] = btn.dataset.rtqTableSize.split('x').map(Number);
  const withHeader = s.wrap.querySelector('[data-rtq-table-head]').checked;
  const mod = q.getModule('table');
  if (!mod?.insertTable) return showNotif('Tableaux indisponibles dans cet éditeur','info');
  const previous = new Set(q.root.querySelectorAll('table'));
  closePops(s);
  setRange(s,r);
  q.history.cutoff();
  mod.insertTable(rows,cols);
  q.history.cutoff();
  const created = [...q.root.querySelectorAll('table')].find(t=>!previous.has(t));
  if (withHeader) created?.classList.add('rt-table--header');
  const first = created?.rows[0]?.cells[0];
  const range = first && tableCellRange(s,first);
  if (range) setRange(s,{index:range.index},true);
  markDirty(s);
}

function bindUi(s) {
  const { wrap, quill:q } = s;
  const stopTableDrag = () => {
    wrap.classList.remove('is-table-selecting');
    s.tableDrag = null;
  };
  wrap.addEventListener('mousedown', e => {
    if (e.target.closest('.rtq-toolbar,.rtq-pop,.rtq-bubble,.rtq-context,.rtq-footer,.rtq-find') && !e.target.closest('input,label')) {
      e.preventDefault();
      s.lastRange = q.getSelection() || s.lastRange;
    }
  });
  wrap.addEventListener('click', e => {
    const t = e.target, button = t.closest('button');
    if (!button) {
      const dice = t.closest('.rt-dice');
      if (dice) {
        return openDice(s,dice,dice);
      }
      if (t.closest('.ql-editor')) {
        if (t.closest('a')) e.preventDefault();
        if (!t.closest('td,th')) clearTableSelection(s);
        closePops(s);
        updateContext(s,t);
        const range = q.getSelection();
        if (range?.length && !t.closest('td,th,img')) selectionUi(s,range);
      }
      return;
    }
    const d = button.dataset;
    if ('rtqDiceRoll' in d) return insertDice(s,true);
    if (d.rtqMenu) return openMenu(s,d.rtqMenu,button);
    if (d.rtqAction) return handleAction(s,d.rtqAction,button);
    if (d.rtqCommand) {
      const k = d.rtqCommand;
      if (LISTS.some(([id])=>id===k)) return lineFormat(s,'list',k);
      return formatInline(s,k);
    }
    if (d.rtqLine) return lineFormat(s,'style',d.rtqLine);
    if ('rtqJump' in d) {
      const node = s.outline?.[d.rtqJump];
      if (!node?.isConnected) return;
      closePops(s);
      setRange(s,{index:q.getIndex(window.Quill.find(node))});
      node.scrollIntoView({block:'center',inline:'nearest'});
      return;
    }
    if ('rtqColor' in d) return formatInline(s,'color',d.rtqColor);
    if ('rtqBackground' in d) return formatInline(s,'background',d.rtqBackground);
    if ('rtqSize' in d) return formatInline(s,'rt-size',d.rtqSize);
    if (d.rtqScript) return formatInline(s,'script',d.rtqScript);
    if ('rtqCode' in d) return formatInline(s,'code',true);
    if ('rtqAlign' in d) return lineFormat(s,'align',d.rtqAlign);
    if (d.rtqIndent) return lineFormat(s,'indent',d.rtqIndent);
    if (d.rtqInsert) return runInsert(s,d.rtqInsert,wrap.querySelector('.rtq-insert').getBoundingClientRect());
    if ('rtqSlashIndex' in d) return runSlash(s,Number(d.rtqSlashIndex));
    if ('rtqMentionKind' in d) {
      s.mentionKind = d.rtqMentionKind;
      loadMentionKind(s.mentionKind);
      renderMention(s);
      return;
    }
    if ('rtqMentionIndex' in d) return insertMention(s,Number(d.rtqMentionIndex));
    if ('rtqLinkEdit' in d) return openLink(s,caretAnchor(s),s.linkRange);
    if ('rtqLinkApply' in d) return applyLink(s);
    if ('rtqLinkRemove' in d) return applyLink(s,true);
    if ('rtqDiceApply' in d) return insertDice(s);
    if ('rtqFaces' in d) {
      const input = wrap.querySelector('[data-rtq-dice-input]');
      const current = diceFormula(input.value);
      input.value = current ? current.replace(/d\d+/,'d'+d.rtqFaces) : '1d'+d.rtqFaces;
      input.closest('.rtq-pop').querySelector('[role=alert]').hidden = true;
      input.focus({preventScroll:true});
      return;
    }
    if ('rtqFindPrev' in d) return doFind(s,-1);
    if ('rtqFindNext' in d) return doFind(s,1);
    if ('rtqFindCase' in d) {
      s.findCase = !s.findCase;
      button.setAttribute('aria-pressed',String(s.findCase));
      return doFind(s);
    }
    if ('rtqReplaceAll' in d) return replaceFound(s,true);
    if ('rtqReplace' in d) return replaceFound(s,false);
    if ('rtqFindClose' in d) return closeFind(s);
    if (d.rtqTableSize) return insertTable(s,button);
    if ('rtqTableExpand' in d) {
      const tools = button.closest('.rtq-context');
      const expanded = tools.classList.toggle('is-expanded');
      button.setAttribute('aria-expanded',String(expanded));
      position(tools,s.activeTableCell,wrap);
      return;
    }
    if (d.rtqTableSelect) { selectTableArea(s,d.rtqTableSelect); return; }
    if ('rtqToggleHead' in d) {
      const table = s.activeTableCell?.closest('table');
      if (!table) return;
      button.setAttribute('aria-pressed',String(table.classList.toggle('rt-table--header')));
      markDirty(s);
      s.edited();
      return;
    }
    if (d.rtqTableOp) {
      const range = s.activeTableCell && tableCellRange(s,s.activeTableCell);
      if (!range) return;
      clearTableSelection(s);
      setRange(s,{index:range.index});
      const before = q.root.innerHTML;
      q.getModule('table')?.[d.rtqTableOp]?.();
      if (before !== q.root.innerHTML) markDirty(s);
      updateContext(s,s.activeTableCell?.isConnected ? s.activeTableCell : tableCellFromRange(s));
      return;
    }
    if ('rtqUpload' in d) return wrap.querySelector('[data-rtq-file]').click();
    if ('rtqImageApply' in d) return applyImage(s);
    if (s.activeImage?.isConnected) {
      const img = s.activeImage;
      const index = q.getIndex(window.Quill.find(img));
      if (d.rtqImageSize || d.rtqImageAlign) {
        q.formatText(index,1,d.rtqImageSize ? 'image-size' : 'image-align',d.rtqImageSize || d.rtqImageAlign,'user');
        updateContext(s,img);
      }
      if ('rtqImageAlt' in d) openImage(s,button,img);
      if ('rtqImageDelete' in d) { replaceRange(s,{index,length:1},''); updateContext(s); }
    }
  });
  wrap.querySelector('[data-rtq-file]').addEventListener('change',e=>{
    if (e.target.files?.[0]) uploadImage(s,e.target.files[0],s.imageRange);
    e.target.value = '';
  });
  wrap.querySelector('[data-rtq-image-url]')?.addEventListener('input',()=>previewImage(s));
  wrap.querySelector('[data-rtq-mention-input]').addEventListener('input',e=>{
    s.mentionQuery = e.target.value;
    renderMention(s);
  });
  wrap.querySelector('[data-rtq-find-input]').addEventListener('input',()=>doFind(s));
  const tablePanel = panel(s,'table');
  function tablePreview(e) {
    const cell = e.target.closest('[data-rtq-table-size]');
    if (!cell) return;
    const [rows,cols] = cell.dataset.rtqTableSize.split('x').map(Number);
    tablePanel.querySelectorAll('[data-rtq-table-size]').forEach(x=>{
      const [r,c] = x.dataset.rtqTableSize.split('x').map(Number);
      x.classList.toggle('is-hover',r <= rows && c <= cols);
    });
    tablePanel.querySelector('.rtq-table-caption').textContent = `${cols} col. × ${rows} lignes`;
  }
  tablePanel.addEventListener('pointerover',tablePreview);
  tablePanel.addEventListener('focusin',tablePreview);
  q.root.addEventListener('pointerdown', e => {
    const cell = e.target.closest('td,th');
    if (!cell) return;
    if (e.shiftKey && s.activeTableCell?.closest('table') === cell.closest('table')) {
      e.preventDefault();
      selectTableRectangle(s, s.activeTableCell, cell);
      updateContext(s, cell);
      return;
    }
    if (!cell.hasAttribute('data-rtq-selected-cell')) clearTableSelection(s);
    s.activeTableCell = cell;
  });
  q.root.addEventListener('mousedown', e => {
    const cell = e.target.closest('td,th');
    if (!cell || e.button !== 0 || e.shiftKey) return;
    s.tableDrag = { startCell: cell, lastCell: cell, active: false };
    window.addEventListener('mouseup', stopTableDrag, { once: true });
  });
  q.root.addEventListener('mousemove', e => {
    const drag = s.tableDrag;
    if (!drag || !(e.buttons & 1)) return;
    const cell = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('td,th');
    if (!cell || cell === drag.lastCell || cell.closest('table') !== drag.startCell.closest('table')) return;
    e.preventDefault();
    drag.active = true;
    drag.lastCell = cell;
    wrap.classList.add('is-table-selecting');
    document.getSelection()?.removeAllRanges();
    selectTableRectangle(s, drag.startCell, cell);
    updateContext(s, cell);
  });
  q.root.addEventListener('mouseleave', e => { if (!e.buttons) stopTableDrag(); });
  q.root.addEventListener('copy', e => copyTableSelection(s, e), true);
  q.root.addEventListener('cut', e => copyTableSelection(s, e, true), true);
  q.root.addEventListener('paste', e => pasteTableMatrix(s, e), true);
  q.root.addEventListener('keydown', e => {
    const cells = selectedTableCells(s);
    if (!cells.length || !['Backspace', 'Delete'].includes(e.key)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    cells.forEach(cell => { cell.innerHTML = '<p><br></p>'; cell.setAttribute('data-rtq-selected-cell', 'true'); });
    q.update('user'); markDirty(s);
  }, true);
}

function linePrefix(s) {
  const q = s.quill, range = q.getSelection();
  if (!range || range.length) return null;
  const [line,offset] = q.getLine(range.index);
  if (!line) return null;
  const start = range.index-offset;
  const length = Math.min(64,offset);
  const text = documentText(q.getContents(range.index-length,length).ops);
  return {range,start,text:offset > length ? '\uFFFC'+text : text};
}

function completeInput(s) {
  const prefix = linePrefix(s);
  const trigger = prefix && editorTrigger(prefix.text);
  if (trigger?.type === 'dice') {
    replaceRange(s,{index:prefix.range.index-trigger.length,length:trigger.length},{dice:diceFormula(trigger.query)});
  } else if (trigger?.type === 'slash') showSlash(s,trigger);
  else if (trigger?.type === 'mention') showMention(s,trigger);
  else if (s.mentionRange || s.slashRange) closePops(s);
}

function bindKeys(s) {
  const {quill:q, wrap} = s;
  wrap.addEventListener('keydown', e => {
    if (e.isComposing || e.key === 'Process') return;
    const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
    const key = e.key.toLowerCase();
    const pop = visiblePanel(s);
    const fromEditor = q.root.contains(e.target);
    const stop = () => { e.preventDefault(); e.stopPropagation(); };
    if (key === 'escape') {
      if (pop || wrap.querySelector('.rtq-context:not([hidden]),.rtq-bubble:not([hidden])')) {
        stop(); closePops(s); setRange(s,s.lastRange);
      } else if (!wrap.querySelector('[data-rtq-find]').hidden) { stop(); closeFind(s); }
      else if (wrap.classList.contains('is-focus')) { stop(); toggleFocus(s); }
      return;
    }
    if (mod && key === 'f') { stop(); return e.shiftKey ? toggleFocus(s) : openFind(s); }
    if (mod && key === 'k') { stop(); return openLink(s,caretAnchor(s)); }
    if (mod && key === '/') { stop(); return openMenu(s,'keys',wrap.querySelector('.rtq-toolbar')); }
    if (pop && ['mention','slash'].includes(pop.dataset.rtqPop)
        && ['ArrowDown','ArrowUp','Tab','Enter'].includes(e.key)
        && !e.shiftKey && !e.target.closest('button') && pop.querySelector('button.is-selected')) {
      stop();
      return moveSuggestion(pop,e.key);
    }
    if (e.target.closest('input')) {
      if (key !== 'enter') return;
      stop();
      if (e.target.matches('[data-rtq-link-input],[data-rtq-link-label]')) return applyLink(s);
      if (e.target.matches('[data-rtq-dice-input]')) return insertDice(s);
      if (e.target.matches('[data-rtq-image-url],[data-rtq-image-alt-input]')) return applyImage(s);
      if (e.target.matches('[data-rtq-find-input]')) return doFind(s,e.shiftKey ? -1 : 1);
      if (e.target.matches('[data-rtq-replace-input]')) return replaceFound(s,false);
      return;
    }
    if (pop && e.target.closest('button') && ['arrowdown','arrowup','arrowright','arrowleft'].includes(key)) {
      stop();
      const items = [...pop.querySelectorAll('button:not(:disabled)')].filter(b=>b.offsetWidth);
      const vertical = key === 'arrowup' || key === 'arrowdown';
      const step = vertical && pop.dataset.rtqPop === 'table' ? 8 : 1;
      const offset = key === 'arrowup' || key === 'arrowleft' ? -step : step;
      items[(items.indexOf(e.target)+offset+items.length)%items.length]?.focus();
      return;
    }
    if (!fromEditor) return;
    if (mod && e.shiftKey && key === 'x') { stop(); return formatInline(s,'strike'); }
    if ((e.ctrlKey || e.metaKey) && e.altKey && ['Digit0','Digit1','Digit2'].includes(e.code) && !e.getModifierState('AltGraph')) {
      stop();
      return lineFormat(s,'style',BLOCKS[Number(e.code.at(-1))][0]);
    }
    if (mod && e.shiftKey && ['Digit7','Digit8','Digit9'].includes(e.code)) {
      stop();
      return lineFormat(s,'list',{Digit7:'ordered',Digit8:'bullet',Digit9:'check'}[e.code]);
    }
    if (key === 'enter' && pop && s.mentionRange) closePops(s);
    if (!['enter',' '].includes(key) || tableCellFromRange(s)) return;
    const p = linePrefix(s);
    if (!p) return;
    const shortcuts = new Map([['#','2'],['##','3'],['-','bullet'],['1.','ordered'],['[]','check'],['[ ]','check'],['>','blockquote']]);
    const action = key === ' ' ? shortcuts.get(p.text) : p.text === '---' ? 'divider' : null;
    if (action) {
      stop();
      q.history.cutoff();
      q.deleteText(p.start,p.text.length,'user');
      setRange(s,{index:p.start});
      runInsert(s,action);
      q.history.cutoff();
    }
  },true);
  // Attendre que Quill ait reporté le déplacement du curseur, y compris
  // au clavier tactile, sans dépendre d’un keyup d’ordinateur.
  const suggest = () => {
    cancelAnimationFrame(s.suggestFrame);
    s.suggestFrame = requestAnimationFrame(()=>{
      if (s.wrap.isConnected && q.hasFocus() && !s.composing) completeInput(s);
    });
  };
  q.root.addEventListener('compositionstart',()=>{s.composing=true;});
  q.root.addEventListener('compositionend',()=>{s.composing=false; suggest();});
  q.root.addEventListener('input',e=>{ if (!e.isComposing && !s.composing) suggest(); });
  q.root.addEventListener('paste', e => {
    const raw = e.clipboardData?.getData('text/plain')?.trim();
    const r = q.getSelection();
    if (r?.length && /^https?:\/\/\S+$/i.test(raw || '') && editorUrl(raw)) {
      e.preventDefault(); e.stopImmediatePropagation();
      q.formatText(r.index,r.length,'link',raw,'user');
      setRange(s,{index:r.index+r.length});
    }
  },true);
}

function syncSelection(s,range) {
  if (!range) return selectionUi(s,null);
  if (s.mentionRange || s.slashRange) {
    const r = s.mentionRange || s.slashRange;
    if (range.index !== r.index+r.length || range.length) closePops(s);
  }
  selectionUi(s,range);
}

export async function bindQuillEditors(root = document, { onUserEdit } = {}) {
  const editors = [...(root.querySelectorAll?.('.rtq[data-rtq-id]:not(.rtq-bound):not(.ql-container)') || [])];
  if (!editors.length) return;
  await loadQuill();
  const Quill = window.Quill;
  registerFormats(Quill);
  for (const [id,q] of _instances) {
    if (q.root.isConnected) continue;
    clearHighlights(_states.get(q));
    _instances.delete(id);
  }
  for (const el of editors) {
    if (el.matches('.rtq-bound,.ql-container')) continue;
    const wrap = el.closest('.rtq-wrap'), id = el.dataset.rtqId;
    applyIcons(wrap);
    const headers = [...el.querySelectorAll('table')].map(table => table.classList.contains('rt-table--header'));
    const q = new Quill(el, {
      theme:'snow', placeholder:el.dataset.rtqPlaceholder || '',
      modules:{
        toolbar:false, history:{delay:700,maxStack:150,userOnly:true}, table:true,
        uploader:{mimetypes:['image/png','image/jpeg','image/gif','image/webp']},
      },
    });
    el.classList.add('rtq-bound');
    q.root.setAttribute('role','textbox');
    q.root.setAttribute('aria-multiline','true');
    q.root.setAttribute('aria-label',el.dataset.rtqPlaceholder || 'Texte enrichi');
    q.root.querySelectorAll('table').forEach((table,i)=>table.classList.toggle('rt-table--header',!!headers[i]));
    const s = {
      id, quill:q, wrap, lastRange:{index:0,length:0}, findIndex:0, findMatches:[],
      edited() {
        try { onUserEdit?.(id,q); } catch (e) { console.error('[quill] onUserEdit',e); }
      },
    };
    _instances.set(id,q);
    _states.set(q,s);
    const uploader = q.getModule('uploader');
    if (uploader) uploader.upload = (r,files) => {
      if (STATE.isAdmin) [...files].forEach(file => uploadImage(s,file,r));
    };
    q.on('selection-change', r => syncSelection(s,r));
    q.on('text-change', (_delta,_old,source) => {
      if (source !== 'user') return;
      markDirty(s);
      s.edited();
      if (!wrap.querySelector('[data-rtq-find]').hidden) {
        clearTimeout(s.findTimer);
        s.findTimer = setTimeout(()=> {
          if (wrap.isConnected && !wrap.querySelector('[data-rtq-find]').hidden) doFind(s,0,false);
        },120);
      }
    });
    bindUi(s);
    bindKeys(s);
    updateCount(s);
    selectionUi(s,s.lastRange);
  }
  ensureGuard();
}

export function markQuillSaved(id) {
  const wrap = _instances.get(id)?.root?.closest('.rtq-wrap');
  if (!wrap) return;
  wrap.removeAttribute('data-quill-dirty');
  const status = wrap.querySelector('[data-rtq-status]');
  if (status) status.textContent = 'Enregistré';
}

function ensureGuard() {
  if (_guardBound || typeof window === 'undefined') return;
  _guardBound = true;
  window.addEventListener('beforeunload', e => {
    if (!document.querySelector('[data-quill-dirty="true"]')) return;
    e.preventDefault();
    e.returnValue = '';
  });
  const outside = e => {
    for (const q of _instances.values()) {
      const s = _states.get(q);
      if (!s?.wrap.isConnected || s.wrap.contains(e.target)) continue;
      if (visiblePanel(s) || s.wrap.querySelector('.rtq-context:not([hidden]),.rtq-bubble:not([hidden])')) closePops(s);
      clearTableSelection(s);
    }
  };
  document.addEventListener('pointerdown',outside,true);
  document.addEventListener('focusin',outside,true);
}

function normalizeHtml(html) {
  try {
    const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html'), root = doc.body.firstChild;
    root.querySelectorAll('[data-rtq-selected-cell]').forEach(cell => cell.removeAttribute('data-rtq-selected-cell'));
    root.querySelectorAll('table.rt-table--header').forEach(table => {
      const body = table.querySelector('tbody');
      const firstRow = body?.querySelector(':scope > tr');
      if (!firstRow) return;
      const head = doc.createElement('thead');
      [...firstRow.children].forEach(cell => {
        const th = doc.createElement('th');
        th.innerHTML = cell.innerHTML;
        [...cell.attributes].forEach(attr => th.setAttribute(attr.name, attr.value));
        cell.replaceWith(th);
      });
      head.appendChild(firstRow);
      table.insertBefore(head, body);
      table.classList.remove('rt-table--header');
    });
    root.querySelectorAll('.ql-ui').forEach(node => node.remove());
    // Quill réunit les puces, numéros et tâches dans un seul <ol>.
    // Regrouper uniquement les éléments consécutifs du même type.
    root.querySelectorAll('ol').forEach(list => {
      let last, part;
      for (const item of [...list.children]) {
        const value = item.dataset.list;
        const type = ['checked','unchecked'].includes(value) ? 'check' : value || 'ordered';
        if (type !== last) {
          part = doc.createElement(type === 'ordered' ? 'ol' : 'ul');
          if (type === 'check') part.className = 'rt-check';
          list.before(part);
          last = type;
        }
        if (type === 'check') item.dataset.checked = String(value === 'checked');
        item.removeAttribute('data-list');
        part.appendChild(item);
      }
      list.remove();
    });
    root.querySelectorAll('[class]').forEach(node => { [...node.classList].forEach(cls => { if (cls.startsWith('ql-align-')) { node.style.textAlign = cls.slice(9); node.classList.remove(cls); } else if (cls.startsWith('ql-indent-')) { node.style.marginLeft = `${Number(cls.slice(10)) * 1.5}rem`; node.classList.remove(cls); } else if (cls.startsWith('ql-')) node.classList.remove(cls); }); if (!node.className) node.removeAttribute('class'); });
    return root.innerHTML;
  } catch { return html; }
}
export function getQuillHtml(id) {
  const q = _instances.get(id);
  if (!q) return '';
  const html = q.root.innerHTML;
  if (['<p><br></p>', '<p></p>', '<br>'].includes(html)) return '';
  return sanitizeRichTextHtml(normalizeHtml(html));
}
