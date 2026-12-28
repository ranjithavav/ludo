// The game screen. It shows a state, plays events as animation, and reports taps.
// It knows no rules beyond "which tokens may move", so an online room can drive it the same way.
import { boardFor, spot, type Point } from '../game/board';
import { goal, legalMoves, YARD, type GameEvent, type GameState } from '../game/rules';
import { boardSvg, COLORS, picture, piecesSvg, tokenSvg } from './boardSvg';
import { crownSvg, laurelSvg } from './art';
import { fullscreenButton } from './fullscreen';
import { clipFor } from '../chat/phrases';
import { sound, soundButton } from './sound';
import { hush, loadVoices, speak } from './voice';

export interface ScreenOptions {
  names: string[];
  avatars: string[];
  /** May the person at this device act for this player? */
  controls: (player: number) => boolean;
  onRoll: () => void;
  onMove: (token: number) => void;
  onLeave: () => void;
  /** What the leave button says. */
  leaveText?: string;
  /** True while everyone else is away, so nothing can be played. */
  paused?: () => boolean;
  onAgain: () => void;
  /** Room code to show at the top. */
  code?: string;
  /** Player at this device, when there is just one. */
  you?: number;
}

export const el = <T extends HTMLElement = HTMLElement>(tag: string, cls: string, text = '') => {
  const e = document.createElement(tag) as T;
  e.className = cls;
  e.textContent = text;
  return e;
};

const SVG = 'http://www.w3.org/2000/svg';
const PIPS: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const PLACE = ['1st', '2nd', '3rd', '4th', '5th', '6th'];

let leaves: HTMLImageElement | null = null;
/** The leaf pattern behind everything, as one picture. */
export const petals = () => {
  if (leaves) return leaves.cloneNode() as HTMLImageElement;
  let s = '';
  for (let r = 1; r < 8; r++) for (let i = 0; i < r * 8; i++)
    s += `<path transform="rotate(${(i * 45) / r}) translate(0 ${-r * 125})" d="M0 -52C34 -18 30 26 0 52C-30 26 -34 -18 0 -52Z"/>`;
  leaves = picture(`<svg viewBox="-950 -950 1900 1900" fill="none" stroke="#fff" stroke-width="5">${s}</svg>`, 'petals');
  return leaves.cloneNode() as HTMLImageElement;
};

interface Box { left: number; right: number; top: number; bottom: number }
interface Token { player: number; index: number; g: SVGGElement; x: number; y: number; scale: number }

export class GameScreen {
  private tokens: Token[] = [];
  private cards: HTMLElement[] = [];
  private svg!: SVGSVGElement;
  private layer!: SVGGElement;
  private tray!: HTMLElement;
  /** Everyone has a dice of their own, seen from above. It keeps showing their last roll. */
  private dice: HTMLButtonElement[] = [];
  private title!: HTMLElement;
  private hint!: HTMLElement;
  private dock!: HTMLElement;
  private skipping = false;
  private away: ('' | 'away' | 'left')[] = [];
  private again: HTMLButtonElement | null = null;
  private result: HTMLDialogElement | null = null;
  /** Where a room puts its chat. */
  readonly foot = el('div', 'foot');
  private bubbles: { player: number; node: HTMLElement }[] = [];
  private movable: number[] = [];
  private gone = false;
  private readonly wide = matchMedia('(orientation: landscape) and (min-width: 640px)');
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)');
  private readonly placeTray = () => {
    (this.wide.matches ? this.cards[this.state.turn] : this.dock).append(this.tray);
  };

  constructor(private root: HTMLElement, private state: GameState, private opts: ScreenOptions) {
    this.build();
    this.wide.addEventListener('change', this.placeTray);
    addEventListener('resize', this.placeBubbles);
    if (opts.code) void loadVoices();
    this.render();
  }

  destroy() {
    this.gone = true;
    hush();
    this.wide.removeEventListener('change', this.placeTray);
    removeEventListener('resize', this.placeBubbles);
    this.root.replaceChildren();
  }

  /** Jump straight to a state, without animation. */
  sync(state: GameState) {
    this.state = state;
    this.render();
  }

  /** While on, moves are shown at once: used to catch up. */
  hurry(on: boolean) { this.skipping = on; }

  /** When the current turn runs out (a Date.now() time), or 0 for no limit. */
  setDeadline(at: number, total: number) {
    const left = at - Date.now(), clock = this.tray.querySelector<HTMLElement>('.clock')!;
    clock.getAnimations().forEach(a => a.cancel());
    clock.hidden = !at || this.state.phase === 'over';
    if (clock.hidden || left <= 0) return;
    clock.animate([{ transform: `scaleX(${Math.min(1, left / total)})` }, { transform: 'scaleX(0)' }], { duration: left, fill: 'forwards' });
  }

  /** Mark players who lost their connection or exited the room. */
  setAway(away: ('' | 'away' | 'left')[]) {
    this.away = away;
    this.cards.forEach((_, i) => this.status(i));
  }

  /** Play what a player says, and show it for a few seconds, longer when there is more to read. Then it is gone. */
  bubble(player: number, text: string) {
    const clip = clipFor(text);
    if (clip) void speak(clip); else if (player !== this.opts.you) sound('chat');
    const game = this.cards[player].closest<HTMLElement>('.game')!, short = !clip, node = el('div', `bubble${short ? ' short' : ''}`);
    const words = el('span', short ? 'big' : '', clip ? `🔊 ${text}` : text);
    node.setAttribute('role', 'status');
    node.append(el('small', '', player === this.opts.you ? 'You' : this.opts.names[player]), words);
    // One each when several people talk at once, otherwise up to two.
    const mine = this.bubbles.filter(b => b.player === player), others = this.bubbles.length - mine.length;
    mine.slice(0, Math.max(0, mine.length - (others > 1 ? 0 : 1))).forEach(b => this.unbubble(b.node));
    this.bubbles.push({ player, node });
    game.append(node);
    this.placeBubbles();
    setTimeout(() => this.unbubble(node), Math.min(12_000, 4500 + text.length * 60));
  }

  private unbubble(node: HTMLElement) {
    node.remove();
    this.bubbles = this.bubbles.filter(b => b.node !== node);
  }

  /**
   * Beside the player's card, or above the chat panel on that player's side when it covers the card.
   * Never on top of each other: when there is no room left, the oldest goes early.
   */
  readonly placeBubbles = () => { while (this.bubbles.length && !this.tryPlace()) this.unbubble(this.bubbles[0].node); };

  private tryPlace(): boolean {
    const game = this.cards[0].closest<HTMLElement>('.game')!, g = game.getBoundingClientRect(), panel = game.querySelector('.chat.open')?.getBoundingClientRect();
    const hit = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    const placed: Box[] = [];
    for (const { player, node } of this.bubbles) {
      const c = this.cards[player].getBoundingClientRect(), w = node.offsetWidth, h = node.offsetHeight;
      const at = (middle: number, top: number): Box => { const left = Math.max(g.left + 8, Math.min(g.right - w - 8, middle - w / 2)); return { left, right: left + w, top, bottom: top + h }; };
      const below = c.bottom + h + 14 <= g.bottom - 60;
      let box = at(c.left + c.width / 2, below ? c.bottom + 8 : c.top - h - 8), up = !below;
      if (!c.width || (panel && (hit(c, panel) || hit(box, panel)))) {
        const p = panel ?? this.foot.getBoundingClientRect();
        const { seat } = this.state.players[player], { size } = this.state;
        const side = size === 6 ? (seat === 3 || seat === 0 ? 0.5 : seat > 3 ? 0.17 : 0.83) : seat % 3 ? 0.75 : 0.25;
        box = at(p.left + p.width * side, p.top - h - 8);
        up = true;
      }
      for (let i = 0, other; i < 12 && (other = placed.find(o => hit(o, box))); i++) box = at((box.left + box.right) / 2, up ? other.top - h - 6 : other.bottom + 6);
      const fits = (b: Box) => b.top >= g.top + 8 && b.bottom <= g.bottom - 8 && !(panel && hit(b, panel)) && !placed.some(o => hit(o, b));
      if (!fits(box)) {
        // That column is full: take the nearest free spot anywhere.
        let best: Box | null = null, near = Infinity;
        for (let top = g.top + 8; top + h <= g.bottom - 8; top += 12)
          for (let left = g.left + 8; left + w <= g.right - 8; left += 12) {
            const far = Math.hypot(left - box.left, top - box.top);
            if (far >= near) continue;
            const spot = { left, right: left + w, top, bottom: top + h };
            if (fits(spot)) { best = spot; near = far; }
          }
        if (best) box = best; else if (this.bubbles.length > 1) return false;
      }
      placed.push(box);
      node.style.left = `${box.left - g.left}px`;
      node.style.top = `${Math.max(8, Math.min(g.height - h - 8, box.top - g.top))}px`;
    }
    return true;
  }

  /** On the results screen: how many players want another game. */
  setAgain(mine: boolean, waiting: number) {
    if (!this.again) return;
    this.again.disabled = mine;
    this.again.textContent = mine ? `Waiting for ${waiting} more` : 'Play again';
  }

  /** Play what happened, then settle on the new state. */
  async show(state: GameState, events: GameEvent[]) {
    this.setMovable([]);
    this.dice.forEach(d => { d.disabled = true; });
    for (const e of events) {
      if (this.gone) return;
      await this.play(e, state);
    }
    if (this.gone) return;
    this.state = state;
    this.render();
  }

  private build() {
    const { state, opts } = this;
    const screen = el('div', `game n${state.size}`);
    screen.innerHTML = `<header><h1 class="logo">Ludo Royale</h1></header>
      <aside class="side left"></aside><main>${boardSvg(state.size)}${piecesSvg(state.size)}</main><aside class="side right"></aside><div class="dock"></div>`;
    screen.prepend(petals());
    screen.append(this.foot);
    const $ = <T extends Element>(q: string) => screen.querySelector<T>(q)!;
    const leave = el<HTMLButtonElement>('button', 'chip', opts.leaveText ?? 'Leave');
    leave.onclick = opts.onLeave;
    const chip = el('span', 'chip', opts.code ? '' : `${state.size} players`);
    if (opts.code) chip.append(el('span', 'word', 'Room'), el('b', 'code', opts.code));
    $('header').append(fullscreenButton(), soundButton(hush), chip, leave);

    // Cards sit beside their own yard; on phones CSS turns both sides into one strip.
    const left = state.size === 6 ? [5, 4, 3] : [0, 3];
    state.players.forEach((p, i) => {
      const none = state.empty?.includes(i), k = COLORS[p.seat], card = el('section', `card at${p.seat}${none ? ' away' : ''}`);
      card.style.cssText = `--c:${k.base};--l:${k.light};--ink:${k.ink};order:${left.includes(p.seat) ? left.indexOf(p.seat) : p.seat}`;
      const who = el('div', 'who'), info = el('div', 'info'), pips = el('div', 'pips');
      for (let n = 0; n < 4; n++) pips.append(el('i', ''));
      const name = el('div', 'name', i === opts.you || none ? '' : opts.names[i]);
      if (none) name.append(el('span', 'long', 'Empty seat'), el('span', 'short', 'Empty'));
      if (i === opts.you) name.append(el('span', 'long', `${opts.names[i]} (you)`), el('span', 'short', 'You'));
      info.append(name, el('div', 'status'));
      if (!none) info.append(pips);
      who.append(el('div', 'avatar', none ? '' : opts.avatars[i]), info);
      const die = el<HTMLButtonElement>('button', 'die fresh');
      for (let n = 0; n < 9; n++) die.append(el('i', ''));
      die.onclick = () => { die.disabled = true; opts.onRoll(); };
      this.dice.push(die);
      this.face(i, 5);
      if (!none) who.append(die);
      card.append(who);
      this.cards.push(card);
      $(left.includes(p.seat) ? '.left' : '.right').append(card);
    });

    this.tray = el('div', 'tray');
    const say = el('div', 'say');
    say.setAttribute('aria-live', 'polite');
    this.title = el('div', 'title');
    this.hint = el('div', 'hint');
    say.append(this.title, this.hint);
    this.tray.append(say, el('div', 'clock'));

    this.svg = $('svg.pieces');
    this.layer = $('.tokens');
    this.dock = $('.dock');
    state.players.forEach((p, player) => !state.empty?.includes(player) && p.tokens.forEach((_, index) => {
      const g = document.createElementNS(SVG, 'g');
      g.innerHTML = tokenSvg(p.seat);
      g.setAttribute('class', 'token');
      g.dataset.player = String(player);
      g.dataset.token = String(index);
      g.addEventListener('keydown', e => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        this.pick(index);
      });
      this.tokens.push({ player, index, g, x: 0, y: 0, scale: 1 });
    }));
    // On a phone a square is smaller than a fingertip, so a tap picks the nearest movable token.
    this.svg.addEventListener('click', e => {
      const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(this.svg.getScreenCTM()!.inverse());
      const near = this.tokens
        .filter(t => t.player === this.state.turn && this.movable.includes(t.index))
        .map(t => ({ t, d: Math.hypot(t.x - p.x, t.y - 0.3 - p.y) }))
        .sort((a, b) => a.d - b.d)[0];
      if (near && near.d < 1.7) this.pick(near.t.index);
    });
    this.root.replaceChildren(screen);
  }

  private pick(token: number) {
    if (!this.movable.includes(token)) return;
    this.setMovable([]);
    this.opts.onMove(token);
  }

  private render() {
    const { state, opts } = this, over = state.phase === 'over', mine = !over && opts.controls(state.turn);
    state.players.forEach((p, i) => {
      const card = this.cards[i], home = p.tokens.filter(t => t === goal(state.size)).length;
      card.classList.toggle('active', i === state.turn && !over);
      this.status(i);
      card.querySelectorAll('.pips i').forEach((pip, n) => pip.classList.toggle('on', n < home));
    });
    const k = COLORS[state.players[state.turn].seat];
    this.tray.style.cssText = `--c:${k.base};--ink:${k.ink}`;
    this.placeTray();
    this.layout();
    if (state.die !== null) this.face(state.turn, state.die, true);
    this.dice.forEach((d, i) => { d.disabled = !(mine && i === state.turn && state.phase === 'roll'); });
    this.setMovable(mine ? legalMoves(state) : []);
    const name = opts.names[state.turn];
    const you = state.turn === opts.you;
    if (state.phase === 'roll') this.say(you ? 'Your turn' : `${name}'s turn`, mine ? 'Tap the dice' : 'Waiting for a roll');
    if (state.phase === 'move') this.say(`${you ? 'You' : name} rolled ${state.die}`, mine ? 'Pick a token' : 'Choosing a token');
    if (!over && opts.paused?.()) this.say('Game paused', 'Waiting for others to come back');
    if (over) this.showResult();
  }

  /** Turns a player's dice to a number. Until they have rolled, it is only a pale picture of a dice. */
  private face(player: number, value: number, real = false) {
    const die = this.dice[player];
    [...die.children].forEach((c, n) => { c.className = PIPS[value].includes(n) ? 'pip' : ''; });
    if (real) die.classList.remove('fresh');
    const whose = player === this.opts.you ? 'Your' : `${this.opts.names[player]}'s`;
    die.setAttribute('aria-label', die.classList.contains('fresh') ? `${whose} dice` : `${whose} dice: ${value}`);
  }

  /** Tumbles through a few numbers and lands on the one rolled. */
  private async tumble(player: number, value: number) {
    if (!this.skipping) sound('dice');
    if (!this.calm.matches && !this.skipping && !document.hidden) {
      this.dice[player].animate([{ transform: 'none' }, { transform: 'rotate(200deg) scale(1.18)', offset: 0.5 }, { transform: 'rotate(360deg)' }], { duration: 720, easing: 'ease-out' });
      for (let i = 0; i < 8; i++) { this.face(player, ((value + i * 2 + (i % 3)) % 6) + 1); await this.wait(90); }
    }
    this.face(player, value, true);
  }

  private status(i: number) {
    if (this.state.empty?.includes(i)) return;
    const { size, players, ranking, phase } = this.state, place = ranking.indexOf(i), away = phase !== 'over' && this.away[i];
    this.cards[i].classList.toggle('away', !!away);
    this.cards[i].querySelector('.status')!.textContent = away ? (away === 'left' ? 'Left the room' : 'Not connected') : place >= 0 ? `Finished ${PLACE[place]}`
      : `${players[i].tokens.filter(t => t === goal(size)).length} of 4 home`;
  }

  private say(title: string, hint: string) {
    this.title.textContent = title;
    this.hint.textContent = hint;
  }

  private setMovable(movable: number[]) {
    this.movable = movable;
    for (const t of this.tokens) {
      const on = t.player === this.state.turn && movable.includes(t.index);
      t.g.classList.toggle('movable', on);
      for (const [a, v] of [['tabindex', '0'], ['role', 'button'], ['aria-label', `Move token ${t.index + 1}`]])
        if (on) t.g.setAttribute(a, v); else t.g.removeAttribute(a);
    }
  }

  /** Put every token on its spot, sharing the square when there are several. */
  private layout() {
    const { size, players } = this.state, groups = new Map<string, Token[]>();
    for (const t of this.tokens) {
      const { seat, tokens } = players[t.player], p = spot(size, seat, t.index, tokens[t.index]);
      const key = `${p.x.toFixed(2)},${p.y.toFixed(2)}`;
      groups.set(key, [...(groups.get(key) ?? []), t]);
    }
    for (const group of groups.values()) group.forEach((t, i) => {
      const { seat, tokens } = players[t.player], p = spot(size, seat, t.index, tokens[t.index]), n = group.length;
      if (tokens[t.index] === goal(size)) {
        const a = boardFor(size).goalAngle[seat], d = (i - (n - 1) / 2) * (n > 2 ? 0.42 : 0.5);
        this.put(t, p.x + d * Math.cos(a), p.y + d * Math.sin(a) + 0.06, 0.62);
        return;
      }
      const a = (i / n) * 2 * Math.PI + Math.PI / (n === 2 ? 1 : 4), off = n === 1 ? 0 : n === 2 ? 0.22 : 0.28;
      this.put(t, p.x + off * Math.cos(a), p.y + 0.06 + off * Math.sin(a), n === 1 ? 1 : n === 2 ? 0.8 : n < 5 ? 0.66 : 0.52);
    });
    this.stack();
  }

  private put(t: Token, x: number, y: number, scale = t.scale, lift = 0) {
    Object.assign(t, { x, y, scale });
    t.g.setAttribute('transform', `translate(${x.toFixed(3)} ${(y - lift).toFixed(3)}) scale(${scale})`);
  }

  /** Lower tokens are nearer, so they are drawn last. */
  private stack() {
    this.layer.append(...[...this.tokens].sort((a, b) => a.y - b.y).map(t => t.g));
  }

  private token(player: number, index: number) {
    return this.tokens.find(t => t.player === player && t.index === index)!;
  }

  private wait(ms: number) {
    return this.calm.matches || this.skipping || document.hidden ? Promise.resolve() : new Promise<void>(r => setTimeout(r, ms));
  }

  private slide(t: Token, to: Point, ms: number, lift: number) {
    const from = { x: t.x, y: t.y };
    if (this.calm.matches || this.skipping || document.hidden) { this.put(t, to.x, to.y); return Promise.resolve(); }
    return new Promise<void>(finish => {
      // A page in the background gets no frames, so never wait for them alone.
      const guard = setTimeout(() => { this.put(t, to.x, to.y); done(); }, ms + 250);
      let ended = false;
      const done = () => { ended = true; clearTimeout(guard); finish(); };
      const t0 = performance.now();
      const frame = (now: number) => {
        if (ended) return;
        const f = Math.min(1, Math.max(0, (now - t0) / ms));
        this.put(t, from.x + (to.x - from.x) * f, from.y + (to.y - from.y) * f, t.scale, lift * 4 * f * (1 - f));
        if (f < 1 && !this.gone) requestAnimationFrame(frame); else done();
      };
      requestAnimationFrame(frame);
    });
  }

  private async play(e: GameEvent, next: GameState) {
    const { size, players } = this.state, you = e.player === this.opts.you, name = you ? 'You' : this.opts.names[e.player];
    const at = (player: number, token: number, steps: number): Point => {
      const p = spot(size, players[player].seat, token, steps);
      return { x: p.x, y: p.y + 0.06 };
    };
    switch (e.type) {
      case 'rolled': {
        this.say(this.opts.names[e.player], 'Rolling');
        await this.tumble(e.player, e.die);
        this.say(`${name} rolled ${e.die}`, '');
        await this.wait(250);
        break;
      }
      case 'noMove':
        this.hint.textContent = 'No move possible';
        await this.wait(1000);
        break;
      case 'threeSixes':
        this.say('Three 6s in a row', 'Turn lost');
        await this.wait(1400);
        break;
      case 'moved': {
        const t = this.token(e.player, e.token);
        this.hint.textContent = '';
        t.scale = 1;
        this.layer.append(t.g);
        for (let s = e.from === YARD ? 0 : e.from + 1; s <= e.to; s++) {
          if (!this.skipping && (!this.calm.matches || s === e.to)) sound('step');
          await this.slide(t, at(e.player, e.token, s), e.from === YARD ? 320 : 170, 0.45);
        }
        break;
      }
      case 'captured': {
        const t = this.token(e.player, e.token);
        this.say(you ? 'Your token is caught' : `${name}'s token is caught`, 'Back to the yard');
        this.layer.append(t.g);
        if (!this.skipping) sound('back');
        await this.slide(t, at(e.player, e.token, YARD), 520, 1.6);
        break;
      }
      case 'home':
        this.say(`${name} got a token home`, '');
        await this.wait(700);
        break;
      case 'finished':
        this.say(`${name} finished ${PLACE[e.place - 1]}`, '');
        await this.wait(1200);
        break;
      case 'rollAgain':
        if (next.phase === 'roll') this.hint.textContent = 'Roll again';
        break;
    }
  }

  private showResult() {
    if (this.result) return;
    this.tray.remove();
    const box = el<HTMLDialogElement>('dialog', 'result'), list = el('ol', '');
    const first = this.state.ranking[0], you = this.opts.you, mine = you === undefined ? -1 : this.state.ranking.indexOf(you);
    const face = el('div', 'winner'), pic = el('span', 'avatar', this.opts.avatars[first]), wk = COLORS[this.state.players[first].seat];
    pic.style.cssText = `--c:${wk.base};--l:${wk.light}`;
    face.innerHTML = laurelSvg();
    face.append(pic);
    const rain = el('div', 'confetti');
    rain.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 26; i++) { const bit = el('i', ''); bit.style.cssText = `left:${(i * 61) % 97}%;top:${(i * 17) % 43}%;background:${COLORS[i % 6].base};rotate:${i * 47}deg`; rain.append(bit); }
    const top = el('div', 'crowned');
    top.innerHTML = crownSvg();
    box.append(rain, top, el('h2', 'ribbon', first === you ? 'You win!' : `${this.opts.names[first]} wins!`), face);
    if (mine >= 0) box.append(el('p', 'cheer', mine === 0 ? 'Congratulations!' : 'Well played!'), el('p', '', `You finished in ${PLACE[mine]} place`));
    this.state.ranking.forEach((p, i) => {
      const row = el('li', ''), k = COLORS[this.state.players[p].seat], avatar = el('span', 'avatar', this.opts.avatars[p]);
      avatar.style.cssText = `--c:${k.base};--l:${k.light}`;
      const home = this.state.players[p].tokens.filter(t => t === goal(this.state.size)).length;
      row.append(el('b', '', PLACE[i]), avatar, el('span', '', this.opts.names[p]), el('small', '', `${home} home`));
      list.append(row);
    });
    const again = el<HTMLButtonElement>('button', 'button green', 'Play again'), leave = el<HTMLButtonElement>('button', 'button plain', this.opts.leaveText ?? 'Leave');
    this.again = again;
    this.result = box;
    box.oncancel = e => e.preventDefault();
    again.onclick = this.opts.onAgain;
    leave.onclick = this.opts.onLeave;
    box.append(list, again, leave);
    this.root.append(box);
    box.showModal();
  }
}
