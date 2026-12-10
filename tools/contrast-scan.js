// ══════════════════════════════════════════════════════════════════════════════
// CONTRASTE RÉEL DES TEXTES, DANS LES DEUX THÈMES — snippet de console.
//
// À coller dans la console du navigateur, sur la page à contrôler. Renvoie, pour
// le thème jour puis le thème nuit, les textes visibles dont le contraste avec
// leur fond réel est sous 4.5:1 (3:1 pour un gros texte), avec la couleur, le
// fond calculé et un extrait du texte. Rien n'est écrit ni enregistré.
//
// Chargé par <script src="tools/contrast-scan.js"> (la CSP refuse eval), il
// expose aussi globalThis.contrastScan(racine?) : mesure limitée à un sous-arbre
// (sélecteur ou élément), pour contrôler un composant monté à la main.
//
// Pourquoi pas un simple compte de hex (`node tools/css-tokens.mjs`) : un fond
// de nuit peut être écrit en rgba(), hérité d'une variable locale ou d'un
// repli var(--x, #hex) ; seul le rendu dit si un texte est lisible.
//
// Précautions intégrées :
// - transitions et animations coupées pendant la mesure (dans un onglet en
//   arrière-plan elles restent figées sur leur valeur de départ) ; le sélecteur
//   :is(#…, *) a la spécificité d'un id, il bat les `transition … !important` ;
// - ancêtre invisible (opacity 0, visibility hidden : modale fermée) ignoré ;
// - texte sans lettre ni chiffre (emoji, ✕, ›) ignoré : sa couleur ne compte pas ;
// - texte posé sur une image ou un dégradé ignoré (fond non calculable) : à
//   regarder à l'œil.
// ══════════════════════════════════════════════════════════════════════════════
(globalThis.contrastScan = (scope) => {
  const root = typeof scope === 'string' ? document.querySelector(scope) : (scope || document.body);
  const parse = c => {
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
    return { r, g, b, a };
  };
  const lum = ({ r, g, b }) => {
    const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const blend = (top, under) => ({
    r: top.r * top.a + under.r * (1 - top.a),
    g: top.g * top.a + under.g * (1 - top.a),
    b: top.b * top.a + under.b * (1 - top.a),
    a: 1,
  });
  const hidden = el => {
    for (let n = el; n && n !== document.documentElement; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (+cs.opacity === 0 || cs.visibility === 'hidden' || cs.display === 'none') return true;
    }
    return false;
  };
  const backgroundOf = el => {
    const layers = [];
    for (let n = el; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage !== 'none') return null; // image ou dégradé : fond non calculable
      const c = parse(cs.backgroundColor);
      if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; }
    }
    return layers.reverse().reduce((acc, layer) => blend(layer, acc), { r: 255, g: 255, b: 255, a: 1 });
  };
  const measure = () => {
    const out = new Map();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let t; (t = walker.nextNode());) {
      if (!/[\p{L}\p{N}]/u.test(t.nodeValue)) continue;
      const el = t.parentElement;
      if (!el || el.closest('script,style,svg,canvas')) continue;
      const box = el.getBoundingClientRect();
      if (!box.width || !box.height || hidden(el)) continue;
      const cs = getComputedStyle(el);
      const fg = parse(cs.color);
      const bg = backgroundOf(el);
      if (!fg || !bg) continue;
      const a = lum(blend(fg, bg)); const b = lum(bg);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      const size = parseFloat(cs.fontSize);
      const big = size >= 18.66 || (size >= 14 && +cs.fontWeight >= 700);
      if (ratio >= (big ? 3 : 4.5)) continue;
      const key = el.tagName.toLowerCase()
        + (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).join('.') : '');
      if (!out.has(key)) {
        out.set(key, `${ratio.toFixed(2)}  ${key}  texte ${cs.color}  fond rgb(${Math.round(bg.r)},${Math.round(bg.g)},${Math.round(bg.b)})  «${t.nodeValue.trim().slice(0, 28)}»`);
      }
    }
    return [...out.values()].sort();
  };
  const html = document.documentElement;
  const initial = html.getAttribute('data-theme');
  const freeze = document.createElement('style');
  freeze.textContent = ':is(#__contrast_scan, *), :is(#__contrast_scan, *)::before, :is(#__contrast_scan, *)::after'
    + ' { transition: none !important; animation: none !important; }';
  document.head.append(freeze);
  const run = theme => {
    if (theme) html.setAttribute('data-theme', theme); else html.removeAttribute('data-theme');
    void document.body.offsetHeight;
    return measure();
  };
  const result = { jour: run('light'), nuit: run(null) };
  if (initial) html.setAttribute('data-theme', initial); else html.removeAttribute('data-theme');
  void document.body.offsetHeight;
  freeze.remove();
  return result;
})();
