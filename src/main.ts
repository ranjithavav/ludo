import './ui/style.css';
import { net } from './net/net';
import { App } from './ui/app';
import { watchInstall } from './ui/install';
import { noZoom } from './ui/zoom';

noZoom();
watchInstall();
new App(document.querySelector<HTMLElement>('#app')!, net);

// What only a room needs is fetched after everything the first screen needs.
const later = () => document.querySelectorAll<HTMLLinkElement>('link[rel=later]').forEach(l => { l.rel = 'prefetch'; });
if (document.readyState === 'complete') later(); else addEventListener('load', later, { once: true });
