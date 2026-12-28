// Private test page: every player takes turns on this one device.
// It is not part of the published game, where a board opens only inside a created room.
import './ui/style.css';
import { applyMove, applyRoll, newGame, onlyMove, type Result, type Size } from './game/rules';
import { rollDie } from './game/dice';
import { GameScreen } from './ui/gameScreen';

const NAMES = ['Asha', 'Dev', 'Meera', 'Kabir', 'Tara', 'Ravi'], AVATARS = ['🐯', '🦚', '🐘', '🦊', '🐼', '🦉'];
const app = document.querySelector<HTMLElement>('#app')!;

function start(size: Size, empty: number[] = []) {
  let state = newGame(size, empty.includes(0) ? 1 : 0, empty);
  const step = async (r: Result) => {
    state = r.state;
    await screen.show(state, r.events);
    const only = onlyMove(state);
    if (only !== null) await step(applyMove(state, only));
  };
  const screen = new GameScreen(app, state, {
    names: NAMES, avatars: AVATARS,
    controls: () => true,
    onRoll: () => void step(applyRoll(state, rollDie())),
    onMove: token => void step(applyMove(state, token)),
    onLeave: () => { screen.destroy(); menu(); },
    onAgain: () => { screen.destroy(); start(size, empty); },
  });
}

function menu() {
  app.innerHTML = `<div class="page"><h1 class="logo">Ludo</h1><p>Test page: pass one device around</p>
    <div class="row">${[2, 4, 6].map(n => `<button class="button" data-size="${n}">${n} players</button>`).join('')}</div></div>`;
  app.querySelectorAll<HTMLElement>('[data-size]').forEach(b => (b.onclick = () => start(Number(b.dataset.size) as Size)));
}

const asked = new URLSearchParams(location.search), size = Number(asked.get('size')), none = asked.get('empty');
if (size === 2 || size === 4 || size === 6) start(size, none ? [Number(none)] : []); else menu();
