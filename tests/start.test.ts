// Starting a game with one seat empty: the creator may, once enough players are here.
import { expect, it } from 'vitest';
import { goal, legalMoves, newGame, type Size } from '../src/game/rules';
import { roomFollows } from '../src/net/fair';
import { parseRoom, type Room } from '../src/net/protocol';
import { net, Player, run, same } from './table';

async function waitingRoom(size: Size, joined: number) {
  const all = Array.from({ length: joined }, (_, i) => new Player(net, `P${i}`)), code = await all[0].create(size);
  for (const p of all.slice(1)) { p.join(code); await run(500); }
  return { all, code };
}
const playOn = async (all: Player[], steps: number) => {
  for (let i = 0; i < steps && all[0].game!.phase !== 'over'; i++) {
    const g = all[0].game!, p = all.find(x => x.seat === g.turn)!;
    if (g.phase === 'roll') p.s.roll(); else p.s.move(legalMoves(g)[0]);
    await run(100);
  }
};

it.each([[2, 1], [4, 2], [6, 4]] as [Size, number][])('does not start a %i-player room with only %i', async (size, joined) => {
  const { all } = await waitingRoom(size, joined);
  all[0].s.start();
  await run(300);
  expect(all.every(p => !p.room!.game)).toBe(true);
});

it.each([[4, 3], [6, 5]] as [Size, number][])('lets only the creator start a %i-player room with %i', async (size, joined) => {
  const { all, code } = await waitingRoom(size, joined);
  await run(5000);
  expect(all[0].room!.game).toBeNull(); // never by itself
  all[1].s.start();
  await run(300);
  expect(all[0].room!.game).toBeNull();
  all[0].s.start();
  await run(300);
  expect(all.every(p => p.game?.empty?.join() === String(size - 1))).toBe(true);
  await playOn(all, 60);
  expect(all[0].game!.version).toBeGreaterThan(40);
  expect(same(all)).toBe(true);
  // The empty seat is not offered to anyone later.
  const late = new Player(net, 'Late').join(code);
  await run(1000);
  expect(late.closed).toBe('started');
});

it('counts only players who are connected', async () => {
  const { all } = await waitingRoom(4, 3);
  all[2].s.suspend();
  await run(300);
  all[0].s.start();
  await run(300);
  expect(all[0].room!.game).toBeNull();
});

it('goes on through a refresh, a new host, everyone leaving and playing again', async () => {
  const { all, code } = await waitingRoom(4, 4), [a, b, c, d] = all;
  expect(a.game!.empty).toBeUndefined(); // a full room starts by itself, as before
  a.s.stopGame();
  await run(500);
  expect([b, c, d].every(p => p.closed === 'stopped')).toBe(true);

  const next = await waitingRoom(4, 3), [x, y, z] = next.all;
  expect(next.code).not.toBe(code);
  x.s.start();
  await run(300);
  await playOn(next.all, 10);
  y.s.suspend();
  await run(300);
  y.join(next.code, y.saved);
  await run(1500);
  expect(y.game!.version).toBe(x.game!.version);
  x.s.leave();
  await run(6000);
  expect(y.room!.host).not.toBe(0);
  expect(y.room!.paused).toBeFalsy();
  // With everyone else gone the game waits, even though one seat was never taken.
  z.s.leave();
  await run(3000);
  expect(y.room!.paused).toBe(true);
  x.join(next.code, x.saved); z.join(next.code, z.saved);
  await run(4000);
  expect(same(next.all)).toBe(true);
  expect(y.room!.paused).toBeFalsy();
  // Skip to the end: one token away for whoever has the turn.
  const host = next.all.find(p => p.s.isHost ?? (p.room!.host === p.seat))!, g = host.game!;
  const over = { ...g, phase: 'over' as const, die: null, sixes: 0, ranking: [0, 1, 2], players: g.players.map((p, i) => (i < 2 ? { ...p, tokens: Array(4).fill(goal(4)) } : p)) };
  (host.s as any).played({ state: over, events: [] });
  next.all.forEach(p => { if (p !== host) (p.s as any).told.add('moves'); });
  await run(300);
  next.all.forEach(p => p.s.playAgain());
  await run(500);
  expect(next.all.every(p => p.room!.round === 2 && p.game!.empty?.join() === '3' && p.game!.version < 3)).toBe(true);
});

it('refuses rooms where the empty seat and the game disagree', async () => {
  const { all, code } = await waitingRoom(4, 3);
  all[0].s.start();
  await run(300);
  const room = JSON.parse(JSON.stringify(all[0].room)) as Room, g = room.game!;
  const bad = (change: (r: Room) => void) => { const r = JSON.parse(JSON.stringify(room)) as Room; change(r); return parseRoom(r, code); };
  expect(parseRoom(room, code)).not.toBeNull();
  expect(bad(r => { delete r.game!.empty; })).toBeNull();
  expect(bad(r => { r.game!.empty = [1]; })).toBeNull();
  expect(bad(r => { r.game!.empty = [2, 3]; r.seats[2] = null; })).toBeNull();
  expect(bad(r => { r.seats[3] = r.seats[2]; })).toBeNull();
  expect(bad(r => { r.game!.turn = 3; })).toBeNull();
  expect(bad(r => { r.game!.players[3].tokens[0] = 5; })).toBeNull();
  // A host may not drop somebody when playing again.
  const done: Room = { ...room, seats: [room.seats[0], room.seats[1], room.seats[2], room.seats[1]], game: { ...g, empty: undefined, phase: 'over', ranking: [0, 1, 2, 3] } };
  expect(roomFollows(done, { ...room, round: room.round + 1, game: newGame(4, 0, [3]) })).toBe(false);
});
