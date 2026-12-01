import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeImageUrl } from '../assets/js/shared/html.js';

test('image intégrée (base64) ou blob : renvoyée telle quelle', () => {
  const data = 'data:image/jpeg;base64,/9j/4AAQSkZJRg+abc/def==';
  assert.equal(normalizeImageUrl(data), data);
  assert.equal(normalizeImageUrl('  ' + data + ' '), data);
  assert.equal(normalizeImageUrl('blob:https://exemple.test/123-456'), 'blob:https://exemple.test/123-456');
});

test('URL GitHub « page web » → GitHub Pages, chemin encodé', () => {
  assert.equal(
    normalizeImageUrl('https://github.com/Owner/repo/blob/main/images/maps/Ville - Port.png'),
    'https://owner.github.io/repo/images/maps/Ville%20-%20Port.png',
  );
});

test('URL déjà encodée : pas de double encodage ; vide inchangé', () => {
  const url = 'https://exemple.test/images/Manoir%20(3).jpg';
  assert.equal(normalizeImageUrl(url), 'https://exemple.test/images/Manoir%20(3).jpg');
  assert.equal(normalizeImageUrl(''), '');
});
