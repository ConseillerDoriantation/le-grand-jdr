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
import { IDENTITY_DEFAULTS, presentationIdentity, presentationCropStyle, presentationGallery } from '../../shared/presentation.js';
import { isFeatureEnabled } from '../../shared/features.js';
import { _ensureFeatureCss, navigate } from '../../core/navigation.js';
import { richTextContentHtml } from '../../shared/rich-text.js';
import { quillEditorHtml, bindQuillEditors, getQuillHtml, markQuillSaved } from '../../shared/rich-text-quill.js';
import { renderCharProfil, getProfilCacheRef as _profilCache } from './tabs.js';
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
    if (!id || (changedId && changedId !== id) || _csV3EditingBio || _draft) return;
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

function _profileArt(c, pres) {
  const gallery = presentationGallery(pres, c.photo || characterPortraitSrc(c) || c.photoOriginal);
  if (!gallery.length) return '';
  const fallback = photo => !!(photo?.isPortrait && !pres?.imageUrl && c.photo && !c.photoOriginal);
  const image = photo => photo?.isPortrait && !pres?.imageUrl && c.photoOriginal ? c.photoOriginal : photo.url;
  const isPortrait = photo => !!photo?.isPortrait;
  const index = _artIndex != null && gallery[_artIndex] ? _artIndex : Math.max(0, gallery.findIndex(isPortrait));
  const selected = gallery[index];
  const count = gallery.length;
  return `<figure class="pf-visual">
    <button type="button" class="pf-art" data-action="profileZoom" data-id="${_esc(c.id)}" data-portrait="${fallback(selected)}" aria-label="Agrandir l’image">
      <img src="${_esc(image(selected))}" alt="${_esc(c.nom)}" decoding="async" referrerpolicy="no-referrer" style="${selected.isPortrait && pres?.imageUrl ? presentationCropStyle(pres) : ''}">${icon('expand')}
    </button>
    ${count > 1 ? `<figcaption class="pf-nav">
      <span aria-live="polite"><b data-art-index>${index + 1} / ${count}</b><span data-art-type>${isPortrait(selected) ? 'Portrait' : 'Illustration'}</span></span>
      <button type="button" class="pf-btn" data-action="profileStepArt" data-step="-1" aria-label="Image précédente">${icon('prev')}</button>
      <button type="button" class="pf-btn" data-action="profileStepArt" data-step="1" aria-label="Image suivante">${icon('next')}</button>
    </figcaption>
    <div class="pf-gallery" role="group" aria-label="Galerie">${gallery.map((photo,i) =>
      `<button type="button" data-action="profileGallery" data-portrait="${fallback(photo)}" data-cover="${!!(photo.isPortrait && pres?.imageUrl)}" data-index="${i}"
        data-type="${isPortrait(photo) ? 'Portrait' : 'Illustration'}" aria-pressed="${i === index}"
        aria-label="${isPortrait(photo) ? 'Portrait' : 'Image'} ${i + 1} sur ${count}">
        <img src="${_esc(image(photo))}" alt="" loading="lazy" referrerpolicy="no-referrer">
      </button>`).join('')}</div>` : ''}
  </figure>`;
}

function _publicTools(c, pres, canEdit) {
  if (!isFeatureEnabled('players')) return '';
  const published = pres?.visible !== false;
  const status = published ? 'Visible dans Joueurs' : 'Masqué dans Joueurs';
  const actions = canEdit ? `
    <button type="button" class="pf-btn" data-action="profilePresentation" data-panel="images" data-id="${_esc(c.id)}">${icon('photo')}Illustrations</button>
    <button type="button" class="pf-btn" data-action="profilePresentation" data-panel="sharing" data-id="${_esc(c.id)}">${icon('eye')}Visibilité</button>` : '';
  return `<div class="pf-public">
    <span class="pf-state ${published ? 'published' : ''}">${status}</span>
    <div class="pf-actions">${actions}
      ${published || canEdit ? `<button type="button" class="pf-btn pf-goto" data-action="profileRegister" data-id="${_esc(c.id)}">Voir dans le registre ${icon('external')}</button>` : ''}
    </div>
  </div>`;
}

async function _managePresentation(button) {
  const { id, panel } = button.dataset;
  if (!editable(id) || !isFeatureEnabled('players')) return;
  const scope = _scope;
  const [{ editProfilePresentation }] = await Promise.all([import('../players.js'), _ensureFeatureCss('players')]);
  if (_scope !== scope || !editable(id) || !button.isConnected) return;
  return editProfilePresentation(charSession.getCurrentChar(), _profilCache[id], saved => {
    if (_scope !== scope) return;
    _profilCache[id] = saved;
    _artIndex = null;
    rerender(id);
  }, panel);
}

function _openRegister(button) {
  const id = button.dataset.id;
  if (!current(id) || !isFeatureEnabled('players')) return;
  const entry = _profilCache[id]?.id || 'c:' + id;
  return navigate('players', { sub:'register/' + entry });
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
      <div class="pf-actions">
        ${STATE.isAdmin ? `<label class="pf-lock"><input type="checkbox" ${c.bioLocked ? '' : 'checked'} data-change="csV3ToggleBioLock" data-id="${_esc(c.id)}">Modifiable par le joueur</label>` : ''}
        ${allowed ? `<button type="button" class="pf-btn" data-action="csV3EnterBioEdit" data-id="${_esc(c.id)}" aria-label="Modifier la biographie">${icon('edit')}${content ? 'Modifier' : 'Écrire'}</button>` : ''}
      </div>
    </div>
    ${content ? richTextContentHtml({html:content, className:'pf-prose'}) : `<p class="pf-muted">${allowed ? 'Pas encore de biographie. Commence par un souvenir, un lieu ou une rencontre.' : 'Aucune biographie renseignée.'}</p>`}
    ${c.bioLocked && !STATE.isAdmin && charSession.getCanEditChar() ? '<p class="pf-muted">Seul le MJ peut modifier cette biographie.</p>' : ''}
  </article>`;
}

function _profileIntro(c, canEdit) {
  const tags = tagList(c);
  const title = [c.classe, c.race, c.niveau && 'Niveau ' + c.niveau].filter(Boolean);
  return `<header class="pf-intro">
    <div class="pf-heading">
      <h2>${_esc(c.nom || 'Personnage')}</h2>
      ${canEdit ? `<button type="button" class="pf-btn" data-action="profileEdit" data-id="${_esc(c.id)}" aria-label="Modifier l’identité, les traits et la citation">${icon('edit')}Identité</button>` : ''}
    </div>
    ${title.length ? `<p class="pf-role">${title.map(label => `<span>${_esc(label)}</span>`).join('')}</p>` : ''}
    ${tags.length ? `<ul class="pf-tags" aria-label="Traits de caractère">${tags.map(t => `<li>${_esc(t)}</li>`).join('')}</ul>` : ''}
    ${c.quote?.trim() ? `<blockquote class="pf-quote">« ${_esc(c.quote.trim())} »</blockquote>` : ''}
  </header>`;
}

function _facts(c, canEdit) {
  const facts = presentationIdentity(c.identity);
  return `<aside class="pf-facts">
    ${facts.length || canEdit ? `<section>
      <h3>Identité</h3>
      ${facts.length ? `<dl>${facts.map(f => `<div><dt>${_esc(f.k)}</dt><dd>${_esc(f.v)}</dd></div>`).join('')}</dl>`
        : `<button type="button" class="pf-btn add" data-action="profileEdit" data-id="${_esc(c.id)}">${icon('plus')}Renseigner l’identité</button>`}
    </section>` : ''}
    <section class="pf-radar"><h3>Caractéristiques</h3>${profileRadarHtml(c)}</section>
  </aside>`;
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
  const presentationState = renderCharProfil(c);
  const bioState = ensureCharacterPage(c.id);
  if (!_biography) {
    const still = charTabGuard('profil');
    _loadBiography().then(() => { if (still()) rerender(c.id); }, () => {
      if (still()) showNotif('Impossible de charger la biographie. Recharge la page.', 'error');
    });
  }
  if (presentationState === 'error') {
    return `<div class="pf-page"><p>Impossible de charger la présentation.</p>
      <button type="button" class="pf-btn" data-action="profileRetryPresentation" data-id="${_esc(c.id)}">Réessayer</button></div>`;
  }
  if (bioState === 'error') {
    return `<div class="pf-page"><p>Impossible de charger cette biographie.</p>
      <button type="button" class="pf-btn" data-action="profileRetryBio" data-id="${_esc(c.id)}">Réessayer</button></div>`;
  }
  if (!_biography || bioState !== 'ready' || !(c.id in _profilCache)) return loadingHtml('Chargement du profil…', { compact:true });
  const pres = _profilCache[c.id];
  const art = _profileArt(c, pres);
  if (_draft || (_csV3EditingBio === c.id && _bioEditable(c))) {
    return `<div class="pf-page">
      <div class="pf-work${art ? ' with-art' : ''}">${art}${_draft ? _profileEdit(c, _draft) : _story(c, pres)}</div>
    </div>`;
  }
  return `<div class="pf-page">
    ${_publicTools(c, pres, canEdit)}
    <div class="pf-layout${art ? '' : ' no-art'}">
      ${art}
      <div class="pf-reading">
        ${_profileIntro(c, canEdit)}
        ${_story(c, pres)}
      </div>
      ${_facts(c, canEdit)}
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

function _selectArt(btn) {
  if (!btn) return;
  const fig = btn.closest('.pf-visual');
  const main = fig.querySelector('.pf-art');
  const buttons = fig.querySelectorAll('.pf-gallery button');
  _artIndex = Number(btn.dataset.index);
  const img = main.querySelector('img');
  img.src = btn.querySelector('img').src;
  img.style.cssText = btn.dataset.cover === 'true' ? presentationCropStyle(_profilCache[main.dataset.id]) : '';
  main.dataset.portrait = btn.dataset.portrait;
  const list = btn.parentElement;
  if (btn.offsetLeft < list.scrollLeft || btn.offsetLeft + btn.offsetWidth > list.scrollLeft + list.clientWidth) {
    list.scrollLeft = btn.offsetLeft - (list.clientWidth - btn.offsetWidth) / 2;
  }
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
  if (!btn.isConnected) return;
  const list = btn.closest('.pf-visual').querySelectorAll('[data-action=profileGallery]');
  const photos = Array.from(list, item => ({ url:item.querySelector('img').src }));
  const selected = Math.max(0, Array.from(list).findIndex(item => item.getAttribute('aria-pressed') === 'true'));
  photos[selected] = { url:src || img.src };
  openImageLightbox({ photos, selected, alt:img.alt });
}

export const profileActions = {
  profileEdit(btn) {
    const id = btn.dataset.id;
    if (!editable(id)) return;
    const c = charSession.getCurrentChar();
    const identity = presentationIdentity(c.identity, { includeEmpty:true });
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
  profileRetryPresentation(btn) {
    if (!current(btn.dataset.id)) return;
    renderCharProfil(charSession.getCurrentChar(), { retry:true });
    rerender(btn.dataset.id);
  },
  profileRetryBio(btn) {
    if (!current(btn.dataset.id)) return;
    ensureCharacterPage(btn.dataset.id, true);
    rerender(btn.dataset.id);
  },
  profileSave:_saveProfile,
  profilePresentation:_managePresentation,
  profileRegister:_openRegister,
  profileZoom:_zoomArt,
  profileGallery:_selectArt,
  profileStepArt:btn => _stepArt(btn,Number(btn.dataset.step)),
  csV3EnterBioEdit:btn => _csV3EnterBioEdit(btn.dataset.id),
  csV3CancelBio:btn => _csV3CancelBio(btn.dataset.id),
  csV3SaveBioRt:btn => _csV3SaveBioRt(btn.dataset.id, btn),
  csV3ToggleBioLock:_toggleBioLock,
};

async function _toggleBioLock(el) {
  const id = el.dataset.id, bioLocked = !el.checked;
  if (!editable(id) || !STATE.isAdmin) return;
  const scope = _scope;
  el.disabled = true;
  try {
    await updateInCol('characters', id, { bioLocked });
    if (current(id) && scope === _scope) charSession.getCurrentChar().bioLocked = bioLocked;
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
