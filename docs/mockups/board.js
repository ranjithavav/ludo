// Board geometry + SVG drawing. Used by the mockup; the real game can reuse it.
const COLORS = {
  red:    {base:'#e2263b', light:'#ff8a8f', dark:'#8f0d20', mark:'★'},
  green:  {base:'#12a150', light:'#7be3a0', dark:'#05602c', mark:'♣'},
  yellow: {base:'#f9b810', light:'#ffe58a', dark:'#a86800', mark:'☀'},
  blue:   {base:'#1f74e0', light:'#8cc4ff', dark:'#0b3f8f', mark:'♦'},
  purple: {base:'#8b3fd1', light:'#d0a2ff', dark:'#4d1784', mark:'☾'},
  pink:   {base:'#f0569f', light:'#ffb5d6', dark:'#9c1f5d', mark:'♥'},
};
const IVORY = '#fff8e7', LINE = '#c9ae7c';

// Classic 15x15 board: 52-cell track.
function classic() {
  const t = [], add = (c, r) => t.push({x: c + .5, y: r + .5, rot: 0});
  for (let c = 1; c <= 5; c++) add(c, 6);
  for (let r = 5; r >= 0; r--) add(6, r);
  add(7, 0);
  for (let r = 0; r <= 5; r++) add(8, r);
  for (let c = 9; c <= 14; c++) add(c, 6);
  add(14, 7);
  for (let c = 14; c >= 9; c--) add(c, 8);
  for (let r = 9; r <= 14; r++) add(8, r);
  add(7, 14);
  for (let r = 14; r >= 9; r--) add(6, r);
  for (let c = 5; c >= 0; c--) add(c, 8);
  add(0, 7); add(0, 6);
  const dir = [[1, 0], [0, 1], [-1, 0], [0, -1]], from = [[0, 7], [7, 0], [14, 7], [7, 14]];
  const home = dir.map(([dx, dy], i) => [1, 2, 3, 4, 5].map(k =>
    ({x: from[i][0] + dx * k + .5, y: from[i][1] + dy * k + .5, rot: 0})));
  const yards = [[3, 3], [12, 3], [12, 12], [3, 12]].map(([x, y]) => ({x, y, r: 2.25}));
  const goal = [[6.75, 7.5], [7.5, 6.75], [8.25, 7.5], [7.5, 8.25]].map(([x, y]) => ({x, y}));
  return {n: 4, size: 15, track: t, home, yards, goal, per: 13};
}

// Six-arm board: 78-cell track, still 13 cells per player.
function hex() {
  const C = 10, A = 1.5 * Math.sqrt(3), t = [], home = [], yards = [], goal = [];
  const pt = (x, y, deg) => { const a = deg * Math.PI / 180;
    return {x: C + x * Math.cos(a) - y * Math.sin(a), y: C + x * Math.sin(a) + y * Math.cos(a), rot: deg}; };
  const arm = [0, 1, 2, 3, 4, 5].map(i => (col, k) => pt(col, -(A + k + .5), i * 60));
  for (let i = 0; i < 6; i++) {
    const n = arm[(i + 1) % 6];
    for (let k = 4; k >= 0; k--) t.push(arm[i](1, k));
    for (let k = 0; k <= 5; k++) t.push(n(-1, k));
    t.push(n(0, 5)); t.push(n(1, 5));
    home.push([4, 3, 2, 1, 0].map(k => arm[i](0, k)));
    yards.push({...pt(0, -7.35, i * 60 + 30), r: 1.85});
    goal.push(pt(0, -1.65, i * 60));
  }
  return {n: 6, size: 20, track: t, home, yards, goal, per: 13, pt, A};
}

const poly = (p, extra) => `<polygon points="${p.map(q => q.x + ',' + q.y).join(' ')}" ${extra}/>`;
const star = (x, y, r, fill) => { let p = [];
  for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, q = i % 2 ? r * .45 : r;
    p.push({x: x + q * Math.cos(a), y: y + q * Math.sin(a)}); }
  return poly(p, `fill="${fill}" stroke-linejoin="round"`); };

function cell(c, fill, stroke = LINE) {
  return `<rect x="${c.x - .5}" y="${c.y - .5}" width="1" height="1" rx=".1" fill="${fill}" stroke="${stroke}" stroke-width=".045" transform="rotate(${c.rot} ${c.x} ${c.y})"/>`;
}

function pawn(x, y, color, s = 1, glow = false) {
  const k = COLORS[color];
  return `<g transform="translate(${x} ${y}) scale(${s})">
    ${glow ? `<circle r=".62" cy=".05" fill="#fff" opacity=".55"/><circle r=".62" cy=".05" fill="none" stroke="${k.dark}" stroke-width=".07" stroke-dasharray=".2 .125"/>` : ''}
    <ellipse cx=".07" cy=".32" rx=".44" ry=".19" fill="#000" opacity=".32"/>
    <ellipse cy=".24" rx=".4" ry=".18" fill="${k.dark}"/>
    <ellipse cy=".17" rx=".4" ry=".17" fill="url(#g-${color})"/>
    <path d="M-.27 .15 C-.2 -.05 -.13 -.2 -.12 -.42 L.12 -.42 C.13 -.2 .2 -.05 .27 .15 C.15 .24 -.15 .24 -.27 .15Z" fill="url(#b-${color})"/>
    <ellipse cy="-.4" rx=".2" ry=".07" fill="${k.dark}"/>
    <circle cy="-.6" r=".27" fill="url(#h-${color})"/>
    <ellipse cx="-.09" cy="-.7" rx=".085" ry=".055" fill="#fff" opacity=".85" transform="rotate(-30 -.09 -.7)"/>
  </g>`;
}

const defs = () => `<defs>${Object.entries(COLORS).map(([n, k]) => `
  <radialGradient id="h-${n}" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="${k.light}"/><stop offset=".45" stop-color="${k.base}"/><stop offset="1" stop-color="${k.dark}"/></radialGradient>
  <linearGradient id="b-${n}"><stop offset="0" stop-color="${k.base}"/><stop offset=".35" stop-color="${k.light}"/><stop offset=".6" stop-color="${k.base}"/><stop offset="1" stop-color="${k.dark}"/></linearGradient>
  <linearGradient id="g-${n}"><stop offset="0" stop-color="${k.light}"/><stop offset=".5" stop-color="${k.base}"/><stop offset="1" stop-color="${k.dark}"/></linearGradient>
  <radialGradient id="y-${n}" cx=".4" cy=".3" r=".9"><stop offset="0" stop-color="${k.base}"/><stop offset="1" stop-color="${k.dark}"/></radialGradient>`).join('')}
  <linearGradient id="wood" x2="1" y2="1"><stop offset="0" stop-color="#ffd98a"/><stop offset=".3" stop-color="#c98a2e"/><stop offset=".55" stop-color="#f3c469"/><stop offset="1" stop-color="#8a5414"/></linearGradient></defs>`;

// players: [{color, seat, pos:[4]}] pos: -1 yard, 0.. steps, last = goal. glow: [seat, tokenIndex]
function drawBoard(b, seats, players, glow = []) {
  const col = i => COLORS[seats[i]], L = b.track.length, last = L + 4;
  let s = defs();
  if (b.n === 4) {
    s += `<rect x="-.55" y="-.55" width="16.1" height="16.1" rx="1.1" fill="url(#wood)"/><rect x="-.12" y="-.12" width="15.24" height="15.24" rx=".7" fill="${IVORY}"/>`;
    [[0, 0], [9, 0], [9, 9], [0, 9]].forEach(([x, y], i) => {
      s += `<rect x="${x + .06}" y="${y + .06}" width="5.88" height="5.88" rx=".6" fill="url(#y-${seats[i]})"/>`; });
  } else {
    const ring = r => Array.from({length: 12}, (_, i) => b.pt(0, -r, i * 30 + 15));
    s += poly(ring(9.62), 'fill="url(#wood)" stroke="url(#wood)" stroke-width=".7" stroke-linejoin="round"');
    s += poly(ring(9.45), `fill="${IVORY}" stroke="${IVORY}" stroke-width=".3" stroke-linejoin="round"`);
    for (let i = 0; i < 6; i++) { // coloured wedge between two arms
      const a = i * 60, m = .12;
      const p = [b.pt(1.5 + m, -(b.A + .22), a), b.pt(1.5 + m, -9.22, a), b.pt(0, -9.5, a + 15), b.pt(0, -9.5, a + 45), b.pt(-1.5 - m, -9.22, a + 60), b.pt(-1.5 - m, -(b.A + .22), a + 60)];
      s += poly(p, `fill="url(#y-${seats[i]})" stroke="${col(i).dark}" stroke-width=".04" stroke-linejoin="round"`);
    }
  }
  b.track.forEach((c, i) => { const st = i % b.per === 0, sf = i % b.per === 8, k = col(Math.floor(i / b.per));
    s += cell(c, st ? k.base : sf ? '#f3e2ba' : IVORY, st ? k.dark : LINE);
    if (st) s += star(c.x, c.y, .34, '#fff'); if (sf) s += star(c.x, c.y, .34, '#b98a35'); });
  b.home.forEach((h, i) => h.forEach(c => s += cell(c, col(i).base, col(i).dark)));
  // centre
  if (b.n === 4) { const o = {x: 7.5, y: 7.5}, q = [{x: 6, y: 9}, {x: 6, y: 6}, {x: 9, y: 6}, {x: 9, y: 9}];
    for (let i = 0; i < 4; i++) s += poly([q[i], q[(i + 1) % 4], o], `fill="url(#y-${seats[i]})" stroke="${IVORY}" stroke-width=".07"`);
  } else for (let i = 0; i < 6; i++) s += poly([b.pt(-1.5, -b.A, i * 60), b.pt(1.5, -b.A, i * 60), b.pt(0, 0, 0)], `fill="url(#y-${seats[i]})" stroke="${IVORY}" stroke-width=".08"`);
  const cx = b.size / 2, cr = b.n === 4 ? .5 : .75;
  s += `<circle cx="${cx}" cy="${cx}" r="${cr}" fill="url(#wood)"/>` + star(cx, cx, cr * .72, '#fff8e7');
  // yards
  const off = b.yards[0].r * .42;
  const slots = y => [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, c]) => ({x: y.x + a * off, y: y.y + c * off}));
  b.yards.forEach((y, i) => {
    s += `<circle cx="${y.x}" cy="${y.y}" r="${y.r}" fill="${IVORY}" stroke="${col(i).light}" stroke-width=".12"/>`;
    slots(y).forEach(p => s += `<circle cx="${p.x}" cy="${p.y}" r=".52" fill="${col(i).base}" opacity=".28"/><circle cx="${p.x}" cy="${p.y}" r=".52" fill="none" stroke="${col(i).dark}" stroke-opacity=".45" stroke-width=".05"/>`);
  });
  // tokens, back to front
  const T = [];
  players.forEach(p => { const goals = p.pos.filter(v => v >= last).length; let g = 0;
    p.pos.forEach((v, j) => { let at, sc = b.n === 4 ? .98 : .98;
      if (v < 0) at = slots(b.yards[p.seat])[j];
      else if (v >= last) { const c = b.goal[p.seat], d = (g++ - (goals - 1) / 2) * .5; const r = (b.n === 4 ? p.seat * 90 - 90 : p.seat * 60) * Math.PI / 180;
        at = {x: c.x + d * Math.cos(r), y: c.y + d * Math.sin(r)}; sc = .62; }
      else at = v <= L - 2 ? b.track[(p.seat * b.per + v) % L] : b.home[p.seat][v - (L - 1)];
      T.push({x: at.x, y: at.y + .06, c: seats[p.seat], sc, gl: glow[0] === p.seat && glow.slice(1).includes(j)}); }); });
  T.sort((a, c) => a.y - c.y).forEach(t => s += pawn(t.x, t.y, t.c, t.sc, t.gl));
  const pad = b.n === 4 ? .6 : -.05;
  return `<svg class="board" viewBox="${-pad} ${-pad} ${b.size + 2 * pad} ${b.size + 2 * pad}" xmlns="http://www.w3.org/2000/svg">${s}</svg>`;
}
