// Le relais signale qui joue la fiche à la table. Il ne donne et ne retire
// aucun droit : ceux-ci restent gérés par uid / controlDelegates et les règles.
import { _esc } from './html.js';

export function controlRelay(character, adventure, viewerUid) {
  if (!character?.uid || !Array.isArray(character.controlDelegates)) return null;
  const ids = [...new Set([character.uid, ...character.controlDelegates])]
    .filter(uid => typeof uid === 'string' && uid.trim());
  if (ids.length < 2) return null;
  const options = ids.map((uid, index) => {
    const profile = adventure?.memberProfiles?.[uid];
    const label = profile?.pseudo || profile?.displayName || (index ? `Délégué ${index}` : 'Propriétaire');
    return { uid, label, mine: uid === viewerUid };
  });
  const active = options.find(p => p.uid === character.controlRelayUid) || options[0];
  return { options, active };
}

export function relaySelector(character, adventure, viewerUid, { compact = false } = {}) {
  const relay = controlRelay(character, adventure, viewerUid);
  if (!relay) return '';
  const { active, options } = relay;
  const accessible = `Passer le relais pour ${character.nom || 'ce personnage'} · ${active.label} a la main`;
  return `<label class="control-relay${compact ? ' compact' : ''}${active.mine ? ' mine' : ''}" title="${_esc(accessible)}. Les droits ne changent pas.">
    <span>${compact ? 'Relais' : 'Qui joue ?'}</span>
    <select aria-label="${_esc(accessible)}" data-change="passCharacterRelay" data-id="${_esc(character.id)}">
      ${options.map(({ uid, label, mine }) => `<option value="${_esc(uid)}" ${active.uid === uid ? 'selected' : ''}>${_esc(label)}${mine ? ' (toi)' : ''}</option>`).join('')}
    </select>
  </label>`;
}
