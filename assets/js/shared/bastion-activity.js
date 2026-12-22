// Une seule règle de visibilité pour la chronique du Bastion et son aperçu.
const ADMIN_TYPES = new Set(['mj_adjust', 'edit_catalog', 'reset']);
export const isPublicBastionEntry = entry => !!entry && !ADMIN_TYPES.has(entry.type);

// Le mur est commun à l’aventure. Ces mouvements, eux, ne proviennent que
// du Bastion accessible et de ses cotisations, déjà chargés par bastion-signal.
export function bastionActivity(bastion, investments = [], uid = '') {
  if (!bastion) return { latest: 0, recent: [] };
  const catalog = Array.isArray(bastion.roomCatalog) ? bastion.roomCatalog : [];
  const rooms = new Map(catalog.filter(room => room?.slug).map(room => [room.slug, room.nom || room.slug]));
  const transfers = [bastion.lastGoldTransfer, bastion.lastItemDeposit, bastion.lastItemWithdraw];
  const rows = [];
  let latest = 0;
  const add = (time, actor, label, route) => {
    const ts = Number(time) || 0;
    if (!Number.isFinite(ts) || ts <= 0 || !label) return;
    // Une quête possède son propre accusé : ne pas la signaler une seconde fois.
    if (route !== 'quetes' && (!actor || actor !== uid)) latest = Math.max(latest, ts);
    rows.push({ ts, label, route });
  };
  for (const entry of Array.isArray(bastion.historique) ? bastion.historique : []) {
    if (!isPublicBastionEntry(entry)) continue;
    const transfer = entry.transferId && transfers.find(t => t?.id === entry.transferId);
    const chest = ['depot', 'retrait', 'depot_item', 'retrait_item'].includes(entry.type);
    const message = String(entry.msg || '').replace(/^\s*\p{Extended_Pictographic}\uFE0F?\s*/u, '').trim();
    add(entry.ts, entry.uid || transfer?.uid, message, chest ? 'coffre' : entry.type === 'quest' ? 'quetes' : 'apercu');
  }
  for (const row of Array.isArray(investments) ? investments : []) {
    if (!(row?.amount > 0) || !rooms.has(row.roomSlug)) continue;
    // « amount » est un cumul depuis la création du document, pas le dernier versement.
    add(row.updatedAt || row.createdAt, row.uid,
      `${row.charName || 'Un personnage'} a cotisé · ${rooms.get(row.roomSlug)}`, 'room:' + row.roomSlug);
  }
  return { latest, recent: rows.sort((a, b) => b.ts - a.ts).slice(0, 3) };
}
