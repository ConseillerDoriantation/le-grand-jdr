#!/usr/bin/env node
// ══════════════════════════════════════════════════════════════════════════════
// VARIABLES CSS NON DÉFINIES — rapport ; replis morts (--fix-fallbacks seul modifie).
//
//   node tools/css-vars.mjs            → variables lues sans repli et jamais définies
//   node tools/css-vars.mjs --verbose  → + variables jamais définies mais toujours
//                                        lues avec un repli (`var(--x, …)`)
//   node tools/css-vars.mjs --strict   → code de sortie 1 s'il en reste (pre-commit)
//   node tools/css-vars.mjs --fallbacks      → + replis morts `var(--token, …)` dont
//                                              le token est défini sur :root (tokens.css)
//   node tools/css-vars.mjs --fix-fallbacks  → les retire (rendu identique)
//
// Une variable lue par `var(--x)` sans repli et définie nulle part rend la
// déclaration invalide : le navigateur la remplace par la valeur héritée ou
// initiale (fond transparent, couleur du parent…), sans aucune erreur visible.
// « Définie » = `--x:` dans un CSS, un HTML ou un template JS (style="--x:…"),
// ou `setProperty('--x', …)`. Variables construites dynamiquement (`--${k}`)
// non vues : à vérifier à la main avant de corriger.
// ══════════════════════════════════════════════════════════════════════════════
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['node_modules', '.git', '.claude', 'vendor', 'images', 'tests', 'tools']);
const verbose = process.argv.includes('--verbose');

const files = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) walk(full); }
    else if (/\.(css|js|html)$/.test(entry.name) && !entry.name.includes('.min.')) files.push(full);
  }
})(ROOT);

const defined = new Set();
const reads = new Map(); // nom → { withFallback, withoutFallback: Set<fichier> }
for (const file of files) {
  const rel = path.relative(ROOT, file).split(path.sep).join('/');
  const raw = fs.readFileSync(file, 'utf8');
  // Commentaires retirés en CSS seulement : en JS, un '/*' dans une chaîne mangerait du code.
  const src = file.endsWith('.css') ? raw.replace(/\/\*[\s\S]*?\*\//g, '') : raw;
  for (const m of src.matchAll(/(--[\w-]+)\s*:/g)) defined.add(m[1]);
  for (const m of src.matchAll(/setProperty\(\s*['"`](--[\w-]+)/g)) defined.add(m[1]);
  for (const m of src.matchAll(/var\(\s*(--[\w-]+)\s*(,)?/g)) {
    if (!reads.has(m[1])) reads.set(m[1], { withFallback: false, withoutFallback: new Set() });
    const entry = reads.get(m[1]);
    if (m[2]) entry.withFallback = true; else entry.withoutFallback.add(rel);
  }
}

const missing = [...reads].filter(([name, r]) => !defined.has(name) && r.withoutFallback.size)
  .sort(([a], [b]) => a.localeCompare(b));
console.log(`Variables lues sans repli et jamais définies : ${missing.length}`);
for (const [name, r] of missing) console.log(`  ${name.padEnd(22)} ${[...r.withoutFallback].join(', ')}`);

if (verbose) {
  const fallbackOnly = [...reads].filter(([name, r]) => !defined.has(name) && !r.withoutFallback.size).map(([n]) => n).sort();
  console.log(`\nJamais définies, toujours lues avec un repli : ${fallbackOnly.length}`);
  console.log('  ' + fallbackOnly.join(' '));
}
// ── Replis morts : var(--token, …) alors que tokens.css définit --token sur :root ──
// Le repli ne sert jamais (la variable existe toujours) et finit par mentir : une
// valeur de nuit recopiée qui ne suit ni le thème jour ni les retouches du token.
const fallbacks = process.argv.includes('--fallbacks');
const fixFallbacks = process.argv.includes('--fix-fallbacks');
let deadFallbacks = 0;
if (fallbacks || fixFallbacks) {
  const CSS_DIR = path.join(ROOT, 'assets/css');
  // Chargée seule dans la fenêtre d'impression, sans tokens.css : ses replis servent.
  const STANDALONE = new Set(['tokens.css', 'character-print-sheet.css']);
  const tokensSrc = fs.readFileSync(path.join(CSS_DIR, 'tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const rootBlock = tokensSrc.match(/:root\s*\{([^}]*)\}/)?.[1] || '';
  const rootTokens = new Set([...rootBlock.matchAll(/(--[\w-]+)\s*:/g)].map(m => m[1]));
  const perFile = [];
  for (const name of fs.readdirSync(CSS_DIR).filter(f => f.endsWith('.css') && !STANDALONE.has(f))) {
    const file = path.join(CSS_DIR, name);
    const src = fs.readFileSync(file, 'utf8');
    let out = '', i = 0, count = 0;
    for (const m of src.matchAll(/var\(\s*(--[\w-]+)\s*,/g)) {
      if (m.index < i || !rootTokens.has(m[1])) continue;
      let depth = 1, j = m.index + m[0].length;
      for (; j < src.length && depth; j++) depth += src[j] === '(' ? 1 : src[j] === ')' ? -1 : 0;
      out += `${src.slice(i, m.index)}var(${m[1]})`;
      i = j; count++;
    }
    if (!count) continue;
    deadFallbacks += count;
    perFile.push(`  ${name.padEnd(26)} ${count}`);
    if (fixFallbacks) fs.writeFileSync(file, out + src.slice(i));
  }
  console.log(`\nReplis inutiles (token toujours défini par tokens.css) : ${deadFallbacks}${fixFallbacks ? ' — retirés' : ''}`);
  if (perFile.length) console.log(perFile.join('\n'));
}
process.exitCode = process.argv.includes('--strict') && (missing.length || (fallbacks && deadFallbacks)) ? 1 : 0;
