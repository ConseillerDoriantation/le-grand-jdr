// Hygiène des templates HTML écrits dans le JS : règles vérifiées sur tout le code.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const JS_ROOT = path.resolve('assets/js');

function jsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'vendor' ? [] : jsFiles(full);
    return entry.name.endsWith('.js') ? [full] : [];
  });
}

// Balises dont le type vient d'une variable (`${attrs}`) qui le contient déjà, et
// préfixe réinjecté par vtt.js (`html.replace('<button ', '<button data-name=…')`).
const TYPED_BY_VARIABLE = /<button \$\{(attrs|buttonAttrs)\}|<button data-name="\$\{name\}"\$\{deckAttrs\} `/;

test('chaque <button> des templates JS a un type explicite', () => {
  // Sans `type`, un bouton vaut `submit` : posé dans un <form>, un simple clic
  // (ouvrir un menu, supprimer une ligne) soumettrait le formulaire.
  const missing = [];
  for (const file of jsFiles(JS_ROOT)) {
    const src = fs.readFileSync(file, 'utf8');
    // `<button '` = chaîne manipulée (ex. html.replace('<button ', …)), pas une balise.
    for (const match of src.matchAll(/<button(?=[\s>])(?!\s*['"`])[^>]*>/g)) {
      const tag = match[0];
      if (/(^|[^-.\w])type\s*=/.test(tag) || TYPED_BY_VARIABLE.test(tag)) continue;
      const line = src.slice(0, match.index).split('\n').length;
      missing.push(`${path.relative(JS_ROOT, file)}:${line} ${tag.slice(0, 90)}`);
    }
  }
  assert.deepEqual(missing, [], 'Ajouter type="button" (ou type="submit" pour le bouton qui envoie un formulaire)');
});

test('aucun gestionnaire inline (refusé par la CSP)', () => {
  const offenders = [];
  for (const file of [...jsFiles(JS_ROOT), path.resolve('index.html')]) {
    const src = fs.readFileSync(file, 'utf8');
    for (const match of src.matchAll(/<[a-z][^>]*\son(click|change|input|submit|keydown|keyup|load|error|mouse\w+|focus|blur)="/gi)) {
      offenders.push(`${path.relative(process.cwd(), file)}:${src.slice(0, match.index).split('\n').length}`);
    }
  }
  assert.deepEqual(offenders, []);
});
