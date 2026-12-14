// Profil : consultation du récit partagé avec Joueurs. Les modifications
// des repères sont locales jusqu'à validation ; la biographie garde son
// propre document et son verrou d'édition.
import { charSession, charTabGuard } from '../../shared/char-session.js';
import { STATE } from '../../core/state.js';
import { getCurrentAdventureId, updateInCol } from '../../data/firestore.js';
import { _esc, loadingHtml } from '../../shared/html.js';
import { showNotif } from '../../shared/notifications.js';
import { getCharacterById } from '../../shared/character-state.js';
import { characterOriginalPhotoFor } from '../../shared/character-media.js';
import { characterPortraitSrc } from '../../shared/portraits.js';
import { openImageLightbox } from '../../shared/image-lightbox.js';
import { PRESENTATION_GROUPS, presentationFlag, presentationGallery, presentationImageUrl } from '../../shared/presentation.js';
import { CLOUDINARY_ENABLED } from '../../shared/upload-cloudinary.js';
import { richTextContentHtml } from '../../shared/rich-text.js';
import { quillEditorHtml, bindQuillEditors, getQuillHtml, markQuillSaved } from '../../shared/rich-text-quill.js';
import { renderCharProfil, getProfilCacheRef as _profilCache, applyProfilImageUrl } from './tabs.js';
import { ensureCharacterPage, saveCharacterProfileBio, onCharacterPagesChange } from '../../shared/character-pages.js';

const PROFILE_BIO_EDITOR_ID = 'profil-bio-rt';
const TAG_LIMIT = 8;
const SUGGESTIONS = [
  'Bienveillant', 'Vengeur', 'Courageux', 'Méfiant', 'Loyal', 'Obsessionnel',
  'Impulsif', 'Protecteur', 'Solitaire', 'Curieux', 'Ambitieux', 'Charismatique',
  'Prudent', 'Rusé', 'Empathique', 'Froid', 'Fervent', 'Téméraire',
];
const glyphs = {
  prev:'M15 5l-7 7 7 7', next:'M9 5l7 7-7 7',
  radar:'M12 2l9 5v10l-9 5-9-5V7zM12 7l4 4-2 6-7-3z',
  edit:'M15 5l4 4M4 20l5-1L21 7a2.8 2.8 0 0 0-4-4L5 15z',
  eye:'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  external:'M14 4h6v6m0-6L10 14m0-9H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5',
  expand:'M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5',
  plus:'M12 5v14M5 12h14', close:'M6 6l12 12M6 18 18 6',
  photo:'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM3 17l6-6 4 4 3-3 5 5M16 8h.1',
};
const icon = name => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${glyphs[name]}"/></svg>`;
const tagList = c => (Array.isArray(c.tags) ? c.tags : (_profilCache[c.id]?.tags || [])).filter(t => typeof t === 'string' && t.trim());
const current = id => charSession.getCurrentCharTab() === 'profil' && charSession.getCurrentChar()?.id === id;
const editable = id => current(id) && charSession.getCanEditChar();
const rerender = id => {
  if (current(id)) charSession.renderTab('profil', charSession.getCurrentChar(), charSession.getCanEditChar());
};

let _csV3EditingBio = null;
let _pendingBio = null;
let _draft = null;
let _scope = '';
// null : suivre la couverture de Joueurs, sans changer l’ordre de la galerie.
let _artIndex = null;
const _pausedProfiles = new Map();
let _profileSession;

let _bioReactivityBound = false;
function _ensureBioReactivity() {
  if (_bioReactivityBound) return;
  _bioReactivityBound = true;
  onCharacterPagesChange(changedId => {
    const id = charSession.getCurrentChar()?.id;
    if (!id || (changedId && changedId !== id) || _csV3EditingBio || _draft || document.activeElement?.closest?.('.pf-picture-form')) return;
    rerender(id);
  });
}

export function profileRadarHtml(c) {
  const statValue = key => (Number(c.stats?.[key]) || 8) + (Number(c.statsBonus?.[key]) || 0);
  const STATS_K = [
    { k: 'FOR', v: statValue('force') },
    { k: 'DEX', v: statValue('dexterite') },
    { k: 'INT', v: statValue('intelligence') },
    { k: 'CON', v: statValue('constitution') },
    { k: 'SAG', v: statValue('sagesse') },
    { k: 'CHA', v: statValue('charisme') },
  ];
  const cx = 120, cy = 120, R = 80, maxStat = Math.max(22, ...STATS_K.map(stat => stat.v)), n = STATS_K.length;
  const angle = (i) => -Math.PI / 2 + (i * 2 * Math.PI / n);
  const point = (i, v) => {
    const r = (Math.max(0, Math.min(maxStat, v)) / maxStat) * R;
    const a = angle(i);
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
  };
  const rings = [1, .75, .5, .25].map(k => {
    const pts = STATS_K.map((_, i) => {
      const a = angle(i);
      return [cx + Math.cos(a) * R * k, cy + Math.sin(a) * R * k];
    });
    return `<polygon class="radar-grid" points="${pts.map(p => p.join(',')).join(' ')}"/>`;
  }).join('');
  const axes = STATS_K.map((_, i) => {
    const a = angle(i);
    return `<line class="radar-axis" x1="${cx}" y1="${cy}" x2="${cx + Math.cos(a) * R}" y2="${cy + Math.sin(a) * R}"/>`;
  }).join('');
  const poly = STATS_K.map((s, i) => point(i, s.v).join(',')).join(' ');
  const pts = STATS_K.map((s, i) => {
    const [x, y] = point(i, s.v);
    return `<circle class="radar-pt" cx="${x}" cy="${y}" r="2.5"/>`;
  }).join('');
  const lbls = STATS_K.map((s, i) => {
    const a = angle(i);
    const lx = cx + Math.cos(a) * (R + 14);
    const ly = cy + Math.sin(a) * (R + 14);
    return `<text class="radar-lbl" x="${lx}" y="${ly}" text-anchor="middle" dy="3">${s.k}</text>
            <text class="radar-val" x="${lx}" y="${ly + 10}" text-anchor="middle" dy="3">${s.v}</text>`;
  }).join('');
  return `<div class="radar-wrap"><svg class="radar-svg" role="img" aria-label="${STATS_K.map(s => s.k + ' ' + s.v).join(', ')}" viewBox="0 0 240 240">
    ${rings}${axes}<polygon class="radar-poly" points="${poly}"/>${pts}${lbls}
  </svg></div>`;
}

// Champs d'identité par défaut (insérés si absents de c.identity)
const IDENTITY_DEFAULTS = ['Âge', 'Taille', 'Yeux', 'Cheveux', 'Origine', 'Idéal', 'Lien'];

// Normalise un tableau d'identité depuis le schéma legacy [[k,v]] OU le nouveau
// schéma [{k,v}]. Firestore n'accepte PAS les arrays d'arrays — on migre.
function _normalizeIdentity(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.map(x => {
    if (Array.isArray(x) && x[0]) return { k: String(x[0]), v: String(x[1] ?? '') };
    if (x && typeof x === 'object' && (x.k || x.key)) return { k: String(x.k || x.key), v: String(x.v ?? x.value ?? '') };
    return null;
  }).filter(Boolean);
}

function _mergeIdentityDefaults(arr) {
  // Renvoie [{k,v}] avec les 7 défauts toujours présents + les éventuels customs.
  const current = _normalizeIdentity(arr);
  const byKey = new Map(current.map(e => [e.k, e.v]));
  const out = [];
  IDENTITY_DEFAULTS.forEach(k => out.push({ k, v: byKey.get(k) || '' }));
  current.forEach(e => {
    if (!IDENTITY_DEFAULTS.includes(e.k)) out.push(e);
  });
  return out;
}

// Le convertisseur des anciennes diapos reste chargé seulement sur Profil.
let _biography = null;
let _biographyLoading = null;
function _loadBiography() {
  _biographyLoading ||= import('../../shared/character-biography.js').then(
    m => (_biography = m),
    err => { _biographyLoading = null; throw err; },
  );
  return _biographyLoading;
}

function _profileArt(c, pres, canEdit) {
  const gallery = presentationGallery(pres, c.photo || characterPortraitSrc(c) || c.photoOriginal);
  const admin = STATE.isAdmin && canEdit && !_draft && _csV3EditingBio !== c.id;
  if (!admin && !gallery.length) return '';
  const fallback = photo => !!(photo?.isPortrait && !pres?.imageUrl && c.photo && !c.photoOriginal);
  const image = photo => photo?.isPortrait && !pres?.imageUrl && c.photoOriginal ? c.photoOriginal : photo.url;
  const isPortrait = photo => !!photo?.isPortrait;
  const index = _artIndex != null && gallery[_artIndex] ? _artIndex : Math.max(0, gallery.findIndex(isPortrait));
  const selected = gallery[index];
  const count = gallery.length;
  return `<figure class="pf-visual">
    ${selected ? `<button type="button" class="pf-art" data-action="profileZoom" data-id="${_esc(c.id)}" data-portrait="${fallback(selected)}" aria-label="Agrandir l’image">
      <img src="${_esc(image(selected))}" alt="${_esc(c.nom)}" decoding="async">${icon('expand')}
    </button>` : `<div class="pf-no-art">${icon('photo')}Aucune illustration</div>`}
    ${count > 1 ? `<figcaption class="pf-nav">
      <span aria-live="polite"><b data-art-index>${index + 1} / ${count}</b><span data-art-type>${isPortrait(selected) ? 'Portrait' : 'Illustration'}</span></span>
      <button type="button" class="pf-btn" data-action="profileStepArt" data-step="-1" aria-label="Image précédente">${icon('prev')}</button>
      <button type="button" class="pf-btn" data-action="profileStepArt" data-step="1" aria-label="Image suivante">${icon('next')}</button>
    </figcaption>
    <div class="pf-gallery" role="group" aria-label="Galerie">${gallery.map((photo,i) =>
      `<button type="button" data-action="profileGallery" data-portrait="${fallback(photo)}" data-index="${i}"
        data-type="${isPortrait(photo) ? 'Portrait' : 'Illustration'}" aria-pressed="${i === index}"
        aria-label="${isPortrait(photo) ? 'Portrait' : 'Image'} ${i + 1} sur ${count}">
        <img src="${_esc(image(photo))}" alt="" loading="lazy"><span class="theme-night">${i + 1}</span>
      </button>`).join('')}</div>` : ''}
    ${admin ? `<details class="pf-art-tools">
      <summary>${icon('photo')}${pres?.imageUrl ? 'Changer l’illustration' : 'Ajouter une illustration'}</summary>
      <div class="pf-picture-form">
        <label>Lien de l’image<input type="url" autocomplete="off" placeholder="https://…" data-input="profilePreview" data-enter-click=".pf-picture-form [data-action=profileApplyImage]"></label>
        <p data-preview-message role="status">Pour la galerie Joueurs. Le portrait de jeu ne change pas.</p>
        <img hidden class="pf-preview" alt="Aperçu de la nouvelle illustration">
        <div class="pf-actions">
          <button type="button" class="pf-btn primary" data-action="profileApplyImage" data-id="${_esc(c.id)}" disabled>Appliquer</button>
          ${CLOUDINARY_ENABLED ? `<button type="button" class="pf-btn" data-action="openProfilImageUpload" data-id="${_esc(c.id)}">Fichier…</button>` : ''}
          ${pres?.imageUrl ? `<button type="button" class="pf-btn danger" data-action="removeProfilImage" data-id="${_esc(c.id)}">Retirer</button>` : ''}
        </div>
      </div>
    </details>` : ''}
  </figure>`;
}

function _visibility(c, pres) {
  return `<details class="pf-sharing">
    <summary>${icon('eye')}Visibilité dans Joueurs</summary>
    <div class="pf-sharing-body">
      ${pres?.visible === false ? '<p>Cette présentation est masquée dans la galerie.</p>' : ''}
      ${PRESENTATION_GROUPS.map(group => `<fieldset><legend>${_esc(group.label)}</legend>
        ${group.note ? `<small>${_esc(group.note)}</small>` : ''}
        <div>${group.items.map(({ key, label, def }) => `<label>
          <input type="checkbox" ${presentationFlag(c, pres, key, def) ? 'checked' : ''}
            data-change="_csV3SaveVisibility" data-id="${_esc(c.id)}" data-key="${key}">${_esc(label)}
        </label>`).join('')}</div>
      </fieldset>`).join('')}
      ${STATE.isAdmin ? `<label class="pf-lock">
        <input type="checkbox" ${c.bioLocked ? '' : 'checked'} data-change="csV3ToggleBioLock" data-id="${_esc(c.id)}">
        Le joueur peut modifier sa biographie
      </label>` : ''}
    </div>
  </details>`;
}

function _story(c, pres) {
  const content = _biography.characterBiographyHtml(c, pres);
  const allowed = _bioEditable(c);
  if (_csV3EditingBio === c.id && allowed) {
    return `<section class="pf-story profil-bio-edit">
      <div class="pf-heading"><h3>Biographie</h3>
        <div class="pf-actions">
          <button type="button" class="pf-btn" data-action="csV3CancelBio" data-id="${_esc(c.id)}">Annuler</button>
          <button type="button" class="pf-btn primary" data-action="csV3SaveBioRt" data-id="${_esc(c.id)}">Enregistrer</button>
        </div>
      </div>
      ${quillEditorHtml({ id:PROFILE_BIO_EDITOR_ID, html:_pendingBio ?? content, minHeight:280, placeholder:'Décris ton personnage…' })}
    </section>`;
  }
  return `<article class="pf-story">
    <div class="pf-heading"><h3>Biographie</h3>
      ${allowed ? `<button type="button" class="pf-btn" data-action="csV3EnterBioEdit" data-id="${_esc(c.id)}" aria-label="Modifier la biographie">${icon('edit')}${content ? 'Modifier' : 'Écrire'}</button>` : ''}
    </div>
    ${content ? richTextContentHtml({html:content, className:'pf-prose'}) : `<p class="pf-muted">${allowed ? 'Pas encore de biographie. Commence par un souvenir, un lieu ou une rencontre.' : 'Aucune biographie renseignée.'}</p>`}
    ${c.bioLocked && !STATE.isAdmin && charSession.getCanEditChar() ? '<p class="pf-muted">Seul le MJ peut modifier cette biographie.</p>' : ''}
  </article>`;
}

function _facts(c, canEdit) {
  const tags = tagList(c);
  const facts = _mergeIdentityDefaults(c.identity).filter(e => e.v.trim());
  return `<section class="pf-facts">
    <div class="pf-heading"><h3>Identité</h3>
      ${canEdit ? `<button type="button" class="pf-btn" data-action="profileEdit" data-id="${_esc(c.id)}" aria-label="Modifier l’identité, les traits et la citation">${icon('edit')}Modifier</button>` : ''}
    </div>
    ${c.quote ? `<blockquote class="pf-quote">« ${_esc(c.quote)} »</blockquote>` : ''}
    ${tags.length ? `<ul class="pf-tags" aria-label="Traits de caractère">${tags.map(t => `<li>${_esc(t)}</li>`).join('')}</ul>` : ''}
    ${facts.length ? `<dl>${facts.map(f => `<div><dt>${_esc(f.k)}</dt><dd>${_esc(f.v)}</dd></div>`).join('')}</dl>`
      : tags.length || c.quote ? '' : `<p class="pf-muted">${canEdit ? 'Âge, origine, traits et citation à renseigner.' : 'Identité non renseignée.'}</p>`}
  </section>`;
}

function _factField(f, i) {
  const remove = !IDENTITY_DEFAULTS.includes(f.k) || f.custom;
  const name = remove ? `<input data-fact="k" value="${_esc(f.k)}" aria-label="Nom du champ ${i + 1}" placeholder="Nom du champ">` : `<label for="pf-fact-${i}">${_esc(f.k)}</label>`;
  return `<div class="pf-field" data-fact-index="${i}">${name}
    <input id="pf-fact-${i}" data-fact="v" value="${_esc(f.v)}" ${remove ? 'aria-label="Valeur du champ ' + (i + 1) + '"' : ''} placeholder="Non renseigné">
    ${remove ? `<button type="button" class="pf-btn danger" data-action="profileRemoveFact" aria-label="Supprimer le champ ${_esc(f.k || i + 1)}">${icon('close')}</button>` : ''}
  </div>`;
}

function _selectedTags(tags) {
  return tags.map((tag,i) => `<li>${_esc(tag)}<button type="button" data-action="profileRemoveTag" data-index="${i}" aria-label="Retirer ${_esc(tag)}">${icon('close')}</button></li>`).join('');
}

function _profileEdit(c, draft) {
  return `<section class="pf-edit" data-id="${_esc(c.id)}">
    <div class="pf-heading"><h3>Modifier le profil</h3>
      <div class="pf-actions">
        <button type="button" class="pf-btn" data-action="profileCancel">Annuler</button>
        <button type="button" class="pf-btn primary" data-action="profileSave">Enregistrer</button>
      </div>
    </div>
    <div class="pf-edit-columns">
      <section><h4>Identité</h4>
        <div class="pf-fields">${draft.identity.map(_factField).join('')}</div>
        <button type="button" class="pf-btn add" data-action="profileAddFact">${icon('plus')}Champ personnalisé</button>
      </section>
      <section>
        <label class="pf-caption" for="pf-quote">Citation</label>
        <textarea id="pf-quote" rows="3" placeholder="Une phrase qui lui ressemble…">${_esc(draft.quote)}</textarea>
        <h4>Traits de caractère <small data-tag-count>${draft.tags.length} / ${TAG_LIMIT}</small></h4>
        <ul class="pf-tags">${_selectedTags(draft.tags)}</ul>
        <div class="pf-tag-form">
          <input type="text" aria-label="Trait personnalisé" placeholder="Ajouter un trait" maxlength="24" data-enter-click=".pf-tag-form button" data-esc="clear-blur">
          <button type="button" class="pf-btn" data-action="profileAddTag">Ajouter</button>
        </div>
        <div class="pf-suggest">${SUGGESTIONS.map(s => `<button type="button" data-action="profileAddTag" data-tag="${_esc(s)}">${_esc(s)}</button>`).join('')}</div>
      </section>
    </div>
  </section>`;
}

export function renderCharProfilV3(c, canEdit) {
  _ensureBioReactivity();
  const session = getCurrentAdventureId() + ':' + STATE.user?.uid;
  const scope = session + ':' + c.id;
  if (_profileSession !== session) {
    _pausedProfiles.clear();
    _profileSession = session;
  } else if (_scope && _scope !== scope && (_draft || _pendingBio !== null)) {
    _pausedProfiles.set(_scope, { draft:_draft, bio:_pendingBio });
  }
  if (_scope !== scope || !canEdit) {
    const paused = canEdit && _pausedProfiles.get(scope);
    _pausedProfiles.delete(scope);
    _artIndex = null;
    _draft = paused?.draft && !paused.draft.saved ? paused.draft : null;
    _pendingBio = paused?.bio ?? null;
    _csV3EditingBio = _pendingBio !== null ? c.id : null;
    _scope = scope;
  }
  renderCharProfil(c, canEdit);
  const bioState = ensureCharacterPage(c.id);
  if (!_biography) {
    const still = charTabGuard('profil');
    _loadBiography().then(() => { if (still()) rerender(c.id); }, () => {
      if (still()) showNotif('Impossible de charger la biographie. Recharge la page.', 'error');
    });
  }
  if (bioState === 'error') {
    return `<div class="pf-page"><p>Impossible de charger cette biographie.</p>
      <button type="button" class="pf-btn" data-action="profileRetryBio" data-id="${_esc(c.id)}">Réessayer</button></div>`;
  }
  if (!_biography || bioState !== 'ready' || !(c.id in _profilCache)) return loadingHtml('Chargement du profil…', { compact:true });
  const pres = _profilCache[c.id];
  const art = _profileArt(c, pres, canEdit);
  if (_draft || (_csV3EditingBio === c.id && _bioEditable(c))) {
    return `<div class="pf-page">
      <div class="pf-work${art ? ' with-art' : ''}">${art}${_draft ? _profileEdit(c, _draft) : _story(c, pres)}</div>
    </div>`;
  }
  return `<div class="pf-page">
    <div class="pf-layout${art ? '' : ' no-art'}">
      <aside class="pf-aside">
        ${art}
        ${canEdit ? _visibility(c, pres) : ''}
        <details class="pf-radar"><summary>${icon('radar')}Caractéristiques</summary>${profileRadarHtml(c)}</details>
      </aside>
      <div class="pf-reading">
        ${_facts(c, canEdit)}
        ${_story(c, pres)}
      </div>
    </div>
  </div>`;
}

function _readDraft(root) {
  if (!_draft || !root) return;
  _draft.quote = root.querySelector('#pf-quote').value;
  _draft.identity = [...root.querySelectorAll('.pf-field')].map(field => {
    const name = field.querySelector('[data-fact=k]');
    return { k:name ? name.value : field.querySelector('label').textContent, v:field.querySelector('[data-fact=v]').value, custom:!!name };
  });
}

function _syncTags(edit, focus = false) {
  if (!_draft || !edit) return;
  const tags = _draft.tags, full = tags.length >= TAG_LIMIT;
  edit.querySelector('.pf-tags').innerHTML = _selectedTags(tags);
  edit.querySelector('[data-tag-count]').textContent = tags.length + ' / ' + TAG_LIMIT;
  edit.querySelectorAll('.pf-tag-form input, .pf-tag-form button, .pf-suggest button').forEach(el => {
    el.disabled = full || tags.some(t => t.toLowerCase() === el.dataset.tag?.toLowerCase());
  });
  const input = edit.querySelector('.pf-tag-form input');
  if (focus && !full) input.focus({ preventScroll:true });
}

function _addTag(btn) {
  const edit = btn.closest('.pf-edit');
  if (!_draft || !edit || _draft.tags.length >= TAG_LIMIT) return;
  const input = edit.querySelector('.pf-tag-form input');
  const tag = btn.dataset.tag || input.value.trim();
  if (!tag) { input.focus(); return; }
  if (_draft.tags.some(t => t.toLowerCase() === tag.toLowerCase())) {
    showNotif('Ce trait est déjà présent.', 'info'); return;
  }
  _draft.tags.push(tag);
  if (!btn.dataset.tag) input.value = '';
  _syncTags(edit, !btn.dataset.tag);
}

async function _saveProfile(btn) {
  const edit = btn.closest('.pf-edit'), id = edit?.dataset.id;
  if (!_draft || !editable(id) || _draft.saving) return;
  const c = charSession.getCurrentChar();
  _readDraft(edit);
  if (edit.querySelector('.pf-tag-form input').value.trim() && _draft.tags.length < TAG_LIMIT) _addTag(edit.querySelector('.pf-tag-form button'));
  const keys = new Set(), identity = [];
  for (const [i, field] of _draft.identity.entries()) {
    const k = field.k.trim(), v = field.v.trim();
    if (!k && !v) continue;
    if (!k || keys.has(k.toLowerCase())) {
      showNotif(k ? 'Ce nom de champ est déjà utilisé.' : 'Donne un nom au champ personnalisé.', 'error');
      edit.querySelectorAll('.pf-field')[i].querySelector('input').focus(); return;
    }
    keys.add(k.toLowerCase());
    if (v || field.custom) identity.push({ k, v });
  }
  const patch = {};
  if (_draft.quote.trim() !== (c.quote || '')) patch.quote = _draft.quote.trim();
  if (JSON.stringify(identity) !== JSON.stringify(_draft.initialIdentity)) patch.identity = identity;
  if (JSON.stringify(_draft.tags) !== JSON.stringify(tagList(c))) patch.tags = _draft.tags.slice();
  if (!Object.keys(patch).length) { _draft = null; rerender(id); return; }
  const draft = _draft;
  draft.saving = true; edit.inert = true;
  try {
    await updateInCol('characters', id, patch);
    draft.saved = true;
    if (_draft !== draft) return;
    Object.assign(c, patch);
    if (current(id)) Object.assign(charSession.getCurrentChar(), patch);
    _draft = null;
    rerender(id); showNotif('Profil enregistré.', 'success');
  } catch (error) {
    console.warn('[profil] enregistrement', error);
    showNotif('Enregistrement impossible. Les modifications restent dans le formulaire.', 'error');
  } finally { draft.saving = false; edit.inert = false; }
}

function _previewImage(input) {
  const panel = input.closest('.pf-picture-form');
  const preview = panel.querySelector('.pf-preview');
  const button = panel.querySelector('[data-action=profileApplyImage]');
  const message = panel.querySelector('[data-preview-message]');
  const url = presentationImageUrl(input.value);
  clearTimeout(input._profileTimer);
  button.disabled = true; preview.hidden = true;
  preview.onload = preview.onerror = null;
  preview.removeAttribute('src');
  message.textContent = !input.value.trim() ? 'Pour la galerie Joueurs. Le portrait de jeu ne change pas.'
    : !url ? 'Utilise un lien vers une image.' : 'Vérification de l’image…';
  if (!url) return;
  input._profileTimer = setTimeout(() => {
    if (!input.isConnected) return;
    preview.onload = () => {
      preview.hidden = false;
      button.disabled = false;
      message.textContent = 'Aperçu de la nouvelle illustration';
    };
    preview.onerror = () => { message.textContent = 'Image inaccessible. Vérifie le lien.'; };
    preview.src = url;
  }, 360);
}

async function _applyPreview(btn) {
  const panel = btn.closest('.pf-picture-form');
  const src = panel.querySelector('.pf-preview').getAttribute('src');
  if (btn.disabled || !src || !STATE.isAdmin || !editable(btn.dataset.id)) return;
  panel.inert = true;
  const oldIndex = _artIndex;
  _artIndex = null;
  try { await applyProfilImageUrl(btn.dataset.id, src); }
  catch (error) {
    _artIndex = oldIndex;
    console.warn('[profil] remplacement de l’illustration', error);
    showNotif('Impossible de remplacer l’illustration.', 'error');
  } finally { panel.inert = false; }
}

function _selectArt(btn) {
  if (!btn) return;
  const fig = btn.closest('.pf-visual');
  const main = fig.querySelector('.pf-art');
  const buttons = fig.querySelectorAll('.pf-gallery button');
  _artIndex = Number(btn.dataset.index);
  main.querySelector('img').src = btn.querySelector('img').src;
  main.dataset.portrait = btn.dataset.portrait;
  fig.querySelector('[data-art-index]').textContent = `${_artIndex + 1} / ${buttons.length}`;
  fig.querySelector('[data-art-type]').textContent = btn.dataset.type;
  buttons.forEach(el => el.setAttribute('aria-pressed',String(el === btn)));
}

function _stepArt(btn, offset) {
  const buttons = btn.closest('.pf-visual').querySelectorAll('.pf-gallery button');
  if (buttons.length < 2) return;
  const currentIndex = Array.from(buttons).findIndex(b => b.getAttribute('aria-pressed') === 'true');
  const next = buttons[(currentIndex + offset + buttons.length) % buttons.length];
  _selectArt(next);
  if (btn.matches('[data-action=profileGallery]')) next.focus({ preventScroll:true });
}

async function _zoomArt(btn) {
  const img = btn.querySelector('img');
  const src = btn.dataset.portrait === 'true'
    ? await characterOriginalPhotoFor(charSession.getCurrentChar())
    : img.src;
  if (btn.isConnected) openImageLightbox({ src:src || img.src, alt:img.alt });
}

export const profileActions = {
  profileEdit(btn) {
    const id = btn.dataset.id;
    if (!editable(id)) return;
    const c = charSession.getCurrentChar();
    const identity = _mergeIdentityDefaults(c.identity);
    _draft = {
      id, identity, quote:c.quote || '', tags:tagList(c),
      initialIdentity:identity.filter(f => f.v || !IDENTITY_DEFAULTS.includes(f.k)),
    };
    rerender(id);
    document.querySelector('.pf-edit .pf-field input')?.focus({ preventScroll:true });
  },
  profileAddFact(btn) {
    const panel = btn.closest('.pf-edit');
    const rows = panel.querySelector('.pf-fields');
    rows.insertAdjacentHTML('beforeend',_factField({ k:'', v:'' }, rows.childElementCount));
    rows.lastElementChild.querySelector('input').focus();
    _readDraft(panel);
  },
  profileRemoveFact(btn) {
    const panel = btn.closest('.pf-edit');
    btn.closest('.pf-field')?.remove();
    _readDraft(panel);
  },
  profileAddTag:_addTag,
  profileRemoveTag(btn) {
    if (!_draft) return;
    _draft.tags.splice(Number(btn.dataset.index), 1);
    _syncTags(btn.closest('.pf-edit'));
  },
  profileCancel() { if (_draft) { const id = _draft.id; _draft = null; rerender(id); } },
  profileRetryBio(btn) {
    if (!current(btn.dataset.id)) return;
    ensureCharacterPage(btn.dataset.id, true);
    rerender(btn.dataset.id);
  },
  profileSave:_saveProfile,
  profileApplyImage:_applyPreview,
  profileZoom:_zoomArt,
  profileGallery:_selectArt,
  profileStepArt:btn => _stepArt(btn,Number(btn.dataset.step)),
  profilePreview:_previewImage,
  csV3EnterBioEdit:btn => _csV3EnterBioEdit(btn.dataset.id),
  csV3CancelBio:btn => _csV3CancelBio(btn.dataset.id),
  csV3SaveBioRt:btn => _csV3SaveBioRt(btn.dataset.id, btn),
  csV3ToggleBioLock:el => _setVisibility(el, 'bioLocked', !el.checked),
  _csV3SaveVisibility:el => _setVisibility(el, el.dataset.key, el.checked),
};

async function _setVisibility(el, key, value) {
  const id = el.dataset.id, lock = key === 'bioLocked';
  if (!editable(id) || (lock ? !STATE.isAdmin : !PRESENTATION_GROUPS.some(group => group.items.some(item => item.key === key)))) return;
  const pres = !lock && _profilCache[id];
  const c = charSession.getCurrentChar();
  const scope = _scope;
  el.disabled = true;
  try {
    if (pres?.id) {
      await updateInCol('players', pres.id, { [key]:value });
      if (_profilCache[id]?.id === pres.id && scope === _scope) _profilCache[id][key] = value;
    } else {
      await updateInCol('characters', id, { [key]:value });
      c[key] = value;
      if (current(id) && scope === _scope) charSession.getCurrentChar()[key] = value;
    }
  } catch (error) {
    el.checked = !el.checked;
    console.warn('[profil] visibilité', error);
    showNotif('Impossible de mettre à jour ce réglage.', 'error');
  } finally { el.disabled = false; }
}

function _bioEditable(c) {
  if (STATE.isAdmin) return true;
  return (charSession.getCanEditChar?.() ?? false) && c?.bioLocked !== true;
}

// Édition bio avec l'éditeur rich-text — mode "édition" toggle
function _csV3EnterBioEdit(charId) {
  const c = getCharacterById(charId); if (!c) return;
  if (!_bioEditable(c)) return showNotif('La modification de la biographie est réservée au MJ pour ce personnage.', 'error');
  _csV3EditingBio = charId;
  _pendingBio = null;
  rerender(charId);
}
function _csV3CancelBio(charId) {
  _csV3EditingBio = null;
  _pendingBio = null;
  const c = getCharacterById(charId); if (!c) return;
  rerender(charId);
}
async function _csV3SaveBioRt(charId, button) {
  const c = getCharacterById(charId);
  if (!c || _csV3EditingBio !== charId || button.disabled) return;
  if (!_bioEditable(c)) return showNotif('La modification de la biographie est réservée au MJ pour ce personnage.', 'error');
  const editor = button.closest('.profil-bio-edit')?.querySelector('.ql-editor');
  if (!editor) return showNotif('Éditeur de biographie indisponible.', 'error');
  if (!editor.closest('[data-quill-dirty]') && _pendingBio === null) return _csV3CancelBio(charId);
  const html = getQuillHtml(PROFILE_BIO_EDITOR_ID);
  const tooBig = 'Biographie trop lourde pour être enregistrée. Réduis le poids des images ou retire-en une.';
  if (new TextEncoder().encode(html).length > 1_000_000) return showNotif(tooBig, 'error');

  const scope = _scope;
  button.disabled = true;
  try {
    await saveCharacterProfileBio(charId, html);
  } catch (e) {
    console.error('[profil bio save]', e);
    const message = String(e?.message || '');
    return showNotif(/exceeds the maximum allowed size|1,048,576/i.test(message)
      ? tooBig : 'La biographie n’a pas pu être enregistrée.', 'error');
  } finally {
    button.disabled = false;
  }
  showNotif('Biographie enregistrée.', 'success');
  if (_pausedProfiles.get(scope)?.bio === html) _pausedProfiles.delete(scope);
  if (!editor.isConnected || getQuillHtml(PROFILE_BIO_EDITOR_ID) !== html) return;
  markQuillSaved(PROFILE_BIO_EDITOR_ID);
  _csV3EditingBio = null;
  _pendingBio = null;
  rerender(charId);
}

// Le contenu non enregistré reste en mémoire uniquement, le temps de
// consulter un autre onglet de la même fiche.
export function releaseCharProfil(root, leaving = false) {
  if (leaving) _artIndex = null;
  if (!_csV3EditingBio || root.dataset.renderedCharId !== _csV3EditingBio) return;
  if (root.querySelector('.profil-bio-edit [data-quill-dirty] .ql-editor')) {
    _pendingBio = getQuillHtml(PROFILE_BIO_EDITOR_ID);
  }
}

export function bindCharProfilV3(root) {
  root.querySelector('.pf-gallery')?.addEventListener('keydown', e => {
    const button = e.target.closest('[data-action=profileGallery]');
    if (!button || !['ArrowRight','ArrowLeft'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    _stepArt(button, e.key === 'ArrowRight' ? 1 : -1);
  });
  const edit = root.querySelector('.pf-edit');
  if (edit) {
    _syncTags(edit);
    edit.addEventListener('input', () => _readDraft(edit));
  }
  if (!root.querySelector('.profil-bio-edit')) return;
  bindQuillEditors(root).then(() => {
    const wrap = root.querySelector('.profil-bio-edit .rtq-wrap');
    if (!wrap || _pendingBio === null) return;
    wrap.dataset.quillDirty = 'true';
    const status = wrap.querySelector('[data-rtq-status]');
    if (status) status.textContent = 'Modifications non enregistrées';
  }).catch(e => {
    console.error('[profil bio editor]', e);
    showNotif('L’éditeur de biographie n’a pas pu être chargé.', 'error');
  });
}
