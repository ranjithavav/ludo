// Choosing what to say: a bar under the board, and a panel with voice clips and emoji.
// What is said is heard, pops up beside the player for a few seconds (see GameScreen.bubble), and is kept nowhere.
import { EMOJI, QUICK, VOICES } from '../chat/phrases';
import { el } from './gameScreen';

export interface Talker { id: string; name: string }

const button = (cls: string, text: string, label = '') => {
  const b = el<HTMLButtonElement>('button', cls, text);
  b.type = 'button';
  if (label) { b.setAttribute('aria-label', label); b.title = label; }
  return b;
};
const TABS = [...VOICES.map(v => ({ icon: v.icon, name: v.name })), { icon: '😀', name: 'Emoji' }];

export class ChatBox {
  readonly bar = el('div', 'chatbar');
  readonly panel = el('section', 'chat');
  private note = el('p', 'note');
  private mutes = el('div', 'mutes');
  private turn = button('turn', '');
  private title = el('h2', '');
  private choices = el('div', 'choices');
  private tabs = TABS.map(({ icon, name }, i) => { const b = button('tab', icon, name); b.onclick = () => this.pick(i); return b; });
  private talkers: (Talker | null)[] = [];
  private muted = new Set<string>();
  private you = -1;

  constructor(private send: (text: string) => boolean, private onToggle: (open: boolean) => void) {
    const open = button('openchat', '', 'Voice messages');
    open.append(el('span', '', '🔊 Voice messages'));
    open.onclick = () => this.toggle(true);
    this.bar.append(open, ...QUICK.map(e => this.quick(e)));

    const head = el('header', 'chathead'), mute = button('small', '🔇', 'Mute'), close = button('small close', '✕', 'Close');
    mute.setAttribute('aria-expanded', 'false');
    mute.onclick = () => { this.mutes.hidden = !this.mutes.hidden; mute.setAttribute('aria-expanded', String(!this.mutes.hidden)); };
    close.onclick = () => this.toggle(false);
    this.turn.onclick = () => this.toggle(false);
    this.mutes.hidden = true;
    head.append(this.title, this.turn, mute, close);

    this.panel.setAttribute('aria-label', 'Voice messages');
    const tabs = el('div', 'tabs');
    tabs.append(...this.tabs);
    this.note.setAttribute('role', 'status');
    this.note.hidden = true;
    this.panel.append(head, this.mutes, tabs, this.choices, this.note);
    this.pick(0);
    this.setTurn('', false);
  }

  toggle(open: boolean) {
    this.panel.classList.toggle('open', open);
    this.bar.hidden = open;
    this.note.hidden = true;
    this.onToggle(open);
  }

  setTalkers(talkers: (Talker | null)[], you: number) {
    if (JSON.stringify([talkers, you]) === JSON.stringify([this.talkers, this.you])) return;
    this.talkers = talkers;
    this.you = you;
    this.mutes.replaceChildren(...talkers.flatMap((t, i) => {
      if (!t || i === you) return [];
      const b = button('phrase', '');
      const label = () => {
        const off = this.muted.has(t.id);
        b.textContent = off ? `${t.name}: muted` : t.name;
        b.setAttribute('aria-pressed', String(off));
      };
      b.onclick = () => { if (!this.muted.delete(t.id)) this.muted.add(t.id); label(); };
      label();
      return [b];
    }));
  }

  setTurn(text: string, mine: boolean) {
    this.turn.textContent = mine ? 'Your turn' : text;
    this.turn.hidden = !text && !mine;
    this.turn.disabled = !mine;
    this.turn.classList.toggle('mine', mine);
  }

  isMuted(seat: number) { const t = this.talkers[seat]; return !!t && this.muted.has(t.id); }

  private pick(at: number) {
    this.tabs.forEach((b, i) => b.setAttribute('aria-pressed', String(i === at)));
    this.title.textContent = TABS[at].name;
    this.choices.scrollTop = 0;
    this.choices.classList.toggle('emojis', at === VOICES.length);
    this.choices.replaceChildren(...(VOICES[at]?.clips.map(c => c.text) ?? EMOJI).map(text => {
      const b = VOICES[at] ? button('phrase clip', text) : button('emoji', text, `Emoji ${text}`);
      // One tap says it and goes back to the game.
      b.onclick = () => { if (this.post(text)) this.toggle(false); };
      return b;
    }));
  }

  private quick(text: string) {
    const b = button('emoji', text, `Send ${text}`);
    b.onclick = () => this.post(text);
    return b;
  }

  private post(text: string) {
    const sent = this.send(text);
    this.note.hidden = sent;
    this.note.textContent = sent ? '' : 'Not sent. Wait a moment and try again.';
    return sent;
  }
}
