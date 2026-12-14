// Calculs purs du bilan de campagne. Les séances sont fournies de la plus récente à la plus ancienne.
// Aucune lecture ni écriture : les appelants fournissent les miroirs par séance.

const n = value => Number(value) || 0;
const sum = (rows, getter) => rows.reduce((total, row) => total + n(getter(row)), 0);
const average = values => values.length ? values.reduce((total, value) => total + n(value), 0) / values.length : 0;

export function withIds(sessions = [], ids = null) {
  if (!ids?.size) return sessions;
  return sessions.map(session => {
    const rows = (session.rows || []).filter(row => ids.has(row.id));
    return { ...session, rows, total:statsSessionTotal(rows) };
  }).filter(session => session.rows.length);
}

export function statsSessionTotal(rows = []) {
  const combat = key => sum(rows, row => row.combat?.[key]);
  const naturalRolls = sum(rows, row => row.actionAverages?.trackedRolls);
  const naturalTotal = sum(rows, row => row.actionAverages?.naturalTotal
    ?? (n(row.actionAverages?.naturalAvg) * n(row.actionAverages?.trackedRolls)));
  return {
    dmg: combat('dmgDealt'), ko: combat('kosDealt'), heal: combat('heal'),
    taken: combat('dmgTaken'), down: combat('kosTaken'), avoided: combat('attacksAvoided'),
    attacks: combat('attacks'), hits: combat('hits'), spells: combat('spellsCast'),
    skills: sum(rows, row => row.sRolls),
    rolls: sum(rows, row => row.actionAverages?.rolls),
    crits: sum(rows, row => row.actionAverages?.crits ?? (n(row.sCrits) + n(row.combat?.crits))),
    naturalRolls,
    naturalAvg: naturalRolls ? naturalTotal / naturalRolls : null,
  };
}

// Les max de campagne historiques étaient écrits à part des deltas et
// n’étaient pas réversibles. Privilégier les séances après corrections, y
// compris si le maximum global est en retard. Un record sans date n’est
// possible que si des dégâts ne sont pas couverts par les maxima datés.
export function reconcileHitRecords(rows, datedRows) {
  const byId = new Map();
  for (const list of datedRows) for (const { id, combat } of list) {
    const hit = n(combat?.biggestHit);
    const total = n(combat?.dmgDealt);
    if (total <= 0) continue;
    const entry = byId.get(id) || { max:0, dated:0, unknown:0 };
    if (hit > 0 && hit <= total) entry.max = Math.max(entry.max, hit);
    else entry.unknown = Math.max(entry.unknown, total);
    entry.dated += total;
    byId.set(id, entry);
  }
  return rows.map(row => {
    const entry = byId.get(row.id);
    if (!entry) return row;
    const stored = n(row.combat?.biggestHit);
    // Deux séances de 20 sans maximum ne peuvent pas expliquer un coup de 40.
    const possible = Math.max(entry.unknown, n(row.combat?.dmgDealt) - entry.dated);
    const biggestHit = stored > entry.max && stored <= possible ? stored : entry.max;
    if (stored === biggestHit) return row;
    return { ...row, combat:{ ...row.combat, biggestHit } };
  });
}

// Un résultat par personnage, avec le lien vers sa séance la plus récente
// au record. Ne jamais prêter la séance d’un ex æquo à un autre personnage.
export function statsRecords(sessions = [], hitLeaders = null) {
  const best = (id, label, icon, getter, table = false) => {
    const leaders = id === 'big-hit' ? hitLeaders : null;
    let value = leaders?.value || 0;
    const matches = new Map();
    for (const session of sessions) {
      for (const row of table ? [null] : (session.rows || [])) {
        const amount = n(getter(table ? statsSessionTotal(session.rows) : row));
        if (amount <= 0 || amount < value || (leaders && amount !== value)) continue;
        if (amount > value) {
          matches.clear();
          value = amount;
        }
        const key = table ? session.key : row.id;
        if (!matches.has(key)) matches.set(key, { row, session });
      }
    }
    const holders = leaders
      ? leaders.winners.map(row => ({ row, session:matches.get(row.id)?.session || null }))
      : [...matches.values()];
    return holders.length ? { id, label, icon, value, table, holders, ...holders[0] } : null;
  };
  return [
    best('big-hit', 'Plus gros coup', '💥', row => row.combat?.biggestHit),
    best('offense', 'Dégâts en une séance', '🗡️', row => row.combat?.dmgDealt),
    best('ko', 'K.O. en une séance', '☠️', row => row.combat?.kosDealt),
    best('heal', 'Soins en une séance', '💚', row => row.combat?.heal),
    best('crits', 'Critiques en une séance', '🌟', row => row.actionAverages?.crits ?? (n(row.sCrits) + n(row.combat?.crits))),
    best('intense', 'Dégâts du groupe en une séance', '🔥', total => total.dmg, true),
    best('deadly', 'Chutes à 0 PV en une séance', '⚰️', total => total.down, true),
  ].filter(Boolean);
}

export function statsBalance(session, allSessions = []) {
  const total = statsSessionTotal(session?.rows || []);
  const ratios = allSessions.map(item => {
    const value = statsSessionTotal(item.rows || []);
    return value.taken > 0 ? value.dmg / value.taken : null;
  }).filter(value => value != null);
  return {
    dealt: total.dmg,
    taken: total.taken,
    ratio: total.taken > 0 ? total.dmg / total.taken : null,
    averageRatio: average(ratios),
    ko: total.ko,
    down: total.down,
    downNames: (session?.rows || []).filter(row => n(row.combat?.kosTaken) > 0).map(row => row.name),
  };
}

export function statsSpotlight(rows = []) {
  const rollCount = row => row.actionAverages?.rolls ?? (n(row.combat?.attacks) + n(row.sRolls));
  const totalActions = sum(rows, rollCount);
  const equalShare = rows.length ? totalActions / rows.length : 0;
  return rows.map(row => {
    const actions = rollCount(row);
    return { id: row.id, name: row.name, actions, share: totalActions ? actions / totalActions : 0, equalShare };
  }).sort((a, b) => b.actions - a.actions);
}

export function statsInsights(sessions = []) {
  if (!sessions.length) return [];
  const results = [];
  const totals = sessions.map(session => ({ session, total: statsSessionTotal(session.rows || []) }));
  const participants = sessions.flatMap(session => session.rows || []);
  const rolls = sum(participants, row => row.actionAverages?.trackedRolls);
  const natural = sum(participants, row => row.actionAverages?.naturalTotal);
  const saves = sum(participants, row => row.actionAverages?.saveRolls);
  const passed = sum(participants, row => row.actionAverages?.passed);
  const peak = totals.reduce((best, item) => item.total.dmg > best.total.dmg ? item : best);
  if (sessions.length > 1 && peak.total.dmg > 0) results.push({
    key: peak.session.key, text: `${peak.total.dmg.toLocaleString('fr-FR')} dégâts le ${peak.session.dateLabel}, record de la période.`,
  });
  const targets = new Set(participants.filter(row => row.combat?.kosTaken > 0).map(row => row.id));
  const down = sum(participants, row => row.combat?.kosTaken);
  if (sessions.length === 1 && down > 0) results.push({
    text: `${down} chute${down > 1 ? 's' : ''} à 0 PV pour ${targets.size} personnage${targets.size > 1 ? 's' : ''}.`,
  });
  if (rolls > 0 && natural >= rolls) results.push({
    tab:'dice', text: `${(natural / rolls).toFixed(1).replace('.', ',')} de moyenne sur ${rolls.toLocaleString('fr-FR')} d20 connus.`,
  });
  if (saves > 0) results.push({
    tab:'dice', kind:'saves', text: `${passed} sauvegarde${passed > 1 ? 's' : ''} réussie${passed > 1 ? 's' : ''} sur ${saves}.`,
  });
  if (sessions.length >= 6) {
    const damage = totals.map(item => item.total.dmg);
    const recent = average(damage.slice(0, 3));
    const previous = average(damage.slice(3, 6));
    if (previous > 0 && Math.abs(recent / previous - 1) >= .2) results.push({
      tab: 'sessions',
      text: `${recent >= previous ? '+' : '−'}${Math.round(100 * Math.abs(recent / previous - 1))} % de dégâts sur les trois dernières séances par rapport aux trois précédentes.`,
    });
  }
  return results;
}

export function suggestStatsSessionLink(session, groups = [], sessions = []) {
  const participantIds = new Set((session?.rows || []).map(row => row.id));
  const candidates = groups.map(group => {
    const members = new Set((group?.participants || []).map(item => item.charId || item.id).filter(Boolean));
    const matches = [...participantIds].filter(id => members.has(id)).length;
    return { group, matches };
  }).sort((a, b) => b.matches - a.matches);
  const group = candidates[0]?.matches && candidates[0].matches !== candidates[1]?.matches ? candidates[0].group : null;
  if (!group?.id) return { groupId:'', missionId:'' };
  const previous = sessions.filter(item => item !== session && item.missionId && item.groupId === group.id);
  return { groupId:group.id, missionId:group.missionId || previous.at(-1)?.missionId || '' };
}
