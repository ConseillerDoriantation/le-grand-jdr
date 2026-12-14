import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// Îlot sombre : un composant dont le fond est fixé en sombre garde des textes
// de nuit, y compris quand la page est en thème jour.
test('.theme-night redéclare les tokens de nuit et relance la couleur héritée', () => {
  const tokens = read('assets/css/tokens.css');
  assert.match(tokens, /^:root, \.theme-night \{/m);
  // Le thème jour vise <html> seul : un descendant .theme-night le surcharge.
  assert.match(tokens, /^\[data-theme="light"\] \{/m);
  assert.match(read('assets/css/base.css'), /\.theme-night \{ color: var\(--text\); color-scheme: dark;/);
});

test('les composants sombres par conception portent .theme-night', () => {
  const islands = [
    ['assets/js/features/chat.js', /el\.id = 'chat-widget'; el\.className = 'theme-night'/],
    ['assets/js/features/chat.js', /pop\.className = 'chat-msg-menu theme-night'/],
    ['assets/js/shared/free-page.js', /class="free-page-editor theme-night"/],
    ['assets/js/features/npcs.js', /class="npc-equip-picker theme-night"/],
    ['assets/js/features/npcs.js', /class="npc-equip-manual theme-night"/],
    ['assets/js/features/achievements.js', /ach-lightbox-rich theme-night/],
  ];
  for (const [file, pattern] of islands) assert.match(read(file), pattern, file);
});

test('la palette des structures suit désormais les deux thèmes', () => {
  assert.doesNotMatch(read('assets/js/features/vtt/vtt-fog.js'), /vtt-fog-ctx theme-night/);
  assert.match(read('assets/css/vtt.css'), /\.vtt-fog-ctx\s*\{[^}]*background:\s*var\(--surface-1\);\s*color:\s*var\(--text\)/);
});

// Couleurs de données (rareté, joueur, stat) : luminosité plafonnée le jour,
// intacte la nuit et dans les îlots (--tx-cap redéclaré par `:root, .theme-night`).
test('--tx-cap : 1 la nuit et dans les îlots, plafond le jour', () => {
  const tokens = read('assets/css/tokens.css');
  assert.match(tokens, /^:root, \.theme-night \{[^}]*--tx-cap:\s*1;/m);
  assert.match(tokens, /^\[data-theme="light"\] \{[^}]*--tx-cap:\s*\.48;/m);
});
