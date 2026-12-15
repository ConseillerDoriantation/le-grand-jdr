import { _esc } from '../shared/html.js';
import { pad2 } from '../shared/format.js';
import { storyDay } from './story-reading.js';
import { chapterGrid } from './story-board.js';
import { icon } from './story-icons.js';

const title = m => m.titre || 'Sans titre';
const status = m => m.statut || 'En attente';
const state = m => ({ 'Terminée':'done', 'En cours':'live', 'Échouée':'failed' }[m.statut] || 'wait');
const text = parts => parts.filter(Boolean).map(_esc).join(' · ');
const tag = m => `<span class="sb-status" data-state="${state(m)}">${icon(({done:'check',live:'play',failed:'x',wait:'clock'})[state(m)],13)}${_esc(status(m))}</span>`;
const eye = m => m.visibleJoueurs === false ? `<span class="sb-secret" title="Masquée aux joueurs" aria-label="Masquée aux joueurs">${icon('eyeOff',15)}</span>` : '';
export { tag as storyStatus, eye as storyVisibility };
const tool = (action, label, glyph) => `<button type="button" class="sb-icon" data-sb="${action}" title="${label}" aria-label="${label}">${icon(glyph)}</button>`;

function card(m, ctx, n) {
  const links = ctx.links.get(m.id);
  const related = links.before.length + links.after.length;
  const mine = ctx.mine.has(m.id);
  const metainfo = [m.type === 'event' && 'Événement', storyDay(m.date) || m.lieu];
  return `<button type="button" class="sb-card" data-card="${_esc(m.id)}" data-chapter="${n}" aria-pressed="${m.id === ctx.current.id}"
        aria-label="${text([title(m),status(m),m.axe,'Chapitre ' + n, ...metainfo,mine && 'Ta mission', m.visibleJoueurs === false && 'Masquée'])}" title="${_esc(title(m))}">
      <span class="sb-art">
        ${m.imageUrl ? `<img src="${_esc(m.imageUrl)}" loading="lazy" decoding="async" alt="">` : `<span class="sb-initial">${pad2(n)}</span>`}
        ${eye(m)}
        ${mine ? `<span class="sb-mine">${icon('users',13)} Toi</span>` : ''}
      </span>
      <span class="sb-copy">
        <span class="sb-line">${tag(m)}${related ? `<span class="sb-rel" title="Liens narratifs">${icon('branch',14)}${related}</span>` : ''}</span>
        <strong>${_esc(title(m))}</strong>
        <span class="sb-sub">${text(metainfo)}</span>
        ${ctx.rows.length === 1 && m.description ? `<span class="sb-excerpt">${_esc(String(m.description).trim().replace(/\s+/g,' ').slice(0,230))}</span>` : ''}
      </span>
    </button>`;
}

function lane(axis, ctx) {
  const done = axis.cards.filter(m => state(m) === 'done').length;
  const label = axis.name || 'Sans axe';
  const occupied = ctx.columns.filter(c => axis.cells.has(c.n));
  return `<section class="sb-row" style="--axis:${ctx.color(axis.name)}" aria-label="${_esc(label)}">
    <div class="sb-axis">
      <b title="${_esc(label)}">${_esc(label)}</b>
      <small>${done} / ${axis.cards.length} terminée${done > 1 ? 's' : ''}</small>
    </div>
    ${ctx.columns.map(({n}) => {
      const list = axis.cells.get(n);
      const left = n > occupied[0].n && n <= occupied.at(-1).n;
      const right = n < occupied.at(-1).n && n >= occupied[0].n;
      return `<div class="sb-cell${list?.length>1?" stacked":""}${left?' from':''}${right?' to':''}" data-col="${n}">${list?.map(m => card(m,ctx,n)).join('') || ''}</div>`;
    }).join('')}
  </section>`;
}

function linkList(label, list, ctx) {
  if (!list.length) return '';
  return `<div class="sb-section"><h4>${label}</h4>${list.map(m => `<button class="sb-link" type="button" data-follow="${_esc(m.id)}">
    <i style="--axis:${ctx.color(m.axe)}"></i><span><b>${_esc(title(m))}</b>
    <small>${text([(m.acte || 'Acte I') !== ctx.act ? m.acte || 'Acte I' : 'Ch. ' + pad2(ctx.chapters.get(+m.ordre || 0)), m.axe, status(m)])}</small></span>${icon('arrow')}
  </button>`).join('')}</div>`;
}

function reader(ctx) {
  const m = ctx.current, { before, after } = ctx.links.get(m.id);
  const number = ctx.chapters.get(+m.ordre || 0);
  const groups = m.groupes || [];
  const participants = ctx.portraits(m);
  const sub = [m.lieu && `${icon('pin',14)}${_esc(m.lieu)}`,m.date && `${icon('calendar',14)}${_esc(storyDay(m.date))}`].filter(Boolean);
  return `<article class="sb-reader" style="--axis:${ctx.color(m.axe)}">
    <div class="sb-reader-top">
      <span class="sb-kicker">${text([m.type === 'event' ? 'Événement' : 'Chapitre ' + pad2(number), m.axe])}</span>
      ${tool('prev','Mission précédente','left')}${tool('next','Mission suivante','right')}${tool('close','Refermer l’aperçu','x')}
    </div>
    <div class="sb-body">
      ${m.imageUrl ? `<button type="button" class="sb-cover" data-action="openStoryDetail" data-id="${_esc(m.id)}" aria-label="Ouvrir la fiche de la mission"><img src="${_esc(m.imageUrl)}" alt=""></button>` : ''}
      <div class="sb-heading">${tag(m)}${eye(m)}</div>
      <h2>${_esc(title(m))}</h2>
      ${sub.length ? `<div class="sb-context">${sub.map(x => `<span>${x}</span>`).join('')}</div>` : ''}
      ${m.description ? `<p>${_esc(m.description)}</p>` : ''}
      ${groups.length || participants ? `<div class="sb-section">
        <h4>${groups.length ? groups.length === 1 ? 'Groupe' : 'Groupes' : 'Personnages'}${participants ? `<span class="sb-people">${participants}</span>` : ''}</h4>
        ${groups.map(g => `<div class="sb-group">${_esc(g.nom || 'Groupe')}${g.reussite != null && g.reussite !== '' && Number.isFinite(+g.reussite) ? `<span>${+g.reussite} %</span>` : ''}</div>`).join('')}
      </div>` : ''}
      ${linkList('Découle de', before, ctx)}${linkList('Mène à', after, ctx)}
    </div>
    <footer>
      <button type="button" class="st-btn primary" data-action="openStoryDetail" data-id="${_esc(m.id)}">${icon(ctx.admin ? 'pen' : 'book')}${ctx.admin ? 'Ouvrir et modifier' : 'Voir la mission'}</button>
      ${ctx.table ? `<button type="button" class="st-btn" data-navigate="vtt" data-nav-sub="mission/${_esc(m.id)}" title="Ouvrir la table avec le résumé de cette mission">${icon('play',15)}Table</button>` : ''}
    </footer>
  </article>`;
}

export function boardHtml(ctx) {
  const { columns, rows, live } = ctx;
  const games = new Set(live.map(m => ctx.chapters.get(+m.ordre || 0)));
  const single = rows.length === 1;
  const depth = single ? Math.max(1,...columns.map(column => column.cards.length)) : 1;
  const spread = single && depth > 1 && columns.length === 1;
  const layout = single ? ' sb-linear' + (spread ? ' sb-spread' : '') + (depth === 2 ? ' sb-pairs' : '') + (!rows[0].name ? ' sb-noaxis' : '') + (depth <= 3 ? ' sb-roomy' : '') : '';
  return `<div class="sb-space${layout}${ctx.closed ? ' closed':''}${ctx.peek ? ' peek':''}" style="--depth:${depth};--cols:${columns.length};--card:${ctx.size}px">
    <div class="sb-main">
      <div class="sb-tools">
        <div class="sb-caption"><b>${text([ctx.act])}</b>${ctx.total} mission${ctx.total > 1 ? 's':''}</div>
        ${live.length ? `<button type="button" class="sb-live" data-sb="live" title="Centrer sur les missions en cours">${icon('locate',15)} ${live.length} en cours</button>` : ''}
        <div class="sb-scale">${tool('out','Réduire les cartes','minus')}${tool('fit',spread ? 'Ajuster à l’écran' : 'Ajuster à la largeur','expand')}${tool('in','Agrandir les cartes','plus')}</div>
        <div class="sb-scroll-arrows">${tool('west','Chapitres précédents','left')}${tool('east','Chapitres suivants','right')}</div>
        <button type="button" class="sb-icon sb-reopen" data-sb="show" aria-label="Afficher l’aperçu" title="Afficher l’aperçu">${icon('book')}</button>
      </div>
      <div class="sb-scroll" role="region" aria-label="Carte des missions">
        <div class="sb-chart">
          <div class="sb-ruler" title="Molette ici ou Maj + molette pour parcourir les chapitres"><div class="sb-axis">Axes</div>
            ${columns.map(({n}) => `<div class="sb-col${games.has(n) ? ' now' : ''}" data-n="${n}">Chapitre ${pad2(n)}</div>`).join('')}
          </div>
          ${rows.map(axis => lane(axis,ctx)).join('')}
          <svg class="sb-paths" aria-hidden="true"></svg>
        </div>
      </div>
    </div>
    <aside tabindex="-1" class="sb-panel" aria-label="Aperçu de la mission">${reader(ctx)}</aside>
  </div>`;
}

// Seules les flèches de la sélection sont tracées. Les correspondances entre
// actes et celles hors du filtre restent accessibles dans le volet de lecture.
function drawLinks(root, cards, ctx) {
  const selected = cards.get(ctx.current.id);
  if (!selected) return;
  const svg = root.querySelector('.sb-paths');
  const box = svg.getBoundingClientRect();
  const { before, after } = ctx.links.get(ctx.current.id);
  const links = [...before.map(m => [cards.get(m.id),selected]),...after.map(m => [selected,cards.get(m.id)])];
  const paths = [];
  for (const [from,to] of links) {
    if (!from || !to) continue;
    const a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
    const cx = r => r.x - box.x + r.width / 2;
    const cy = r => r.y - box.y + r.height / 2;
    let d;
    if (Math.abs(cx(a) - cx(b)) < 2) {
      // Même chapitre : les bords des colonnes offrent un couloir libre.
      const x = a.right - box.left + 2;
      d = `M${x} ${cy(a)} h9 V${cy(b)} H${x+3}`;
    } else {
      const dir = Math.sign(cx(b) - cx(a));
      const x = cx(a) + dir * (a.width / 2 + 2);
      const end = cx(b) - dir * (b.width / 2 + 6);
      if (Math.abs(end - x) < a.width) {
        const half = (x + end) / 2;
        d = `M${x} ${cy(a)} H${half} V${cy(b)} H${end}`;
      } else {
        // Dans une pile, le haut de la carte peut tomber au milieu de
        // l'illustration voisine. Longer la limite de la rangée entière.
        let lane = a.top - box.top - 8;
        if (!root.classList.contains('sb-spread')) {
          const row = from.closest('.sb-row').getBoundingClientRect();
          const below = a.y + a.height/2 + b.y + b.height/2 > row.top + row.bottom;
          lane = (below ? row.bottom - 6 : row.top + 6) - box.top;
        }
        d = `M${x} ${cy(a)} h${dir*9} V${lane} H${end-dir*7} V${cy(b)} H${end}`;
      }
    }
    paths.push(`<path d="${d}" marker-end="url(#sb-tip)"/>`);
  }
  svg.innerHTML = paths.length ? `<defs><marker id="sb-tip" viewBox="0 0 8 8" refX="5" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path fill="currentColor" d="M0 0L8 4 0 8z"/></marker></defs>${paths.join('')}` : '';
}

export function bindBoard(root, ctx) {
  const panel = root.querySelector('.sb-panel');
  const scroller = root.querySelector('.sb-scroll');
  const chart = root.querySelector('.sb-chart');
  const cards = new Map(Array.from(root.querySelectorAll('[data-card]'), el => [el.dataset.card, el]));
  const control = key => root.querySelector(`[data-sb="${key}"]`);
  const items = ctx.columns.flatMap(c => c.cards);
  const spread = root.classList.contains('sb-spread');
  const mobile = () => getComputedStyle(panel).position === 'absolute';
  const main = root.querySelector('.sb-main');
  function syncReader(focus = false) {
    const floating = root.classList.contains('peek') && mobile();
    main.inert = floating && panel.offsetWidth >= main.clientWidth;
    if ((floating && focus) || (main.inert && main.contains(document.activeElement))) panel.focus({preventScroll:true});
  }
  const position = () => ({
    id:ctx.current.id, closed:root.classList.contains('closed'), peek:mobile() && root.classList.contains('peek'),
    left:scroller.scrollLeft, top:scroller.scrollTop, read:panel.querySelector('.sb-body').scrollTop,
    width:scroller.clientWidth, height:scroller.clientHeight, size:spread ? ctx.gridSize : ctx.size,
  });
  const colWidth = () => root.querySelector('.sb-col').offsetWidth;
  function refresh() {
    const pos = items.indexOf(ctx.current);
    control('prev').disabled = pos <= 0;
    control('next').disabled = pos >= items.length - 1;
    const rel = ctx.links.get(ctx.current.id);
    const related = new Set([...rel.before,...rel.after].map(m => m.id));
    for (const [key, card] of cards) {
      card.setAttribute('aria-pressed',String(key === ctx.current.id));
      card.classList.toggle('related',related.has(key));
    }
    const now = cards.get(ctx.current.id);
    for (const col of root.querySelectorAll('[data-n]')) col.classList.toggle('selected',col.dataset.n === now.dataset.chapter);
    drawLinks(root,cards,ctx);
  }
  function reveal(center = false) {
    const a = cards.get(ctx.current.id).getBoundingClientRect();
    const area = scroller.getBoundingClientRect();
    const left = area.left + chart.querySelector('.sb-axis').offsetWidth;
    const top = area.top + chart.querySelector('.sb-ruler').offsetHeight;
    if (center || a.x < left || a.right > area.right) scroller.scrollLeft += a.x + a.width/2 - (left + area.right)/2;
    if (a.y < top || a.bottom > area.bottom) scroller.scrollTop += a.y + a.height/2 - (top + area.bottom)/2;
  }
  function change(item, peek = true, center = false) {
    if (!item) return;
    if (peek) {
      root.classList.remove('closed');
      root.classList.add('peek');
    }
    if (item !== ctx.current) {
      ctx.current = item;
      panel.innerHTML = reader(ctx);
    }
    ctx.choose(item.id,root.classList.contains('closed'));
    refresh();
    reveal(center);
    syncReader(peek);
  }
  function close() {
    root.classList.remove('peek');
    root.classList.toggle('closed', !mobile());
    ctx.choose(ctx.current.id,root.classList.contains('closed'));
    syncReader();
    cards.get(ctx.current.id).focus({preventScroll:true});
  }
  function scrollControls() {
    control('west').disabled = scroller.scrollLeft < 1;
    control('east').disabled = scroller.scrollLeft >= scroller.scrollWidth - scroller.clientWidth - 1;
    root.classList.toggle('overflow',scroller.scrollWidth > scroller.clientWidth + 1);
  }
  function sizeGrid(command = '') {
    const cell = chart.querySelector('.sb-cell');
    const style = getComputedStyle(cell);
    const gap = parseFloat(style.columnGap) || 0;
    const w = Math.max(1,scroller.clientWidth - root.querySelector('.sb-axis').offsetWidth - parseFloat(style.paddingLeft) * 2 - 1);
    const h = Math.max(1,scroller.clientHeight - chart.querySelector('.sb-ruler').offsetHeight - parseFloat(style.paddingTop) * 2 - 1);
    const layout = () => chapterGrid(items.length,w,h,gap,Number(ctx.gridSize));
    if (command) {
      const current = layout();
      const columns = current.cols + (command === 'out' ? 1 : -1);
      ctx.gridSize = command === 'fit' ? null : Math.floor((w + gap) / Math.max(1,columns) - gap);
      ctx.resizeGrid(ctx.gridSize);
    }
    const grid = layout();
    cell.style.setProperty('--sb-tiles',grid.cols);
    cell.style.setProperty('--sb-fit-h',(grid.art || 290) + 'px');
    root.classList.toggle('compact',grid.compact);
    control('out').disabled = grid.cols >= grid.max;
    control('in').disabled = grid.cols <= 1;
    if (command) {
      reveal(true);
      drawLinks(root,cards,ctx);
    }
  }
  function zoom(size) {
    ctx.size = Math.min(290,Math.max(120,Math.round(size)));
    root.style.setProperty('--card',ctx.size + 'px');
    root.classList.toggle('compact',ctx.size < 160);
    control('out').disabled = ctx.size <= 120;
    control('in').disabled = ctx.size >= 290;
    ctx.resize(ctx.size);
    reveal(true);
  }
  root.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target || target.disabled) return;
    if (target.dataset.card) {
      if (target.dataset.card === ctx.current.id && !mobile() && !root.classList.contains('closed')) ctx.open(ctx.current.id);
      else change(items.find(m => m.id === target.dataset.card));
      return;
    }
    if (target.dataset.follow) {
      const match = items.find(m => m.id === target.dataset.follow);
      if (match) {
        change(match);
        panel.focus({preventScroll:true});
      }
      else ctx.follow(target.dataset.follow);
      return;
    }
    const key = target.dataset.sb;
    if (key === 'show') change(ctx.current,true,true);
    if (key === 'close') close();
    if (key === 'prev' || key === 'next') {
      change(items[items.indexOf(ctx.current) + (key === 'prev' ? -1 : 1)]);
      const newButton = control(key);
      (newButton.disabled ? control('close') : newButton).focus({preventScroll:true});
    }
    if (key === 'live') change(ctx.live[(ctx.live.indexOf(ctx.current)+1) % ctx.live.length],false,true);
    if (key === 'west' || key === 'east') scroller.scrollLeft += colWidth() * (key === 'west' ? -1 : 1);
    if (spread && ['in','out','fit'].includes(key)) return sizeGrid(key);
    if (key === 'in' || key === 'out') zoom(ctx.size + (key === 'out' ? -30 : 30));
    if (key === 'fit') {
      const available = scroller.clientWidth - root.querySelector('.sb-axis').offsetWidth;
      const gutter = parseFloat(getComputedStyle(root).getPropertyValue('--gutter')) || 0;
      zoom(Math.floor(available / ctx.columns.length - 2 * gutter));
    }
  });
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape' && (!mobile() || root.classList.contains('peek'))) {
      event.preventDefault();
      close();
      return;
    }
    const btn = event.target.closest('[data-card]');
    if (!btn || !['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(event.key)) return;
    event.preventDefault();
    let dest;
    if (event.key === 'Home') dest = items[0];
    else if (event.key === 'End') dest = items.at(-1);
    else {
      const horizontal = ['ArrowLeft','ArrowRight'].includes(event.key);
      const dir = ['ArrowUp','ArrowLeft'].includes(event.key) ? -1 : 1;
      // Les flèches suivent les cellules visibles (même après un zoom) :
      // droite ne descend pas dans une pile au lieu de changer de chapitre.
      const here = btn.getBoundingClientRect();
      let best = Infinity;
      for (const item of items) {
        const card = cards.get(item.id);
        if (card === btn) continue;
        if (horizontal && !spread && card.closest('.sb-row') !== btn.closest('.sb-row')) continue;
        const box = card.getBoundingClientRect();
        const dx = (box.x + box.width/2) - (here.x + here.width/2);
        const dy = (box.y + box.height/2) - (here.y + here.height/2);
        if ((horizontal ? dir*dx : dir*dy) < 1 || (!horizontal && Math.abs(dx) >= 1)) continue;
        if (horizontal && spread && Math.abs(dy) > (here.height+box.height)/3) continue;
        const score = horizontal ? Math.abs(dx) * 10 + Math.abs(dy) : Math.abs(dy);
        if (score < best) { dest = item; best = score; }
      }
    }
    if (!dest) return;
    change(dest,false);
    cards.get(dest.id).focus({preventScroll:true});
  });

  // Attraper la carte avec la souris sans confondre glissement et sélection.
  // Sur écran tactile, le navigateur garde le défilement natif et son inertie.
  let drag = null;
  scroller.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || !e.target.closest('.sb-chart')) return;
    drag = { x:e.clientX, y:e.clientY, id:e.pointerId, ...position() };
  });
  scroller.addEventListener('pointermove', e => {
    if (!drag || drag.id !== e.pointerId || !e.buttons) return;
    const dx = drag.x - e.clientX, dy = drag.y - e.clientY;
    if (!drag.moving && Math.hypot(dx,dy) < 5) return;
    if (!drag.moving) {
      drag.moving = true;
      scroller.setPointerCapture(e.pointerId);
      scroller.classList.add('panning');
    }
    scroller.scrollLeft = drag.left + dx;
    scroller.scrollTop = drag.top + dy;
  });
  scroller.addEventListener('dragstart', e => e.preventDefault());
  const end = () => { drag = null; scroller.classList.remove('panning'); };
  scroller.addEventListener('pointerup', end);
  scroller.addEventListener('pointercancel', end);
  scroller.addEventListener('lostpointercapture', end);
  scroller.addEventListener('scroll',scrollControls,{passive:true});
  scroller.addEventListener('wheel',e => {
    if (e.ctrlKey || e.metaKey || e.deltaX || !e.deltaY || scroller.scrollWidth <= scroller.clientWidth) return;
    if (!e.shiftKey && !e.target.closest('.sb-ruler') && scroller.scrollHeight > scroller.clientHeight + 1) return;
    scroller.scrollLeft += e.deltaY * (e.deltaMode === 1 ? 18 : e.deltaMode === 2 ? scroller.clientWidth : 1);
    e.preventDefault();
  },{passive:false});

  function viewport() { return scroller.clientWidth + ':' + scroller.clientHeight; }
  let previousArea = viewport();
  const observer = new ResizeObserver(() => {
    if (!root.isConnected) { observer.disconnect(); return; }
    if (previousArea !== viewport()) {
      if (spread) sizeGrid();
      previousArea = viewport();
      reveal();
    }
    syncReader();
    scrollControls();
    drawLinks(root,cards,ctx);
  });
  observer.observe(chart);
  observer.observe(scroller);
  if (spread) sizeGrid();
  else {
    root.classList.toggle('compact',ctx.size < 160);
    control('out').disabled = ctx.size <= 120;
    control('in').disabled = ctx.size >= 290;
  }
  refresh();
  if (ctx.scroll) {
    scroller.scrollTop = ctx.scroll.top;
    scroller.scrollLeft = ctx.scroll.left;
    panel.querySelector('.sb-body').scrollTop = ctx.scroll.read;
    if (ctx.scroll.size !== (spread ? ctx.gridSize : ctx.size) || Math.abs(ctx.scroll.width - scroller.clientWidth) > 10
        || Math.abs(ctx.scroll.height - scroller.clientHeight) > 10) reveal();
  } else reveal();
  syncReader();
  scrollControls();
  return { position, stop:() => observer.disconnect() };
}
