import { effectIsActive } from './vtt-effect-clock.js';

function scopeTokens(tokens, pageId) {
  if (!pageId) return [];
  const seen = new Set();
  const scoped = [];
  for (const token of Array.isArray(tokens) ? tokens : []) {
    const id = token?.id;
    if (!id) continue;
    if (token.pageId !== pageId || seen.has(id)) continue;
    seen.add(id);
    scoped.push(token);
  }
  return scoped;
}

const isVisible = (token) => token.visible !== false;

export function groupVisibilityChanges(tokens, pageId, visible) {
  if (typeof visible !== 'boolean') {
    throw new TypeError('groupVisibilityChanges : visible doit être true (révéler) ou false (masquer)');
  }
  return scopeTokens(tokens, pageId)
    .filter((token) => isVisible(token) !== visible)
    .map((token) => ({ id: token.id, before: !visible, after: visible }));
}

export function groupConditionPlan(tokens, pageId, lib, { round, element, resistance } = {}) {
  const plan = { eligible: [], immune: [], existing: [], concentrating: [] };
  for (const token of scopeTokens(tokens, pageId)) {
    const conditions = Array.isArray(token.conditions) ? token.conditions : [];
    const active = conditions.filter((c) => c && effectIsActive(c, round));
    const sameActive = active.some(
      (c) => c.id === lib.id && (lib.id !== 'faiblesse' || c.element === element),
    );
    const linkedSpell = Boolean(lib.effects?.breakConcentration)
      && active.some((c) => c.concentrationSpell);

    if (resistance?.(token, lib.id, lib)?.k === 'imm') plan.immune.push(token.id);
    else if (sameActive) plan.existing.push(token.id);
    else if (linkedSpell) plan.concentrating.push(token.id);
    else plan.eligible.push(token.id);
  }
  return plan;
}

// Une modification individuelle postérieure doit survivre à l'annulation.
// Les états manuels n'ont que des propriétés scalaires ; l'ordre des clés
// n'est en revanche pas garanti après un aller-retour Firestore.
export function groupConditionUndo(appliedIds, tokens, pageId, condition) {
  const targets = new Set(appliedIds);
  const keys = Object.keys(condition);
  const same = c => c && Object.keys(c).length === keys.length && keys.every(k => c[k] === condition[k]);
  return scopeTokens(tokens, pageId)
    .filter(t => targets.has(t.id) && Array.isArray(t.conditions) && t.conditions.some(same))
    .map(t => t.id);
}

export function groupVisibilityUndo(changes, tokens, pageId) {
  const current = new Map(scopeTokens(tokens, pageId).map((token) => [token.id, token]));
  const seen = new Set();
  const inverse = [];
  for (const change of Array.isArray(changes) ? changes : []) {
    if (!change || typeof change.after !== 'boolean' || seen.has(change.id)) continue;
    seen.add(change.id);
    const token = current.get(change.id);
    if (token && isVisible(token) === change.after) {
      inverse.push({ id: change.id, before: change.after, after: !change.after });
    }
  }
  return inverse;
}
