// Une discussion appartient à un Haut-Fait, jamais à la galerie entière.
const ACHIEVEMENT_ID = /^[\w-]{1,128}$/;
const DISCUSSION_PATH = /^achievements\/[\w-]{1,128}\/discussion$/;

export const ACH_REACTIONS = Object.freeze([
  ['👍', 'Bravo'], ['❤️', 'Coup de cœur'], ['😂', 'Drôle'], ['🔥', 'Épique'], ['🎉', 'À célébrer'],
]);

export const ACH_COMMENT_MAX_LENGTH = 1000;
export const ACH_RECENT_COMMENTS = 40;
export const achievementDiscussionCollection = id => ACHIEVEMENT_ID.test(id || '') ? `achievements/${id}/discussion` : '';
export const isAchievementDiscussionCollection = path => DISCUSSION_PATH.test(path || '');
export const achievementReactionId = uid => `reaction-${uid}`;
export const achievementEmoteName = reaction => /^:([a-z0-9_]{1,32}):$/.exec(reaction || '')?.[1] || '';

export function achievementReactionCounts(rows, uid, canonical = value => value) {
  const counts = new Map(ACH_REACTIONS.map(([emoji]) => [emoji, 0]));
  let mine = '';
  for (const row of rows || []) {
    if (row?.kind !== 'reaction') continue;
    const emoji = canonical(row.emoji);
    if (!counts.has(emoji) && !achievementEmoteName(emoji)) continue;
    counts.set(emoji, (counts.get(emoji) || 0) + 1);
    if (row.id === achievementReactionId(uid)) mine = emoji;
  }
  return { counts, mine };
}
