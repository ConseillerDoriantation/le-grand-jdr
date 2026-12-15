// Le journal et la fiche PNJ partagent les mêmes choix et les mêmes seuils.
export const DEFAULT_AFFINITE_TYPE = {
  id: '__relation__', label: 'Relation', emoji: '🔗', couleur: '#4f8cff', builtin: true,
};
// Catalogue proposé à une aventure qui n'a encore jamais enregistré ses types.
// Dès que le MJ modifie ou supprime un type, le document existe (même vide) et
// devient la source de vérité : les valeurs par défaut ne réapparaissent donc pas.
const DEFAULT_AFFINITE_TYPES = [
  { id: 'aft_attache',      label: 'Attaché',      emoji: '❤️', couleur: '#e63946', order: 10 },
  { id: 'aft_confiance',    label: 'Confiance',    emoji: '🤝', couleur: '#2a6fdb', order: 20 },
  { id: 'aft_reconnaissant',label: 'Reconnaissant',emoji: '🙏', couleur: '#e9a23b', order: 30 },
  { id: 'aft_respecte',     label: 'Respecte',     emoji: '🫡', couleur: '#3d5a80', order: 40 },
  { id: 'aft_apprecie',     label: 'Apprécie',     emoji: '😊', couleur: '#7fb069', order: 50 },
  { id: 'aft_complice',     label: 'Complice',     emoji: '😏', couleur: '#9b5de5', order: 60 },
  { id: 'aft_admire',       label: 'Admire',       emoji: '✨', couleur: '#f4c430', order: 70 },
  { id: 'aft_epris',        label: 'Épris',        emoji: '💘', couleur: '#ff5da2', order: 80 },
  { id: 'aft_intrigue',     label: 'Intrigué',     emoji: '🤔', couleur: '#48cae4', order: 90 },
  { id: 'aft_neutre',       label: 'Neutre',       emoji: '😐', couleur: '#9aa0a6', order: 100 },
  { id: 'aft_mefiant',      label: 'Méfiant',      emoji: '🤨', couleur: '#b08968', order: 110 },
  { id: 'aft_decu',         label: 'Déçu',         emoji: '💔', couleur: '#6c7a89', order: 120 },
  { id: 'aft_rancune',      label: 'Rancune',      emoji: '😤', couleur: '#7b2d26', order: 130 },
  { id: 'aft_meprise',      label: 'Méprise',      emoji: '😒', couleur: '#5e4b56', order: 140 },
  { id: 'aft_craint',       label: 'Craint',       emoji: '😨', couleur: '#9d8df1', order: 150 },
  { id: 'aft_hostile',      label: 'Hostile',      emoji: '💢', couleur: '#c1121f', order: 160 },
];
export const _sortAffiniteTypes = (types = []) => [...types].sort((a, b) => {
  const ao = Number(a?.order), bo = Number(b?.order);
  if (Number.isFinite(ao) || Number.isFinite(bo)) {
    if (!Number.isFinite(ao)) return 1;
    if (!Number.isFinite(bo)) return -1;
    if (ao !== bo) return ao - bo;
  }
  return (a?.label || '').localeCompare(b?.label || '', 'fr', { sensitivity: 'base' });
});
export const _defaultAffiniteTypes = () => DEFAULT_AFFINITE_TYPES.map(type => ({ ...type }));

export const SEUILS_DEFAULT = { hostile: -50, mefiant: -10, neutre: 0, amical: 30, allie: 100 };
export const npcLevelFromScore = (v, s = SEUILS_DEFAULT) => {
  const x = Number(v) || 0;
  if (x >= (s.allie   ?? SEUILS_DEFAULT.allie))   return 4;
  if (x >= (s.amical  ?? SEUILS_DEFAULT.amical))  return 3;
  if (x >= (s.neutre  ?? SEUILS_DEFAULT.neutre))  return 2;
  if (x >= (s.mefiant ?? SEUILS_DEFAULT.mefiant)) return 1;
  return 0;
};

// Le recrutement repose sur la posture du groupe, jamais sur une exception
// individuelle. Les anciennes fiches ne contenaient que « disposition ».
export function npcRecruitable(npc, thresholds) {
  if (!npc || npc.recrutable === false) return false;
  const aff = npc.affinite;
  if (aff?.mode === 'valeur') return npcLevelFromScore(aff.valeur, thresholds) === 4;
  return aff?.niveau != null ? Number(aff.niveau) === 4 : npc.disposition === 'Allié';
}

export function visibleNpcOpinion(npc, entry, thresholds, types = []) {
  if (!npc) return null;
  const aff = npc.affinite || {};
  const level = aff.mode === 'valeur' ? npcLevelFromScore(aff.valeur, thresholds) : (aff.niveau ?? 2);
  const specific = entry?.secret ? null : entry;
  const direct = specific?.niveau;
  const inherited = direct == null || direct === '' || !Number.isFinite(Number(direct));
  const type = types.find(item => item.id === specific?.typeId);
  return {
    level: Math.min(4, Math.max(0, parseInt(inherited ? level : direct, 10) || 0)),
    inherited, label: type?.label || specific?.typeLabel || '', note:specific?.notePublique || '',
  };
}

// Les trois champs « feeling » appartiennent au joueur. Les champs niveau,
// note, secret et typeId restent exclusivement du côté de l'exception du MJ.
const fields = { sent:'feelingSent', sentiment:'feelingSentiment', note:'feelingNote' };

export function npcFeeling(entry) {
  if (!entry || !Object.values(fields).some(key => Object.hasOwn(entry, key))) return null;
  return { sent:entry.feelingSent || '', sentiment:entry.feelingSentiment || '', note:entry.feelingNote || '' };
}

export function npcFeelingPatch(relation, uid) {
  return {
    feelingSent:relation?.sent || '', feelingSentiment:relation?.sentiment || '',
    feelingNote:relation?.note || '', feelingUid:uid || '',
  };
}

export function npcFeelingId(npcId, charId) {
  return `feeling_${encodeURIComponent(npcId)}_${encodeURIComponent(charId)}`;
}

export function journalFeelingChanges(character, before, entries, uid, restoreOpinion = null) {
  const prior = new Map(), current = new Map();
  for (const rel of before || []) if (rel?.npcId && !prior.has(rel.npcId)) prior.set(rel.npcId, rel);
  for (const rel of character.relations || []) if (rel?.npcId && !current.has(rel.npcId)) current.set(rel.npcId, rel);
  const changes = [];
  for (const npcId of new Set([...prior.keys(), ...current.keys()])) {
    const entry = entries.find(e => e?.npcId === npcId && e.charId === character.id);
    const old = prior.get(npcId) || npcFeeling(entry);
    const next = current.get(npcId) || (restoreOpinion?.npcId === npcId ? restoreOpinion : null);
    // Retirer ou lier un contact ne doit jamais dupliquer une exception du MJ.
    const changed = Object.keys(fields).filter(key => (old?.[key] || '') !== (next?.[key] || ''));
    if (!changed.length) continue;
    if (!next && !npcFeeling(entry)) continue;
    const id = entry?.id || npcFeelingId(npcId, character.id);
    const data = { npcId, charId:character.id, feelingUid:uid || '' };
    if (!entry) data.charNom = character.nom || '';
    if (!npcFeeling(entry) || !next) Object.assign(data, npcFeelingPatch(next, uid));
    else for (const key of changed) data[fields[key]] = next[key] || '';
    changes.push({ col:'npc_affinites', id, data });
  }
  return changes;
}
