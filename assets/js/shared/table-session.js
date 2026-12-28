// Préparation du groupe et présence sur la carte sont deux informations
// différentes. Un joueur délégué peut contrôler plusieurs pions : comparer
// les fiches exactes, jamais le nom ou le compte du contrôleur.
export function expectedParty(group, session, people, chars, accounts) {
  const owner = accounts?.owner || (value => value);
  const invited = new Set((session?.participantUids || []).map(owner).filter(Boolean));
  const roster = group?.participants || [];
  const matched = new Set();
  const result = [];
  const seen = new Set();
  function add(p) {
    const ref = p.charId || p.characterId;
    const linked = ref && chars.find(c => c.id === ref);
    const uid = owner(p.uid || linked?.uid);
    if (invited.size && !invited.has(uid)) return;
    if (uid) matched.add(uid);
    const person = people.find(item => item.uid === uid);
    const owned = uid && !ref ? chars.filter(c => owner(c.uid) === uid) : [];
    const char = linked || (owned.length === 1 ? owned[0] : null);
    if (char && seen.has(char.id)) return;
    if (char) seen.add(char.id);
    result.push({
      charId:char?.id || '', uid:uid || '',
      name:char?.nom || char?.name || p.nom || person?.name || 'Personnage à préciser',
      player:person?.name || '', answer:person?.answer || '',
      reason:char ? '' : owned.length > 1 ? 'Plusieurs personnages' : 'Fiche non liée',
    });
  }
  for (const p of roster) if (p) add(p);
  for (const uid of invited) if (!matched.has(uid)) add({uid});
  return result;
}

export function tableAttendance(crew, tokens, pageId) {
  const present = new Map();
  for (const t of tokens) {
    if (t.type !== 'player' || !t.characterId || !pageId || t.pageId !== pageId) continue;
    if (!present.has(t.characterId) || t.visible !== false) present.set(t.characterId, t);
  }
  const rows = crew.map(member => {
    const token = present.get(member.charId);
    const status = member.answer === 'no' ? 'absent' : !member.charId ? 'unknown'
      : !token ? 'missing' : token.visible === false ? 'hidden' : 'here';
    return { ...member, status };
  });
  return {
    rows,
    missing:rows.filter(r => r.status === 'missing').map(r => r.charId),
    expected:rows.filter(r => r.status !== 'absent').length,
    ready:rows.filter(r => r.status === 'here').length,
  };
}

// Liste blanche stricte : aucune préparation privée (note, tâches, scène),
// disponibilité ou donnée de compte dans les documents partagés de la partie.
export function sessionLink(source) {
  if (!source?.groupId || !source.missionId) return null;
  return {
    missionId:String(source.missionId), mission:String(source.mission || ''),
    groupId:String(source.groupId), group:String(source.group || ''),
    agendaKey:String(source.agendaKey || ''),
  };
}

// Un choix explicite prime, même « séance libre ». Un créneau reporté ou
// ambigu ne doit jamais basculer silencieusement sur le groupe suivant.
export function preparationForStart(choices, key, today) {
  const found = choices.filter(c => key ? c.key === key : c.session?.date === today);
  return found.length === 1 ? found[0] : null;
}
