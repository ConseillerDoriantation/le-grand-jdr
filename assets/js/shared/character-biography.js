import { bioPageFor, profileBioHtmlFor } from './character-pages.js';
import { freePageToReadableTextHtml, hasFreePage } from './free-page.js';
import { _nl2br } from './html.js';

/** Une biographie partagée entre la fiche du personnage et sa présentation. */
export function characterBiographyHtml(character, presentation) {
  const saved = profileBioHtmlFor(character?.id);
  if (typeof saved === 'string') return saved; // Une bio effacée ne revient pas via un ancien champ.
  if (typeof presentation?.bioHtml === 'string') return presentation.bioHtml;
  const deck = bioPageFor(character) || presentation?.bioPage;
  if (hasFreePage(deck)) return freePageToReadableTextHtml(deck);
  return presentation?.content || character?.bio || _nl2br(presentation?.bio?.trim() || '');
}
