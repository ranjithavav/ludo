import { defineConfig } from 'vitest/config';

// The published page may run only its own code, and may talk only to the services that connect players.
const POLICY = [
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data:", "font-src 'self' data:",
  "manifest-src 'self'", "worker-src 'self'", "base-uri 'none'", "form-action 'none'",
  "connect-src 'self' https://0.peerjs.com wss://0.peerjs.com wss://broker.emqx.io:8084 wss://broker.hivemq.com:8884",
].join('; ');

// Relative links, so the game works under any GitHub Pages address.
export default defineConfig({
  base: './',
  plugins: [{
    name: 'content-policy',
    apply: 'build',
    transformIndexHtml: (_, { bundle }) => [
      // main.ts fetches these once the page has finished loading, ready for when a room opens. Being named here also tells sw.js which files are current.
      ...Object.values(bundle ?? {}).flatMap(f => (f.type === 'chunk' && f.isDynamicEntry ? [{ tag: 'link', attrs: { rel: 'later', crossorigin: true, href: `./${f.fileName}` }, injectTo: 'head' as const }] : [])),
      { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: POLICY }, injectTo: 'head-prepend' },
      { tag: 'meta', attrs: { name: 'referrer', content: 'no-referrer' }, injectTo: 'head-prepend' },
    ],
  }],
  test: { testTimeout: 20_000 },
});
