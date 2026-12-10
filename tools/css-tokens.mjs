#!/usr/bin/env node
// ══════════════════════════════════════════════════════════════════════════════
// ADOPTION DES TOKENS DU DESIGN SYSTEM (assets/css/tokens.css).
//
//   node tools/css-tokens.mjs           → rapport : valeurs en dur restantes par échelle
//   node tools/css-tokens.mjs --strict  → code de sortie 1 si une valeur en dur est
//                                         IDENTIQUE à un token, une taille de police
//                                         en px à ≤ 0,5 px d'un cran de l'échelle,
//                                         ou un z-index ≥ 500 en dur (pre-commit, CI)
//   node tools/css-tokens.mjs --fix     → remplace ces valeurs par var(--token)
//   node tools/css-tokens.mjs --media   → + détail des @media hors de l'échelle
//                                         `@breakpoints` déclarée en tête de tokens.css
//
// « Identique » = même valeur exacte, donc remplacement sans aucun changement de
// rendu : taille de police en px (pas les rem : la racine varie de 16 à 19 px),
// durée de transition/animation (la 1re durée d'un élément = sa durée, jamais son
// délai), couche z-index globale (≥ 999 ; les petits z-index locaux restent).
// Taille à ≤ 0,5 px d'un cran (11.5px, 12.5px…) : pas de remplacement auto (ça
// change le rendu d'un demi-pixel), mais --strict la refuse : prendre le cran.
// Couleurs : rapport seulement. Un hex identique à un token de la palette nuit ne
// suit pas le thème jour, mais le remplacer CHANGE le thème jour (un texte clair
// sur une image sombre doit le rester) : à traiter composant par composant.
// Exclus : tokens.css (définitions), vendor/, character-print-sheet.css (fenêtre
// d'impression chargée sans tokens.css : un var() y serait invalide).
// ══════════════════════════════════════════════════════════════════════════════
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSS_DIR = path.join(ROOT, 'assets', 'css');
const EXCLUDED = new Set(['tokens.css', 'character-print-sheet.css']);
const strict = process.argv.includes('--strict');
const fix = process.argv.includes('--fix');
const mediaDetail = process.argv.includes('--media');
const BREAKPOINTS = new Set((fs.readFileSync(path.join(CSS_DIR, 'tokens.css'), 'utf8')
  .match(/@breakpoints ([\d ]+)/)?.[1] || '').trim().split(/\s+/).map(Number));
const offScale = new Map(); // largeur → nombre de requêtes

// ── Tokens (thème nuit = :root, et noms redéfinis par le thème jour) ──────────
const tokensSrc = fs.readFileSync(path.join(CSS_DIR, 'tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const lightStart = tokensSrc.indexOf('[data-theme="light"]');
const rootSrc = tokensSrc.slice(0, lightStart);
const lightBlock = tokensSrc.slice(lightStart, tokensSrc.indexOf('}', lightStart));
const decls = src => [...src.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(m => [m[1], m[2].trim()]);

const seconds = v => { const m = /^(\d*\.?\d+)(m?s)$/.exec(v); return m ? +m[1] / (m[2] === 'ms' ? 1000 : 1) : null; };
const byValue = (prefix, parse, keep = () => true) => {
  const map = new Map();
  for (const [name, value] of decls(rootSrc)) {
    if (!name.startsWith(prefix)) continue;
    const v = parse(value);
    if (v != null && keep(v) && !map.has(v)) map.set(v, name);
  }
  return map;
};
const FONT = byValue('--fs-', v => (/^\d*\.?\d+px$/.test(v) ? parseFloat(v) : null));
const DUR = byValue('--dur-', seconds);
const Z = byValue('--z-', v => (/^\d+$/.test(v) ? +v : null), v => v >= 999);
const lightNames = new Set(decls(lightBlock).map(([n]) => n));
const THEME_HEX = new Map(decls(rootSrc)
  .filter(([n, v]) => lightNames.has(n) && /^#[0-9a-f]{6}$/i.test(v))
  .map(([n, v]) => [v.toLowerCase(), n]));

// ── Remplacements exacts, déclaration par déclaration ─────────────────────────
const TIME = /(?<![\w.-])(\d*\.?\d+m?s)(?![\w-])/;
function rewrite(prop, value, hit) {
  if (prop === 'font-size') {
    return value.replace(/^(\s*)(\d*\.?\d+)px(?=\s*(!important)?\s*$)/, (m, sp, n) =>
      FONT.has(+n) ? (hit('font-size'), `${sp}var(${FONT.get(+n)})`) : m);
  }
  if (prop === 'z-index') {
    return value.replace(/^(\s*)(\d+)(?=\s*(!important)?\s*$)/, (m, sp, n) =>
      Z.has(+n) ? (hit('z-index'), `${sp}var(${Z.get(+n)})`) : m);
  }
  // transition / animation (+ -duration) : 1re durée de chaque élément de la liste.
  return splitTop(value).map(item => item.replace(TIME, (m, t) =>
    DUR.has(seconds(t)) ? (hit('durée'), `var(${DUR.get(seconds(t))})`) : m)).join(',');
}
function splitTop(value) {
  const out = []; let depth = 0; let cur = '';
  for (const c of value) {
    if (c === '(') depth++; else if (c === ')') depth--;
    if (c === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out;
}
const DECL = /(^|[{;\s])(font-size|z-index|transition|transition-duration|animation|animation-duration)(\s*:)([^;{}]*)/g;
function rewriteCss(css, hit) {
  // Les commentaires restent intacts : seuls les segments de code sont réécrits.
  return css.split(/(\/\*[\s\S]*?\*\/)/).map((part, i) => (i % 2 ? part
    : part.replace(DECL, (m, pre, prop, colon, value) => pre + prop + colon + rewrite(prop, value, hit)))).join('');
}

// ── Mesures ───────────────────────────────────────────────────────────────────
const files = fs.readdirSync(CSS_DIR).filter(f => f.endsWith('.css') && !EXCLUDED.has(f)).sort();
const exact = new Map(); // fichier → { échelle: n }
const nearFont = []; // tailles px à ≤ 0,5 px d'un cran (hors valeur exacte)
const totals = { fontLiteral: 0, fontDistinct: new Set(), durLiteral: 0, zLiteral: 0, hex: 0, media: new Set() };
for (const file of files) {
  const full = path.join(CSS_DIR, file);
  const css = fs.readFileSync(full, 'utf8');
  const counts = {};
  const next = rewriteCss(css, kind => { counts[kind] = (counts[kind] || 0) + 1; });
  if (Object.keys(counts).length) exact.set(file, counts);
  if (fix && next !== css) fs.writeFileSync(full, next);

  const code = (fix ? next : css).replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of code.matchAll(/font-size\s*:\s*(\d*\.?\d+(?:px|r?em))/g)) {
    totals.fontLiteral++; totals.fontDistinct.add(m[1]);
    const px = /px$/.test(m[1]) ? parseFloat(m[1]) : null;
    if (px != null && !FONT.has(px) && [...FONT.keys()].some(s => Math.abs(s - px) <= 0.5)) nearFont.push(`${file} ${m[1]}`);
  }
  for (const m of code.matchAll(/(?:transition|animation)(?:-duration)?\s*:([^;{}]*)/g)) {
    totals.durLiteral += splitTop(m[1]).filter(item => TIME.test(item)).length;
  }
  for (const m of code.matchAll(/z-index\s*:\s*(\d+)/g)) if (+m[1] >= 500) totals.zLiteral++;
  for (const m of code.matchAll(/#[0-9a-f]{6}\b/gi)) if (THEME_HEX.has(m[0].toLowerCase())) totals.hex++;
  for (const m of code.matchAll(/@media[^{]*?(min|max)-width\s*:\s*(\d+)px/g)) {
    totals.media.add(m[2]);
    // min-width: 769px = complément de max-width: 768px : sur l'échelle.
    const width = Number(m[2]) - (m[1] === 'min' ? 1 : 0);
    if (!BREAKPOINTS.has(width) && Number(m[2]) < 1600) offScale.set(m[2], (offScale.get(m[2]) || 0) + 1);
  }
}

const sum = kind => [...exact.values()].reduce((n, c) => n + (c[kind] || 0), 0);
const exactTotal = ['font-size', 'durée', 'z-index'].reduce((n, k) => n + sum(k), 0);
console.log(`${fix ? 'Remplacées' : 'Identiques à un token (remplaçables sans changement)'} : ${exactTotal}`
  + ` (font-size ${sum('font-size')}, durées ${sum('durée')}, z-index ${sum('z-index')})`);
if (!fix) for (const [file, c] of exact) console.log(`  ${file.padEnd(28)} ${Object.entries(c).map(([k, n]) => `${k} ${n}`).join(', ')}`);
console.log('Valeurs en dur restantes (hors token) :');
console.log(`  font-size px/rem/em     ${totals.fontLiteral} (${totals.fontDistinct.size} valeurs distinctes)`);
console.log(`  durées                  ${totals.durLiteral}`);
console.log(`  z-index ≥ 500           ${totals.zLiteral}`);
console.log(`  hex = token de thème    ${totals.hex} (ne suivent pas le thème jour)`);
console.log(`  points de rupture       ${totals.media.size} largeurs @media distinctes, `
  + `${[...offScale.values()].reduce((a, b) => a + b, 0)} requêtes hors de l'échelle ${[...BREAKPOINTS].join('/')}`);
if (mediaDetail) console.log('    ' + [...offScale].sort((a, b) => b[1] - a[1]).map(([w, n]) => `${w}px ×${n}`).join(' · '));
// Couches globales : toutes rattachées à une famille --z-* depuis le lot 4 → une
// nouvelle valeur en dur ≥ 500 échoue aussi en --strict.
if (nearFont.length) console.log(`  ❌ font-size à ≤ 0,5 px d'un cran --fs-* : ${nearFont.length} (${nearFont.slice(0, 5).join(', ')}${nearFont.length > 5 ? '…' : ''}) — prendre le token`);
if (strict && totals.zLiteral) console.log('  ❌ z-index ≥ 500 en dur : utiliser une couche --z-* de tokens.css (calc(var(--z-x) + n))');
process.exitCode = strict && !fix && (exactTotal || totals.zLiteral || nearFont.length) ? 1 : 0;
