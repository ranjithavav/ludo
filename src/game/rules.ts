// All Ludo rules. Pure functions: no screen, network or randomness in here.

export type Size = 2 | 4 | 6;
export type Phase = 'roll' | 'move' | 'over';

/** Squares between one player's start square and the next. */
export const PER_PLAYER = 13;
export const TOKENS = 4;
/** Token position while it waits in its yard. */
export const YARD = -1;

export interface Player {
  /** Corner (or arm) of the board this player owns. */
  seat: number;
  /** Steps walked by each token: -1 is the yard, 0 the start square, goal(size) is home. */
  tokens: number[];
}

export interface GameState {
  size: Size;
  players: Player[];
  /** Index into players. */
  turn: number;
  phase: Phase;
  /** The roll waiting to be played, or null while waiting for a roll. */
  die: number | null;
  /** 6s rolled in a row this turn. */
  sixes: number;
  /** Players in finishing order. */
  ranking: number[];
  /** Goes up by one with every roll and every move. */
  version: number;
  /** Players nobody took when the game started without a full room. They are skipped. Left out when there are none. */
  empty?: number[];
}

const isEmpty = (s: GameState, player: number) => !!s.empty?.includes(player);

export type GameEvent =
  | { type: 'rolled'; player: number; die: number }
  | { type: 'noMove'; player: number }
  | { type: 'threeSixes'; player: number }
  | { type: 'moved'; player: number; token: number; from: number; to: number }
  | { type: 'captured'; player: number; token: number; from: number }
  | { type: 'home'; player: number; token: number }
  | { type: 'finished'; player: number; place: number }
  | { type: 'rollAgain'; player: number };

export interface Result { state: GameState; events: GameEvent[] }

/** Arms on the board: 2 players share the classic four-armed board. */
export const arms = (size: Size) => (size === 6 ? 6 : 4);
export const trackLength = (size: Size) => arms(size) * PER_PLAYER;
/** Steps to the last shared square. After it a token turns into its own home column. */
export const lastTrackStep = (size: Size) => trackLength(size) - 2;
/** Steps that bring a token home: the shared squares, then 5 home squares, then the centre. */
export const goal = (size: Size) => lastTrackStep(size) + 6;
export const seatsFor = (size: Size): number[] => (size === 2 ? [0, 2] : Array.from({ length: size }, (_, i) => i));

/** Shared square under a token, or null when it is in a yard, a home column or home. */
export function trackSquare(size: Size, seat: number, steps: number): number | null {
  if (steps < 0 || steps > lastTrackStep(size)) return null;
  return (seat * PER_PLAYER + steps) % trackLength(size);
}

/** Star squares, where nobody can be captured: every start square and the one 8 steps on. */
export const isSafe = (square: number) => square % PER_PLAYER === 0 || square % PER_PLAYER === 8;

export function newGame(size: Size, first = 0, empty: number[] = []): GameState {
  return {
    size,
    players: seatsFor(size).map(seat => ({ seat, tokens: Array(TOKENS).fill(YARD) })),
    turn: first, phase: 'roll', die: null, sixes: 0, ranking: [], version: 0, ...(empty.length && { empty }),
  };
}

/** Checks a game that came from another device before trusting it. */
export function isGame(g: unknown, size: Size): g is GameState {
  const s = g as GameState, int = (n: unknown, min: number, max: number) => Number.isInteger(n) && (n as number) >= min && (n as number) <= max;
  if (typeof s !== 'object' || s === null || s.size !== size || !Array.isArray(s.players) || !Array.isArray(s.ranking)) return false;
  const seats = seatsFor(size), empty = s.empty ?? [];
  // At most one seat may be empty, and nobody plays from it.
  if (s.empty !== undefined && (!Array.isArray(empty) || empty.length !== 1 || size === 2 || !int(empty[0], 0, size - 1) || s.ranking.includes(empty[0]) || s.turn === empty[0]
    || !s.players[empty[0]]?.tokens?.every?.(t => t === YARD))) return false;
  return s.players.length === size
    && s.players.every((p, i) => p?.seat === seats[i] && Array.isArray(p.tokens) && p.tokens.length === TOKENS && p.tokens.every(t => int(t, YARD, goal(size))))
    && int(s.turn, 0, size - 1) && int(s.version, 0, 1e9) && int(s.sixes, 0, 2)
    && s.ranking.length <= size && new Set(s.ranking).size === s.ranking.length && s.ranking.every(r => int(r, 0, size - 1))
    && (s.phase === 'over' ? s.ranking.length === size - empty.length
      : !s.ranking.includes(s.turn) && (s.phase === 'roll' ? s.die === null : s.phase === 'move' && int(s.die, 1, 6) && legalMoves(s).length > 0));
}

/** Tokens the current player may move with the current roll. */
export function legalMoves(s: GameState): number[] {
  const { die } = s;
  if (s.phase !== 'move' || die === null) return [];
  return s.players[s.turn].tokens.flatMap((at, i) =>
    (at === YARD ? die === 6 : at + die <= goal(s.size)) ? [i] : []);
}

const copy = (s: GameState): GameState =>
  ({ ...s, ranking: [...s.ranking], players: s.players.map(p => ({ ...p, tokens: [...p.tokens] })) });

const passTurn = (s: GameState) => {
  do s.turn = (s.turn + 1) % s.players.length; while (s.ranking.includes(s.turn) || isEmpty(s, s.turn));
  s.phase = 'roll'; s.die = null; s.sixes = 0;
};

const rollAgain = (s: GameState, events: GameEvent[]) => {
  s.phase = 'roll'; s.die = null;
  events.push({ type: 'rollAgain', player: s.turn });
};

export function applyRoll(prev: GameState, die: number): Result {
  if (prev.phase !== 'roll') throw new Error('Not waiting for a roll');
  if (!Number.isInteger(die) || die < 1 || die > 6) throw new Error(`Bad roll: ${die}`);
  const s = copy(prev), player = s.turn;
  const events: GameEvent[] = [{ type: 'rolled', player, die }];
  s.version++;
  s.sixes = die === 6 ? s.sixes + 1 : 0;
  if (s.sixes === 3) {
    events.push({ type: 'threeSixes', player });
    passTurn(s);
    return { state: s, events };
  }
  s.die = die;
  s.phase = 'move';
  if (!legalMoves(s).length) {
    events.push({ type: 'noMove', player });
    if (die === 6) rollAgain(s, events); else passTurn(s);
  }
  return { state: s, events };
}

export function applyMove(prev: GameState, token: number): Result {
  if (!legalMoves(prev).includes(token)) throw new Error(`Illegal move: token ${token}`);
  const s = copy(prev), player = s.turn, die = s.die!, me = s.players[player];
  const from = me.tokens[token], to = from === YARD ? 0 : from + die;
  const events: GameEvent[] = [{ type: 'moved', player, token, from, to }];
  let bonus = die === 6;
  s.version++;
  me.tokens[token] = to;

  const square = trackSquare(s.size, me.seat, to);
  if (square !== null && !isSafe(square)) {
    s.players.forEach((other, p) => {
      if (p === player) return;
      other.tokens.forEach((at, t) => {
        if (trackSquare(s.size, other.seat, at) !== square) return;
        other.tokens[t] = YARD;
        events.push({ type: 'captured', player: p, token: t, from: at });
        bonus = true;
      });
    });
  }

  if (to === goal(s.size)) {
    events.push({ type: 'home', player, token });
    bonus = true;
    if (me.tokens.every(at => at === to)) {
      s.ranking.push(player);
      events.push({ type: 'finished', player, place: s.ranking.length });
      if (s.ranking.length === s.players.length - (s.empty?.length ?? 0) - 1) {
        s.ranking.push(s.players.findIndex((_, i) => !s.ranking.includes(i) && !isEmpty(s, i)));
        s.phase = 'over'; s.die = null; s.sixes = 0;
      } else passTurn(s);
      return { state: s, events };
    }
  }
  if (bonus) rollAgain(s, events); else passTurn(s);
  return { state: s, events };
}

/** The token to play when there is no real choice (one option, or tokens on the same spot). */
export function onlyMove(s: GameState): number | null {
  const moves = legalMoves(s), tokens = s.players[s.turn].tokens;
  return moves.length && new Set(moves.map(t => tokens[t])).size === 1 ? moves[0] : null;
}
