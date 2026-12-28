// Fair play: shared dice, and phones that check every move the host reports.
import { expect, it } from 'vitest';
import { rollKey, sharedDie, type Unfair } from '../src/net/fair';
import { hash } from '../src/net/sha256';
import { newSecret } from '../src/net/protocol';
import { applyMove, goal, legalMoves } from '../src/game/rules';
import { expectAlarm, net, Player, run, table } from './table';

/** Plays on for a while, everyone tapping on their turn. */
const playOn = async (all: Player[], steps: number) => {
  for (let i = 0; i < steps && all[0].game!.phase !== 'over'; i++) {
    const g = all[0].game!, p = all[g.turn];
    if (g.phase === 'roll') p.s.roll(); else p.s.move(legalMoves(g)[0]);
    await run(100);
  }
};

it('works out hashes and shared dice correctly', async () => {
  for (const t of ['', 'abc', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'മലയാളം'.repeat(30)]) 
    expect(hash(t)).toBe(Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t))), b => b.toString(16).padStart(2, '0')).join(''));
  const n = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 12000; i++) n[sharedDie(rollKey('ABCDEF', 1, i), { secret: 'a', mixes: [[1, 'b']] }) - 1]++;
  for (const c of n) expect(Math.abs(c - 2000)).toBeLessThan(200);
  // Any one number changes the outcome, and the order they arrive in does not.
  const key = rollKey('ABCDEF', 1, 1), many = new Set(Array.from({ length: 60 }, (_, i) => sharedDie(key, { secret: 's', mixes: [[0, 'x'], [1, String(i)]] })));
  expect(many.size).toBe(6);
  expect(sharedDie(key, { secret: 's', mixes: [[2, 'x'], [1, 'y']] })).toBe(sharedDie(key, { secret: 's', mixes: [[1, 'y'], [2, 'x']] }));
});

it('uses every connected phone in the dice, and stays quiet in an honest game', async () => {
  const seen: number[][] = [];
  net.tamper = m => { if (m.reveal) seen.push(m.reveal.mixes.map((x: [number, string]) => x[0]).sort()); return m; };
  const { all } = await table(4);
  await playOn(all, 40);
  expect(seen.length).toBeGreaterThan(20);
  expect(seen.every(s => String(s) === '1,2,3')).toBe(true);
});

const cheats: [string, Unfair, (m: any, code: string) => any][] = [
  ['changes the number rolled', 'dice', m => { if (m.reveal) { const e = m.events[0]; e.die = (e.die % 6) + 1; } return m; }],
  ['picks its secret after seeing the numbers', 'dice', (m, code) => {
    if (!m.reveal) return m;
    m.reveal.secret = newSecret();
    m.events[0].die = sharedDie(rollKey(code, 1, m.game.version - 1), m.reveal);
    return m;
  }],
  ["swaps a player's number", 'dice', m => { if (m.reveal) m.reveal.mixes = m.reveal.mixes.map((x: [number, string]) => [x[0], newSecret()]); return m; }],
  ['hides how it rolled', 'dice', m => { delete m.reveal; return m; }],
  ['never locks in a secret', 'dice', m => { delete m.lock; return m; }],
  ['moves its own token nearer home', 'moves', m => { if (m.t === 'play') m.game.players[0].tokens[0] = goal(2); return m; }],
  ['changes the board in a room update', 'moves', m => { if (m.t === 'room' && m.room.game) m.room.game.players[0].tokens[1] = 30; return m; }],
  ['sends a token back without a capture', 'moves', m => { if (m.t === 'play' && m.events.length) m.events.push({ type: 'captured', player: 1, token: 0, from: 5 }); return m; }],
  ['restarts the game halfway', 'moves', m => { if (m.t === 'play' && m.game.version > 6) return { t: 'room', room: { ...lastRoom, round: 2 } }; if (m.t === 'room') lastRoom = m.room; return m; }],
];
let lastRoom: any;
it.each(cheats)('catches a host that %s', async (_, kind, cheat) => {
  expectAlarm();
  const { all, code } = await table(2), [a, b] = all;
  expect(b.unfair).toEqual([]);
  net.tamper = m => cheat(m, code);
  a.s.setHidden(false, 1000);
  for (let i = 0; i < 12; i++) {
    const g = a.game!, p = all[g.turn];
    if (g.phase === 'roll') p.s.roll(); else p.s.move(legalMoves(g)[0]);
    if (i === 3) a.s.playAgain();
    if (kind === 'moves' && i === 4) net.pairs.forEach(() => a.s.say('👍'));
    await run(100);
    if (i === 5) (a.s as any).roomChanged();
  }
  expect(b.unfair).toContain(kind);
  expect(b.closed).toBeNull(); // the player decides what to do
  expect(a.unfair).toEqual([]);
});

it('tells a player whose number keeps being left out, or whose turn is cut short', async () => {
  expectAlarm();
  const { all } = await table(2), [a, b] = all;
  net.tamper = m => m;
  const host = a.s as any, real = host.rollNow.bind(host);
  host.rollNow = () => { host.mixes.clear(); real(); };
  await playOn(all, 14);
  expect(b.unfair).toEqual(['leftOut']);
  host.rollNow = real;
  while (a.game!.turn === 0) await playOn(all, 1);
  await run(200);
  if (a.game!.phase === 'roll') host.rollFor(); else host.played(applyMove(a.game!, legalMoves(a.game!)[0]));
  await run(200);
  expect(b.unfair).toEqual(['leftOut', 'early']);
});

it('keeps the game when a page is only out of date', async () => {
  const { all, code } = await table(2), [a, b] = all;
  b.s.suspend();
  await run(300);
  net.tamper = m => (m.t === 'hello' ? { t: 'refused', reason: 'version' } : m);
  b.join(code, b.saved);
  await run(1000);
  expect(b.closed).toBe('version');
  expect(b.saved).not.toBeNull();
  net.tamper = m => m;
  b.join(code, b.saved);
  await run(1000);
  expect(b.status).toBe('online');
  expect(a.closed).toBeNull();
});
