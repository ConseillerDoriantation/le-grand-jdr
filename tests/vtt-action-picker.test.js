import test from 'node:test';
import assert from 'node:assert/strict';
import { actionReach, actionPosition, actionRange, actionFilters } from '../assets/js/features/vtt/vtt-action-picker.js';

test('la palette suit la cible sans recouvrir un des deux pions ni les outils', () => {
  const panel = (actor, target) => actionPosition(900, 650, 310, 340, [actor,target]);
  const caster = { x:120, y:410, radius:25 };
  const target = { x:735, y:550, radius:25 };
  const right = panel(caster, target);
  assert.ok(right.x > caster.x + caster.radius);
  assert.ok(right.x + 310 < target.x - target.radius);
  assert.ok(right.y <= target.y && right.y + 340 >= target.y);
  const left = panel(target, caster);
  assert.ok(left.x > caster.x + caster.radius && left.x < caster.x + 70);
  assert.ok(left.x + 310 <= 900 - 60);
  const middle = panel({x:396,y:270,radius:20}, {x:445,y:270,radius:20});
  assert.ok(middle.y > 290 || middle.x > 465 || middle.x + 310 < 376);
});

test('la palette du pupitre part du bouton, pas du bord droit d’un grand écran', () => {
  const near = actionPosition(2144, 750, 320, 340, [], 1150);
  assert.deepEqual(near, {x:990, y:402});
  const phone = actionPosition(310, 240, 242, 210, [null,{x:280,y:215,radius:35}]);
  assert.equal(phone.x,8);
  assert.ok(phone.y >= 8 && phone.y + 210 <= 232);
});

test('la portée compacte distingue soi, une cible, plusieurs et les zones', () => {
  assert.equal(actionRange({ targetSelf:true, portee:0 }), 'Sur soi');
  assert.equal(actionRange({ portee:1 }), '1 c.');
  assert.equal(actionRange({ portee:8, zoneW:3, zoneH:2 }), 'Zone 3×2 · 8 c.');
  assert.equal(actionRange({ portee:4, nbCibles:3 }), '3 cibles · 4 c.');
});

test('le filtrage reste discret et respecte le verrou du deck en combat', () => {
  const section = { id:'ice', title:'Glace', count:1 };
  const same = { deckCount:1, spellCount:1, locked:false };
  assert.equal(actionFilters([section], same), '');
  const groups = [section, { id:'frost',title:'Givre <&>',count:2,allCount:7 }];
  const filters = actionFilters(groups, { ...same, locked:true, spellCount:8 });
  assert.match(filters, /class="vtt-action-scope"[^>]+disabled/);
  assert.match(filters, /class="vtt-action-search"/);
  assert.match(filters, /Givre &lt;&amp;&gt;/);
  assert.doesNotMatch(actionFilters(groups, { ...same, spellCount:8 }), /disabled/);
  assert.doesNotMatch(actionFilters(groups, same), /vtt-action-scope/);
});

test('une main secondaire plus longue ne remplace ni la main principale ni un sort', () => {
  const weapons = [{ id:'weapon', portee:1 },{ id:'weapon_secondary', portee:4 }];
  const self = { _itemAction:true, portee:99, targetSelf:true };
  const attack = actionReach([...weapons,self]);
  assert.equal(attack.weapon.id,'weapon_secondary');
  assert.equal(attack.weaponRange,4);
  assert.equal(attack.extendedRange,4);
  assert.deepEqual(attack.options,weapons);
  const extended = actionReach([...weapons, {sortIdx:0,portee:7}, self]);
  assert.equal(extended.weaponRange,4);
  assert.equal(extended.extendedRange,7);
  assert.equal(extended.extendedLabel,'Sorts');
  assert.equal(actionReach([...weapons,{sortIdx:'i1',_itemAction:true,portee:9}]).extendedLabel,'Objets');
  assert.equal(actionReach([self]).weaponRange,0);
});
