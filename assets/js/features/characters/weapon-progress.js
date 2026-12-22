import { _esc, plural } from '../../shared/html.js';
import { getMaitriseBonus } from '../../shared/char-stats.js';
import { disciplineForWeapon, familyWithSpecialties } from '../../shared/weapon-specialties.js';
import { selectedSpecialtyId, techniqueAccess } from '../../shared/weapon-techniques.js';
import { techniqueEffectParts, techniqueTradeoff } from '../../shared/technique-effects.js';

// Les armes portées viennent en premier. Les autres familles restent consultables
// sans équiper une arme pour essayer de découvrir ce qu'elle débloque.
export function weaponDisciplines(c, formats, held) {
  const equipped = new Map();
  for (const weapon of held) {
    const family = disciplineForWeapon(formats, weapon);
    if (family && !equipped.has(family.id)) equipped.set(family.id, {family, weapon});
  }
  const available = new Map(equipped);
  for (const format of formats || []) {
    if (format?.id && !available.has(format.id) && format.techniques?.length) {
      available.set(format.id, {family:familyWithSpecialties(format, formats), weapon:{formatId:format.id}});
    }
  }
  return [...available.values()].map(({family, weapon}) => {
    const mastery = getMaitriseBonus(c, weapon, formats);
    const rows = family.techniques.filter(t => t?.label).map(t => ({
      t, access:techniqueAccess(t, {character:c, familyId:family.id, legacyId:family.legacyChoiceId, mastery}),
    }));
    const choice = selectedSpecialtyId(c, family.id, family.legacyChoiceId);
    const retired = !!choice && !rows.some(row => row.access.selected);
    return {family, inHand:equipped.has(family.id), mastery, rows, retired};
  }).filter(d => d.rows.length).sort((a,b) => Number(b.inHand) - Number(a.inHand) || b.mastery - a.mastery);
}

function techniqueRow(family, {t, access}, {canEdit, damageTypes, conditions}) {
  const effects = techniqueEffectParts(t, {damageTypes, conditions});
  const price = t.resourceType && t.resourceType !== 'none' && t.resourceCost > 0
    ? `${t.resourceCost} ${({pv:'PV', pm:'PM', or:'or'})[t.resourceType]}` : '';
  const badges = [
    techniqueTradeoff(t), ...access.labels, price,
    t.allowWithAbilities === false && !access.exclusive && 'Attaque simple',
  ].filter(Boolean);
  const title = access.selected && access.available ? 'Choisie'
    : access.available ? 'Acquise' : access.eligible ? (canEdit ? '' : 'Au choix') : 'Verrouillée';
  const action = canEdit && access.exclusive && (access.eligible || access.selected)
    ? `<button type="button" class="fs-choose" data-action="pickWeaponSpecialty"
        data-family="${_esc(family.id)}" data-technique="${access.selected ? '' : _esc(t.id)}"
        aria-label="${access.selected ? 'Retirer' : 'Choisir'} la spécialité ${_esc(t.label)}">${access.selected ? 'Retirer' : 'Choisir'}</button>` : '';
  return `<div class="fs-tech${access.available ? ' ready' : ''}${access.selected ? ' chosen' : ''}">
    <details><summary>
      <span class="fs-tech-id"><b>${_esc(t.label)}</b>${badges.length ? `<small>${_esc(badges.join(' · '))}</small>` : ''}</span>
      <span class="fs-tech-state">${title}</span>
    </summary>
    <div class="fs-tech-detail">
      ${t.description ? `<p>${_esc(t.description)}</p>` : ''}
      ${access.missing.length ? `<p>Requis : ${_esc(access.missing.join(' et '))}.</p>` : ''}
      <p>${_esc(effects.join(' · '))}</p>
    </div></details>${action}</div>`;
}

export function weaponProgressHtml(disciplines, selectedId, options) {
  if (!disciplines.length) return '';
  const selected = disciplines.find(d => d.family.id === selectedId) || disciplines[0];
  const {family, rows, inHand, mastery} = selected;
  const hasSelection = rows.some(row => row.access.selected);
  const specialties = rows.filter(row => row.access.exclusive);
  const unlocked = rows.filter(row => row.access.available).length;
  const selector = disciplines.length > 1 ? `<select aria-label="Famille d’arme" data-change="combatDiscipline">
    ${disciplines.map(d => `<option value="${_esc(d.family.id)}"${d === selected ? ' selected' : ''}>${_esc(d.family.label)}${d.inHand ? ' · en main' : ''}</option>`).join('')}
  </select>` : `<span>${_esc(family.label)}${inHand ? ' · en main' : ''}</span>`;
  const canChoose = !hasSelection && specialties.some(row => row.access.eligible);
  const note = specialties.length ? `<p class="fs-tech-hint">${selected.retired
    ? 'Ton ancienne spécialité n’est plus proposée pour cette arme.'
    : 'Une spécialité par type d’arme. Son usage reste facultatif à chaque attaque.'}</p>` : '';
  const status = canChoose ? 'Une spécialité à choisir' : `${plural(unlocked, 'technique')} disponible${unlocked > 1 ? 's' : ''} sur ${rows.length}`;
  return `<section class="fs-sec fs-techniques">
    <div class="fs-h"><h3>Techniques d’arme</h3>${selector}</div>
    <div class="fs-tech-count"><span>Maîtrise <b>${mastery}/5</b></span><span>${status}</span></div>
    ${note}${rows.map(row => techniqueRow(family, row, options)).join('')}
  </section>`;
}
