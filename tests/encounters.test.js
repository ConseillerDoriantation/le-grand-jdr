import test from 'node:test';
import assert from 'node:assert/strict';
import {
  newEncounter, newWave, waveEstimate, encounterFromFile, wavePieces, creatureNames, encounterRewards,
  placementArmorShift, WAVE_LIMIT, WAVES_LIMIT,
} from '../assets/js/shared/encounters.js';

const wolf = {id:'w',nom:'Loup',pvMax:12,force:14,or:'2',
  butins:[{itemId:'skin',nom:'Peau',chance:100,quantite:'1'}],
  armesNaturelles:[{degats:'1d4', toucherAuto:true},{degats:'1d6',degatsFlat:1,toucherAuto:true}]};
const models = new Map([['w',wolf],['h',{id:'h',nom:'Hydre',pvMax:40}]]);
const mod = n => Math.floor((n-10)/2);
const plan = () => {
  const p = newEncounter([wolf]);
  p.name='Sous bois';
  p.waves[0].rows[0].qty=2;
  p.waves.push({...newWave(1),hidden:true,note:'À mi-vie',rows:[{beastId:'w',name:'Loup',qty:1}]});
  return {...p,format:'grimorium-rencontre-1'};
};

test('Un aller-retour du plan garde la préparation et ne réutilise aucun identifiant de vague',()=>{
  const p=plan();
  const next=encounterFromFile(p);
  assert.notEqual(next.id,p.id);
  for (const [i,w] of next.waves.entries()) {
    assert.notEqual(w.id,p.waves[i].id);
    assert.deepEqual({...w,id:0},{...p.waves[i],id:0});
  }
  assert.ok(!JSON.stringify(next).includes('armesNaturelles'));
});

test('Les imports corrompus ou excessifs ne se déploient jamais partiellement',()=>{
  const p=plan();
  assert.equal(encounterFromFile({...p,waves:Array(WAVES_LIMIT+1).fill(p.waves[0])}),null);
  assert.equal(encounterFromFile({...p,items:[{itemId:'x/y',qty:1}]}),null);
  for (const qty of [NaN,0,-1,'1',.5,WAVE_LIMIT+1]) {
    const bad=plan();
    bad.waves[0].rows[0].qty=qty;
    assert.equal(encounterFromFile(bad),null);
    assert.deepEqual(wavePieces(bad.waves[0],models),[]);
  }
  p.waves[0].rows.push({beastId:'absent',qty:1});
  assert.deepEqual(wavePieces(p.waves[0],models),[]);
  assert.equal(waveEstimate(p.waves[0],models,p,mod).label,'Estimation partielle');
  assert.equal(encounterRewards(p,models),null);
});

test('Renforts : numéros disponibles et référence de CA des exemplaires déjà sur scène',()=>{
  const p=plan(), pieces=wavePieces(p.waves[0],models);
  const scene=[{beastId:'w',name:'Loup',caShiftAtPlacement:-3},{beastId:'w',name:'Loup 3'}];
  assert.deepEqual(creatureNames([...pieces,{beastId:'h'}],scene,models),['Loup 2','Loup 4','Hydre']);
  assert.equal(placementArmorShift('w',scene,4),-3);
  assert.equal(placementArmorShift('w',[scene[1]],4),0);
  assert.equal(placementArmorShift('h',scene,4),4);
});

test('La première salve retient une seule attaque par exemplaire et suit les règles de toucher et dégâts',()=>{
  const p=plan();
  const est=waveEstimate(p.waves[0],models,{party:2,hp:13,ca:20},mod);
  assert.deepEqual(est,{hp:24,damage:13,share:.5,unknown:0,missing:0,label:'Très dangereuse'});
  const adjusted=new Map([['w',{...wolf,armesNaturelles:[{degats:'1d6',toucherFlat:2}]}]]);
  assert.equal(waveEstimate(p.waves[0],adjusted,{party:1,hp:40,ca:15},mod).damage,5.5);
  assert.equal(waveEstimate(p.waves[0],new Map([['w',models.get('h')]]),p,mod).unknown,2);
});

test('Un seul tirage inclut les renforts, regroupe les objets garantis et ne modifie pas le plan',()=>{
  const p=plan();
  p.items=[{itemId:'skin',nom:'Peau',qty:3}];
  p.gold=20;
  assert.deepEqual(encounterRewards(p,models),{gold:26,items:[{itemId:'skin',nom:'Peau',qty:6}]});
  p.drops=false;
  assert.deepEqual(encounterRewards(p,new Map()),{gold:20,items:[{itemId:'skin',nom:'Peau',qty:3}]});
});
