// Direct browser-to-browser connections. PeerJS's public service introduces the devices, and stores nothing.
import type { DataConnection, PeerOptions } from 'peerjs';
import { NetError, type Hosting, type Link, type Net } from './link';
import { roomKeys } from './roomKeys';

// Tests on this computer use their own introduction service.
const port = import.meta.env.DEV ? new URLSearchParams(location.search).get('peer') : null;
// The library's own list includes relay servers that no longer exist; relay.ts does that job.
const CONFIG = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] };
const OPTIONS: PeerOptions = port ? { host: 'localhost', port: Number(port), path: '/', secure: false, debug: 0, config: CONFIG } : { debug: 0, config: CONFIG };

/** The connection library is large, so the page shows first and the library follows. */
const library = async () => { try { return (await import('peerjs')).Peer; } catch { throw new NetError('offline'); } };

function wrap(conn: DataConnection, after?: () => void): Link {
  let closed = false;
  const end = () => {
    if (closed) return;
    closed = true;
    after?.();
    link.onClose();
  };
  const link: Link = {
    send: m => { if (!closed && conn.open) try { conn.send(m); } catch { end(); } },
    close: now => {
      if (closed) return;
      closed = true;
      const shut = () => { conn.close(); after?.(); };
      if (now) shut(); else setTimeout(shut, 150);
    },
    onMessage: () => {}, onClose: () => {},
  };
  conn.on('data', m => { if (!closed) link.onMessage(m); });
  conn.on('close', end);
  conn.on('error', end);
  return link;
}

export const peerNet: Net = {
  host: async (code, onLink, onLost) => { const [{ peer: name }, Peer] = await Promise.all([roomKeys(code), library()]); return new Promise<Hosting>((resolve, reject) => {
    const peer = new Peer(name, OPTIONS);
    let open = false, over = false;
    // Back from another app, such as after sending the invite: be reachable again at once.
    const back = () => { if (!document.hidden && !over && !peer.destroyed && peer.disconnected) try { peer.reconnect(); } catch { /* the regular retry follows */ } };
    const fail = (kind: 'taken' | 'offline' | 'unsupported') => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', back);
      removeEventListener('online', back);
      peer.destroy();
      if (open) onLost(); else reject(new NetError(kind));
    };
    const timer = setTimeout(() => fail('offline'), 7000);
    peer.on('open', () => {
      if (open || over) return;
      open = true;
      clearTimeout(timer);
      document.addEventListener('visibilitychange', back);
      addEventListener('online', back);
      resolve({ close: now => { over = true; document.removeEventListener('visibilitychange', back); removeEventListener('online', back); if (now) peer.destroy(); else setTimeout(() => peer.destroy(), 200); } });
    });
    peer.on('connection', conn => { conn.on('open', () => { if (!over) onLink(wrap(conn)); }); });
    peer.on('error', e => {
      if (e.type === 'unavailable-id') fail('taken');
      else if (e.type === 'browser-incompatible') fail('unsupported');
      else if (!open) fail('offline');
    });
    // Players already connected are unaffected; this only matters for the next one to join.
    peer.on('disconnected', () => {
      if (!open || over) return;
      const retry = () => {
        if (over || peer.destroyed || !peer.disconnected) return;
        try { peer.reconnect(); } catch { /* try again below */ }
        setTimeout(retry, 5000);
      };
      setTimeout(retry, 1000);
    });
    peer.on('close', () => fail('offline'));
  }); },

  join: async code => { const [{ peer: name }, Peer] = await Promise.all([roomKeys(code), library()]); return new Promise<Link>((resolve, reject) => {
    const peer = new Peer(OPTIONS);
    let over = false, met = false;
    const fail = (kind: 'notFound' | 'blocked' | 'offline' | 'unsupported') => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      peer.destroy();
      reject(new NetError(kind));
    };
    const timer = setTimeout(() => fail(met ? 'blocked' : 'offline'), 12_000);
    peer.on('open', () => {
      if (met || over) return;
      met = true;
      const conn = peer.connect(name, { reliable: true, serialization: 'json' });
      conn.on('open', () => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        resolve(wrap(conn, () => peer.destroy()));
      });
      conn.on('error', () => fail('blocked'));
    });
    peer.on('error', e => {
      if (e.type === 'peer-unavailable') fail('notFound');
      else if (e.type === 'browser-incompatible') fail('unsupported');
      else fail(met ? 'blocked' : 'offline');
    });
  }); },
};
