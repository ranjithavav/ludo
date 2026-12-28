// Broken and hostile messages must never crash the game, and whatever is accepted must be playable.
import { expect, it } from 'vitest';
import { applyMove, isGame, legalMoves, newGame } from '../src/game/rules';
import { follows, rolled, roomFollows, sharedDie, Referee } from '../src/net/fair';
import { newSecret, parseRoom, parseToGuest, parseToHost, type Room } from '../src/net/protocol';
const junk = [null, undefined, -1, 0, 1, 3, 7, 1e99, NaN, '', 'x', '<img src=x onerror=alert(1)>', [], [3], [[]], {}, { length: 4 }, true, [0, 0], '__proto__'];
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
function spoil(v: any): any { // changes one to three spots anywhere inside
  const o = structuredClone(v);
  for (let n = 1 + Math.floor(Math.random() * 3); n--;) { let at = o; for (let d = 0; d < 8; d++) { const ks = Object.keys(at); if (!ks.length) break; const k = pick(ks); if (typeof at[k] !== 'object' || !at[k] || Math.random() < 0.3) { if (Math.random() < 0.15) delete at[k]; else at[k] = structuredClone(pick(junk)); break; } at = at[k]; } }
  return JSON.parse(JSON.stringify(o)); // as it arrives from the network
}
it('survives broken and hostile messages', () => {
  const seat = (i: number) => ({ id: 'abcdefgh' + i, name: 'P', avatar: 1, online: true, left: false });
  let took = 0, tries = 0;
  for (const size of [2, 4, 6] as const) for (const short of size === 2 ? [false] : [false, true]) {
    const game = newGame(size, 0, short ? [size - 1] : []);
    const room: Room = { code: 'ABCDEF', size, host: 0, round: 1, again: [], paused: false, game, seats: Array.from({ length: size }, (_, i) => (short && i === size - 1 ? null : seat(i))) };
    const reveal = { secret: newSecret(), mixes: [[1, newSecret()]] as [number, string][] }, r = rolled(game, 6);
    const guest = [{ t: 'welcome', seat: 1, room, left: 5, lock: 'a'.repeat(64) }, { t: 'room', room }, { t: 'play', game: r.state, events: r.events, left: 5, reveal, lock: 'a'.repeat(64) }, { t: 'chat', message: { id: 1, seat: 0, text: '👍' } }, { t: 'bye', next: 1 }, { t: 'refused', reason: 'full' }];
    const host = [{ t: 'hi', v: 4, nonce: 'n'.repeat(20) }, { t: 'join', key: 'k'.repeat(50), proof: 'p'.repeat(50), name: 'x', avatar: 1, tab: 't', attempt: 1 }, { t: 'mix', version: 1, mix: newSecret() }, { t: 'move', version: 1, token: 1 }, { t: 'copy', round: 1, game }, { t: 'start' }, { t: 'chat', text: '👍' }];
    for (const m of guest) expect(parseToGuest(m, 'ABCDEF', size)).not.toBeNull();
    for (let i = 0; i < 15000; i++) {
      tries++;
      parseToHost(spoil(pick(host)));
      const m = parseToGuest(spoil(pick(guest)), 'ABCDEF', size);
      if (!m) continue;
      took++;
      if (m.t === 'play') { follows(game, m.game, m.events); if (m.reveal) { sharedDie('k', m.reveal); new Referee().dice('k', 1, m.reveal, 1, { lock: '', mix: '', shown: true }); } }
      if (m.t === 'room' || m.t === 'welcome') roomFollows(room, m.room);
      const g = m.t === 'play' ? m.game : m.t === 'room' || m.t === 'welcome' ? m.room.game : null;
      // Whatever is accepted must be playable without an error.
      if (g) { expect(isGame(g, size)).toBe(true); let s = g; for (let k = 0; k < 6 && s.phase !== 'over'; k++) s = s.phase === 'roll' ? rolled(s, 1 + (k * 5) % 6).state : applyMove(s, legalMoves(s)[0]).state; }
    }
    for (const j of junk) { parseRoom(j, 'ABCDEF'); parseToGuest(j, 'ABCDEF', size); parseToHost(j); }
  }
  expect(took).toBeGreaterThan(tries / 10);
}, 60000);
