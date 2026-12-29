// Les identifiants de groupe ne sont pas forcément uniques d’une mission à l’autre.
// On ne fait jamais correspondre des scènes à partir de leur intitulé.
import { isTemporarySummonToken } from './vtt-summon-utils.js';
import { deepClone } from '../../shared/clone.js';

function party(link) {
  if (!link?.groupId) return null;
  return {
    missionId:String(link.missionId || ''), groupId:String(link.groupId),
    group:String(link.group || 'Groupe').slice(0,120), mission:String(link.mission || '').slice(0,180),
  };
}

const keyOf = link => JSON.stringify([link.missionId, link.groupId]);

export function sceneParties(choices, selected, pages, sourceId) {
  const versions = new Map();
  function add(link, page) {
    const item = party(link);
    if (!item) return;
    const key = keyOf(item);
    const prev = versions.get(key);
    versions.set(key, {
      ...(prev || item), pageId:page?.id || prev?.pageId || '',
      current:!!selected?.groupId && key === keyOf(party(selected)),
    });
  }
  for (const {group} of choices) {
    if (group) add({groupId:group.id, group:group.title, missionId:group.missionId, mission:group.missionTitle});
  }
  add(selected);
  // Une séance terminée doit rester accessible, même après archivage du groupe.
  for (const page of pages) if (page.sceneVersion?.sourceId === sourceId) add(page.sceneVersion, page);
  return [...versions.values()].sort((a,b) => Number(b.current) - Number(a.current)
    || a.group.localeCompare(b.group,'fr',{numeric:true}) || a.mission.localeCompare(b.mission,'fr'));
}

export function versionId(sourceId, link) {
  const item = party(link);
  if (!sourceId || !item) throw new Error('Modèle ou groupe manquant');
  // Clé stable même si deux onglets préparent le même groupe en parallèle.
  const bytes = new TextEncoder().encode(JSON.stringify([sourceId, item.missionId, item.groupId]));
  if (bytes.length > 960) throw new Error('Identifiant de version trop long');
  return 'grp_' + btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
}

export function sameVersion(page, sourceId, link) {
  const v = page?.sceneVersion;
  return !!v?.groupId && v.sourceId === sourceId && v.groupId === link.groupId && v.missionId === link.missionId;
}

// Liste positive : les effets, l’initiative, la délégation et les références
// vers d’autres combattants ne doivent jamais traverser une copie.
const PAWN_FIELDS = [
  'name','type','beastId','imageUrl','tokenW','tokenH','visible','col','row','rotation',
  'hp','hpMax','maxHp','pvMax','pv','pm','pmMax','tokenSize','movement','range','attack','defense','caShiftAtPlacement',
  'improvised','role','attackDice','color','encounterId','waveId','waveLabel',
];

export function scenePieces(sourceId, pawns, drawings) {
  return {
    pawns:pawns.filter(pawn => pawn.pageId === sourceId && !isTemporarySummonToken(pawn)
      && !pawn.characterId && !pawn.npcId && (pawn.type === 'enemy' || (pawn.type === 'npc' && pawn.improvised))),
    drawings:drawings.filter(row => row.pageId === sourceId && row.type !== 'spellzone'
      && !row.casterId && row.expiresAtRound == null),
  };
}

export function versionPawn(pawn, pageId) {
  const values = {};
  for (const key of PAWN_FIELDS) if (pawn[key] !== undefined) values[key] = pawn[key];
  return { ...values, pageId, characterId:null, npcId:null, ownerId:null,
    movedThisTurn:false, attackedThisTurn:false, bonusActionThisTurn:false, reactionThisTurn:false };
}

export function versionDrawing(row, pageId, uid) {
  const { id:_id, createdAt:_created, updatedAt:_updated, ...values } = row;
  return { ...deepClone(values), pageId, createdBy:uid };
}

export function versionScene(source, sourceId, link, order, instance) {
  const { id:_id, createdAt:_created, updatedAt:_updated, challenge:_challenge, sceneVersion, ...values } = source;
  const group = party(link);
  if (!group || sceneVersion || !sourceId) throw new Error('Choisis une scène modèle et un groupe.');
  return { ...deepClone(values), name:`${source.name || 'Scène'} · ${group.group}`, folder:String(source.folder || '').trim(),
    order, sceneVersion:{ ...group, sourceId, instance } };
}

// Avertir, sans bloquer une décision volontaire (séance commune, invités…).
export function sharingConflict(page, pages, session) {
  const v = page.sceneVersion;
  if (!v) {
    return pages.some(item => item.sceneVersion?.sourceId === page.id) ? 'model' : '';
  }
  const link = session?.live && session.sessionContext;
  if (!link?.groupId) return '';
  return String(link.groupId) !== v.groupId || (link.missionId && v.missionId && String(link.missionId) !== v.missionId)
    ? 'other' : '';
}
