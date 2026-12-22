// Prévisualisation d’un jet. Un dé de toucher supplémentaire se somme au
// résultat ; un dé d’effet modifie la quantité, sans passer sous un dé.
export function castNeedsRoll(opt) {
  return !!(opt.isEnchant || ((opt.isCaSort || opt.isUtil) && !opt.isAffliction
    && !opt.mods?.bouclierReactif && !opt._itemAction));
}

// Une seule décision pour la prévisualisation, les dés imposés et le lancer.
// Pour une activation simple, un choix explicite prime sur les états.
export function resolutionMode(opt, requested, conditions = {}, style = {}) {
  const activation = castNeedsRoll(opt);
  const hasAdv = !!(conditions.hasAdv || (!activation && style.hasAdv));
  const hasDis = !!(conditions.hasDis || (!activation && style.hasDis));
  const forced = activation && requested !== 'normal';
  const adv = requested === 'adv' || (!forced && hasAdv);
  const dis = requested === 'dis' || (!forced && hasDis);
  const mode = opt.autoHit || adv === dis ? 'normal' : adv ? 'adv' : 'dis';
  return { mode, hasAdv, hasDis, cancelled:!opt.autoHit && adv && dis };
}

export function techniqueAccuracy(list) {
  return list.reduce((sum, t) => sum + Math.max(-30, Math.min(30, parseInt(t?.attackModifier, 10) || 0)), 0);
}

const sign = n => !n ? '' : n < 0 ? ` − ${Math.abs(n)}` : ` + ${n}`;

export function hitExpression(fixed = 0, extra = 0) {
  return '1d20' + (extra ? `${sign(extra)}d20` : '') + sign(fixed);
}

// Les techniques ajoutent leur propre part après le plancher du coup.
export function effectEstimate(parsed, value, fixed, extra, maximum, onHit = 0) {
  if (!parsed) {
    if (!/^-?\d+$/.test(String(value ?? '').trim())) return { formula:String(value || '—'), range:'' };
    return { formula:String(Math.max(1, Math.max(0,Number(value)) + fixed) + onHit), range:'Valeur fixe' };
  }
  const n = Math.max(1, parsed.n + extra);
  const bonus = fixed + parsed.mod;
  const min = Math.max(1, n + bonus) + onHit;
  const max = Math.max(1, n * parsed.sides + bonus) + onHit;
  const formula = `${n}d${parsed.sides}${sign(bonus + onHit)}`;
  return maximum
    ? { formula:String(max), range:'Maximum · ' + formula }
    : { formula, range:min === max ? String(max) : `${min} à ${max}` };
}

// Le clavier doit respecter les mêmes limites que les boutons +/−.
export function adjustment(input) {
  if (!input) return 0;
  const min = input.min ? Number(input.min) : -99;
  const max = input.max ? Number(input.max) : 99;
  return Math.max(min, Math.min(max, parseInt(input.value, 10) || 0));
}

// Le dé naturel reste celui retenu en avantage/désavantage. Les d20
// additionnels n'interviennent que dans le total, jamais dans le critique.
export function keptNatural(hit,mode) {
  if (!hit.length || hit.some(n=>n==null)) return null;
  return mode==='adv' ? Math.max(...hit) : mode==='dis' ? Math.min(...hit) : hit[0];
}

export function accuracyRoll({autoHit=false,mode='normal',extra=0,simulation}={}, roll=()=>Math.floor(Math.random()*20)+1) {
  if (autoHit) return { first:null, second:null, natural:null, extras:[], delta:0 };
  const first = simulation?.hit?.[0] ?? roll();
  const second = mode==='normal' ? null : simulation?.hit?.[1] ?? roll();
  const natural = keptNatural(second==null?[first]:[first,second],mode);
  const extras = Array.from({length:Math.abs(extra)},(_,i)=>simulation?.extra?.[i] ?? roll());
  const delta = extras.reduce((sum,n)=>sum+(extra<0?-n:n),0);
  return { first, second, natural, extras, delta };
}

// Centre de la carte, et non de la fenêtre complète. Si le pupitre laisse
// peu de hauteur, on utilise d'abord l'espace au-dessus de la carte.
export function resolutionPosition(view, box, screen, offset = null) {
  const within = (value, limit) => Math.round(Math.max(10, Math.min(value, limit - 10)));
  const x = view.left + (view.width - box.width) / 2;
  const bottom = Math.min(screen.height - 10, view.bottom);
  const y = Math.min((view.top + bottom - box.height) / 2, bottom - box.height - 8);
  return {
    left:within(offset?.left ?? x, screen.width - box.width),
    top:within(offset?.top ?? y, screen.height - box.height),
  };
}
