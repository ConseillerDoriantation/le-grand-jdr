import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { setImmediate } from 'node:timers/promises';
import { _esc } from '../assets/js/shared/html.js';
import { avatarSrcOf } from '../assets/js/shared/avatar.js';
import { createEmoteLookup, normalizeEmoteCatalog, sanitizeEmoteName } from '../assets/js/shared/emote-admin.js';
import * as helpers from '../assets/js/shared/achievement-discussion.js';
import * as reactionHelpers from '../assets/js/shared/reaction-people.js';

const source = readFileSync(new URL('../assets/js/features/achievements-discussion.js', import.meta.url), 'utf8')
  .replace(/^import\s+[\s\S]*?from '.*?';\r?\n/gm, '').replace(/^export /gm, '');

function viewer() {
  let slideshow = false, chat = true;
  const calls = [], writes = [], errors = [], reads = [];
  const timers = new Map();
  let timerId = 0;
  const runTimers = () => { for (const [id, fn] of [...timers]) { timers.delete(id); fn(); } };
  const input = { value: '' }, publish = {};
  const badge = {}, button = { title: 'Bravo', dataset: { achReact: '👍' }, setAttribute(key, value) { this[key] = value; }, querySelector: () => badge };
  const emote = { ...button, dataset: { achReact: ':victoire:' }, querySelector: () => null };
  const emoteSearch = Object.assign(new EventTarget(), { value: '' });
  const emoteGrid = { innerHTML: '', contains: node => node === emote };
  const emoteChips = { innerHTML: '' };
  const people = Object.assign(new EventTarget(), { innerHTML: '', querySelector: () => null, contains: () => false });
  const picker = Object.assign(new EventTarget(), { open: false, querySelector: () => ({ focus() {} }) });
  const list = { innerHTML: '', insertAdjacentHTML(_, html) { this.innerHTML += html; } };
  const reactionError = {};
  const form = Object.assign(new EventTarget(), { elements: { comment: input }, querySelector: () => publish });
  const host = Object.assign(new EventTarget(), {
    querySelectorAll: () => [button, emote],
    querySelector: selector => ({
      'form': form, '[data-ach-reaction-people]': people, '[data-ach-reaction-error]': reactionError, '[data-ach-comments]': list,
      '.ach-discussion-emotes': picker, '[data-ach-emote-search]': emoteSearch,
      '[data-ach-emote-grid]': emoteGrid, '[data-ach-emote-chips]': emoteChips,
    }[selector]),
  });
  const overlay = Object.assign(new EventTarget(), { querySelector: sel => sel === '.ach-discussion' ? host : null, isConnected: true, classList: { contains: name => name === 'hf-chat' ? chat : name === 'is-slideshow' && slideshow } });
  const document = Object.assign(new EventTarget(), { hidden: false });
  const subscribe = (kind, path, cb, options) => {
    const call = { kind, path, cb, options, ended: false };
    calls.push(call);
    return () => { call.ended = true; };
  };
  const { achievementDiscussionHtml, bindAchievementDiscussion } = runInNewContext(`${source}\n({ achievementDiscussionHtml, bindAchievementDiscussion });`, {
    ...helpers, ...reactionHelpers, _esc, avatarSrcOf, createEmoteLookup, normalizeEmoteCatalog, sanitizeEmoteName, document, crypto: { randomUUID: () => 'comment-1' },
    setTimeout: fn => { timers.set(++timerId, fn); return timerId; }, clearTimeout: id => { timers.delete(id); },
    STATE: { user: { uid: 'member' }, profile: { pseudo: 'Maëlle' }, adventure: { memberProfiles: { other: { pseudo: 'Léa' } } } },
    getCurrentAdventureId: () => 'game',
    getDocDataSilent: async (col, id) => {
      reads.push(`${col}/${id}`);
      return { emotes: [{ name: 'victoire', aliases: ['gagné'], url: '/images/emotes/victoire.png' }] };
    },
    subscribeRecentWhere: (path, filter, options, cb) => subscribe('reaction', path, cb, { filter, ...options }),
    subscribeRecentCollection: (path, cb, options) => subscribe('comment', path, cb, options),
    saveDoc: async (path, id, fields) => { writes.push(['save', path, id, { ...fields }]); },
    deleteFromCol: async (path, id) => { writes.push(['delete', path, id]); },
    serverTimestampValue: () => 'server-time', notifySaveError: error => errors.push(error),
  });
  return {
    calls, writes, errors, reads, document, overlay, input, list, publish, button, badge, picker, emote, emoteGrid, emoteChips, people,
    html: achievementDiscussionHtml,
    // Par défaut, l'abonnement différé est déclenché tout de suite.
    mount: (item, { wait = true, drafts } = {}) => { bindAchievementDiscussion(overlay, { id: 'public-123', ...item }, drafts); if (wait) runTimers(); },
    runTimers,
    slideshow: (on) => { slideshow = on; overlay.dispatchEvent(new Event('ach-lb-discussion-visibility')); },
    chat: on => { chat = on; overlay.dispatchEvent(new Event('ach-lb-discussion-visibility')); },
    submit: () => form.dispatchEvent(new Event('submit', { cancelable: true })),
    openPicker: () => { picker.open = true; picker.dispatchEvent(new Event('toggle')); },
    searchEmote: query => { emoteSearch.value = query; emoteSearch.dispatchEvent(new Event('input')); },
    click: (target = button) => {
      const event = new Event('click');
      Object.defineProperty(event, 'target', { value: { closest: () => target } });
      host.dispatchEvent(event);
    },
  };
}

test('le récit ne lit pas les commentaires, les changements d’onglet réutilisent les lectures', () => {
  const view = viewer();
  view.chat(false);
  view.mount();
  assert.deepEqual(view.calls.map(c => c.kind), ['reaction']);
  view.chat(true);
  view.chat(false);
  view.chat(true);
  assert.deepEqual(view.calls.map(c => c.kind), ['reaction','comment']);
  view.overlay.dispatchEvent(new Event('ach-lb-teardown'));
  assert.ok(view.calls.every(c => c.ended));
});

test('la discussion d’un haut-fait public est chargée uniquement dans son aperçu ouvert', () => {
  const view = viewer();
  assert.equal(view.html({ id: 'secret-1', secret: true }), '');
  view.mount({ secret: true });
  assert.equal(view.calls.length, 0);
  assert.match(view.html({ id: 'public-123' }), /Réactions[\s\S]+Commentaires/);
  view.mount();
  assert.deepEqual(view.calls.map(({ path, kind }) => `${path}:${kind}`), [
    'achievements/public-123/discussion:reaction', 'achievements/public-123/discussion:comment',
  ]);
  assert.equal(view.calls[1].options.max, helpers.ACH_RECENT_COMMENTS);
  view.slideshow(true);
  assert.ok(view.calls.every(call => call.ended));
  view.slideshow(false);
  assert.equal(view.calls.length, 4);
  view.overlay.dispatchEvent(new Event('ach-lb-teardown'));
  assert.ok(view.calls.every(call => call.ended));
  view.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(view.calls.length, 4);
});

test('parcourir la visionneuse sans s’arrêter sur un haut-fait n’ouvre aucun abonnement', () => {
  const view = viewer();
  view.mount({}, { wait: false });
  assert.equal(view.calls.length, 0);
  view.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(view.calls.length, 0);
  view.overlay.dispatchEvent(new Event('ach-lb-teardown'));
  view.runTimers();
  assert.equal(view.calls.length, 0);

  const staying = viewer();
  staying.mount({}, { wait: false });
  staying.document.hidden = true;
  staying.runTimers();
  assert.equal(staying.calls.length, 0);
  staying.document.hidden = false;
  staying.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(staying.calls.length, 2);
});

test('le sélecteur d’émotes ouvert pendant l’attente se remplit au démarrage de l’abonnement', async () => {
  const view = viewer();
  view.mount({}, { wait: false });
  view.openPicker();
  await setImmediate();
  assert.deepEqual(view.reads, []);
  view.runTimers();
  await setImmediate();
  assert.deepEqual(view.reads, ['world/vtt_emotes']);
  assert.match(view.emoteGrid.innerHTML, /data-ach-react=":victoire:"/);
});

test('les brouillons suivent leur haut-fait jusqu’à la publication, sans stockage ni écriture préalable', async () => {
  const drafts = new Map(), view = viewer();
  view.mount({}, { drafts });
  view.input.value = 'Pas encore fini';
  view.overlay.dispatchEvent(new Event('ach-lb-teardown'));
  assert.equal(view.writes.length,0);
  const other = viewer();
  other.mount({ id:'other' }, { drafts });
  assert.equal(other.input.value,'');
  const back = viewer();
  back.mount({}, { drafts });
  assert.equal(back.input.value,'Pas encore fini');
  back.calls[1].cb([]);
  back.submit();
  back.overlay.dispatchEvent(new Event('ach-lb-teardown'));
  await setImmediate();
  assert.equal(back.writes.length,1);
  assert.equal(drafts.size,0);
});

test('un membre peut publier du texte échappé sans perdre son brouillon ni cumuler ses réactions', async () => {
  const view = viewer(), path = 'achievements/public-123/discussion';
  view.mount();
  const [reactions, comments] = view.calls;
  assert.equal(view.publish.disabled, true);
  view.input.value = '  Bien joué ! ';
  comments.cb([{ id: 'other-1', kind: 'comment', authorId: 'other', text: '<img onerror=alert(1)>' }]);
  assert.equal(view.input.value, '  Bien joué ! ');
  assert.match(view.list.innerHTML, /Léa/);
  assert.match(view.list.innerHTML, /&lt;img onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(view.list.innerHTML, /data-ach-remove-comment/);
  view.submit();
  await setImmediate();
  assert.equal(view.input.value, '');
  reactions.cb([{ id: 'reaction-other', kind: 'reaction', authorId: 'other', emoji: '👍' }]);
  assert.equal(view.badge.textContent, '1');
  assert.equal(view.button['aria-label'], 'Bravo · 1 réaction');
  assert.equal(view.button.title, 'Bravo · Léa');
  assert.match(view.people.innerHTML, /Léa a réagi/);
  view.click();
  await setImmediate();
  reactions.cb([{ id: 'reaction-member', kind: 'reaction', authorId: 'member', emoji: '👍' }]);
  assert.equal(view.button['aria-pressed'], 'true');
  view.click();
  await setImmediate();
  assert.deepEqual(view.writes, [
    ['save', path, 'comment-1', { kind: 'comment', authorId: 'member', text: 'Bien joué !', createdAt: 'server-time' }],
    ['save', path, 'reaction-member', { kind: 'reaction', authorId: 'member', emoji: '👍' }],
    ['delete', path, 'reaction-member'],
  ]);
  assert.deepEqual(view.errors, []);
});

test('les émotes sont chargées à la demande, recherchables et remplacent la réaction existante', async () => {
  const view = viewer();
  view.mount();
  const [reactions] = view.calls;
  reactions.cb([{ id: 'reaction-member', kind: 'reaction', authorId: 'member', emoji: '👍' }]);
  assert.deepEqual(view.reads, []);
  view.openPicker();
  await setImmediate();
  assert.deepEqual(view.reads, ['world/vtt_emotes']);
  assert.match(view.emoteGrid.innerHTML, /<img src="\/images\/emotes\/victoire\.png"/);
  assert.match(view.emoteGrid.innerHTML, /class="ach-discussion-emote-label"[^>]*>victoire<\/span>/);
  view.searchEmote('inconnue');
  assert.match(view.emoteGrid.innerHTML, /Aucune émote trouvée/);
  view.searchEmote('gagné');
  assert.match(view.emoteGrid.innerHTML, /data-ach-react=":victoire:"/);
  view.click(view.emote);
  await setImmediate();
  assert.equal(view.picker.open, false);
  assert.deepEqual(view.writes, [[
    'save', 'achievements/public-123/discussion', 'reaction-member', { kind: 'reaction', authorId: 'member', emoji: ':victoire:' },
  ]]);
  reactions.cb([{ id: 'reaction-member', kind: 'reaction', authorId: 'member', emoji: ':gagne:' }]);
  assert.match(view.emoteChips.innerHTML, /data-ach-react=":victoire:"[^>]*><img/);
  assert.equal(view.emote['aria-pressed'], 'true');
  assert.equal(view.button['aria-pressed'], 'false');
  assert.deepEqual(view.reads, ['world/vtt_emotes']);
  assert.deepEqual(view.errors, []);
});

test('les noms suivent les réactions et leurs alias, sans charger de profils ni voter', async () => {
  const view = viewer();
  view.mount();
  const [reactions] = view.calls;
  reactions.cb([
    { kind: 'reaction', authorId: 'other', emoji: ':gagne:' },
    { kind: 'reaction', authorId: 'member', emoji: ':victoire:' },
    { kind: 'reaction', authorId: 'absent-id', emoji: '👍' },
    { kind: 'reaction', authorId: 'absent-id2', emoji: '<b>' },
    { kind: 'comment', authorId: 'other', emoji: '👍' },
  ]);
  await setImmediate();
  assert.equal(view.people.hidden, false);
  assert.match(view.people.innerHTML, /victoire\.png"[^>]+><\/span>\s*<span>Léa, Maëlle<\/span>/);
  assert.doesNotMatch(view.people.innerHTML, /absent-id|<b>/);
  assert.equal(view.button.title, 'Bravo · Membre de l’aventure');
  reactions.cb([]);
  assert.equal(view.people.hidden, true);
  assert.equal(view.people.innerHTML, '');
  assert.equal(view.button.title, 'Bravo');
  assert.deepEqual(view.reads, ['world/vtt_emotes']);
  assert.deepEqual(view.writes, []);
});

test('une émote déjà utilisée charge son image sans ouvrir le sélecteur', async () => {
  const view = viewer();
  view.mount();
  view.calls[0].cb([{ id: 'reaction-other', kind: 'reaction', emoji: ':victoire:' }]);
  await setImmediate();
  assert.equal(view.picker.open, false);
  assert.match(view.emoteChips.innerHTML, /<img src="\/images\/emotes\/victoire\.png"/);
  assert.match(view.emoteChips.innerHTML, /<img[^>]*><small>/);
  assert.doesNotMatch(view.emoteChips.innerHTML, /ach-discussion-emote-label/);
  assert.ok(view.html({ id: 'public-123' }).indexOf('data-ach-emote-chips') < view.html({ id: 'public-123' }).indexOf('ach-discussion-reactions'));
  view.calls[0].cb([{ id: 'reaction-other', kind: 'reaction', emoji: ':retiree:' }]);
  assert.match(view.emoteChips.innerHTML, /aria-label="retiree"[^>]*><span class="ach-discussion-emote-placeholder"/);
  assert.doesNotMatch(view.emoteChips.innerHTML, /<img/);
});

test('la restauration ne permet pas de sortir du chemin des discussions de hauts-faits', () => {
  assert.equal(helpers.achievementDiscussionCollection('public-123'), 'achievements/public-123/discussion');
  assert.equal(helpers.achievementDiscussionCollection('public-123/other/path'), '');
  for (const path of ['characters/a/discussion', 'achievements/a/other', 'achievements/a/discussion/elsewhere', 'achievements//discussion']) {
    assert.equal(helpers.isAchievementDiscussionCollection(path), false);
  }
  assert.equal(helpers.isAchievementDiscussionCollection('achievements/public-123/discussion'), true);
});
