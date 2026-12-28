import test from 'node:test';
import assert from 'node:assert/strict';
import { changeRecovery, previewRecovery, projectRecoveries, recoveryDetails } from '../assets/js/shared/stats-recovery.js';
import { aggregateVttRollDetails } from '../assets/js/shared/stats-analysis.js';
import { aggregateSessionBuckets, statsSessionGroups } from '../assets/js/shared/stats-session-groups.js';

const day = '2026-07-14', target = day+'__session';
const from = new Date(day+'T20:00:00').getTime(), to = from+3600000;
const skill = { rolls:2,trackedRolls:2,naturalTotal:21,resultTotal:19,crits:1,fumbles:1 };
function fixture() {
  const part = { skills:{ Acrobaties:{...skill} } };
  const existing = { combat:{dmgDealt:3} };
  return { chars:{ a:{ name:'A',skills:{Acrobaties:{...skill}},byDate:{[day]:part},bySession:{[target]:existing} } } };
}
const roll = (id,createdAt = from,raw = 20) => ({
  id,type:'roll',characterId:'a',rollSkill:'Acrobaties',createdAt,rollRaw:raw,rollResult:raw-1,
});

test('créneau semi-ouvert : seuls les jets publics hors séance sont rattachés, une seule fois', () => {
  const data = fixture(), before = structuredClone(data);
  const a = roll('a'), b = roll('b',to,1);
  const ignored = ['simulated','gmOnly','statsExcluded','actionUndone','statsSessionKey'].map(k => ({ ...a,id:k,[k]:true }));
  ignored.push({...a,id:'parent',statsActionId:'sort',actionUndone:true},{...a,id:'lié',effectOf:'sort'});
  const { recovery:r,assigned,actors } = previewRecovery(data,[],[a,b,a,roll('z',from-1),...ignored],{from,to,target});
  assert.equal(assigned,1);
  assert.equal(actors.get('a'),1);
  assert.equal(r.count,1);
  const view = projectRecoveries(data,[r,r]);
  assert.deepEqual(view.applied,[r]);
  const c = view.data.chars.a;
  assert.equal(c.byDate[day].skills.Acrobaties.resultTotal,0);
  assert.equal(c.bySession[target].skills.Acrobaties.naturalTotal,20);
  assert.equal(c.bySession[target].combat.dmgDealt,3);
  assert.deepEqual(aggregateSessionBuckets(c,[day,target]),aggregateSessionBuckets(data.chars.a,[day,target]));
  assert.deepEqual(data,before);
  assert.deepEqual(projectRecoveries(data,[]).data,before);
  const original = aggregateVttRollDetails([a,b]);
  assert.equal(recoveryDetails(original,day,[r]).byCharacter.a.skills.Acrobaties.hist[19],0);
  assert.equal(recoveryDetails(null,target,[r]).byCharacter.a.skills.Acrobaties.hist[19],1);
  assert.equal(original.byCharacter.a.skills.Acrobaties.hist[19],1);
});

test('nouvelle séance à cheval sur deux dates : les deux jours sans autres jets disparaissent du bilan', () => {
  const d2 = '2026-07-15', midnight = new Date(d2+'T00:00:00').getTime();
  const a = { ...roll('1',midnight-1), statsDayKey:day };
  const b = { ...roll('2',midnight,1), statsDayKey:d2 };
  const part = (n,crit) => ({skills:{Acrobaties:{rolls:1,crits:crit,fumbles:1-crit,trackedRolls:1,naturalTotal:n,resultTotal:n-1}}});
  const data = { chars:{ a:{byDate:{[day]:part(20,1),[d2]:part(1,0)}} } };
  const { recovery:r } = previewRecovery(data,[],[a,b],{from:midnight-3600000,to:midnight+3600000});
  const recovered = projectRecoveries(data,[r]).data;
  assert.deepEqual(statsSessionGroups(recovered).keys,[r.target]);
  assert.equal(recovered.sessions[r.target].startedAt,midnight-3600000);
  assert.deepEqual(recovered.chars.a.bySession[r.target].skills.Acrobaties,skill);
  assert.deepEqual(projectRecoveries(data,[]).data,data);
});

test('combat : auteur et cible ensemble, soin, sauvegarde et sorts ; pas de transfert si la cible disparaît', () => {
  const attack = { attacks:1,hits:1,attackRolls:1,attackRollTotal:18,dmgDealt:9,damageEvents:1,damageTotal:9 };
  const taken = { attacksTaken:1,dmgTaken:9,damageTakenEvents:1,damageTakenTotal:9 };
  const part = combat => ({combat,byDate:{[day]:{combat}}});
  const chars = { a:part(attack),b:part(taken) };
  const hit = { type:'attack',id:'hit',createdAt:from,sourceCharacterId:'a',characterId:'b',hitD20:18,hit:true,
    dmgTotal:9, dmgApplied:9, statsDelta:{chars} };
  const castPart = {combat:{spellsCast:1,pmSpent:3,heal:7},spells:{Soin:1}};
  const heal = { type:'cast',id:'cast',createdAt:from+5,sourceCharacterId:'a',
    statsDelta:{chars:{a:{...castPart,byDate:{[day]:castPart}}}}};
  const save = { type:'save',id:'s',statsSave:true,characterId:'b',d20:4,total:7,passed:false,createdAt:from+10 };
  const data = { chars:{
    a:part({...attack,...castPart.combat,biggestHit:9}),b:part({...taken,biggestTaken:9}),
  } };
  data.chars.a.byDate[day].spells = castPart.spells;
  data.chars.b.byDate[day].saves = { rolls:1,passed:0,naturalTotal:4,resultTotal:7,twenties:0,ones:0 };
  const { recovery:r } = previewRecovery(data,[],[hit,heal,save],{from,to});
  assert.equal(r.count,3);
  const updated = projectRecoveries(data,[r]).data;
  assert.equal(updated.chars.a.bySession[r.target].combat.biggestHit,9);
  assert.equal(updated.chars.b.bySession[r.target].combat.biggestTaken,9);
  assert.equal(updated.chars.b.bySession[r.target].saves.resultTotal,7);
  assert.equal(updated.chars.a.bySession[r.target].spells.Soin,1);
  assert.deepEqual(updated.chars.a.byDate,{});
  assert.deepEqual(updated.chars.b.byDate,{});
  delete data.chars.b;
  assert.deepEqual(projectRecoveries(data,[r]),{data,applied:[]});
});

test('les rattrapages chevauchants ou périmés sont refusés sans modifier les fusions', () => {
  const data = fixture();
  const { recovery:r } = previewRecovery(data,[],[roll('r')],{from,to,target});
  const settings = { ids:['c'],sessionMerges:[{keys:['a','b']}] };
  const updated = changeRecovery(settings,r);
  assert.equal(changeRecovery({sessionMerges:[{keys:[day,target]}]},r),null);
  const created=previewRecovery(data,[],[roll('r')],{from,to}).recovery;
  const merged={sessionRecoveries:[created],sessionMerges:[{keys:[target,created.target]}]};
  assert.equal(changeRecovery(merged,created,true),null);
  assert.equal(changeRecovery(updated,{...r,from:to-1,to:to+10}),null);
  assert.equal(changeRecovery(updated,{...r,from:to,to:to+10}).sessionRecoveries.length,2);
  assert.deepEqual(changeRecovery(updated,r,true),{...settings,sessionRecoveries:[]});
  assert.equal(changeRecovery(settings,r,true),null);
  assert.throws(() => previewRecovery(data,[r],[],{from,to}), /recoupe/);
  assert.throws(() => previewRecovery(data,[],[],{from,to:from+13*3600000}), /maximum/);
  data.chars.a.vttLogCutoffs = {[day]:from+5000};
  assert.deepEqual(projectRecoveries(data,[r]).applied,[]);
  assert.throws(() => previewRecovery(data,[],[roll('r')],{from,to,target}),/synchronisés/);
});
