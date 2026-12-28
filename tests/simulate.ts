import { applyMove, applyRoll, goal, isGame, isSafe, legalMoves, newGame, trackSquare, YARD, type GameState, type Size } from '../src/game/rules';

function check(s: GameState) {
  const owner = new Map<number, number>();
  s.players.forEach((p, i) => p.tokens.forEach(at => {
    if (!Number.isInteger(at) || at < YARD || at > goal(s.size)) throw Error(`Token off the board: ${at}`);
    const sq = trackSquare(s.size, p.seat, at);
    if (sq === null || isSafe(sq)) return;
    if (owner.has(sq) && owner.get(sq) !== i) throw Error('Two players on one plain square');
    owner.set(sq, i);
  }));
  if (s.phase !== 'over' && s.ranking.includes(s.turn)) throw Error('A finished player has the turn');
  if (s.phase === 'move' && !legalMoves(s).length) throw Error('Stuck: no legal move');
}

/** Plays random games to the end, checking the state after every step. Returns games finished. */
export function simulate(size: Size, games: number, empty: number[] = []): number {
  let seed = size * 7919;
  const rnd = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 2 ** 32) * n); };
  for (let g = 0; g < games; g++) {
    let s = newGame(size, 0, empty);
    do s.turn = rnd(size); while (empty.includes(s.turn));
    for (let n = 0; s.phase !== 'over'; n++) {
      if (n > 20000) throw Error('Game never ends');
      const before = s.version, moves = legalMoves(s);
      s = (s.phase === 'roll' ? applyRoll(s, rnd(6) + 1) : applyMove(s, moves[rnd(moves.length)])).state;
      if (s.version !== before + 1) throw Error('Version skipped');
      check(s);
      if (empty.some(p => s.turn === p || s.ranking.includes(p) || s.players[p].tokens.some(t => t !== YARD))) throw Error('An empty seat took part');
      if (n % 50 === 0 && !isGame(JSON.parse(JSON.stringify(s)), size)) throw Error('Not accepted by other devices');
    }
    if (new Set(s.ranking).size !== size - empty.length) throw Error('Not everyone was ranked');
    if (s.ranking.slice(0, -1).some(p => s.players[p].tokens.some(t => t !== goal(size)))) throw Error('Ranked before finishing');
  }
  return games;
}
