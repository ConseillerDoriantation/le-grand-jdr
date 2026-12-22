// ══════════════════════════════════════════════════════════════════════════
// TALENTS PASSIFS — helpers purs (aucun accès DOM ni Firestore)
// Un talent = une entrée de c.capacites avec des champs facultatifs :
//   minLevel  : palier (niveau du perso) à atteindre, 0 si absent
//   skillName : nom exact d'une compétence du catalogue (world/dice_skills)
//   skillRank : 'forme' | 'expert' (rien = aucun effet)
// Le rang accordé suit la règle existante (+2, expertise = avantage), n'est
// jamais cumulable : on garde le meilleur entre le rang appris (c.competences)
// et les talents éligibles. c.competences n'est jamais modifié.
// ══════════════════════════════════════════════════════════════════════════

const RANK_ORDER = { aucun: 0, forme: 1, expert: 2 };

const _rank = (v) => (v === 'forme' || v === 'expert') ? v : '';

export function talentStatus(c, cap) {
  const minLevel = Math.max(0, parseInt(cap?.minLevel, 10) || 0);
  const skillName = typeof cap?.skillName === 'string' ? cap.skillName.trim() : '';
  const skillRank = _rank(cap?.skillRank);
  // Même repli que char-stats : niveau absent = 1.
  const level = parseInt(c?.niveau, 10) || 1;
  return { active: level >= minLevel, minLevel, skillName, skillRank };
}

export function characterSkillRank(c, name) {
  const key = typeof name === 'string' ? name.trim() : '';
  const levels = (c?.competences && !Array.isArray(c.competences)) ? c.competences : {};
  let best = { level: _rank(levels[key]) || 'aucun', source: '' };
  if (!key) return best;
  for (const cap of Array.isArray(c?.capacites) ? c.capacites : []) {
    const st = talentStatus(c, cap);
    if (!st.active || !st.skillRank || st.skillName !== key) continue;
    // Strictement meilleur : à égalité, le rang appris (ou le premier talent) l'emporte.
    if (RANK_ORDER[st.skillRank] > RANK_ORDER[best.level]) {
      best = { level: st.skillRank, source: String(cap.nom || '').trim() || 'Sans nom' };
    }
  }
  return best;
}
