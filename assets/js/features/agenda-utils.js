const RECURRING_PRESETS = {
  evenings: { days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'], slots: ['s'] },
  weekends: { days: ['sat', 'sun'], slots: ['m', 'a', 's'] },
  'fri-eve': { days: ['fri'], slots: ['s'] },
};

// Le résumé ne porte qu’un aperçu 48 × 36. Il indique quelles missions ont
// une illustration et quand elle change, mais ne sert jamais de couverture.
export function agendaMissionSummary(groups, previous) {
  const missions = new Map();
  for (const group of groups) {
    const id = group?.missionId;
    if (!id || missions.has(id)) continue;
    const thumb = group.missionThumb;
    const known = previous?.get(id);
    missions.set(id, {
      titre: group.missionTitle, acte: group.act, thumb,
      illustration: thumb && known?.thumb === thumb ? known.illustration : null,
    });
  }
  return missions;
}

// Une seule lecture, y compris si plusieurs groupes ou panneaux demandent
// la même mission en parallèle. Ne pas conserver le récit dans l’Agenda.
export function agendaMissionImage(mission, id, read) {
  if (!mission?.thumb) return null;
  return mission.illustration ??= read('story', id).then(doc => ({
    url: doc?.imageUrl || '', hidden: doc?.visibleJoueurs === false,
  }));
}

function cloneRecurring(recurring = {}) {
  return Object.fromEntries(
    Object.entries(recurring || {}).map(([day, slots]) => [day, { ...(slots || {}) }]),
  );
}

/** Ajoute un raccourci à la semaine existante sans effacer les autres créneaux. */
export function mergeRecurringPreset(recurring = {}, preset = '') {
  const next = cloneRecurring(recurring);
  const config = RECURRING_PRESETS[preset];
  if (!config) return next;
  config.days.forEach(day => {
    next[day] = next[day] || {};
    config.slots.forEach(slot => { next[day][slot] = 'ok'; });
  });
  return next;
}

export function suggestionPresentation({ okCount = 0, total = 0, missingCount = 0 } = {}, isValidated = false) {
  if (isValidated) return { key: 'val', label: '✓ Validé' };
  if (total > 0 && okCount === total) return { key: 'full', label: '✓ Tout le monde' };
  if (total > 0 && okCount > total / 2) return { key: 'partial', label: 'Majorité' };
  if (missingCount > 0) {
    return { key: 'partial', label: `En attente de ${missingCount}` };
  }
  return { key: 'partial', label: 'Partiel' };
}

export function weekDatesFrom(date = new Date(), offset = 0) {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7) + Number(offset || 0) * 7);
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(start);
    day.setDate(start.getDate() + index);
    return day;
  });
}

/**
 * Écart entre deux jours civils, sans tenir compte de l'heure ni des passages
 * heure d'été / heure d'hiver. Une date du jour à midi reste donc à J+0 face à
 * une référence prise à minuit.
 */
export function calendarDayDiff(date, reference = new Date()) {
  const target = date instanceof Date ? date : new Date(date);
  const origin = reference instanceof Date ? reference : new Date(reference);
  if (Number.isNaN(target.getTime()) || Number.isNaN(origin.getTime())) return 0;
  const utcDay = value => Date.UTC(value.getFullYear(), value.getMonth(), value.getDate());
  return Math.round((utcDay(target) - utcDay(origin)) / 86400000);
}
