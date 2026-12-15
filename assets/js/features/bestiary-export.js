// Document hors ligne, sans script exécutable ni ressource externe.
import { _esc as esc, plural } from '../shared/html.js';
import { CR_STATS } from '../shared/creature-rules.js';
import { lootChancePercent } from '../shared/loot-draw.js';

const join = parts => parts.filter(Boolean).map(esc).join(' · ');
const lines = values => values.length ? `<ul>${values.map(v => `<li>${v}</li>`).join('')}</ul>` : '';
const section = (name, body) => body ? `<section><h3>${name}</h3>${body}</section>` : '';
const text = value => value ? `<p>${esc(value)}</p>` : '';

// Les deux fragments d’attaques et de défenses sont les mêmes que dans
// l’aperçu MJ, déjà échappés. Tout le reste est du texte de la fiche.
function card({ data:c, rank, attacks, defenses }, index) {
  const subtitle = join([rank,c.niveau && `Niv. ${c.niveau}`,c.type,c.environnement]);
  const values = join([
    c.pvMax && `${c.pvMax} PV`,c.pmMax && `${c.pmMax} PM`,c.ca && `CA ${c.ca}`,
    c.vitesse && `Vitesse ${c.vitesse} m`,c.initiative && `Initiative ${c.initiative}`,
    c.xp && `${c.xp} XP`, `Jeton ${c.tokenW} × ${c.tokenH}`,
  ]);
  const stats = CR_STATS.filter(([k]) => c.stats[k] != null)
    .map(([k,label]) => `<span>${label} <b>${esc(c.stats[k])}</b></span>`).join('');
  const specials = c.actions.map(a => {
    const runes = a.runes?.length ? `Runes : ${a.runes.join(', ')}` : '';
    const details = join([a.mode,a.cout,...a.facts,runes]);
    return `<b>${esc(a.nom || 'Action')}</b>${details ? ' · ' + details : ''}${text(a.effet)}`;
  });
  const traits = c.traits.map(t => `<b>${esc(t.nom || 'Capacité')}</b>${text(t.regle)}${text(t.effet)}`);
  const items = c.butins.map(b => join([b.nom || 'Objet',b.quantite && `× ${b.quantite}`,`${lootChancePercent(b.chance)} %`]));
  if (c.or) items.unshift(`<b>Or</b> · ${esc(c.or)}`);
  return `<article id="fiche-${index}">
    <a class="up" href="#index">Sommaire ↑</a>
    <h2>${esc(c.nom)}${c.cacheJoueurs ? '<small>Masquée aux joueurs</small>' : ''}</h2>
    <div class="meta">${subtitle}</div>
    <strong>${values}</strong><div class="stats">${stats}</div>${text(c.description)}
    ${section('Attaques',lines(attacks.map((html,i) => `<b>${esc(c.armesNaturelles[i].nom || 'Attaque')}</b> · ${html}`)))}
    ${section('Actions et sorts',lines(specials))}
    ${section('Capacités',lines(traits))}
    ${section('Défenses',defenses)}
    ${section('Butin',lines(items))}
  </article>`;
}

export function bestiaryDocument(rows, label, date) {
  const json = JSON.stringify(rows.map(r => r.data),null,1).replace(/</g,'\\u003c');
  const index = rows.map(({data:c},i) => `<a href="#fiche-${i}">${esc(c.nom)}</a>`).join('');
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(label)} · Bestiaire du MJ</title>
<style>
*{box-sizing:border-box}body{max-width:60rem;margin:auto;padding:2rem 5%;font:15px/1.5 system-ui,sans-serif;color:#142432;overflow-wrap:anywhere}
header{margin-bottom:2rem}h1,h2,h3,p{margin:0}a{color:#0a665d;text-underline-offset:.2em}
nav{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,13rem),1fr));gap:.5rem 1rem;margin-top:1rem}
article{border-top:2px solid #263d4f;padding:1.2rem 0 2.2rem;break-inside:avoid}
.up{float:right}small{font-size:.77rem;margin-left:.6em;color:#9e3f40}p,.bst-arme-inf{white-space:pre-wrap}
p{margin-top:.4em}.meta,p{color:#3f5065}.stats{display:flex;flex-wrap:wrap;gap:.45rem 1.4rem;margin:.5rem 0}
h3{margin:.8rem 0 .25rem;padding-bottom:.2em;font-size:.86rem;color:#175658;border-bottom:1px solid #d5dfe6}
ul{list-style:none;padding:0;margin:0}li{margin-bottom:.4rem;break-inside:avoid}
.bst-combat-line{display:flex;justify-content:space-between;gap:1em}.bst-combat-line span{text-align:right}
.bst-arme-dmgv:before,.bst-arme-rng:before,.bst-arme-mag:before,.bst-arme-use:before{content:"· ";color:#465f74}
.bst-eln-fx,.bst-arme-inf{display:block;color:#354864}
pre{white-space:pre-wrap;word-break:break-word}
@media print{body{padding:0;font-size:10pt}nav,details,.up{display:none}header{margin-bottom:.5rem}h2,h3{break-after:avoid}}
</style></head>
<body><header id="index"><h1>${esc(label)}</h1><p>Document du MJ · ${plural(rows.length,'créature')} · ${esc(date)}</p>
<nav aria-label="Sommaire">${index}</nav></header>
${rows.map(card).join('')}
<details><summary>Données structurées (JSON)</summary><pre>${esc(json)}</pre></details>
<script type="application/json" id="bestiaire-data">${json}</script>
</body></html>`;
}
