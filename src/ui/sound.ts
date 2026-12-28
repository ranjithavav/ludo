// The game's sounds, made by the browser itself so there is nothing to download.
// Browsers allow sound only after the person has touched the page, so it wakes up on the first tap.
const KEY = 'ludo.muted';
let muted = false, ctx: AudioContext | null = null;
try { muted = localStorage.getItem(KEY) === '1'; } catch { /* storage is off: sound stays on */ }

const wake = () => {
  if (muted) return;
  try { ctx ??= new AudioContext(); if (ctx.state !== 'running') void ctx.resume().catch(() => {}); } catch { /* no sound on this device */ }
};
for (const e of ['pointerup', 'touchend', 'keydown']) document.addEventListener(e, wake, { capture: true, passive: true });

const noises = new WeakMap<BaseAudioContext, AudioBuffer>();
function noise(c: BaseAudioContext) {
  let b = noises.get(c);
  if (!b) {
    b = c.createBuffer(1, c.sampleRate / 10, c.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    noises.set(c, b);
  }
  return b;
}
const fade = (c: BaseAudioContext, at: number, loud: number, length: number) => {
  const g = c.createGain();
  g.gain.setValueAtTime(loud, at);
  g.gain.exponentialRampToValueAtTime(0.001, at + length);
  g.connect(c.destination);
  return g;
};
/** A hard little knock, like plastic on wood. */
function knock(c: BaseAudioContext, at: number, pitch: number, loud: number) {
  const s = c.createBufferSource(), f = c.createBiquadFilter();
  s.buffer = noise(c);
  f.type = 'bandpass';
  f.frequency.value = pitch;
  f.Q.value = 2.5;
  s.connect(f).connect(fade(c, at, loud, 0.06));
  s.start(at);
  s.stop(at + 0.08);
}
function tone(c: BaseAudioContext, at: number, from: number, to: number, loud: number, length: number) {
  const o = c.createOscillator();
  o.type = 'triangle';
  o.frequency.setValueAtTime(from, at);
  o.frequency.exponentialRampToValueAtTime(to, at + length);
  o.connect(fade(c, at, loud, length));
  o.start(at);
  o.stop(at + length);
}

export const SOUNDS = {
  /** Rattles while the dice tumbles, then lands. */
  dice(c: BaseAudioContext, at: number) {
    for (let i = 0; i < 8; i++) knock(c, at + i * 0.08 + Math.random() * 0.03, 1500 + Math.random() * 1700, 0.9 - i * 0.05);
    knock(c, at + 0.72, 900, 1.4);
    tone(c, at + 0.72, 210, 110, 0.35, 0.09);
  },
  /** One square. */
  step(c: BaseAudioContext, at: number) { tone(c, at, 620, 390, 0.32, 0.09); knock(c, at, 2100, 0.35); },
  /** A caught token slides back to its yard. */
  back(c: BaseAudioContext, at: number) { tone(c, at, 720, 130, 0.35, 0.45); },
  /** Someone sent an emoji. */
  chat(c: BaseAudioContext, at: number) { tone(c, at, 880, 890, 0.3, 0.12); tone(c, at + 0.1, 1318, 1325, 0.3, 0.2); },
};

let lastChat = 0;
/** Where sound can go right now, or null when it is off, not allowed yet, or nobody is looking. */
export const audio = () => (!muted && ctx?.state === 'running' && !document.hidden ? ctx : null);

export function sound(name: keyof typeof SOUNDS) {
  // Several messages at the same moment make one sound, not a loud pile of them.
  if (name === 'chat') { if (Date.now() - lastChat < 200) return; lastChat = Date.now(); }
  const c = audio();
  if (c) SOUNDS[name](c, c.currentTime);
}

export function soundButton(onOff: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'chip sound';
  const draw = () => {
    const label = muted ? 'Turn sound on' : 'Turn sound off';
    b.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5v5h3.5L12 19V5L7.5 9.500Z" fill="currentColor"/><path d="${muted ? 'M16 9.500l5 5M21 9.500l-5 5' : 'M15.5 9a4.5 4.5 0 0 1 0 6M18.3 6.200a8.5 8.5 0 0 1 0 11.6'}"/></svg>`;
    b.setAttribute('aria-label', label);
    b.title = label;
  };
  b.onclick = () => {
    muted = !muted;
    try { localStorage.setItem(KEY, muted ? '1' : '0'); } catch { /* only for this visit then */ }
    if (muted) onOff();
    wake();
    draw();
  };
  draw();
  return b;
}
