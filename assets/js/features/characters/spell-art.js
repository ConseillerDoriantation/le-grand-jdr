// Illustration facultative de la fiche. Le lien fait partie du sort, pas
// de la recette : pas de copie d’image dans le document du personnage.
import { _esc, normalizeImageUrl } from '../../shared/html.js';

export function spellArtUrl(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw || raw.length > 2048 || /[\u0000-\u001f\\]/.test(raw)) return '';
  if (/^(?:\.{0,2}\/(?!\/)|assets\/|images\/)/i.test(raw)) return normalizeImageUrl(raw);
  if (!/^https?:\/\//i.test(raw)) return '';
  try {
    const url = new URL(raw);
    if (!url.hostname || url.username || url.password) return '';
    return normalizeImageUrl(raw);
  } catch { return ''; }
}

// Une icône ou le portrait d'une invocation ne sont pas des illustrations du sort.
export function spellArt(s) {
  return spellArtUrl(s?.imageUrl) || spellArtUrl(s?.image);
}

export function spellArtField(s) {
  const src = spellArt(s);
  return `<details class="spell-art-field">
    <summary>Illustration du sort <span>${src ? 'Modifier' : 'Facultatif'}</span></summary>
    <div>
      <input id="s-art-url" type="text" inputmode="url" autocomplete="off" spellcheck="false"
        aria-label="Lien de l’illustration du sort" aria-describedby="s-art-help" maxlength="2048"
        placeholder="Lien de l’image ou lien GitHub" value="${_esc(src)}">
      <button type="button" aria-label="Retirer l’illustration" title="Retirer l’illustration"${src ? '' : ' hidden'}>×</button>
    </div>
    <small id="s-art-help" role="status"></small>
  </details>`;
}

export function bindSpellArtField() {
  const input = document.getElementById('s-art-url');
  if (!input) return;
  const box = input.closest('details');
  const clear = box.querySelector('button');
  const status = box.querySelector('small');
  const prompt = box.querySelector('summary span');
  function preview() {
    box.querySelector('img')?.remove();
    const src = spellArtUrl(input.value);
    status.textContent = '';
    if (!src) {
      if (input.value.trim()) status.textContent = 'Lien invalide. Colle une adresse d’image ou un lien GitHub.';
      return;
    }
    const img = new Image();
    img.alt = 'Aperçu de l’illustration';
    img.referrerPolicy = 'no-referrer';
    img.hidden = true;
    img.onload = () => { img.hidden = false; };
    img.onerror = () => {
      if (!img.isConnected) return;
      img.remove();
      status.textContent = 'Aperçu indisponible. Vérifie que le lien donne accès à l’image.';
    };
    box.append(img);
    img.src = src;
  }
  input.oninput = () => {
    clear.hidden = !input.value.trim();
    prompt.textContent = clear.hidden ? 'Facultatif' : 'Modifier';
    status.textContent = '';
    box.querySelector('img')?.remove();
  };
  input.onchange = preview;
  input.onkeydown = e => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); input.blur(); }
  };
  box.ontoggle = () => { if (box.open && !box.querySelector('img')) preview(); };
  clear.onclick = () => {
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles:true }));
    input.focus({ preventScroll:true });
  };
}

export function readSpellArt() {
  const imageUrl = spellArtUrl(document.getElementById('s-art-url')?.value);
  return imageUrl ? { imageUrl } : {};
}
