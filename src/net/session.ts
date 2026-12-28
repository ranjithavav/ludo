// One player's place in a room. One device is the host: it rolls the dice, checks every move and
// tells the others. Every device keeps a copy, so if the host vanishes another one takes over.
import { applyMove, goal, isGame, isSafe, legalMoves, newGame, trackSquare, YARD, type GameEvent, type GameState, type Result, type Size } from '../game/rules';
import { follows, lock, Referee, rolled, rollKey, roomFollows, sharedDie, type Reveal, type Unfair } from './fair';
import { idOf, oath, verify, type Identity } from './identity';
import { NetError, type Hosting, type Link, type Net } from './link';
import { canSay } from '../chat/phrases';
import { AWAY_MS, canStart, CREATOR, emptySeats, newCode, newSecret, parseToGuest, parseToHost, PROTOCOL, TURN_MS, type ChatMessage, type ClosedReason, type Room, type ToGuest, type ToHost } from './protocol';

export interface Me { identity: Promise<Identity>; name: string; avatar: number }
export interface Saved { room: Room; seat: number; at?: number }
/** 'searching' means the host has not answered yet, and we keep trying. */
export type Status = 'online' | 'connecting' | 'searching' | 'reconnecting';

export interface SessionEvents {
  /** The room changed, or the whole game must be shown afresh. */
  onRoom(room: Room, seat: number): void;
  /** Something happened in the game. The turn runs out in `left` ms, or never when that is 0. */
  onPlay(game: GameState, events: GameEvent[], left: number): void;
  onChat(message: ChatMessage): void;
  onStatus(status: Status): void;
  onClosed(reason: ClosedReason): void;
  onSave(saved: Saved | null): void;
  /** The host did something the rules or the shared dice do not allow. Each kind is reported once. */
  onUnfair(what: Unfair): void;
}

const PING_MS = 3000, SILENT_MS = 10_000, RETRY_MS = 1500;
/** A minimised player has this long to come back for their turn. Once it is played for them, the rest goes quickly. */
const MINIMISED_MS = 10_000, AWAY_MOVE_MS = 1500;
const JOIN_WAIT_MS = 8000, SEAT_HOLD_MS = 30_000;
/** However often a player minimises or reconnects, one turn never lasts longer than this. */
const TURN_LIMIT_MS = 90_000;
/** A guest that sends more than this many messages in five seconds is cut off. */
const FLOOD = 120;
/** How long a roll waits for the numbers of players who are looking at the game. */
const MIX_WAIT_MS = 1500;
/** A turn played for someone this long before its time is not a matter of a slow connection. */
const EARLY_MS = 5000;
/** At most this many messages in this time, per player. */
const CHAT_BURST = 5, CHAT_WINDOW_MS = 5000;
/** How long a newcomer keeps trying. The host may be in another app, sending the invite. */
const FIND_MS = 20_000, REACH_MS = 90_000;
/** How long guests wait for a lost host before the first of them takes over, then the next. */
const TAKE_OVER_MS = 7000, TAKE_OVER_STEP_MS = 5000;

/** Roughly how long the screen takes to show these events, so nobody loses thinking time to them. */
export const showTime = (events: GameEvent[]) => events.reduce((ms, e) => ms + (
  e.type === 'rolled' || e.type === 'noMove' ? 1000 : e.type === 'threeSixes' ? 1400 : e.type === 'finished' ? 1200 :
  e.type === 'home' ? 700 : e.type === 'captured' ? 520 : e.type === 'moved' ? (e.to - Math.max(0, e.from)) * 170 + 320 : 0), 0);

const pause = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/** A sensible move for a player who ran out of time. */
export function autoMove(s: GameState): number {
  const me = s.players[s.turn];
  const worth = (token: number) => {
    const from = me.tokens[token], to = from === YARD ? 0 : from + s.die!, sq = trackSquare(s.size, me.seat, to);
    const hits = sq !== null && !isSafe(sq) && s.players.some((p, i) => i !== s.turn && p.tokens.some(t => trackSquare(s.size, p.seat, t) === sq));
    return (hits ? 1000 : 0) + (to === goal(s.size) ? 800 : 0) + (from === YARD ? 500 : 0) + to;
  };
  return legalMoves(s).sort((a, b) => worth(b) - worth(a))[0];
}

export class Session {
  room: Room | null = null;
  seat = -1;
  /** Number of the last chat message. The messages themselves are shown once and never kept. */
  private lastChat = 0;
  private role: 'host' | 'guest' = 'guest';
  private over = false;
  private meId = '';
  // Host only
  private hosting: Hosting | null = null;
  private links = new Map<number, Link>();
  private pages = new Map<number, { tab: string; attempt: number }>();
  private deadline = 0;
  private secret = { key: '', value: '' };
  private mixes = new Map<number, string>();
  private rolling?: ReturnType<typeof setTimeout>;
  private turnKey = '';
  private turnBegan = 0;
  /** This device just reopened a saved game, so someone else may hold a newer copy. */
  private reopened = false;
  private fromSave = false;
  private hidden = false;
  private minimised = new Set<number>();
  private handOver?: ReturnType<typeof setTimeout>;
  /** Seat the leaving host chose to carry on. */
  private next: number | null = null;
  private turnTimer?: ReturnType<typeof setTimeout>;
  private holds = new Map<number, ReturnType<typeof setTimeout>>();
  private chatTimes = new Map<number, number[]>();
  // Guest only
  private link: Link | null = null;
  private beat?: ReturnType<typeof setInterval>;
  private hostSaidBye = false;
  private readonly tab = newSecret();
  private attempt = 0;
  /** The number this phone gave for a roll. */
  private mine = { lock: '', mix: '', shown: true };
  /** When this turn runs out, whether this page was hidden during it, and the last version we played ourselves. */
  private due = 0;
  private wasHidden = false;
  private acted = -1;
  private told = new Set<Unfair>();
  private kick: (() => void) | null = null;
  private probe: (() => void) | null = null;

  private constructor(private net: Net, private me: Me, private ev: SessionEvents, private code: string) {}

  static async create(net: Net, me: Me, size: Size, ev: SessionEvents): Promise<Session> {
    const { publicKey } = await me.identity;
    for (let tries = 0; ; tries++) {
      const s = new Session(net, me, ev, newCode()), id = await idOf(publicKey, s.code);
      s.meId = id;
      const room: Room = {
        code: s.code, size, host: 0, game: null, round: 0, again: [],
        seats: Array.from({ length: size }, (_, i) => (i ? null : { id, name: me.name, avatar: me.avatar, online: true })),
      };
      try {
        await s.runRoom(room, 0);
        return s;
      } catch (e) {
        if (!(e instanceof NetError) || e.kind !== 'taken' || tries > 4) throw e;
      }
    }
  }

  /** Join by code, or go back to a saved room. Progress and failure arrive as events. */
  static join(net: Net, me: Me, code: string, ev: SessionEvents, saved?: Saved | null): Session {
    const s = new Session(net, me, ev, code);
    if (saved && saved.room.code === code) {
      s.room = saved.room; s.seat = saved.seat;
      s.fromSave = true;
      // After a quick page refresh nobody can have got further, so there is no need to wait for them.
      s.reopened = Date.now() - (saved.at ?? 0) > 60_000;
    }
    ev.onStatus(s.room ? 'reconnecting' : 'connecting');
    void s.connect();
    return s;
  }

  get isHost() { return this.role === 'host'; }

  roll() { if (this.room?.game) this.act({ t: 'roll', version: this.room.game.version }); }
  move(token: number) { if (this.room?.game) this.act({ t: 'move', version: this.room.game.version, token }); }
  /** Say something: a voice clip or an emoji. False when it could not go: no game yet, not connected, or too many at once. */
  say(text: string): boolean {
    const now = Date.now();
    this.said = this.said.filter(at => now - at < CHAT_WINDOW_MS + 500);
    if (!canSay(text) || this.over || !this.room?.game || this.said.length >= CHAT_BURST || (!this.isHost && !this.link)) return false;
    this.said.push(now);
    this.act({ t: 'chat', text });
    return true;
  }
  private said: number[] = [];
  /** The creator starts without waiting for the last seat. */
  start() { this.act({ t: 'start' }); }
  playAgain() { this.act({ t: 'again' }); }

  get isCreator() { return this.seat === CREATOR; }
  get isConnected() { return this.isHost || !!this.link; }

  /** The creator ends the game for everyone. Nobody else can. */
  stopGame() {
    if (this.over || !this.isCreator) return;
    if (this.isHost) return this.endForAll();
    this.link?.send({ t: 'stop' } satisfies ToHost);
    this.ev.onSave(null);
    this.stop();
  }

  private endForAll() {
    this.tell({ t: 'refused', reason: 'stopped' });
    this.finish('stopped');
  }

  /** Go away. A game that has started stays open, and this player can come back to it. */
  leave() {
    if (this.over) return;
    if (this.isHost) {
      const me = this.room!.seats[this.seat]!;
      this.tell({ t: 'room', room: { ...this.room!, seats: this.room!.seats.map(s => (s === me ? { ...me, online: false, left: true } : s)) } });
      this.tell({ t: 'bye', next: this.successor() });
    } else this.link?.send({ t: 'leave' } satisfies ToHost);
    if (!this.room?.game) this.ev.onSave(null);
    this.stop();
  }

  /**
   * The game was minimised, or is back on screen. Phones freeze minimised pages, and a frozen host
   * would hold everyone up, so after `grace` ms the host passes the room to a player who is watching.
   */
  setHidden(hidden: boolean, grace: number) {
    this.hidden = hidden;
    if (hidden) { this.wasHidden = true; this.mine.shown = false; }
    clearTimeout(this.handOver);
    if (this.over) return;
    if (!this.isHost) this.link?.send({ t: 'hidden', hidden } satisfies ToHost);
    else {
      if (hidden) this.handOver = setTimeout(() => this.stepDown(), grace);
      this.retime(this.seat);
    }
  }

  /** The network came back or the page is on screen again: check the connection now, not at the next beat. */
  nudge() {
    this.kick?.();
    this.probe?.();
  }

  private rest(ms: number) {
    return new Promise<void>(r => {
      const go = () => { clearTimeout(timer); this.kick = null; r(); };
      const timer = setTimeout(go, ms);
      this.kick = go;
    });
  }

  private isMinimised(seat: number) { return seat === this.seat ? this.hidden : this.minimised.has(seat); }

  /** The player whose turn it is minimised the game, or came back: shorten their time, or give it all back. */
  private retime(seat: number) {
    const game = this.room?.game;
    if (!game || game.phase === 'over' || game.turn !== seat || this.paused) return;
    this.startTurn([], this.isMinimised(seat) ? Math.min(MINIMISED_MS, this.left) : TURN_MS);
    this.announce(game, []);
  }

  private stepDown() {
    if (this.over || !this.isHost || !this.hidden || !this.room?.game) return;
    const next = this.successor(true);
    if (next === undefined) return;
    this.tell({ t: 'bye', next });
    this.dropAll();
    this.role = 'guest';
    this.room.host = next;
    this.next = next;
    void this.connect();
  }

  /** Who should run the room next: someone connected, and best of all looking at the game. */
  private successor(watchingOnly = false) {
    const here = [...this.links.keys()].sort((a, b) => a - b);
    return here.find(s => !this.minimised.has(s)) ?? (watchingOnly ? undefined : here[0]);
  }

  /** The page is closing: let go quickly, but keep the place in the room. */
  suspend() { this.stop(true); }

  private stop(now = false) {
    this.over = true;
    this.dropAll(now);
    this.link?.close(now);
    clearInterval(this.beat);
  }

  private finish(reason: ClosedReason) {
    if (this.over) return;
    // An old page only needs a refresh, so the game stays on this device.
    if (reason !== 'version') this.ev.onSave(null);
    this.stop();
    this.ev.onClosed(reason);
  }

  private act(m: ToHost) {
    if (this.over) return;
    if (m.t === 'roll' || m.t === 'move') this.acted = m.version;
    if (this.isHost) this.handle(this.seat, m); else this.link?.send(m);
  }

  private save() {
    if (this.room && !this.over) this.ev.onSave({ room: this.room, seat: this.seat });
  }

  // ---------------------------------------------------------------- host

  private async runRoom(room: Room, seat: number) {
    this.hosting = await this.net.host(this.code, l => this.greet(l), () => this.lostRoom());
    if (this.over) return this.hosting.close();
    this.role = 'host';
    this.next = null;
    this.minimised.clear();
    this.mixes.clear();
    this.secret.key = '';
    this.seat = seat;
    this.room = { ...room, host: seat, seats: room.seats.map((s, i) => s && { ...s, online: i === seat, left: i !== seat && s.left }) };
    this.room.seats.forEach((s, i) => { if (s && i !== seat) this.hold(i); });
    this.beat = setInterval(() => this.checkGuests(), PING_MS);
    this.ev.onStatus('online');
    this.startTurn([]);
    this.room.paused = this.paused;
    this.save();
    this.ev.onRoom(this.room, this.seat);
    if (this.room.game) this.ev.onPlay(this.room.game, [], this.left);
  }

  /**
   * A player who only minimised the game or lost the connection does not stop it: their turns are
   * played for them. It waits only when everyone else chose to exit, or when this device has just
   * reopened an old game and others may hold a newer copy.
   */
  private get paused() {
    const { game, seats } = this.room!;
    if (!game || seats.some((s, i) => i !== this.seat && s?.online)) return false;
    return this.reopened || seats.every((s, i) => i === this.seat || !s || s.left);
  }
  private get left() { return this.deadline && Math.max(1, this.deadline - Date.now()); }

  /** Another device now runs this room: join it like everyone else. */
  private lostRoom() {
    if (this.over || !this.isHost) return;
    this.dropAll();
    this.role = 'guest';
    void this.connect();
  }

  private dropAll(now = false) {
    clearTimeout(this.turnTimer);
    this.stopRoll();
    clearInterval(this.beat);
    clearTimeout(this.handOver);
    this.holds.forEach(clearTimeout);
    this.holds.clear();
    this.links.forEach(l => { l.onClose = () => {}; l.close(now); });
    this.links.clear();
    this.hosting?.close(now);
    this.hosting = null;
  }

  private seen = new WeakMap<Link, number>();

  private greet(link: Link) {
    const send = (m: ToGuest) => link.send(m);
    const refuse = (reason: ClosedReason) => { send({ t: 'refused', reason }); link.close(); };
    let seat = -1, joining = false, nonces: [string, string] | null = null, count = 0, since = Date.now();
    const late = setTimeout(() => link.close(), JOIN_WAIT_MS);
    this.seen.set(link, Date.now());
    link.onClose = () => { clearTimeout(late); if (seat >= 0 && this.links.get(seat) === link) this.dropped(seat); };
    link.onMessage = async raw => {
      const now = Date.now();
      this.seen.set(link, now);
      if (now - since > 5000) { since = now; count = 0; }
      if (++count > FLOOD) { link.close(); if (seat >= 0 && this.links.get(seat) === link) this.dropped(seat); return; }
      const m = parseToHost(raw);
      if (!m || !this.isHost || this.over) return;
      if (seat >= 0) {
        if (m.t === 'ping') send({ t: 'pong' });
        else if (this.links.get(seat) === link) this.handle(seat, m);
        return;
      }
      if (m.t === 'hi' && !nonces) {
        if (m.v !== PROTOCOL) return refuse('version');
        nonces = [m.nonce, newSecret()];
        const me = await this.me.identity;
        return send({ t: 'hello', nonce: nonces[1], key: me.publicKey, proof: await me.sign(oath('host', this.code, ...nonces)) });
      }
      if (m.t !== 'join' || joining || !nonces) return;
      joining = true;
      clearTimeout(late);
      if (!await verify(m.key, m.proof, oath('guest', this.code, ...nonces))) return link.close();
      const id = await idOf(m.key, this.code), room = this.room!;
      if (!this.isHost || this.over) return link.close();
      if (id === this.meId) return refuse('elsewhere');
      let at = room.seats.findIndex(s => s?.id === id);
      if (at < 0) {
        if (room.game) return refuse('started');
        at = room.seats.indexOf(null);
        if (at < 0) return refuse('full');
      }
      const old = this.links.get(at), page = this.pages.get(at), samePage = page?.tab === m.tab;
      // A slow connection can deliver an earlier try after a later one: the later one counts.
      if (samePage && m.attempt < page.attempt) return link.close();
      const wasPaused = this.paused;
      this.pages.set(at, { tab: m.tab, attempt: m.attempt });
      if (old) {
        old.onClose = () => {};
        if (!samePage) old.send({ t: 'refused', reason: 'elsewhere' } satisfies ToGuest);
        old.close();
      }
      seat = at;
      this.links.set(at, link);
      clearTimeout(this.holds.get(at));
      this.minimised.delete(at);
      this.mixes.delete(at);
      room.seats[at] = { id, name: m.name, avatar: m.avatar, online: true };
      // Back in the middle of their own turn: they get the full time again.
      const theirs = room.game && room.game.phase !== 'over' && (wasPaused || room.game.turn === at);
      if (theirs) this.startTurn([]);
      room.paused = this.paused;
      send({ t: 'welcome', seat: at, room, left: this.left, ...this.locked() });
      this.roomChanged();
      if (theirs) this.announce(room.game!, []);
      this.maybeStart();
    };
  }

  private checkGuests() {
    for (const [seat, link] of this.links) if (Date.now() - (this.seen.get(link) ?? 0) > SILENT_MS) {
      link.onClose = () => {};
      link.close();
      this.dropped(seat);
    }
  }

  private dropped(seat: number) {
    this.links.delete(seat);
    const s = this.room!.seats[seat];
    if (!s) return;
    s.online = false;
    this.mixes.delete(seat);
    this.hold(seat);
    const game = this.room!.game;
    this.roomChanged();
    if (game && game.phase !== 'over' && (game.turn === seat || this.paused)) {
      this.startTurn([], Math.min(AWAY_MS, this.left));
      this.announce(game, []);
    }
    this.rollWhenReady();
    this.maybeRestart();
  }

  /** Before the game starts, a seat is kept only for a while. */
  private hold(seat: number) {
    if (this.room!.game) return;
    clearTimeout(this.holds.get(seat));
    this.holds.set(seat, setTimeout(() => {
      if (this.room!.game || this.links.has(seat)) return;
      this.room!.seats[seat] = null;
      this.roomChanged();
    }, SEAT_HOLD_MS));
  }

  private tell(m: ToGuest) { this.links.forEach(l => l.send(m)); }

  private roomChanged() {
    this.room!.paused = this.paused;
    this.save();
    this.tell({ t: 'room', room: this.room! });
    this.ev.onRoom(this.room!, this.seat);
  }

  private maybeStart() {
    const room = this.room!;
    if (!room.game && room.seats.every(s => s?.online)) this.deal();
  }

  private maybeRestart() {
    const room = this.room!, here = room.seats.flatMap((s, i) => (s?.online ? [i] : []));
    if (room.game?.phase === 'over' && here.length > 1 && here.every(i => room.again.includes(i))) this.deal();
  }

  private deal() {
    const room = this.room!;
    this.holds.forEach(clearTimeout);
    room.round++;
    room.again = [];
    const empty = emptySeats(room), playing = room.seats.flatMap((s, i) => (s ? [i] : []));
    room.game = newGame(room.size, playing[crypto.getRandomValues(new Uint32Array(1))[0] % playing.length], empty);
    this.startTurn([]);
    this.roomChanged();
    this.announce(room.game, []);
  }

  private handle(seat: number, m: ToHost) {
    const room = this.room!, game = room.game;
    switch (m.t) {
      case 'roll':
        if (!this.paused && game?.turn === seat && game.phase === 'roll' && game.version === m.version) this.rollFor();
        break;
      case 'move':
        if (!this.paused && game?.turn === seat && game.version === m.version && legalMoves(game).includes(m.token)) this.played(applyMove(game, m.token));
        break;
      case 'chat': {
        if (!game) break; // chat opens when the game starts
        const now = Date.now(), recent = (this.chatTimes.get(seat) ?? []).filter(t => now - t < CHAT_WINDOW_MS);
        if (recent.length >= CHAT_BURST) break;
        this.chatTimes.set(seat, [...recent, now]);
        const message: ChatMessage = { id: this.lastChat + 1, seat, text: m.text };
        this.tell({ t: 'chat', message });
        this.heard(message);
        break;
      }
      case 'hidden':
        if (m.hidden === this.minimised.has(seat)) break;
        if (m.hidden) this.minimised.add(seat); else this.minimised.delete(seat);
        this.retime(seat);
        this.rollWhenReady();
        break;
      case 'mix':
        if (game?.phase !== 'roll' || game.version !== m.version) break;
        this.mixes.set(seat, m.mix);
        this.rollWhenReady();
        break;
      case 'start':
        if (seat === CREATOR && canStart(room)) this.deal();
        break;
      case 'stop':
        if (seat === CREATOR) this.endForAll();
        break;
      case 'copy':
        // Everyone had left and the first one back held an older copy: carry on from the newest.
        if (!this.reopened || !game || !isGame(m.game, room.size)) break;
        if (m.round < room.round || (m.round === room.round && m.game.version <= game.version)) break;
        room.round = m.round;
        room.game = m.game;
        room.again = [];
        this.stopRoll();
        this.startTurn([]);
        room.paused = this.paused;
        this.save();
        this.links.forEach((l, s) => l.send({ t: 'welcome', seat: s, room, left: this.left, ...this.locked() } satisfies ToGuest));
        this.ev.onRoom(room, this.seat);
        this.ev.onPlay(room.game, [], this.left);
        break;
      case 'again':
        if (game?.phase !== 'over' || room.again.includes(seat)) break;
        room.again.push(seat);
        this.roomChanged();
        this.maybeRestart();
        break;
      case 'leave': {
        const link = this.links.get(seat);
        if (link) { link.onClose = () => {}; link.close(); }
        room.seats[seat]!.left = true;
        this.dropped(seat);
        if (!room.game) { clearTimeout(this.holds.get(seat)); room.seats[seat] = null; this.roomChanged(); }
        break;
      }
    }
  }

  /** Locks in this host's secret for the coming roll, and gives its hash to send out. */
  private locked(): { lock?: string } {
    const { game, round } = this.room!;
    if (game?.phase !== 'roll') return {};
    const key = rollKey(this.code, round, game.version);
    if (this.secret.key !== key) { this.secret = { key, value: newSecret() }; this.mixes.clear(); }
    return { lock: lock(key, this.secret.value) };
  }

  /** Roll once everyone looking at the game has sent their number, or shortly after without them. */
  private rollFor() {
    if (this.rolling) return;
    this.locked();
    this.rolling = setTimeout(() => this.rollNow(), MIX_WAIT_MS);
    this.rollWhenReady();
  }

  private rollWhenReady() {
    if (this.rolling && [...this.links.keys()].every(s => this.mixes.has(s) || this.minimised.has(s))) this.rollNow();
  }

  private stopRoll() {
    clearTimeout(this.rolling);
    this.rolling = undefined;
  }

  private rollNow() {
    this.stopRoll();
    const game = this.room?.game;
    if (this.over || !this.isHost || game?.phase !== 'roll') return;
    if (this.paused) return this.announce(game, []);
    this.locked();
    const reveal: Reveal = { secret: this.secret.value, mixes: [...this.mixes] };
    this.played(rolled(game, sharedDie(this.secret.key, reveal)), reveal);
  }

  private played({ state, events }: Result, reveal?: Reveal) {
    this.reopened = false;
    this.room!.game = state;
    this.startTurn(events);
    this.save();
    this.announce(state, events, reveal);
  }

  private announce(game: GameState, events: GameEvent[], reveal?: Reveal) {
    const { left } = this;
    this.tell({ t: 'play', game, events, left, ...this.locked(), ...(reveal && { reveal }) });
    this.ev.onPlay(game, events, left);
  }

  private startTurn(events: GameEvent[], ms?: number) {
    clearTimeout(this.turnTimer);
    const room = this.room!, game = room.game;
    this.deadline = 0;
    if (!game || game.phase === 'over' || this.paused) { this.turnKey = ''; return; }
    const key = `${room.round}.${game.version}`;
    if (key !== this.turnKey) { this.turnKey = key; this.turnBegan = Date.now(); }
    const online = room.seats[game.turn]?.online, present = online && !this.isMinimised(game.turn);
    const usual = present ? TURN_MS : game.phase === 'move' ? AWAY_MOVE_MS : online ? MINIMISED_MS : AWAY_MS;
    const wait = Math.max(0, Math.min(ms ?? usual, this.turnBegan + TURN_LIMIT_MS - Date.now())) + showTime(events);
    this.deadline = Date.now() + wait;
    this.turnTimer = setTimeout(() => {
      const g = this.room!.game!;
      if (g.phase === 'roll') this.rollFor(); else this.played(applyMove(g, autoMove(g)));
    }, wait);
  }

  // --------------------------------------------------------------- guest

  private async connect() {
    this.meId ||= await idOf((await this.me.identity).publicKey, this.code);
    const lost = Date.now(), mine = this.fromSave && this.room?.game ? { t: 'copy' as const, round: this.room.round, game: this.room.game } : null;
    // Whoever ran the room before (say, before a page refresh) may simply pick it up again.
    if (this.room && this.room.host === this.seat && await this.tryTakeOver()) return;
    if (this.next !== null && this.room?.game) {
      const chosen = this.next === this.seat;
      this.next = null;
      // The old host needs a moment to let go of the code.
      for (let i = 0; chosen && i < 10 && !this.over; i++) {
        await pause(400);
        if (await this.tryTakeOver()) return;
      }
      if (!chosen) await pause(1800);
    }
    for (let fails = 1; !this.over; fails++) {
      try {
        const link = await this.net.join(this.code);
        if (this.over) return link.close();
        if (await this.enter(link)) {
          if (mine && this.link === link) link.send(mine satisfies ToHost);
          this.reopened = this.fromSave = false;
          return;
        }
      } catch (e) {
        const kind = e instanceof NetError ? e.kind : 'offline';
        if (this.over) return;
        if (kind === 'unsupported') return this.finish('unsupported');
        if (!this.room) {
          const tried = Date.now() - lost;
          if (kind === 'notFound' && tried > FIND_MS) return this.finish('notFound');
          if (kind === 'blocked' && tried > REACH_MS) return this.finish('blocked');
          if (kind === 'offline' && fails >= 3) return this.finish('offline');
          this.ev.onStatus('searching');
        }
      }
      if (this.over) return;
      if (this.room) {
        const gone = Date.now() - lost;
        // Before the game starts the room belongs to its creator, so just keep looking for them.
        if (this.room.game && gone > this.takeOverDelay() && await this.tryTakeOver()) return;
      }
      await this.rest(RETRY_MS);
    }
  }

  private takeOverDelay() {
    // Whoever is looking at the game can take over at once; a minimised one waits for the others.
    const { seats, host } = this.room!;
    const inLine = seats.flatMap((s, i) => (i !== host && (s?.online || i === this.seat) ? [i] : [])).indexOf(this.seat);
    return (this.hostSaidBye ? 0 : TAKE_OVER_MS) + (Math.max(0, inLine) + (this.hidden ? 2 : 0)) * TAKE_OVER_STEP_MS;
  }

  /** The code can have only one host, so if someone else was quicker this fails and we join them. */
  private async tryTakeOver() {
    try { await this.runRoom(this.room!, this.seat); return true; } catch { return false; }
  }

  private enter(link: Link) {
    return new Promise<boolean>(done => {
      const referee = new Referee();
      let last = Date.now(), inside = false, met = false;
      const nonce = newSecret();
      const settle = (ok: boolean) => { clearTimeout(late); done(ok); };
      const lost = () => {
        link.onClose = () => {};
        link.onMessage = () => {};
        link.close();
        if (!inside) return settle(false);
        clearInterval(this.beat);
        if (this.over || this.link !== link) return;
        this.link = this.probe = null;
        this.ev.onStatus('reconnecting');
        void this.connect();
      };
      const late = setTimeout(lost, JOIN_WAIT_MS);
      let trusted = false;
      const introduce = async (h: { nonce: string; key: string; proof: string }) => {
        // Once a game is on, only its players can run it. A stranger with the code cannot take it over.
        const seats = this.room?.game ? this.room.seats : null, id = await idOf(h.key, this.code);
        if (!await verify(h.key, h.proof, oath('host', this.code, nonce, h.nonce)) || (seats && !seats.some(s => s?.id === id))) return lost();
        trusted = true;
        const me = await this.me.identity, proof = await me.sign(oath('guest', this.code, nonce, h.nonce));
        link.send({ t: 'join', key: me.publicKey, proof, name: this.me.name, avatar: this.me.avatar, tab: this.tab, attempt: ++this.attempt } satisfies ToHost);
      };
      link.onClose = lost;
      link.onMessage = raw => {
        last = Date.now();
        const m = parseToGuest(raw, this.code, this.room?.size ?? null);
        if (this.over || !m) return;
        if (m.t === 'hello') { if (!met) { met = true; void introduce(m).catch(lost); } return; }
        // Only a host that proved who it is may end a game we are in.
        if (m.t === 'refused' && this.room?.game && !trusted && m.reason !== 'version') return lost();
        if (m.t === 'refused') { settle(true); return this.finish(m.reason); }
        if (m.t === 'welcome') {
          if (!trusted) return;
          if (inside && referee.started) this.unfair('moves');
          inside = true;
          this.link = link;
          this.hostSaidBye = false;
          this.seat = m.seat;
          clearInterval(this.beat);
          this.beat = setInterval(() => {
            if (Date.now() - last > SILENT_MS) lost(); else link.send({ t: 'ping' } satisfies ToHost);
          }, PING_MS);
          this.probe = () => {
            const asked = Date.now();
            link.send({ t: 'ping' } satisfies ToHost);
            setTimeout(() => { if (last < asked) lost(); }, 3500);
          };
          settle(true);
          if (this.hidden) link.send({ t: 'hidden', hidden: true } satisfies ToHost);
          this.ev.onStatus('online');
          this.newRoom(m.room);
          this.newTurn(referee, m);
          if (m.room.game) this.ev.onPlay(m.room.game, [], m.left);
        } else if (inside) this.hear(m, referee);
      };
      link.send({ t: 'hi', v: PROTOCOL, nonce } satisfies ToHost);
    });
  }

  private newRoom(room: Room) {
    this.room = room;
    this.save();
    this.ev.onRoom(room, this.seat);
  }

  /** The host locked in its secret for a roll: answer with a number of our own. */
  private newTurn(referee: Referee, m: { lock?: string; left: number }) {
    const { game, round } = this.room!;
    this.due = m.left && Date.now() + m.left;
    if (game?.phase !== 'roll') return;
    if (!m.lock) return this.unfair('dice');
    if (!referee.promise(rollKey(this.code, round, game.version), m.lock)) this.unfair('dice');
    if (this.mine.lock !== m.lock) this.mine = { lock: m.lock, mix: newSecret(), shown: !this.hidden };
    else if (referee.answered === m.lock) return;
    referee.answered = m.lock;
    this.link?.send({ t: 'mix', version: game.version, mix: this.mine.mix } satisfies ToHost);
  }

  private unfair(what: Unfair) {
    if (this.told.has(what)) return;
    this.told.add(what);
    this.ev.onUnfair(what);
  }

  /** Checks a step the host reports against the rules and the shared dice. */
  private check(m: ToGuest & { t: 'play' }, referee: Referee) {
    const { game, round } = this.room!, first = m.events[0];
    if (!game || !follows(game, m.game, m.events)) this.unfair('moves');
    if (!game || !first) return;
    referee.started = true;
    if (first.type === 'rolled') {
      const wrong = referee.dice(rollKey(this.code, round, game.version), first.die, m.reveal, this.seat, this.mine);
      if (wrong) this.unfair(wrong);
    }
    if (game.turn === this.seat && this.acted !== game.version && !this.wasHidden && this.due - Date.now() > EARLY_MS) this.unfair('early');
    this.wasHidden = this.hidden;
  }

  private hear(m: ToGuest, referee: Referee) {
    switch (m.t) {
      case 'room':
        if (!roomFollows(this.room!, m.room)) this.unfair('moves');
        return this.newRoom(m.room);
      case 'play':
        this.check(m, referee);
        this.room!.game = m.game;
        this.save();
        this.newTurn(referee, m);
        return this.ev.onPlay(m.game, m.events, m.left);
      case 'chat': return this.heard(m.message);
      case 'bye':
        if (!this.room!.game) return this.finish('hostLeft');
        this.hostSaidBye = true;
        this.next = m.next ?? null;
        this.room!.host = m.next ?? this.room!.host;
    }
  }

  private heard(message: ChatMessage) {
    this.lastChat = message.id;
    this.ev.onChat(message);
  }
}
