// What the players' devices say to each other. Everything that arrives is checked before use.
import { canSay } from '../chat/phrases';
import type { Reveal } from './fair';
import { goal, isGame, YARD, type GameEvent, type GameState, type Size } from '../game/rules';

/** Whoever creates the room sits here, and only they can end the game for everyone. */
export const CREATOR = 0;

/** How devices talk. Raise it when old and new pages cannot play together. */
export const PROTOCOL = 4;
/** How games are kept on the device. Raising this loses them, so only when there is no other way. */
export const SAVED = 2;
export const TURN_MS = 30_000;
/** A player who is not connected is not waited for as long. */
export const AWAY_MS = 6_000;
export const NAME_MAX = 14;
export const AVATARS = ['🐯', '🦚', '🐘', '🦊', '🐼', '🦉', '🐵', '🦁'];

export interface Seat {
  /** Hash of that player's public key. Only their device can prove it holds the key, so nobody else can claim the seat. */
  id: string;
  name: string;
  avatar: number;
  online: boolean;
  /** Chose to exit, rather than lost the connection. They may still come back. */
  left?: boolean;
}

export interface Room {
  code: string;
  size: Size;
  /** Same order as the players in the game. */
  seats: (Seat | null)[];
  /** Seat of the player whose device runs the room. */
  host: number;
  game: GameState | null;
  /** Which game this is, counted from 1. */
  round: number;
  /** Seats that asked to play again. */
  again: number[];
  /** Nobody else is here to play with, so the game waits. */
  paused?: boolean;
}

/** With this many players here, the creator may start without waiting for the last seat. */
export const ENOUGH: Record<Size, number> = { 2: 2, 4: 3, 6: 5 };
export const canStart = (room: Room) => !room.game && room.seats.filter(s => s?.online).length >= ENOUGH[room.size];
export const emptySeats = (room: Pick<Room, 'seats'>) => room.seats.flatMap((s, i) => (s ? [] : [i]));

/** `text` is an emoji or the words of a voice clip: see phrases.ts. */
export interface ChatMessage { id: number; seat: number; text: string }

export type ClosedReason = 'notFound' | 'full' | 'started' | 'hostLeft' | 'stopped' | 'elsewhere' | 'version' | 'blocked' | 'offline' | 'unsupported';

export type ToHost =
  /** Starts the introductions, with a fresh number for the host to sign. */
  | { t: 'hi'; v: number; nonce: string }
  | { t: 'join'; key: string; proof: string; name: string; avatar: number; /** Which open page this is, and its how-manieth try. */ tab: string; attempt: number }
  | { t: 'roll'; version: number }
  | { t: 'move'; version: number; token: number }
  | { t: 'chat'; text: string }
  /** A copy of the game that may be newer than a host's saved one. */
  | { t: 'copy'; round: number; game: unknown }
  /** From the creator only: start with a seat empty. */
  | { t: 'start' }
  /** From the creator only: end the game for everyone. */
  | { t: 'stop' }
  /** This player minimised the game, or is back. */
  | { t: 'hidden'; hidden: boolean }
  /** This phone's number for the coming roll. */
  | { t: 'mix'; version: number; mix: string }
  | { t: 'again' } | { t: 'leave' } | { t: 'ping' };

export type ToGuest =
  /** The host proves who it is, and gives a fresh number for the guest to sign. */
  | { t: 'hello'; nonce: string; key: string; proof: string }
  /** `lock` is the hash of the host's secret for the coming roll. See fair.ts. */
  | { t: 'welcome'; seat: number; room: Room; left: number; lock?: string }
  | { t: 'room'; room: Room }
  | { t: 'play'; game: GameState; events: GameEvent[]; left: number; lock?: string; reveal?: Reveal }
  | { t: 'chat'; message: ChatMessage }
  | { t: 'refused'; reason: ClosedReason }
  /** The host is leaving: the room closes if no game is on, otherwise the player in seat `next` takes over. */
  | { t: 'bye'; next?: number } | { t: 'pong' };

/** One line of plain text: no control or text-direction characters, no surrounding spaces. */
export function clean(text: unknown, max: number): string {
  if (typeof text !== 'string') return '';
  // Joiners (U+200C, U+200D) stay: Malayalam letters and family emoji need them.
  const line = text.slice(0, max * 4).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, ' ').trim();
  // Cut between whole characters, never through the middle of an emoji or a Malayalam syllable.
  let out = '';
  for (const { segment } of new Intl.Segmenter().segment(line)) {
    if (out.length + segment.length > max) break;
    out += segment;
  }
  return out.trim();
}

const isInt = (n: unknown, min: number, max: number): n is number => Number.isInteger(n) && (n as number) >= min && (n as number) <= max;

const isMix = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{40}$/.test(s);
const parseLock = (s: unknown) => (typeof s === 'string' && /^[0-9a-f]{64}$/.test(s) ? { lock: s } : {});
function parseReveal(raw: unknown, size: Size): { reveal?: Reveal } {
  const r = raw as Reveal;
  if (typeof r !== 'object' || r === null || !isMix(r.secret) || !Array.isArray(r.mixes) || r.mixes.length > size) return {};
  if (!r.mixes.every(m => Array.isArray(m) && m.length === 2 && isInt(m[0], 0, size - 1) && isMix(m[1])) || new Set(r.mixes.map(m => m[0])).size !== r.mixes.length) return {};
  return { reveal: { secret: r.secret, mixes: r.mixes } };
}
const isText = (s: unknown, min: number, max: number): s is string => typeof s === 'string' && s.length >= min && s.length <= max;

export function parseToHost(raw: unknown): ToHost | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const m = raw as Record<string, unknown>;
  switch (m.t) {
    case 'hi': return isInt(m.v, 0, 1e6) && isText(m.nonce, 16, 80) ? { t: 'hi', v: m.v, nonce: m.nonce } : null;
    case 'join': {
      const name = clean(m.name, NAME_MAX);
      return isText(m.key, 40, 120) && isText(m.proof, 40, 120) && name && isInt(m.avatar, 0, AVATARS.length - 1)
        && typeof m.tab === 'string' && m.tab.length <= 80 && isInt(m.attempt, 1, 1e9)
        ? { t: 'join', key: m.key, proof: m.proof, name, avatar: m.avatar, tab: m.tab, attempt: m.attempt } : null;
    }
    case 'roll': return isInt(m.version, 0, 1e9) ? { t: 'roll', version: m.version } : null;
    case 'move': return isInt(m.version, 0, 1e9) && isInt(m.token, 0, 3) ? { t: 'move', version: m.version, token: m.token } : null;
    case 'chat': return canSay(m.text) ? { t: 'chat', text: m.text } : null;
    case 'hidden': return typeof m.hidden === 'boolean' ? { t: 'hidden', hidden: m.hidden } : null;
    case 'mix': return isInt(m.version, 0, 1e9) && isMix(m.mix) ? { t: 'mix', version: m.version, mix: m.mix } : null;
    case 'copy': return isInt(m.round, 1, 1e9) ? { t: 'copy', round: m.round, game: m.game } : null;
    case 'again': case 'leave': case 'ping': case 'stop': case 'start': return { t: m.t };
    default: return null;
  }
}

/** A room that came from another device, or from this device's storage. Names are cleaned on the way in. */
export function parseRoom(raw: unknown, code: string): Room | null {
  const r = raw as Room;
  if (typeof r !== 'object' || r === null || r.code !== code || ![2, 4, 6].includes(r.size)) return null;
  const last = r.size - 1;
  if (!Array.isArray(r.seats) || r.seats.length !== r.size || !isInt(r.host, 0, last) || !isInt(r.round, 0, 1e9)) return null;
  if (!Array.isArray(r.again) || r.again.length > r.size || !r.again.every(s => isInt(s, 0, last))) return null;
  if (r.game !== null && (!isGame(r.game, r.size) || String(emptySeats(r)) !== String(r.game.empty ?? []))) return null;
  const seats: (Seat | null)[] = [];
  for (const s of r.seats) {
    if (s === null) { seats.push(null); continue; }
    if (typeof s !== 'object' || !isText(s.id, 8, 80) || !isInt(s.avatar, 0, AVATARS.length - 1)) return null;
    seats.push({ id: s.id, name: clean(s.name, NAME_MAX) || 'Player', avatar: s.avatar, online: s.online === true, left: s.left === true });
  }
  return { code, size: r.size, host: r.host, round: r.round, again: r.again, game: r.game, seats, paused: r.paused === true };
}

function isEvent(raw: unknown, size: Size): raw is GameEvent {
  const e = raw as GameEvent;
  if (typeof e !== 'object' || e === null || !isInt(e.player, 0, size - 1)) return false;
  const step = (n: unknown) => isInt(n, YARD, goal(size));
  switch (e.type) {
    case 'rolled': return isInt(e.die, 1, 6);
    case 'noMove': case 'threeSixes': case 'rollAgain': return true;
    case 'moved': return isInt(e.token, 0, 3) && step(e.from) && step(e.to);
    case 'captured': return isInt(e.token, 0, 3) && step(e.from);
    case 'home': return isInt(e.token, 0, 3);
    case 'finished': return isInt(e.place, 1, size);
    default: return false;
  }
}

function parseChat(raw: unknown, size: Size): ChatMessage | null {
  const m = raw as ChatMessage;
  return canSay(m?.text) && isInt(m.id, 1, 1e9) && isInt(m.seat, 0, size - 1) ? { id: m.id, seat: m.seat, text: m.text } : null;
}

const REASONS: ClosedReason[] = ['notFound', 'full', 'started', 'hostLeft', 'stopped', 'elsewhere', 'version', 'blocked', 'offline', 'unsupported'];

/** The host is just another player's device, so what it says is checked as well. */
export function parseToGuest(raw: unknown, code: string, size: Size | null): ToGuest | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const m = raw as Record<string, unknown>, left = isInt(m.left, 0, 600_000) ? m.left : 0;
  switch (m.t) {
    case 'hello': return isText(m.nonce, 16, 80) && isText(m.key, 40, 120) && isText(m.proof, 40, 120) ? { t: 'hello', nonce: m.nonce, key: m.key, proof: m.proof } : null;
    case 'welcome': case 'room': {
      const room = parseRoom(m.room, code);
      if (!room || (size && room.size !== size)) return null;
      if (m.t === 'room') return { t: 'room', room };
      return isInt(m.seat, 0, room.size - 1) && room.seats[m.seat] ? { t: 'welcome', seat: m.seat, room, left, ...parseLock(m.lock) } : null;
    }
    case 'play': return size && isGame(m.game, size) && Array.isArray(m.events) && m.events.length <= 30 && m.events.every(e => isEvent(e, size)) ? { t: 'play', game: m.game, events: m.events, left, ...parseLock(m.lock), ...parseReveal(m.reveal, size) } : null;
    case 'chat': { const message = size && parseChat(m.message, size); return message ? { t: 'chat', message } : null; }
    case 'refused': return REASONS.includes(m.reason as ClosedReason) ? { t: 'refused', reason: m.reason as ClosedReason } : null;
    case 'bye': return size && isInt(m.next, 0, size - 1) ? { t: 'bye', next: m.next } : { t: 'bye' };
    case 'pong': return { t: 'pong' };
    default: return null;
  }
}

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // without I, O, 0 and 1, which look alike
export const CODE_LENGTH = 6;
export const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(CODE_LENGTH)), b => LETTERS[b % 32]).join('');
/** Tidies a typed code, or gives null when it cannot be one. */
export function readCode(text: string): string | null {
  const code = text.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return code.length === CODE_LENGTH && [...code].every(c => LETTERS.includes(c)) ? code : null;
}

export const newSecret = () => Array.from(crypto.getRandomValues(new Uint8Array(20)), b => b.toString(16).padStart(2, '0')).join('');
