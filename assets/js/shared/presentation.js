import { normalizeImageUrl } from './html.js';

export const IDENTITY_DEFAULTS = ['Âge', 'Taille', 'Yeux', 'Cheveux', 'Origine', 'Idéal', 'Lien'];

// Profil, registre et aperçu suivent le même ordre, y compris pour les anciennes
// paires [clé, valeur]. Seul l’éditeur a besoin des champs encore vides.
export function presentationIdentity(entries, { includeEmpty = false } = {}) {
  const values = new Map();
  const custom = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    const k = String((Array.isArray(entry) ? entry[0] : entry?.k || entry?.key) ?? '').trim();
    if (!k) continue;
    const v = String((Array.isArray(entry) ? entry[1] : entry?.v ?? entry?.value) ?? '');
    if (IDENTITY_DEFAULTS.includes(k)) values.set(k, v);
    else custom.push({ k, v });
  }
  const fields = IDENTITY_DEFAULTS.map(k => ({ k, v:values.get(k) || '' })).concat(custom);
  return includeEmpty ? fields : fields.filter(({ v }) => v.trim());
}

// Une seule liste pour la présentation des Joueurs et le profil de la fiche.
export const PRESENTATION_GROUPS = [
  {
    label: 'Fiche publique',
    items: [
      { id:'pp-show-lvl', label:'Niveau', key:'afficherNiveau', def:true },
      { id:'pp-show-tags', label:'Traits', key:'afficherTags', def:true },
      { id:'pp-show-citation', label:'Citation', key:'afficherCitation', def:true },
      { id:'pp-show-bio', label:'Présentation', key:'afficherBio', def:true },
      { id:'pp-show-identite', label:'Identité', key:'afficherIdentite', def:true },
      { id:'pp-show-stats', label:'Caractéristiques', key:'afficherStats', def:true },
      { id:'pp-show-equip', label:'Équipement', key:'afficherEquip', def:true },
    ],
  },
  {
    label: 'Vitaux', note: 'Visibles par le MJ uniquement',
    items: [
      { id:'pp-show-pv', label:'PV', key:'afficherPV', def:true },
      { id:'pp-show-pm', label:'PM', key:'afficherPM', def:true },
      { id:'pp-show-ca', label:'CA', key:'afficherCA', def:true },
      { id:'pp-show-or', label:'Or', key:'afficherOr', def:false },
    ],
  },
];

export function presentationFlag(character, presentation, key, fallback = true) {
  // La publication globale dépend de la présentation, pas du statut du personnage.
  const inherited = key === 'visible' ? undefined : character?.[key];
  return Boolean(presentation?.[key] ?? inherited ?? fallback);
}

// Les anciennes galeries peuvent contenir l’URL de la couverture au lieu du
// marqueur portrait. Retrouver son emplacement AVANT de remplacer l’image.
export function presentationGallerySlots(pres) {
  const slots = (Array.isArray(pres?.gallery) ? pres.gallery : [])
    .filter(p => p?.portrait ? !!pres?.imageUrl : typeof p?.url === 'string' && p.url.trim())
    .map(p => ({ ...p }));
  if (pres?.imageUrl && !slots.some(p => p.portrait)) {
    const found = slots.findIndex(p => p.url === pres.imageUrl);
    if (found < 0) slots.unshift({ portrait:true });
    else slots[found] = { portrait:true };
  }
  return slots;
}

export function presentationImageChange(pres, imageUrl) {
  if (pres?.imageUrl === imageUrl) return { imageUrl };
  const patch = { imageUrl, cardCrop:null };
  const raw = Array.isArray(pres?.gallery) ? pres.gallery : [];
  if (!raw.length || !imageUrl) return patch;
  // Renseigner une image déjà dans la galerie équivaut à choisir son étoile.
  const selected = raw.findIndex(p => !p?.portrait && p?.url === imageUrl);
  const marker = raw.findIndex(p => p?.portrait);
  if (selected !== -1) {
    patch.gallery = raw.slice();
    if (marker >= 0 && pres.imageUrl) patch.gallery[marker] = { url:pres.imageUrl };
    patch.gallery[selected] = { portrait:true };
    if (marker >= 0 && !pres.imageUrl) patch.gallery.splice(marker, 1);
  } else if (marker < 0 && pres.imageUrl && raw.some(p => p?.url === pres.imageUrl)) {
    patch.gallery = presentationGallerySlots(pres);
  }
  return patch;
}

// La carte, l’éditeur et le Profil utilisent les mêmes coordonnées relatives 3:4.
export function presentationCropStyle(item) {
  const cc = item?.cardCrop;
  return cc
    ? `position:absolute;left:${(Number(cc.offX || 0) * 100).toFixed(2)}%;top:${(Number(cc.offY || 0) * 100).toFixed(2)}%;width:${(Number(cc.imgW || 1) * 100).toFixed(2)}%;height:auto;max-width:none`
    : 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover';
}

// Le portrait est un marqueur dans la liste ordonnée de Joueurs, pas
// forcément sa première image. Une URL répétée conserve aussi sa place.
export function presentationGallery(presentation, fallback = '') {
  const img = presentation?.imageUrl || fallback;
  const raw = Array.isArray(presentation?.gallery) ? presentation.gallery : [];
  const portrait = img ? { url:img, isPortrait:true } : null;
  const gallery = raw.map(photo => photo?.portrait ? portrait : photo)
    .filter(photo => typeof photo?.url === 'string' && photo.url.trim());
  // Anciennes présentations sans marqueur : conserver l’ordre des photos
  // déjà triées et ne pas ajouter de doublon.
  if (portrait && !raw.some(photo => photo?.portrait)) {
    const index = gallery.findIndex(photo => photo.url === img);
    if (index >= 0) gallery[index] = { ...gallery[index], isPortrait:true };
    else gallery.unshift(portrait);
  }
  return gallery;
}

export function presentationImageUrl(value) {
  const url = normalizeImageUrl(value.trim());
  if (/^(?:\.\/)?(?:images|assets)\//i.test(url)) return url;
  try {
    const parsed = new URL(url);
    if (['https:', 'http:'].includes(parsed.protocol) && !parsed.username && !parsed.password) return parsed.href;
  } catch { /* Un lien incomplet ou non valide est signalé dans le formulaire. */ }
  return '';
}
