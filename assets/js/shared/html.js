// ══════════════════════════════════════════════════════════════════════════════
// SHARED / HTML.JS — Utilitaires HTML & chaînes communs
// Importer depuis n'importe quel feature :
//   import { _esc, _nl2br, _norm, _toRoman, modStr } from '../shared/html.js';
// ══════════════════════════════════════════════════════════════════════════════

/**
 * Échappe les caractères spéciaux HTML.
 * Utilisé pour insérer des valeurs dans du HTML généré dynamiquement.
 * null/undefined → '' (jamais le texte « null »).
 */
export function _esc(v = '') {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Échappe + convertit les sauts de ligne en <br>.
 */
export function _nl2br(v = '') {
  return _esc(v).replace(/\n/g, '<br>');
}

/**
 * Icône « visibilité joueurs » : œil (visible) / œil barré (masqué).
 * SVG monochrome héritant `currentColor` — remplace l'ancien émoji 🙈.
 * Dimensionnée via la classe globale `.eye-ico` (base.css).
 */
export function eyeIcon(off = false) {
  const p = off
    ? '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20C5 20 1 12 1 12a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/>'
    : '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>';
  return `<svg class="eye-ico" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
}

/**
 * Minuscules sans accents (« Épée » → « epee »). Ne touche ni aux espaces ni à
 * la ponctuation : base des clés de comparaison, à compléter par l'appelant
 * (`.trim()`, `.replace(/\s+/g, ' ')`…). null/undefined → ''.
 */
export function foldText(v = '') {
  return String(v ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/**
 * Identifiant ASCII : « Épée longue » → « epee-longue » (séparateur au choix).
 * Peut renvoyer '' (aucun caractère utilisable) : l'appelant fournit le repli.
 */
export function slugify(v = '', sep = '-') {
  let out = foldText(v).replace(/[^a-z0-9]+/g, sep);
  if (out.startsWith(sep)) out = out.slice(sep.length);
  if (out.endsWith(sep)) out = out.slice(0, -sep.length);
  return out;
}

/**
 * Normalise une chaîne pour la recherche : minuscules, sans accents.
 */
export function _norm(v = '') {
  return foldText(String(v || '').trim().toLowerCase().replace(/œ/g, 'oe').replace(/æ/g, 'ae'));
}

function _normLoose(v = '') {
  return _norm(v).replace(/([aeiouy])\1+/g, '$1');
}

/**
 * Recherche insensible à la casse, aux accents, aux ligatures et aux doubles voyelles.
 */
export function _searchIncludes(text = '', query = '') {
  const q = _norm(query);
  if (!q) return true;
  const hay = _norm(text);
  if (hay.includes(q)) return true;
  return _normLoose(hay).includes(_normLoose(q));
}

/**
 * Tronque une chaîne à n caractères avec ellipse.
 */
export function _trunc(v = '', n = 280) {
  const s = String(v || '').replace(/\s+/g, ' ').trim();
  return s.length <= n ? s : s.slice(0, n).trimEnd() + '…';
}

/**
 * Taille en octets UTF-8 d'une chaîne (ce que Firestore compte, pas `length`).
 */
export function utf8Length(v = '') {
  return new TextEncoder().encode(String(v ?? '')).length;
}

/**
 * « 1 sort », « 3 sorts », « 0 modification » (règle française : pluriel au-delà de 1).
 * Le pluriel irrégulier se passe en 3ᵉ argument : plural(n, 'émote ajoutée', 'émotes ajoutées').
 */
export function plural(count, singular, pluralForm = `${singular}s`) {
  return `${count} ${count > 1 ? pluralForm : singular}`;
}

/**
 * Convertit un nombre entier en chiffres romains.
 */
export function _toRoman(n) {
  const vals = [1000,900,500,400,100,90,50,40,10,9,5,4,1];
  const syms = ['M','CM','D','CD','C','XC','L','XL','X','IX','V','IV','I'];
  let r = '';
  for (let i = 0; i < vals.length; i++) {
    while (n >= vals[i]) { r += syms[i]; n -= vals[i]; }
  }
  return r;
}

/**
 * Formate un modificateur de stat avec signe (+3, -1, +0).
 */
export function modStr(v) {
  return v >= 0 ? '+' + v : String(v);
}

/**
 * Retourne les initiales d'un nom (2 lettres max).
 */
export function _initials(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean);
  return parts.length ? parts.slice(0, 2).map(w => w[0]?.toUpperCase() || '').join('') : '?';
}

/**
 * Loader inline réutilisable (emblème + spinner + label).
 * Utilise les classes `.app-splash--inline` partagées avec #boot-splash.
 */
/**
 * Header standard d'une page (titre + sous-titre optionnel).
 * @param {string} title   - Texte du titre, emoji inclus (non échappé, supposé sûr).
 * @param {string} subtitle - Sous-titre optionnel.
 */
export function pageHeaderHtml(title, subtitle = '') {
  return `<div class="page-header"><div class="page-title"><span class="page-title-accent">${title}</span></div>${subtitle ? `<div class="page-subtitle">${subtitle}</div>` : ''}</div>`;
}

export function appSplashHtml(label = 'Chargement…') {
  return `
    <div class="app-splash app-splash--inline">
      <div class="app-splash-inner">
        <span class="app-splash-sigil" aria-hidden="true"><img class="brand-logo" src="./assets/img/grimorium-logo.png" alt=""></span>
        <div class="app-splash-spinner"></div>
        ${label ? `<div class="app-splash-label">${_esc(label)}</div>` : ''}
      </div>
    </div>`;
}

// Loader INLINE léger (spinner + libellé) pour un panneau / une liste / une section —
// à distinguer de `appSplashHtml` (chargement PLEINE PAGE avec logo). `compact` réduit
// l'espacement pour les petits conteneurs (dropdowns, mini-panneaux).
export function loadingHtml(label = 'Chargement…', { compact = false } = {}) {
  return `<div class="loading-inline${compact ? ' loading-inline--compact' : ''}" role="status" aria-live="polite">
    <span class="loading-inline-spinner" aria-hidden="true"></span>
    ${label ? `<span class="loading-inline-label">${_esc(label)}</span>` : ''}
  </div>`;
}

// Skeleton de liste (barres scintillantes) — placeholder pendant le chargement d'une
// liste, plus soigné qu'un simple texte. `count` = nombre de lignes.
export function skeletonHtml(count = 3) {
  const rows = Array.from({ length: Math.max(1, count) }, () => '<div class="skeleton-row"></div>').join('');
  return `<div class="skeleton-list" aria-hidden="true">${rows}</div>`;
}

/**
 * Normalise une URL d'image collée par l'utilisateur :
 *  - convertit une URL « page web » GitHub (github.com/<owner>/<repo>/tree|blob/
 *    <branche>/<chemin>) en URL d'image directe servie par GitHub Pages
 *    (https://<owner>.github.io/<repo>/<chemin>, même domaine que l'app) ;
 *  - encode les espaces / accents du chemin (sans casser protocole + host).
 * Renvoie l'URL inchangée (juste ré-encodée) si ce n'est pas une URL GitHub.
 */
export function normalizeImageUrl(url) {
  if (!url) return url;
  let u = String(url).trim();
  // Image intégrée (base64) ou locale : rien à normaliser. La passer dans URL()
  // puis décoder/ré-encoder ses ~200 Ko à chaque rendu coûtait des centaines de ms
  // (tray VTT redessiné à chaque déplacement de token).
  if (/^(data|blob):/i.test(u)) return u;
  const m = u.match(/^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:tree|blob|upload)\/[^/]+\/(.+)$/i);
  if (m) {
    const [, owner, repo, path] = m;
    u = `https://${owner.toLowerCase()}.github.io/${repo}/${path}`;
  }
  try {
    const parsed = new URL(u);
    parsed.pathname = parsed.pathname.split('/')
      .map(seg => { try { return encodeURIComponent(decodeURIComponent(seg)); } catch { return encodeURIComponent(seg); } })
      .join('/');
    return parsed.toString();
  } catch {
    return u.replace(/ /g, '%20');
  }
}
