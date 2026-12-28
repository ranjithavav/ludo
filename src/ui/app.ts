// The published game: lobby, waiting room, then the game. A board opens only inside a created room.
import type { GameEvent, GameState, Size } from '../game/rules';
import { identity } from '../net/identity';
import type { Unfair } from '../net/fair';
import { NetError, type Net } from '../net/link';
import { AVATARS, canStart, clean, CODE_LENGTH, CREATOR, ENOUGH, NAME_MAX, parseRoom, readCode, SAVED, TURN_MS, type ChatMessage, type ClosedReason, type Room } from '../net/protocol';
import { Session, type Me, type Saved, type SessionEvents, type Status } from '../net/session';
import { COLORS, picture, previewSvg } from './boardSvg';
import { ChatBox } from './chat';
import { el, GameScreen, petals } from './gameScreen';
import { crownSvg, friendSvg, heroSvg } from './art';
import { fullscreenButton } from './fullscreen';
import { installButton } from './install';
import { seatsFor } from '../game/rules';

const CLOSED: Record<ClosedReason, string> = {
  notFound: 'Room not found. Check the code, and ask your friend to keep the game open on their screen.',
  full: 'This room is full. Ask your friend for a new one, or create a room.',
  started: 'This game has already started, so no new players can join.',
  hostLeft: 'The room was closed by its creator.',
  stopped: 'The creator stopped this game.',
  elsewhere: 'You opened this room in another tab or window, so it stopped here.',
  version: 'This page is out of date. Refresh it, and ask your friends to refresh too.',
  blocked: "Couldn't connect to the host's device. Ask them to keep the game open on their screen, then join again.",
  offline: "Couldn't get online. Check your internet connection and try again.",
  unsupported: "This browser can't connect to other players. Try the latest Chrome, Edge or Safari.",
};
const UNFAIR: Record<Unfair, string> = {
  dice: 'A dice roll does not match the numbers the phones agreed on.',
  leftOut: "Your phone's number keeps being left out of the dice rolls.",
  moves: 'A move was made that the rules do not allow.',
  early: 'Your turn was played for you before your time was up.',
};
/** A game is kept until its creator stops it, for the last few rooms this device was in. */
const ROOMS_KEPT = 5;
interface Kept extends Saved { at: number; v: number }

const read = <T>(key: string): T | null => { try { return JSON.parse(localStorage.getItem(key) ?? 'null') as T | null; } catch { return null; } };
const write = (key: string, value: unknown) => {
  try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode: play on without saving */ }
};

interface Play { game: GameState; events: GameEvent[]; deadline: number }

const rooms = (): Record<string, Kept> => {
  const all = read<Record<string, Kept>>('ludo.rooms');
  if (!all || typeof all !== 'object') return {};
  return Object.fromEntries(Object.entries(all).flatMap(([code, k]) => {
    const room = k?.v === SAVED && Number.isFinite(k.at) ? parseRoom(k.room, code) : null;
    if (!room?.seats[k.seat]) return [];
    return [[code, { room, seat: k.seat, at: k.at, v: k.v }]];
  }));
};
const keepRoom = (code: string, saved: Saved | null) => {
  const all = rooms();
  if (saved) all[code] = { ...saved, at: Date.now(), v: SAVED }; else delete all[code];
  write('ludo.rooms', Object.fromEntries(Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, ROOMS_KEPT)));
};

export class App {
  private me: Me;
  private size: Size = 4;
  private session: Session | null = null;
  private room: Room | null = null;
  private seat = -1;
  private screen: GameScreen | null = null;
  private round = 0;
  private queue: Play[] = [];
  private playing = false;
  private banner: HTMLElement | null = null;
  private wake: WakeLockSentinel | null = null;
  private chat = this.newChat();
  /** Redraws the changing parts of the waiting room, leaving a half-typed message alone. */
  private refreshWaiting: (() => void) | null = null;

  constructor(private root: HTMLElement, private net: Net) {
    const me = read<{ name: unknown; avatar: number }>('ludo.me');
    this.me = {
      identity: identity(read<JsonWebKey>('ludo.key'), key => write('ludo.key', key)),
      name: clean(me?.name, NAME_MAX),
      avatar: me && AVATARS[me.avatar] ? me.avatar : Math.floor(Math.random() * AVATARS.length),
    };
    // Earlier versions kept chat messages with a saved game. Saving the games again leaves the messages out.
    if (JSON.stringify(read('ludo.rooms'))?.includes('"chat":')) write('ludo.rooms', rooms());
    addEventListener('hashchange', () => { if (this.linkCode() !== (this.session ? this.room?.code ?? null : null)) this.open(); });
    addEventListener('pagehide', () => this.session?.suspend());
    addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
    document.addEventListener('visibilitychange', () => {
      // Phones freeze a minimised page within seconds; computers keep it going much longer.
      this.session?.setHidden(document.hidden, matchMedia('(pointer: coarse)').matches ? 1000 : 10_000);
      if (!document.hidden) this.session?.nudge();
      if (!document.hidden && this.screen) void this.stayAwake();
    });
    addEventListener('online', () => this.session?.nudge());
    // On iPhones the keyboard covers the page instead of shrinking it, so fit the game to what is visible.
    const seen = window.visualViewport;
    seen?.addEventListener('resize', () => {
      if (seen.scale > 1.01) return;
      document.documentElement.style.setProperty('--vh', `${seen.height}px`);
      if (this.screen) scrollTo(0, 0);
    });
    this.open();
  }

  private newChat() {
    return new ChatBox(
      text => this.session?.say(text) ?? false,
      open => { this.root.querySelector('.game')?.classList.toggle('chatting', open); this.screen?.placeBubbles(); },
    );
  }

  private linkCode() { return readCode(location.hash.slice(1)); }
  private setLink(code: string | null) { history.replaceState(null, '', location.pathname + location.search + (code ? `#${code}` : '')); }

  /** Start from the address: go back to a saved room, or show the lobby. */
  private open() {
    this.session?.suspend();
    this.session = null;
    const code = this.linkCode(), kept = code ? rooms()[code] : null;
    if (code && kept && this.me.name) this.join(code, kept);
    else this.lobby('', code);
  }

  // --------------------------------------------------------------- lobby

  private clear() {
    this.screen?.destroy();
    this.screen = null;
    this.queue = [];
    this.round = 0;
    this.refreshWaiting = null;
    document.title = 'Ludo Royale';
    void this.wake?.release();
    this.wake = null;
    this.notice('');
    document.querySelector('.unfair')?.remove();
    this.root.replaceChildren();
  }

  private page() {
    this.clear();
    const page = el('div', 'lobby'), inner = el('div', 'inner');
    page.append(petals());
    const tools = el('div', 'tools');
    tools.append(fullscreenButton());
    const top = el('div', 'hero'), name = el('div', 'brand');
    name.innerHTML = crownSvg();
    name.append(el('h1', 'logo', 'Ludo'), el('p', 'tagline', 'Royale'));
    top.append(name);
    inner.append(tools, top);
    page.append(inner);
    this.root.append(page);
    return inner;
  }

  private lobby(error = '', code: string | null = null) {
    this.session = null;
    this.room = null;
    const inner = this.page();
    inner.classList.add('home');
    inner.querySelector('.tools')!.prepend(installButton());
    inner.querySelector('.hero')!.insertAdjacentHTML('beforeend', heroSvg());
    if (error) { const e = el('p', 'error', error); e.setAttribute('role', 'alert'); inner.append(e); }

    const open = Object.values(rooms()).sort((a, b) => b.at - a.at);
    if (open.length && !code) {
      const back = el('section', 'panel');
      back.append(el('h2', '', open.length > 1 ? 'Your open games' : 'Your open game'));
      for (const k of open) {
        const names = k.room.seats.flatMap((s, i) => (s && i !== k.seat ? [s.name] : [])).join(', ');
        const row = el('div', 'openroom'), go = el<HTMLButtonElement>('button', 'button', 'Continue');
        row.append(el('b', 'code', k.room.code), el('span', '', names ? `with ${names}` : 'Waiting for players'), go);
        go.setAttribute('aria-label', `Continue ${k.room.code}`);
        go.onclick = () => this.join(k.room.code, k);
        back.append(row);
      }
      inner.append(back);
    }

    const you = el('section', 'panel'), name = el<HTMLInputElement>('input', 'field'), faces = el('div', 'faces');
    name.placeholder = 'Your name';
    name.setAttribute('aria-label', 'Your name');
    name.maxLength = NAME_MAX;
    name.setAttribute('autocomplete', 'nickname');
    name.value = this.me.name;
    name.onchange = () => { this.me.name = clean(name.value, NAME_MAX); write('ludo.me', { name: this.me.name, avatar: this.me.avatar }); };
    AVATARS.forEach((a, i) => {
      const b = el<HTMLButtonElement>('button', '', a);
      b.setAttribute('aria-label', `Picture ${i + 1}`);
      b.setAttribute('aria-pressed', String(i === this.me.avatar));
      b.onclick = () => {
        this.me.avatar = i;
        write('ludo.me', { name: this.me.name, avatar: this.me.avatar });
        faces.querySelectorAll('button').forEach((x, n) => x.setAttribute('aria-pressed', String(n === i)));
      };
      faces.append(b);
    });
    you.append(name, faces);

    const named = () => {
      this.me.name = clean(name.value, NAME_MAX);
      if (!this.me.name) { name.setCustomValidity('Type your name first'); name.reportValidity(); name.oninput = () => name.setCustomValidity(''); return false; }
      write('ludo.me', { name: this.me.name, avatar: this.me.avatar });
      return true;
    };

    const modes = el('div', 'modes'), create = el<HTMLButtonElement>('button', 'button');
    const choose = (size: Size) => {
      this.size = size;
      modes.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.size) === size)));
      create.textContent = `Create ${size}-player room`;
    };
    for (const size of [2, 4, 6] as Size[]) {
      const b = el<HTMLButtonElement>('button', 'mode');
      b.dataset.size = String(size);
      b.append(picture(previewSvg(size), 'preview'), el('b', '', `${size} players`));
      b.onclick = () => choose(size);
      modes.append(b);
    }
    choose(this.size);
    create.onclick = () => { if (named()) void this.create(create); };

    const joinForm = el<HTMLFormElement>('form', 'panel'), row = el('div', 'pair'), box = el<HTMLInputElement>('input', 'field codefield'), join = el<HTMLButtonElement>('button', 'button plain', 'Join room');
    box.placeholder = 'CODE';
    box.setAttribute('aria-label', 'Room code');
    box.maxLength = CODE_LENGTH + 2;
    box.autocomplete = 'off';
    box.autocapitalize = 'characters';
    box.spellcheck = false;
    box.value = code ?? '';
    box.oninput = () => box.setCustomValidity('');
    joinForm.onsubmit = e => {
      e.preventDefault();
      const c = readCode(box.value);
      if (!c) { box.setCustomValidity(`Type the ${CODE_LENGTH}-character room code`); box.reportValidity(); return; }
      if (named()) this.join(c, rooms()[c]);
    };
    row.append(box, join);
    joinForm.append(el('h2', '', code ? "You're invited" : "Join a friend's game"), el('p', '', code ? 'Type your name, then join.' : 'Type the code they sent you.'), row);

    const start = el('section', 'panel wide');
    start.append(el('h2', '', 'Start a new game'), el('p', '', 'You get a room code to send to your friends.'), create);
    const cols = el('div', 'cols'), credit = el('p', 'credit', 'Developed by ');
    credit.append(el('b', '', 'Ranjith A V'));
    if (code) { join.className = 'button'; inner.append(you, joinForm, el('h2', '', 'Or start your own'), modes, start, credit); return; }
    cols.append(start, joinForm);
    inner.append(you, el('h2', '', 'How many are playing?'), modes, cols, credit);
  }

  // ------------------------------------------------------------- session

  private events(): SessionEvents {
    const live = <A extends unknown[]>(f: (...a: A) => void) => (...a: A) => { if (this.token === token) f(...a); };
    const token = (this.token = {});
    return {
      onRoom: live((room: Room, seat: number) => this.showRoom(room, seat)),
      onPlay: live((game: GameState, events: GameEvent[], left: number) => this.play({ game, events, deadline: left && Date.now() + left })),
      onChat: live((m: ChatMessage) => { if (this.chat.isMuted(m.seat)) return; this.screen?.bubble(m.seat, m.text); }),
      onStatus: live((s: Status) => { this.notice(s === 'online' ? '' : s === 'connecting' ? 'Joining the room' : s === 'searching' ? 'Looking for the room. Ask your friend to keep the game open on their screen.' : 'Connection lost. Reconnecting'); }),
      onClosed: live((r: ClosedReason) => { this.setLink(null); this.lobby(CLOSED[r]); }),
      onUnfair: live((u: Unfair) => this.warn(u)),
      onSave: s => { const code = s?.room.code ?? this.room?.code ?? this.linkCode(); if (code) keepRoom(code, s); },
    };
  }
  private token = {};

  private async create(button: HTMLButtonElement) {
    button.disabled = true;
    button.textContent = 'Creating the room';
    this.chat = this.newChat();
    try {
      const made = await Session.create(this.net, { ...this.me }, this.size, this.events());
      this.session = made;
    } catch (e) {
      this.lobby(CLOSED[e instanceof NetError && e.kind === 'unsupported' ? 'unsupported' : 'offline']);
    }
  }

  private join(code: string, saved: Saved | null = null) {
    this.setLink(code);
    this.chat = this.newChat();
    const inner = this.page();
    inner.append(el('div', 'bigcode', code));
    const back = el<HTMLButtonElement>('button', 'button plain', 'Cancel');
    back.style.alignSelf = 'center';
    back.onclick = () => this.leave();
    inner.append(back);
    this.session = Session.join(this.net, { ...this.me }, code, this.events(), saved);
  }

  private leave() {
    this.token = {};
    this.session?.leave();
    this.setLink(null);
    this.lobby();
  }

  /** Anyone can exit and leave the game running. The creator can also stop it for everyone. */
  private exit() {
    const s = this.session, game = this.room?.game, creator = !!s?.isCreator;
    if (!game && !creator) return this.leave();
    const box = el<HTMLDialogElement>('dialog', 'result ask');
    const option = (cls: string, label: string, run: () => void) => {
      const b = el<HTMLButtonElement>('button', cls, label);
      b.onclick = () => { box.close(); run(); };
      return b;
    };
    box.onclose = () => box.remove();
    box.append(el('h2', '', game ? 'Exit the room?' : 'Stop this room?'));
    if (game) box.append(el('p', '', 'The game stays open for the others, and you can come back to it.'), option('button', 'Exit room', () => this.leave()));
    if (creator) box.append(
      el('p', '', !s.isConnected ? "You are not connected, so the others won't see that you stopped it." : game ? 'Or end the game for everyone. It cannot be continued.' : 'The room closes for everyone.'),
      option('button danger', 'Stop and exit', () => this.stopAll()));
    box.append(option('button plain', game?.phase === 'over' ? 'Go back' : game ? 'Keep playing' : 'Keep waiting', () => {}));
    this.root.append(box);
    box.showModal();
  }

  /** This phone caught the host doing something it should not. The game goes on if the player wants. */
  private warn(what: Unfair) {
    const { room } = this, box = el<HTMLDialogElement>('dialog', 'result ask unfair'), stay = el<HTMLButtonElement>('button', 'button', 'Keep playing'), go = el<HTMLButtonElement>('button', 'button plain', 'Exit room');
    const host = room?.seats[room.host]?.name;
    stay.onclick = () => box.close();
    go.onclick = () => { box.close(); this.exit(); };
    box.onclose = () => box.remove();
    box.append(el('h2', '', 'This game may not be fair'), el('p', '', UNFAIR[what]), el('p', '', `The game is run by ${host ? `${host}'s` : "another player's"} device, and it may have been altered.`), stay, go);
    document.body.append(box);
    box.showModal();
  }

  private stopAll() {
    this.token = {};
    this.session?.stopGame();
    if (this.room) keepRoom(this.room.code, null);
    this.setLink(null);
    this.lobby();
  }

  private notice(text: string) {
    this.banner?.remove();
    this.banner = null;
    if (!text) return;
    this.banner = el('div', 'banner', text);
    this.banner.setAttribute('role', 'status');
    document.body.append(this.banner);
  }

  // ---------------------------------------------------------------- room

  private showRoom(room: Room, seat: number) {
    this.room = room;
    this.seat = seat;
    if (this.linkCode() !== room.code) this.setLink(room.code);
    this.chat.setTalkers(room.seats.map(s => s && { id: s.id, name: s.name }), seat);
    if (!room.game) { if (!this.refreshWaiting) this.waiting(); return this.refreshWaiting!(); }
    if (!this.screen || this.round !== room.round) this.startGame(room);
    this.screen!.setAway(room.seats.map(s => (s?.online ? '' : s?.left ? 'left' : 'away')));
    const here = room.seats.filter(s => s?.online).length;
    this.screen!.setAgain(room.again.includes(seat), Math.max(1, here - room.again.length));
  }

  private waiting() {
    const code = this.room!.code, inner = this.page(), wait = el('div', 'wait'), link = `${location.origin}${location.pathname}#${code}`;
    const invite = el('section', 'panel'), row = el('div', 'pair'), share = el<HTMLButtonElement>('button', 'button green', 'Copy link');
    share.style.flex = '1';
    share.onclick = async () => {
      if (typeof navigator.share === 'function' && matchMedia('(pointer: coarse)').matches) {
        try { await navigator.share({ title: 'Ludo Royale', text: `Play Ludo Royale with me. Room code: ${code}`, url: link }); } catch { /* closed the share sheet */ }
        return;
      }
      try { await navigator.clipboard.writeText(link); share.textContent = 'Link copied'; } catch { share.textContent = `Send the code ${code}`; }
    };
    if (typeof navigator.share === 'function' && matchMedia('(pointer: coarse)').matches) share.textContent = 'Send invite';
    const leave = el<HTMLButtonElement>('button', 'button plain', this.seat === CREATOR ? 'Stop and exit' : 'Exit room');
    leave.onclick = () => this.exit();
    row.append(share, leave);
    invite.append(el('p', '', 'Room code'), el('div', 'bigcode', code), row);

    const seats = el('ul', `seats of${this.room!.size}`), title = el('h2', '');
    title.setAttribute('role', 'status');
    title.className = 'waitline';
    const friend = el('div', '');
    friend.innerHTML = friendSvg();
    const mine = this.seat === CREATOR, { size } = this.room!, enough = ENOUGH[size], start = el<HTMLButtonElement>('button', 'button green', '');
    start.hidden = true;
    start.onclick = () => this.session?.start();
    const early = enough < size ? `, or when ${mine ? 'you start it' : 'the creator starts it'} with at least ${enough} players` : '';
    wait.append(invite, el('h2', 'rule', 'Players'), seats, title, start, friend, el('p', 'credit', `Keep this page open. The game starts by itself when every seat is filled${early}.`));
    inner.append(wait);
    this.refreshWaiting = () => {
      const { room, seat } = this, left = room!.seats.filter(s => !s).length, colours = seatsFor(room!.size);
      seats.replaceChildren();
      room!.seats.forEach((s, i) => {
        const li = el('li', s ? '' : 'empty'), a = el('span', 'avatar', s ? AVATARS[s.avatar] ?? '🙂' : ''), k = COLORS[colours[i]];
        a.style.cssText = `--c:${k.base};--l:${s ? k.light : 'transparent'}`;
        li.append(a, el('span', '', s ? s.name + (i === seat ? ' (you)' : '') : 'Waiting'));
        if (!s) a.innerHTML = '<svg viewBox="0 0 24 24" width="70%" aria-hidden="true"><path d="M12 12a4.6 4.6 0 1 0 0-9.2 4.6 4.6 0 0 0 0 9.2ZM3 22c0-5 4-8 9-8s9 3 9 8Z" fill="#c3c8cf"/></svg>';
        if (s && !s.online) li.append(el('small', '', 'Reconnecting'));
        else if (s && i === room!.host) li.append(el('small', '', 'Host'));
        seats.append(li);
      });
      const text = left ? `Waiting for ${left} more player${left > 1 ? 's' : ''}` : 'Waiting for everyone to reconnect';
      if (title.textContent !== text) title.textContent = text;
      start.hidden = !mine || !canStart(room!);
      start.textContent = `Start with ${room!.size - left} players`;
    };
  }

  // ---------------------------------------------------------------- game

  private startGame(room: Room) {
    this.clear();
    this.round = room.round;
    this.screen = new GameScreen(this.root, room.game!, {
      names: room.seats.map(s => s?.name ?? ''),
      avatars: room.seats.map(s => AVATARS[s?.avatar ?? -1] ?? '🙂'),
      code: room.code, you: this.seat,
      controls: p => p === this.seat && !this.room?.paused,
      onRoll: () => this.session?.roll(),
      onMove: t => this.session?.move(t),
      leaveText: 'Exit room',
      paused: () => !!this.room?.paused,
      onLeave: () => this.exit(),
      onAgain: () => this.session?.playAgain(),
    });
    this.chat.toggle(false);
    this.screen.foot.append(this.chat.bar, this.chat.panel);
    this.root.querySelector('.game')!.classList.add(seatsFor(room.size)[this.seat] % 3 === 0 && room.size !== 6 || (room.size === 6 && this.seat > 2) ? 'chat-right' : 'chat-left');
    void this.stayAwake();
  }

  /** Show plays one after another, catching up quickly when several are waiting. */
  private async play(p: Play) {
    this.queue.push(p);
    if (this.playing) { this.screen?.hurry(true); return; }
    this.playing = true;
    while (this.queue.length) {
      const next = this.queue.shift()!, screen = this.screen;
      if (!screen) continue;
      screen.hurry(this.queue.length > 0);
      if (next.events.length) await screen.show(next.game, next.events); else screen.sync(next.game);
      if (screen !== this.screen || this.queue.length) continue;
      screen.setDeadline(next.deadline, TURN_MS);
      const { turn, phase } = next.game, over = phase === 'over';
      this.chat.setTurn(over ? '' : `${this.room?.seats[turn]?.name ?? 'Someone'} is playing`, !over && turn === this.seat);
      if (over) this.chat.toggle(false);
      document.title = !over && turn === this.seat && !this.room?.paused ? 'Your turn! Ludo Royale' : 'Ludo Royale';
    }
    this.playing = false;
  }

  private async stayAwake() {
    try { this.wake = await navigator.wakeLock?.request('screen') ?? null; } catch { /* not allowed here */ }
  }
}
