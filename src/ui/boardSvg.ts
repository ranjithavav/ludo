// Draws the board and the tokens as SVG text.
import { boardFor, HEX_CORE, hexPoint, yardSlots, type Point, type Square } from '../game/board';
import { isSafe, PER_PLAYER, seatsFor, type Size } from '../game/rules';

export const COLORS = [
  { name: 'red', base: '#e2263b', light: '#ff8a8f', dark: '#8f0d20', ink: '#fff' },
  { name: 'green', base: '#12a150', light: '#7be3a0', dark: '#05602c', ink: '#fff' },
  { name: 'yellow', base: '#f9b810', light: '#ffe58a', dark: '#a86800', ink: '#3b2400' },
  { name: 'blue', base: '#1f74e0', light: '#8cc4ff', dark: '#0b3f8f', ink: '#fff' },
  { name: 'purple', base: '#8b3fd1', light: '#d0a2ff', dark: '#4d1784', ink: '#fff' },
  { name: 'pink', base: '#f0569f', light: '#ffb5d6', dark: '#9c1f5d', ink: '#3d0a22' },
];
const WHITE = '#fff', LINE = '#b9bec5';

const poly = (p: Point[], attrs: string) =>
  `<polygon points="${p.map(q => `${q.x.toFixed(3)},${q.y.toFixed(3)}`).join(' ')}" ${attrs}/>`;

const star = (x: number, y: number, r: number, fill: string) =>
  poly(Array.from({ length: 10 }, (_, i) => {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, q = i % 2 ? r * 0.45 : r;
    return { x: x + q * Math.cos(a), y: y + q * Math.sin(a) };
  }), `fill="${fill}"`);

const cell = (c: Square, fill: string, stroke = LINE) =>
  `<rect x="${c.x - 0.5}" y="${c.y - 0.5}" width="1" height="1" rx=".1" fill="${fill}" stroke="${stroke}" stroke-width=".045" transform="rotate(${c.rot} ${c.x} ${c.y})"/>`;

const stops = (...s: [number, string][]) => s.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('');
export const DEFS = `<defs>${COLORS.map(k => `
<linearGradient id="p-${k.name}" x1=".1" y1="0" x2=".9" y2=".8">${stops([0, k.light], [0.28, k.base], [0.7, k.base], [1, k.dark])}</linearGradient>
<radialGradient id="y-${k.name}" cx=".4" cy=".3" r=".9">${stops([0, k.base], [1, k.dark])}</radialGradient>`).join('')}
<linearGradient id="rim" x2="0" y2="1">${stops([0, '#f2f4f6'], [1, '#8d949d'])}</linearGradient></defs>`;

/** A map pin with a hole through its head. The tip marks the square it stands on. */
const PIN = 'M0 .3C-.05 .3 -.09 .24 -.14 .15C-.27 -.09 -.42 -.29 -.42 -.53A.42 .42 0 0 1 .42 -.53C.42 -.29 .27 -.09 .14 .15C.09 .24 .05 .3 0 .3Z';
const HOLE = 'M-.19 -.53A.19 .19 0 0 0 .19 -.53A.19 .19 0 0 0 -.19 -.53Z';
export function tokenSvg(seat: number): string {
  const { name, dark, light } = COLORS[seat];
  return `<circle class="ring" cy=".05" r=".62" fill="#fff" fill-opacity=".6" stroke="${dark}" stroke-width=".08" stroke-dasharray=".2 .125"/>
<ellipse cx=".05" cy=".3" rx=".24" ry=".1" opacity=".38"/>
<g class="body"><path d="${PIN}" fill="none" stroke="#fff" stroke-width=".15" stroke-linejoin="round"/><path d="${PIN}${HOLE}" fill="url(#p-${name})" fill-rule="evenodd" stroke="${dark}" stroke-width=".045" stroke-linejoin="round"/>
<path d="M-.19 -.53A.19 .19 0 0 1 .19 -.53" fill="none" stroke="${dark}" stroke-width=".07"/><path d="M-.21 -.44A.23 .23 0 0 0 .1 -.32" fill="none" stroke="${light}" stroke-width=".035" stroke-linecap="round"/>
<path d="M.03 -.86A.33 .33 0 0 1 .31 -.64" fill="none" stroke="#fff" stroke-width=".08" stroke-linecap="round" opacity=".85"/></g>`;
}

/** Turns a drawing into one picture. The browser draws it once instead of keeping track of every shape. */
export const picture = (svg: string, cls: string) => {
  const i = document.createElement('img');
  i.className = cls;
  i.alt = '';
  i.src = `data:image/svg+xml,${encodeURIComponent(svg.includes('xmlns') ? svg : svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '))}`;
  return i;
};

/** Small picture of a board set up for a new game. */
export function previewSvg(size: Size): string {
  const yards = boardFor(size).yards;
  const tokens = seatsFor(size).map(s => yardSlots(yards[s]).map(p => `<g class="token" transform="translate(${p.x} ${p.y + 0.06})">${tokenSvg(s)}</g>`).join('')).join('');
  return boardSvg(size).replace('</svg>', `<style>.ring{display:none}</style>${tokens}</svg>`);
}

const view = (size: Size) => { const b = boardFor(size), pad = b.arms === 4 ? 0.6 : 0; return `viewBox="${-pad} ${-pad} ${b.size + 2 * pad} ${b.size + 2 * pad}"`; };

/** The sheet the tokens move on. It lies over the board, so moving a token never redraws the board. */
export const piecesSvg = (size: Size) => `<svg class="pieces" ${view(size)} role="group" aria-label="Ludo board"><g class="tokens"></g></svg>`;

/** The empty board. */
export function boardSvg(size: Size): string {
  const b = boardFor(size), seats = Array.from({ length: b.arms }, (_, i) => i);
  const yard = (i: number) => `url(#y-${COLORS[i].name})`;
  let s = DEFS;
  if (b.arms === 4) {
    s += `<rect x="-.55" y="-.55" width="16.1" height="16.1" rx="1.25" fill="url(#rim)"/><rect x="-.2" y="-.2" width="15.4" height="15.4" rx=".95" fill="${WHITE}"/>`;
    b.yards.forEach((y, i) => (s += `<rect x="${y.x - 2.94}" y="${y.y - 2.94}" width="5.88" height="5.88" rx=".75" fill="${yard(i)}"/>`));
  } else {
    const ring = (r: number) => Array.from({ length: 12 }, (_, i) => hexPoint(0, -r, i * 30 + 15));
    s += poly(ring(9.62), 'fill="url(#rim)" stroke="url(#rim)" stroke-width=".7" stroke-linejoin="round"');
    s += poly(ring(9.45), `fill="${WHITE}" stroke="${WHITE}" stroke-width=".3" stroke-linejoin="round"`);
    for (const i of seats) {
      const a = i * 60, x = 1.62, inner = -(HEX_CORE + 0.22);
      s += poly([hexPoint(x, inner, a), hexPoint(x, -9.22, a), hexPoint(0, -9.5, a + 15), hexPoint(0, -9.5, a + 45), hexPoint(-x, -9.22, a + 60), hexPoint(-x, inner, a + 60)],
        `fill="${yard(i)}" stroke="${COLORS[i].dark}" stroke-width=".04" stroke-linejoin="round"`);
    }
  }
  b.track.forEach((c, i) => {
    const k = COLORS[Math.floor(i / PER_PLAYER)], start = i % PER_PLAYER === 0;
    s += cell(c, start ? k.base : isSafe(i) ? '#e4e7eb' : WHITE, start ? k.dark : LINE);
    if (isSafe(i)) s += star(c.x, c.y, 0.34, start ? '#fff' : '#767d87');
  });
  b.home.forEach((h, i) => h.forEach(c => (s += cell(c, COLORS[i].base, COLORS[i].dark))));

  const mid = b.size / 2, centre = { x: mid, y: mid };
  const corner = b.arms === 4
    ? (i: number) => [{ x: 6, y: 9 }, { x: 6, y: 6 }, { x: 9, y: 6 }, { x: 9, y: 9 }][i % 4]
    : (i: number) => hexPoint(-1.5, -HEX_CORE, (i % 6) * 60);
  for (const i of seats) s += poly([corner(i), corner(i + 1), centre], `fill="${yard(i)}" stroke="${WHITE}" stroke-width=".08"`);

  b.yards.forEach((y, i) => {
    s += b.arms === 4
      ? `<rect x="${y.x - 2}" y="${y.y - 1.94}" width="4" height="4" rx=".6" fill="${COLORS[i].dark}" opacity=".5"/><rect x="${y.x - 2}" y="${y.y - 2}" width="4" height="4" rx=".6" fill="${WHITE}"/>`
      : `<circle cx="${y.x}" cy="${y.y}" r="${y.r}" fill="${WHITE}" stroke="${COLORS[i].light}" stroke-width=".12"/>`;
    for (const p of yardSlots(y)) s += `<circle cx="${p.x}" cy="${p.y}" r=".55" fill="${COLORS[i].base}" fill-opacity=".55" stroke="${COLORS[i].dark}" stroke-opacity=".45" stroke-width=".05"/>`;
  });
  return `<svg class="board" ${view(size)} aria-hidden="true">${s}</svg>`;
}
