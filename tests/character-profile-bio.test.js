import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../assets/js/shared/character-pages.js', import.meta.url), 'utf8');
const resolver = readFileSync(new URL('../assets/js/shared/character-biography.js', import.meta.url), 'utf8');
const liveStore = readFileSync(new URL('../assets/js/shared/live-page-store.js', import.meta.url), 'utf8');
const withoutModules = code => code.replace(/^import .+$/gm, '').replace(/^export /gm, '');

test('enregistrer ou vider la biographie du Profil ne remplace aucune diapo existante', async () => {
  const docs = new Map([
    ['public', { id: 'public', bioPage: { version: 2, slides: [{ id: 'slide-1' }] } }],
  ]);
  const presentations = new Map();
  let snapshot;
  const subscribeCollection = (collection, callback) => {
    assert.equal(collection, 'characterPages');
    snapshot = () => callback([...docs.values()]);
    return () => {};
  };
  const saveDoc = async (collection, id, fields) => {
    assert.equal(collection, 'characterPages');
    assert.deepEqual(Object.keys(fields).sort(), ['profileBioHtml', 'updatedAt']);
    docs.set(id, { ...docs.get(id), id, ...fields });
  };
  const batchSaveInCol = async writes => {
    assert.deepEqual(writes.map(write => write.col), ['characterPages', 'players']);
    const [page, presentation] = writes;
    await saveDoc(page.col, page.id, page.data);
    presentations.set(presentation.id, presentation.data);
  };
  const store = new Function('subscribeCollection', 'saveDoc', 'batchSaveInCol',
    'hasFreePage', 'freePageToReadableTextHtml', '_nl2br', `
    ${withoutModules(liveStore)}
    ${withoutModules(source)}
    ${withoutModules(resolver)}
    return { initCharacterPages, bioPageFor, profileBioHtmlFor, saveCharacterProfileBio, characterBiographyHtml };
  `)(subscribeCollection, saveDoc, batchSaveInCol, Boolean, () => '<p>Ancienne diapo</p>', text => text.replace(/\n/g, '<br>'));
  const ready = store.initCharacterPages();
  snapshot();
  await ready;

  const publicChar = { id: 'public' };
  const oldPresentation = { content: '<p>Ancienne présentation</p>' };
  const original = store.bioPageFor(publicChar);
  assert.equal(store.profileBioHtmlFor('public'), undefined);
  assert.equal(store.characterBiographyHtml(publicChar, oldPresentation), '<p>Ancienne diapo</p>');
  await store.saveCharacterProfileBio('public', '<p>Un <em>nouveau</em> récit.</p>');
  assert.equal(store.characterBiographyHtml(publicChar, oldPresentation), '<p>Un <em>nouveau</em> récit.</p>');
  assert.deepEqual(store.bioPageFor(publicChar), original);

  await store.saveCharacterProfileBio('public', '', {
    presentation: { id: 'presentation', data: { charId: 'public', afficherBio: false } },
  });
  assert.equal(presentations.get('presentation').afficherBio, false);
  assert.equal(store.characterBiographyHtml(publicChar, oldPresentation), '');
  assert.deepEqual(store.bioPageFor(publicChar), original);

  const legacyChar = { id: 'legacy', bioPage: { version: 1, blocks: [{}] } };
  await store.saveCharacterProfileBio('legacy', '');
  snapshot();
  assert.equal(store.profileBioHtmlFor('legacy'), '');
  assert.deepEqual(store.bioPageFor(legacyChar), legacyChar.bioPage);
  assert.equal(store.characterBiographyHtml(null, { bioHtml: '', bioPage: original }), '');
  assert.equal(store.characterBiographyHtml(null, { bio: 'Présentation\nancienne' }), 'Présentation<br>ancienne');
});
