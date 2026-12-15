import test from 'node:test';
import assert from 'node:assert/strict';
import { presentationGallery, presentationGallerySlots, presentationImageChange } from '../assets/js/shared/presentation.js';

test('le portrait conserve sa place dans Joueurs et dans la fiche', () => {
  const gallery = [{ url:'village' }, { url:'mer' }, { portrait:true }, { url:'landes' }];
  const pres = { imageUrl:'image de carte', gallery };
  const photos = presentationGallery(pres,'autre portrait');
  assert.deepEqual(photos.map(p => p.url), ['village','mer','image de carte','landes']);
  assert.equal(photos[2].isPortrait,true);
  assert.deepEqual(gallery[2],{ portrait:true });
});

test('la galerie résout les anciens formats sans modifier le tableau ni dupliquer la couverture', () => {
  const gallery = [{ url:'A' }, null, { url:'B' }, {}, { url:'A' }];
  assert.deepEqual(presentationGallery({ imageUrl:'B', gallery }).map(p => p.url), ['A','B','A']);
  assert.deepEqual(presentationGallery(null,'portrait'), [{ url:'portrait',isPortrait:true }]);
  assert.deepEqual(presentationGallery({ gallery:[{ portrait:true }, { url:'A' }] }), [{ url:'A' }]);
  assert.deepEqual(presentationGallery({ gallery:[] }), []);
});

test('la photo de la fiche reste sélectionnable en présence d’illustrations secondaires', () => {
  const pres = { gallery:[{ url:'A' }, { url:'B' }] };
  assert.deepEqual(presentationGallery(pres,'fiche'), [{ url:'fiche', isPortrait:true }, { url:'A' }, { url:'B' }]);
  assert.deepEqual(presentationGallery(pres,'B'), [{ url:'A' }, { url:'B', isPortrait:true }]);
  assert.deepEqual(pres.gallery,[{ url:'A' }, { url:'B' }]);
});

test('édition d’une ancienne présentation : la couverture reste en deuxième position après remplacement', () => {
  const pres = { imageUrl:'B', gallery:[{ url:'A' }, { url:'B' }, { url:'C' }], cardCrop:{ zoom:2 } };
  const editor = presentationGallerySlots(pres);
  assert.deepEqual(editor, [{ url:'A' }, { portrait:true }, { url:'C' }]);
  const next = { ...pres, ...presentationImageChange(pres, 'D') };
  assert.deepEqual(presentationGallery(next).map(p => p.url), ['A','D','C']);
  assert.deepEqual(pres.gallery[1], { url:'B' });
  assert.equal(next.cardCrop,null);
});

test('choisir une autre photo de la galerie conserve l’ordre et la première illustration', () => {
  const pres = { imageUrl:'B', gallery:[{ url:'A' }, { portrait:true }, { url:'C' }], cardCrop:{ zoom:2 } };
  const patch = presentationImageChange(pres, 'C');
  assert.deepEqual(patch.gallery, [{ url:'A' }, { url:'B' }, { portrait:true }]);
  assert.deepEqual(presentationGallery({ ...pres, ...patch }).map(p => p.url), ['A','B','C']);
  assert.deepEqual(presentationImageChange(pres, 'B'), { imageUrl:'B' });
  assert.deepEqual(presentationImageChange(pres, 'D'), { imageUrl:'D',cardCrop:null });
});
