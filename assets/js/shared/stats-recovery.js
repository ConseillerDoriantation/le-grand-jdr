import { aggregateVttRollDetails, isPublicStatsLog, mergeVttRollDetails, savingThrowStats, statsLogKey, validD20, vttLogTimeMs } from './stats-analysis.js';
import { localDayKey } from './format.js';
import { recordedSessionKeys } from './stats-session-groups.js';

const dayKey = /^\d{4}-\d{2}-\d{2}$/;
const sessionKey = /^\d{4}-\d{2}-\d{2}__[a-z0-9]+$/;
const safeKey = key => typeof key === 'string' && key.length > 0 && !Object.hasOwn(Object.prototype, key);
const signed = new Set(['resultTotal', 'attackResultTotal', 'supplementalResultTotal']);
const record = new Set(['biggestHit','biggestTaken']);
const conflict = () => { throw new Error('Ces compteurs ont changé ou ne sont pas encore synchronisés. Actualise les statistiques et vérifie le créneau.'); };

function entryDelta(log, day) {
  const who = log.characterId;
  if (log.type === 'roll' || log.type === 'craft') {
    const craft = log.type === 'craft';
    const skill = craft ? (/^Forge(?:\s*·|$)/u.test(log.statLabel || '') ? log.statLabel : 'Artisanat') : log.rollSkill;
    const natural = Number(craft ? log.d20 : log.rollRaw);
    const total = craft ? log.total : log.rollResult;
    if (!safeKey(who) || !safeKey(skill) || !validD20(natural) || !Number.isFinite(total)) return null;
    return { [who]:{ skills:{ [skill]:{
      rolls:1, trackedRolls:1, naturalTotal:natural, resultTotal:total,
      crits:Number(log.isCrit ?? natural === 20), fumbles:Number(log.isFumble ?? natural === 1),
    } } } };
  }
  const saves = log.statsSave && savingThrowStats(log);
  if (saves && safeKey(who)) return { [who]:{ saves } };
  // Seul le miroir appliqué est une preuve. Un message, un nom de PJ ou une
  // animation de dégâts ne permettent pas de reconstituer ces compteurs.
  const entries = Object.entries(log.statsDelta?.chars || {});
  if (!entries.length || log.shieldCancelled) return null;
  const chars = {};
  for (const [id, delta] of entries) {
    const bucket = delta?.byDate?.[day];
    if (!safeKey(id) || !bucket || delta.bySession || Object.keys(delta.byDate).length !== 1) return null;
    const { combat, spells } = bucket;
    chars[id] = {};
    for (const [group, obj] of Object.entries({ combat, spells })) {
      for (const [key, val] of Object.entries(obj || {})) {
        if (!safeKey(key) || !Number.isFinite(val) || (val < 0 && !signed.has(key))) return null;
        if (val && !(group === 'combat' && record.has(key))) (chars[id][group] ??= {})[key] = val;
      }
    }
    if (combat?.damageTakenEvents === 1 && combat.dmgTaken > 0) chars[id].combat.biggestTaken = combat.dmgTaken;
    if (!Object.keys(chars[id]).length) delete chars[id];
  }
  return Object.keys(chars).length ? chars : null;
}

// Copie uniquement les branches affectées. Une soustraction incohérente
// suspend la projection entière ; aucun compteur négatif n’est affiché.
function shift(base, part, sign, group = '', detail = false) {
  const out = { ...base };
  for (const [key, val] of Object.entries(part)) {
    if (!safeKey(key)) conflict();
    if (typeof val === 'number') {
      const was = out[key] ?? 0;
      if (!Number.isFinite(was) || !Number.isFinite(val)) conflict();
      if (group === 'combat' && record.has(key)) {
        out[key] = sign > 0 ? Math.max(was, val) : was > val ? was : 0;
      } else {
        const next = was + sign * val;
        if (!signed.has(key) && next < 0 && !detail) conflict();
        out[key] = signed.has(key) ? next : Math.max(0,next);
      }
    } else if (detail && Array.isArray(val)) {
      out[key] = val.map((v,i) => Math.max(0, (out[key]?.[i] || 0) + sign * v));
    } else if (detail && typeof val === 'boolean') {
      out[key] = sign > 0;
    } else if (val && typeof val === 'object' && !Array.isArray(val)) {
      out[key] = shift(out[key], val, sign, key, detail);
    } else conflict();
  }
  return out;
}

function checkDice(n, total) {
  if (total != null && n != null && (total < n || total > n * 20)) conflict();
}

function checkRemainder(bucket) {
  const c = bucket.combat || {};
  checkDice(c.attackRolls, c.attackRollTotal);
  checkDice(c.supplementalRolls, c.supplementalNaturalTotal);
  if (c.hits > c.attacks || c.damageEvents === 0 && c.damageTotal) conflict();
  for (const v of Object.values(bucket.skills || {})) {
    if (v.trackedRolls > v.rolls || v.crits + v.fumbles > v.rolls || !v.rolls && v.resultTotal) conflict();
    checkDice(v.trackedRolls, v.naturalTotal);
  }
  if (bucket.saves) checkDice(bucket.saves.rolls, bucket.saves.naturalTotal);
}

function hasValue(node) {
  return Object.entries(node || {}).some(([k,v]) => typeof v === 'number'
    ? !record.has(k) && v !== 0 : v && typeof v === 'object' && hasValue(v));
}

// Une séance virtuelle est datée et rattachable à la Trame comme une séance
// VTT. Les jets originaux et les totaux de campagne restent intacts.
function projectOne(data, r, rawKeys) {
  if (!sessionKey.test(r.target) || !Number.isSafeInteger(r.from) || !Number.isSafeInteger(r.to)
    || r.from >= r.to || r.to - r.from > 12 * 3600000 || !r.days || !Object.keys(r.days).length
    || typeof r.create !== 'boolean' || rawKeys.has(r.target) === r.create) conflict();
  const chars = { ...data.chars };
  for (const [day, part] of Object.entries(r.days)) {
    if (!dayKey.test(day)) conflict();
    for (const [id, delta] of Object.entries(part.chars)) {
      const c = chars[id];
      const source = c?.byDate?.[day], dest = c?.bySession?.[r.target];
      if (!safeKey(id) || !source || !hasValue(delta) || Object.hasOwn(data.removedCharacters || {},id)
          || Number(c.vttLogCutoffs?.[day]) >= r.from || Number(c.vttLogCutoffs?.[r.target]) >= r.from) conflict();
      if (delta.combat && [source,dest].some(row => row?.combat?.manualDamageDealt || row?.combat?.manualDamageTaken)) conflict();
      const left = shift(source,delta,-1);
      checkRemainder(left);
      const byDate = { ...c.byDate };
      if (hasValue(left)) byDate[day] = left;
      else delete byDate[day];
      chars[id] = { ...c, byDate, bySession:{ ...c.bySession,[r.target]:shift(dest,delta,1) } };
    }
  }
  const sessions = { ...data.sessions };
  if (r.create) sessions[r.target] = { ...sessions[r.target], date:r.target.slice(0,10),startedAt:r.from,endedAt:r.to };
  return { ...data,chars,sessions };
}

const overlaps = (a,b) => a.from < b.to && a.to > b.from;
export function projectRecoveries(data, list) {
  const applied = [];
  if (list?.length) {
    const raw = recordedSessionKeys(data);
    for (const r of list) {
      try {
        if (applied.some(p => overlaps(p,r) || (p.target === r.target && r.create))) continue;
        data = projectOne(data,r,raw);
        applied.push(r);
      } catch { /* Un effacement ou une correction est prioritaire : rattrapage signalé au MJ. */ }
    }
  }
  return { data,applied };
}

function compact(node) {
  if (Array.isArray(node)) return node.some(Boolean) ? node : null;
  if (!node || typeof node !== 'object') return node;
  const out = {};
  for (const [k,v] of Object.entries(node)) {
    const value = compact(v);
    if (safeKey(k) && (value || (k === 'resultTotal' && node.trackedRolls))) out[k] = value;
  }
  return Object.keys(out).length ? out : null;
}

export function previewRecovery(data, previous, logs, { from, to, target = '' }) {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || to <= from || to - from > 12 * 3600000) {
    throw new Error('Choisis un créneau de 12 h maximum.');
  }
  if (previous.some(r => overlaps(r,{from,to}))) throw new Error('Ce créneau recoupe un rattrapage. Annule-le ou ajuste les heures.');
  const day = localDayKey(new Date(from));
  const recovery = { from,to,create:!target,target:target || `${day}__${from.toString(36)}`,days:{},count:0 };
  const perDay = new Map(), seen = new Set(), actors = new Map();
  const cancelled = new Set(logs.filter(m => m?.actionUndone || m?.simulated || m?.shieldCancelled)
    .flatMap(m => [m.id,m.statsActionId]).filter(Boolean));
  let assigned = 0, skipped = 0;
  for (const log of logs) {
    const time = vttLogTimeMs(log?.createdAt);
    if (time == null || time < from || time >= to || !isPublicStatsLog(log)
      || cancelled.has(log.effectOf) || (log.id && seen.has(log.id))) continue;
    if (log.id) seen.add(log.id);
    if (!log.statsDelta && !['roll','craft','attack','attack-multi','cast','affliction-cast','save','concentration-save'].includes(log.type)) continue;
    if (log.statsSessionKey) { assigned++; continue; }
    const key = statsLogKey(log);
    const delta = dayKey.test(key) && entryDelta(log,key);
    if (!delta || !hasValue(delta)) { skipped++; continue; }
    if (!perDay.has(key)) perDay.set(key,[]);
    perDay.get(key).push(log);
    recovery.count++;
    const piece = recovery.days[key] ??= { chars:{} };
    piece.chars = shift(piece.chars,delta,1);
    for (const id of Object.keys(delta)) actors.set(id, (actors.get(id) || 0) + 1);
  }
  for (const [key, entries] of perDay) {
    const piece = recovery.days[key];
    const details = aggregateVttRollDetails(entries,{
      isCharacterLogExcluded:id => !safeKey(id) || !Object.hasOwn(piece.chars,id),
    });
    for (const [id,v] of Object.entries(details.byCharacter)) {
      if (v.combat?.biggestHit && piece.chars[id]?.combat) piece.chars[id].combat.biggestHit = v.combat.biggestHit;
    }
    piece.detail = compact(details) || {};
  }
  if (recovery.count && !projectRecoveries(data, [...previous,recovery]).applied.includes(recovery)) conflict();
  return { recovery,actors,assigned,skipped };
}

// Décaler aussi les histogrammes et les corrections du journal, sans toucher
// au résumé persistant utilisé pour les bilans bruts et les annulations VTT.
export function recoveryDetails(raw, key, applied) {
  let detail = raw;
  for (const r of applied) {
    if (r.days[key]?.detail && detail) {
      detail = shift(mergeVttRollDetails([detail]),mergeVttRollDetails([r.days[key].detail]),-1,'',true);
    }
    if (r.target === key) detail = mergeVttRollDetails([detail, ...Object.values(r.days).map(day => day.detail)]);
  }
  return detail;
}

export function changeRecovery(settings, recovery, remove = false) {
  const prior = settings?.sessionRecoveries || [];
  // Toujours contrôler les fusions du document relu par la transaction :
  // un autre MJ peut avoir regroupé la journée depuis l'aperçu.
  const pinned = remove ? (recovery.create ? [recovery.target] : []) : Object.keys(recovery.days);
  if (settings?.sessionMerges?.some(g => Array.isArray(g?.keys) && g.keys.some(k => pinned.includes(k)))) return null;
  const matches = r => r.from === recovery.from && r.to === recovery.to && r.target === recovery.target;
  if (remove ? !prior.some(matches) : prior.some(r => overlaps(r,recovery))) return null;
  const sessionRecoveries = remove ? prior.filter(r => !matches(r)) : [...prior,recovery];
  return { ...settings,sessionRecoveries };
}
