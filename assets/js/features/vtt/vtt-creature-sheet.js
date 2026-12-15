// Aide de jeu du MJ. Toutes les valeurs variables viennent du pion, pas
// uniquement de la fiche du catalogue. Ce module n'ouvre aucun abonnement.
import { _esc, plural } from '../../shared/html.js';
import { signedNumber } from '../../shared/format.js';
import { CR_STATS, ETAT_REL, FORMS, makeCreatureText, traitConditionActive } from '../../shared/creature-rules.js';
import { creatureScore } from '../../shared/bestiary-combat.js';
import { DAMAGE_RELATIONS } from '../../shared/damage-profile.js';
import { lootChancePercent, rollLootFormula } from '../../shared/loot-draw.js';
import { defenseCaption, caChange } from './vtt-defense.js';
import { reactionKeys, reactionUses, creatureRegen } from './vtt-creature-uses.js';
import { effectRound } from './vtt-effect-clock.js';

const list = value => Array.isArray(value) ? value.filter(Boolean) : [];
const join = bits => bits.filter(Boolean).join(' · ');
const detail = (title, value) => `<div class="vcd-line"><span>${_esc(title)}</span><b>${_esc(value)}</b></div>`;
const kindLabel = { bonus:'Action bonus', reaction:'Réaction', action:'Action' };

export function creatureTraitState(trait, index, token, live, combat, charges) {
  const q = trait.quand || {};
  const k = q.k || 'toujours';
  const limit = parseInt(trait.usages) || 0;
  const key = `${k}_${index}`;
  const spent = limit > 0 ? Number((charges?.uses || reactionUses(token, combat))[charges?.keys.get(key) || key]) || 0 : 0;
  if (limit > 0 && spent >= limit) return 'Épuisée';
  if (!trait.fx?.length) return '';
  if (['debut','fin'].includes(k)
    && creatureRegen(token,[trait],effectRound(combat)).some(r => r.blocked)) return 'Bloquée ce tour';
  if (!['toujours','round1','pv'].includes(k)) return limit > 0 ? `${limit-spent}/${limit}` : '';
  return traitConditionActive(q,{ pv:live.displayHp, pvMax:live.displayHpMax, round:combat?.round || 0 }) ? 'Active' : 'Inactive';
}

function renderTraits({ beast, token, live, combat, text }) {
  const keys = reactionKeys(beast.traits);
  const charges = { keys, uses:reactionUses(token,combat,keys) };
  return (Array.isArray(beast.traits) ? beast.traits : []).map((trait,i) => {
    if (!trait) return '';
    const state = creatureTraitState(trait,i,token,live,combat,charges);
    const effects = list(trait.fx);
    const desc = trait.desc || trait.description || trait.info;
    return `<article class="vcd-trait">
      <h4>${_esc(trait.nom || 'Capacité')}${state ? `<small data-active="${state === 'Active'}">${_esc(state)}</small>` : ''}</h4>
      ${effects.length ? `<b>${_esc(text.whenTxt(trait.quand || {}))}</b>${effects.map(f => `<p>${_esc(text.tfxTxt(f))}</p>`).join('')}` : ''}
      ${desc ? `<p class="vcd-note">${_esc(desc)}</p>` : ''}
      ${effects.some(f => f.k === 'aura') && ['debut','fin'].includes(trait.quand?.k)
        ? `<div class="vcd-reach" data-vcd-aura="${i}"></div>` : ''}
    </article>`;
  }).join('');
}

function renderDefenses({ beast, text, conditions }) {
  const elemental = DAMAGE_RELATIONS.map(r => {
    const labels = list(beast[r.key]).map(x => typeof x === 'object' ? x.nom || x.label || x.type : text.tl(x)).filter(Boolean);
    return labels.length ? detail(`${r.label} · ${r.shortLabel}`, labels.join(', ')) : '';
  }).join('');
  const forms = FORMS.map(f => {
    const rule = text.formTxt(beast.formesAttaque?.[f.k] || {});
    return rule ? detail(f.lbl,rule) : '';
  }).join('');
  const states = list(beast.resistEtats).map(s => {
    const rule = ETAT_REL.find(r => r.v === s.k);
    return rule && s.k ? detail(conditions.find(x => x.id === s.t)?.label || s.label || s.t, rule.lbl) : '';
  }).join('');
  return [['Dégâts',elemental],['Types d’attaque',forms],['États',states]]
    .map(([label,rows]) => rows ? `<h5>${label}</h5>${rows}` : '').join('');
}

function renderLoot({beast, token, icon, receipts}) {
  const send = (index,gold=false) => {
    const item = beast.butins?.[index];
    const formula = gold ? beast.or : item?.quantite || 1;
    const key = (gold ? 'gold:'+formula : index+':'+item.itemId+':'+formula);
    const receipt = receipts?.get(key);
    const min = rollLootFormula(formula,{minimum:true});
    const max = rollLootFormula(formula,{maximum:true});
    const amount = min === max ? max : `${min} à ${max}`;
    const title = `${min === max ? 'Envoyer' : 'Tirer et envoyer'} ${amount} ${gold ? 'or' : item.nom || 'objet'} en réserve`;
    const action = gold ? '_vttCreatSendGoldToStash' : '_vttCreatSendLootToStash';
    const sendButton = `<button type="button" class="vcd-btn vtt-creat-loot-send" data-vtt-fn="${action}"
      data-vcd-drop="${_esc(key)}" data-vtt-args="${_esc(token.beastId)}|${gold ? '' : index+'|'}$this" title="${_esc(title)}"
      aria-label="${receipt ? 'Nouveau dépôt : ' : ''}${_esc(title)}">${receipt ? 'Déposer à nouveau' : icon('out') + 'Réserve'}</button>`;
    if (!receipt) return sendButton;
    const again = _esc('Nouveau dépôt : ' + (gold ? 'Or' : item.nom || 'Objet'));
    return `<div class="vcd-sent"><output data-vcd-drop="${_esc(key)}">${_esc(receipt)}</output>
      <details class="vcd-again"><summary aria-label="${again}" title="${again}">${icon('reset')}</summary>${sendButton}</details></div>`;
  };
  const gold = beast.or ? `<div class="vcd-item">${icon('bag')}<span>Or<small>${_esc(beast.or)}</small></span>${send(0,true)}</div>` : '';
  const items = Array.isArray(beast.butins) ? beast.butins : [];
  return (gold || items.length ? '<p class="vcd-note">Envoi direct en réserve : la quantité est tirée sans test de chance.</p>' : '') + gold + items.map((item, i) => item ? `<div class="vcd-item" data-loot-idx="${i}">
    ${item.image ? `<img src="${_esc(item.image)}" alt="">` : icon('bag')}
    <span>${_esc(item.nom || 'Objet')}<small>× ${_esc(item.quantite || 1)} · ${lootChancePercent(item.chance)} %</small></span>
    ${item.itemId ? send(i) : '<small>Non lié</small>'}</div>` : '').join('');
}

function targetInfo(o) {
  const zone = o.zoneW || o.zoneH ? `Zone ${o.zoneW || 1} × ${o.zoneH || 1}` : '';
  if (o.targetSelf) return join(['Sur soi',zone]);
  const distance = o.portee > 1 ? `${o.portee} cases` : o.portee === 0 ? 'Sur place' : 'Contact';
  return join([distance,o.friendlyOnly ? 'Allié' : o.hostileOnly ? 'Ennemi' : '',zone || (o.nbCibles > 1 ? `${o.nbCibles} cibles` : '')]);
}

function effectDetails(o, text) {
  return list(o.beastEffets).map(fx => {
    const outcome = join([text.riderWhat(fx),text.jsTxt(fx.js)]);
    return `<p class="vcd-rider"><b>${_esc(text.riderWhen(fx))}</b> ${_esc(outcome)}</p>`;
  }).join('');
}

// La ligne donne les totaux de base ; déplier révèle leur provenance, avant
// les conditions de cible, les ajustements du MJ et les résistances.
function playFigures(play, ctx, touch, damage) {
  const { option:o, impact, critAt } = play;
  const summary = `<span>${_esc(targetInfo(o))}</span>${touch ? `<span>${_esc(touch)}</span>` : ''}${impact}
    ${damage ? `<span>${_esc(damage)}</span>` : ''}`;
  const rows = [];
  if (touch && !o.autoHit) {
    const fixed = o.toucher - (o.toucherMod || 0);
    const from = [
      '1d20',
      o.toucherStatLabel && `${o.toucherStatLabel} ${signedNumber(o.toucherMod || 0)}`,
      fixed && `${o.toucherSetBonusLabel || 'Fixe'} ${signedNumber(fixed)}`,
    ];
    rows.push(detail('Toucher',join(from)));
    if (critAt && critAt < 20) rows.push(detail('Critique',`Dès ${critAt} au dé`));
  }
  if (o.rawDice && !o.noDamage && !o.isAffliction && !o.isUtil && !o.isCaSort && !o.isDeplacement && !o.isEnchant && !o.isInvocation) {
    const base = [
      String(o.rawDice),
      o.dmgStatLabel && `${o.dmgStatLabel} ${signedNumber(o.dmgStatMod || 0)}`,
      o.formulaFixedBonus && `Fixe ${signedNumber(o.formulaFixedBonus)}`,
      o.maitriseBonus && `Maîtrise ${signedNumber(o.maitriseBonus)}`,
      o.dmgSetBonus && `Set ${signedNumber(o.dmgSetBonus)}`,
    ];
    rows.push(detail(o.isHeal || o.isRegen ? 'Soin' : 'Dégâts',join(base)));
  }
  const direct = !play.blocked && !o.targetSelf && !(o.zoneW > 0 || o.zoneH > 0) && !o.isInvocation && !o.isSentinelle;
  if (!rows.length && !direct) return `<div class="vcd-impact">${summary}</div>`;
  const key = o.id + ':' + o.label;
  return `<details class="vcd-calc" data-vcd-open="${_esc(key)}"${ctx.open.has(key) ? ' open' : ''}>
    <summary class="vcd-impact" title="Détail de l’action">${summary}<span class="vcd-more">Détail</span></summary>
    <div>${rows.join('')}${direct ? `<div class="vcd-reach" data-vcd-direct="${_esc(o.id)}"></div>` : ''}</div>
  </details>`;
}

function renderPlay(play, ctx) {
  const { token, text, beast, icon } = ctx;
  const { option:o, kind, usage, unit, element, used, impact, blocked } = play;
  const spell = o.sortIdx != null;
  const model = spell ? beast.actions?.[String(o.sortIdx).replace(/^b/,'')] : null;
  const cost = o.pmCost > 0 ? `${o.pmCost} ${unit}` : '';
  const limited = usage?.remaining != null ? `${usage.remaining}/${usage.max} usages`
    : o.beastUsage?.k === 'recharge' ? text.usageTxt(o.beastUsage) : '';
  const status = join([kindLabel[kind] || 'Action', used && 'déjà utilisée', cost, !blocked && limited]);
  const touch = o.autoHit ? 'Auto' : o.toucher != null && !o.isHeal && !o.isUtil && !o.isAffliction && !o.isRegen
    ? `${signedNumber(o.toucher)} toucher` : '';
  const damage = !o.noDamage && !o.isHeal && !o.isUtil && !o.isRegen && (element || (o.damageTypeId && text.tl(o.damageTypeId)));
  const desc = o.actionDescription || model?.effet || model?.info || model?.description;
  const verb = o.targetSelf || o.zoneW || o.zoneH ? 'Préparer' : 'Viser';
  return `<article class="vcd-play${blocked ? ' unavailable' : ''}">
    <div class="vcd-top">
      ${icon(spell ? 'wand' : 'sword')}
      <span><b>${_esc(o.label)}</b><small data-kind="${_esc(kind)}">${_esc(status)}</small></span>
      ${blocked ? `<small class="vcd-blocked">${_esc(blocked)}</small>`
        : `<button type="button" class="vcd-btn" data-vtt-fn="_vttUseCreatureAction" data-vtt-args="$this"
            data-actor="${_esc(token.id)}" data-ability="${_esc(o.id)}" data-name="${_esc(o.label)}"
            aria-label="${verb} · ${_esc(o.label)}">${icon('range')}${verb}</button>`}
    </div>
    ${playFigures(play,ctx,touch,damage)}
    ${effectDetails(o,text)}
    ${o.activeDmgCondition ? `<p>${_esc(o.activeDmgCondition.label)} : +${_esc(o.activeDmgCondition.formula)}</p>` : ''}
    ${desc && !impact.includes(_esc(desc)) ? `<p class="vcd-note">${_esc(desc)}</p>` : ''}
  </article>`;
}

// Résumé compact des effets du pion, pas de ceux du modèle du Bestiaire.
function currentEffects(effects, down, icon) {
  const knockout = down ? '<b>K.O. · 0 PV</b>' : '';
  if (!effects.length) return down ? `<div class="vcd-effects">${knockout}</div>` : '';
  const label = e => join([e.label,e.turnsLeft > 0 && plural(e.turnsLeft,'tour')]);
  const all = effects.map(e => join([label(e),e.source])).join(' ; ');
  return `<button type="button" class="vcd-effects" data-vtt-fn="_vttInsTab" data-vtt-args="effets"
    aria-label="Gérer les effets : ${_esc(all)}" title="${_esc(all)}">
    ${knockout}
    ${effects.slice(0,2).map(e => `<span data-tone="${_esc(e.tone)}">${_esc(label(e))}</span>`).join('')}
    ${effects.length > 2 ? `<small>+${effects.length-2}</small>` : ''}${icon('chevron')}
  </button>`;
}

export function creatureSheet({ beast, token, live, plays, combat, effects = [], conditions = [], damageTypes, icon, scores, previous, receipts }) {
  const text = makeCreatureText({ damageTypes, conditions });
  const same = previous?.dataset.actor === String(token.id) ? previous : null;
  const active = previous?.dataset.beast === String(beast.id || token.beastId)
    ? previous.querySelector('[data-vcd-page][aria-pressed=true]')?.dataset.vcdPage : null;
  const open = new Set(Array.from(same?.querySelectorAll('details[data-vcd-open][open]') || [], row => row.dataset.vcdOpen));
  const ctx = { beast, token, live, combat, text, conditions, icon, receipts, open };
  const vitals = [
    ['PV', live.displayHp, `/ ${live.displayHpMax ?? '—'}`],
    ...(live.displayPmMax > 0 ? [['PM',live.displayPm, `/ ${live.displayPmMax}`]] : []),
    ['CA', live.caBadge, caChange(live.caAdjustment), `Base ${live.caModelBase ?? beast.ca ?? '—'} · ${defenseCaption(live)}`],
    ['Vitesse',live.displayMovement,'cases'],
    ['Initiative',beast.initiative],
  ];
  const actions = plays.map(play => renderPlay(play,ctx)).join('');
  const traits = renderTraits(ctx);
  const defs = renderDefenses(ctx);
  const loot = renderLoot(ctx);
  const bio = [beast.environnement && detail('Environnement',beast.environnement),
    beast.dangerositeXp != null && detail('XP',beast.dangerositeXp),
    beast.description && `<p class="vcd-note">${_esc(beast.description)}</p>`].filter(Boolean).join('');
  const sections = [
    ['actions','Actions', actions || '<p class="vcd-none">Aucune action préparée dans le Bestiaire.</p>'],
    ['traits','Capacités',traits],
    ['defense','Défenses',defs],
    ['loot','Butin',loot],
  ].filter(([, , body]) => body);
  const current = sections.some(([key]) => key === active) ? active : 'actions';
  return `<div class="vcd" data-beast="${_esc(beast.id || token.beastId)}" data-actor="${_esc(token.id)}">
    <button class="vcd-summary-short" type="button" aria-expanded="${same?.querySelector('.vcd-summary-short')?.getAttribute('aria-expanded') === 'true'}"
      aria-label="Caractéristiques et ressources de la créature">
      <span>PV <b>${_esc(live.displayHp ?? '—')}/${_esc(live.displayHpMax ?? '—')}</b></span>
      <span>CA <b>${_esc(live.caBadge ?? '—')}</b></span>
      <span>Caractéristiques ${icon('chevron')}</span>
    </button>
    <div class="vcd-vitals">${vitals.map(([k,n,sub,title]) => `<span title="${_esc(title || k)}">
      <small>${k}</small><b>${_esc(n ?? '—')}</b>${sub ? ` <i>${_esc(sub)}</i>` : ''}</span>`).join('')}</div>
    <div class="vcd-scores">${CR_STATS.map(([key,label]) => {
      const raw = creatureScore(beast,key);
      const known = raw != null;
      return `<span><small>${label}</small><b>${known ? _esc(signedNumber(scores[key])) : '—'}</b>${known ? ` <i>(${raw})</i>` : ''}</span>`;
    }).join('')}</div>
    ${currentEffects(effects,live.isDown,icon)}
    <nav aria-label="Fiche de créature">${sections.map(([key,label]) => `<button type="button" aria-pressed="${current === key}"
      data-vcd-page="${key}">${label}</button>`).join('')}</nav>
    ${sections.map(([key,,body]) => `<section data-vcd-view="${key}"${current === key ? '' : ' hidden'}>${body}
      ${key === 'actions' && bio ? `<details data-vcd-open="bio"${open.has('bio') ? ' open' : ''}><summary>Description et récompense</summary>${bio}</details>` : ''}</section>`).join('')}
  </div>`;
}

export function wireCreatureSheet(root, plays = [], refresh = null) {
  const panel = root?.querySelector('.vcd');
  if (!panel) return;
  const nav = panel.querySelector('nav');
  for (const slot of panel.querySelectorAll('[data-vcd-direct]')) {
    slot._option = plays.find(p => p.option.id === slot.dataset.vcdDirect)?.option;
  }
  for (const details of panel.querySelectorAll('details[data-vcd-open]')) {
    // Révéler le détail au clic, sans déplacer ni la carte ni le panneau
    // lors d'une actualisation à distance de la même fiche.
    let open = details.open;
    details.addEventListener('toggle', () => {
      if (open === details.open || !details.isConnected) return;
      open = details.open;
      if (!open) return;
      if (details.querySelector('[data-vcd-direct]')) refresh?.();
      const bounds = root.getBoundingClientRect();
      const top = (details.closest('.vcd-play') || details).getBoundingClientRect().top;
      const room = top - bounds.top - nav.offsetHeight;
      const missing = details.getBoundingClientRect().bottom + 10 - bounds.bottom;
      if (missing > 0 && room > 0) root.scrollTop += Math.min(room,missing);
    });
  }
  const stats = panel.querySelector('.vcd-summary-short');
  stats.addEventListener('click', () => {
    stats.setAttribute('aria-expanded', String(stats.getAttribute('aria-expanded') !== 'true'));
    root.scrollTop = 0;
  });
  nav.addEventListener('click', event => {
    const btn = event.target.closest('button[data-vcd-page]');
    if (!btn) return;
    for (const link of nav.querySelectorAll('button')) link.setAttribute('aria-pressed',String(link === btn));
    for (const section of panel.querySelectorAll('section[data-vcd-view]')) {
      section.hidden = section.dataset.vcdView !== btn.dataset.vcdPage;
    }
    root.scrollTop = 0;
    refresh?.();
  });
}
