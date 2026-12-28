// A pretend network and players, shared by the tests of online rooms.
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { NetError, type Link, type Net } from '../src/net/link';
import { type Unfair } from '../src/net/fair';
import { identity } from '../src/net/identity';
import { type ChatMessage, type ClosedReason, type Room } from '../src/net/protocol';
import { Session, type Me, type Saved, type Status } from '../src/net/session';
import { type GameEvent, type GameState, type Size } from '../src/game/rules';

/** Pretend network: messages are copied and arrive a little later, like the real one. */
export class FakeNet implements Net {
  rooms = new Map<string, { onLink: (l: Link) => void; onLost: () => void }>();
  /** Lets a test play a cheating host: changes what it sends to guests. */
  tamper: (m: any) => any = m => m;
  pairs = new Set<{ cut: () => void; host: object }>();
  async host(code: string, onLink: (l: Link) => void, onLost: () => void) {
    await null;
    if (this.rooms.has(code)) throw new NetError('taken');
    const entry = { onLink, onLost };
    this.rooms.set(code, entry);
    return { close: () => { if (this.rooms.get(code) === entry) this.rooms.delete(code); } };
  }
  async join(code: string) {
    await null;
    const room = this.rooms.get(code);
    if (!room) throw new NetError('notFound');
    let open = true;
    const make = (): Link => ({ send() {}, close() {}, onMessage() {}, onClose() {} });
    const a = make(), b = make();
    for (const [from, to] of [[a, b], [b, a]]) {
      from.send = m => { const copy = JSON.stringify(from === b ? this.tamper(JSON.parse(JSON.stringify(m))) : m); setTimeout(() => open && to.onMessage(JSON.parse(copy)), 5); };
      from.close = () => setTimeout(() => { if (open) { open = false; to.onClose(); } }, 10);
    }
    const pair = { host: room, cut: () => { open = false; } };
    this.pairs.add(pair);
    room.onLink(b);
    return a;
  }
  /** The host's device dies without a word. */
  kill(code: string) {
    const room = this.rooms.get(code)!;
    this.rooms.delete(code);
    this.pairs.forEach(p => p.host === room && p.cut());
  }
}

export class Player {
  me: Me; s!: Session; room: Room | null = null; game: GameState | null = null; seat = -1; left = 0;
  events: GameEvent[] = []; chat: ChatMessage[] = []; status: Status = 'connecting'; closed: ClosedReason | null = null; saved: Saved | null = null; unfair: Unfair[] = [];
  constructor(private net: Net, name: string) { this.me = { identity: identity(), name, avatar: 0 }; }
  private ev = {
    onRoom: (r: Room, seat: number) => { this.room = r; this.seat = seat; },
    onPlay: (g: GameState, e: GameEvent[], left: number) => { this.game = g; this.events.push(...e); this.left = left; },
    onChat: (m: ChatMessage) => { this.chat.push(m); },
    onStatus: (s: Status) => { this.status = s; },
    onUnfair: (u: Unfair) => { this.unfair.push(u); alarms++; },
    onClosed: (r: ClosedReason) => { this.closed = r; },
    onSave: (s: Saved | null) => { this.saved = s && JSON.parse(JSON.stringify(s)); },
  };
  async create(size: Size) { this.s = await Session.create(this.net, this.me, size, this.ev); return this.room!.code; }
  join(code: string, saved: Saved | null = null) { this.closed = null; this.s = Session.join(this.net, this.me, code, this.ev, saved); return this; }
}

export let net: FakeNet;
let alarms = 0, expected = false;
/** For tests of a cheating host. */
export const expectAlarm = () => { expected = true; };
// An honest game must never raise the alarm, whatever else a test does.
afterEach(() => { expect(expected || !alarms).toBe(true); });
beforeEach(() => { alarms = 0; expected = false; vi.useFakeTimers(); net = new FakeNet(); });
afterEach(() => { vi.useRealTimers(); });
// Signing and checking keys is real background work, so let it finish as the pretend clock moves.
const real = globalThis.setTimeout;
export const run = async (ms: number) => {
  for (let t = 0; t < ms;) {
    const step = Math.min(t < 1000 ? 50 : 500, ms - t); // joining takes several hand-offs, so go finely at first
    await vi.advanceTimersByTimeAsync(step);
    await new Promise(r => real(r, 3));
    t += step;
  }
};
export async function table(size: Size) {
  const all = Array.from({ length: size }, (_, i) => new Player(net, `P${i}`));
  const code = await all[0].create(size);
  for (const p of all.slice(1)) { p.join(code); await run(500); }
  return { all, code };
}
export const same = (all: Player[]) => all.every(p => JSON.stringify(p.game) === JSON.stringify(all[0].game));
