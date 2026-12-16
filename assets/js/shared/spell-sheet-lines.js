// ══════════════════════════════════════════════════════════════════════════════
// SPELL-SHEET-LINES.JS — état d'un sort → lignes ORDONNÉES de la fiche (forge)
// ══════════════════════════════════════════════════════════════════════════════
// Fonction PURE (aucune dépendance DOM/Firebase) extraite de
// `_refreshConditionalSections` (features/characters/spells.js), pour la refonte
// « lire = régler » de la modal de sorts. Elle décide QUELLES lignes apparaissent,
// dans quel ORDRE, et quels contrôles chaque ligne porte — pas les VALEURS, qui
// restent calculées au rendu par _calcSortDegats/_getSortCA/… (impurs, contexte
// personnage). Testée dans tests/spell-sheet-lines.test.js.
//
// L'ORDRE est CANONIQUE et fixe : une ligne qui apparaît ne décale JAMAIS celles
// du dessus (sinon on recliquerait au mauvais endroit). Les inclusions/exclusions
// se font par prédicat, jamais par réordonnancement.
// ══════════════════════════════════════════════════════════════════════════════
import { _esc } from './html.js';

export const ACTION_RUNE = 'Déclenchement';

/**
 * @typedef {Object} SheetLineState
 * @property {string[]|Set<string>} types      - 'offensif' | 'defensif' | 'utilitaire'
 * @property {Record<string,number>} counts    - { nomRune: nombre }
 * @property {string} [runeEffect] - Voie V2 : un soin direct n'exige pas de rune de renfort.
 * @property {string} [protMode]   - 'ca' | 'soin' | 'mana' | 'reduction' (défaut 'ca') — mode de la 1re rune
 * @property {string[]} [protModes] - mode de CHAQUE rune Protection (multi-modes)
 * @property {boolean} [protSplit]  - répartition autorisée (aucun combo n'absorbe Protection)
 * @property {string} [ampMode]    - 'zone' | 'deplacement'  (défaut 'zone')
 * @property {boolean} [deplSwap] - déplacement Soi : échange de place autorisé
 * @property {string} [afflMode]   - 'dot' | 'etat' | 'laceration' (défaut 'dot')
 * @property {string} [enchMode]   - 'dmg' | 'etat'          (défaut 'etat')
 * @property {string} [zoneShape]  - 'rect' | 'cross' | 'cone' | 'ring' | 'line' (défaut 'rect')
 * @property {string} [actionMode] - 'reaction' | 'action_bonus' (défaut 'reaction')
 * @property {boolean} [isLight]   - sort Lumière (élément lumineux + Concentration, sans rune d'effet)
 */

/**
 * @typedef {Object} SheetLine
 * @property {string} slot   - regroupement canonique ('attack','prot','regen','ench','affl','zone','inv','trig','mods')
 * @property {string} id     - id stable de la ligne ('hit','dmg','prot','soin','regen','ench','affl','amp','shape','disp','inv','trig','mods')
 * @property {string} icon
 * @property {{key:string,hiddenId:string,opts:Array<[string,string]>}} [segment] - contrôle de mode inline (écrit un input caché)
 * @property {{fieldId?:string,statId?:string,statLabel?:string,statOnly?:boolean}} [override] - tiroir « régler » (_autoValHtml)
 * @property {{hiddenId:string,label:string,saveStatId?:string}} [select]          - sélecteur d'état
 * @property {boolean} [sub]   - sous-ligne (rendue sous son parent, ex. forme de zone)
 * @property {boolean} [drain] - combo Drain (indicateur % au lieu du montant)
 * @property {boolean} [reactiveShield] - combo Bouclier réactif (« bloque 1 attaque », pas d'override)
 * @property {boolean} [sentinelle]      - Affliction portée par la sentinelle (pas de segment/override)
 * @property {boolean} [invocationConfig]- ligne d'invocation générique (config via modale)
 * @property {boolean} [portedNote]      - note « Lacération portée »
 * @property {boolean} [enchant]         - ligne Enchantement (slots supplémentaires gérés au rendu)
 * @property {'damage'|'heal'} [mastery] - place le toggle de maîtrise sur cette ligne
 * @property {string[]} [chips]          - modificateurs read-only (Chance/Concentration)
 */

/**
 * @param {SheetLineState} state
 * @returns {SheetLine[]} lignes ordonnées (vide = aucun effet → état vide côté rendu)
 */
export function computeSheetLines(state = {}) {
  const counts    = state.counts || {};
  const types     = Array.isArray(state.types) ? state.types : [...(state.types || [])];
  const protMode  = state.protMode || 'ca';
  const ampMode   = counts.Dispersion || counts.Enchantement ? 'zone' : state.ampMode || 'zone';
  const deplMode  = state.deplMode || 'self';
  const afflMode  = state.afflMode || 'dot';
  const enchMode  = state.enchMode || 'etat';
  const zoneShape = ['cross', 'cone', 'ring', 'line'].includes(state.zoneShape) ? state.zoneShape : 'rect';
  const actionMode = state.actionMode || 'reaction';
  const has = (n) => (counts[n] || 0) > 0;

  const isOffensive = types.includes('offensif');
  const isSupport   = types.includes('defensif');
  const hasProt = has('Protection');
  const hasAmp = has('Amplification');
  const hasEnchant = has('Enchantement');
  const hasAffliction = has('Affliction');
  const anyInvoc = has('Invocation');
  const isDepl = ampMode === 'deplacement';
  const isLaceration = has('Lacération') || (hasAffliction && afflMode === 'laceration');
  // Combo Régénération : Protection + Affliction (hors mode Lacération). Il REMPLACE
  // les lignes Protection et Affliction (elles se masquent), il ne s'insère pas entre.
  // En édition, le moteur a déjà appliqué les choix de la console MJ.
  const combo = (name, fallback) => state.activeCombos?.has(name) ?? fallback;
  const isRegen = combo('regeneration', hasProt && hasAffliction && !anyInvoc && afflMode !== 'laceration');
  const sentinelle = combo('sentinelle', anyInvoc && hasAffliction);
  const summonedWeapon = combo('arme_invoquee', anyInvoc && hasEnchant);
  const hasReac = has('Réaction') || (has(ACTION_RUNE) && actionMode === 'reaction');
  const isCoupChance = combo('coup_chance', has('Chance') && hasReac);
  const hasAfflictionDebuff = hasAffliction && afflMode !== 'laceration';
  const isDrain = combo('drain', isOffensive && hasProt);                 // vol de vie % → masque CA/Soin
  const isBaseHeal = !hasProt && (state.runeEffect != null ? state.runeEffect === 'heal' : isSupport && !hasEnchant && hasAmp && !isDepl);

  // Dégâts d'impact : supprimés par Affliction-debuff, Déplacement, Invocation, Coup
  // de chance ; visibles hors « offensif » en mode Lacération (frappe l'attaque de base).
  const attackVisible = (isOffensive || isLaceration)
    && !isCoupChance && !hasAfflictionDebuff && !isDepl && !anyInvoc;
  // Protection multi-modes : un mode par rune (la 1re = protMode). Répartition
  // affichée seulement à partir de 2 runes et si aucun combo n'absorbe Protection.
  const nProt = counts.Protection || 0;
  const protModes = Array.isArray(state.protModes) && state.protModes.length === nProt
    ? state.protModes : Array(nProt).fill(protMode);
  const protSplit = !!state.protSplit && nProt >= 2;
  const soinBearing = !isDrain && !isRegen
    && ((hasProt && protModes.some(m => m === 'soin' || m === 'mana')) || isBaseHeal);

  /** @type {SheetLine[]} */
  const lines = [];

  // 1 · Attaque — Dégâts + Toucher (deux lignes distinctes, comme la maquette).
  // Le jet d'attaque est un 1d20 + mod. de la stat de toucher (réglable) : on ne
  // fabrique aucune formule, on expose la stat existante (s-toucher-stat).
  if (attackVisible) {
    lines.push({ slot: 'attack', id: 'dmg', icon: '⚔️', override: { fieldId: 's-degats', statId: 's-degats-stat' }, mastery: 'damage' });
    lines.push({ slot: 'attack', id: 'hit', icon: '🎯', override: { toucherId: 's-toucher-stat', statOnly: true } });
  }

  // 2 · Protection / Soin (ou Drain / Bouclier réactif) — ou Soin via Amplification
  if (hasProt && !anyInvoc && !isRegen) {
    const reactiveShield = combo('bouclier_reactif', hasReac && protMode === 'ca');
    const line = { slot: 'prot', id: 'prot', mode: protMode, icon: PROT_ICON[protMode] || '🛡️' };
    if (!isDrain) line.segment = { key: 'protMode', cur: protMode, hiddenId: 's-prot-mode', opts: _protOpts(protModes, 0) };
    if (isDrain) line.drain = true;
    else if (reactiveShield) line.reactiveShield = true;          // pas d'override (valeur = « bloque 1 attaque »)
    else if (protMode === 'ca') line.override = { fieldId: 's-ca' };
    else if (protMode !== 'reduction') line.override = {
      fieldId: 's-soin',
      statId: 's-degats-stat-soin',
      statLabel: protMode === 'mana' ? 'Régénération' : 'Soin',
    };   // soin / mana : montant + modificateur réglables
    lines.push(line);
    // Runes suivantes : chacune renforce un mode déjà présent ou en ouvre un autre.
    if (protSplit && !isDrain) {
      for (let i = 1; i < nProt; i += 1) {
        const mode = protModes[i];
        const sub = { slot: 'prot', id: `prot${i + 1}`, sub: true, mode, runeIdx: i, icon: PROT_ICON[mode] || '🛡️',
          segment: { key: 'protModeAt', cur: `${i}:${mode}`, opts: _protOpts(protModes, i).map(([v, lbl, col]) => [`${i}:${v}`, lbl, col]) } };
        // Réglage manuel porté par la 1re ligne de chaque mode (champ unique par mode).
        const firstOfMode = protModes.indexOf(mode) === i;
        if (firstOfMode && mode === 'ca') sub.override = { fieldId: 's-ca' };
        else if (firstOfMode && (mode === 'soin' || mode === 'mana')) sub.override = {
          fieldId: 's-soin',
          statId: 's-degats-stat-soin',
          statLabel: mode === 'mana' ? 'Régénération' : 'Soin',
        };
        lines.push(sub);
      }
    }
  } else if (isBaseHeal && !isDrain && !isRegen) {
    lines.push({ slot: 'prot', id: 'soin', icon: '💚', override: {
      fieldId: 's-soin', statId: 's-degats-stat-soin', statLabel: 'Soin',
    } });
  }
  // Maîtrise de soin : uniquement s'il n'y a pas de ligne de dégâts (sinon la maîtrise
  // est portée par la ligne Dégâts). Réplique la règle « premier effet qui l'utilise ».
  if (soinBearing && !attackVisible) {
    const soinLine = lines.find((l) => l.slot === 'prot' && (!l.mode || l.mode === 'soin' || l.mode === 'mana'));
    if (soinLine) soinLine.mastery = 'heal';
  }

  // 3 · Régénération (combo, remplace Protection + Affliction)
  if (isRegen) lines.push({ slot: 'regen', id: 'regen', icon: '💚', override: { fieldId: 's-regeneration-formula' } });

  // 4 · États visibles en ligne ; le tiroir ne sert qu’aux paramètres de l’état.
  if (summonedWeapon) lines.push({ slot: 'ench', id: 'summon', icon: '✧' });
  else if (hasEnchant) lines.push({ slot: 'ench', id: 'ench', icon: '✨', enchant: true, select: { hiddenId: 's-enchant-etat', label: 'État' }, inlineSlots: ['s-enchant-etat', 's-enchant-extra-slots'], slots: ['s-enchant-state-tuning'] });

  // 5 · Affliction (Sentinelle si + Invocation)
  if (hasAffliction && !isRegen) {
    const line = { slot: 'affl', id: 'affl', icon: '💀' };
    if (sentinelle) {
      line.sentinelle = true;                                     // portée par la sentinelle : pas de réglage
    } else {
      // Faiblesse (dégâts ×2 de l'élément du sort) : débloquée à 2 runes Affliction.
      const afflOpts = [['dot', 'Par tour', '#e8894b'], ['etat', 'État', '#a855f7'], ['laceration', 'Lacération', '#ff5a7e']];
      line.segment = { key: 'afflMode', cur: afflMode, hiddenId: 's-affliction-mode', opts: afflOpts };
      if (afflMode === 'etat') { line.select = { hiddenId: 's-affliction-etat', label: 'État', saveStatId: 's-affliction-save-stat' }; line.inlineSlots = ['s-affliction-etat']; }   // juste le <select>, compact
      else if (afflMode === 'dot') line.override = { fieldId: 's-affliction-dot-formula' };
      // laceration : valeur calculée (CA cible −n) → pas d'override
    }
    if (hasEnchant && enchMode === 'etat' && afflMode === 'laceration' && !anyInvoc) line.portedNote = true;
    lines.push(line);
  }

  // 6 · Zone (Amplification = TAILLE, forme au choix) + Dispersion (= nombre de poses)
  // Sort Lumière : l'Amplification règle le rayon → ligne dédiée à la place de la zone.
  if (state.isLight) {
    // Pas de choix en forge : le joueur choisit au lancement (case au sol ou token).
    lines.push({ slot: 'zone', id: 'light', icon: '💡' });
  } else if (hasAmp && (!hasEnchant || summonedWeapon)) {
    lines.push({ slot: 'zone', id: 'amp', icon: ampMode === 'zone' ? '🌐' : '↔️',
      segment: has('Dispersion') || hasEnchant ? null : { key: 'ampMode', cur: ampMode, hiddenId: 's-amp-mode', opts: [['zone', 'Zone', '#4f8cff'], ['deplacement', 'Déplacement', '#f59e42']] } });
    // Déplacement : sens du mouvement (soi / pousser / attirer) — sous-ligne dédiée.
    if (isDepl)
      lines.push({ slot: 'zone', id: 'deplmode', sub: true,
        inlineSlots: deplMode === 'self' ? [] : ['s-depl-resist-row'], icon: deplMode === 'push' ? '💨' : deplMode === 'pull' ? '🧲' : '🏃',
        segment: { key: 'deplMode', cur: deplMode, hiddenId: 's-depl-mode', opts: [['self', 'Soi', '#22c38e'], ['push', 'Pousser', '#e8b84b'], ['pull', 'Attirer', '#4f8cff']] } });
    // Soi : échange de place avec une créature à portée (opt-in explicite sur le sort).
    if (isDepl && deplMode === 'self')
      lines.push({ slot: 'zone', id: 'deplswap', sub: true, icon: '🔄',
        segment: { key: 'deplSwap', cur: state.deplSwap ? 'swap' : 'off', opts: [['off', 'Non', '#9ca3af'], ['swap', 'Échange', '#e8b84b']] } });
    // Forme de zone : débloquée à partir de 2 Amplification (à 1 Amp c'est toujours
    // la ligne 1×3, choisir une forme n'aurait aucun effet).
    if (ampMode === 'zone' && (counts.Amplification || 0) >= 2)
      lines.push({ slot: 'zone', id: 'shape', sub: true, icon: zoneShape === 'cross' ? '✕' : zoneShape === 'cone' ? '🔺' : zoneShape === 'ring' ? '◯' : zoneShape === 'line' ? '▬' : '▭',
        segment: { key: 'zoneShape', cur: zoneShape, hiddenId: 's-zone-shape', opts: [['rect', '▭', '#4f8cff'], ['cross', '✕', '#a855f7'], ['cone', '🔺', '#f59e42'], ['ring', '◯', '#22c38e'], ['line', '▬', '#e8b84b']] } });
  }
  // Dispersion : répète l'effet (1 + nDisp). Avec Amp → N zones ; seule → N cibles.
  if (has('Dispersion') && !isRegen)
    lines.push({ slot: 'zone', id: 'disp', icon: '🎯' });         // valeur calculée (poses/cibles)

  // 7 · Invocation générique (hors combos Sentinelle / Arme invoquée)
  // Invocation : config repliée derrière « régler » (pas de scroll imposé) + compactée.
  if (anyInvoc && !sentinelle && !summonedWeapon)
    lines.push({ slot: 'inv', id: 'inv', icon: '🐾', invocationConfig: true, slots: ['s-invocation-section'] });

  // 8 · Déclenchement (mode de lancer)
  if (has(ACTION_RUNE))
    lines.push({ slot: 'trig', id: 'trig', icon: '⚡',
      segment: { key: 'actionMode', cur: actionMode, hiddenId: 's-action-mode', opts: [['reaction', 'Réaction', '#ec4899'], ['action_bonus', 'Action bonus', '#22c38e']] } });

  // 9 · Modificateurs (chips read-only)
  const chips = [];
  if (has('Chance')) chips.push('Chance');
  if (has('Concentration')) chips.push('Concentration');
  if (chips.length) lines.push({ slot: 'mods', id: 'mods', icon: '✦', chips });

  return lines;
}

// ── Protection : icônes + options de mode par rune ──
const PROT_ICON = { ca: '🛡️', soin: '💚', mana: '💙', reduction: '🪨' };
const PROT_OPTS = [['ca', 'CA', '#4f8cff'], ['soin', 'Soin', '#22c38e'], ['mana', 'PM', '#8b5cf6'], ['reduction', 'Réduction', '#a16207']];
// Un seul jet de restauration par sort : Soin et PM s'excluent entre runes.
function _protOpts(protModes, idx) {
  const other = protModes.find((m, j) => j !== idx && (m === 'soin' || m === 'mana'));
  return PROT_OPTS.filter(([v]) => !(other && (v === 'soin' || v === 'mana') && v !== other));
}

// ── Actions déléguées existantes pour les segments de mode (registre VTT/actions) ──
const LINE_NAMES = {
  dmg:'Dégâts', hit:'Toucher', prot:'Protection', soin:'Soin', regen:'Régénération',
  ench:'Enchantement', summon:'Invocation', affl:'Affliction', amp:'Amplification', deplmode:'Déplacement',
  deplswap:'Échange', shape:'Forme', disp:'Dispersion', inv:'Invocation', trig:'Déclenchement', light:'Lumière',
};
const SHAPES = { rect:'Carré', cross:'Croix', cone:'Cône', ring:'Anneau', line:'Ligne' };
const SEG_ACTION = {
  protMode:  '_selectProtMode',
  protModeAt: '_selectProtModeAt',
  afflMode:  '_selectAfflictionMode',
  ampMode:   '_selectAmpMode',
  deplMode:  '_selectDeplMode',
  deplSwap:  '_selectDeplSwap',
  zoneShape: '_selectZoneShape',
  actionMode:'_selectActionMode',
};

/**
 * Rendu PUR des lignes de la fiche « lire = régler » à partir de computeSheetLines.
 * Les VALEURS sont fournies par `ctx` (calculées au rendu par buildLineCtx, impur) :
 *   ctx[id] = { value, text?, source?, color?, current?, placeholder?, statHtml?,
 *               selectHtml?, extraHtml?, note?, chipLabels? }
 * `tuned` = Set des ids dont le tiroir « régler » est ouvert. Aucun id lu par
 * `_buildSortFromDOM` n'est inventé : les inputs d'override gardent `override.fieldId`
 * / `override.statId`, les selects gardent `select.hiddenId`.
 * @returns {string} HTML de l'intérieur du conteneur de lignes.
 */
export function renderSheetLines(lines = [], ctx = {}, tuned = new Set(), opts = {}) {
  // readonly : aperçu visuel (valeurs + segments interactifs) SANS les tiroirs
  // « régler ». Sinon (édition), les tiroirs utilisent des PROXYS (data-ovr /
  // data-statproxy) qui écrivent dans les vrais inputs cachés du store — jamais
  // d'id dupliqué — et des SLOTS (data-slot) où l'on RELOCALISE les contrôles
  // complexes (états, invocation) du store (relocation gérée au rendu, impur).
  const readonly = !!opts.readonly;
  if (!lines.length) {
    return `<div class="ln-none"><b>Aucun effet pour le moment</b>`
      + `Sélectionne un type ou ajoute une rune pour régler ses effets.</div>`;
  }
  return lines.map((l) => {
    const c = ctx[l.id] || {};
    const label = l.runeIdx ? 'Protection ' + (l.runeIdx + 1) : l.title || LINE_NAMES[l.id] || l.id;
    if (l.id === 'mods') {
      const chips = (l.chips || []).map((k) => `<span data-mod="${_esc(k)}">${_esc((c.chipLabels && c.chipLabels[k]) || k)}</span>`).join('');
      return `<div class="ln mods" data-line="mods"><div class="ln-b">${chips}</div></div>`;
    }
    const seg = l.segment
      ? `<div class="seg" role="group" aria-label="Mode · ${_esc(label)}">${l.segment.opts.map(([v, lbl, col]) =>
          `<button type="button" class="sg${v === l.segment.cur ? ' on' : ''}" style="--c:${col || 'var(--gold)'}" data-action="${SEG_ACTION[l.segment.key] || ''}" data-val="${_esc(v)}" aria-pressed="${v === l.segment.cur}">${_esc(l.id === 'shape' ? SHAPES[v] || lbl : lbl)}</button>`).join('')}</div>`
      : '';
    const hasDrawer = c.canTune !== false && !!(l.override || l.slots?.length);
    const isTuned = hasDrawer && tuned.has(l.id);
    const adj = (!readonly && hasDrawer)
      ? `<button type="button" class="adj${isTuned ? ' on' : ''}" data-action="_toggleLineTune" data-line="${_esc(l.id)}" aria-expanded="${isTuned}">${isTuned ? 'Fermer' : 'Régler'}</button>`
      : '';
    let tune = '';
    if (!readonly && isTuned) {
      let inner = '';
      if (l.override) {
        const o = l.override;
        if (!o.statOnly) inner += `<label>Base</label><input class="tun-in" aria-label="Formule · ${_esc(label)}" data-ovr="${_esc(o.fieldId)}" value="${_esc(c.current || '')}" placeholder="${_esc(c.placeholder || c.value || '')}">`;
        if (o.toucherId) inner += `<label>Toucher</label><select class="tun-sel" aria-label="Toucher" data-statproxy="${_esc(o.toucherId)}" data-change="_syncSpellStatProxy">${c.toucherHtml || ''}</select>`;
        if (o.statId)   inner += `<label>${_esc(o.statLabel || (o.toucherId ? 'Dégâts' : 'Stat'))}</label><select class="tun-sel" aria-label="${_esc(o.statLabel || label)}" data-statproxy="${_esc(o.statId)}" data-change="_syncSpellStatProxy">${c.statHtml || ''}</select>`;
        if (!o.statOnly) inner += `<button type="button" class="rst" data-action="_lineTuneAuto" data-ovr="${_esc(o.fieldId)}" data-line="${_esc(l.id)}" title="Revenir à la formule calculée">Auto</button>`;
      }
      // Slots de relocation (états, invocation…) : conteneurs déplacés depuis le store.
      if (l.slots) for (const sid of l.slots) inner += `<span class="cs-forge-slot" data-slot="${_esc(sid)}"></span>`;
      if (inner) tune = `<div class="tun">${inner}</div>`;
    }
    // Slots INLINE : contrôles complexes (sélecteur d'état, config d'invocation)
    // affichés DIRECTEMENT sous la ligne (pas derrière « régler »), relocalisés
    // depuis le store comme les slots de tiroir.
    const inlineSlots = (!readonly && l.inlineSlots && l.inlineSlots.length)
      ? `<div class="ln-slots">${l.select ? `<em class="ln-slots-lbl">${_esc(l.select.label)}</em>` : ''}${l.inlineSlots.map((sid) => `<span class="cs-forge-slot" data-slot="${_esc(sid)}"></span>`).join('')}</div>`
      : '';
    const note = c.note ? `<div class="ln-note">${c.note}</div>` : '';
    return `<div class="ln${l.sub ? ' sub' : ''}" data-line="${_esc(l.id)}" style="--c:${c.color || 'var(--gold)'}">`
      + `${c.diagram || ''}`
      + `<div class="ln-b"><span class="ln-name">${_esc(label)}</span><b class="${c.text ? 'tx' : ''}">${_esc(c.value || '—')}</b><s>${_esc(c.source || '')}</s></div>`
      + `<div class="ln-c">${seg}${adj}</div>`
      + `${inlineSlots}${tune}${l.mastery ? (opts.masteryHtml || '') : ''}${note}`
      + `</div>`;
  }).join('');
}
