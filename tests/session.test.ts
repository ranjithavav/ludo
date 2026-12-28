import { expect, it, vi } from 'vitest';
import { EMOJI, VOICES } from '../src/chat/phrases';
import { type Link } from '../src/net/link';
import { identity, oath, type Identity } from '../src/net/identity';
import { clean, newCode, newSecret, parseRoom, parseToGuest, parseToHost, PROTOCOL, readCode, type Room } from '../src/net/protocol';
import { legalMoves, type Size } from '../src/game/rules';
import { net, Player, run, same, table } from './table';

it('starts only when every seat is filled, then turns others away', async () => {
  const a = new Player(net, 'A'), b = new Player(net, 'B'), c = new Player(net, 'C'), d = new Player(net, 'D'), e = new Player(net, 'E');
  const code = await a.create(4);
  for (const p of [b, c]) p.join(code);
  await run(500);
  expect(a.room!.game).toBeNull();
  expect(a.room!.seats.filter(Boolean)).toHaveLength(3);
  expect(b.s.say('👍')).toBe(false);
  d.join(code);
  await run(500);
  expect([a, b, c, d].every(p => p.game)).toBe(true);
  expect(same([a, b, c, d])).toBe(true);
  expect(new Set([a, b, c, d].map(p => p.seat)).size).toBe(4);
  e.join(code);
  await run(500);
  expect(e.closed).toBe('started');
});

it('waits for a host who is away for a moment, such as sending the invite', async () => {
  const a = new Player(net, 'A'), b = new Player(net, 'B'), code = await a.create(4);
  a.s.suspend();
  await run(300);
  b.join(code);
  await run(12_000);
  expect(b.closed).toBeNull();
  a.join(code, a.saved);
  await run(4000);
  expect(b.status).toBe('online');
});

it('reports a code nobody created', async () => {
  const p = new Player(net, 'A').join('ZZZZZZ');
  await run(5000);
  expect(p.status).toBe('searching');
  await run(18_000);
  expect(p.closed).toBe('notFound');
});

it('closes a waiting room when its host leaves, and frees the seat of a guest who leaves', async () => {
  const a = new Player(net, 'A'), b = new Player(net, 'B'), code = await a.create(4);
  b.join(code);
  await run(500);
  b.s.leave();
  await run(500);
  expect(a.room!.seats.filter(Boolean)).toHaveLength(1);
  b.join(code);
  await run(500);
  a.s.leave();
  await run(500);
  expect(b.closed).toBe('hostLeft');
});

it('lets only the player in turn act', async () => {
  const { all } = await table(2);
  const turn = all[0].game!.turn, other = all[1 - turn];
  other.s.roll();
  await run(200);
  expect(all[0].game!.version).toBe(0);
  all[turn].s.roll();
  await run(200);
  expect(all[0].game!.version).toBeGreaterThan(0);
  expect(same(all)).toBe(true);
});

it('plays for someone who runs out of time', async () => {
  const { all } = await table(2);
  await run(28_000);
  expect(all[0].game!.version).toBe(0);
  await run(3000);
  expect(all[0].game!.version).toBeGreaterThan(0);
  expect(same(all)).toBe(true);
});

it('gives the full time back to a player who returns during their own turn', async () => {
  const { all, code } = await table(2);
  while (all[0].game!.turn === 0) {
    const g = all[0].game!;
    if (g.phase === 'roll') all[0].s.roll(); else all[0].s.move(legalMoves(g)[0]);
    await run(50);
  }
  await run(100);
  const guest = all[1], version = all[0].game!.version;
  guest.s.suspend();
  await run(2000);
  expect(all[0].left).toBeLessThanOrEqual(6000);
  guest.join(code, guest.saved);
  await run(500);
  expect(all[0].left).toBeGreaterThan(29_000);
  expect(guest.left).toBeGreaterThan(29_000);
  await run(20_000);
  expect(all[0].game!.version).toBe(version);
});

it('gives a player their seat back after a dropout, and nobody else', async () => {
  const { all, code } = await table(4), [host, , c] = all, seat = c.seat;
  c.s.suspend();
  await run(1000);
  expect(host.room!.seats[seat]!.online).toBe(false);
  const thief = new Player(net, 'P2').join(code);
  await run(500);
  expect(thief.closed).toBe('started');
  await run(20_000);
  c.join(code, c.saved);
  await run(1000);
  expect(c.seat).toBe(seat);
  expect(host.room!.seats[seat]!.online).toBe(true);
  expect(same(all)).toBe(true);
});

/** Goes through the introductions by hand. `change` can tamper with the join. */
async function introduce(l: Link, code: string, who: Identity, extra: object, proofBy = who) {
  const nonce = newSecret(), said = l.onMessage;
  l.onMessage = async m => {
    said(m);
    const h = m as { t: string; nonce: string };
    if (h.t === 'hello') l.send({ t: 'join', key: who.publicKey, proof: await proofBy.sign(oath('guest', code, nonce, h.nonce)), name: 'B', avatar: 0, tab: 'page', attempt: 1, ...extra });
  };
  l.send({ t: 'hi', v: PROTOCOL, nonce });
}

it("refuses someone who knows a player's public key but cannot sign for them", async () => {
  const { all, code } = await table(2), [a, b] = all, real = await b.me.identity, thief = await identity();
  const got: string[] = [], l = await net.join(code);
  l.onMessage = m => got.push((m as { t: string }).t);
  await introduce(l, code, real, {}, thief);
  await run(1000);
  expect(got).toEqual(['hello']);
  expect(b.status).toBe('online');
  expect(a.room!.seats[1]!.online).toBe(true);
});

it('does not let a stranger with the code take over a running game', async () => {
  const { all, code } = await table(2), [a, b] = all, stranger = await identity(), version = b.game!.version;
  net.kill(code);
  a.s.suspend();
  let stop = 0;
  await net.host(code, l => {
    l.onMessage = async m => {
      const h = m as { t: string; nonce: string }, nonce = newSecret();
      if (h.t === 'hi') l.send({ t: 'hello', nonce, key: stranger.publicKey, proof: await stranger.sign(oath('host', code, h.nonce, nonce)) });
      l.send({ t: 'refused', reason: 'stopped' });
      stop++;
    };
  }, () => {});
  await run(15_000);
  expect(stop).toBeGreaterThan(0);
  expect(b.closed).toBeNull();
  expect(b.game!.version).toBeGreaterThanOrEqual(version);
  expect(b.saved).not.toBeNull();
});

it('cuts off a player who floods the host, and one who stalls their turn', async () => {
  const { all, code } = await table(4), [a] = all;
  const l = await net.join(code);
  let closed = false;
  l.onClose = () => { closed = true; };
  for (let i = 0; i < 150; i++) l.send({ t: 'ping' });
  await run(300);
  expect(closed).toBe(true);
  while (a.game!.turn === 0) { const g = a.game!; if (g.phase === 'roll') a.s.roll(); else a.s.move(legalMoves(g)[0]); await run(50); }
  const { turn, version } = a.game!;
  for (let i = 0; i < 25; i++) { all[turn].s.setHidden(i % 2 === 0, 60_000); await run(4000); }
  expect(a.game!.version).toBeGreaterThan(version);
});

it('checks everything a host sends', async () => {
  const { all, code } = await table(2), room = JSON.parse(JSON.stringify(all[0].room)) as Room, game = room.game!;
  expect(parseRoom(room, code)).toBeTruthy();
  const bad = [
    null, { ...room, code: 'OTHER2' }, { ...room, size: 3 }, { ...room, seats: [] }, { ...room, seats: [null, null] }, { ...room, host: 9 }, { ...room, again: 'x' },
    { ...room, seats: room.seats.map(s => ({ ...s, avatar: 99 })) }, { ...room, game: { ...game, turn: 7 } }, { ...room, game: { ...game, players: [] } },
  ];
  for (const r of bad) { expect(parseRoom(r, code)).toBeNull(); expect(parseToGuest({ t: 'room', room: r }, code, 2)).toBeNull(); }
  for (const e of [null, {}, { type: 'moved', player: 0, token: 0, from: 0, to: 1e9 }, { type: 'rolled', player: 5, die: 1 }, { type: 'rolled', player: 0, die: 0 }])
    expect(parseToGuest({ t: 'play', game, events: [e], left: 1 }, code, 2)).toBeNull();
  for (const m of [5, {}, { t: 'refused', reason: 'x' }, { t: 'chat', message: { id: 1, seat: 9, text: 'a' } }, { t: 'welcome', seat: 4, room }]) expect(parseToGuest(m, code, 2)).toBeNull();
});

it('ignores a join that arrives late, after a newer try from the same page', async () => {
  const host = new Player(net, 'A'), code = await host.create(4), who = await identity();
  const got: [string, unknown][] = [], open = async (name: string) => {
    const l = await net.join(code);
    l.onMessage = m => got.push([name, (m as { t: string; reason?: string }).reason ?? (m as { t: string }).t]);
    return l;
  };
  const early = await open('early'), later = await open('later');
  await introduce(later, code, who, { attempt: 2 });
  await run(300);
  await introduce(early, code, who, { attempt: 1 });
  await run(300);
  expect(got.map(String)).not.toContain('later,elsewhere');
  expect(host.room!.seats[1]!.online).toBe(true);
  // A second tab is a different page, and does take over.
  await introduce(await open('tab'), code, who, { tab: 'other', attempt: 1 });
  await run(300);
  expect(got.map(String)).toContain('later,elsewhere');
  expect(got.map(String)).toContain('tab,welcome');
});

it('lets the host refresh without losing the room', async () => {
  const { all, code } = await table(4), before = all[0].game!.version;
  all[0].s.suspend();
  await run(500);
  all[0].join(code, all[0].saved);
  await run(6000);
  expect(all[0].s.isHost).toBe(true);
  expect(all.every(p => p.status === 'online' && !p.closed)).toBe(true);
  expect(all[0].game!.version).toBeGreaterThanOrEqual(before);
  expect(same(all)).toBe(true);
});

it.each(['leaves', 'vanishes'])('hands the game over when the host %s', async how => {
  const { all, code } = await table(4), [old, ...rest] = all;
  await run(31_000);
  const version = rest[0].game!.version;
  if (how === 'leaves') old.s.leave(); else { net.kill(code); old.s.suspend(); }
  await run(55_000);
  expect(rest.filter(p => p.s.isHost)).toHaveLength(1);
  expect(rest.every(p => p.status === 'online')).toBe(true);
  expect(rest[0].game!.version).toBeGreaterThan(version);
  expect(same(rest)).toBe(true);
  old.join(code, old.saved);
  await run(3000);
  expect(old.s.isHost).toBe(false);
  expect(old.seat).toBe(0);
  expect(same(all)).toBe(true);
});

it('finishes a whole game unattended and starts another when all agree', async () => {
  const { all } = await table(2);
  for (let i = 0; i < 4000 && all[0].game!.phase !== 'over'; i++) {
    const p = all[all[0].game!.turn], g = all[0].game!;
    if (g.phase === 'roll') p.s.roll(); else p.s.move(g.players[g.turn].tokens.findIndex(t => t === -1 ? g.die === 6 : t + g.die! <= 56));
    await vi.advanceTimersByTimeAsync(100);
  }
  expect(all[0].game!.phase).toBe('over');
  all[0].s.playAgain();
  await run(300);
  expect(all[1].room!.round).toBe(1);
  all[1].s.playAgain();
  await run(300);
  expect(all[1].room!.round).toBe(2);
  expect(all[1].game!.phase).toBe('roll');
});

it('ends the game only when the creator stops it, whoever is running the room', async () => {
  const { all, code } = await table(4), [creator, ...rest] = all;
  rest[0].s.stopGame();
  await run(300);
  expect(all.every(p => !p.closed)).toBe(true);
  // The creator drops out, another device takes over, the creator returns as a normal player.
  creator.s.suspend();
  await run(20_000);
  creator.join(code, creator.saved);
  await run(1500);
  expect(creator.s.isHost).toBe(false);
  creator.s.stopGame();
  await run(500);
  expect(rest.map(p => p.closed)).toEqual(['stopped', 'stopped', 'stopped']);
  expect(all.every(p => p.saved === null)).toBe(true);
});

it('lets any player, the creator too, exit while the others play on', async () => {
  const { all, code } = await table(4), [creator, b, c, d] = all;
  b.s.leave();
  await run(500);
  expect(c.room!.seats[b.seat]).toMatchObject({ online: false, left: true });
  creator.s.leave();
  await run(10_000);
  expect(c.room!.seats[0]).toMatchObject({ online: false, left: true });
  expect([c, d].every(p => p.status === 'online' && !p.closed)).toBe(true);
  const version = c.game!.version;
  await run(45_000);
  expect(c.game!.version).toBeGreaterThan(version);
  creator.join(code, creator.saved);
  b.join(code);
  await run(1500);
  expect(c.room!.seats.every(s => s!.online && !s!.left)).toBe(true);
  expect(same(all)).toBe(true);
});

it('pauses when only one player is left, however long that takes', async () => {
  const { all, code } = await table(2), [a, b] = all, version = a.game!.version;
  b.s.leave();
  await run(200_000);
  expect(a.game!.version).toBe(version);
  expect(a.left).toBe(0);
  a.s.roll();
  await run(200);
  expect(a.game!.version).toBe(version);
  b.join(code, b.saved);
  await run(1000);
  expect(b.left).toBeGreaterThan(28_000);
  all[a.game!.turn].s.roll();
  await run(300);
  expect(b.game!.version).toBeGreaterThan(version);
});

it('plays on when the only other player has minimised the game', async () => {
  const { all, code } = await table(2), [a, b] = all, version = a.game!.version;
  b.s.suspend(); // a frozen page: silent, but its player did not press Exit
  await run(500);
  expect(a.room!.paused).toBe(false);
  while (a.game!.turn === 0) { const g = a.game!; if (g.phase === 'roll') a.s.roll(); else a.s.move(legalMoves(g)[0]); await run(50); }
  const theirs = a.game!.version;
  await run(9000);
  expect(a.game!.version).toBeGreaterThan(theirs);
  b.join(code, b.saved);
  await run(1500);
  expect(b.game!.version).toBeGreaterThan(version);
  expect(same(all)).toBe(true);
});

it('plays for a minimised player who stays connected, and gives them full time on return', async () => {
  const { all } = await table(2), [a, b] = all;
  while (a.game!.turn === 0) { const g = a.game!; if (g.phase === 'roll') a.s.roll(); else a.s.move(legalMoves(g)[0]); await run(50); }
  const version = a.game!.version;
  b.s.setHidden(true, 1000);
  await run(5000);
  expect(a.game!.version).toBe(version); // time to come back
  b.s.setHidden(false, 1000);
  await run(8000);
  expect(a.game!.version).toBe(version); // back: the full time again
  b.s.setHidden(true, 1000);
  await run(11_500);
  expect(a.game!.version).toBeGreaterThan(version);
  expect(a.room!.seats[1]!.online).toBe(true);
  expect(same(all)).toBe(true);
});

it.each([2, 4] as Size[])('passes the room on within seconds when the host minimises (%i players)', async size => {
  const { all } = await table(size), [host, ...rest] = all;
  if (size === 4) { rest[0].s.setHidden(true, 1000); await run(100); }
  host.s.setHidden(true, 1000);
  await run(500);
  expect(host.s.isHost).toBe(true); // a quick glance elsewhere changes nothing
  await run(6500);
  expect(all.filter(p => p.s.isHost)).toEqual([size === 4 ? rest[1] : rest[0]]);
  expect(all.every(p => p.status === 'online' && !p.closed)).toBe(true);
  expect(same(all)).toBe(true);
  host.s.setHidden(false, 1000);
  const p = all[all[0].game!.turn], version = p.game!.version;
  if (p.game!.phase === 'roll') p.s.roll(); else p.s.move(legalMoves(p.game!)[0]);
  await run(300);
  expect(all.every(x => x.game!.version > version)).toBe(true);
});

it('continues from the newest copy after everyone has gone, even if an older copy opens first', async () => {
  const { all, code } = await table(2), [a, b] = all;
  const old = a.saved!;
  for (let i = 0; i < 6; i++) { all[a.game!.turn].s.roll(); await run(100); }
  const newest = JSON.stringify(b.game);
  expect(b.game!.version).toBeGreaterThan(old.room.game!.version);
  b.s.suspend(); a.s.suspend();
  await run(3_600_000 / 60);
  a.join(code, old);
  await run(2000);
  expect(a.game!.version).toBe(old.room.game!.version);
  b.join(code, b.saved);
  await run(1000);
  expect(JSON.stringify(a.game)).toBe(newest);
  expect(same(all)).toBe(true);
});

it('keeps a waiting room open while its creator is away', async () => {
  const a = new Player(net, 'A'), b = new Player(net, 'B'), code = await a.create(4);
  b.join(code);
  await run(500);
  a.s.suspend();
  await run(120_000);
  expect(b.closed).toBeNull();
  a.join(code, a.saved);
  await run(5000);
  expect(b.status).toBe('online');
  expect(a.room!.seats.filter(s => s?.online)).toHaveLength(2);
});

it('has a sound file for every clip, and lets nothing else be said', async () => {
  const files = Object.keys(import.meta.glob('../src/assets/voice/*.mp3')).map(f => f.split('/').pop()!.replace('.mp3', '')).sort();
  expect(VOICES.flatMap(v => v.clips.map(c => c.file)).sort()).toEqual(files);
  expect(new Set(VOICES.flatMap(v => v.clips.map(c => c.text))).size).toBe(21);
  const { all } = await table(2);
  for (const text of ['hello', '<img src=x onerror=alert(1)>', '', '👍👍', 'ചുമ്മാ തീ! ', null, {}, ['👍']] as string[]) {
    expect(all[1].s.say(text)).toBe(false);
    expect(parseToHost({ t: 'chat', text })).toBeNull();
    expect(parseToGuest({ t: 'chat', message: { id: 1, seat: 0, text } }, 'ABCDEF', 2)).toBeNull();
  }
});

it('carries voice clips and emoji to everyone, limits floods, and keeps none of it', async () => {
  const { all, code } = await table(2), text = 'ചുമ്മാ തീ!';
  all[1].s.say(text);
  await run(100);
  expect(all.map(p => p.chat.at(-1)?.text)).toEqual([text, text]);
  expect(all[0].chat[0].seat).toBe(1);
  const sent = Array.from({ length: 20 }, (_, i) => all[1].s.say(EMOJI[i % 9]));
  expect(sent.filter(Boolean)).toHaveLength(4);
  await run(100);
  expect(all[0].chat).toHaveLength(5);
  all[1].s.suspend();
  await run(6000);
  all[0].s.say('പണി പാളിയല്ലോ!');
  const again = new Player(net, 'P1');
  again.me = all[1].me;
  again.join(code);
  await run(500);
  expect(again.status).toBe('online');
  expect(again.chat).toEqual([]); // what was said before is gone
  expect(JSON.stringify([again.saved, all[0].saved])).not.toMatch(/ചുമ്മാ|പാളി|"text"/);
  again.s.say('🔥');
  await run(100);
  expect([again, all[0]].map(p => p.chat.at(-1)?.text)).toEqual(['🔥', '🔥']);
});

it('refuses malformed messages and cleans text', () => {
  for (const bad of [null, 5, 'roll', {}, { t: 'move', version: 1, token: 9 }, { t: 'roll', version: 'x' }, { t: 'chat', text: '  ' }, { t: 'chat', text: {} }, { t: 'join', key: 'short', proof: 'x', name: 'A', avatar: 0 }, { t: 'hi', v: 2 }])
    expect(parseToHost(bad)).toBeNull();
  expect(clean('  a\n\u202Eb  ', 10)).toBe('a b');
  expect(clean('😂'.repeat(9), 5)).toBe('😂😂');
  expect(clean('നല്ല', 2)).toBe('ന');
  expect(readCode(' k7-qf-2p ')).toBe('K7QF2P');
  expect(readCode('K7QF')).toBeNull();
  for (let i = 0; i < 50; i++) { const c = newCode(); expect(readCode(c)).toBe(c); }
});
