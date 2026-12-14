import test from 'node:test';
import assert from 'node:assert/strict';
import { digitKey, actionKey, assignSlot, assignedSpell, spellKey } from '../assets/js/features/vtt/vtt-command-keys.js';
import { wheelGeometry, radialIndex } from '../assets/js/features/vtt/vtt-radial.js';
import { finishTurnKey, canSignalTurn, isTurnFinished, normalizeTurnFlags } from '../assets/js/features/vtt/vtt-turn-flags.js';

test('les raccourcis ne détournent ni le pavé numérique, ni les raccourcis système', () => {
  for (const [key, category] of Object.entries({a:'weapons',S:'spells',o:'items',B:'basic'})) {
    assert.deepEqual(actionKey({key}),{category});
    for (const mod of ['altKey','repeat','ctrlKey','metaKey','shiftKey','isComposing','defaultPrevented']) {
      assert.equal(actionKey({key,[mod]:true}),null);
    }
  }
  assert.equal(digitKey({key:'&',code:'Digit1'}),1);
  assert.equal(digitKey({key:'1',code:'Numpad1'}),0);
  assert.equal(actionKey({key:'1',code:'Digit1'}),null);
  assert.deepEqual(actionKey({key:'1',code:'Digit1',shiftKey:true}),{category:'spells',slot:1});
  assert.equal(actionKey({key:'9',code:'Digit9',shiftKey:true}),null);
});

test('un sort reste associé après permutation, jamais une potion ni un homonyme ambigu', () => {
  const a = {sortIdx:0, label:'Onde', spellId:'a'}, b = {sortIdx:1,label:'Onde'};
  const slots = assignSlot(null,spellKey(a),1);
  assert.equal(assignedSpell([b,a],slots[0]),a);
  const moved = assignSlot(slots,spellKey(a),6);
  assert.equal(moved[0],'');
  assert.equal(moved[5],slots[0]);
  assert.equal(assignedSpell([b],slots[0]),null);
  assert.equal(assignedSpell([b,{...b}],spellKey(b)),null);
  assert.equal(spellKey({...a,_itemAction:{}}),'');
  assert.ok(assignSlot(moved,spellKey(a),0).every(key => !key));
});

test('le signal de fin de tour est facultatif, réversible et ne dépense aucune action', () => {
  const actor = {id:'a',pageId:'x',turnDoneEpoch:15,turnEpoch:14,attackedThisTurn:true};
  const combat = {active:true,round:7,turnEpoch:15,activeTokenId:'a'};
  assert.equal(finishTurnKey({...combat,active:false}),null);
  assert.equal(finishTurnKey({active:true,round:7}),-7);
  assert.equal(isTurnFinished(normalizeTurnFlags(actor,15),combat),true);
  assert.equal(isTurnFinished(actor,{...combat,turnEpoch:16}),false);
  assert.equal(isTurnFinished({...actor,turnDoneEpoch:null},combat),false);
  assert.equal(canSignalTurn(actor,combat,'x',true),true);
  assert.equal(canSignalTurn(actor,combat,'x',false),false);
  assert.equal(canSignalTurn(actor,{...combat,activeTokenId:'b'},'x',true),false);
  assert.equal(canSignalTurn(actor,combat,'y',true),false);
  assert.equal(actor.attackedThisTurn,true);
});

test('une roue même à proximité du bord reste visible et possède un centre neutre', () => {
  for (const [width,height,count] of [[320,700,12],[915,360,4],[1366,768,1],[1440,930,8]]) {
    const view = wheelGeometry({x:0,y:height},width,height,448,count);
    assert.ok(view.x - view.diameter/2 >= 0);
    assert.ok(view.y + view.diameter/2 <= height);
    assert.equal(radialIndex(view,view.x+1,view.y-3),null);
    for (let i=0;i<count;i++) {
      const a=i * 2 * Math.PI/count;
      assert.equal(radialIndex(view,view.x + Math.sin(a)*view.radius,view.y - Math.cos(a)*view.radius),i);
    }
  }
});
