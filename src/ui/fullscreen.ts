// The full screen button. It offers whichever applies: go full screen, or leave it.
// Browsers that cannot do it, such as Safari on iPhones, get no button.
const root = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
const doc = document as Document & { webkitFullscreenElement?: Element | null; webkitFullscreenEnabled?: boolean; webkitExitFullscreen?: () => void };

const possible = () => doc.fullscreenEnabled || !!doc.webkitFullscreenEnabled;
const isFull = () => !!(doc.fullscreenElement ?? doc.webkitFullscreenElement);
const OUT = 'M9 3H3v6M15 3h6v6M9 21H3v-6M15 21h6v-6', IN = 'M3 9h6V3M21 9h-6V3M3 15h6v6M21 15h-6v6';

const buttons = new Set<HTMLButtonElement>();
const draw = (b: HTMLButtonElement) => {
  const full = isFull(), label = full ? 'Exit full screen' : 'Full screen';
  b.innerHTML = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${full ? IN : OUT}"/></svg><span>${label}</span>`;
  b.setAttribute('aria-label', label);
  b.title = label;
};
// Esc or the phone's back gesture also leaves full screen, so follow the browser rather than the taps.
const refresh = () => buttons.forEach(b => { if (b.isConnected) draw(b); else buttons.delete(b); });
document.addEventListener('fullscreenchange', refresh);
document.addEventListener('webkitfullscreenchange', refresh);

export function fullscreenButton(): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'chip fullscreen';
  b.hidden = !possible();
  b.onclick = async () => {
    try {
      if (isFull()) await (doc.exitFullscreen ? doc.exitFullscreen() : doc.webkitExitFullscreen?.());
      else await (root.requestFullscreen ? root.requestFullscreen({ navigationUI: 'hide' }) : root.webkitRequestFullscreen?.());
    } catch { /* the browser said no: stay as we are */ }
  };
  draw(b);
  buttons.add(b);
  return b;
}
