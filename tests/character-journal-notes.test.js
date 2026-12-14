import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const tabs = readFileSync(new URL('../assets/js/features/characters/tabs.js', import.meta.url), 'utf8');
const journal = readFileSync(new URL('../assets/js/features/characters/journal.js', import.meta.url), 'utf8');
const noteSaving = tabs.slice(tabs.indexOf('export function syncCharNotes'), tabs.indexOf('export async function deleteNote'));
const inlineFlush = journal.slice(journal.indexOf('async function _flushOpenNote'), journal.indexOf('function _editInlineNote'));
const inlineSave = journal.slice(journal.indexOf('async function _csV3SaveOpenNote'), journal.indexOf('function _refreshNoteOverview'));

function setup({ mounted = true, persist = async () => true } = {}) {
  const note = { titre: 'Nouvelle note', contenu: '', categorie: 'lore' };
  const character = { id: 'hero', notesList: [note] };
  const active = { ...character, notesList: [{ ...note }] };
  const title = { value: 'Le passage secret' };
  const content = { value: '<p>La porte est derrière la tapisserie.</p>' };
  const editor = { isConnected: true, querySelector: key => key === '.ql-editor' && mounted ? {} : null };
  const writes = [], previews = [], toasts = [];
  const document = {
    getElementById: id => id === 'note-title-0' ? title : null,
    querySelector: selector => selector === '[data-rtq-id="note-area-0"]' ? editor : null,
  };
  const charSession = { getCurrentChar: () => character, getCanEditChar: () => true };
  const trySave = async (collection, id, patch) => {
    assert.equal(collection, 'characters');
    assert.equal(id, character.id);
    writes.push(structuredClone(patch.notesList));
    return persist();
  };
  const fns = new Function('document', 'STATE', 'charSession', 'trySave', 'getQuillHtml', 'markQuillSaved', 'showNotif', '_refreshNoteOverview', `
    ${noteSaving.replace(/^export /gm, '')}
    let _openNote = 0;
    ${inlineFlush}
    ${inlineSave}
    return { saveNote, _csV3SaveOpenNote };
  `)(document, { activeChar: active }, charSession, trySave, () => content.value, () => {},
    msg => toasts.push(msg), (idx, saved) => previews.push([idx, saved]));
  return { ...fns, title, content, character, active, writes, previews, toasts };
}

test('le premier clic sur Enregistrer persiste le titre et le contenu ensemble', async () => {
  const s = setup();
  await s._csV3SaveOpenNote();
  const expected = { titre: s.title.value, contenu: s.content.value, categorie: 'lore' };
  assert.deepEqual(s.writes, [[expected]]);
  assert.deepEqual(s.active.notesList, [expected]);
  assert.deepEqual(s.previews, [[0, expected]]);
  assert.equal(s.toasts.length, 1);
});

test('le titre peut être enregistré même si Quill n’est pas encore chargé', async () => {
  const s = setup({ mounted: false });
  s.character.notesList[0].contenu = '<p>Texte à conserver</p>';
  await s._csV3SaveOpenNote();
  assert.equal(s.writes[0][0].titre, s.title.value);
  assert.equal(s.writes[0][0].contenu, '<p>Texte à conserver</p>');
});

test('un échec ne confirme pas l’écriture et laisse le brouillon en place', async () => {
  const s = setup({ persist: async () => false });
  await s._csV3SaveOpenNote();
  assert.equal(s.character.notesList[0].titre, 'Nouvelle note');
  assert.equal(s.title.value, 'Le passage secret');
  assert.equal(s.toasts.length, 0);
  assert.equal(s.previews.length, 0);
});

test('en quittant la note, une écriture refusée fournit le brouillon et sa référence sans muter la fiche', async () => {
  const s = setup({ persist:async () => false });
  let draft;
  assert.equal(await s.saveNote(0, { silent:true, onFailure:value => { draft = value; } }), false);
  assert.equal(draft.idx, 0);
  assert.equal(draft.note.titre, s.title.value);
  assert.equal(draft.note.contenu, s.content.value);
  assert.equal(draft.note.categorie, 'lore');
  assert.equal(draft.original.titre, 'Nouvelle note');
  assert.deepEqual(s.character.notesList, [draft.original]);
  assert.equal(s.writes.length, 1);
});

test('une autosauvegarde en vol ne peut pas écraser le titre saisi juste après', async () => {
  let release;
  const firstWrite = new Promise(resolve => { release = resolve; });
  const s = setup({ persist: () => firstWrite });
  const auto = s.saveNote(0, { silent: true });
  s.title.value = 'Titre final';
  const manual = s._csV3SaveOpenNote();
  release(true);
  await Promise.all([auto, manual]);
  assert.deepEqual(s.writes.map(notes => notes[0].titre), ['Le passage secret', 'Titre final']);
  assert.equal(s.character.notesList[0].titre, 'Titre final');
});
