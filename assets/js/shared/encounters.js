// Une préparation ne transporte que les références du bestiaire, pas une copie
// des fiches, illustrations ou règles. Un déploiement résout les modèles du jour.
import { randomId } from './ids.js';
import { creatureScore, naturalWeaponCombatContext } from './bestiary-combat.js';
import { pHit } from './creature-rules.js';
import { parseDiceAverage } from './weapon-sim.js';
import { drawCreatureLoot } from './loot-draw.js';

export const WAVE_LIMIT = 24;
export const WAVES_LIMIT = 12;
const line = (s,n=80) => typeof s === 'string' ? s.trim().slice(0,n) : '';
const integer = (n,min,max) => Number.isSafeInteger(n) && n >= min && n <= max;
export const waveSize = wave => wave.rows.reduce((sum,r) => sum + r.qty,0);
export const waveLabel = i => i ? 'Renforts ' + i : 'Départ';
export const newWave = (i=0) => ({id:randomId(), name:waveLabel(i), rows:[], hidden:false, note:''});

export function newEncounter(beasts=[]) {
  const wave = newWave();
  wave.rows = beasts.map(b => ({beastId:b.id, name:b.nom || 'Créature', qty:1}));
  return { id:randomId(), name:'', waves:[wave], party:4, hp:30, ca:13, gold:0, drops:true, items:[] };
}

export function encounterFromFile(raw) {
  if (raw?.format !== 'grimorium-rencontre-1' || !Array.isArray(raw.waves)
      || !raw.waves.length || raw.waves.length > WAVES_LIMIT || !line(raw.name)
      || !integer(raw.gold,0,999999) || !integer(raw.party,1,50)
      || !integer(raw.hp,1,9999) || !integer(raw.ca,0,99)) return null;
  const waves = [];
  for (const w of raw.waves) {
    if (!Array.isArray(w?.rows) || !w.rows.length || w.rows.length > WAVE_LIMIT) return null;
    const wave = newWave(waves.length);
    wave.hidden = w.hidden === true;
    wave.note = line(w.note,240);
    wave.name = line(w.name,40) || wave.name;
    for (const r of w.rows) {
      if (!/^[\w-]{1,128}$/.test(r?.beastId || '') || typeof r.beastId !== 'string'
          || !integer(r.qty,1,WAVE_LIMIT) || wave.rows.some(x => x.beastId === r.beastId)) return null;
      wave.rows.push({beastId:r.beastId, name:line(r.name), qty:r.qty});
    }
    if (waveSize(wave) > WAVE_LIMIT) return null;
    waves.push(wave);
  }
  const items = [];
  if (!Array.isArray(raw.items) || raw.items.length > 30) return null;
  for (const item of raw.items) {
    if (typeof item?.itemId !== 'string' || !/^[\w-]{1,128}$/.test(item.itemId)
      || !integer(item.qty,1,999) || items.some(it => it.itemId === item.itemId)) return null;
    items.push({itemId:item.itemId, nom:line(item.nom), qty:item.qty});
  }
  return {id:randomId(), name:line(raw.name), items, waves, party:raw.party, hp:raw.hp, ca:raw.ca,
    gold:raw.gold, drops:raw.drops === true};
}

export function wavePieces(wave, models) {
  if (!wave || !wave.rows.length || wave.rows.some(r => !integer(r.qty,1,WAVE_LIMIT)
    || !models.has(r.beastId)) || waveSize(wave) > WAVE_LIMIT) return [];
  return wave.rows.flatMap(({beastId,qty}) => Array.from({length:qty}, () => ({beastId, type:'enemy'})));
}

// Une seule attaque par créature, sans effets, critiques ni résistances.
// On mesure la part des PV du groupe menacée au premier échange, pas une
// probabilité de victoire. Ne jamais présenter une fiche absente comme facile.
export function waveEstimate(wave, models, plan, modifier) {
  let hp = 0, damage = 0, unknown = 0, missing = 0;
  for (const {beastId,qty} of wave.rows) {
    const b = models.get(beastId);
    if (!b) { missing += qty; continue; }
    hp += qty * Math.max(0,Number(b.pvMax) || 0);
    let best = null;
    for (const weapon of b.armesNaturelles || []) {
      if (!weapon?.degats) continue;
      const ctx = naturalWeaponCombatContext(weapon, key => modifier(creatureScore(b,key) ?? 10));
      const d = parseDiceAverage(ctx.damageFormula);
      const avg = d.count ? d.avg : Number(ctx.damageFormula);
      if (!Number.isFinite(avg)) continue;
      const chance = pHit({auto:weapon.toucherAuto, bonus:ctx.touchTotal, ca:plan.ca});
      best = Math.max(best || 0, chance * (avg + ctx.damageStatMod));
    }
    if (best == null) unknown += qty;
    else damage += best * qty;
  }
  const share = damage / (plan.party * plan.hp);
  const label = unknown || missing || !wave.rows.length ? 'Estimation partielle'
    : share >= .5 ? 'Très dangereuse' : share >= .25 ? 'Soutenue' : 'Modérée';
  return {hp,damage,share,unknown,missing,label};
}

export function encounterRewards(plan, models) {
  let gold = plan.gold;
  const items = plan.items.map(item => ({...item}));
  if (plan.drops) for (const wave of plan.waves) {
    for (const row of wave.rows) {
      const b = models.get(row.beastId);
      if (!b) return null;
      const draw = drawCreatureLoot(b,{count:row.qty, draw:true});
      gold += draw.gold;
      for (const drop of draw.items) {
        const old = items.find(it => it.itemId === drop.itemId);
        if (old) old.qty += drop.qty;
        else items.push(drop);
      }
    }
  }
  return {gold,items};
}

// Numéros libres propres à la scène, y compris les exemplaires du même lot.
export function creatureNames(pieces,active,models) {
  const used = new Map();
  for (const t of active) {
    if (!used.has(t.beastId)) used.set(t.beastId,new Set());
    used.get(t.beastId).add(Number(t.name?.match(/\s(\d+)$/)?.[1]) || 1);
  }
  return pieces.map(({beastId}) => {
    if (!used.has(beastId)) used.set(beastId,new Set());
    const taken = used.get(beastId);
    let n = 1;
    while (taken.has(n)) n++;
    taken.add(n);
    const name = models.get(beastId)?.nom || 'Créature';
    return n === 1 ? name : name + ' ' + n;
  });
}

// La correction observée par les joueurs doit garder le même point de
// référence que le premier exemplaire présent sur cette scène.
export function placementArmorShift(beastId,active,catalogShift) {
  const first = active.find(t => t.beastId === beastId);
  return first ? first.caShiftAtPlacement ?? 0 : catalogShift;
}
