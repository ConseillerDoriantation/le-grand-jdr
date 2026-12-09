// Slug commun aux formulaires du module Carte.
// Le préfixe fallback sert uniquement quand le nom ne produit aucun caractère valide.
import { slugify } from '../../../shared/html.js';
export function slug(name, fallbackPrefix = 'item') {
  return slugify(String(name)) || `${fallbackPrefix}-${Date.now()}`;
}
