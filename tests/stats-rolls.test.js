import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateVttRollDetails, mergeVttRollDetails, aggregateSkillAverages, mergeTrackedCombatStats, mergeTrackedSkillStats,
  normalizeSkillStats, savingThrowStats, statsPeriod, rollFamilies, sumRollSamples,
} from '../assets/js/shared/stats-analysis.js';
import { statsRanking, rollAudit } from '../assets/js/features/stats-fieldbook.js';

const sample = families => sumRollSamples(Object.values(families));

test('un sort de zone : un jet, deux impacts (dont demi-dégâts) et une cible épargnée', () => {
  const attack = {
    type:'attack-multi', id:'a', statsSessionKey:'s1', sourceCharacterId:'mage',
    hitD20:19, hitTotal:24, isCrit:true,
    targets:[
      { hit:true, dmgTotal:12, dmgApplied:4 },
      { hit:false, halfDmg:true, dmgTotal:6, dmgApplied:6 },
      { hit:false, dmgTotal:0 },
    ],
  };
  const details = aggregateVttRollDetails([attack, attack, { ...attack, id:'b', actionUndone:true }]);
  const c = details.byCharacter.mage.combat;
  assert.equal(c.attackActions,1);
  assert.equal(c.hits,1);
  assert.equal(c.attackRollTotal,19);
  assert.equal(c.attackResultTotal,24);
  assert.equal(c.crits,1);
  assert.equal(c.damageEvents,2);
  assert.equal(c.damageTotal,10);
  assert.equal(c.biggestHit,6);
  assert.equal(c.attackHist[18],1);
});

test('sauvegarde : pas de dé inventé pour les immunités, exclusions ou simulations', () => {
  const valid = { type:'save', d20:20, characterId:'target', total:22, passed:true };
  for (const extra of [{ immune:true },{ forcedBreak:true },{ gmOnly:true },{ simulated:true },
    { statsExcluded:true },{ actionUndone:true },{ d20:21 },{ d20:1.5 },{ d20:0 },{ characterId:null },{ total:null }]) {
    assert.equal(savingThrowStats({ ...valid, ...extra }), null);
  }
  const saves = savingThrowStats({ ...valid, type:'concentration-save' });
  assert.equal(saves.passed,1);
  assert.equal(saves.twenties,1);
  const a = sample(rollFamilies({ rolls:1, trackedRolls:1, naturalTotal:19, resultTotal:22, crits:1 }, {}, {}, saves));
  assert.equal(a.rolls,2);
  assert.equal(a.critRate,100);
  assert.equal(a.naturalAvg,19.5);
  assert.equal(a.saveRolls,1);
  assert.equal(a.passed,1);
  assert.equal(sample(rollFamilies({}, {}, {}, saves)).critRate,null);
  const details = aggregateVttRollDetails([valid, { ...valid, statsSave:true, sourceCharacterId:'attacker' }]);
  assert.equal(details.byCharacter.target.saveHist[19],1);
  assert.equal(details.byCharacter.attacker,undefined);
});

test('la touche automatique conserve les dégâts sans ajouter de jet ou de réussite', () => {
  const d = aggregateVttRollDetails([{
    type:'attack', autoHit:true, hit:true, sourceCharacterId:'a', hitD20:20, isCrit:true,
    hitTotal:32, dmgTotal:12, dmgApplied:5,
    statsDelta:{ chars:{ a:{ combat:{ attacks:1, hits:1, attackRolls:1, attackRollTotal:20, crits:1 } } } },
  }]).byCharacter.a.combat;
  assert.equal(d.damageTotal,5);
  assert.equal(d.attackActions,0);
  assert.equal(d.attackRolls,0);
  const before = { attacks:2, hits:1, attackRolls:2, attackRollTotal:21, crits:1, fumbles:1 };
  const after = mergeTrackedCombatStats(before, d);
  assert.equal(after.attacks,1);
  assert.equal(after.hits,0);
  assert.equal(after.attackRollTotal,1);
  assert.equal(after.crits,0);
  assert.equal(after.fumbles,1);
});

test('compétences, artisanat et forge : ne pas confondre un test par discipline et un jet libre', () => {
  const skill = { type:'roll', characterId:'a', rollSkill:'Perception', rollRaw:17, rollResult:21 };
  const craft = { type:'craft', characterId:'a', d20:3, total:8 };
  const result = aggregateVttRollDetails([
    skill, { ...skill, rollSkill:'Force', rollKind:'ability', rollRaw:10 },
    { ...skill, rollSkill:'' }, { ...skill, rollRaw:0 }, { ...skill, rollRaw:1.9 },
    { ...skill, rollRaw:true }, { ...skill, rollRaw:21 }, { ...skill, simulated:true },
    { ...skill, gmOnly:true }, { ...skill, actionUndone:true }, { ...skill, statsExcluded:true },
    { ...craft, statLabel:'Artisanat (INT)' }, { ...craft, statLabel:'Forge · Épées' },
  ]);
  assert.equal(result.relevantLogs,4);
  const { skills } = result.byCharacter.a;
  assert.deepEqual(Object.keys(skills),['Perception','Force','Artisanat','Forge · Épées']);
  assert.equal(skills.Perception.naturalTotal,17);
});

test('un dé naturel sans résultat ne transforme pas une autre moyenne en zéro', () => {
  const skills = aggregateSkillAverages([{ perSkill:[
    normalizeSkillStats('Saut',{rolls:5,trackedRolls:3,naturalTotal:34}),
    normalizeSkillStats('Saut',{rolls:1,trackedRolls:1,naturalTotal:5,resultTotal:0}),
    normalizeSkillStats('Saut',{rolls:1,trackedRolls:1,naturalTotal:17,resultTotal:18}),
  ] }]);
  const a = sample(rollFamilies(skills));
  assert.equal(a.rolls,7);
  assert.equal(a.trackedRolls,5);
  assert.equal(a.naturalAvg,11.2);
  assert.equal(a.resultTrackedRolls,2);
  assert.equal(a.resultAvg,9);
  assert.equal(skills.perSkill[0].resultAvg,9);
  assert.equal(normalizeSkillStats('Saut',{rolls:1,trackedRolls:1,naturalTotal:6}).resultAvg,null);
});

test('les quatre familles sont additionnées une fois, avec leur propre couverture', () => {
  const attacks = { attacks:4, attackRolls:3, attackRollTotal:30, attackResultRolls:1, attackResultTotal:15 };
  const spells = { rolls:1, naturalTotal:1, resultTotal:1, resultRolls:1, fumbles:1 };
  const saves = { rolls:2, naturalTotal:22, resultTotal:26, passed:1 };
  const f = rollFamilies({ rolls:3, trackedRolls:1, naturalTotal:15, resultTotal:18 }, attacks, spells, saves);
  const a = sample(f);
  assert.equal(a.rolls,10);
  assert.equal(a.trackedRolls,7);
  assert.equal(a.resultTrackedRolls,5);
  assert.equal(a.naturalAvg,9.7);
  assert.equal(a.resultAvg,12);
  assert.equal(a.fumbleRate,13);
  assert.equal(a.saveRolls,2);
  assert.match(rollAudit([{ families:f, actionAverages:a }], [{ total:{ rolls:8 } }]), /écart de 2 jets/);
});

test('un extrait de journal ne réduit jamais un record ni ne reconstitue un histogramme à la règle de trois', () => {
  const old = { attacks:30, biggestHit:42, attackRolls:18, attackRollTotal:200, attackResultRolls:16, attackResultTotal:244 };
  const log = { attackActions:2, attackRolls:2, attackRollTotal:23, attackResultRolls:2, attackResultTotal:31, biggestHit:10, damageEvents:2 };
  const m = mergeTrackedCombatStats(old,log);
  assert.equal(m.biggestHit,42);
  assert.equal(m.attackRollTotal,200);
  assert.equal(m.attackResultTotal,244);
  const sk = mergeTrackedSkillStats({ rolls:3, trackedRolls:2, naturalTotal:18, resultTotal:30 },
    { trackedRolls:4, naturalTotal:40, resultTotal:46, hist:[4] });
  assert.equal(sk.trackedRolls,2);
  assert.equal(sk.naturalTotal,18);
  assert.equal(sk.hist[0],0);
  assert.equal(normalizeSkillStats('Saut',{ rolls:2, trackedRolls:3, naturalTotal:25 }).naturalAvg,null);
});

test('groupes et participation sont indépendants ; jamais de tri lexical sur les clés VTT', () => {
  const keys = ['s2','s20','s1','empty'];
  const ctx = { keys, players:new Set(['a']), groupOf:key => key === 's2' ? 'g1' : 'g2',
    rowsFor:key => key === 'empty' ? [] : [{ id:key === 's1' ? 'b' : 'a' }] };
  assert.equal(statsPeriod(ctx).scope,null);
  assert.deepEqual(statsPeriod(ctx).sessions,['s2','s20']);
  assert.deepEqual(statsPeriod({ ...ctx, groups:new Set(['g2']) }).scope,['s20']);
  assert.deepEqual(statsPeriod({ ...ctx, groups:new Set(['g2']) }).grouped,['s20','s1','empty']);
  assert.deepEqual(statsPeriod({ ...ctx, dates:['s20','s1','s2'] }).scope,['s2','s20']);
  assert.deepEqual(statsPeriod({ ...ctx, groups:new Set(['g1']), dates:['s20'] }).scope,[]);
  assert.deepEqual(statsPeriod({ ...ctx, dates:[] }).sessions,[]);
});

test('classement : présence réelle, égalités et score sans double division', () => {
  const row = (id, dmgDealt, impact) => ({ id, name:id, impact, combat:{ dmgDealt }, actionAverages:{} });
  const rows = [row('a',100,70), row('b',14,84), row('c',10,null), row('d',2,45)];
  const sessions = [
    { key:'x', rows:[row('a',20), row('b',14), row('d',2)] },
    { key:'y', rows:[row('a',8)] },
  ];
  const rank = (key, dir, perSession = true) => statsRanking({ rows, sessions, labels:{}, sort:{key,dir}, perSession }).items;
  assert.deepEqual(rank('dmg',-1).map(r => [r.id, r.rank, r.value]),
    [['a',1,14],['b',1,14],['d',3,2],['c',null,null]]);
  assert.equal(rank('dmg',-1,false)[0].value, 100);
  assert.deepEqual(rank('impact',1).map(r => r.value), [45,70,84,null]);
  assert.deepEqual(rank('dmg',-1)[0].played,['x','y']);
});

test('audit : distingue jets datés, dés connus, résultats et histogramme', () => {
  const families = rollFamilies({ rolls:4, trackedRolls:2, resultRolls:1, naturalTotal:22, resultTotal:0 });
  const rows = [{ families, actionAverages:sample(families) }];
  const html = rollAudit(rows, [{ total:{ rolls:2 } }]);
  assert.match(html, /Tous les jets<\/th><td>4<\/td>/);
  assert.deepEqual([...html.matchAll(/<td aria-label="([^"]+)"/g)].slice(0, 3).map(m => m[1]),
    ['2 sur 4 (50 %)', '1 sur 4 (25 %)', '0 sur 4 (0 %)']);
  assert.match(html, /Attaques<\/th><td>0<\/td><td>—<\/td>/);
  assert.match(html, /écart de 2 jets/);
  assert.doesNotMatch(rollAudit(rows,[{ total:{ rolls:4 } }]), /stx-discrepancy/);
});

test('un résumé antérieur à une annulation ne ressuscite pas un record impossible', () => {
  const old = { attacks:2, damageTotal:48, damageEvents:2, biggestHit:40 };
  const one = { attacks:1, dmgDealt:8, damageEvents:1, damageTotal:8, biggestHit:40 };
  const after = mergeTrackedCombatStats(one, old);
  assert.equal(after.damageEvents, 1);
  assert.equal(after.damageTotal,8);
  assert.equal(after.biggestHit,8);
  assert.equal(mergeTrackedCombatStats({dmgDealt:0, biggestHit:40},old).biggestHit,0);
  assert.equal(mergeTrackedCombatStats({dmgTaken:0, biggestTaken:50}).biggestTaken,0);
});

test('une annulation et un ancien résumé ne réintroduisent pas les soins ni les faces impossibles', () => {
  const log = { supplementalRolls:1, supplementalNaturalTotal:20, supplementalHist:[...Array(19).fill(0),1] };
  const removed = mergeTrackedCombatStats({ spellsCast:0, supplementalRolls:0, supplementalNaturalTotal:0 },log);
  assert.equal(removed.supplementalRolls,0);
  assert.equal(removed.supplementalHist[19],0);
  assert.equal(mergeTrackedCombatStats({spellsCast:1},log).supplementalRolls,1);
  assert.equal(mergeTrackedCombatStats({},log).supplementalRolls,1);
  const saves = rollFamilies({}, {}, {}, {rolls:2,naturalTotal:39,hist:[1]});
  assert.equal(saves.saves.hist[0],0);
  assert.equal(saves.saves.trackedRolls,2);
});

test('même compétence sur plusieurs séances : les bonus manquants ne valent pas zéro', () => {
  const part = values => ({ byCharacter:{ a:{ skills:{ Médecine:values } } } });
  const merge = (...parts) => mergeVttRollDetails(parts).byCharacter.a.skills.Médecine;
  const missing = part({ trackedRolls:2, naturalTotal:22 });
  const present = part({ trackedRolls:1, naturalTotal:11, resultTotal:15 });
  const zero = part({ trackedRolls:1, naturalTotal:2, resultTotal:0 });
  for (const raw of [merge(missing,present), merge(present,missing)]) {
    const v = normalizeSkillStats('Médecine', mergeTrackedSkillStats({ rolls:3 },raw));
    assert.equal(v.trackedRolls,3);
    assert.equal(v.naturalAvg,11);
    assert.equal(v.resultRolls,1);
    assert.equal(v.resultAvg,15);
  }
  const both = merge(part(merge(missing,present)),zero);
  assert.equal(normalizeSkillStats('Médecine',{rolls:4,...both}).resultAvg,7.5);
  const local = { rolls:4, trackedRolls:4, naturalTotal:35, resultRolls:3, resultTotal:36 };
  const joined = normalizeSkillStats('Médecine',mergeTrackedSkillStats(local,both));
  assert.equal(joined.resultAvg,12);
  assert.equal(joined.resultRolls,3);
});

test('une attaque de zone n’est jamais assimilée à un impact unique pour compléter un record', () => {
  const multiple = { attacks:1, damageEvents:2, damageTotal:11, dmgDealt:11 };
  assert.equal(mergeTrackedCombatStats(multiple, {}).biggestHit, 0);
  assert.equal(mergeTrackedCombatStats({ ...multiple, damageEvents:1 }, {}).biggestHit, 11);
  const known = { ...multiple, dmgDealt:61, damageTotal:61, biggestHit:29 };
  const partial = { damageEvents:2, damageTotal:11, biggestHit:7, attackActions:1 };
  assert.equal(mergeTrackedCombatStats(known, partial).biggestHit, 29);
});

test('un unique impact prouvé corrige aussi un ancien maximum trop bas, sans extrapoler un historique partiel', () => {
  const combat = { attacks:3, damageEvents:1, damageTotal:34, dmgDealt:34, biggestHit:19 };
  assert.equal(mergeTrackedCombatStats(combat).biggestHit, 34);
  assert.equal(mergeTrackedCombatStats({ ...combat, dmgDealt:40 }).biggestHit, 19);
  assert.equal(mergeTrackedCombatStats({ ...combat, damageEvents:2 }).biggestHit, 19);
  const zone = { attackActions:3, damageEvents:2, damageTotal:34, biggestHit:22 };
  assert.equal(mergeTrackedCombatStats(combat, zone).biggestHit, 22);
});

test('le classement par impact conserve les scores provisoires après les candidats, sans leur attribuer de rang', () => {
  const entrant = (id,impact,impactEligible) => ({ id,name:id,impact,impactEligible,combat:{},actionAverages:{} });
  const rows = [entrant('A',170,false),entrant('B',80,true),entrant('C',80,true),entrant('D',null,false)];
  const { items } = statsRanking({ rows, sessions:[], labels:{}, sort:{ key:'impact', dir:-1 } });
  assert.deepEqual(items.map(item => [item.id,item.rank]), [['B',1],['C',1],['A',null],['D',null]]);
});
