import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterStory, storyDay, storyReading } from '../assets/js/features/story-reading.js';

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
