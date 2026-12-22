import test from 'node:test';
import assert from 'node:assert/strict';
import {
  accuracyRoll, adjustment, castNeedsRoll, effectEstimate, hitExpression, techniqueAccuracy, resolutionMode, resolutionPosition,
} from '../assets/js/features/vtt/vtt-resolution.js';

test('mode de résolution : avantage et désavantage s’annulent quel que soit leur ordre', () => {
  const adv = { hasAdv:true }, dis = { hasDis:true };
  assert.equal(resolutionMode({}, 'normal', adv).mode, 'adv');
  assert.equal(resolutionMode({ isHeal:true }, 'normal', {}, dis).mode, 'dis');
  assert.equal(resolutionMode({}, 'adv', adv).mode, 'adv');
  assert.equal(resolutionMode({}, 'dis', adv).mode, 'normal');
  assert.equal(resolutionMode({}, 'adv', {}, dis).cancelled, true);
  assert.deepEqual(resolutionMode({}, 'normal', dis, adv),
    { mode:'normal', hasAdv:true, hasDis:true, cancelled:true });
  assert.equal(resolutionMode({ isEnchant:true }, 'dis', adv).mode, 'dis');
  assert.equal(resolutionMode({ autoHit:true }, 'adv', adv).mode, 'normal');
});

test('le jet naturel ne dépend pas des d20 ajoutés ou retirés', () => {
  const values = [1,17,19,4];
  const normal = accuracyRoll({mode:'adv',extra:-2},()=>values.shift());
  assert.deepEqual(normal,{first:1,second:17,natural:17,extras:[19,4],delta:-23});
  const fixed = accuracyRoll({mode:'dis',extra:1,simulation:{hit:[20,1],extra:[16]}},()=>assert.fail('jet imprévu'));
  assert.equal(fixed.natural,1);
  assert.equal(fixed.delta,16);
  assert.equal(hitExpression(3,-2),'1d20 − 2d20 + 3');
  assert.equal(hitExpression(-1,1),'1d20 + 1d20 − 1');
});

test('la touche automatique n’invente pas de d20 dans le journal', () => {
  const roll = accuracyRoll({autoHit:true,mode:'adv',extra:1},()=>assert.fail('jet automatique'));
  assert.deepEqual(roll,{first:null,second:null,natural:null,extras:[],delta:0});
  assert.equal(castNeedsRoll({isUtil:true}),true);
  assert.equal(castNeedsRoll({isCaSort:true}),true);
  assert.equal(castNeedsRoll({isUtil:true,isAffliction:true}),false);
  assert.equal(castNeedsRoll({isUtil:true,_itemAction:{}}),false);
  assert.equal(castNeedsRoll({isUtil:true,_itemAction:{},isEnchant:true}),true);
  assert.equal(castNeedsRoll({isCaSort:true,mods:{bouclierReactif:true}}),false);
});

test('la fourchette cumulée conserve le dé minimal et le bonus fixe une seule fois', () => {
  const parsed={n:2,sides:6,mod:-1};
  assert.deepEqual(effectEstimate(parsed,'2d6-1',4,1,false),{formula:'3d6 + 3',range:'6 à 21'});
  assert.deepEqual(effectEstimate(parsed,'2d6-1',4,1,true),{formula:'21',range:'Maximum · 3d6 + 3'});
  assert.deepEqual(effectEstimate(parsed,'2d6-1',-1,-3,false),{formula:'1d6 − 2',range:'1 à 4'});
  assert.deepEqual(effectEstimate(null,'10',-12,0,false),{formula:'1',range:'Valeur fixe'});
  assert.deepEqual(effectEstimate(null,'-3',5,0,false),{formula:'5',range:'Valeur fixe'});
});

test('le bonus de technique sur touche vient après le dégât minimum de l’arme', () => {
  const d8 = {n:1,sides:8,mod:0};
  assert.deepEqual(effectEstimate(d8,'1d8',4,0,false,2),{formula:'1d8 + 6',range:'7 à 14'});
  assert.deepEqual(effectEstimate(d8,'1d8',-2,0,false,2),{formula:'1d8',range:'3 à 8'});
  assert.equal(effectEstimate(d8,'1d8',4,0,true,2).formula,'14');
  assert.equal(effectEstimate(null,'1',-3,0,false,2).formula,'3');
});

test('les saisies manuelles et les techniques respectent leurs bornes', () => {
  assert.equal(adjustment(null),0);
  assert.equal(adjustment({value:'-21',min:'0',max:'20'}),0);
  assert.equal(adjustment({value:'',min:'-1',max:'9'}),0);
  assert.equal(adjustment({value:'120',min:'-1',max:'9'}),9);
  assert.equal(techniqueAccuracy([{attackModifier:'-2'},{attackModifier:5}]),3);
  assert.equal(techniqueAccuracy([{attackModifier:42},{}]),30);
});

test('la résolution reste centrée sur la carte entre les volets, et déplaçable sans sortir de la fenêtre', () => {
  const view = { left:195, top:180, width:860, bottom:735 };
  const box = { width:576, height:444 };
  const screen = { width:1413, height:925 };
  assert.deepEqual(resolutionPosition(view,box,screen), { left:337, top:236 });
  assert.deepEqual(resolutionPosition(view,box,screen,{left:1780,top:-10}), { left:827, top:10 });
  const small = resolutionPosition({ left:5, width:380, top:134, bottom:643 }, { width:370, height:590 }, { width:390, height:844 });
  assert.deepEqual(small, { left:10, top:45 });
});
