// Fair play without a server. The host runs the game, but every phone can catch it cheating.
//
// Dice: before a roll the host locks in a secret number by showing its hash. Every phone then sends a
// number of its own, and all of them together decide the roll. The host cannot change its secret
// afterwards, and nobody can steer the roll as long as one of the numbers is their own.
// Moves: every phone works out each step from the rules and compares it with what the host says.
import { applyMove, applyRoll, legalMoves, newGame, onlyMove, type GameEvent, type GameState, type Result } from '../game/rules';
import { emptySeats, type Room } from './protocol';
import { hash, sha256 } from './sha256';

/** Shown after a roll, so everyone can work it out again. */
export interface Reveal { secret: string; mixes: [seat: number, mix: string][] }
export type Unfair = 'dice' | 'leftOut' | 'moves' | 'early';

/** Names one roll, so numbers from one can never be used for another. */
export const rollKey = (code: string, round: number, version: number) => `${code}|${round}|${version}`;
export const lock = (key: string, secret: string) => hash(`ludo-lock|${key}|${secret}`);

export function sharedDie(key: string, { secret, mixes }: Reveal): number {
  const all = [...mixes].sort((a, b) => a[0] - b[0]).map(m => m.join(':')).join('|');
  for (let n = 0; ; n++) for (const b of sha256(`ludo-die|${n}|${key}|${secret}|${all}`)) if (b < 252) return (b % 6) + 1; // 252 = 6 * 42, so every face is equally likely
}

/** A roll, and the move that follows by itself when there is no choice. */
export function rolled(state: GameState, die: number): Result {
  const r = applyRoll(state, die), only = onlyMove(r.state);
  if (only === null) return r;
  const m = applyMove(r.state, only);
  return { state: m.state, events: [...r.events, ...m.events] };
}

export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const x = Object.keys(a), y = Object.keys(b);
  return x.length === y.length && x.every(k => k in b && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Does this follow from the game as it was? The dice number itself is checked elsewhere. */
export function follows(before: GameState, after: GameState, events: GameEvent[]): boolean {
  if (!events.length) return same(before, after);
  const first = events[0];
  let right: Result;
  if (before.phase === 'roll' && first.type === 'rolled') right = rolled(before, first.die);
  else if (before.phase === 'move' && first.type === 'moved' && legalMoves(before).includes(first.token)) right = applyMove(before, first.token);
  else return false;
  return same(right.state, after) && same(right.events, events);
}

/** A room update may not touch the game, except to start a new one when the last is over. */
export function roomFollows(before: Room, after: Room): boolean {
  const { game } = after;
  if (after.round === before.round) return same(before.game, game);
  // Playing again keeps everyone who was in the last game.
  if (before.game && before.seats.some((s, i) => !s !== !after.seats[i])) return false;
  return after.round === before.round + 1 && (!before.game || before.game.phase === 'over') && !!game && same(game, newGame(after.size, game.turn, emptySeats(after)));
}

/** A player whose number is missing from this many of their last ten rolls is told. One can simply be late. */
const LEFT_OUT = 4;

/** What one guest's phone remembers while connected to a host. */
export class Referee {
  private key = '';
  private locked = '';
  private out: boolean[] = [];
  /** A host may restate everything only before play goes on, when a newer copy of the game turns up. */
  started = false;
  /** The lock we last answered with our number. */
  answered = '';

  /** The host locked in a secret for the coming roll. False when it swaps one it already gave. */
  promise(key: string, locked: string): boolean {
    if (this.key === key && this.locked !== locked) return false;
    this.key = key;
    this.locked = locked;
    return true;
  }

  /** Checks a roll. `mine` is the number this phone gave, and whether its page was on screen all the while. */
  dice(key: string, die: number, reveal: Reveal | undefined, seat: number, mine: { lock: string; mix: string; shown: boolean }): Unfair | null {
    if (!reveal || this.key !== key || lock(key, reveal.secret) !== this.locked || sharedDie(key, reveal) !== die) return 'dice';
    const used = reveal.mixes.find(m => m[0] === seat)?.[1];
    if (mine.lock !== this.locked) return null;
    if (used !== undefined && used !== mine.mix) return 'dice';
    if (!mine.shown) return null; // nobody waits for a minimised page
    this.out = [...this.out, used === undefined].slice(-10);
    return this.out.filter(Boolean).length >= LEFT_OUT ? 'leftOut' : null;
  }
}
