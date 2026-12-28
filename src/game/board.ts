// Where every square is. Units are squares; the board spans 0..size both ways.
import { goal, lastTrackStep, trackSquare, YARD, type Size } from './rules';

export interface Point { x: number; y: number }
export interface Square extends Point { rot: number }
export interface Board {
  arms: 4 | 6;
  size: number;
  track: Square[];
  home: Square[][];
  yards: (Point & { r: number })[];
  goal: Point[];
  /** Direction, in radians, along which finished tokens line up. */
  goalAngle: number[];
}

export const HEX_CORE = 1.5 * Math.sqrt(3);
/** A point given from the centre of the six-armed board, turned by deg. */
export function hexPoint(x: number, y: number, deg: number): Square {
  const a = (deg * Math.PI) / 180;
  return { x: 10 + x * Math.cos(a) - y * Math.sin(a), y: 10 + x * Math.sin(a) + y * Math.cos(a), rot: deg };
}

function classic(): Board {
  const track: Square[] = [];
  const at = (c: number, r: number): Square => ({ x: c + 0.5, y: r + 0.5, rot: 0 });
  // One quarter, starting on red's start square, then turned three times.
  const quarter = [[1, 6], [2, 6], [3, 6], [4, 6], [5, 6], [6, 5], [6, 4], [6, 3], [6, 2], [6, 1], [6, 0], [7, 0], [8, 0]];
  for (let q = 0; q < 4; q++) for (const [c, r] of quarter) {
    let p = [c, r];
    for (let i = 0; i < q; i++) p = [14 - p[1], p[0]];
    track.push(at(p[0], p[1]));
  }
  const line = [1, 2, 3, 4, 5];
  return {
    arms: 4, size: 15, track,
    home: [line.map(k => at(k, 7)), line.map(k => at(7, k)), line.map(k => at(14 - k, 7)), line.map(k => at(7, 14 - k))],
    yards: [[3, 3], [12, 3], [12, 12], [3, 12]].map(([x, y]) => ({ x, y, r: 2.25 })),
    goal: [[6.75, 7.5], [7.5, 6.75], [8.25, 7.5], [7.5, 8.25]].map(([x, y]) => ({ x, y })),
    goalAngle: [1, 0, 1, 0].map(q => (q * Math.PI) / 2),
  };
}

function hex(): Board {
  const seats = [0, 1, 2, 3, 4, 5], track: Square[] = [];
  const cell = (arm: number, col: number, k: number) => hexPoint(col, -(HEX_CORE + k + 0.5), (arm % 6) * 60);
  for (const i of seats) {
    for (let k = 4; k >= 0; k--) track.push(cell(i, 1, k));
    for (let k = 0; k <= 5; k++) track.push(cell(i + 1, -1, k));
    track.push(cell(i + 1, 0, 5), cell(i + 1, 1, 5));
  }
  return {
    arms: 6, size: 20, track,
    home: seats.map(i => [4, 3, 2, 1, 0].map(k => cell(i, 0, k))),
    yards: seats.map(i => ({ ...hexPoint(0, -7.35, i * 60 + 30), r: 1.85 })),
    goal: seats.map(i => hexPoint(0, -1.65, i * 60)),
    goalAngle: seats.map(i => (i * Math.PI) / 3),
  };
}

const CLASSIC = classic(), HEX = hex();
export const boardFor = (size: Size): Board => (size === 6 ? HEX : CLASSIC);

export function yardSlots(y: Board['yards'][number]): Point[] {
  const d = y.r * 0.42;
  return [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([a, b]) => ({ x: y.x + a * d, y: y.y + b * d }));
}

/** Centre of the spot a token stands on. */
export function spot(size: Size, seat: number, token: number, steps: number): Point {
  const b = boardFor(size);
  if (steps === YARD) return yardSlots(b.yards[seat])[token];
  if (steps === goal(size)) return b.goal[seat];
  const sq = trackSquare(size, seat, steps);
  return sq === null ? b.home[seat][steps - lastTrackStep(size) - 1] : b.track[sq];
}
