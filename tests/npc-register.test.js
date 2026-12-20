import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { _esc } from '../assets/js/shared/html.js';

// Exercer les fonctions de la page, sans monter l'application ni ouvrir Firebase.
const source = readFileSync(new URL('../assets/js/features/npcs.js', import.meta.url), 'utf8');
function load(names, env) {
  const methods = names.map(name => {
    const definition = source.match(new RegExp('(?:async )?function ' + name + '\\([\\s\\S]*?\\n\\}'));
    assert.ok(definition, name);
    return definition[0];
  });
  return runInNewContext(methods.join('\n') + '\n({' + names.join(',') + '})', env);
}

test('registre : les récents reflètent les noms actuels et respectent les fiches masquées ou supprimées', () => {
  const recent = ['active', 'efface', 'masque', 'a', 'b', 'c', 'd'];
  const env = {
    STATE:{ isAdmin:true }, _npcView:'player', _activeId:'active',
    _npcs:recent.filter(id => id !== 'efface').map(id => ({
      id, nom:id === 'a' ? 'Renommé <1>' : id, embauchable:id !== 'masque',
    })),
    _esc, _npcUiIcon:() => '', getRecentNavigation:() => recent.map(id => ({ type:'npc', id, title:'Ancien' })),
  };
  const api = load(['_npcIsPlayerView','_renderNpcRecents'], env);
  const html = api._renderNpcRecents();
  assert.deepEqual([...html.matchAll(/data-id="([^"]+)"/g)].map(m => m[1]), ['a','b','c']);
  assert.match(html, /Renommé &lt;1&gt;/);
  assert.doesNotMatch(html, /Ancien|<img/);
  env._npcView = 'mj';
  assert.match(api._renderNpcRecents(), /data-id="masque"/);
});

test('registre : les onglets et le lien profond respectent le rôle et la fiche de destination', () => {
  const env = {
    STATE:{ isAdmin:false }, _npcView:'mj', _activeId:'a', _npcSheetTab:'bastion',
    NPC_ROUTE_ALIASES:{ dossier:'fiche' }, NPC_ROUTE_SHEET_TABS:['fiche','combat','sorts','relations','bastion'],
    _npcs:[{ id:'a', niveau:3, passif:'Forgeron' },{ id:'b', niveau:2 }],
    _affiniteNiveau:n => n.niveau, isFeatureEnabled:() => true,
  };
  const { _npcRouteSub:route } = load(['_npcIsPlayerView','_npcBastionAvailable','_npcAllowedTab','_npcRouteSub'], env);
  assert.equal(route('a'), 'a/bastion');
  assert.equal(route('b'), 'b/fiche');
  assert.equal(route('b','relations'), 'b/relations');
  assert.equal(route('b','combat'), 'b/fiche');
  env.STATE.isAdmin = true;
  assert.equal(route('b','combat'), 'b/combat');
  assert.equal(route('b'), 'b/bastion');
  env.isFeatureEnabled = () => false;
  assert.equal(route('a'), 'a/fiche');
});

function journal() {
  const npc = { id:'a', affinite:{ mode:'valeur', valeur:42, historique:[{ texte:'Retour', delta:5 }] } };
  const input = { value:'  Marché conclu  ', dataset:{ npcId:'a' } };
  const writes = [];
  const env = {
    _npcs:[npc], _activeId:'a', _npcPageScope:'campagne:mj', _histEditDelta:12,
    _npcEventsPending:new Set(), _npcEventDrafts:new Map([['a',{ text:input.value, delta:12 }]]),
    document:{ getElementById:() => input, querySelector:() => null },
    _npcIsPlayerView:() => false, _affiniteMode:n => n.affinite.mode,
    _affiniteNiveau:() => 3, _niveauFromValeur:score => score > 50 ? 4 : 3,
    _npcFlashSaved() {}, _refreshActivePanel() {}, _refreshList() {}, showNotif() {},
    trySave:async (...args) => { writes.push(args); return true; },
  };
  const api = load(['_npcAddRelationEvent','_withValeurDelta'], env);
  return { npc, env, writes, submit:() => api._npcAddRelationEvent({ dataset:{ id:npc.id } }), edit:api._withValeurDelta };
}

test('journal : un double envoi ne cumule les points libres qu’une fois et modifier ne recompte pas le gain', async () => {
  const { npc, env, writes, submit, edit } = journal();
  await Promise.all([submit(), submit()]);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].slice(0, 2), ['npcs', 'a']);
  assert.equal(npc.affinite.valeur, 54);
  assert.equal(npc.affinite.niveau, 4);
  assert.equal(npc.affinite.historique.length, 2);
  assert.equal(npc.affinite.historique[1].texte, 'Marché conclu');
  assert.equal(env._npcEventDrafts.size, 0);
  const replacement = edit(npc, npc.affinite, -3 - npc.affinite.historique[1].delta);
  assert.equal(replacement.valeur, 39);
  assert.equal(replacement.niveau, 3);
});

test('journal : mode direct, échec de sauvegarde et brouillons isolés', async () => {
  const { npc, env, submit } = journal();
  npc.affinite.mode = 'groupe';
  env._npcEventDrafts.set('b', { text:'Autre', delta:0 });
  env.trySave = async () => false;
  await submit();
  assert.equal(npc.affinite.historique.length, 1);
  assert.equal(env._npcEventDrafts.size, 2);
  assert.equal(env._npcEventsPending.size, 0);
  env.trySave = async () => true;
  const saving = submit();
  env._activeId = 'b';
  await saving;
  assert.equal(npc.affinite.valeur, 42);
  assert.equal(npc.affinite.historique.length, 2);
  assert.deepEqual([...env._npcEventDrafts.keys()], ['b']);
});
