import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { effectRound, effectIsActive } from '../assets/js/features/vtt/vtt-effect-clock.js';

// Charger les fonctions de la table sans lancer le canvas ni Firebase.
const source = readFileSync(new URL('../assets/js/features/vtt/vtt.js', import.meta.url), 'utf8');
const parts = ['_isStoredCast', '_hasStoredCast', '_vttCooldownRemaining', '_withSpellCooldown',
  '_buffShared', '_concentrationTurns', '_vttConcentrationDurationFields', '_casterConcentration',
  '_vttBreakConcentrationEffects','_findUsableReactiveShield'].map(name =>
  source.match(new RegExp('^(?:export )?((?:async )?function ' + name + '\\([\\s\\S]*?^\\})', 'm'))[1]);

function table() {
  const VS = { session:{ combat:{ active:true, effectRound:4, round:1 } }, tokens:{} };
  const ctx = {
    VS, effectRound, effectIsActive, _annotations:{}, _hasConditionEffect:() => false,
    _tokRef:id => id, updateDoc:async (id, patch) => Object.assign(VS.tokens[id].data, patch),
  };
  runInNewContext(parts.join('\n'), ctx);
  return ctx;
}

const held = { type:'suspended_spell', spellId:'a', sortIdx:0, sortLabel:'Éclat', expiresAtRound:4 };
const cast = () => ({ spellId:'a', sortIdx:1, label:'Éclat', pmCost:6, mods:{sortSuspendu:{graceTurns:4}} });

test('Réserve : une seule libération gratuite, même après avoir trié les sorts', () => {
  const ctx = table();
  for (const type of ['player', 'npc', 'enemy']) {
    const token = { type, buffs:[held] };
    const option = ctx._withSpellCooldown(token, cast());
    assert.equal(option.suspended, true);
    assert.equal(option.pmCost, 0);
    assert.equal(ctx._withSpellCooldown(token, {...cast(), spellId:'b', sortIdx:0}).pmCost, 6);
    token.buffs = token.buffs.filter(b => !ctx._isStoredCast(b, option));
    assert.equal(ctx._withSpellCooldown(token, cast()).pmCost, 6);
  }
});

test('Réserve : ancien index, horloge persistante, expiration et combo désactivé', () => {
  const ctx = table();
  const token = { buffs:[{...held, spellId:null}] };
  assert.equal(ctx._withSpellCooldown(token, cast()).pmCost, 6);
  const old = { ...cast(), sortIdx:0 };
  assert.equal(ctx._withSpellCooldown(token, {...old}).pmCost, 0);
  assert.equal(ctx._withSpellCooldown(token, {...old, mods:{}}).pmCost, 6);
  ctx.VS.session.combat.effectRound++;
  assert.equal(ctx._withSpellCooldown(token, old).pmCost, 6);
});

test('Concentration : la durée affichée est aussi celle du porteur et du lanceur', () => {
  const ctx = table();
  for (const turns of [2,13]) {
    const option = { sortDuree:turns, mods:{ concentration:{dd:7} } };
    const [cond] = ctx._casterConcentration({id:'s'}, option);
    assert.equal(cond.saveDC, 7);
    assert.equal(cond.expiresAtRound, 4 + Math.max(10,turns) - 1);
    assert.equal(ctx._buffShared(option,'s').expiresAtRound, cond.expiresAtRound);
  }
});

test('Rupture : durée résiduelle des bonus et invocations ; les anciens effets gardent deux tours', async () => {
  for (const grace of [null, 3]) {
    const ctx = table();
    const opt = {label:'Voile', mods:{concentration:{dd:11}, canalisePersistant:{graceTurns:grace}}};
    const [cond] = ctx._casterConcentration({id:'s'}, opt);
    if (!grace) delete cond.graceTurns;
    const buffs = [ctx._buffShared(opt,'s'),ctx._buffShared(opt,'autre')];
    assert.equal(buffs[0].expiresAtRound,null);
    ctx.VS.tokens.t = {data:{id:'t',buffs}};
    ctx.VS.tokens.i = {data:{id:'i',summonCanalise:true,summonOwnerId:'s',summonSortLabel:'Voile',summonCanalisePersistant:true}};
    await ctx._vttBreakConcentrationEffects('s',cond);
    const [first,other] = ctx.VS.tokens.t.data.buffs;
    assert.equal(first.totalDuration,grace ?? 2);
    assert.equal(first.expiresAtRound,grace ? 6 : 5);
    assert.equal(other.expiresAtRound,null);
    assert.equal(ctx.VS.tokens.i.data.summonExpiresAtRound,first.expiresAtRound);
  }
});

test('Le journal propose le bouclier payé sans PM disponibles, seulement pendant sa réserve', () => {
  const ctx = table();
  Object.assign(ctx,{
    STATE:{isAdmin:false}, _hasConditionEffect:()=>false, spellValidationState:()=>'ok',
    _vttSpellMods:()=>({bouclierReactif:{tier:'mob'},sortSuspendu:{graceTurns:4}}),
    _shieldBlocks:()=>true, spellCostRes:()=>({id:'pm'}), spellSetCostDelta:()=>0,
    getArmorSetData:()=>({modifiers:{}}), _charResCur:()=>0, _inventoryUse:()=>({}), calcPVMax:()=>24,
  });
  const char = {hp:20, deck_sorts:[{id:'a',nom:'Éclat',actif:true,pm:5,runes:['Protection','Réaction','Concentration']}]};
  const token = {characterId:'c', buffs:[held]};
  const pick = () => ctx._findUsableReactiveShield(token,'classique',char);
  assert.equal(pick().price,'Déjà payé');
  assert.equal(pick().cost,0);
  ctx.VS.session.combat.effectRound++;
  assert.equal(pick(),null);
});
