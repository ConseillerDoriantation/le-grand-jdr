import { getDocDataSilent } from '../data/firestore.js';
import { _esc } from './html.js';
import { getInventoryReadableDocument } from './inventory-utils.js';
import { openModal, pushModal } from './modal.js';
import { richTextContentHtml } from './rich-text.js';

// Aucun contenu long dans les listes : on ne résout que le document ouvert.
// `shopContent/{itemId}` n'existe que si l'article porte `hasReadableContent` :
// sans ce drapeau et avec un texte déjà dans l'objet ou le catalogue, la
// lecture serait facturée pour rien. Repli : l'objet dit avoir un texte que le
// catalogue ne fournit pas (article retiré, ou drapeau et contenu écrits en
// deux temps par la boutique) → on lit quand même.
export async function loadItemDocument(item, catalogItem) {
  const metadata = getInventoryReadableDocument(item, catalogItem);
  if (!metadata) return null;
  const hasStoredContent = catalogItem?.hasReadableContent === true || (item.hasReadableContent === true && !metadata.html);
  const stored = item.itemId && hasStoredContent ? await getDocDataSilent('shopContent', item.itemId) : null;
  const html = String(stored?.html || '').trim();
  return html ? { title: String(stored?.title || metadata.title), html } : metadata.html ? metadata : null;
}

export function openItemDocumentReader({ item, content, context, returnLabel, stacked = false, compact = false }) {
  const name = item.nom || 'Objet';
  const title = compact ? content.title : `📖 ${content.title}`;
  const body = `<article class="inv-reader${compact ? ' inv-reader-compact' : ''}">
    ${compact ? '' : `<header class="inv-reader-head">
      <span class="inv-reader-kicker">${_esc(context)}</span>
      <h2>${_esc(content.title)}</h2>
      <p>${_esc(name)}</p>
    </header>`}
    ${richTextContentHtml({ html: content.html, className: 'inv-reader-content' })}
    <footer class="inv-reader-footer">
      <button type="button" class="btn btn-primary" data-action="close-modal">${_esc(returnLabel)}</button>
    </footer>
  </article>`;
  const opts = compact ? { subtitle: context } : { subtitle: name, accent: '#9d6fff' };
  if (stacked) pushModal(title, body, null, opts);
  else openModal(title, body, opts);
}
