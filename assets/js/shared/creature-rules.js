// ══════════════════════════════════════════════════════════════════════════════
// RÈGLES DE CRÉATURE — catalogue fermé + calculs purs (partagé fiche MJ ⇄ VTT)
// ──────────────────────────────────────────────────────────────────────────────
// La fiche MJ (features/bestiary.js) ÉCRIT ces structures ; le VTT les LIT.
// Le texte d'un effet vient TOUJOURS d'ici, jamais d'une chaîne recopiée dans l'UI.
//
// Deux couches, volontairement séparées :
//   1. Catalogue (constantes) + math (fonctions pures) : aucune dépendance externe,
//      testables sous Node (tests/creature-rules.test.js). `pHit/pCrit/pMarge/pFail/
//      pDouble/pMax/odds/testAttack/parseDice/fmtP` n'importent RIEN du VTT.
//   2. Textes (libellés d'états/types) : dépendent de l'aventure → injectés via
//      `makeCreatureText({ damageTypes, conditions, stats })`. Aucun état global :
//      l'appelant passe les sources courantes (STORE.damageTypes, loadConditionLibrary()).
//
// Ids d’états = ceux de shared/conditions.js. « Empoisonné » pénalise les jets.
// Un venin qui retire des PV utilise les dégâts persistants de type Poison.
// ══════════════════════════════════════════════════════════════════════════════

import { jsonClone } from './clone.js';
/* ── Stats (abréviations système, fixes) ─────────────────── */
export const CR_STATS = [
  ['force', 'FOR'], ['dexterite', 'DEX'], ['constitution', 'CON'],
  ['intelligence', 'INT'], ['sagesse', 'SAG'], ['charisme', 'CHA'],
];
export const statAbbr = (k) => (CR_STATS.find(s => s[0] === k) || [k, '—'])[1];
export const plur = (n, w) => `${n} ${w}${Math.abs(n) > 1 ? 's' : ''}`;
export const clone = (o) => jsonClone(o ?? null);

/* ── Défenses : formes d'attaque + relations ──────────────
   Dans chaque segment : à gauche le plus protégé, à droite le plus vulnérable. */
export const FORMS = [
  { k: 'contact',    lbl: 'Au contact',         ico: '⚔', hit: true },
  { k: 'distance',   lbl: 'À distance',         ico: '➶', hit: true },
  { k: 'sorts',      lbl: 'Sorts',              ico: '✦', hit: true },
  { k: 'zone',       lbl: 'Effets de zone',     ico: '◎', hit: false },
  { k: 'nonMagique', lbl: 'Armes non magiques', ico: '⚒', hit: true },
];
// `toucher` vu du côté de l'attaquant (dis = l'attaque CONTRE elle a un désavantage).
export const HIT_REL = [
  { v: 'dis', g: 'dés.', lbl: 'Désavantage pour l’attaquant', txt: 'désavantage pour la toucher', c: '#4f8cff' },
  { v: '',    g: '—',    lbl: 'Normal', c: '#455468' },
  { v: 'adv', g: 'av.',  lbl: 'Avantage pour l’attaquant', txt: 'avantage pour la toucher', c: '#f59e0b' },
];
export const DMG_REL = [
  { v: 'imm', g: '∅',  lbl: 'Immunité — aucun dégât', txt: 'aucun dégât', c: '#94a3b8' },
  { v: 'res', g: '½',  lbl: 'Résistance — moitié des dégâts', txt: '½ dégâts', c: '#4f8cff' },
  { v: '',    g: '—',  lbl: 'Normal', c: '#455468' },
  { v: 'vul', g: '×2', lbl: 'Faiblesse — dégâts doublés', txt: 'dégâts ×2', c: '#f59e0b' },
];
export const ETAT_REL = [
  { v: 'imm', g: '∅',    lbl: 'Immunisée — jamais affectée', short: 'Immunisée', c: '#94a3b8' },
  { v: 'res', g: 'av.',  lbl: 'Résiste — avantage au JS', short: 'Résiste (av. au JS)', c: '#4f8cff' },
  { v: '',    g: '—',    lbl: 'Normal', short: '', c: '#455468' },
  { v: 'vul', g: 'dés.', lbl: 'Vulnérable — désavantage au JS', short: 'Vulnérable (dés. au JS)', c: '#f59e0b' },
];

/* ── Effets à l'impact (portés par une attaque naturelle) ─ */
export const ON = [
  { k: 'touche',   lbl: 'Si ça touche',                        sh: 'Si ça touche' },
  { k: 'critique', lbl: 'Sur un coup critique',                sh: 'Sur un critique' },
  { k: 'double',   lbl: 'Si deux dés de dégâts sont égaux',    sh: 'Sur un double' },
  { k: 'max',      lbl: 'Si un dé de dégâts fait son maximum', sh: 'Sur un dé au max' },
  { k: 'marge',    lbl: 'Si le toucher dépasse la CA de…',     sh: 'Marge' },
];
export const HIT_FX = [
  { k: 'etat',   lbl: 'Applique un état',       save: true,  half: false, def: { etat: 'stunned', duree: 1, js: { stat: 'constitution', dd: 12, ok: 'annule' } } },
  { k: 'dot',    lbl: 'Dégâts persistants',     save: true,  half: false, def: { f: '1d4', type: 'poison', duree: 3, js: { stat: 'constitution', dd: 12, ok: 'annule' } } },
  { k: 'bonus',  lbl: 'Dégâts supplémentaires', save: true,  half: true,  def: { f: '1d6', type: 'poison', js: null } },
  { k: 'pousse', lbl: 'Repousse la cible',      save: true,  half: false, def: { cases: 2, js: { stat: 'force', dd: 12, ok: 'annule' } } },
  { k: 'attire', lbl: 'Attire la cible',        save: true,  half: false, def: { cases: 2, js: null } },
  { k: 'drain',  lbl: 'Draine la vie',          save: false, half: false, def: { pct: 50 } },
];
export const hitFx = (k) => HIT_FX.find(x => x.k === k) || HIT_FX[0];
export const USAGE = [
  { k: 'volonte',  lbl: 'à volonté' },
  { k: 'recharge', lbl: 'recharge', def: 5 },
  { k: 'combat',   lbl: 'limitée par combat', def: 1 },
];

/* ── Règles de trait : QUAND → ALORS ─────────────────────
   fam 'mod' : actif tant que la condition est vraie. fam 'evt' : déclenché à un
   instant précis (peut être limité par combat). ctx 'atk' : lié à l'attaque → seuls
   les effets offensifs s'y rattachent. ask : indétectable seul → proposé au MJ. */
export const WHEN = [
  { k: 'toujours', fam: 'mod', ctx: 'self', lbl: 'En permanence' },
  { k: 'pv',       fam: 'mod', ctx: 'self', lbl: 'Selon ses PV restants', def: { cmp: 'le', v: 50, u: 'pct' } },
  { k: 'round1',   fam: 'mod', ctx: 'self', lbl: 'Pendant le premier round' },
  { k: 'allie',    fam: 'mod', ctx: 'atk',  lbl: 'Si un allié est adjacent à sa cible' },
  { k: 'cible',    fam: 'mod', ctx: 'atk',  lbl: 'Contre une cible dans un état', def: { etat: 'prone' } },
  { k: 'charge',   fam: 'mod', ctx: 'atk',  lbl: 'Après une course vers sa cible', def: { cases: 4 }, ask: true },
  { k: 'debut',    fam: 'evt', lbl: 'Au début de son tour' },
  { k: 'fin',      fam: 'evt', lbl: 'À la fin de son tour' },
  { k: 'touchee',  fam: 'evt', lbl: 'Quand une attaque la touche', def: { portee: 'contact' } },
  { k: 'zero',     fam: 'evt', lbl: 'Quand elle tombe à 0 PV' },
  { k: 'jsrate',   fam: 'evt', lbl: 'Quand elle rate un jet de sauvegarde', ask: true },
];
export const whenDef = (k) => WHEN.find(w => w.k === (k || 'toujours')) || WHEN[0];
export const PORTEE = { toutes: '', contact: ' au contact', distance: ' à distance' };
export const TFX = [
  { k: 'degats',      fam: 'mod', ctx: 'atk',  lbl: 'Dégâts en plus',              def: { f: '1d6', portee: 'toutes', type: '' } },
  { k: 'avantage',    fam: 'mod', ctx: 'atk',  lbl: 'Avantage à ses attaques',     def: { portee: 'toutes' } },
  { k: 'desavantage', fam: 'mod', ctx: 'atk',  lbl: 'Désavantage à ses attaques',  def: { portee: 'distance' } },
  { k: 'crit',        fam: 'mod', ctx: 'atk',  lbl: 'Critique élargi',             def: { v: 19 } },
  { k: 'impact',      fam: 'mod', ctx: 'atk',  lbl: 'Ses coups appliquent un état', def: { etat: 'prone', duree: 1, portee: 'toutes', js: { stat: 'dexterite', dd: 12, ok: 'annule' } } },
  { k: 'ca',          fam: 'mod', ctx: 'self', lbl: 'Modifie sa CA',               def: { v: 2 } },
  { k: 'rd',          fam: 'mod', ctx: 'self', lbl: 'Réduction de dégâts',         def: { v: 3, t: 'physiques' } },
  { k: 'seuil',       fam: 'mod', ctx: 'self', lbl: 'Seuil d’encaissement',        def: { v: 4 } },
  { k: 'soininv',     fam: 'mod', ctx: 'self', lbl: 'Les soins la blessent',       def: {} },
  { k: 'vit',         fam: 'mod', ctx: 'self', lbl: 'Déplacement particulier',     def: { v: 9, t: 'Vol' } },
  { k: 'pm',          fam: 'mod', ctx: 'self', lbl: 'Sorts à moindre coût',        def: { v: 1 } },
  { k: 'regen',       fam: 'evt', on: ['debut', 'fin'], lbl: 'Récupère des PV',              def: { v: 5, sauf: [] } },
  { k: 'aura',        fam: 'evt', on: ['debut', 'fin'], lbl: 'Affecte les créatures proches', def: { rayon: 1, f: '1d6', type: 'feu', etat: '', duree: 1, js: null } },
  { k: 'riposte',     fam: 'evt', on: ['touchee'], lbl: 'Blesse l’attaquant',       def: { f: '1d6', type: 'feu' } },
  { k: 'explose',     fam: 'evt', on: ['zero'],    lbl: 'Explose',                  def: { rayon: 2, f: '3d6', type: 'feu', js: { stat: 'dexterite', dd: 13, ok: 'moitie' } } },
  { k: 'survit',      fam: 'evt', on: ['zero'],    lbl: 'Reste debout à 1 PV',      def: {} },
  { k: 'reussit',     fam: 'evt', on: ['jsrate'],  lbl: 'Réussit le jet à la place', def: {} },
];
export const tfxDef = (k) => TFX.find(x => x.k === k) || TFX[0];
// Effets compatibles avec un déclencheur donné (sert à filtrer à la saisie).
export function fxAllowed(qk) {
  const w = whenDef(qk);
  return TFX.filter(f => w.fam === 'mod'
    ? f.fam === 'mod' && (f.ctx === 'atk' || w.ctx === 'self')
    : f.fam === 'evt' && f.on.includes(w.k));
}
// auto : appliqué par le VTT · ask : proposé au MJ au bon moment · txt : rien d'auto.
export function traitTag(t) {
  if (!(t.fx || []).length) return 'txt';
  return whenDef(t.quand?.k).ask ? 'ask' : 'auto';
}
// Seuil de PV d'un déclencheur `pv` : ≤ arrondi vers le bas, ≥ vers le haut.
export function pvThreshold(q, pvMax) {
  const v = +q.v || 0;
  if (q.u === 'pv') return v;
  return q.cmp === 'ge' ? Math.ceil(pvMax * v / 100) : Math.floor(pvMax * v / 100);
}

// Appariement d'une entrée de résistance d'ÉTAT ({t, k, label}) par id puis par
// libellé normalisé. `labels` = libellés candidats de l'état visé (courant + alias).
// Même rapprochement côté perso (resistances cat 'etat') et créature (resistEtats).
export function etatMatches(entry, condId, labels = []) {
  if (!entry) return false;
  const n = s => String(s || '').trim().toLowerCase();
  if (condId && n(entry.t) === n(condId)) return true;
  const el = n(entry.label);
  return !!el && labels.map(n).filter(Boolean).includes(el);
}

// Avantage/désavantage au TOUCHER imposé par les formes d'attaque d'une créature
// cible (Défenses §3.1), selon la nature de l'attaque entrante. `toucher` est vu
// du côté de l'attaquant : 'dis' = l'attaque CONTRE elle a un désavantage, 'adv' =
// un avantage. Une attaque peut relever de plusieurs formes (ex. distance + non
// magique) ; chacune contribue, la résolution adv/dis se fait chez l'appelant.
// Renvoie { adv, dis, formes:[{key, rel}] }.
export function formeAttackMods(formesAttaque, { isMelee = true, isSpell = false, isMagicWeapon = false } = {}) {
  const out = { adv: false, dis: false, formes: [] };
  if (!formesAttaque) return out;
  const keys = [isMelee ? 'contact' : 'distance'];
  if (isSpell) keys.push('sorts');
  if (!isSpell && !isMagicWeapon) keys.push('nonMagique');
  for (const key of keys) {
    const rel = formesAttaque[key]?.toucher;
    if (rel === 'adv') { out.adv = true; out.formes.push({ key, rel }); }
    else if (rel === 'dis') { out.dis = true; out.formes.push({ key, rel }); }
  }
  return out;
}

// Relation de DÉGÂTS nette imposée par les formes d'attaque d'une créature cible
// (Défenses §3.1), selon la nature de l'attaque entrante. Forme de délivrance :
// `zone` (AoE, pas de toucher) sinon `contact`/`distance` ; plus la nature
// `sorts` (si sort) ou `nonMagique` (arme non magique). Les relations se combinent
// via `combineRel`. Renvoie '', 'imm', 'res' ou 'vul'.
export function formeDamageRel(formesAttaque, { isMelee = true, isSpell = false, isMagicWeapon = false, isZone = false } = {}) {
  if (!formesAttaque) return '';
  const keys = [isZone ? 'zone' : (isMelee ? 'contact' : 'distance')];
  if (isSpell) keys.push('sorts');
  else if (!isMagicWeapon) keys.push('nonMagique');
  let rel = '';
  for (const k of keys) rel = combineRel(rel, formesAttaque[k]?.degats || '');
  return rel;
}

// ── Mitigations de dégâts propres aux créatures (Q1) ──────────────────────────
// Relation nette type⊕forme, hors absorption (gérée en amont) : l'immunité
// l'emporte ; une résistance et une vulnérabilité s'annulent ; deux relations de
// même sens ne se cumulent pas.
export function combineRel(a, b) {
  a = a || ''; b = b || '';
  if (a === 'imm' || b === 'imm') return 'imm';
  if ((a === 'res' && b === 'vul') || (a === 'vul' && b === 'res')) return '';
  return a || b;
}
// Applique, APRÈS la relation de type partagée (`applyDamageTypeInteraction`), les
// mitigations de la créature, sans modifier le chemin partagé avec les persos :
//  1. Immunité/Absorption de type : la forme n'y change rien (0 / soin conservés).
//  2. sinon relation NETTE type⊕forme, recalculée sur le total BRUT (pas de double
//     application), avec la même sémantique que le chemin partagé (res = plancher 1).
//  3. `rd` : réduction PLATE, la plus forte (pas de somme — l'appelant passe le max),
//     plancher 1.
//  4. `seuil` : tout ou rien, en DERNIER (un coup ≤ seuil est entièrement ignoré).
// `typeInteraction` = chaîne de `previewDamageInteraction` (ou null). `formeRel` =
// '', 'imm', 'res' ou 'vul'. Renvoie { dmgTotal, interaction } (négatif = soin).
export function applyBeastMitigations(rawTotal, { typeInteraction = null, formeRel = '', rd = 0, seuil = 0 } = {}) {
  if (typeInteraction === 'Immunité') return { dmgTotal: 0, interaction: 'Immunité' };
  if (typeInteraction === 'Absorption') return { dmgTotal: -Math.abs(rawTotal), interaction: 'Absorption' };
  if (rawTotal <= 0) return { dmgTotal: rawTotal, interaction: null };
  const typeRel = typeInteraction === 'Résistance' ? 'res' : typeInteraction === 'Faiblesse' ? 'vul' : '';
  const net = combineRel(typeRel, formeRel);
  let n = net === 'imm' ? 0 : net === 'res' ? Math.max(1, Math.floor(rawTotal / 2)) : net === 'vul' ? rawTotal * 2 : rawTotal;
  const interaction = net === 'imm' ? 'Immunité' : net === 'res' ? 'Résistance' : net === 'vul' ? 'Faiblesse' : null;
  if (n <= 0) return { dmgTotal: 0, interaction };
  if (rd > 0) n = Math.max(1, n - rd);
  if (seuil > 0 && n <= seuil) return { dmgTotal: 0, interaction };
  return { dmgTotal: n, interaction };
}

// ── Traits « Tant que… » (fam 'mod') : condition active ? ────────────────────
// Évalue le déclencheur d'un trait modificateur contre un contexte VTT fourni par
// l'appelant (il résout positions/états ; ici, pur et testable). Les déclencheurs
// 'evt' (debut/fin/touchee/zero/jsrate) ne sont PAS gérés ici (hooks dédiés).
//   ctx : { pv, pvMax, round, allyAdjacentToTarget, targetEtats:[ids], charge }
export function traitConditionActive(quand, ctx = {}) {
  const k = quand?.k || 'toujours';
  switch (k) {
    case 'toujours': return true;
    case 'round1':   return (ctx.round || 0) === 1;
    case 'pv': {
      const thr = pvThreshold(quand, +ctx.pvMax || 0);
      const hp = +ctx.pv || 0;
      return quand.cmp === 'ge' ? hp >= thr : hp <= thr;
    }
    case 'allie':  return !!ctx.allyAdjacentToTarget;
    case 'cible':  return Array.isArray(ctx.targetEtats) && ctx.targetEtats.includes(quand.etat);
    case 'charge': return !!ctx.charge;
    default:       return false;   // évènementiels : gérés par leurs propres hooks
  }
}

// Agrège les effets des traits « Tant que… » actifs pour un contexte donné.
// `rd` est renvoyé en LISTE {v,t} (l'appelant choisit la plus forte applicable au
// type de dégâts, cf. applyBeastMitigations). `critMin` = seuil critique le plus bas.
// `portee` d'un effet d'attaque vaut 'toutes' | 'contact' | 'distance'.
export function beastTraitMods(traits, ctx = {}) {
  const out = { ca: 0, rd: [], seuil: 0, critMin: null, adv: [], dis: [], degats: [], impact: [], vit: [], pm: 0, soininv: false, active: [] };
  if (!Array.isArray(traits)) return out;
  for (const t of traits) {
    const fx = Array.isArray(t.fx) ? t.fx : [];
    if (!fx.length) continue;                         // texte seul
    if (whenDef(t.quand?.k).fam !== 'mod') continue;  // seulement « Tant que… »
    if (!traitConditionActive(t.quand, ctx)) continue;
    out.active.push(t);
    for (const f of fx) {
      switch (f.k) {
        case 'ca':    out.ca += (+f.v || 0); break;
        case 'rd':    out.rd.push({ v: +f.v || 0, t: f.t || '' }); break;
        case 'seuil': out.seuil = Math.max(out.seuil, +f.v || 0); break;
        case 'soininv': out.soininv = true; break;
        case 'crit':  { const v = +f.v || 20; out.critMin = out.critMin == null ? v : Math.min(out.critMin, v); break; }
        case 'avantage':    out.adv.push({ portee: f.portee || 'toutes' }); break;
        case 'desavantage': out.dis.push({ portee: f.portee || 'distance' }); break;
        case 'degats':  if (f.f) out.degats.push({ f: f.f, portee: f.portee || 'toutes', type: f.type || '' }); break;
        case 'impact':  if (f.etat) out.impact.push({ etat: f.etat, duree: +f.duree || 1, portee: f.portee || 'toutes', js: f.js || null }); break;
        case 'vit':     out.vit.push({ v: +f.v || 0, t: f.t || '' }); break;
        case 'pm':      out.pm += (+f.v || 0); break;
      }
    }
  }
  return out;
}

// Une portée d'effet d'attaque ('toutes'|'contact'|'distance') s'applique-t-elle à
// cette attaque ? `isMelee` dérivé de la portée de l'option (≤1 = contact).
export function beastAttackScopeMatches(portee, { isMelee = true } = {}) {
  if (!portee || portee === 'toutes') return true;
  return portee === 'contact' ? !!isMelee : !isMelee;
}

// ── Déclencheurs évènementiels de tour (debut/fin) : regen / aura ────────────
// Renvoie les effets `regen` {v, sauf:[typeIds], trigger, nom} des traits déclenchés
// au début OU à la fin du tour (le VTT applique une fois par round). `sauf` = types
// de dégâts qui bloquent la régénération s'ils ont été subis depuis le dernier tour.
export function beastTurnRegen(traits) {
  const out = [];
  if (!Array.isArray(traits)) return out;
  for (const t of traits) {
    const w = whenDef(t.quand?.k);
    if (w.fam !== 'evt' || !(w.k === 'debut' || w.k === 'fin')) continue;
    for (const f of (Array.isArray(t.fx) ? t.fx : [])) {
      if (f.k === 'regen' && (+f.v || 0) > 0) {
        out.push({ v: +f.v || 0, sauf: Array.isArray(f.sauf) ? f.sauf.slice() : [], trigger: w.k, nom: t.nom || '' });
      }
    }
  }
  return out;
}

// Auras `aura {rayon, f, type, etat, duree, js}` des traits déclenchés au début/fin
// du tour. Le VTT applique en rayon autour de la créature (dégâts + état optionnel).
export function beastTurnAuras(traits) {
  const out = [];
  if (!Array.isArray(traits)) return out;
  for (const t of traits) {
    const w = whenDef(t.quand?.k);
    if (w.fam !== 'evt' || !(w.k === 'debut' || w.k === 'fin')) continue;
    for (const f of (Array.isArray(t.fx) ? t.fx : [])) {
      if (f.k !== 'aura') continue;
      out.push({
        rayon: Math.max(1, +f.rayon || 1), f: f.f || '', type: f.type || '',
        etat: f.etat || '', duree: Math.max(1, +f.duree || 1), js: f.js || null,
        trigger: w.k, nom: t.nom || '',
      });
    }
  }
  return out;
}

// Effets du déclencheur `zero` (créature tombe à 0 PV) : `survit` (reste à 1 PV) et
// `explose` (AoE autour d'elle, `js` = save sur les DÉGÂTS). Renvoie le premier de
// chaque, avec leurs `usages` (par combat) et une `key` pour le décompte.
export function beastZeroFx(traits) {
  const out = { survit: null, explose: null };
  if (!Array.isArray(traits)) return out;
  traits.forEach((t, i) => {
    if ((t.quand?.k) !== 'zero') return;
    for (const f of (Array.isArray(t.fx) ? t.fx : [])) {
      if (f.k === 'survit' && !out.survit) out.survit = { usages: t.usages ?? null, key: `zero_${i}`, nom: t.nom || '' };
      if (f.k === 'explose' && !out.explose) out.explose = {
        rayon: Math.max(1, +f.rayon || 1), f: f.f || '', type: f.type || '',
        js: f.js || null, usages: t.usages ?? null, key: `zero_${i}`, nom: t.nom || '',
      };
    }
  });
  return out;
}

// Effet du déclencheur `jsrate` (la créature rate un jet de sauvegarde) : `reussit`
// (réussit à la place). Résistance légendaire. `usages` = nombre par combat.
export function beastLegendaryResist(traits) {
  if (!Array.isArray(traits)) return null;
  for (let i = 0; i < traits.length; i++) {
    const t = traits[i];
    if ((t.quand?.k) !== 'jsrate') continue;
    if ((Array.isArray(t.fx) ? t.fx : []).some(f => f.k === 'reussit')) {
      return { usages: t.usages ?? null, key: `jsrate_${i}`, nom: t.nom || '' };
    }
  }
  return null;
}

// Premier trait `charge` actionnable (fx non vide) d'une créature : élan avant de
// frapper au contact. `ask:true` → l'appelant demande au MJ si l'attaque est une
// charge, puis pose `ctx.charge` (lu par beastTraitMods). Renvoie `{cases, nom, fx}|null`.
export function beastChargeTrait(traits) {
  if (!Array.isArray(traits)) return null;
  for (const t of traits) {
    if ((t.quand?.k) !== 'charge') continue;
    if (Array.isArray(t.fx) && t.fx.length) {
      return { cases: Math.max(1, +t.quand?.cases || 4), nom: t.nom || '', fx: t.fx };
    }
  }
  return null;
}

// Une seule explication pour les alertes du registre et la simulation en direct.
export function attackTriggerIssue(when, diceCount, automatic) {
  if (when === 'double' && diceCount < 2) {
    return { key:'rider_double', reason:'un double demande au moins deux dés de dégâts' };
  }
  if (when === 'max' && !diceCount) {
    return { key:'rider_max', reason:'le maximum demande un dé de dégâts' };
  }
  if (automatic && (when === 'critique' || when === 'marge')) {
    return { key:'rider_autohit', reason:when === 'critique'
      ? 'pas de critique avec un toucher automatique'
      : 'pas de marge sans jet de toucher' };
  }
  return null;
}

export function beastAttackRiderWarnings(arme) {
  if (!Array.isArray(arme?.effets) || !arme.effets.length) return [];
  const nDice = parseDice(arme.degats).dice.length;
  const out = [];
  for (const r of arme.effets) {
    const issue = attackTriggerIssue(r?.quand,nDice,arme.toucherAuto);
    if (issue) out.push({ key:issue.key, lbl:`${arme.nom || 'Attaque'} : ${issue.reason}` });
  }
  return out;
}

// Ripostes `riposte {f, type}` des traits `touchee` (déclenchés quand une attaque
// touche la créature). `portee` = 'contact' (attaquant au corps à corps seulement) ou
// 'toute'. `usages` (par combat) = nombre ou null (illimité). `key` identifie le trait
// pour le décompte des usages.
export function beastRipostes(traits) {
  const out = [];
  if (!Array.isArray(traits)) return out;
  traits.forEach((t, i) => {
    if ((t.quand?.k) !== 'touchee') return;
    const portee = t.quand?.portee || 'contact';
    for (const f of (Array.isArray(t.fx) ? t.fx : [])) {
      if (f.k === 'riposte' && f.f) {
        out.push({ f: f.f, type: f.type || '', portee, usages: t.usages ?? null, key: `touchee_${i}`, nom: t.nom || '' });
      }
    }
  });
  return out;
}

/* ── Modèles (ids d'états/types à résoudre contre l'aventure par l'appelant) ─ */
export const RIDER_TPL = [
  { lbl: 'Venin',      r: { quand: 'touche',   k: 'dot',   f: '1d6', type: 'poison', duree: 3, js: { stat: 'constitution', dd: 12, ok: 'annule' } } },
  { lbl: 'Assommer',   r: { quand: 'double',   k: 'etat',  etat: 'stunned', duree: 1, js: { stat: 'constitution', dd: 13, ok: 'annule' } } },
  { lbl: 'Renverser',  r: { quand: 'touche',   k: 'etat',  etat: 'prone', duree: 1, js: { stat: 'dexterite', dd: 12, ok: 'annule' } } },
  { lbl: 'Agripper',   r: { quand: 'touche',   k: 'etat',  etat: 'grappled', duree: 2, js: { stat: 'force', dd: 12, ok: 'annule' } } },
  { lbl: 'Toile',      r: { quand: 'touche',   k: 'etat',  etat: 'restrained', duree: 2, js: { stat: 'force', dd: 12, ok: 'annule' } } },
  { lbl: 'Saignement', r: { quand: 'critique', k: 'dot',   f: '1d4', type: 'tranchant', duree: 3, js: null } },
  { lbl: 'Drain',      r: { quand: 'touche',   k: 'drain', pct: 50 } },
  { lbl: 'Projection', r: { quand: 'marge',    marge: 5, k: 'pousse', cases: 2, js: null } },
];
export const TRAIT_TPL = [
  { lbl: 'Tactique de meute', t: { nom: 'Tactique de meute', desc: 'Elle profite de chaque ouverture laissée par les siens.', quand: { k: 'allie' }, fx: [{ k: 'avantage', portee: 'toutes' }] } },
  { lbl: 'Frénésie', t: { nom: 'Frénésie', desc: 'Blessée, elle frappe plus fort.', quand: { k: 'pv', cmp: 'le', v: 50, u: 'pct' }, fx: [{ k: 'degats', f: '1d6', portee: 'toutes', type: '' }] } },
  { lbl: 'Charge', t: { nom: 'Charge', desc: 'Elle prend de l’élan avant de frapper.', quand: { k: 'charge', cases: 4 }, fx: [{ k: 'degats', f: '2d6', portee: 'contact', type: '' }, { k: 'impact', etat: 'prone', duree: 1, portee: 'contact', js: { stat: 'force', dd: 13, ok: 'annule' } }] } },
  { lbl: 'Embuscade', t: { nom: 'Embuscade', desc: 'Elle frappe avant qu’on la voie.', quand: { k: 'round1' }, fx: [{ k: 'avantage', portee: 'toutes' }] } },
  { lbl: 'Régénération', t: { nom: 'Régénération', desc: 'Ses chairs se recousent, sauf si on les brûle.', quand: { k: 'debut' }, fx: [{ k: 'regen', v: 5, sauf: ['feu', 'acide'] }] } },
  { lbl: 'Peau épineuse', t: { nom: 'Peau épineuse', desc: 'La frapper à mains nues est une mauvaise idée.', quand: { k: 'touchee', portee: 'contact' }, fx: [{ k: 'riposte', f: '1d4', type: 'perforant' }] } },
  { lbl: 'Aura', t: { nom: 'Aura brûlante', desc: 'L’air brûle autour d’elle.', quand: { k: 'debut' }, fx: [{ k: 'aura', rayon: 1, f: '1d6', type: 'feu', etat: '', duree: 1, js: null }] } },
  { lbl: 'Explosion mortelle', t: { nom: 'Explosion mortelle', desc: 'Elle ne meurt pas seule.', quand: { k: 'zero' }, fx: [{ k: 'explose', rayon: 2, f: '3d6', type: 'feu', js: { stat: 'dexterite', dd: 13, ok: 'moitie' } }] } },
  { lbl: 'Acharnement', t: { nom: 'Acharnement', desc: 'Elle refuse de tomber.', quand: { k: 'zero' }, fx: [{ k: 'survit' }], usages: 1 } },
  { lbl: 'Résistance légendaire', t: { nom: 'Résistance légendaire', desc: 'Elle choisit de ne pas céder.', quand: { k: 'jsrate' }, fx: [{ k: 'reussit' }], usages: 3 } },
  { lbl: 'Armure naturelle', t: { nom: 'Armure naturelle', desc: 'Un cuir ou une carapace qui encaisse les coups.', quand: { k: 'toujours' }, fx: [{ k: 'rd', v: 3, t: 'physiques' }] } },
  { lbl: 'Soins inversés', t: { nom: 'Soins inversés', desc: '', quand: { k: 'toujours' }, fx: [{ k: 'soininv' }] } },
  { lbl: 'Trait libre', t: { nom: 'Nouveau trait', desc: '', fx: [] } },
];
// Profils : posent les trois axes de défense d'un coup (ids à résoudre par l'appelant).
export const PROFILS = [
  { lbl: 'Mort-vivant', types: { immunites: ['poison'], resistances: ['necrotique'], faiblesses: ['radiant'] }, etats: { charmed: 'imm', frightened: 'imm' } },
  { lbl: 'Artificiel',  types: { immunites: ['poison', 'psychique'] }, formes: { nonMagique: { degats: 'res' } }, etats: { charmed: 'imm', frightened: 'imm', paralyzed: 'imm', petrified: 'imm' } },
  { lbl: 'Nuée',        types: { resistances: ['tranchant', 'perforant', 'contondant'] }, formes: { distance: { toucher: 'dis' }, zone: { degats: 'vul' } }, etats: { grappled: 'imm', restrained: 'imm', prone: 'imm', stunned: 'imm', paralyzed: 'imm', charmed: 'imm', frightened: 'imm' } },
  { lbl: 'Incorporel',  types: { immunites: ['poison'], resistances: ['necrotique'] }, formes: { nonMagique: { degats: 'res' } }, etats: { grappled: 'imm', restrained: 'imm', prone: 'imm' } },
  { lbl: 'Vase',        types: { immunites: ['acide'] }, etats: { blinded: 'imm', charmed: 'imm', deafened: 'imm', frightened: 'imm', prone: 'imm' } },
  { lbl: 'De feu',      types: { immunites: ['feu'], faiblesses: ['froid'] } },
  { lbl: 'De pierre',   types: { resistances: ['tranchant', 'perforant'], faiblesses: ['contondant'] }, etats: { petrified: 'imm' } },
  { lbl: 'Fiélon',      types: { resistances: ['feu', 'poison'], faiblesses: ['radiant'] }, etats: { frightened: 'imm' } },
  { lbl: 'Aucun' },
];

/** Les anciens enregistrements sans identifiant sont référencés par leur
 * indice dans les carnets. N'écrit rien quand le MJ ouvre la créature. */
export function ensureAttackIds(attacks) {
  const used = new Set();
  for (const [i, a] of attacks.entries()) {
    let id = String(a.id || '');
    if (!id || used.has(id)) {
      id = `idx_${i}`;
      while (used.has(id)) id += '_';
    }
    a.id = id;
    used.add(id);
  }
  return attacks;
}

/** Avant armesNaturelles, la formule contenait déjà tous les bonus. */
export function legacyAttacks(creature) {
  if (creature.armesNaturelles?.length || !Array.isArray(creature.attaques)) return [];
  return creature.attaques.flatMap((a, i) => a?.degats ? [{
    ...a, id:`idx_${i}`, nom:a.nom || `Attaque ${i+1}`, degats:String(a.degats),
    degatsStat:'none', degatsFlat:0, toucherStat:'none', toucherAuto:false,
    toucherFlat:parseInt(a.toucher) || 0, portee:parseInt(a.portee) || 1,
    damageTypeId:a.damageTypeId || 'physique', format:a.format || 'physique',
    info:a.info || a.effet || '',
  }] : []);
}

// Gabarits : portée en cases (comme la table), ou contact.
export const ARMES_TPL = [
  { lbl: 'Griffes',    a: { nom: 'Griffes', degats: '1d6', degatsStat: 'force', toucherStat: 'force', portee: 'contact', format: 'physique', damageTypeId: 'tranchant' } },
  { lbl: 'Morsure',    a: { nom: 'Morsure', degats: '1d8', degatsStat: 'force', toucherStat: 'force', portee: 'contact', format: 'physique', damageTypeId: 'perforant' } },
  { lbl: 'Écrasement', a: { nom: 'Écrasement', degats: '2d6', degatsStat: 'force', toucherStat: 'force', portee: 'contact', format: 'physique', damageTypeId: 'contondant' } },
  { lbl: 'Souffle',    a: { nom: 'Souffle', degats: '3d6', degatsStat: 'constitution', toucherAuto: true, portee: 6, format: 'magique', damageTypeId: 'feu', usage: { k: 'recharge', v: 5 } } },
  { lbl: 'Projectile', a: { nom: 'Crachat', degats: '1d6', degatsStat: 'dexterite', toucherStat: 'dexterite', portee: 18, format: 'physique', damageTypeId: 'acide' } },
  { lbl: 'Décharge',   a: { nom: 'Décharge arcanique', degats: '2d6', degatsStat: 'intelligence', toucherStat: 'intelligence', portee: 12, format: 'magique', damageTypeId: 'force' } },
];

// ══════════════════════════════════════════════════════════════════════════════
// MATH PURE — probabilités et jet d'essai. AUCUNE dépendance externe.
// d20 : 1 rate toujours, 20 touche toujours.
// ══════════════════════════════════════════════════════════════════════════════
const d20p = (pred) => { let n = 0; for (let r = 1; r <= 20; r++) if (pred(r)) n++; return n / 20; };
const withMode = (p, m) => m === 'adv' ? 1 - (1 - p) ** 2 : m === 'dis' ? p * p : p;

export const pHit = (o) => o.auto ? 1 : withMode(d20p(r => r >= (o.critMin || 20) || (r !== 1 && r + o.bonus >= o.ca)), o.mode);
export const pCrit = (o) => o.auto ? 0 : withMode((21 - (o.critMin || 20)) / 20, o.mode);
export const pMarge = (o, m) => o.auto ? 0 : withMode(d20p(r => r !== 1 && r + o.bonus >= o.ca + m), o.mode);
export const pFail = (mod, dd) => d20p(r => !(r === 20 || (r !== 1 && r + mod >= dd)));

export function parseDice(f) {
  const out = { dice: [], flat: 0 };
  String(f || '').replace(/\s+/g, '').replace(/([+-]?)(\d*)d(\d+)|([+-]?)(\d+)/gi, (m, s1, n, sz, s2, k) => {
    if (sz) { const c = Math.min(+(n || 1), 30); for (let i = 0; i < c; i++) out.dice.push(+sz); }
    else if (k) out.flat += (s2 === '-' ? -1 : 1) * +k;
    return '';
  });
  return out;
}
// Probabilité qu'au moins deux dés de tailles `sizes` tombent sur la même face.
export function pDouble(sizes) {
  if (sizes.length < 2) return 0;
  // Du plus petit au plus grand dé : si les i faces précédentes sont distinctes,
  // elles sont toutes possibles sur le suivant. Il reste donc taille − i choix.
  const sorted = [...sizes].sort((a, b) => a - b);
  let distinct = 1;
  for (let i = 1; i < sorted.length; i++) {
    if (i >= sorted[i]) return 1;
    distinct *= (sorted[i] - i) / sorted[i];
  }
  return 1 - distinct;
}
export const pMax = (sizes) => sizes.length ? 1 - sizes.reduce((a, s) => a * (s - 1) / s, 1) : 0;

// Chance qu'un effet à l'impact prenne, par attaque lancée (+ étapes décomposées).
export function odds(r, o) {
  const steps = [];
  switch (r.quand) {
    case 'touche':   steps.push(['touche', pHit(o)]); break;
    case 'critique': steps.push(['critique', pCrit(o)]); break;
    case 'double':   steps.push(['touche', pHit(o)], ['double', pDouble(o.sizes)]); break;
    case 'max':      steps.push(['touche', pHit(o)], ['dé au max', pMax(o.sizes)]); break;
    case 'marge':    steps.push([`marge ${r.marge || 5}+`, pMarge(o, r.marge || 5)]); break;
  }
  if (r.js?.stat && r.js.ok !== 'moitie' && hitFx(r.k).save) steps.push(['JS raté', pFail(o.jsMod, r.js.dd || 10)]);
  return { p: steps.reduce((a, s) => a * s[1], 1), steps };
}
export const fmtP = (p) => {
  const v = p * 100;
  if (v >= 99.5) return '100 %';
  if (v <= 0) return '0 %';
  if (v < 1) return '< 1 %';
  return `${v < 10 ? v.toFixed(1).replace('.', ',').replace(',0', '') : Math.round(v)} %`;
};

const rollDie = (s) => 1 + Math.floor(Math.random() * s);
function rollF(f) {
  const p = parseDice(f), faces = p.dice.map(s => ({ s, v: rollDie(s) }));
  return { faces, flat: p.flat, total: faces.reduce((a, d) => a + d.v, 0) + p.flat };
}
function saveRoll(mod, dd) { const d = rollDie(20), tot = d + mod; return { d, mod, tot, dd, ok: d === 20 || (d !== 1 && tot >= dd) }; }

// Jet d'essai de la fiche MJ. Pur hormis Math.random.
// `o.critTotal({ baseRoll, diceMax, critRoll, fixedBonus })` → total des dégâts sur
// critique (branche la vraie formule de l'aventure, calcCriticalEffectTotal). Absent :
// pas de bonus critique (le critique touche seulement, sans doubler), comme la maquette.
export function testAttack(o) {
  const res = { auto: o.auto, bonus: o.bonus, ca: o.ca, mode: o.mode, fired: [] };
  if (!o.auto) {
    const a = rollDie(20), b = o.mode ? rollDie(20) : null;
    res.d20s = b == null ? [a] : [a, b];
    res.d20 = o.mode === 'adv' ? Math.max(a, b) : o.mode === 'dis' ? Math.min(a, b) : a;
    res.total = res.d20 + o.bonus;
    res.crit = res.d20 >= (o.critMin || 20);
    res.hit = res.crit || (res.d20 !== 1 && res.total >= o.ca);
  } else res.hit = true;
  if (!res.hit) return res;
  const dm = rollF(o.dice);
  const vals = dm.faces.map(f => f.v);
  res.faces = dm.faces; res.flat = o.flat;
  res.double = vals.length > 1 && new Set(vals).size < vals.length;
  res.max = dm.faces.some(f => f.v === f.s);
  res.extra = (o.extra || []).map(x => ({ ...x, roll: rollF(x.f) }));
  const extraTotal = res.extra.reduce((s, x) => s + x.roll.total, 0);
  const fixedBonus = o.flat + extraTotal;
  if (res.crit && typeof o.critTotal === 'function') {
    const diceMax = dm.faces.reduce((a, d) => a + d.s, 0);
    const critRoll = rollF(o.dice).faces.reduce((a, d) => a + d.v, 0); // relance des dés seuls
    res.dmg = Math.max(0, o.critTotal({ baseRoll: dm.total, diceMax, critRoll, fixedBonus }));
  } else {
    res.dmg = Math.max(0, dm.total + o.flat + extraTotal);
  }
  (o.riders || []).forEach(r => {
    if (!riderFires(r, { crit: res.crit, double: res.double, max: res.max, total: res.total, ca: o.ca, auto: o.auto })) return;
    const save = r.js?.stat && hitFx(r.k).save ? saveRoll(o.jsMod, r.js.dd || 10) : null;
    const out = { r, save, applied: !(save && save.ok) };
    if (r.k === 'drain') out.heal = Math.floor(res.dmg * (r.pct || 50) / 100);
    if (r.k === 'bonus') {
      const b = rollF(r.f); out.faces = b.faces;
      out.bonus = save && save.ok ? (r.js.ok === 'moitie' ? Math.floor(b.total / 2) : 0) : b.total;
      out.applied = out.bonus > 0;
    }
    res.fired.push(out);
  });
  return res;
}

// Un effet à l'impact se déclenche-t-il sur ce jet ? (le toucher est présumé acquis)
// `touche` = toujours · `critique` · `double` (≥2 dés même face) · `max` (≥1 dé au
// max) · `marge` (total − CA ≥ marge, impossible en toucher auto). Source unique
// partagée par le jet d'essai de la fiche et le branchement VTT.
export function riderFires(r, { crit = false, double = false, max = false, total = 0, ca = 0, auto = false } = {}) {
  switch (r?.quand) {
    case 'critique': return !!crit;
    case 'double':   return !!double;
    case 'max':      return !!max;
    case 'marge':    return !auto && (total - ca) >= (r.marge || 5);
    case 'touche':
    default:         return true;
  }
}
// Effets d'arme déclenchés sur un jet RÉEL déjà tiré. `faces` = [{s,v}] des dés de
// dégâts (s = taille, v = valeur) pour double/max. `total`/`ca` pour la marge.
export function ridersFired(effets, { hit = false, crit = false, faces = [], total = 0, ca = 0, auto = false } = {}) {
  if (!hit || !Array.isArray(effets) || !effets.length) return [];
  const vals = faces.map(f => (f && typeof f === 'object' ? f.v : f));
  const double = vals.length > 1 && new Set(vals).size < vals.length;
  const max = faces.some(f => f && typeof f === 'object' && f.s && f.v === f.s);
  return effets.filter(r => riderFires(r, { crit, double, max, total, ca, auto }));
}

// ══════════════════════════════════════════════════════════════════════════════
// TEXTES — dépendent de l'aventure (types/états). Injectés, sans état global.
// `damageTypes` : [{ id, label }] (STORE.damageTypes). `conditions` : [{ id, label,
// icon, save, dur }] (loadConditionLibrary() normalisée par l'appelant).
// ══════════════════════════════════════════════════════════════════════════════
export function makeCreatureText({ damageTypes = [], conditions = [] } = {}) {
  const tl = (id) => damageTypes.find(t => t.id === id)?.label || id || '—';
  const condOf = (id) => conditions.find(c => c.id === id) || null;
  const condTxt = (id) => { const c = condOf(id); return c ? `${c.icon || ''} ${c.label}`.trim() : 'état ?'; };

  const formTxt = (o = {}) => [
    HIT_REL.find(r => r.v && r.v === o.toucher)?.txt,
    DMG_REL.find(r => r.v && r.v === o.degats)?.txt,
  ].filter(Boolean).join(' · ');

  const usageTxt = (u) => {
    if (!u || u.k === 'volonte') return 'à volonté';
    if (u.k === 'recharge') return `recharge ${u.v || 5}–6`;
    return `${u.v || 1}× par combat`;
  };
  const jsTxt = (js) => (!js || !js.stat) ? '' : `JS ${statAbbr(js.stat)} DD ${js.dd || 10}${js.ok === 'moitie' ? ' · moitié si réussi' : ''}`;

  const riderWhen = (r) => r.quand === 'marge'
    ? `Si le toucher dépasse la CA de ${r.marge || 5}`
    : (ON.find(o => o.k === r.quand) || ON[0]).sh;
  const riderWhat = (r) => {
    switch (r.k) {
      case 'etat':   return `${condTxt(r.etat)} ${plur(r.duree || 1, 'tour')}`;
      case 'dot':    return `${r.f || '1d4'} ${tl(r.type)} par tour, ${plur(r.duree || 1, 'tour')}`;
      case 'bonus':  return `+${r.f || '1d6'} ${tl(r.type)}`;
      case 'pousse': return `repousse de ${plur(r.cases || 1, 'case')}`;
      case 'attire': return `attire de ${plur(r.cases || 1, 'case')}`;
      case 'drain':  return `soigne la créature de ${r.pct || 50} % des dégâts`;
    }
    return '';
  };

  const whenTxt = (q = {}) => {
    switch (q.k || 'toujours') {
      case 'toujours': return 'En permanence';
      case 'pv':      return `Tant que ses PV sont ${q.cmp === 'ge' ? '≥' : '≤'} ${q.v ?? 50}${q.u === 'pv' ? ' PV' : ' %'}`;
      case 'round1':  return 'Pendant le premier round du combat';
      case 'allie':   return 'Si un allié est adjacent à sa cible';
      case 'cible':   return `Contre une cible ${condTxt(q.etat)}`;
      case 'charge':  return `Après une course d’au moins ${plur(q.cases || 4, 'case')} vers sa cible`;
      case 'debut':   return 'Au début de son tour';
      case 'fin':     return 'À la fin de son tour';
      case 'touchee': return q.portee === 'toute' ? 'Quand une attaque la touche' : 'Quand on la touche au contact';
      case 'zero':    return 'Quand elle tombe à 0 PV';
      case 'jsrate':  return 'Quand elle rate un jet de sauvegarde';
    }
    return '';
  };
  const whenShort = (q = {}) => {
    switch (q.k) {
      case 'pv':     return `PV ${q.cmp === 'ge' ? '≥' : '≤'} ${q.v ?? 50}${q.u === 'pv' ? '' : ' %'}`;
      case 'round1': return '1er round';
      case 'allie':  return 'allié adjacent';
      case 'cible':  return `cible ${condOf(q.etat)?.label.toLowerCase() || '?'}`;
      case 'charge': return 'après une charge';
    }
    return '';
  };
  const tfxTxt = (f) => {
    const P = PORTEE[f.portee || 'toutes'] ?? '';
    const js = f.js?.stat ? ` · ${jsTxt(f.js)}` : '';
    switch (f.k) {
      case 'degats':      return `+${f.f || '1d6'} dégâts${f.type ? ' ' + tl(f.type) : ''}${P}`;
      case 'avantage':    return `Avantage à ses attaques${P}`;
      case 'desavantage': return `Désavantage à ses attaques${P}`;
      case 'crit':        return `Critique sur ${f.v || 19}–20`;
      case 'impact':      return `Ses coups${P} : ${condTxt(f.etat)} ${plur(f.duree || 1, 'tour')}${js}`;
      case 'ca':          return `${(+f.v || 0) >= 0 ? '+' : '−'}${Math.abs(+f.v || 0)} CA`;
      case 'rd':          return `−${f.v || 0} dégâts ${f.t || 'physiques'} subis`;
      case 'seuil':       return `Ignore les coups de ${f.v || 0} dégâts ou moins`;
      case 'soininv':     return 'Les soins reçus la blessent au lieu de la soigner';
      case 'vit':         return `${f.t || 'Vol'} ${f.v || 0} m`;
      case 'pm':          return `−${f.v || 1} PM sur ses sorts`;
      case 'regen':       return `Récupère ${f.v || 0} PV${(f.sauf || []).length ? ` — bloqué par ${f.sauf.map(tl).join(', ')}` : ''}`;
      case 'aura':        return `Créatures à ${plur(f.rayon || 1, 'case')} : ${[f.f ? `${f.f} ${tl(f.type)}` : '', f.etat ? condTxt(f.etat) : ''].filter(Boolean).join(' + ') || '—'}${js}`;
      case 'riposte':     return `L’attaquant subit ${f.f || '1d4'} ${tl(f.type)}`;
      case 'explose':     return `${f.f || '3d6'} ${tl(f.type)} à ${plur(f.rayon || 2, 'case')}${js}`;
      case 'survit':      return 'Reste debout à 1 PV';
      case 'reussit':     return 'Réussit le jet à la place';
    }
    return '';
  };
  const tfxShort = (f) => {
    switch (f.k) {
      case 'degats':      return `+${f.f || '1d6'}${f.type ? ' ' + tl(f.type) : ''}`;
      case 'avantage':    return 'avantage';
      case 'desavantage': return 'désavantage';
      case 'crit':        return `crit. ${f.v || 19}–20`;
      case 'impact':      return condTxt(f.etat);
    }
    return tfxTxt(f);
  };

  return { tl, condOf, condTxt, formTxt, usageTxt, jsTxt, riderWhen, riderWhat, whenTxt, whenShort, tfxTxt, tfxShort };
}
