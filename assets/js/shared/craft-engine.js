// ══════════════════════════════════════════════════════════════════════════════
// SHARED / CRAFT-ENGINE.JS — Logique PURE du craft génératif d'équipement
// Aucune dépendance, aucun accès Firestore/DOM → testable sous Node.
// Réf. conception : docs/craft-redesign.md
//
// Types d'objet manipulés (clés) :
//   armeCaC · armeDist · armeMagique · armureLegere · armureIntermediaire ·
//   armureLourde · anneau · amulette
// Paliers : 1 | 2 | 3  (★ / ★★ / ★★★ → rareté 1★ / 2★ / 3★)
// Disciplines : forge · confection · orfevre
// ══════════════════════════════════════════════════════════════════════════════

/** Configuration par défaut (surchargée par world/craft_config côté app). */
export const DEFAULT_CRAFT_CONFIG = {
  // Dernier palier directement FABRICABLE. Par défaut 1★ : on ne forge que du
  // commun, toutes les raretés supérieures s'obtiennent par la reforge. Le MJ
  // peut rehausser (jusqu'à ★★★) dans Artisanat › Fabriquer. Les recettes 2★/3★
  // restent définies car la reforge les consomme (cf. reforge.js).
  maxTier: 1,
  // Catégorie d'objet → discipline (éditable par le MJ).
  categorieDiscipline: {
    armeCaC: 'forge', armeDist: 'confection', armeMagique: 'orfevre',
    armureLegere: 'confection', armureIntermediaire: 'confection', armureLourde: 'forge',
    anneau: 'orfevre', amulette: 'orfevre',
  },
  // Discipline → id de compétence (Jets 🎲) ; vide tant que le MJ n'a pas relié.
  disciplineCompetence: { forge: '', confection: '', orfevre: '' },
  ddParPalier:       { 1: 11, 2: 14, 3: 17 },
  quantiteParPalier: { 1: 6,  2: 10, 3: 15 },
  // Part des matériaux rendue en cas d'ÉCHEC. Défaut 0 = perte totale (loot
  // généreux : 2 matériaux par créature). Le MJ peut la remonter (ex. 0.25).
  refundFractionOnFail: 0,
  // Part des matériaux de craft rendue en RECYCLANT un objet (démontage).
  recycleFraction: 0.5,
};

// Emplacement de l'objet → POOL de traits piochables au craft.
// Les 3 slots d'armure partagent un pool commun ('armure') ; arme, anneau et
// amulette restent isolés (cf. décision de conception).
const _TRAIT_POOL = {
  armeCaC: 'arme', armeDist: 'arme', armeMagique: 'arme',
  armureLegere: 'armure', armureIntermediaire: 'armure', armureLourde: 'armure',
  anneau: 'anneau', amulette: 'amulette',
};

const _CFG = (config) => ({ ...DEFAULT_CRAFT_CONFIG, ...(config || {}) });
const _tier = (t) => { const n = parseInt(t, 10); return (n === 1 || n === 2 || n === 3) ? n : null; };

/**
 * Déduit la CATÉGORIE de craft (bucket matériaux/discipline) d'un objet à partir
 * de sa NATURE (+ portée pour les armes), PAS de sa famille. Ainsi une « Épée »
 * physique → 'armeCaC' (bestiaux) et une « Épée » magique → 'armeMagique'
 * (mystiques), sans config par famille.
 *   kind: 'arme'|'armure'|'bijou' · nature: 'physique'|'magique'
 *   ranged: bool (arme à distance) · armorType: libellé type d'armure
 *   bijouSlot: 'Anneau'|'Amulette'…
 */
export function craftCategoryFor({ kind, nature, ranged, armorType, bijouSlot } = {}) {
  const k = String(kind || '').toLowerCase();
  if (k === 'arme' || k === 'weapon') {
    if (String(nature || '').toLowerCase() === 'magique') return 'armeMagique';
    return ranged ? 'armeDist' : 'armeCaC';
  }
  if (k === 'armure' || k === 'armor') {
    const t = String(armorType || '').toLowerCase();
    if (t.includes('lourd')) return 'armureLourde';
    if (t.includes('inter') || t.includes('tann') || t.includes('moyen')) return 'armureIntermediaire';
    return 'armureLegere';
  }
  if (k === 'bijou' || k === 'accessory') {
    return String(bijouSlot || '').toLowerCase().includes('amulet') ? 'amulette' : 'anneau';
  }
  return null;
}

/**
 * Signaux de craft d'un objet d'inventaire (pour déduire sa catégorie) :
 * { kind:'arme'|'armure'|'bijou'|null, nature, ranged, bouclier, mainLibre,
 *   armorType, bijouSlot }.
 */
export function itemCraftSignals(item = {}) {
  const tpl = String(item?.template || '').toLowerCase();
  const fmt = String(item?.format || '');
  if (tpl === 'arme' || /arme|bouclier|baguette|main\s*libre/i.test(fmt)) {
    const m = String(item?.portee || '').replace(',', '.').match(/(\d+(?:\.\d+)?)\s*m/i);
    return {
      kind: 'arme',
      nature: item?.nature || 'physique',
      ranged: !!m && parseFloat(m[1]) > 1.5,
      bouclier: /bouclier/i.test(fmt),
      mainLibre: /main\s*libre/i.test(fmt),
    };
  }
  if (item?.slotArmure) return { kind: 'armure', armorType: item.typeArmure || '' };
  if (item?.slotBijou)  return { kind: 'bijou', bijouSlot: item.slotBijou };
  return { kind: null };
}

/** Catégorie de craft d'un objet d'inventaire (applique bouclier→lourde, main libre→distance). */
export function craftCategoryForItem(item = {}) {
  const s = itemCraftSignals(item);
  // Un « Objet magique » utilise les traits de bijou dans l'Artisan mais ne
  // doit jamais hériter de la recette / discipline des anneaux.
  if (s.kind === 'bijou' && String(s.bijouSlot || '').trim().toLocaleLowerCase('fr') === 'objet magique') return null;
  if (s.kind === 'arme') {
    if (s.bouclier) return 'armureLourde';
    if (s.mainLibre) return 'armeDist';
  }
  return craftCategoryFor(s);
}

/** Recette pure d'une catégorie et d'un palier à partir de la config fournie. */
export function craftRecipeMaterialsFromConfig(type, tier, config = DEFAULT_CRAFT_CONFIG) {
  const cfg = _CFG(config);
  const recipe = cfg?.recipes?.[type]?.[tier];
  if (!recipe?.itemId) return [];
  const fallback = cfg.quantiteParPalier?.[tier] ?? DEFAULT_CRAFT_CONFIG.quantiteParPalier[tier];
  return [{ itemId: String(recipe.itemId), quantite: Math.max(1, parseInt(recipe.quantite, 10) || fallback) }];
}

/** Quantité de matériaux rendue en recyclant (arrondi inférieur). */
export function craftRecycleQty(craftQty, config) {
  const frac = _CFG(config).recycleFraction;
  const f = Number.isFinite(+frac) ? Math.max(0, Math.min(1, +frac)) : 0;
  return Math.floor((parseInt(craftQty, 10) || 0) * f);
}

/** Discipline (forge/confection/orfevre) requise pour fabriquer ce type d'objet. */
export function craftDiscipline(objType, config) {
  return _CFG(config).categorieDiscipline?.[objType] || null;
}

/** Id de compétence (Jets 🎲) associé à la discipline de ce type d'objet ('' si non relié). */
export function craftCompetenceId(objType, config) {
  const cfg = _CFG(config);
  const disc = cfg.categorieDiscipline?.[objType];
  return (disc && cfg.disciplineCompetence?.[disc]) || '';
}

/** DD du jet d'Artisanat pour un palier (1/2/3). */
export function craftDD(tier, config) {
  const t = _tier(tier); if (!t) return null;
  return _CFG(config).ddParPalier?.[t] ?? DEFAULT_CRAFT_CONFIG.ddParPalier[t];
}

/** Quantité de matériaux requise pour un palier (1/2/3). */
export function craftMaterialQty(tier, config) {
  const t = _tier(tier); if (!t) return 0;
  return _CFG(config).quantiteParPalier?.[t] ?? DEFAULT_CRAFT_CONFIG.quantiteParPalier[t];
}

// ── Matériaux liés par le MJ (par itemId) ───────────────────────────────────
// Le MJ lie à chaque recette un ou plusieurs objets-matériaux (par leur itemId
// de boutique) + une quantité. On ne dérive plus de « catégorie » : c'est le
// choix libre du MJ (matériaux bestiaux, cartouches d'encre, peu importe).
// `requirements` = [{ itemId, quantite }].

/** Normalise une liste d'exigences ; quantité par défaut = quantité du palier. */
export function normalizeMaterialRequirements(requirements, tier, config) {
  const defQty = craftMaterialQty(tier, config);
  return (Array.isArray(requirements) ? requirements : [])
    .filter(r => r && r.itemId)
    .map(r => ({ itemId: String(r.itemId), quantite: Math.max(1, parseInt(r.quantite, 10) || defQty) }));
}

/** Nombre d'unités d'un `itemId` présentes dans l'inventaire (1 entrée = 1 unité). */
export function countInventoryItem(inventory, itemId) {
  if (!itemId) return 0;
  return (Array.isArray(inventory) ? inventory : []).filter(it => it && it.itemId === itemId).length;
}

/** Manques face aux exigences : [{ itemId, quantite, possede, manque }] (vide si tout est couvert). */
export function missingMaterials(inventory, requirements) {
  const out = [];
  for (const req of (Array.isArray(requirements) ? requirements : [])) {
    const possede = countInventoryItem(inventory, req.itemId);
    if (possede < req.quantite) out.push({ ...req, possede, manque: req.quantite - possede });
  }
  return out;
}

/** true si l'inventaire couvre toutes les exigences (liste d'{itemId, quantite}). */
export function hasCraftMaterials(inventory, requirements) {
  return missingMaterials(inventory, requirements).length === 0;
}

/**
 * Résout le jet d'Artisanat. `d20` = 1..20, `competenceBonus` = bonus de la
 * compétence de discipline. Retourne { d20, total, dd, success }.
 */
export function resolveCraftRoll(d20, competenceBonus, tier, config) {
  const roll = Math.max(1, Math.min(20, parseInt(d20, 10) || 0));
  const bonus = parseInt(competenceBonus, 10) || 0;
  const dd = craftDD(tier, config);
  const total = roll + bonus;
  return { d20: roll, total, dd, success: dd != null && total >= dd };
}

/**
 * Matériaux rendus en cas d'échec (arrondi inférieur). Par défaut 0 = perte
 * totale ; la fraction est pilotée par `config.refundFractionOnFail`.
 */
export function craftRefundOnFail(quantite, config) {
  const frac = _CFG(config).refundFractionOnFail;
  const f = Number.isFinite(+frac) ? Math.max(0, Math.min(1, +frac)) : 0;
  return Math.floor((parseInt(quantite, 10) || 0) * f);
}

/** Pool de traits ('arme'|'armure'|'anneau'|'amulette') pour un type d'objet. */
export function traitPoolFor(objType) {
  return _TRAIT_POOL[objType] || null;
}

/**
 * Traits piochables pour `objType` au palier `tier`, filtrés depuis `traitsData`
 * (world/craft_traits). Fusionne les 3 slots d'armure via le pool 'armure'.
 */
export function craftableTraits(objType, tier, traitsData) {
  const t = _tier(tier); if (!t) return [];
  const pool = traitPoolFor(objType); if (!pool) return [];
  return (Array.isArray(traitsData) ? traitsData : [])
    .filter(tr => tr && tr.portee === pool && parseInt(tr.tier, 10) === t);
}

/** true si `trait` est autorisé sur `objType` (même pool + même palier). */
export function isTraitAllowed(trait, objType, tier) {
  if (!trait) return false;
  const t = _tier(tier);
  return trait.portee === traitPoolFor(objType) && parseInt(trait.tier, 10) === t;
}

/**
 * Construit l'objet d'inventaire crafté à partir d'un socle de stats (`base`,
 * lu de la console/boutique côté app) + les choix du joueur. Pur : l'appelant
 * fournit `base`, `rarete` (id de rareté du palier) et le `trait` choisi.
 * L'objet produit est une ENTRÉE d'inventaire fraîche (pas un article boutique).
 */
export function buildCraftedItem(base = {}, { name, nature, rarete, trait, author } = {}) {
  const chosen = trait && trait.nom ? trait.nom : (typeof trait === 'string' ? trait.trim() : '');
  const out = {
    ...base,
    nom: (name && String(name).trim()) || base.nom || 'Objet forgé',
    rarete: rarete || base.rarete || '',
    traits: chosen ? [chosen] : [],
    crafted: true,
    craftedBy: author || '',
  };
  if (nature) out.nature = nature;
  delete out.id;        // nouvel objet d'inventaire, pas un article de boutique
  delete out.dispo;     // champs méta boutique non pertinents en inventaire
  delete out.prix;
  // Le socle boutique sert uniquement aux statistiques. Le trait choisi par le
  // joueur provient déjà du pool recyclable et ne doit pas hériter des verrous
  // éventuels de l'article représentatif.
  delete out.noRecycle;
  delete out.nonRecyclableTraits;
  return out;
}

/**
 * Orchestration PURE d'une tentative de craft. Vérifie les matériaux, lance le
 * jet, et renvoie le résultat (objet produit en cas de réussite, remboursements
 * en cas d'échec). N'ÉCRIT RIEN : l'appelant applique ensuite la mutation
 * d'inventaire (consommer `requirements`, ajouter `item`, ou rendre `refunds`).
 *
 * Entrées : inventory, requirements [{itemId,quantite}], d20, competenceBonus,
 * tier, config, base, trait, name, nature, rarete, author.
 * Sortie :
 *   { ok:false, reason:'materials', missing:[…] }            // matériaux manquants
 *   { ok:true, success:true,  roll, item }                   // réussite
 *   { ok:true, success:false, roll, refunds:[{itemId,rendu}] } // échec
 */
export function resolveCraftAttempt({
  inventory, requirements, d20, competenceBonus, tier, config,
  base, trait, name, nature, rarete, author,
} = {}) {
  const maxTier = Math.max(1, Math.min(3, parseInt(_CFG(config).maxTier, 10) || 3));
  if ((parseInt(tier, 10) || 1) > maxTier) return { ok: false, reason: 'tier', maxTier };
  const missing = missingMaterials(inventory, requirements);
  if (missing.length) return { ok: false, reason: 'materials', missing };
  const roll = resolveCraftRoll(d20, competenceBonus, tier, config);
  if (roll.success) {
    return { ok: true, success: true, roll, item: buildCraftedItem(base, { name, nature, rarete, trait, author }) };
  }
  const refunds = (requirements || []).map(r => ({ itemId: r.itemId, rendu: craftRefundOnFail(r.quantite, config) }));
  return { ok: true, success: false, roll, refunds };
}
