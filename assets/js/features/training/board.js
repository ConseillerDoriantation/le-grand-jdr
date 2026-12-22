import { BOARD } from './scenario.js';

const svgImage = (w, h, content) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${content}</svg>`,
);

export function targetImage(ally) {
  return svgImage(96, 96, ally
    ? `<rect width="96" height="96" fill="#143c3c"/>
       <path d="M48 13 77 25v20q0 24-29 38-29-14-29-38V25Z" fill="#256055" stroke="#76e2c3" stroke-width="4"/>
       <path d="M48 30v32M32 46h32" stroke="#bbf7df" stroke-width="10"/>`
    : `<rect width="96" height="96" fill="#47272d"/>
       <circle cx="48" cy="48" r="34" stroke="#ed817c" stroke-width="6" fill="none"/>
       <circle cx="48" cy="48" r="21" stroke="#fdd1c1" stroke-width="6" fill="none"/>
       <circle cx="48" cy="48" r="9" fill="#ed817c"/>`);
}

// Repères au sol et emprise des obstacles. La grille, les murs, les portées
// et les pions restent ceux du VTT, à la même échelle quel que soit le zoom.
export function floorPlan(blocks, cellSize) {
  const { cols: w, rows: h } = BOARD;
  const width = w * cellSize, height = h * cellSize;
  const tiles = blocks.map(({ col, row }) =>
    `<g transform="translate(${col * cellSize} ${row * cellSize})">
      <rect width="${cellSize}" height="${cellSize}" fill="#354354"/>
      <rect x="5" y="5" width="${cellSize-10}" height="${cellSize-10}" fill="url(#hatch)" stroke="#687686"/>
    </g>`).join('');
  const url = svgImage(width, height, `
    <defs>
      <pattern id="joints" patternUnits="userSpaceOnUse" width="${2*cellSize}" height="${2*cellSize}">
        <rect width="${cellSize}" height="${cellSize}" fill="#b9cee4" opacity=".025"/>
        <rect width="${cellSize}" height="${cellSize}" x="${cellSize}" y="${cellSize}" fill="#b9cee4" opacity=".025"/>
      </pattern>
      <pattern id="hatch" patternUnits="userSpaceOnUse" width="12" height="12">
        <path d="M-1 1L1-1 M0 12L12 0 M11 13L13 11" stroke="#8596a8" stroke-opacity=".48" stroke-width="3"/>
      </pattern>
    </defs>
    <rect width="100%" height="100%" fill="#142333"/>
    <rect width="100%" height="100%" fill="url(#joints)"/>
    <g fill="none" stroke="#a1bbd5" stroke-width="2" opacity=".16">
      <rect x="10" y="10" width="${width-20}" height="${height-20}"/>
      <circle cx="50%" cy="50%" r="${cellSize*2}"/>
      <circle cx="50%" cy="50%" r="${cellSize*2-7}"/>
      <path d="M${width/2} 0v${height}M0 ${height/2}h${width}" stroke-dasharray="4 10"/>
    </g>${tiles}`);
  return [{ id:'floor', url, w, h, x:0, y:0, width, height, placementLocked:true }];
}
