// The "Install app" button. Chrome and Edge announce when the game can be installed;
// in other browsers, or once it is installed, the button stays hidden.
interface InstallPrompt extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: string }> }

let ready: InstallPrompt | null = null;
const buttons = new Set<HTMLButtonElement>();
const refresh = () => buttons.forEach(b => { b.hidden = !ready; });

export function watchInstall() {
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); ready = e as InstallPrompt; refresh(); });
  addEventListener('appinstalled', () => { ready = null; refresh(); });
  if (import.meta.env.PROD && 'serviceWorker' in navigator)
    navigator.serviceWorker.register('./sw.js').catch(() => { /* the game works without it */ });
}

export function installButton(): HTMLButtonElement {
  const b = document.createElement('button');
  b.className = 'button install';
  b.textContent = 'Install app';
  b.hidden = !ready;
  b.onclick = async () => {
    const ask = ready;
    if (!ask) return;
    ready = null; // a prompt can be used only once
    refresh();
    await ask.prompt();
  };
  buttons.clear(); // only the button on the current page matters
  buttons.add(b);
  return b;
}
