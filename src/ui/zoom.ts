// Keeps the page at one size: a stray pinch or double tap would push the board off the screen.
// Ctrl+0 still works, so anyone who arrives zoomed in can get back to normal.
export function noZoom() {
  const stop = (e: Event) => e.preventDefault(), firmly = { passive: false } as const;
  document.addEventListener('wheel', e => { if (e.ctrlKey || e.metaKey) stop(e); }, firmly);
  document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && !e.altKey && (['+', '-', '=', '_'].includes(e.key) || ['NumpadAdd', 'NumpadSubtract'].includes(e.code))) stop(e); });
  // iPhones ignore the page's own no-zoom setting, but do ask here.
  for (const name of ['gesturestart', 'gesturechange']) document.addEventListener(name, stop, firmly);
  document.addEventListener('touchmove', e => { if (e.touches.length > 1 && e.cancelable) stop(e); }, firmly);
}
