import { _esc as esc, plural } from '../shared/html.js';
import { characterPortraitContent } from '../shared/portraits.js';

export const agendaClass = name => `ag-v2-${name}`;
// Les gabarits de l'Agenda partagent un préfixe et n'affectent aucun autre écran.
export const agendaMarkup = html => html.replace(/class="([^"]*)"/g, (_, names) =>
  `class="${names.trim().split(/\s+/).filter(Boolean).map(agendaClass).join(' ')}"`
);

export function createAgendaView(L, D, U) {
  const me = () => (U.role === 'mj' ? D.mj : D.player);
  const isMJ = () => U.role === 'mj';
  const calMode = () => (U.role === 'player' || U.mode === 'mine') ? 'mi' : (U.focus && L.group(U.focus) ? 'fo' : 'ov');

  /* ── Formats ───────────────────────────────────────────────────────── */
  const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  const MOIS_L = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const JS = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
  const JL = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  const fS = d => `${JS[d.getDay()]} ${d.getDate()} ${MOIS[d.getMonth()]}`;
  const fL = d => `${JL[d.getDay()]} ${d.getDate()} ${MOIS_L[d.getMonth()]}`;
  const fI = iso => fS(L.fromIso(iso));
  const cap = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');
  const hFr = t => { if (!t) return ''; const [h, m] = t.split(':'); return `${+h}h${m === '00' ? '' : m}`; };
  const rel = dd => dd === 0 ? 'aujourd’hui' : dd === 1 ? 'demain' : dd > 1 ? `dans ${dd} j` : dd === -1 ? 'hier' : `il y a ${-dd} j`;
  const relLong = dd => dd === 0 ? 'aujourd’hui' : dd === 1 ? 'demain' : `dans ${dd} jours`;
  const PIP = { ok: '✓', maybe: '?', no: '✕', '': '' };
  const LBL = { ok: 'Disponible', maybe: 'Peut-être', no: 'Indisponible', '': 'Pas renseigné' };
  const SHORT = { ok: 'Dispo', maybe: 'Peut-être', no: 'Indispo', '': 'Sans réponse' };
  const CAD = { 7: 'chaque semaine', 14: 'toutes les 2 sem.', 21: 'toutes les 3 sem.', 28: 'chaque mois' };
  const names = l => l.length <= 2 ? l.join(' et ') : `${l.slice(0, -1).join(', ')} et ${l[l.length - 1]}`;
  const IC = {
    cal: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18M12 13v5M9.5 15.5h5"/></svg>',
    copy: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><rect x="9" y="9" width="12" height="12" rx="2.5"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
    move: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
    x: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  };

  const av = (ch, s = 24, cls = '') => `<span class="av ${cls}" style="--s:${s}px">${characterPortraitContent(ch, { fallbackText: String(ch.nom || '?').slice(0, 2), fallbackTag: 'b' })}</span>`;
  const mjAv = (s = 24) => `<span class="av av-mj" style="--s:${s}px"><b>${esc(L.pseudo(D.mj).slice(0, 2).toUpperCase())}</b></span>`;
  const stTag = (st, src) => `<span class="tag is-${st || 'none'}">${SHORT[st]}${src === 'rec' ? '<small>sem. type</small>' : ''}</span>`;
  const relevantSess = (uid, iso, sl) => L.ST.sessions.filter(x => x.date === iso && x.slot === sl
    && (isMJ() || L.visibleTo(x, uid)));
  const hasWarn = (g, x) => (L.slotState(x.validatedBy || D.mj, x.date, x.slot) === 'no' || L.mjBusy(x.date, x.slot, g.id, x.validatedBy || D.mj)) || L.members(g).some(m => L.slotState(m.uid, x.date, x.slot) === 'no' || L.playerConflict(m.uid, x.date, x.slot, g.id));

  /* ── Bandeau ───────────────────────────────────────────────────────── */
  function topHtml() {
    const end = L.addDays(U.start, U.weeks * 7 - 1);
    const isNow = L.diff(U.start, U.weeks === 1 ? L.TODAY : L.mondayOf(L.TODAY)) === 0;
    const lbl = `${U.start.getDate()} ${MOIS[U.start.getMonth()]} – ${end.getDate()} ${MOIS[end.getMonth()]}${end.getFullYear() !== U.start.getFullYear() ? ` ${end.getFullYear()}` : ''}`;
    const mode = (id, label) => `<button type="button" data-a="mode" data-m="${id}" class="${U.mode === id ? 'on' : ''}" aria-pressed="${U.mode === id}">${label}</button>`;
    return `<nav class="segm" aria-label="Vues de l’agenda">${mode('sessions', 'Séances')}${isMJ() ? mode('plan', 'Planifier') : ''}${mode('mine', 'Mes dispos')}</nav>
    <span class="grow"></span>
    ${U.mode === 'sessions' ? '' : `<div class="wnav"><button type="button" data-a="nav" data-d="-1" title="Semaine précédente" aria-label="Semaine précédente">‹</button><b>${lbl}</b><button type="button" data-a="nav" data-d="1" title="Semaine suivante" aria-label="Semaine suivante">›</button><button type="button" class="now" data-a="nav" data-d="0" ${isNow ? 'disabled' : ''}>Aujourd’hui</button></div>`}
    <details class="menu"><summary title="Outils" aria-label="Outils">⋯</summary><div class="menu-pop"><button type="button" data-a="clear-exp">Effacer mes dispos datées</button>${isMJ() && D.legacyCount ? '<button type="button" data-a="legacy">Nettoyer les anciennes quêtes autonomes</button>' : ''}</div></details>`;
  }

  /* ── Calendrier (3 modes : ov ensemble · fo focus groupe · mi mes dispos) ── */
  function calHtml() {
    const mode = calMode(), gs = L.groups(), fg = U.focus ? L.group(U.focus) : null, stars = new Map();
    if (mode !== 'mi') (mode === 'fo' ? [fg] : gs).forEach(g => L.suggest(g, { start: U.start, days: U.weeks * 7, limit: 3 })
      .forEach((s, i) => stars.set(`${g.id}|${s.iso}|${s.sl.id}`, i + 1)));
    const ctx = { mode, gs, fg, stars, uid: me() };
    if (U.weeks === 1) return mobileHtml(ctx);
    let h = `<div class="cal-row cal-hd"><div class="cal-corner"></div>${D.days.map((dy, i) => mode === 'mi'
      ? `<button type="button" class="cal-dow${i > 4 ? ' is-we' : ''}" data-a="fill-col" data-col="${i}" title="Poser le pinceau sur tous les ${dy.long}s affichés">${dy.label}</button>`
      : `<div class="cal-dow${i > 4 ? ' is-we' : ''}">${dy.label}</div>`).join('')}</div>`;
    for (let w = 0; w < U.weeks; w++) {
      const week = Array.from({ length: 7 }, (_, i) => L.addDays(U.start, w * 7 + i));
      h += `<div class="cal-row">${gut(week, w, ctx)}${week.map(d => cell(d, ctx)).join('')}</div>`;
    }
    return h;
  }
  function mobileHtml(ctx) {
    const week = Array.from({ length: 7 }, (_, i) => L.addDays(U.start, i));
    return `<div class="cal-mobile">${week.map(d => {
      const iso = L.toIso(d), dd = L.diff(d, L.TODAY), past = dd < 0;
      const title = `<header>${cap(fL(d))}${dd === 0 ? '<b>Aujourd’hui</b>' : ''}</header>`;
      let rows;
      if (ctx.mode === 'mi') {
        rows = D.slots.map(s => mRow(me(), iso, s, past)).join('');
      } else if (ctx.mode === 'fo') {
        rows = D.slots.map(s => `<div class="frw" style="--gc:${ctx.fg.c}">${fRow(ctx.fg, iso, s, past, ctx)}${pip(D.mj, iso, s, past)}</div>`).join('');
      } else {
        const labels = D.slots.map(s => `<span>${s.label}</span>`).join('');
        rows = `<div class="mob-row mob-labels"><b></b>${labels}</div>
          <div class="mob-row mob-me"><b>Mes dispos</b>${D.slots.map(s => pip(D.mj, iso, s, past)).join('')}</div>
          ${ctx.gs.map(g => `<div class="mob-row" style="--gc:${g.c}"><button type="button" class="mob-group" data-a="focus" data-g="${esc(g.id)}">${esc(g.titre)}</button>
            ${D.slots.map(s => gBar(g, iso, s, past, ctx)).join('')}</div>`).join('')}`;
      }
      return `<section class="mob-day${past ? ' is-past' : ''}">${title}${rows}</section>`;
    }).join('')}</div>`;
  }
  function gut(week, w, ctx) {
    const d0 = week[0], wk = `<span class="gut-wk"><b>${d0.getDate()}</b> ${MOIS[d0.getMonth()]}</span>`;
    if (ctx.mode === 'ov') return `<div class="gut"><div class="gut-hd">${wk}</div><div class="gut-ln is-me">${mjAv(16)}<span>Toi</span></div>${ctx.gs.map(g => `<button type="button" class="gut-ln" style="--gc:${g.c}" data-a="focus" data-g="${esc(g.id)}" title="Planifier « ${esc(g.titre)} »"><i></i><span>${esc(g.short)}</span></button>`).join('')}</div>`;
    if (ctx.mode === 'fo') return `<div class="gut"><div class="gut-hd">${wk}</div>${D.slots.map(s => `<div class="gut-fr">${s.label}</div>`).join('')}</div>`;
    return `<button type="button" class="gut gut-mi" data-a="fill-week" data-w="${w}" title="Poser le pinceau sur toute la semaine"><span class="gut-hd">${wk}</span>${D.slots.map(s => `<span class="gut-mr">${s.label}</span>`).join('')}</button>`;
  }
  function cell(d, ctx) {
    const iso = L.toIso(d), dd = L.diff(d, L.TODAY), past = dd < 0, we = d.getDay() === 0 || d.getDay() === 6;
    const first = d.getDate() === 1 || L.diff(d, U.start) === 0;
    let h = `<div class="cd${past ? ' is-past' : ''}${dd === 0 ? ' is-today' : ''}${we ? ' is-we' : ''}"><div class="cd-hd"><b>${d.getDate()}</b>${first ? `<small>${MOIS[d.getMonth()]}</small>` : ''}${dd === 0 ? '<span class="tdy">auj.</span>' : ''}</div>`;
    if (ctx.mode === 'ov') {
      h += `<div class="ln ln-me">${D.slots.map(s => pip(D.mj, iso, s, past)).join('')}</div>`;
      ctx.gs.forEach(g => { h += `<div class="ln" data-lg="${esc(g.id)}" style="--gc:${g.c}">${D.slots.map(s => gBar(g, iso, s, past, ctx)).join('')}</div>`; });
    } else if (ctx.mode === 'fo') {
      D.slots.forEach(s => { h += `<div class="frw" style="--gc:${ctx.fg.c}">${fRow(ctx.fg, iso, s, past, ctx)}${pip(D.mj, iso, s, past)}</div>`; });
    } else D.slots.forEach(s => { h += mRow(ctx.uid, iso, s, past); });
    return h + '</div>';
  }
  function pip(uid, iso, s, past) {
    const st = L.slotState(uid, iso, s.id), src = L.slotSource(uid, iso, s.id);
    return `<button type="button" class="pp is-${st || 'none'}${src === 'exp' ? ' is-exp' : ''}${past ? ' is-locked' : ''}" data-paint="d" data-uid="${esc(uid)}" data-iso="${iso}" data-slot="${s.id}" data-tip="me" aria-label="Ta dispo, ${s.label} : ${LBL[st]}">${PIP[st]}</button>`;
  }
  function gBar(g, iso, s, past, ctx) {
    const x = L.slotSess(g.id, iso, s.id);
    const base = `data-a="slot" data-g="${esc(g.id)}" data-iso="${iso}" data-slot="${s.id}" data-tip="g"`;
    if (x && L.isConf(x)) {
      const st = L.sessState(x), warn = (st === 'up' || st === 'today') && hasWarn(g, x);
      return `<button type="button" class="sb is-sess${st === 'done' ? ' is-done' : st === 'past' ? ' is-late' : ''}${warn ? ' has-warn' : ''}" ${base} data-key="${esc(L.keyOf(x))}"><span>${st === 'done' ? '✓' : hFr(x.time)}</span></button>`;
    }
    if (x) return `<button type="button" class="sb is-prop" ${base} data-key="${esc(L.keyOf(x))}"><span>?</span></button>`;
    if (past) return '<span class="sb is-past"></span>';
    const c = L.conv(g, iso, s.id), r = ctx.stars.get(`${g.id}|${iso}|${s.id}`);
    const summary = U.weeks === 1 ? `<span>${r ? '★ ' : ''}${c.ok}/${c.n}</span>` : (r ? '<span>★</span>' : '');
    return `<button type="button" class="sb lv-${c.lvl}${r ? ' is-best' : ''}" ${base} aria-label="${esc(g.titre)}, ${fI(iso)}, ${s.label} : ${c.ok} sur ${c.n}">${summary}</button>`;
  }
  function fRow(g, iso, s, past, ctx) {
    const x = L.slotSess(g.id, iso, s.id);
    const base = `data-a="slot" data-g="${esc(g.id)}" data-iso="${iso}" data-slot="${s.id}" data-tip="g"`;
    if (!x && past) return `<span class="fr is-past"><i>${U.weeks === 1 ? s.label : s.short}</i></span>`;
    const c = L.conv(g, iso, s.id);
    if (x && L.isConf(x)) {
      const st = L.sessState(x), warn = (st === 'up' || st === 'today') && hasWarn(g, x);
      const t = st === 'done' ? '✓ Jouée' : st === 'past' ? 'À clôturer' : `Séance ${hFr(x.time)}`;
      return `<button type="button" class="fr is-sess${st === 'done' ? ' is-done' : st === 'past' ? ' is-late' : ''}${warn ? ' has-warn' : ''}" ${base} data-key="${esc(L.keyOf(x))}"><i>${U.weeks === 1 ? s.label : s.short}</i><span class="fr-t">${t}</span><em>${warn ? '!' : ''}</em></button>`;
    }
    if (x) return `<button type="button" class="fr is-prop" ${base} data-key="${esc(L.keyOf(x))}"><i>${U.weeks === 1 ? s.label : s.short}</i><span class="fr-t">Proposé ${hFr(x.time)}</span><em>${c.ok}/${c.n}</em></button>`;
    const r = ctx.stars.get(`${g.id}|${iso}|${s.id}`), busy = c.busy && L.group(c.busy.questId) || (c.busy ? { c: 'var(--blue)', short: c.busy.questTitle || 'Autre groupe' } : null);
    const inner = busy
      ? `<span class="fr-busy" style="--oc:${busy.c}"><i></i>${esc(busy.short)} ${hFr(c.busy.time)}</span>`
      : `<span class="fr-bar"><b style="width:${c.ok + c.maybe ? Math.max(10, Math.round(c.ratio * 100)) : 0}%"></b></span>`;
    const n = busy || c.lvl === 'off' || c.lvl === 0 ? '' : `${r ? '★ ' : ''}${c.ok}/${c.n}`;
    return `<button type="button" class="fr lv-${c.lvl}${r ? ' is-best' : ''}" ${base}><i>${U.weeks === 1 ? s.label : s.short}</i>${inner}<em>${n}</em></button>`;
  }
  function mRow(uid, iso, s, past) {
    const st = L.slotState(uid, iso, s.id), src = L.slotSource(uid, iso, s.id), ss = relevantSess(uid, iso, s.id);
    const conf = ss.find(L.isConf), prop = ss.find(x => !L.isConf(x)), x = conf || prop, g = x && L.group(x.questId);
    const lbl = conf ? `<span class="mr-s"><b>${hFr(conf.time)}</b><span>${esc(g.short)}</span></span>` : prop ? `<span class="mr-s"><b>Proposé</b><span>${esc(g.short)}</span></span>` : '';
    return `<button type="button" class="mr is-${st || 'none'}${src === 'exp' ? ' is-exp' : ''}${past ? ' is-locked' : ''}${conf ? ' has-sess' : prop ? ' has-prop' : ''}"${g ? ` style="--gc:${g.c}"` : ''} data-paint="d" data-uid="${esc(uid)}" data-iso="${iso}" data-slot="${s.id}" data-tip="mine" aria-label="${fI(iso)} · ${s.label} : ${LBL[st]}" ${past ? 'tabindex="-1" aria-disabled="true"' : ''}><i>${U.weeks === 1 ? s.label : s.short}</i>${lbl}<span class="pp is-${st || 'none'}${src === 'exp' ? ' is-exp' : ''}">${PIP[st]}</span></button>`;
  }
  function recCell(uid, day, s) {
    const st = L.recState(uid, day, s.id);
    return `<button type="button" class="mr is-${st || 'none'}" data-paint="r" data-uid="${esc(uid)}" data-day="${day}" data-slot="${s.id}" aria-label="${D.days.find(d => d.id === day)?.long || ''} · ${s.label} : ${LBL[st]}"><i>${s.short}</i><span class="pp is-${st || 'none'}">${PIP[st]}</span></button>`;
  }
  function recHtml() {
    const uid = me();
    return `<div class="rec"><div class="rec-hd"><div><b>Ma semaine type</b><small>S’applique à toutes les dates. Ce que tu poses sur le calendrier reste prioritaire.</small></div>
      <div class="rec-pre"><button type="button" class="hb sm" data-a="preset" data-p="evenings">+ Tous mes soirs</button><button type="button" class="hb sm" data-a="preset" data-p="weekends">+ Mes week-ends</button><button type="button" class="hb sm" data-a="preset" data-p="fri-eve">+ Vendredi soir</button><button type="button" class="hb sm ghost" data-a="preset" data-p="reset">Tout effacer</button></div></div>
      <div class="rec-grid">${D.days.map((dy, i) => `<div class="rec-c${i > 4 ? ' is-we' : ''}"><b>${dy.label}</b>${D.slots.map(s => recCell(uid, dy.id, s)).join('')}</div>`).join('')}</div></div>`;
  }
  function brushHtml() {
    const B = [['ok', 'Dispo', '1'], ['maybe', 'Peut-être', '2'], ['no', 'Indispo', '3'], ['', 'Effacer', '4']];
    const cur = B.find(b => b[0] === U.brush) || B[0];
    return `<div class="tools"><span class="tools-l">Pinceau</span>${B.map(([v, l, k]) => `<button type="button" class="br is-${v || 'none'}${U.brush === v ? (U.armed ? ' is-armed' : ' is-on') : ''}" data-a="brush" data-v="${v}" title="${U.armed && U.brush === v ? 'Revenir au cycle' : `Verrouiller « ${l} »`}"><i></i>${l}<kbd>${k}</kbd></button>`).join('')}
    <span class="tools-st">${U.armed ? `<b class="pin">Verrouillé</b> chaque clic pose « ${cur[1]} » <button type="button" class="hb sm ghost" data-a="unarm">Revenir au cycle <kbd>Échap</kbd></button>` : `<b>Clic</b> fait défiler · <b>glisser</b> pose « ${cur[1]} »`}</span>
    <span class="save" id="ag-save-status" role="status" aria-live="polite"></span>
    <button type="button" class="hb sm${U.recOpen ? ' on' : ''}" data-a="rec">⟳ Semaine type</button></div>`;
  }
  function calHdHtml() {
    const mode = calMode();
    if (mode === 'mi') return '<div><h2>Mes disponibilités</h2></div>';
    if (mode === 'fo') {
      const g = L.group(U.focus);
      return `<div><h2><span class="dot" style="--gc:${g.c}"></span>${esc(g.titre)}</h2></div><div class="sec-tools"><button type="button" class="hb sm" data-a="drawer" data-g="${esc(g.id)}">Détails du groupe</button><button type="button" class="hb sm ghost" data-a="focus" data-g="">← Tous les groupes</button></div>`;
    }
    return '<div><h2>Planning des groupes</h2></div>';
  }
  function legHtml() {
    if (calMode() === 'mi') return '<span><i class="lg-pp is-ok">✓</i>Disponible</span><span><i class="lg-pp is-maybe">?</i>Peut-être</span><span><i class="lg-pp is-no">✕</i>Indisponible</span><span><i class="lg-pp is-none"></i>Pas renseigné</span><span><i class="lg-pp is-ok is-exp">✓</i>Posé sur cette date, prioritaire sur la semaine type</span><span><i class="lg-b is-sess"></i>Séance</span>';
    return '<span class="lg-scale"><i class="lv-4"></i><i class="lv-3"></i><i class="lv-2"></i><i class="lv-1"></i><i class="lv-0"></i>Tout le groupe → personne</span><span><i class="lg-b lv-x"></i>Quelqu’un ne peut pas</span><span><i class="lg-b lv-busy"></i>Tu n’es pas libre</span><span><i class="lg-b is-best">★</i>Meilleurs créneaux</span><span><i class="lg-b is-sess"></i>Séance</span><span><i class="lg-b is-prop"></i>Proposée</span>';
  }
  function moveBarHtml() {
    const x = U.move && L.byKey(U.move); if (!x) return '';
    const g = L.group(x.questId);
    return `<div class="mvbar" style="--gc:${g.c}"><span class="mv-ic">${IC.move}</span><span>Déplace la séance du <b>${fI(x.date)} · ${L.SLOT(x.slot).label}</b> : clique un créneau libre de « ${esc(g.titre)} »</span><span class="grow"></span><button type="button" class="hb sm" data-a="move-cancel">Annuler <kbd>Échap</kbd></button></div>`;
  }

  /* ── Cartes groupes (MJ) ───────────────────────────────────────────── */
  function cardsHtml() {
    const gs = L.groups(), sts = gs.map(g => L.status(g));
    if (!gs.length) return '<div class="sec-hd"><div><span class="k">Planification</span><h2>Groupes actifs</h2><p class="drw-p dim">Crée un groupe lié à une mission de la Trame pour le planifier ici.</p></div></div>';
    const n = k => sts.filter(s => s.kind === k).length, late = sts.filter(s => s.late).length;
    const sub = [n('todo') ? `${n('todo')} à planifier` : '', late ? `${late} en retard` : '', n('poll') ? `${n('poll')} sondage en cours` : ''].filter(Boolean).join(' · ') || 'Tous les groupes ont une date';
    return `<div class="sec-hd"><div><h2>Groupes actifs</h2></div><small>${sub}</small><button type="button" class="lnk" data-a="calendar">Aller au planning ↓</button></div><div class="gcards">${gs.map((g, i) => cardHtml(g, sts[i])).join('')}</div>`;
  }
  function cardHtml(g, st) {
    const ms = L.members(g), cad = L.ST.cadence[g.id];
    let body = '';
    if (st.kind === 'cal') {
      const x = st.up[0];
      body = `<div class="gc-st"><span class="bdg is-cal">Calée</span><small>${rel(L.dayDiff(x.date))}${cad ? ` · ${CAD[cad]}` : ''}</small></div>
      <div class="gc-when"><b>${cap(fI(x.date))} · ${hFr(x.time)}</b><small>${st.up.length > 1 ? `puis ${st.up.slice(1, 3).map(y => fI(y.date)).join(', ')}` : L.SLOT(x.slot).label}</small></div>`;
    } else if (st.kind === 'poll') {
      const p = L.poll(g);
      body = `<div class="gc-st"><span class="bdg is-poll">Sondage</span><small>${p.props.length} dates · ${p.answered.length}/${ms.length} ${p.answered.length > 1 ? 'ont' : 'a'} répondu</small></div>
      ${p.best ? `<div class="gc-best"><div><small>En tête</small><b>${cap(fI(p.best.p.date))} · ${L.SLOT(p.best.p.slot).label}</b><em>${p.best.c.ok}/${p.best.c.n} dispo · ${hFr(p.best.p.time)}</em></div><button type="button" class="hb sm" data-a="confirm" data-key="${esc(L.keyOf(p.best.p))}">Confirmer</button></div>` : '<div class="gc-best is-empty">Aucune date proposée ne convient pour l’instant</div>'}
      <button type="button" class="lnk" data-a="drawer" data-g="${esc(g.id)}">Voir le sondage →</button>`;
    } else {
      const best = L.suggest(g, { limit: 1 })[0], miss = best ? best.c.det.filter(m => !m.st).map(m => m.nom) : [];
      body = `<div class="gc-st"><span class="bdg ${st.late ? 'is-late' : 'is-todo'}">${st.late ? `En retard · ${st.late} j` : 'À planifier'}</span><small>${st.last ? `dernière ${rel(L.dayDiff(st.last.date))}` : 'jamais jouée'}${cad ? ` · ${CAD[cad]}` : ''}</small></div>
      ${best ? `<div class="gc-best"><div><small>★ Meilleur créneau</small><b>${cap(fS(best.d))} · ${best.sl.label}</b><em>${best.c.ok}/${best.c.n} dispo${miss.length ? ` · ${esc(names(miss))} sans réponse` : ''}</em></div><button type="button" class="hb pri sm" data-a="quick" data-g="${esc(g.id)}" data-iso="${best.iso}" data-slot="${best.sl.id}">Programmer</button></div>` : '<div class="gc-best is-empty">Aucun créneau commun sur 5 semaines</div>'}`;
    }
    const al = [];
    st.warns.forEach(w => al.push(`<div class="gc-al is-warn"><i>!</i><span>${cap(fI(w.x.date))} : ${esc(names([...w.abs.map(m => `${m.nom} indisponible`), ...w.cf.map(c => `${c.ch.nom} joue dans « ${c.g.short} »`), ...(w.mjNo ? ['MJ indisponible'] : []), ...(w.busy ? ['MJ déjà en séance'] : [])]))}</span><button type="button" class="lnk" data-a="move-start" data-key="${esc(L.keyOf(w.x))}">Déplacer</button></div>`));
    st.toClose.forEach(x => al.push(`<div class="gc-al"><i>◷</i><span>Séance du ${fI(x.date)} à clôturer</span><button type="button" class="lnk" data-a="done" data-key="${esc(L.keyOf(x))}">Jouée</button><button type="button" class="lnk" data-a="move-start" data-key="${esc(L.keyOf(x))}">Reprogrammer</button></div>`));
    if (st.missing.length) al.push(`<div class="gc-al"><i>·</i><span>${esc(names(st.missing.map(m => L.pseudo(m.uid))))} n’${st.missing.length > 1 ? 'ont' : 'a'} rien renseigné</span></div>`);
    return `<article class="gc${U.focus === g.id ? ' is-focus' : ''}" style="--gc:${g.c}" data-a="focus" data-g="${esc(g.id)}" tabindex="0" aria-pressed="${U.focus === g.id}">
      <header class="gc-hd"><div class="gc-ttl"><b>${esc(g.titre)}</b><small>${esc(g.mission)}</small></div><button type="button" class="ib" data-a="drawer" data-g="${esc(g.id)}" title="Détails du groupe" aria-label="Détails du groupe">⋯</button></header>
      <div class="gc-team"><span class="avs">${ms.map(m => av(m, 26, L.hasAnswered(m.uid) ? '' : 'is-miss')).join('')}</span><small>${ms.map(m => esc(m.nom)).join(', ')}</small></div>
      ${body}${al.length ? `<div class="gc-als">${al.join('')}</div>` : ''}</article>`;
  }

  /* ── Composeur (popover d'un créneau de groupe) ────────────────────── */
  function popHtml() {
    const P = U.pop; if (!P) return '';
    const g = L.group(P.gid), s = L.SLOT(P.slot), d = L.fromIso(P.iso), x = L.slotSess(P.gid, P.iso, P.slot);
    const c = L.conv(g, P.iso, P.slot), dd = L.dayDiff(P.iso);
    const st = x ? (L.isConf(x) ? L.sessState(x) : 'prop') : 'new';
    const rank = st === 'new' ? L.suggest(g, { limit: 3 }).findIndex(o => o.iso === P.iso && o.sl.id === P.slot) + 1 : 0;
    const kick = st === 'new' ? (rank ? `★ ${rank === 1 ? 'Meilleur créneau' : `${rank}e meilleur créneau`}` : 'Nouveau créneau')
      : st === 'prop' ? 'Date proposée · sondage' : st === 'done' ? 'Séance jouée' : st === 'past' ? 'Séance passée · à clôturer' : `Séance confirmée · ${rel(dd)}`;
    const k = x ? L.keyOf(x) : '';
    const curT = st === 'new' ? (U.popTime || s.def) : x.time;
    const editable = dd >= 0 && ['new', 'prop', 'up', 'today'].includes(st);
    let h = `<div class="pop-hd" style="--gc:${g.c}"><span class="pop-g"><i></i>${esc(g.titre)}</span><button type="button" class="ib pop-x" data-a="pop-close" aria-label="Fermer">${IC.x}</button>
      <span class="pop-k${rank ? ' is-best' : ''}">${kick}</span><b class="pop-d">${cap(fL(d))}</b><small>${s.label} · ${s.hours}</small></div>`;
    if (editable) h += `<div class="pop-sec pop-time"><span class="pop-l">Heure</span><div class="chips">${s.times.map(t => `<button type="button" class="chip${t === curT ? ' on' : ''}" data-a="time" data-t="${t}">${hFr(t)}</button>`).join('')}</div></div>`;
    const ros = c.sorted.map(m => `<div class="ros">${av(m, 26)}<span class="ros-n">${esc(m.nom)}<small>${esc(L.pseudo(m.uid))}</small></span>${m.cf ? `<span class="tag is-no">Joue ${esc(m.cf.ch.nom)} · ${esc(m.cf.g.short)}</span>` : stTag(m.st, m.src)}</div>`).join('');
    const busyG = c.busy && L.group(c.busy.questId) || (c.busy ? { c: 'var(--blue)', short: c.busy.questTitle || 'Autre groupe' } : null);
    h += `<div class="pop-sec"><span class="pop-l">Qui peut venir <b>${c.ok}/${c.n}</b>${c.maybe ? ` · ${c.maybe} peut-être` : ''}</span><div class="ros-l">${ros}<div class="ros is-mj">${mjAv(26)}<span class="ros-n">Toi<small>MJ</small></span>${busyG ? `<span class="tag is-no">Déjà avec ${esc(busyG.short)}</span>` : stTag(c.mj, c.mjSrc)}</div></div></div>`;
    const risky = c.out;
    if (st === 'new' && dd >= 0) {
      const poll = L.poll(g).props.length;
      h += `<div class="pop-ft"><button type="button" class="hb ${risky ? 'warn' : 'pri'}" data-a="program">${risky ? 'Programmer quand même' : 'Programmer'}</button><button type="button" class="hb" data-a="propose">${poll ? `Ajouter au sondage (${poll + 1})` : 'Proposer au groupe'}</button>
        <label class="rep">Répéter<select data-change="repeat"><option value="0"${Number(U.popRepeat) === 0 ? ' selected' : ''}>Une fois</option><option value="7"${Number(U.popRepeat) === 7 ? ' selected' : ''}>Chaque semaine ×4</option><option value="14"${Number(U.popRepeat) === 14 ? ' selected' : ''}>Toutes les 2 sem. ×4</option></select></label></div>
        <p class="pop-hint">« Proposer » envoie la date aux joueurs : ils répondent d’un clic, tu confirmes ensuite.</p>`;
    } else if (st === 'prop') {
      const others = L.poll(g).props.length - 1;
      h += `<div class="pop-ft">${dd >= 0 ? `<button type="button" class="hb ${risky ? 'warn' : 'pri'}" data-a="confirm" data-force="${risky ? '1' : ''}" data-key="${esc(k)}">${risky ? 'Confirmer malgré le conflit' : 'Confirmer cette date'}</button>` : ''}<button type="button" class="hb" data-a="unpropose" data-key="${esc(k)}">Retirer</button></div>${dd >= 0 && others > 0 ? `<p class="pop-hint">Confirmer retire ${others > 1 ? `les ${others} autres dates` : 'l’autre date'} du sondage.</p>` : ''}`;
    } else if (st === 'up' || st === 'today') {
      h += `<div class="pop-ft"><button type="button" class="hb" data-a="move-start" data-key="${esc(k)}">${IC.move}Déplacer</button><button type="button" class="hb" data-a="copy" data-key="${esc(k)}">${IC.copy}Annonce</button>${st === 'today' ? `<button type="button" class="hb" data-a="done" data-key="${esc(k)}">✓ Jouée</button>` : ''}<button type="button" class="hb danger" data-a="cancel-sess" data-key="${esc(k)}">Annuler la séance</button></div>`;
    } else if (st === 'past') {
      h += `<div class="pop-ft"><button type="button" class="hb pri" data-a="done" data-key="${esc(k)}">✓ Marquer jouée</button><button type="button" class="hb" data-a="move-start" data-key="${esc(k)}">Reprogrammer</button><button type="button" class="hb danger" data-a="cancel-sess" data-key="${esc(k)}">Supprimer</button></div>`;
    } else {
      h += `<div class="pop-ft"><button type="button" class="hb" data-a="undone" data-key="${esc(k)}">Rouvrir</button><button type="button" class="hb danger" data-a="cancel-sess" data-key="${esc(k)}">Supprimer</button></div>`;
    }
    return h;
  }

  /* ── Tiroir groupe : rythme, joueurs, sondage, suggestions, séances ─── */
  function drawerHtml() {
    const g = U.drawer && L.group(U.drawer); if (!g) return '';
    const st = L.status(g), ms = L.members(g), p = L.poll(g), cad = L.ST.cadence[g.id] || 0;
    const exp = L.expected(g);
    let h = `<div class="drw-hd" style="--gc:${g.c}"><div><span class="k">${esc(g.mission)} · ${esc(g.lieu)}</span><h3>${esc(g.titre)}</h3></div><button type="button" class="ib" data-a="drawer-close" aria-label="Fermer">${IC.x}</button></div>`;
    h += `<div class="drw-sec"><span class="k">Rythme</span><div class="segm segm-sm">${[[0, 'Libre'], [7, 'Hebdo'], [14, '2 sem.'], [21, '3 sem.'], [28, 'Mensuel']].map(([v, l]) => `<button type="button" class="${cad === v ? 'on' : ''}" data-a="cadence" data-g="${esc(g.id)}" data-v="${v}">${l}</button>`).join('')}</div>
      <p class="drw-p">${st.last ? `Dernière séance ${fI(st.last.date)} (${rel(L.dayDiff(st.last.date))}).` : 'Pas encore de séance jouée.'} ${exp ? `Prochaine attendue vers le <b>${fS(exp)}</b>${st.late ? ` · <span class="txt-warn">en retard de ${st.late} j</span>` : ''}.` : 'Sans rythme, les suggestions privilégient simplement les dates proches.'}</p></div>`;
    h += `<div class="drw-sec"><span class="k">Joueurs · ${ms.length}</span><div class="pl-ros">${ms.map(m => {
      const also = L.groups().filter(o => o.id !== g.id && L.myChar(o, m.uid)).map(o => o.short);
      const ok = L.hasAnswered(m.uid), upd = D.ago(L.avail(m.uid)?.updatedAt);
      return `<div class="plr">${av(m, 34, ok ? '' : 'is-miss')}<div class="plr-m"><b>${esc(m.nom)} <small>${esc(L.pseudo(m.uid))} · ${esc(m.cl)}</small></b><span>${ok ? `Dispos mises à jour ${esc(upd)}` : '<span class="txt-warn">Aucune dispo renseignée</span>'}${also.length ? ` · aussi dans ${esc(also.join(', '))}` : ''}</span></div>${ok ? '' : ``}</div>`;
    }).join('')}</div></div>`;
    if (p.props.length) {
      h += `<div class="drw-sec"><div class="drw-sh"><span class="k">Sondage · ${p.answered.length}/${ms.length} ${p.answered.length > 1 ? 'ont' : 'a'} répondu</span><button type="button" class="lnk" data-a="poll-close" data-g="${esc(g.id)}">Clore le sondage</button></div>
        <div class="pt-wrap"><table class="pt"><thead><tr><th></th>${p.opts.map(o => `<th><b>${cap(fI(o.p.date))}</b><small>${L.SLOT(o.p.slot).label} · ${hFr(o.p.time)}</small></th>`).join('')}</tr></thead><tbody>
        ${ms.map(m => `<tr><td><span class="pt-who">${av(m, 22)}${esc(m.nom)}</span></td>${p.opts.map(o => { const s1 = L.slotState(m.uid, o.p.date, o.p.slot), src = L.slotSource(m.uid, o.p.date, o.p.slot); return `<td><span class="cp is-${s1 || 'none'}${src === 'rec' ? ' is-rec' : ''}" title="${LBL[s1]}${src === 'rec' ? ' · d’après sa semaine type' : ''}">${PIP[s1] || '·'}</span></td>`; }).join('')}</tr>`).join('')}
        <tr class="pt-mj"><td><span class="pt-who">${mjAv(22)}Toi</span></td>${p.opts.map(o => { const s1 = L.slotState(D.mj, o.p.date, o.p.slot); return `<td><span class="cp is-${s1 || 'none'}">${PIP[s1] || '·'}</span></td>`; }).join('')}</tr>
        </tbody><tfoot><tr><td></td>${p.opts.map(o => `<td><button type="button" class="hb sm${p.best && o.p === p.best.p ? ' pri' : ''}" data-a="confirm" data-key="${esc(L.keyOf(o.p))}" ${o.c.out ? 'disabled title="Quelqu’un ne peut pas"' : ''}>${o.c.out ? '✕' : 'Confirmer'}</button></td>`).join('')}</tr></tfoot></table></div>
        <p class="drw-p dim">Pastille pâle : déduite de la semaine type, pas encore confirmée par le joueur.</p></div>`;
    }
    const sug = L.suggest(g, { limit: 5 });
    h += `<div class="drw-sec"><div class="drw-sh"><span class="k">Meilleurs créneaux · 5 semaines</span>${sug.length >= 2 && !p.props.length ? `<button type="button" class="lnk" data-a="poll-top" data-g="${esc(g.id)}">Proposer les ${Math.min(3, sug.length)} premiers</button>` : ''}</div>
      ${sug.length ? `<div class="sg-l">${sug.map((o, i) => `<div class="sg"><span class="sg-r">${i + 1}</span><div class="sg-m"><b>${cap(fS(o.d))} · ${o.sl.label}</b><small>${o.c.ok}/${o.c.n} dispo${o.c.maybe ? ` · ${o.c.maybe} peut-être` : ''}${o.c.miss ? ` · ${o.c.miss} sans réponse` : ''}</small></div><button type="button" class="hb sm" data-a="propose-q" data-g="${esc(g.id)}" data-iso="${o.iso}" data-slot="${o.sl.id}">Proposer</button><button type="button" class="hb sm pri" data-a="quick" data-g="${esc(g.id)}" data-iso="${o.iso}" data-slot="${o.sl.id}">Programmer</button></div>`).join('')}</div>` : '<p class="drw-p dim">Aucun créneau où tout le monde peut venir. Les disponibilités peuvent encore évoluer. Tu peux aussi fixer une date depuis le calendrier.</p>'}</div>`;
    const up = st.up;
    const past = L.groupSess(g.id).filter(x => L.isConf(x) && !up.includes(x)).sort(L.byDate).reverse().slice(0, 4);
    const srow = x => { const ss = L.sessState(x); return `<button type="button" class="sr2" data-a="jump" data-key="${esc(L.keyOf(x))}"><b>${cap(fI(x.date))} · ${hFr(x.time)}</b><span class="tag is-${ss === 'done' ? 'ok' : ss === 'past' ? 'maybe' : 'none'}">${ss === 'done' ? 'Jouée' : ss === 'past' ? 'À clôturer' : rel(L.dayDiff(x.date))}</span></button>`; };
    h += `<div class="drw-sec"><span class="k">Séances</span>${up.length ? up.map(srow).join('') : '<p class="drw-p dim">Aucune séance à venir.</p>'}${past.length ? `<span class="k k-sub">Précédentes</span>${past.map(srow).join('')}` : ''}</div>`;
    return h;
  }

  /* ── Vue joueur : prochaine séance, sondages, groupes sans date ─────── */
  function playerHtml() {
    const uid = D.player, gs = L.myGroups(uid);
    const up = L.ST.sessions.filter(x => L.isConf(x) && L.sessState(x) !== 'done' && L.dayDiff(x.date) >= 0 && L.visibleTo(x, uid)).sort(L.byDate);
    const asks = gs.map(g => ({ g, p: L.poll(g).props.filter(x => L.visibleTo(x, uid)) })).filter(o => o.p.length);
    const wait = gs.filter(g => !up.some(x => x.questId === g.id) && !asks.some(a => a.g.id === g.id));
    const hero = up[0] ? heroHtml(up[0], uid) : '<section class="ph is-empty"><div class="ph-main"><span class="k">Ta prochaine séance</span><div class="ph-date">Pas encore de date</div><p class="drw-p">Remplis tes dispos ci-dessous : le MJ s’en sert pour caler les séances.</p></div></section>';
    const rows = up.slice(1).map(x => pRow(x, uid)).join('') + wait.map(g => { const ch = L.myChar(g, uid); return `<div class="pr is-wait" style="--gc:${g.c}"><span class="pr-d"><b>?</b></span><div class="pr-m"><b>${esc(g.titre)}</b><small>Avec ${esc(ch?.nom || 'Ton personnage')} · le MJ cherche une date, tes dispos l’aident</small></div></div>`; }).join('');
    return `<div class="pl${asks.length ? '' : ' is-solo'}"><div class="pl-l">${hero}${rows ? `<div class="pl-list"><span class="k">Ensuite</span>${rows}</div>` : ''}</div>${asks.length ? `<div class="pl-r">${asks.map(a => askHtml(a, uid)).join('')}</div>` : ''}</div>`;
  }
  function heroHtml(x, uid) {
    const g = L.group(x.questId), d = L.fromIso(x.date), dd = L.dayDiff(x.date), mine = L.myChar(g, uid);
    const others = L.members(g).filter(m => !L.sameUid(m.uid, uid)), absent = L.slotState(uid, x.date, x.slot) === 'no', k = L.keyOf(x);
    const oAbs = others.filter(m => L.slotState(m.uid, x.date, x.slot) === 'no');
    return `<section class="ph${absent ? ' is-abs' : ''}" style="--gc:${g.c}"><div class="ph-art">${mine ? characterPortraitContent(mine) : ''}</div>
      <div class="ph-main"><span class="k">Ta prochaine séance · <b>${relLong(dd)}</b></span><div class="ph-date">${cap(fL(d))}</div><div class="ph-time">${hFr(x.time)}<small>${L.SLOT(x.slot).label}</small></div>
      <div class="ph-grp"><i></i><b>${esc(g.titre)}</b><small>${esc(g.mission)}</small></div>
      <div class="ph-cast">Tu joues <b>${esc(mine?.nom || 'Ton personnage')}</b>${others.length ? `, avec ${esc(names(others.map(m => `${m.nom} (${L.pseudo(m.uid)})`)))}` : ' en solo'}.</div>
      ${absent ? '<div class="ph-abs">Tu as signalé ton absence. Le MJ voit l’alerte sur son planning et peut déplacer la séance.</div>' : oAbs.length ? `<div class="ph-abs is-soft">${esc(names(oAbs.map(m => m.nom)))} a signalé une absence : la date pourrait bouger.</div>` : ''}
      <div class="ph-act"><button type="button" class="hb" data-a="ics" data-key="${esc(k)}">${IC.cal}Ajouter à mon calendrier</button><button type="button" class="hb${absent ? '' : ' danger'}" data-a="absent" data-key="${esc(k)}">${absent ? 'Finalement, je viens' : 'Je ne pourrai pas venir'}</button></div></div></section>`;
  }
  function pRow(x, uid) {
    const g = L.group(x.questId), d = L.fromIso(x.date), mine = L.myChar(g, uid), k = L.keyOf(x);
    const meAbs = L.slotState(uid, x.date, x.slot) === 'no';
    const oAbs = L.members(g).filter(m => !L.sameUid(m.uid, uid) && L.slotState(m.uid, x.date, x.slot) === 'no');
    return `<div class="pr" style="--gc:${g.c}"><span class="pr-d"><b>${d.getDate()}</b><small>${MOIS[d.getMonth()]}</small></span><div class="pr-m"><b>${cap(JL[d.getDay()])} · ${hFr(x.time)}</b><small>${esc(g.titre)} · ${esc(mine?.nom || 'Ton personnage')}</small></div>
      ${meAbs ? '<span class="tag is-no">Tu es absente</span>' : oAbs.length ? `<span class="tag is-maybe">${esc(names(oAbs.map(m => m.nom)))} absente</span>` : ''}
      <button type="button" class="ib" data-a="ics" data-key="${esc(k)}" title="Ajouter à mon calendrier" aria-label="Ajouter à mon calendrier">${IC.cal}</button><button type="button" class="hb sm${meAbs ? '' : ' ghost'}" data-a="absent" data-key="${esc(k)}">${meAbs ? 'Je viens' : 'Signaler une absence'}</button></div>`;
  }
  function askHtml({ g, p: props }, uid) {
    const mine = L.myChar(g, uid);
    const staged = x => U.answers.get(L.keyOf(x));
    const val = x => staged(x) || L.slotState(uid, x.date, x.slot);
    const pend = props.filter(x => staged(x) || L.slotSource(uid, x.date, x.slot) !== 'exp');
    const can = props.every(val);
    return `<section class="pa" style="--gc:${g.c}"><span class="k">Le MJ attend ta réponse</span><div class="pa-hd"><i></i><b>${esc(g.titre)}</b><small>Avec ${esc(mine?.nom || 'Ton personnage')} · ${props.length} dates proposées</small></div>
      ${props.map(x => { const s1 = val(x), src = staged(x) ? 'exp' : L.slotSource(uid, x.date, x.slot);
        return `<div class="pa-row"><div class="pa-when"><b>${cap(fI(x.date))}</b><small>${L.SLOT(x.slot).label} · ${hFr(x.time)}${src === 'rec' ? ' · <em>d’après ta semaine type</em>' : ''}</small></div><div class="pa-seg">${['ok', 'maybe', 'no'].map(v => `<button type="button" class="pa-b is-${v}${s1 === v ? (src === 'exp' ? ' on' : ' soft') : ''}" data-a="ask" data-key="${esc(L.keyOf(x))}" data-v="${v}" aria-pressed="${s1 === v}">${PIP[v]} ${SHORT[v]}</button>`).join('')}</div></div>`; }).join('')}
      <div class="pa-ft">${pend.length ? `<button type="button" class="hb pri sm" data-a="ask-ok" data-g="${esc(g.id)}" ${can ? '' : 'disabled'}>Confirmer mes réponses</button><small>${plural(pend.length, 'réponse')} à confirmer · elles s’inscrivent dans ton calendrier</small>` : '<span class="ok-line">✓ Réponses envoyées au MJ</span><small>Tu peux encore les changer.</small>'}</div></section>`;
  }

  /* ── Infobulle ─────────────────────────────────────────────────────── */
  function tipHtml(t) {
    const iso = t.dataset.iso, sl = t.dataset.slot, s = L.SLOT(sl), d = L.fromIso(iso);
    if (t.dataset.tip === 'g') {
      const g = L.group(t.dataset.g), c = L.conv(g, iso, sl), x = L.slotSess(g.id, iso, sl), busy = c.busy && L.group(c.busy.questId) || (c.busy ? { c: 'var(--blue)', short: c.busy.questTitle || 'Autre groupe' } : null);
      const rows = c.sorted.map(m => `<div class="tip-r is-${m.st || 'none'}">${av(m, 18)}<span>${esc(m.nom)} <small>${esc(L.pseudo(m.uid))}</small></span><em>${m.cf ? `joue dans ${esc(m.cf.g.short)}` : SHORT[m.st]}${m.src === 'rec' ? ' ·&nbsp;type' : ''}</em></div>`).join('');
      return `<div class="tip-hd"><b>${cap(fS(d))} · ${s.label}</b><span style="color:${g.c}">${esc(g.short)}</span></div>
        ${x ? `<div class="tip-s">${L.isConf(x) ? `Séance ${hFr(x.time)}` : `Proposée · ${hFr(x.time)}`}</div>` : ''}${rows}
        <div class="tip-r is-${busy ? 'no' : c.mj || 'none'}">${mjAv(18)}<span>Toi <small>MJ</small></span><em>${busy ? `avec ${esc(busy.short)}` : SHORT[c.mj]}</em></div>
        <div class="tip-ft">${x ? (L.isConf(x) ? 'Clic : gérer · glisser : déplacer' : 'Clic : confirmer ou retirer') : busy ? 'Tu animes déjà un groupe à ce créneau' : 'Clic : programmer ou proposer'}</div>`;
    }
    const uid = t.dataset.uid, st = L.slotState(uid, iso, sl), src = L.slotSource(uid, iso, sl), ss = relevantSess(uid, iso, sl);
    return `<div class="tip-hd"><b>${cap(fS(d))} · ${s.label}</b><span>${s.hours}</span></div>
      <div class="tip-r is-${st || 'none'}"><span>Ta dispo</span><em>${LBL[st]}${src === 'rec' ? ' · semaine type' : src === 'exp' ? ' · posée sur cette date' : ''}</em></div>
      ${ss.map(x => { const g = L.group(x.questId); return `<div class="tip-s" style="--gc:${g.c}">${L.isConf(x) ? `Séance ${hFr(x.time)}` : 'Date proposée'} · ${esc(g.titre)}</div>`; }).join('')}
      <div class="tip-ft">${t.classList.contains('is-locked') ? 'Date passée' : 'Clic : changer · glisser : peindre'}</div>`;
  }

  return {
    U, me, isMJ, calMode, fS, fL, fI, cap, hFr, rel, esc, names, MOIS,
    topHtml, calHtml, pip, mRow, recCell, recHtml, brushHtml, calHdHtml, legHtml, moveBarHtml,
    cardsHtml, popHtml, drawerHtml, playerHtml, tipHtml,
  };
}
