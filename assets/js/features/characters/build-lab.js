// Le laboratoire ne lit que les données déjà disponibles sur la fiche.
import { _esc as esc } from '../../shared/html.js';
import { openModal } from '../../shared/modal.js';
import { normalizeCharacterBuilds } from '../../shared/character-builds.js';
import { calcCA, calcOr, calcPMMax, calcPVMax, calcVitesse, statShort } from '../../shared/char-stats.js';
import { getMainWeapon, getArmorSetData } from '../../shared/equipment-utils.js';
import { getDamageTypes, getDamageTypeRules } from '../../shared/damage-types.js';
import { weaponStrike } from '../../shared/weapon-strike.js';
import { resolveWeaponDamageContext } from '../../shared/weapon-damage-context.js';
import { getAttackMissEffect } from '../../shared/damage-type-rules.js';
import { talentStatus } from '../../shared/character-talents.js';
import { recipeRunes, runeEffect } from '../../shared/rune-forge.js';
import { attackParts } from '../../shared/spell-attack.js';
import { healingParts } from '../../shared/spell-healing.js';
import { _calcChance } from '../../shared/spell-math.js';
import { spellActionMode, spellTypes } from '../../shared/spell-combos.js';
import { getProtectionRestoreMode } from '../../shared/spell-runes.js';
import { spellValidationState } from '../../shared/spell-deck.js';
import { getSpellCastConsumable } from '../../shared/spell-cast-requirements.js';
import { simulateTurns } from '../../shared/build-lab.js';
import { classicImpact } from '../vtt/vtt-attack-rules.js';
import { inventoryUse } from '../vtt/vtt-action-payment.js';
import { spellVM } from './spells-calc.js';

import { signedNumber as signed } from '../../shared/format.js';
const number = n => n.toLocaleString('fr-FR',{ maximumFractionDigits:1 });
const percent = n => number(n*100) + ' %';

function spending({spent,costs,turns}) {
  const amounts = Object.entries(spent).filter(([,n]) => n > 0).map(([k,n]) => number(n)+' '+(k === 'or' || k === 'garde' ? k : k.toUpperCase()));
  for (const [k,v] of costs) {
    const name = turns.find(t => t.action?.itemKey === k)?.action.itemName;
    amounts.push(v+' × '+name);
  }
  return amounts.join(' · ') || 'Aucun coût';
}

function output(models, rotation, target) {
  const results = models.map(m => ({...m,...simulateTurns(m,rotation.map(key => m.actions.get(key)),target)}));
  const row = (label,cell) => `<tr><th scope="row">${label}</th>${results.map(m => `<td>${cell(m)}</td>`).join('')}</tr>`;
  const metric = (label,key,format=number) => {
    const high = Math.max(...results.map(m => m[key]));
    const low = Math.min(...results.map(m => m[key]));
    return row(label,m => `<strong class="${high !== low && high === m[key] ? 'best' : ''}">${format(m[key])}</strong>`);
  };
  const perTurn = rotation.map((key,i) => {
    if (key === 'skip') return '';
    return row('Tour '+(i+1),m => {
      const { action:a,reason,hit,crit,mean } = m.turns[i];
      if (reason) return `<span class="blocked">${esc(reason)}</span>`;
      if (!a) return 'Repos';
      const impact = a.dice + (a.fixed ? signed(a.fixed) : '');
      const factors = [a.stat,a.mastery && 'maîtrise '+signed(a.mastery),a.set && 'set '+signed(a.set),
        a.extra && 'élément '+signed(a.extra),a.delta && 'coût '+signed(a.delta)+' '+a.unit].filter(Boolean);
      return `<b>${esc(a.name)}</b><small>${esc(impact)} · ${number(mean)} ${a.heal ? 'PV rendus' : 'dégâts'}</small>
        <small>${a.auto ? 'Automatique' : percent(hit)+(a.heal ? ' de réussite' : ' de toucher ('+signed(a.bonus)+')')+' · '+percent(crit)+' critique'}</small>
        ${factors.length ? `<small>${esc(factors.join(' · '))}</small>` : ''}`;
    });
  }).join('');
  const spells = [...new Set(rotation)].map(k => models[0].actions.get(k)).filter(a => a?.runes?.length);
  return `<table><thead><tr><th scope="col">Sur 3 tours</th>${results.map(m => `<th scope="col">${esc(m.name)}</th>`).join('')}</tr></thead>
    <tbody>${metric('Dégâts moyens','damage')}
    ${results.some(m => m.heal) ? metric('Soins moyens','heal') : ''}
    ${row('Dépenses',m => esc(spending(m)))}
    ${row('Après les actions',m => number(m.funds.pv)+' PV · '+number(m.funds.pm)+' PM'+(m.spent.garde ? ' · '+number(m.funds.garde)+' garde' : ''))}
    ${perTurn}
    ${row('Défense',m => `CA ${m.ca} · ${m.pv} PV<small>${m.reduction} de réduction · Vitesse ${esc(m.speed)}</small>`)}
    ${row('Touché par l’adversaire',m => percent(m.enemyHit)+`<small>${number(m.taken)} dégâts attendus</small>`)}
    ${metric('Chance de rester debout','live',percent)}
    ${row('Set actif',m => esc(m.sets) || 'Aucun')}
    ${results.some(m => m.traits.length) ? row('Talents actifs',m => esc(m.traits.join(', ')) || 'Aucun') : ''}
    </tbody></table>
    ${spells.map(a => `<p>${esc(a.name)} · ${esc(a.runes.join(' · '))}</p>`).join('')}
    ${results.some(m => m.traits.length) ? '<p>Seuls les bonus inclus dans les caractéristiques et les formules sont calculés. Les effets conditionnels des talents ne sont pas déclenchés.</p>' : ''}`;
}

export function openBuildLab(character, formats) {
  const {builds,activeBuildId} = normalizeCharacterBuilds(character);
  const elements = getDamageTypes();
  const spells = (character.deck_sorts || []).map((s,i) => ({key:'s'+i,spell:s,kind:kindOf(s)}))
    .filter(x => x.kind && spellValidationState(x.spell) === 'ok');
  const cache = new Map();
  function model(id) {
    if (!cache.has(id)) cache.set(id,buildModel(character,builds.find(b => b.id === id),formats,elements,spells));
    return cache.get(id);
  }
  const picker = (name,label,id) => `<label>${label}<select name="${name}">${builds.map(b =>
    `<option value="${esc(b.id)}" ${id === b.id ? 'selected' : ''}>${esc(b.name)}${b.id === activeBuildId ? ' · actif' : ''}</option>`).join('')}</select></label>`;
  const options = `<option value="weapon">Arme principale</option>${spells.map(({key,spell,kind}) =>
    `<option value="${key}">${esc(spell.nom || 'Sort')} · ${kind === 'heal' ? 'soin' : 'attaque'}</option>`).join('')}<option value="skip">Passer</option>`;
  const other = builds.find(b => b.id !== activeBuildId);
  openModal('Laboratoire de builds', `<div class="build-lab">
    <div class="bl-fields">${picker('a','Build de référence',activeBuildId)}${other ? picker('b','Comparer à',other.id)
      : '<p>Crée un second build pour les comparer côte à côte.</p>'}</div>
    <div class="bl-fields bl-target">
      <label>CA cible<input name="ca" type="number" min="0" max="200" value="14"></label>
      <label>Mes jets<select name="mode"><option value="">Normal</option><option value="adv">Avantage</option><option value="dis">Désavantage</option></select></label>
      <label>Toucher adverse<input name="attack" type="number" min="-50" max="100" value="5"></label>
      <label>Dégâts par coup<input name="damage" type="number" min="0" max="9999" value="10"></label>
    </div>
    <div class="bl-fields">${[1,2,3].map(i => `<label>Tour ${i}<select name="t${i}">${options}</select></label>`).join('')}</div>
    <div class="bl-results" aria-live="polite"></div>
    <details><summary>Hypothèses et limites</summary><p>PV et PM au maximum. Or, garde et ingrédients actuels. Une action directe par tour sur une seule cible neutre. Soins bruts sur un allié. Les ressources et ingrédients sont partagés entre les tours d’un même build.</p>
    <p>Défense : trois attaques adverses indépendantes à dégâts fixes après tes dépenses de PV. Les effets de scène, réactions, techniques facultatives, critiques adverses et effets différés sont à tester sur le terrain d’entraînement.</p></details>
  </div>`,{ subtitle:character.nom+' · Simulation privée, sans dépense' });
  const root = document.querySelector('#modal-body .build-lab');
  const field = name => root.querySelector(`[name="${name}"]`);
  const numeric = name => {
    const el = field(name);
    return Math.max(+el.min, Math.min(+el.max, Math.trunc(+el.value || 0)));
  };
  function render() {
    const ids = new Set([field('a').value,field('b')?.value].filter(Boolean));
    const target = { ca:numeric('ca'),mode:field('mode').value,attack:numeric('attack'),damage:numeric('damage') };
    const rotation = [1,2,3].map(i => field('t'+i).value);
    root.querySelector('.bl-results').innerHTML = output([...ids].map(model),rotation,target);
  }
  root.addEventListener('input',render);
  root.addEventListener('change',e => {
    if (e.target.type === 'number') e.target.value = numeric(e.target.name);
    render();
  });
  render();
}

function kindOf(s) {
  if (!s || spellActionMode(s) === 'reaction' || s.ampMode === 'deplacement') return '';
  const path = runeEffect(s);
  if (path) return !path.seal && ['damage','heal'].includes(path.kind) && s.runeV2.effect !== 'reserve' ? path.kind : '';
  if (s.designMode === 'classic') return classicImpact(s);
  const types = spellTypes(s);
  const runes = s.runes || [];
  if (types.includes('offensif') || runes.includes('Lacération')) return 'damage';
  return getProtectionRestoreMode(s) === 'soin' || (types.includes('defensif') && runes.includes('Amplification')
    && !runes.includes('Protection')) ? 'heal' : '';
}

function buildModel(original, variant, formats, elements, spells) {
  const { id, name, ...projection } = variant;
  const c = { ...original, ...projection, activeBuildId:id };
  const main = getMainWeapon(c);
  const strike = weaponStrike(c,main,{formats});
  const armor = getArmorSetData(c);
  const mods = armor.modifiers;
  const type = resolveWeaponDamageContext(formats,elements,main,c.elements || []);
  function element(damageTypeId,isMagicDelivery) {
    const typeRules = damageTypeId ? getDamageTypeRules(elements,damageTypeId) : { missEffect:'half' };
    return {
      extra:Number(typeRules.dmgBonus)||0, pen:Number(typeRules.armorPen)||0,
      miss:getAttackMissEffect({typeRules,damageTypeId,isMagicDelivery},elements),
    };
  }
  const weapon = element(type.damageTypeId || 'physique',type.isMagic);
  const critMin = 20 - (mods.critRangeBonus || 0);
  const actions = new Map([['weapon',{
    ...weapon, id:'weapon', name:main.nom, dice:main.degats || '1d6', fixed:strike.damageTotal+weapon.extra,
    bonus:strike.hitTotal, critMin, set:strike.damageSet, mastery:strike.mastery,
    stat:strike.damageParts.map(p => statShort(p.key)+' '+signed(p.mod)).join(' · '),
  }],['skip',{skip:true}]]);
  const inventory = new Map();
  for (const { key, spell, kind } of spells) {
    const heal = kind === 'heal';
    const magic = elements.some(e => e.id === spell.noyauTypeId && e.isMagic);
    const hit = heal ? healingParts(spell,c,{formats,magic}) : attackParts(spell,c,{
      formats, fallbackTouchStat:strike.hitKey, fallbackDmgStat:main.statAttaque || main.toucherStat || 'force',
    });
    const rules = heal ? {extra:0} : element(spell.noyauTypeId,magic);
    const vm = spellVM(spell,mods.spellPmDelta);
    const chance = _calcChance(spell);
    const consumable = getSpellCastConsumable(spell);
    const supplies = consumable ? inventoryUse(c,{consumable},inventory) : null;
    actions.set(key,{
      ...rules, id:key, name:vm.nom, heal, dice:hit.rawDice,
      fixed:hit.fixed+hit.mastery+hit.setBonus+hit.statMod+rules.extra,
      stat:hit.statKey ? statShort(hit.statKey)+' '+signed(hit.statMod) : '', mastery:hit.mastery,
      set:hit.setBonus, runes:recipeRunes(spell), delta:vm.costDelta, unit:vm.resLabel,
      bonus:heal ? 0 : hit.touchMod+hit.touchBonus, chance:!!chance, critMin:critMin-(chance?.reduction || 0),
      auto:!!spell.mjAutoHit, max:!!spell.mjAlwaysMax, cooldown:Math.max(0,parseInt(spell.cooldownTurns)||0),
      cost:vm.resource === 'none' ? 0 : vm.pm || 0, resource:vm.resource, keepAlive:!!spell.runeV2?.balance,
      itemKey:consumable?.itemId || consumable?.nom, itemName:consumable?.nom,
      itemQty:consumable?.qty, ingredients:supplies?.ingredients, required:consumable?.required,
    });
  }
  return {id,name,weapon:main.nom,ca:calcCA(c),pv:calcPVMax(c),pm:calcPMMax(c),gold:calcOr(c),
    garde:Math.max(0,parseInt(c.garde,10) || 0),
    reduction:mods.damageReduction || 0,speed:calcVitesse(c),actions,
    sets:armor.activeSets.map(a => a.set?.label || a.type).join(', '),
    traits:(Array.isArray(c.capacites) ? c.capacites : []).filter(t => t && talentStatus(c,t).active)
      .map(t => t.nom || t.name || t.skillName).filter(Boolean),
  };
}
