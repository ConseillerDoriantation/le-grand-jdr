// Une seule chronologie pour l'aperçu, la simulation et le passage réel.
// Ne pas cloner le coffre, ses images ou le catalogue à chaque période.
const whole = value => Math.max(0, Math.trunc(Number(value) || 0));

export const nextBastionWeek = week => (whole(week) || 1) + 1;

export function bastionNextPeriod(b, catalog) {
  const semaine = nextBastionWeek(b.semaine);
  const salles = { ...b.salles };
  const finished = [];
  const production = [];
  let earned = 0;
  let quantity = 0;
  for (const [slug, room] of Object.entries(salles)) {
    if (!room) continue;
    const def = catalog.get(slug);
    if (room.weeksLeftToBuild > 0) {
      const remaining = whole(room.weeksLeftToBuild) - 1;
      if (remaining > 0) {
        salles[slug] = { ...room, weeksLeftToBuild: remaining };
        continue;
      }
      salles[slug] = { ...room, weeksLeftToBuild: 0, targetNiveau: null, niveau: room.targetNiveau, builtAt: semaine };
      finished.push(slug);
    }
    const level = salles[slug].niveau;
    // L'entrepôt extensible apporte de la capacité, pas de production.
    if (!level || !def || def.unlimited) continue;
    const prod = def.niveaux?.[level - 1]?.prod;
    if (!prod) continue;
    earned += whole(prod.or);
    for (const item of prod.items || []) {
      const q = whole(item.q) || 1;
      production.push({ ...item, q, slug });
      quantity += q;
    }
  }

  const wages = (b.personnel || []).reduce((n, employee) => n + whole(employee.salaire), 0);
  const balance = whole(b.or) + earned;
  const paid = Math.min(wages, balance);
  return {
    semaine, salles, or: balance - paid, earned, wages, paid,
    unpaid: wages - paid, quantity, production, finished,
  };
}
