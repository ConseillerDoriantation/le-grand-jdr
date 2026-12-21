// Calculs du calendrier glissant et mutations des séances, sans DOM ni Firestore.
import { agendaSessionTime, validAgendaTime, isAgendaSessionConfirmed, isAgendaSessionUpcoming, moveAgendaSession, removeAgendaSession } from '../shared/agenda-sessions.js';
import { calendarDayDiff as dayDistance } from './agenda-utils.js';
import { localDayKey } from '../shared/format.js';

export const AGENDA_SLOTS = [
  { id:'m', label:'Matin',      short:'M', hours:'9h–13h',  times:['09:30','10:00','10:30','11:00'], def:'10:00' },
  { id:'a', label:'Après-midi', short:'A', hours:'14h–18h', times:['14:00','14:30','15:00','16:00'], def:'14:30' },
  { id:'s', label:'Soir',       short:'S', hours:'19h–23h', times:['19:00','20:00','20:30','21:00'], def:'20:30' },
];
export const AGENDA_DAYS = [
  { id:'mon', label:'Lun', long:'lundi' }, { id:'tue', label:'Mar', long:'mardi' }, { id:'wed', label:'Mer', long:'mercredi' },
  { id:'thu', label:'Jeu', long:'jeudi' }, { id:'fri', label:'Ven', long:'vendredi' }, { id:'sat', label:'Sam', long:'samedi' },
  { id:'sun', label:'Dim', long:'dimanche' },
];

const toIso = d => localDayKey(d);
const fromIso = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d, 12); };
const addDays = (d, n) => { const r = new Date(d); r.setDate(r.getDate() + n); return r; };
const WD = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const wdKey = d => WD[d.getDay()];
const diff = dayDistance;

const mondayOf = d => addDays(d, -((d.getDay() + 6) % 7));
const SLOT = id => AGENDA_SLOTS.find(s => s.id === id) || AGENDA_SLOTS[2];
const CYCLE = ['', 'ok', 'maybe', 'no'];
const ORDER = { ok: 0, maybe: 1, '': 2, no: 3 };

const validAgendaDate = iso => /^\d{4}-\d{2}-\d{2}$/.test(iso || '') && toIso(fromIso(iso)) === iso;
export function availabilitySlotState(avail, iso, slot) {
  const v = avail?.slots?.[iso]?.[slot] || avail?.recurring?.[wdKey(fromIso(iso))]?.[slot] || '';
  return CYCLE.includes(v) ? v : '';
}
export function availabilitySlotSource(avail, iso, slot) {
  if (['ok', 'maybe', 'no'].includes(avail?.slots?.[iso]?.[slot])) return 'exp';
  return availabilitySlotState(avail, iso, slot) ? 'rec' : '';
}

// Les invitations sont figées au moment de proposer la date. Un joueur
// invité directement reste compté, même si le groupe a changé entre-temps.
export function agendaInvitees(roster, sessions, sameUid, pseudo) {
  const people = [];
  for (const x of sessions) {
    const ids = Array.isArray(x.participantUids) && x.participantUids.length
      ? x.participantUids : roster.map(m => m.uid);
    for (const uid of ids) {
      if (!uid || people.some(m => sameUid(m.uid, uid))) continue;
      const member = roster.find(m => sameUid(m.uid, uid));
      people.push(member || { uid, nom: pseudo(uid) === '?' ? 'Invité' : pseudo(uid) });
    }
  }
  return people;
}

export function createAgendaPlan({
  today = new Date(), activeGroups = [], allGroups = activeGroups, sessions = [], cadence = {},
  gmUid = '', resolveAvailability = () => null, identityKey = uid => uid, pseudo = () => '?',
} = {}) {
  const TODAY = new Date(today);
  const ST = { sessions: sessions.map(x => ({ ...x, time: agendaSessionTime(x) })), cadence: { ...cadence } };
  const active = new Map(activeGroups.map(g => [g.id, g]));
  const lookup = new Map(allGroups.map(g => [g.id, g]));
  const availCache = new Map();
  const avail = uid => {
    if (!availCache.has(uid)) availCache.set(uid, resolveAvailability(uid));
    return availCache.get(uid);
  };
  const slotState = (uid, iso, sl) => availabilitySlotState(avail(uid), iso, sl);
  const slotSource = (uid, iso, sl) => availabilitySlotSource(avail(uid), iso, sl);
  const recState = (uid, day, sl) => {
    const value = avail(uid)?.recurring?.[day]?.[sl];
    return CYCLE.includes(value) ? value : '';
  };
  const hasAnswered = uid => [avail(uid)?.slots, avail(uid)?.recurring].some(map =>
    Object.values(map || {}).some(day => Object.values(day || {}).some(v => CYCLE.includes(v) && v))
  );
  const nextState = v => CYCLE[(CYCLE.indexOf(v || '') + 1) % CYCLE.length];

  const groups = () => activeGroups;
  const group = id => lookup.get(id) || null;
  const members = g => g?.members || [];
  const sameUid = (a, b) => Boolean(a && b && identityKey(a) === identityKey(b));
  const myGroups = uid => activeGroups.filter(g => members(g).some(m => sameUid(uid, m.uid)));
  const myChar = (g, uid) => members(g).find(m => sameUid(m.uid, uid)) || null;
  const visibleTo = (x, uid) => Array.isArray(x.participantUids) && x.participantUids.length
    ? x.participantUids.some(u => sameUid(uid, u))
    : Boolean(myChar(group(x.questId), uid)) || (x.status == null && isConf(x));

  /* ── Séances (agenda_session/next.sessions) ────────────────────────── */
  const isConf = isAgendaSessionConfirmed;
  const keyOf = x => `${x.questId}|${x.date}|${x.slot}`;
  const byKey = k => ST.sessions.find(x => keyOf(x) === k) || null;
  const byDate = (a, b) => a.date.localeCompare(b.date) || 'mas'.indexOf(a.slot) - 'mas'.indexOf(b.slot);
  const groupSess = gid => ST.sessions.filter(x => x.questId === gid);
  const slotSess = (gid, iso, sl) => ST.sessions.find(x => x.questId === gid && x.date === iso && x.slot === sl) || null;
  const dayDiff = iso => diff(fromIso(iso), TODAY);
  // Le créateur de la séance est le MJ de référence. Pour l'historique sans MJ
  // renseigné, on conserve le blocage prudent de la v1.
  const mjBusy = (iso, sl, gid, host = gmUid) => ST.sessions.find(x =>
    isConf(x) && x.date === iso && x.slot === sl && x.questId !== gid && (!x.validatedBy || sameUid(x.validatedBy, host))
  ) || null;
  /* Un joueur (uid) peut avoir plusieurs personnages, donc plusieurs groupes. */
  function playerConflict(uid, iso, sl, gid) {
    for (const x of ST.sessions) {
      if (!isConf(x) || x.date !== iso || x.slot !== sl || x.questId === gid) continue;
      const g = group(x.questId) || { short: x.questTitle || 'un autre groupe', titre: x.questTitle || 'Groupe' }, ch = myChar(g, uid);
      const booked = Array.isArray(x.participantUids) && x.participantUids.length ? x.participantUids.some(u => sameUid(u, uid)) : Boolean(ch);
      if (booked) return { x, g, ch: ch || { nom: pseudo(uid) } };
    }
    return null;
  }
  function sessState(x) {
    const dd = dayDiff(x.date);
    if (x.done && (dd < 0 || (dd === 0 && x.doneAt))) return 'done';
    if (dd < 0) return 'past';
    return dd === 0 ? 'today' : 'up';
  }

  /* ── Convergence d'un créneau pour un groupe (MJ compris) ──────────── */
  function conv(g, iso, sl) {
    const session = slotSess(g.id, iso, sl);
    const participants = session ? agendaInvitees(members(g), [session], sameUid, pseudo) : members(g);
    const det = participants.map(m => ({ ...m, st: slotState(m.uid, iso, sl), src: slotSource(m.uid, iso, sl), cf: playerConflict(m.uid, iso, sl, g.id) }));
    const c = { n: det.length, ok: 0, maybe: 0, no: 0, miss: 0, det };
    det.forEach(m => { if (m.st === 'ok') c.ok++; else if (m.st === 'maybe') c.maybe++; else if (m.st === 'no') c.no++; else c.miss++; });
    c.mj = slotState(gmUid, iso, sl); c.mjSrc = slotSource(gmUid, iso, sl);
    c.busy = mjBusy(iso, sl, g.id);
    c.cf = det.filter(m => m.cf);
    c.ratio = c.n ? (c.ok + c.maybe * 0.5) / c.n : 0;
    c.mjNo = c.mj === 'no';
    c.blocked = c.no > 0 || c.cf.length > 0;
    c.out = !!c.busy || c.mjNo || c.blocked;
    /* busy / off = le MJ n'est pas libre (hachure neutre) · x = un joueur ne peut pas (hachure rouge) */
    c.lvl = c.busy ? 'busy' : c.mjNo ? 'off' : c.blocked ? 'x' : !(c.ok + c.maybe) ? 0 : c.ok === c.n ? 4 : c.ratio >= 0.7 ? 3 : c.ratio >= 0.4 ? 2 : 1;
    c.sorted = det.slice().sort((a, b) => ORDER[a.st] - ORDER[b.st]);
    return c;
  }

  /* ── Rythme du groupe ──────────────────────────────────────────────── */
  const lastSess = g => groupSess(g.id).filter(x => isConf(x) && (x.done || dayDiff(x.date) < 0)).sort(byDate).pop() || null;
  function expected(g) {
    const cad = ST.cadence[g.id]; if (!cad) return null;
    const all = groupSess(g.id).filter(isConf).sort(byDate);
    const up = all.filter(x => dayDiff(x.date) >= 0);
    const ref = up.length ? up[up.length - 1] : all.filter(x => dayDiff(x.date) < 0).pop();
    return ref ? addDays(fromIso(ref.date), cad) : null;
  }

  /* ── Suggestions : même exclusion que _computeQuestSuggestions (un « non »
     exclut) + MJ indispo ou déjà pris + joueur déjà dans une autre séance,
     pondération ok/peut-être/sans réponse, proximité du rythme. ───────── */
  function suggest(g, { start = TODAY, days = 35, limit = 3 } = {}) {
    const exp = expected(g), late = exp && diff(exp, TODAY) < 0, out = [];
    for (let i = 0; i < days; i++) {
      const d = addDays(start, i), di = diff(d, TODAY);
      if (di < 0) continue;
      const iso = toIso(d);
      for (const s of AGENDA_SLOTS) {
        if (slotSess(g.id, iso, s.id)) continue;
        const c = conv(g, iso, s.id);
        if (c.out || !(c.ok + c.maybe)) continue;
        let score = c.ok * 10 + c.maybe * 2 - c.miss * 3 - di * 0.1 + (c.mj === 'ok' ? 1 : c.mj === 'maybe' ? -1 : -2);
        if (exp) score -= Math.abs(diff(d, exp)) * (late ? 0.25 : 0.12);
        out.push({ iso, d, sl: s, c, score });
      }
    }
    return out.sort((a, b) => b.score - a.score).slice(0, limit);
  }

  function status(g) {
    const ss = groupSess(g.id).slice().sort(byDate), ms = members(g);
    const up = ss.filter(x => isAgendaSessionUpcoming(x, toIso(TODAY)));
    const props = ss.filter(x => !isConf(x) && dayDiff(x.date) >= 0);
    const toClose = ss.filter(x => isConf(x) && !x.done && dayDiff(x.date) < 0);
    const exp = expected(g);
    const late = !up.length && exp && diff(exp, TODAY) < 0 ? -diff(exp, TODAY) : 0;
    const warns = up.map(x => {
      const guests = agendaInvitees(ms, [x], sameUid, pseudo);
      return {
        x,
        abs: guests.filter(m => slotState(m.uid, x.date, x.slot) === 'no'),
        mjNo: slotState(x.validatedBy || gmUid, x.date, x.slot) === 'no',
        busy: mjBusy(x.date, x.slot, g.id, x.validatedBy || gmUid),
        cf: guests.map(m => playerConflict(m.uid, x.date, x.slot, g.id)).filter(Boolean),
      };
    }).filter(w => w.abs.length || w.cf.length || w.mjNo || w.busy);
    return { kind: up.length ? 'cal' : props.length ? 'poll' : 'todo', up, props, toClose, last: lastSess(g), exp, late, warns, missing: ms.filter(m => !hasAnswered(m.uid)) };
  }

  /* Sondage : un joueur « a répondu » quand chaque date proposée porte une
     valeur DATÉE (posée exprès), pas seulement héritée de sa semaine type. */
  function poll(g) {
    const props = groupSess(g.id).filter(x => !isConf(x) && dayDiff(x.date) >= 0).sort(byDate);
    const ms = agendaInvitees(members(g), props, sameUid, pseudo);
    const answered = ms.filter(m => props.every(p => !visibleTo(p, m.uid) || slotSource(m.uid, p.date, p.slot) === 'exp'));
    // Garder les indisponibilités habituelles comme avertissement, mais ne
    // compter que les réponses explicites des invités dans le comparateur.
    const opts = props.map(p => {
      const c = conv(g, p.date, p.slot);
      const votes = c.det.filter(m => m.src === 'exp');
      return { p, c, n: c.n, yes: votes.filter(m => m.st === 'ok').length,
        maybe: votes.filter(m => m.st === 'maybe').length };
    });
    const ok = opts.filter(o => !o.c.out).sort((a, b) => (b.yes - a.yes) || (b.maybe - a.maybe) || byDate(a.p, b.p));
    return { props, answered, opts, best: ok[0] || null, ms, pending: ms.filter(m => !answered.includes(m)) };
  }

  /* ── Mutations de séance, sans DOM ni persistance ───────────────────── */
  function entry(gid, iso, sl, time, status) {
    const g = group(gid);
    return {
      questId: gid, questTitle: g.titre, date: iso, slot: sl,
      time: validAgendaTime(time) ? time : SLOT(sl).def, status, done: false,
      participantUids: [...new Set(members(g).flatMap(m => [m.uid, ...(m.aliases || [])]).filter(Boolean))],
      validatedAt: Date.now(), validatedBy: gmUid || null,
    };
  }
  const usableSlot = (gid, iso, sl) => active.has(gid) && validAgendaDate(iso) && AGENDA_SLOTS.some(s => s.id === sl) && dayDiff(iso) >= 0;
  function program(gid, iso, sl, time, repeat = 0, { force = false } = {}) {
    const made = [], skipped = [];
    if (!usableSlot(gid, iso, sl)) return { made, skipped };
    repeat = [7, 14].includes(repeat) ? repeat : 0;
    for (let i = 0; i < (repeat ? 4 : 1); i++) {
      const date = toIso(addDays(fromIso(iso), i * repeat));
      const occupied = slotSess(gid, date, sl);
      const conflict = conv(group(gid), date, sl);
      if (occupied || (conflict.out && (i || !force))) {
        skipped.push({ iso: date, why: occupied ? 'créneau déjà occupé' : 'indisponibilité ou conflit' });
        if (!i) break;
        continue;
      }
      const x = entry(gid, date, sl, time, 'confirmed');
      ST.sessions.push(x); made.push(x);
    }
    return { made, skipped };
  }
  function propose(gid, iso, sl, time) {
    if (!usableSlot(gid, iso, sl) || slotSess(gid, iso, sl)) return null;
    const x = entry(gid, iso, sl, time, 'proposed'); ST.sessions.push(x); return x;
  }
  function confirmProp(k, { force = false } = {}) {
    const x = byKey(k);
    if (!x || isConf(x) || !usableSlot(x.questId, x.date, x.slot)) return null;
    if (!force && conv(group(x.questId), x.date, x.slot).out) return null;
    x.status = 'confirmed'; x.validatedAt = Date.now(); x.validatedBy = gmUid || null;
    const n = ST.sessions.length;
    ST.sessions = ST.sessions.filter(y => !(y.questId === x.questId && !isConf(y)));
    return n - ST.sessions.length;
  }
  function removeSess(k) {
    const x = byKey(k); if (!x) return false;
    ST.sessions = removeAgendaSession(ST, x).sessions;
    return true;
  }
  const closePoll = gid => { ST.sessions = ST.sessions.filter(x => !(x.questId === gid && !isConf(x))); };
  function moveSess(k, iso, sl) {
    const x = byKey(k);
    if (!x || !isConf(x)) return { ok: false, why: 'Séance introuvable' };
    if (x.date === iso && x.slot === sl) return { ok: false, why: '' };
    if (!validAgendaDate(iso) || dayDiff(iso) < 0) return { ok: false, why: 'Date passée ou invalide' };
    if (!AGENDA_SLOTS.some(s => s.id === sl)) return { ok: false, why: 'Créneau invalide' };
    const busy = mjBusy(iso, sl, x.questId, x.validatedBy || gmUid);
    if (busy) return { ok: false, why: `Le MJ anime déjà « ${group(busy.questId)?.titre || busy.questTitle || 'un groupe'} » à ce créneau` };
    const result = moveAgendaSession(ST, x, { date: iso, slot: sl }, { reopen: true });
    if (result.duplicate) return { ok: false, why: 'Ce groupe a déjà quelque chose sur ce créneau' };
    if (!result.moved) return { ok: false, why: 'Séance introuvable' };
    ST.sessions = result.sessions;
    const moved = slotSess(x.questId, iso, sl);
    if (x.slot !== sl) moved.time = SLOT(sl).def;
    return { ok: true, x: moved };
  }
  const patchSess = (k, p) => { const x = byKey(k); if (x) Object.assign(x, p); return x; };
  // saveDoc fusionne les maps Firestore : une valeur 0 efface le rythme côté
  // logique tout en remplaçant la valeur enregistrée.
  const setCadence = (gid, d) => { if (active.has(gid) && [0, 7, 14, 21, 28].includes(d)) ST.cadence[gid] = d; };

  return {
    toIso, fromIso, addDays, diff, TODAY, mondayOf, SLOT, CYCLE, ST,
    slotState, slotSource, recState, hasAnswered, avail, nextState, sameUid, visibleTo,
    groups, group, members, pseudo, myGroups, myChar,
    isConf, keyOf, byKey, byDate, groupSess, slotSess, dayDiff, mjBusy, playerConflict, sessState,
    conv, suggest, status, poll, expected, lastSess,
    program, propose, confirmProp, removeSess, closePoll, moveSess, patchSess, setCadence,
  };
}
