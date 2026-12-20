import test from 'node:test';
import assert from 'node:assert/strict';
import { spellArtUrl, spellArt, spellArtField } from '../assets/js/features/characters/spell-art.js';
import { spellPlayChanges, spellPlaySnapshot } from '../assets/js/shared/spell-validation.js';

test('la fiche ne déduit jamais une illustration du nom, de l’icône, du noyau ou de l’invocation', () => {
  const s = { nom:'Boule de feu', icon:'🔥', noyauTypeId:'feu', invocation:{image:'images/esprit.webp'} };
  for (const empty of [null, undefined, {}, s, { ...s, image:'', imageUrl:'    ' }]) {
    assert.equal(spellArt(empty), '');
    assert.doesNotMatch(spellArtField(empty), /<img|https?:|esprit\.webp/);
  }
});

test('la fiche utilise le lien choisi et accepte le chemin local et les anciennes images', () => {
  const old = { image:'images/éclat de feu.webp' };
  assert.equal(spellArt(old), 'images/éclat%20de%20feu.webp');
  const link = 'https://github.com/Guilde/campagne/blob/main/images/Boule de feu.webp';
  const src = 'https://guilde.github.io/campagne/images/Boule%20de%20feu.webp';
  assert.equal(spellArt({ ...old, imageUrl:link }), src);
  assert.equal(spellArtUrl(src), src);
  assert.match(spellArtField({ imageUrl:link }), /value="https:\/\/guilde.github.io\/campagne\/images\/Boule%20de%20feu.webp"/);
});

test('le champ n’accepte ni données embarquées, ni identifiants, ni protocole non prévu', () => {
  for (const value of ['javascript:x', 'data:image/png;base64,AAAA','file:///c:/image.png', '//hote/img.png',
    'https://','https://user:pass@example.org/img.png','https://example.org/'+'x'.repeat(2048),42,{}]) {
    assert.equal(spellArtUrl(value), '');
  }
  assert.doesNotMatch(spellArtField({ image:'images/x" onerror="test()' }), /" onerror="/);
});

test('ajouter, changer ou enlever une illustration ne touche pas à la validation du MJ', () => {
  for (const designMode of ['classic', 'runes']) {
    const s = {designMode, nom:'Givre', mjValidation:'ok', pm:5, actif:true, degats:'1d6', runes:['Puissance']};
    const art = { ...s, imageUrl:'https://example.org/givre.png' };
    assert.deepEqual(spellPlayChanges(s, art), []);
    assert.deepEqual(spellPlayChanges(art, { ...s, image:'images/glace.png' }), []);
    assert.deepEqual(spellPlayChanges(art, s), []);
    assert.deepEqual(spellPlaySnapshot(art), spellPlaySnapshot(s));
    assert.ok(spellPlayChanges(art, { ...art, portee:12 }).length);
  }
});
