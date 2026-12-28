import test from 'node:test';
import assert from 'node:assert/strict';
import {characterHistoryPatch,characterMilestones} from '../assets/js/shared/character-history.js';

const a = {id:'a',nom:'Souffle',pm:2}, b = {id:'b',nom:'Boue'};
const pc = {id:'p',niveau:3,deck_sorts:[a,b], relations:[{npcId:'l',nom:'Léon',sent:'ami'}]};
test('les notes et le tri du grimoire sont neutres ; le journal ne duplique pas le contenu', () => {
  const patch = {notesList:['secret'],deck_sorts:[b,{...a,actif:true}]};
  assert.equal(characterHistoryPatch(pc,patch),patch);
  const saved = {...pc,deck_sorts:[{...a,runeV2:{kind:'damage',effect:'instant'}}]};
  const reordered = {deck_sorts:[{...a,runeV2:{effect:'instant',kind:'damage'}}]};
  assert.equal(characterHistoryPatch(saved,reordered),reordered);
  const {parcours} = characterHistoryPatch(pc,{niveau:4,deck_sorts:[b,{...a,pm:5,description:'secret'}],
    relations:[{...pc.relations[0],sent:'neutre',note:'secret'}]},123);
  assert.deepEqual(parcours.map(e => e.kind),['progress','magic','bonds']);
  assert.ok(!JSON.stringify(parcours).includes('secret'));
  assert.equal(pc.niveau,3);
  assert.equal(characterHistoryPatch({...pc,photo:'x'.repeat(940000)},{niveau:4}).parcours,undefined);
});

test('historique borné : ni attribution effacée, ni mission en cours ou masquée', () => {
  const c = {...pc,inventoryHistory:[{type:'receive',at:10,name:'Épée'}]};
  for (let i=4; i<70; i++) Object.assign(c,characterHistoryPatch(c,{niveau:i},100+i));
  assert.equal(c.parcours.length,40);
  const g = {missionId:'m',statut:'terminée',participants:[{charId:'p'}]};
  const events = characterMilestones(c,[g,{...g,participants:[]},{...g,statut:'active'},{...g,missionId:'x'}],
    [{id:'m',titre:'Les dunes'},{id:'x',titre:'Secret',visibleJoueurs:false}]);
  assert.equal(events.length,42);
  assert.equal(events.at(-1).detail,'Les dunes');
});
