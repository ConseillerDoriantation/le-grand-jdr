import test from 'node:test';
import assert from 'node:assert/strict';
import { STATE } from '../assets/js/core/state.js';
import { buildSelect, pendingBuilds } from '../assets/js/features/vtt/vtt-builds.js';
import { tokenVisualChanged, actionSourceChanged } from '../assets/js/features/vtt/vtt-scene-state.js';

const hero = {
  id:'c1', nom:'Nora', uid:'lea', controlDelegates:['sam'],
  activeBuildId:'bow', builds:[{id:'melee', nom:'Contact'}, {id:'bow',name:'Arc <long>'}],
};

test('pupitre et mini-fiche : un choix réservé au MJ, au propriétaire et aux délégués de la fiche', t => {
  const { user, isAdmin } = STATE;
  t.after(() => {
    Object.assign(STATE,{user,isAdmin});
    pendingBuilds.clear();
  });
  STATE.isAdmin = false;
  STATE.user = {uid:'autre'};
  assert.equal(buildSelect(hero),'');
  for (const [uid,mj] of [['lea',false],['sam',false],['autre',true]]) {
    STATE.isAdmin = mj;
    STATE.user = {uid};
    const html = buildSelect(hero);
    assert.match(html,/data-vtt-fn="_vttSwitchCharacterBuild"/);
    assert.match(html,/data-vtt-on="change"/);
    assert.match(html,/value="bow" selected>Arc &lt;long&gt;/);
    assert.match(html,/value="melee">Contact/);
    assert.doesNotMatch(html,/disabled|<svg/);
  }
  pendingBuilds.add(hero.id);
  assert.match(buildSelect(hero),/disabled aria-busy="true"/);
  assert.doesNotMatch(buildSelect({...hero,id:'c2'}), /disabled/);
  assert.equal(buildSelect({...hero,builds:[null,hero.builds[0]]}),'');
  assert.equal(buildSelect({...hero,builds:null}),'');
  assert.equal(buildSelect(null),'');
});

test('la bascule distante actualise le pupitre même entre deux builds identiques', () => {
  assert.equal(tokenVisualChanged(hero,structuredClone(hero)),false);
  assert.equal(tokenVisualChanged(hero,{...hero,activeBuildId:'melee'}),true);
  const other = structuredClone(hero);
  other.builds[0].photo = 'une-autre-photo';
  assert.equal(tokenVisualChanged(hero,other),false);
  other.builds[0].nom = 'Tank';
  assert.equal(tokenVisualChanged(hero,other),true);
});

test('palette : suivre les ressources, objets et sorts du lanceur, pas ses notes', () => {
  const c = {...hero, pm:16, pmActuel:16, garde:1, deck_sorts:[{pm:4}], inventaire:[{nom:'Potion'}]};
  for (const patch of [{pmActuel:2}, {garde:0}, {deck_sorts:[{pm:5}]}, {inventaire:[]},
    {compte:{recettes:[{montant:5}]}}, {activeBuildId:'melee'}]) {
    assert.ok(actionSourceChanged(c,{...c,...patch}));
  }
  assert.equal(actionSourceChanged(c,{...structuredClone(c),notesList:[{texte:'Un indice'}]}),false);
  assert.equal(actionSourceChanged(undefined,undefined),false);
  assert.equal(tokenVisualChanged(c,{...c,pmActuel:2}),true);
  assert.equal(tokenVisualChanged(c,{...c,inventaire:[]}),false);
});
