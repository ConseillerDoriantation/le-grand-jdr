import { STATE } from '../core/state.js';
import { deleteFromCol, getCurrentAdventureId, getDocDataSilent, saveDoc, serverTimestampValue, subscribeRecentCollection } from '../data/firestore.js';
import { subscribeRecentWhere } from '../data/firestore-queries.js';
import {
  ACH_COMMENT_MAX_LENGTH, ACH_REACTIONS, ACH_RECENT_COMMENTS,
  achievementDiscussionCollection, achievementEmoteName, achievementReactionCounts, achievementReactionId,
} from '../shared/achievement-discussion.js';
import { avatarSrcOf } from '../shared/avatar.js';
import { createEmoteLookup, normalizeEmoteCatalog, sanitizeEmoteName } from '../shared/emote-admin.js';
import { _esc } from '../shared/html.js';
import { reactionGroups, reactionName, reactionPeopleHtml } from '../shared/reaction-people.js';
import { notifySaveError } from '../shared/notifications.js';

export function achievementDiscussionHtml(item) {
  if (!STATE.user?.uid || item.secret || !achievementDiscussionCollection(item.id)) return '';
  return `<section class="ach-discussion" aria-label="Réactions et commentaires">
    <h3 class="ach-lb-section-title">Réactions</h3>
    <div class="ach-discussion-emote-chips" data-ach-emote-chips aria-label="Émotes utilisées"></div>
    <div class="ach-discussion-reactions" aria-label="Réagir à ce haut-fait">
      ${ACH_REACTIONS.map(([emoji, label]) => `<button type="button" data-ach-react="${_esc(emoji)}" aria-label="${_esc(label)}" aria-pressed="false" title="${_esc(label)}" disabled><span aria-hidden="true">${_esc(emoji)}</span><small hidden></small></button>`).join('')}
    </div>
    <div data-ach-reaction-people hidden></div>
    <details class="ach-discussion-emotes">
      <summary><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/><path d="M5.5 9.5a3 3 0 0 0 5 0M6 6.5h.01M10 6.5h.01"/></svg> Émotes de l’aventure</summary>
      <div class="ach-discussion-emote-panel">
        <input type="search" maxlength="64" data-ach-emote-search aria-label="Rechercher une émote" placeholder="Rechercher une émote…" autocomplete="off">
        <div class="ach-discussion-emote-grid" data-ach-emote-grid></div>
      </div>
    </details>
    <p class="ach-discussion-status" data-ach-reaction-error hidden></p>
    <button class="hf-show-chat" type="button">Écrire un commentaire <span aria-hidden="true">→</span></button>
    <h3 class="ach-lb-section-title hf-comments-label">Commentaires</h3>
    <div class="ach-discussion-comments" data-ach-comments><p class="ach-discussion-status">Chargement…</p></div>
    <form class="ach-discussion-form">
      <textarea name="comment" rows="2" maxlength="${ACH_COMMENT_MAX_LENGTH}" required aria-label="Écrire un commentaire" placeholder="Écrire un commentaire…"></textarea>
      <button type="submit" disabled title="Publier (Ctrl + Entrée)">Publier</button>
    </form>
  </section>`;
}

function emoteButtonHtml(value, emote, { chip = false } = {}) {
  const name = achievementEmoteName(value);
  const label = name.replaceAll('_', ' ');
  const caption = `<span class="ach-discussion-emote-label" aria-hidden="true">${_esc(label)}</span>`;
  return `<button type="button" data-ach-react="${_esc(value)}" aria-label="${_esc(label)}" title="${_esc(label)}" aria-pressed="false" disabled>${emote
    ? `<img src="${_esc(emote.url)}" alt=""${chip ? '' : ' loading="lazy"'} decoding="async">`
    : '<span class="ach-discussion-emote-placeholder" aria-hidden="true">☺</span>'}${chip ? '<small></small>' : caption}</button>`;
}

function authorProfile(uid) {
  return (uid === STATE.user?.uid ? STATE.profile : STATE.adventure?.memberProfiles?.[uid]) || {};
}

function authorName(uid) {
  const character = uid && STATE.characters?.find(char => char.uid === uid && char.ownerPseudo);
  return reactionName([authorProfile(uid).pseudo, STATE.adventure?.memberProfiles?.[uid]?.pseudo, character?.ownerPseudo],
    uid === STATE.user?.uid ? 'Moi' : 'Membre de l’aventure');
}

function commentHtml(comment, uid) {
  const profile = authorProfile(comment.authorId);
  const name = authorName(comment.authorId);
  const time = comment.createdAt?.toDate?.();
  const own = comment.authorId === uid;
  return `<article class="ach-discussion-comment">
    <img src="${_esc(avatarSrcOf(profile))}" alt="" loading="lazy" decoding="async">
    <div>
      <header><strong>${_esc(name)}</strong>${time ? `<time datetime="${_esc(time.toISOString())}">${_esc(time.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }))}</time>` : ''}
        ${own || STATE.isAdmin ? `<button type="button" data-ach-remove-comment="${_esc(comment.id)}" aria-label="Supprimer le commentaire" title="Supprimer">×</button>` : ''}
      </header>
      <p>${_esc(comment.text)}</p>
    </div>
  </article>`;
}

// Le panneau vit avec la visionneuse : aucun chargement sur la galerie,
// aucun listener sur le haut-fait précédent, ni pendant le diaporama.
// Attendre une pause dans le feuilletage pour les réactions ; les commentaires
// ne sont demandés que si la personne ouvre l’onglet Discussion.
const SUBSCRIBE_DELAY_MS = 700;

export function bindAchievementDiscussion(overlay, item, drafts = new Map()) {
  const host = overlay.querySelector('.ach-discussion');
  const uid = STATE.user?.uid;
  const adventureId = getCurrentAdventureId();
  const col = achievementDiscussionCollection(item.id);
  if (!host || !adventureId || !uid || !col || item.secret) return;
  const picker = host.querySelector('.ach-discussion-emotes');
  const emoteSearch = host.querySelector('[data-ach-emote-search]');
  const emoteGrid = host.querySelector('[data-ach-emote-grid]');
  const emoteChips = host.querySelector('[data-ach-emote-chips]');
  const people = host.querySelector('[data-ach-reaction-people]');
  const reactionError = host.querySelector('[data-ach-reaction-error]');
  const list = host.querySelector('[data-ach-comments]');
  const form = host.querySelector('form');
  const input = form.elements.comment;
  const publish = form.querySelector('button');
  const key = JSON.stringify([adventureId, uid, item.id]);
  if (drafts.has(key)) {
    input.value = drafts.get(key);
    if (!overlay.classList.contains('is-slideshow') && !overlay.classList.contains('hf-focus')) {
      overlay.querySelector('[data-hf-tab="chat"]')?.click();
    }
  }
  let subscriptions = [], listening = false, disposed = false, startTimer = null;
  let commentRows = [], currentReaction = '', reactionsReady = false, commentsReady = false;
  let reactionRows = [], reactionCounts = new Map(), emotes = null, emoteLoad = null;
  let emoteLookup = new Map(), chipsHtml = '', groups = new Map();
  let writingReaction = false, writingComment = false;
  const inContext = () => !disposed && overlay.isConnected && adventureId === getCurrentAdventureId() && uid === STATE.user?.uid;
  const syncButtons = () => {
    host.querySelectorAll('[data-ach-react]').forEach(button => {
      const value = button.dataset.achReact;
      button.disabled = !listening || !reactionsReady || writingReaction;
      button.setAttribute('aria-pressed', String(currentReaction === value));
      const badge = button.querySelector('small');
      if (badge) {
        const count = reactionCounts.get(value) || 0;
        badge.textContent = String(count);
        badge.hidden = count === 0;
        const label = ACH_REACTIONS.find(([emoji]) => emoji === value)?.[1] || achievementEmoteName(value).replaceAll('_', ' ');
        const names = groups.get(value)?.join(', ') || '';
        button.title = names ? `${label} · ${names}` : label;
        button.setAttribute('aria-label', count ? `${label} · ${count} réaction${count > 1 ? 's' : ''}` : label);
        button.setAttribute('aria-description', names);
      }
    });
    publish.disabled = !listening || !commentsReady || writingComment || !input.value.trim();
  };
  const refreshReactions = () => {
    const canonical = value => {
      const match = emoteLookup.get(achievementEmoteName(value));
      return match ? `:${match.name}:` : value;
    };
    const { counts, mine } = achievementReactionCounts(reactionRows, uid, canonical);
    reactionCounts = counts;
    groups = reactionGroups(reactionRows, row => {
      const token = canonical(row.emoji);
      return row.kind === 'reaction' && counts.has(token) ? token : '';
    }, row => authorName(row.authorId));
    const expanded = people.querySelector('details[open]');
    const focused = people.contains(document.activeElement);
    people.hidden = !groups.size;
    people.innerHTML = reactionPeopleHtml(groups, token => {
      const emote = emoteLookup.get(achievementEmoteName(token));
      return emote ? `<img src="${_esc(emote.url)}" alt="${_esc(emote.name)}" loading="lazy">` : _esc(token);
    }, item.id, !!expanded);
    if (focused) people.querySelector('summary')?.focus({ preventScroll: true });
    currentReaction = mine;
    const html = [...counts.keys()].filter(achievementEmoteName).sort()
      .map(value => emoteButtonHtml(value, emoteLookup.get(achievementEmoteName(value)), { chip: true })).join('');
    if (html !== chipsHtml) { emoteChips.innerHTML = html; chipsHtml = html; }
    syncButtons();
  };
  const renderPicker = () => {
    if (!picker.open) return;
    const query = sanitizeEmoteName(emoteSearch.value);
    const visible = (emotes || []).filter(emote => [emote.name, ...emote.aliases].some(name => name.includes(query)));
    emoteGrid.innerHTML = visible.length ? visible.map(emote => emoteButtonHtml(`:${emote.name}:`, emote)).join('')
      : `<p class="ach-discussion-status">${!emotes ? 'Chargement des émotes…' : emotes.length ? 'Aucune émote trouvée.' : 'Aucune émote dans cette aventure.'}</p>`;
    syncButtons();
  };
  const loadEmotes = () => {
    if (emotes || emoteLoad) return;
    emoteLoad = getDocDataSilent('world', 'vtt_emotes').then(data => {
      if (!inContext()) return;
      emotes = normalizeEmoteCatalog(data?.emotes);
      emoteLookup = createEmoteLookup(emotes);
      refreshReactions();
      renderPicker();
    }).finally(() => { emoteLoad = null; });
  };
  // Les réactions restent dans le récit ; les commentaires ne sont lus
  // qu’à la première ouverture de Discussion, jamais pour parcourir les photos.
  const listenComments = () => {
    if (!overlay.classList.contains('hf-chat') || subscriptions.length > 1) return;
    subscriptions.push(subscribeRecentCollection(col, rows => {
      if (!inContext() || !listening) return;
      commentRows = rows.filter(row => row.kind === 'comment');
      list.innerHTML = commentRows.length ? commentRows.map(row => commentHtml(row, uid)).join('')
        : '<p class="ach-discussion-status">Aucun commentaire pour le moment.</p>';
      if (commentRows.length === ACH_RECENT_COMMENTS) list.insertAdjacentHTML('beforeend', `<p class="ach-discussion-status">${ACH_RECENT_COMMENTS} commentaires récents affichés.</p>`);
      const badge = overlay.querySelector('[data-hf-count]');
      if (badge) badge.textContent = commentRows.length ? String(commentRows.length) + (commentRows.length === ACH_RECENT_COMMENTS ? '+' : '') : '';
      commentsReady = true;
      syncButtons();
    }, { field: 'createdAt', max: ACH_RECENT_COMMENTS, onError: () => {
      if (inContext() && listening) list.innerHTML = '<p class="ach-discussion-status">Commentaires indisponibles pour le moment.</p>';
    } }));
  };
  const stop = () => {
    listening = false;
    subscriptions.splice(0).forEach(unsubscribe => unsubscribe());
    syncButtons();
  };
  const sync = () => {
    if (!inContext() || document.hidden || overlay.classList.contains('is-slideshow') || overlay.classList.contains('hf-focus')) { stop(); return; }
    if (startTimer) return;
    if (listening) { listenComments(); return; }
    reactionsReady = commentsReady = false;
    reactionError.hidden = true;
    listening = true;
    syncButtons();
    subscriptions = [
      subscribeRecentWhere(col, { field: 'kind', value: 'reaction' }, { orderField: null, max: 200 }, rows => {
        if (!inContext() || !listening) return;
        reactionRows = rows;
        reactionsReady = true;
        refreshReactions();
        if (rows.some(row => achievementEmoteName(row.emoji))) loadEmotes();
      }, { onUnavailable: () => {
        if (!inContext() || !listening) return;
        reactionError.hidden = false;
        reactionError.textContent = 'Réactions indisponibles pour le moment.';
      } }),
    ];
    listenComments();
    // Sélecteur ouvert pendant l'attente de l'abonnement : son `toggle` a été ignoré.
    if (picker.open) { loadEmotes(); renderPicker(); }
  };

  picker.addEventListener('toggle', () => {
    if (!picker.open || !inContext() || !listening) return;
    loadEmotes();
    renderPicker();
  });
  people.addEventListener('keydown', event => {
    const expanded = people.querySelector('details[open]');
    if (!expanded || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    expanded.open = false;
    expanded.querySelector('summary').focus({ preventScroll: true });
  });
  picker.addEventListener('keydown', event => {
    if (!picker.open || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    picker.open = false;
    picker.querySelector('summary').focus();
  });
  emoteSearch.addEventListener('input', renderPicker);
  host.addEventListener('click', async event => {
    const reaction = event.target.closest('[data-ach-react]');
    if (reaction && inContext() && listening && reactionsReady && !writingReaction) {
      const emoji = reaction.dataset.achReact;
      const name = achievementEmoteName(emoji);
      if (!ACH_REACTIONS.some(([value]) => value === emoji) &&
          !(name && (emoteLookup.has(name) || reactionCounts.has(emoji)))) return;
      const fromPicker = emoteGrid.contains(reaction);
      const id = achievementReactionId(uid);
      writingReaction = true;
      syncButtons();
      try {
        if (currentReaction === emoji) { await deleteFromCol(col, id); currentReaction = ''; }
        else { await saveDoc(col, id, { kind: 'reaction', authorId: uid, emoji }); currentReaction = emoji; }
        if (fromPicker && inContext() && picker.open) {
          picker.open = false;
          picker.querySelector('summary').focus({ preventScroll: true });
        }
      } catch (error) { notifySaveError(error); }
      finally { writingReaction = false; if (inContext()) syncButtons(); }
      return;
    }

    const remove = event.target.closest('[data-ach-remove-comment]');
    if (!remove || !inContext() || !listening || remove.disabled) return;
    const comment = commentRows.find(row => row.id === remove.dataset.achRemoveComment);
    if (!comment || (comment.authorId !== uid && !STATE.isAdmin)) return;
    remove.disabled = true;
    try { await deleteFromCol(col, comment.id); }
    catch (error) { notifySaveError(error); remove.disabled = false; }
  });
  form.addEventListener('input', () => {
    publish.disabled = !listening || !commentsReady || writingComment || !input.value.trim();
  });
  form.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      if (!publish.disabled) form.requestSubmit();
    }
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || text.length > ACH_COMMENT_MAX_LENGTH || !inContext() || !listening || !commentsReady || writingComment) return;
    writingComment = true;
    syncButtons();
    try {
      await saveDoc(col, crypto.randomUUID(), { kind: 'comment', authorId: uid, text, createdAt: serverTimestampValue() });
      if (drafts.get(key)?.trim() === text) drafts.delete(key);
      if (inContext() && input.value.trim() === text) input.value = '';
    } catch (error) { notifySaveError(error); }
    finally { writingComment = false; if (inContext()) syncButtons(); }
  });

  document.addEventListener('visibilitychange', sync);
  overlay.addEventListener('ach-lb-discussion-visibility', sync);
  overlay.addEventListener('ach-lb-teardown', () => {
    if (input.value.trim()) drafts.set(key, input.value);
    else drafts.delete(key);
    disposed = true;
    clearTimeout(startTimer);
    startTimer = null;
    document.removeEventListener('visibilitychange', sync);
    overlay.removeEventListener('ach-lb-discussion-visibility', sync);
    stop();
  }, { once: true });
  startTimer = setTimeout(() => { startTimer = null; sync(); }, SUBSCRIBE_DELAY_MS);
}
