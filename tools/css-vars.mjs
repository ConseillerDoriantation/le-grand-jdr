#!/usr/bin/env node
// ══════════════════════════════════════════════════════════════════════════════
// VARIABLES CSS NON DÉFINIES — rapport (ne modifie rien).
//
//   node tools/css-vars.mjs            → variables lues sans repli et jamais définies
//   node tools/css-vars.mjs --verbose  → + variables jamais définies mais toujours
//                                        lues avec un repli (`var(--x, …)`)
//   node tools/css-vars.mjs --strict   → code de sortie 1 s'il en reste (pre-commit)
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
process.exitCode = process.argv.includes('--strict') && missing.length ? 1 : 0;
