import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateSessionBuckets, reviseSessionGroups, sessionMergePreview, statsSessionGroups } from '../assets/js/shared/stats-session-groups.js';

const day = '2026-12-10', key = day + '__a', later = '2026-12-17__b';
const combat = dmg => ({combat:{dmgDealt:dmg, attacks:1, biggestHit:dmg}});
const data = { chars:{
  a:{byDate:{[day]:combat(20)}, bySession:{[key]:combat(12), [later]:combat(30)}},
  b:{bySession:{[key]:combat(14)}},
}};

test('fusion non destructive, hors séance puis direct puis autre date, sans doublon ni record additionné', () => {
  const before = structuredClone(data);
  const settings = { ids:['c'], autre:'conservé' };
  const keys = [key,day,later];
  const merged = reviseSessionGroups(settings, keys);
  const index = statsSessionGroups(data, merged.sessionMerges);
  assert.deepEqual(index.keys, [key]);
  assert.equal(index.primary(day), key);
  assert.equal(index.primary(later), key);
  assert.equal(index.primary('mission:x'), 'mission:x');
  assert.deepEqual(index.expand([day,key,later]),keys);
  assert.deepEqual(aggregateSessionBuckets(data.chars.a,index.expand(index.keys)).combat, {dmgDealt:62,attacks:3,biggestHit:30});
  assert.equal(aggregateSessionBuckets(data.chars.b,index.expand([day])).combat.dmgDealt,14);
  const undone = reviseSessionGroups(merged, keys, true);
  assert.deepEqual(undone,{...settings,sessionMerges:[]});
  assert.deepEqual(statsSessionGroups(data,undone.sessionMerges).keys,[day,key,later]);
  assert.deepEqual(data, before);
});

test('fusion simultanée, doublon et dissociation périmée ne peuvent pas écraser les autres réglages', () => {
  const initial = reviseSessionGroups(null,[key,day]);
  for (const keys of [[day,later],[key],[key,key],['',key]]) assert.equal(reviseSessionGroups(initial,keys),null);
  assert.equal(reviseSessionGroups(initial,[day,key],true),null);
  assert.equal(reviseSessionGroups(initial,[key,day,later],true),null);
  const more = reviseSessionGroups(initial,[later,'other']);
  assert.deepEqual(reviseSessionGroups(more,[later,'other'],true), initial);
  for (const keys of [[key,'inconnue'],[day,day],[]]) assert.equal(statsSessionGroups(data,[{keys}]).keys.length,3);
});

test('ajouter une partie à un bilan existant conserve les sources et refuse une fusion modifiée en parallèle', () => {
  const first = [key,day];
  const initial = reviseSessionGroups({ids:['x']}, first);
  const index = statsSessionGroups(data,initial.sessionMerges);
  const all = index.expand([later,key]);
  const extend = settings => reviseSessionGroups(settings,all,false,[],[first]);
  const result = extend(initial);
  assert.deepEqual(result, {ids:['x'],sessionMerges:[{keys:[later,key,day]}]});
  assert.equal(extend(null),null);
  assert.equal(extend({sessionMerges:[{keys:[day,key]}]}),null);
  assert.equal(reviseSessionGroups(initial,[key,later],false,[],[first]),null);
  assert.deepEqual(reviseSessionGroups(result,all,true),{ids:['x'],sessionMerges:[]});
  // Ne pas effacer une association momentanément absente pour une autre séance.
  const untouched = reviseSessionGroups(initial,['x','y'],false,[first]);
  assert.deepEqual(untouched.sessionMerges,[{keys:first},{keys:['x','y']}]);
});

test('aperçu : la source liée est retenue par défaut, un autre groupe donne un avertissement', () => {
  const session = (key,id,groupId = '') => ({key,groupId,missionId:groupId && 'm',rows:[{id,name:'Même nom'}],total:{rolls:2,dmg:12,heal:7}});
  const rows = [session(day,'a'),session(key,'a','g1')];
  const selection = sessionMergePreview(rows);
  assert.deepEqual(selection.keys,[key,day]);
  assert.equal(selection.players.length,1);
  assert.equal(selection.conflict,false);
  assert.deepEqual([selection.rolls,selection.damage,selection.healing],[4,24,14]);
  rows.push(session(later,'b','g2'));
  const conflict = sessionMergePreview(rows,later);
  assert.equal(conflict.players.length,2);
  assert.equal(conflict.conflict,true);
  assert.equal(conflict.reference.key,later);
  assert.deepEqual(sessionMergePreview([]).keys,[]);
  assert.equal(sessionMergePreview([{...session(day,'a'),group:'Le guet'},{...session(key,'b'),group:'Les Veilleurs'}]).conflict,true);
});

test('moyenne pondérée, jets anciens sans résultat et sauvegardes restent distincts après réunion', () => {
  const parts = {byDate:{[day]:{
    skills:{Soins:{rolls:3,trackedRolls:2,naturalTotal:16}}, saves:{rolls:1,naturalTotal:5},
    spells:{Appel:2},combat:{biggestTaken:10,heal:7},
  }}, bySession:{[key]:{
    skills:{Soins:{rolls:1,trackedRolls:1,naturalTotal:20,resultTotal:22}}, saves:{rolls:2,naturalTotal:18},
    spells:{Appel:1},combat:{biggestTaken:8,heal:2},
  }}};
  const sum = aggregateSessionBuckets(parts,[day,key]);
  assert.deepEqual(sum.skills.Soins,{rolls:4,trackedRolls:3,naturalTotal:36,resultRolls:1,resultTotal:22});
  assert.deepEqual(sum.saves,{rolls:3,naturalTotal:23});
  assert.deepEqual(sum.combat,{biggestTaken:10,heal:9});
  assert.equal(sum.spells.Appel,3);
});
