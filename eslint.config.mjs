// Lint du JS (outil de dev uniquement : le site n'a pas de build et ignore ce fichier).
//   npm install   (une fois : installe eslint + globals en devDependencies)
//   npm run lint  (erreurs = vrais bugs probables ; avertissements = ménage)
// À lancer avant chaque grosse PR : il aurait signalé l'import manquant de la PR 641.
import globals from 'globals';

export default [
  { ignores: ['assets/js/vendor/**', 'node_modules/**', '.claude/**', '**/*.min.js'] },
  {
    files: ['assets/js/**/*.js', 'sw.js'],
    languageOptions: {
      ecmaVersion: 'latest', sourceType: 'module',
      globals: { ...globals.browser, Konva: 'readonly', Quill: 'readonly' },
    },
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    rules: {
      // Erreurs : variable/import inexistant, code mort, doublons, comparaisons cassées.
      'no-undef': 'error',
      'no-unreachable': 'error',
      'no-dupe-keys': 'error',
      'no-duplicate-case': 'error',
      'no-dupe-else-if': 'error',
      'no-dupe-class-members': 'error',
      'no-self-assign': 'error',
      'no-self-compare': 'error',
      'no-redeclare': 'error',
      'no-const-assign': 'error',
      'no-func-assign': 'error',
      'no-import-assign': 'error',
      'no-unsafe-negation': 'error',
      'no-unsafe-finally': 'error',
      'use-isnan': 'error',
      'valid-typeof': 'error',
      'no-sparse-arrays': 'error',
      'no-loss-of-precision': 'error',
      'no-constant-binary-expression': 'error',
      'no-empty-pattern': 'error',
      'no-shadow-restricted-names': 'error',
      // Avertissements : ménage, sans bloquer.
      'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true, varsIgnorePattern: '^_$' }],
      'no-useless-catch': 'warn',
      'no-var': 'warn',
      'prefer-const': ['warn', { destructuring: 'all' }],
      'eqeqeq': ['warn', 'smart'], // `== null` reste permis (null ou undefined)
      // `catch {}` muet interdit : soit un commentaire dit pourquoi le silence est voulu
      // (`catch { /* stockage indisponible */ }`), soit l'erreur est journalisée.
      'no-empty': 'warn',
    },
  },
  { files: ['sw.js'], languageOptions: { sourceType: 'script', globals: { ...globals.serviceworker } } },
  { files: ['tests/**/*.js', 'tools/**/*.mjs', 'eslint.config.mjs'], languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.node } } },
];
