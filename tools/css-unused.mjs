#!/usr/bin/env node
// ══════════════════════════════════════════════════════════════════════════════
// CSS INUTILISÉ — détection (et retrait optionnel) des règles mortes.
//
//   node tools/css-unused.mjs                 → rapport par feuille (rien n'est modifié)
//   node tools/css-unused.mjs --verbose       → + liste des classes mortes
//   node tools/css-unused.mjs --write a.css   → retire les sélecteurs morts de a.css
//   node tools/css-unused.mjs --write --all   → idem sur toutes les feuilles éligibles
//
// Une classe est « vivante » si son nom apparaît comme jeton dans le JS (vendors
// compris) ou le HTML, ou si un préfixe/suffixe dynamique peut la produire
// (`foo-${x}`, `'foo-' + x`, `${x}-foo`). Approche volontairement CONSERVATRICE :
//   - seules les classes HORS pseudo-classes fonctionnelles comptent
//     (`:not(.x)`, `:is(.x)`, `:has(.x)` ne rendent jamais un sélecteur mort) ;
//   - un sélecteur n'est retiré que si l'une de ses classes obligatoires est morte ;
//   - une règle n'est retirée que si TOUS ses sélecteurs sont morts ;
//   - @keyframes / @font-face / @page sont conservés tels quels.
// Feuilles exclues : celles qui stylent du HTML stocké en base (rich-text,
// pages libres) — d'anciennes classes peuvent y vivre dans les données.
// Après --write : `npm test` + bump `node tools/bump-assets.mjs`.
// ══════════════════════════════════════════════════════════════════════════════
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSS_DIR = path.join(ROOT, 'assets/css');
const EXCLUDED = new Set(['rich-text.css', 'rich-text-quill.css', 'free-page.css', 'main.css', 'print.css']);

function listFiles(dir, exts, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (entry.name !== 'node_modules') listFiles(full, exts, out); }
    else if (exts.some(ext => entry.name.endsWith(ext))) out.push(full);
  }
  return out;
}

// ── Classes vivantes ─────────────────────────────────────────────────────────
function liveness() {
  const sources = [
    ...listFiles(path.join(ROOT, 'assets/js'), ['.js']),
    ...fs.readdirSync(ROOT).filter(f => f.endsWith('.html')).map(f => path.join(ROOT, f)),
  ].map(f => fs.readFileSync(f, 'utf8')).join('\n');
  const tokens = new Set(sources.match(/[A-Za-z_][\w-]*/g));
  // Préfixes : `foo-${x}`, `foo${x}`, 'foo-' + x, 'foo' + x (≥ 3 caractères,
  // ou préfixe court terminé par un tiret : `s-${src}`, `p-${etat}`).
  const prefixes = new Set([
    ...[...sources.matchAll(/([A-Za-z_][\w-]{2,}|[A-Za-z_]\w?-)\$\{/g)].map(m => m[1]),
    ...[...sources.matchAll(/['"`]([A-Za-z_][\w-]{2,}|[A-Za-z_]\w?-)['"`]\s*\+/g)].map(m => m[1]),
  ]);
  // Suffixes : `${x}-foo`, x + '-foo', '-foo' seul (ajouté à un nom calculé).
  const suffixes = new Set([
    ...[...sources.matchAll(/\}(-[\w-]+)/g)].map(m => m[1]),
    ...[...sources.matchAll(/['"`](-[A-Za-z][\w-]*)['"`]/g)].map(m => m[1]),
  ]);
  return (name) => tokens.has(name)
    || [...prefixes].some(p => name.startsWith(p))
    || [...suffixes].some(s => name.endsWith(s) && name.length > s.length);
}

// ── Parseur CSS minimal (commentaires, chaînes, blocs imbriqués) ─────────────
function skipString(css, i) {
  const quote = css[i];
  for (i++; i < css.length; i++) {
    if (css[i] === '\\') { i++; continue; }
    if (css[i] === quote) return i + 1;
  }
  return i;
}
function findBlockEnd(css, open) { // index juste après le `}` correspondant
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    const c = css[i];
    if (c === '"' || c === "'") { i = skipString(css, i) - 1; continue; }
    if (c === '/' && css[i + 1] === '*') { i = css.indexOf('*/', i + 2); if (i < 0) return css.length; i++; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return i + 1; }
  }
  return css.length;
}
// Découpe un bloc en nœuds { start, end, prelude, bodyStart } (positions absolues).
function parseNodes(css, from, to) {
  const nodes = [];
  let i = from;
  while (i < to) {
    const c = css[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && css[i + 1] === '*') { const e = css.indexOf('*/', i + 2); i = e < 0 ? to : e + 2; continue; }
    if (c === '}') { i++; continue; }
    // prélude jusqu'à `{` ou `;`
    let j = i;
    while (j < to && css[j] !== '{' && css[j] !== ';') {
      if (css[j] === '"' || css[j] === "'") { j = skipString(css, j); continue; }
      if (css[j] === '/' && css[j + 1] === '*') { const e = css.indexOf('*/', j + 2); j = e < 0 ? to : e + 2; continue; }
      j++;
    }
    if (j >= to || css[j] === ';') { nodes.push({ start: i, end: Math.min(j + 1, to), prelude: css.slice(i, j), statement: true }); i = j + 1; continue; }
    const end = findBlockEnd(css, j);
    nodes.push({ start: i, end, prelude: css.slice(i, j).trim(), bodyStart: j + 1, bodyEnd: end - 1 });
    i = end;
  }
  return nodes;
}

function splitSelectors(prelude) {
  const out = []; let depth = 0; let cur = '';
  for (let i = 0; i < prelude.length; i++) {
    const c = prelude[i];
    if (c === '"' || c === "'") { const e = skipString(prelude, i); cur += prelude.slice(i, e); i = e - 1; continue; }
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    if (c === ',' && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}
// Classes obligatoires : hors parenthèses (pseudo-classes fonctionnelles) et crochets.
function requiredClasses(selector) {
  let flat = ''; let depth = 0;
  const clean = selector.replace(/\/\*[\s\S]*?\*\//g, '');
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    // Chaîne entre guillemets (`[data-x="].a"]`) : ni crochet ni classe à l'intérieur.
    if (c === '"' || c === "'") { i = skipString(clean, i) - 1; continue; }
    if (c === '(' || c === '[') { depth++; continue; }
    if (c === ')' || c === ']') { depth--; continue; }
    if (depth === 0) flat += c;
  }
  return [...flat.matchAll(/\.(-?[A-Za-z_][\w-]*)/g)].map(m => m[1]).filter(n => !/^\d/.test(n));
}

const RECURSE = /^@(media|supports|container|layer|document)\b/i;

// Retourne { text, removedBytes, deadRules, rules, deadNames }
function prune(css, isLive, { write = false } = {}) {
  const eol = css.includes('\r\n') ? '\r\n' : '\n';
  const stats = { removedBytes: 0, deadRules: 0, rules: 0, deadNames: new Set() };
  function walk(from, to) {
    let out = ''; let cursor = from;
    for (const node of parseNodes(css, from, to)) {
      if (node.statement) continue;
      if (node.prelude.startsWith('@')) {
        if (!RECURSE.test(node.prelude)) continue;
        const inner = walk(node.bodyStart, node.bodyEnd);
        if (!inner.trim()) { // bloc vidé → retiré entièrement
          out += css.slice(cursor, node.start); cursor = node.end;
          stats.removedBytes += node.end - node.start - (node.bodyEnd - node.bodyStart);
          continue;
        }
        out += css.slice(cursor, node.bodyStart) + inner; cursor = node.bodyEnd;
        continue;
      }
      if (/^(from|to|\d+(\.\d+)?%)/.test(node.prelude)) continue;
      stats.rules++;
      const selectors = splitSelectors(node.prelude);
      const alive = selectors.filter(sel => requiredClasses(sel).every(cls => {
        const ok = isLive(cls); if (!ok) stats.deadNames.add(cls); return ok;
      }));
      if (alive.length === selectors.length) continue;
      if (!alive.length) {
        stats.deadRules++;
        // Retire la règle (et l'indentation qui la précède sur sa ligne).
        out += css.slice(cursor, node.start).replace(/[ \t]*$/, ''); cursor = node.end;
        stats.removedBytes += node.end - node.start;
        continue;
      }
      const prelude = alive.map(s => s.trim()).join(`,${eol}`);
      out += css.slice(cursor, node.start) + prelude + ' '; cursor = node.bodyStart - 1;
      stats.removedBytes += node.prelude.length - prelude.length;
    }
    return out + css.slice(cursor, to);
  }
  const text = walk(0, css.length).replace(/(?:\r?\n){3,}/g, eol + eol);
  return { text: write ? text : css, ...stats };
}

// ── CLI ──────────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const write = args.includes('--write');
const verbose = args.includes('--verbose');
const all = args.includes('--all');
const named = args.filter(a => !a.startsWith('--')).map(a => path.basename(a));
const files = fs.readdirSync(CSS_DIR).filter(f => f.endsWith('.css') && !EXCLUDED.has(f))
  .filter(f => !named.length || named.includes(f));
if (write && !all && !named.length) {
  console.error('--write exige un nom de feuille ou --all.');
  process.exit(1);
}
const isLive = liveness();
let total = 0;
const rows = [];
for (const file of files) {
  const full = path.join(CSS_DIR, file);
  const css = fs.readFileSync(full, 'utf8');
  const res = prune(css, isLive, { write });
  total += res.removedBytes;
  rows.push([file, css.length, res.removedBytes, res.deadRules, res.rules, res.deadNames]);
  if (write && res.removedBytes) fs.writeFileSync(full, res.text);
}
rows.sort((a, b) => b[2] - a[2]);
for (const [file, size, removed, dead, rules, names] of rows) {
  if (!removed && !verbose) continue;
  console.log(`${file.padEnd(28)} ${String(Math.round(size / 1024)).padStart(5)} Ko  mort ≈ ${String(Math.round(removed / 1024)).padStart(4)} Ko  (${dead}/${rules} règles)`);
  if (verbose && names.size) console.log('   ', [...names].sort().join(' '));
}
console.log(`\nTotal ${write ? 'retiré' : 'retirable'} ≈ ${Math.round(total / 1024)} Ko`);
