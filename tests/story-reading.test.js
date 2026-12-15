import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isStoryParticipant, filterStory, storyDay, storyReading, visibleMission } from '../assets/js/features/story-reading.js';

test('La Trame et le rappel sur la table excluent les missions masquées et supprimées', () => {
  assert.equal(visibleMission({}, false), true);
  assert.equal(visibleMission({ visibleJoueurs:true }, false), true);
  assert.equal(visibleMission({ visibleJoueurs:false }, false), false);
  assert.equal(visibleMission({ visibleJoueurs:false }, true), true);
  assert.equal(visibleMission(undefined, true), false);
});

test('une délégation ne permet pas de désinscrire le propriétaire d’un groupe', () => {
  const people = [{id:'a',uid:'p',controlDelegates:['d']}];
  assert.equal(isStoryParticipant({charId:'a',uid:'p'},'d',people),false);
  assert.equal(isStoryParticipant({charId:'a',uid:'d'},'d',people),true);
  assert.equal(isStoryParticipant({charId:'a',uid:'d'},'p',people),false);
  assert.equal(isStoryParticipant({charId:'a'},'d',people),false);
  assert.equal(isStoryParticipant({charId:'a'},'p',people),true);
  assert.equal(isStoryParticipant({uid:'p'},'p',people),true);
});

test('La Trame lit les groupes de quête actuels sans altérer la mission stockée', () => {
  const mission = {id:'m1', groupes:[{nom:'Ancien'}], participants:['old'], groupesMigrated:true};
  const alice = {charId:'a', nom:'Alice'};
  const [item] = storyReading([mission], [
    {missionId:'m1', titre:'Les oubliés', reussite:0, participants:[alice]},
    {missionId:'m2', titre:'Voisins', participants:[{charId:'z'}]},
    {missionId:'m1', titre:'Nord', participants:[alice,{charId:'b'}]},
  ]);
  assert.deepEqual(item.participants,[alice,{charId:'b'}]);
  assert.equal(item.groupes[0].reussite,0);
  assert.deepEqual(filterStory([item],{search:'OUBLIES'}),[item]);
  assert.deepEqual(filterStory([item],{search:'voisins'}),[]);
  assert.deepEqual(mission.participants,['old']);
});

test('recherche de mission : personnages actuels et anciennes inscriptions, pas les identifiants', () => {
  const people = new Map([['c2',{id:'c2',nom:'Léandre'}]]);
  const a = { participants:['c2'] };
  const b = { participants:[{charId:'c2',nom:'Ancien nom'}] };
  const c = { participants:[{nom:'Méloé'}] };
  const d = { participants:[null], groupes:[null] };
  const search = term => filterStory([a,b,c,d],{search:term},people);
  assert.deepEqual(search('leandre'),[a,b]);
  assert.deepEqual(search('Meloe'),[c]);
  assert.deepEqual(search('c2'),[]);
  assert.deepEqual(search('ancien nom'),[]);
});

test('Les anciens groupes non migrés restent lisibles, sans ressusciter un groupe migré supprimé', () => {
  const old = {id:'m2', groupes:[{nom:'Anciens'}], participants:['old']};
  const [a,b] = storyReading([old,{...old,id:'m3',groupesMigrated:true}],[]);
  assert.equal(a,old);
  assert.deepEqual(b.groupes,[]);
  assert.deepEqual(b.participants,[]);
});

test('Les dates narratives restent libres et les dates ISO sont aussi cherchables en français', () => {
  assert.equal(storyDay('Jour 8'),'Jour 8');
  assert.equal(storyDay('2026-02-31'),'2026-02-31');
  const m = {date:'2026-03-16'};
  for (const search of ['2026-03-16', '16 mars']) assert.deepEqual(filterStory([m],{search}),[m]);
});
