import { describe, expect, it } from 'vitest';
import { applyMove, applyRoll, goal, lastTrackStep, legalMoves, newGame, onlyMove, YARD, type GameState, type Size } from '../src/game/rules';
import { boardFor, spot } from '../src/game/board';
import { rollDie } from '../src/game/dice';

const setup = (size: Size, tokens: number[][], extra: Partial<GameState> = {}): GameState => {
  const s = newGame(size);
  tokens.forEach((t, i) => (s.players[i].tokens = t));
  return { ...s, ...extra };
};
const types = (r: { events: { type: string }[] }) => r.events.map(e => e.type);

describe('rolling', () => {
  it('passes the turn when nothing can move', () => {
    const r = applyRoll(newGame(4), 5);
    expect(types(r)).toEqual(['rolled', 'noMove']);
    expect(r.state).toMatchObject({ turn: 1, phase: 'roll', die: null });
  });
  it('needs a 6 to leave the yard, and a 6 rolls again', () => {
    const r = applyRoll(newGame(4), 6);
    expect(legalMoves(r.state)).toEqual([0, 1, 2, 3]);
    const m = applyMove(r.state, 2);
    expect(m.state.players[0].tokens).toEqual([-1, -1, 0, -1]);
    expect(m.state).toMatchObject({ turn: 0, phase: 'roll', sixes: 1 });
  });
  it('ends the turn on a third 6 in a row, without a move', () => {
    const s = setup(4, [[0, 5, -1, -1]], { sixes: 2 });
    const r = applyRoll(s, 6);
    expect(types(r)).toEqual(['rolled', 'threeSixes']);
    expect(r.state.turn).toBe(1);
    expect(r.state.sixes).toBe(0);
    expect(r.state.players).toEqual(s.players);
  });
  it('counts only 6s in a row', () => {
    const s = setup(4, [[10, 40, -1, -1], [2, -1, -1, -1]], { sixes: 2 });
    expect(applyRoll(s, 4).state.sixes).toBe(0);
  });
  it('gives another roll for a 6 that cannot be used', () => {
    const g = goal(4), r = applyRoll(setup(4, [[g - 2, g, g, g]]), 6);
    expect(types(r)).toEqual(['rolled', 'noMove', 'rollAgain']);
    expect(r.state).toMatchObject({ turn: 0, phase: 'roll' });
  });
  it('refuses rolls and moves out of order', () => {
    expect(() => applyMove(newGame(4), 0)).toThrow();
    expect(() => applyRoll(newGame(4), 7)).toThrow();
    expect(() => applyRoll(applyRoll(newGame(4), 6).state, 3)).toThrow();
  });
});

describe('moving', () => {
  it('needs an exact roll to get home', () => {
    const g = goal(6), s = setup(6, [[g - 3, 10, -1, -1]]);
    expect(legalMoves(applyRoll(s, 4).state)).toEqual([1]);
    const m = applyMove(applyRoll(s, 3).state, 0);
    expect(types(m)).toEqual(['moved', 'home', 'rollAgain']);
    expect(m.state.turn).toBe(0);
  });
  it('captures every opponent token on a plain square and rolls again', () => {
    // Red on step 16 shares its square with green on step 3.
    const m = applyMove(applyRoll(setup(4, [[14, 20, -1, -1], [3, 3, 9, -1]]), 2).state, 0);
    expect(types(m)).toEqual(['moved', 'captured', 'captured', 'rollAgain']);
    expect(m.state.players[1].tokens).toEqual([YARD, YARD, 9, YARD]);
  });
  it('captures nobody on a star', () => {
    // Red on step 21 is on green's star, 8 steps from green's start.
    const m = applyMove(applyRoll(setup(4, [[19, 2, -1, -1], [8, -1, -1, -1]]), 2).state, 0);
    expect(types(m)).toEqual(['moved']);
    expect(m.state.players[1].tokens[0]).toBe(8);
  });
  it('cannot capture inside a home column', () => {
    const at = lastTrackStep(4) + 2;
    const m = applyMove(applyRoll(setup(4, [[at - 1, 3, -1, -1], [at, -1, -1, -1]]), 1).state, 0);
    expect(m.state.players[1].tokens[0]).toBe(at);
  });
  it('ranks a finished player, skips them, and ends with the last one', () => {
    const g = goal(4), done = [g, g, g, g];
    const a = applyMove(applyRoll(setup(4, [[g - 1, g, g, g]]), 1).state, 0);
    expect(a.state).toMatchObject({ ranking: [0], turn: 1, phase: 'roll' });
    const b = applyRoll(setup(4, [done, [1, -1, -1, -1], [2, -1, -1, -1], [-1, -1, -1, -1]], { ranking: [0], turn: 3 }), 2);
    expect(b.state.turn).toBe(1);
    const c = applyMove(applyRoll(setup(2, [[g - 1, g, g, g], [3, -1, -1, -1]]), 1).state, 0);
    expect(c.state).toMatchObject({ phase: 'over', ranking: [0, 1] });
  });
  it('plays by itself only when there is no choice', () => {
    expect(onlyMove(applyRoll(newGame(4), 6).state)).toBe(0);
    expect(onlyMove(applyRoll(setup(4, [[4, -1, -1, -1]]), 6).state)).toBeNull();
    expect(onlyMove(applyRoll(setup(4, [[-1, 4, -1, -1]]), 2).state)).toBe(1);
  });
});

describe.each([2, 4, 6] as Size[])('%i players', size => {
  it('has a connected path from every start square to home', () => {
    for (const { seat } of newGame(size).players) for (let n = 0; n < goal(size) - 1; n++) {
      const a = spot(size, seat, 0, n), b = spot(size, seat, 0, n + 1), d = Math.hypot(a.x - b.x, a.y - b.y);
      expect(d, `seat ${seat} step ${n}`).toBeGreaterThan(0.99);
      expect(d, `seat ${seat} step ${n}`).toBeLessThan(1.42);
    }
    const all = new Set(boardFor(size).track.map(p => `${p.x.toFixed(2)},${p.y.toFixed(2)}`));
    expect(all.size).toBe(size === 6 ? 78 : 52);
  });
});

it('rolls a fair die', () => {
  const n = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 60000; i++) n[rollDie() - 1]++;
  n.forEach(c => expect(Math.abs(c - 10000)).toBeLessThan(600));
});
