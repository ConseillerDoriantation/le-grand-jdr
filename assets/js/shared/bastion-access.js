// L'ancien Bastion reste à sa place et ouvert tant que le MJ ne configure pas ses accès.
export const LEGACY_BASTION_ID = 'main';
export const BASTION_DIRECTORY = { col: 'bastionDirectory', id: 'main' };
export const LEGACY_INVESTMENTS = 'bastionInvestments';
export const SCOPED_INVESTMENTS = 'bastionScopedInvestments';
export const MAX_BASTIONS = 30;

export function bastionDirectoryEntries(directory) {
  const entries = Array.isArray(directory?.entries) ? directory.entries : [];
  const byId = new Map();
  for (const entry of entries) {
    if (typeof entry?.id !== 'string' || !/^[\w-]{1,80}$/.test(entry.id)) continue;
    byId.set(entry.id, { id: entry.id, name: String(entry.name || 'Le Bastion'), open: entry.open === true,
      members: Array.isArray(entry.members) ? [...new Set(entry.members.filter(uid => typeof uid === 'string' && uid))] : [] });
  }
  const main = byId.get(LEGACY_BASTION_ID) || { id: LEGACY_BASTION_ID, name: 'Le Bastion', open: true, members: [] };
  byId.delete(LEGACY_BASTION_ID);
  return [main, ...byId.values()];
}

export function bastionAccessMap(entries) {
  return Object.fromEntries(entries.map(({ id, open, members }) => [id, { open, members }]));
}

export function accessibleBastions(directory, uid, isAdmin = false) {
  return bastionDirectoryEntries(directory).filter(entry => isAdmin || (!!uid && (entry.open || entry.members.includes(uid))));
}

export function selectBastion(entries, uid, preferred = '', isAdmin = false) {
  return entries.find(entry => entry.id === preferred)?.id
    || (!isAdmin && entries.find(entry => entry.members.includes(uid))?.id)
    || entries[0]?.id || '';
}

export function bastionInvestmentScope(id) {
  return id === LEGACY_BASTION_ID
    ? { col: LEGACY_INVESTMENTS, prefix: '', fields: {} }
    : { col: SCOPED_INVESTMENTS, prefix: `${id}__`, fields: { bastionId: id } };
}
