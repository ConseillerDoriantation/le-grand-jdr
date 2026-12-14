// Coordonnées de grille, jamais en pixels d'écran. Un clic seul suffit pour
// marquer une case. Les zones ne changent ni la collision ni la visibilité.
export const MARKER_TYPES = {
  trap:{ name:'Piège', color:'#ff967d', path:'M12 3 2 21h20L12 3z M12 9v5m0 3v.5' },
  way:{ name:'Passage', color:'#6ee4e1', path:'M5 21V4h14v17M3 21h18M8 12h8m-3-3 3 3-3 3' },
  note:{ name:'Note', color:'#e4c4ff', path:'M5 21V4m0 1q4-3 8-1t7 0v10q-3 2-7 0t-8 1' },
};

export function markerBox(from, to, page) {
  const x = Math.floor(from.x);
  const y = Math.floor(from.y);
  const cols = Number(page?.cols) || 24, rows = Number(page?.rows) || 18;
  if (!(x >= 0 && x < cols && y >= 0 && y < rows)) return null;
  const u = Math.min(cols-1, Math.max(0, Math.floor(to.x)));
  const v = Math.min(rows-1, Math.max(0, Math.floor(to.y)));
  return {x:Math.min(x,u), y:Math.min(y,v), w:Math.abs(u-x)+1, h:Math.abs(v-y)+1};
}

export function markerAt(items, point) {
  return items.findLast(m => point.x >= m.x && point.x < m.x + m.w && point.y >= m.y && point.y < m.y + m.h);
}

export function moveMarker(marker, from, to, page) {
  return {
    x:Math.max(0,Math.min((page.cols || 24) - marker.w,marker.x + Math.floor(to.x) - Math.floor(from.x))),
    y:Math.max(0,Math.min((page.rows || 18) - marker.h,marker.y + Math.floor(to.y) - Math.floor(from.y))),
    w:marker.w, h:marker.h,
  };
}

export function readMarkers(data) {
  const markers = [];
  for (const [id,m] of Object.entries(data?.markers || {})) {
    if (!/^[\w-]{1,80}$/.test(id) || !m || !Object.hasOwn(MARKER_TYPES,m.type)) continue;
    const {x,y,w,h,type} = m;
    if (![x,y,w,h].every(Number.isInteger) || x < 0 || y < 0 || w < 1 || h < 1) continue;
    markers.push({id,x,y,w,h,type,label:String(m.label || '').slice(0,100), alert:!!m.alert});
  }
  return markers;
}

export function insideMarker(marker, token) {
  const w = Math.max(1, Number(token.tokenW ?? token.tokenSize) || 1);
  const h = Math.max(1, Number(token.tokenH ?? token.tokenSize) || 1);
  const col = Number(token.col), row = Number(token.row);
  return col < marker.x + marker.w && col + w > marker.x && row < marker.y + marker.h && row + h > marker.y;
}
