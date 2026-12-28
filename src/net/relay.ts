// The way round when two networks refuse a direct connection: messages pass through a public relay.
// Anyone can listen on such a relay, so every connection makes its own key and all of it is encrypted.
// The room code is part of that key: someone without it can neither read along nor pose as a player.
// Nothing is stored there. Two independent relays are used at once, in case one is down.
import type { Link } from './link';
import { listen, type Mqtt } from './mqtt';
import { roomKeys } from './roomKeys';

const port = import.meta.env.DEV ? new URLSearchParams(location.search).get('relay') : null;
const RELAYS = port ? [`ws://localhost:${port}`] : ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
const ECDH = { name: 'ECDH', namedCurve: 'P-256' };

const enc = new TextEncoder();
const to64 = (b: ArrayBuffer | Uint8Array) => btoa(Array.from(b instanceof Uint8Array ? b : new Uint8Array(b), c => String.fromCharCode(c)).join(''));
const from64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

const newPair = () => crypto.subtle.generateKey(ECDH, false, ['deriveBits']);
const publicOf = async (pair: CryptoKeyPair) => to64(await crypto.subtle.exportKey('raw', pair.publicKey));
async function agree(pair: CryptoKeyPair, theirs: string, secret: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const other = await crypto.subtle.importKey('raw', from64(theirs), ECDH, false, []);
  const shared = await crypto.subtle.importKey('raw', await crypto.subtle.deriveBits({ name: 'ECDH', public: other }, pair.privateKey, 256), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: secret, info: enc.encode('ludo') }, shared, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

interface Frame { c?: string; k?: string; n?: number; d?: string }
const read = (raw: string): Frame | null => { try { const f = JSON.parse(raw) as Frame; return typeof f === 'object' ? f : null; } catch { return null; } };

/** One encrypted conversation. `side` keeps the two directions from ever sharing a nonce. */
function channel(key: CryptoKey, side: 0 | 1, put: (n: number, d: string) => void, ended: () => void) {
  let sent = 0, next = 0, over = false, out = Promise.resolve(), into = Promise.resolve();
  const nonce = (from: number, n: number) => { const iv = new Uint8Array(12); iv[0] = from; new DataView(iv.buffer).setUint32(8, n); return iv; };
  const post = (m: unknown) => {
    const n = sent++, text = JSON.stringify(m); // written out now: the game may change before its turn to go
    out = out.then(async () => put(n, to64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce(side, n) }, key, enc.encode(text))))).catch(() => {});
    return out;
  };
  const end = () => { if (over) return; over = true; ended(); link.onClose(); };
  const link: Link = {
    send: m => { if (!over) void post(m); },
    close: () => { if (over) return; over = true; void post(null).then(ended); }, // null says goodbye
    onMessage: () => {}, onClose: () => {},
  };
  const receive = (f: Frame) => {
    into = into.then(async () => {
      if (over || typeof f.n !== 'number' || typeof f.d !== 'string' || f.n < next) return;
      let plain: ArrayBuffer;
      try {
        plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce(1 - side, f.n) }, key, from64(f.d));
      } catch { return; } // not from the other player: somebody else is writing here
      if (f.n > next) return end(); // the relay lost a message: start again from a fresh copy of the game
      next++;
      const m = JSON.parse(new TextDecoder().decode(plain)) as unknown;
      if (m === null) end(); else if (!over) link.onMessage(m);
    }).catch(end);
  };
  return { link, receive, end };
}

/** Lets guests reach this room through the relays for as long as it is open. */
export function hostRelay(code: string, onLink: (link: Link) => void) {
  let over = false;
  const live = new Set<Mqtt>(), wake = new Set<() => void>();
  for (const url of RELAYS) void (async () => {
    const { topic, secret } = await roomKeys(code);
    while (!over) {
      interface Guest { key: string; reply: string; ch: ReturnType<typeof channel>; used: boolean }
      const guests = new Map<string, Guest | null>();
      let relay: Mqtt | null = null, down!: () => void;
      const dropped = new Promise<void>(r => { down = r; });
      const heard = async (raw: string) => {
        const f = read(raw), c = f?.c;
        if (!f || typeof c !== 'string' || !/^[\w-]{8,40}$/.test(c)) return;
        const known = guests.get(c);
        if (typeof f.k !== 'string') {
          if (!known) return;
          if (!known.used) { known.used = true; onLink(known.ch.link); }
          return known.ch.receive(f);
        }
        if (known) { if (known.key === f.k) relay?.publish(`${topic}/${c}`, known.reply); return; }
        if (known === null || guests.size > 60) return;
        guests.set(c, null); // being set up
        try {
          const pair = await newPair(), key = await agree(pair, f.k, secret), reply = JSON.stringify({ k: await publicOf(pair) });
          const ch = channel(key, 1, (n, d) => relay?.publish(`${topic}/${c}`, JSON.stringify({ n, d })), () => { setTimeout(() => guests.delete(c), 5000); });
          guests.set(c, { key: f.k, reply, ch, used: false });
          setTimeout(() => { if (guests.get(c)?.used === false) guests.delete(c); }, 40_000);
          relay?.publish(`${topic}/${c}`, reply);
        } catch { guests.delete(c); }
      };
      try {
        relay = await listen(url, `${topic}/host`, raw => void heard(raw), down);
        if (over) { relay.close(); return; }
        live.add(relay);
        await dropped;
        live.delete(relay);
        guests.forEach(g => g?.used && g.ch.end());
      } catch { /* try again below */ }
      if (over) return;
      await new Promise<void>(r => { const go = () => { wake.delete(go); r(); }; wake.add(go); setTimeout(go, 5000); });
    }
  })();
  return {
    /** Back on screen: reconnect now rather than at the next try. */
    hurry: () => wake.forEach(go => go()),
    close: () => { over = true; setTimeout(() => live.forEach(r => r.close()), 250); wake.forEach(go => go()); },
  };
}

/** Looks for the room on every relay. `found` gives a connection from the first where the host answers. */
export function findOnRelay(code: string) {
  let stop = false;
  const closers: (() => void)[] = [], listening: Promise<unknown>[] = [];
  const attempts = RELAYS.map(async url => {
    let ready!: () => void, unready!: () => void;
    listening.push(new Promise<void>((ok, no) => { ready = ok; unready = no; }));
    const { topic, secret } = await roomKeys(code), c = crypto.randomUUID().slice(0, 18), pair = await newPair(), hello = JSON.stringify({ c, k: await publicOf(pair) });
    let ch: ReturnType<typeof channel> | null = null, answer!: (f: Frame) => void, lost!: () => void, asked = false;
    const answered = new Promise<Frame>((ok, no) => { answer = ok; lost = () => no(new Error('relay lost')); });
    answered.catch(() => {});
    const relay = await listen(url, `${topic}/${c}`, raw => {
      const f = read(raw);
      if (!f) return;
      if (typeof f.k === 'string') { if (!asked) { asked = true; answer(f); } } else ch?.receive(f);
    }, () => { lost(); ch?.end(); }).catch(e => { unready(); throw e; });
    ready();
    if (stop) { relay.close(); throw new Error('cancelled'); }
    const ask = setInterval(() => relay.publish(`${topic}/host`, hello), 1500);
    const quit = () => { clearInterval(ask); lost(); relay.close(); };
    closers.push(quit);
    relay.publish(`${topic}/host`, hello);
    const reply = await answered;
    clearInterval(ask);
    ch = channel(await agree(pair, reply.k!, secret), 0, (n, d) => relay.publish(`${topic}/host`, JSON.stringify({ c, n, d })), () => relay.close());
    return { link: ch.link, quit };
  });
  const found = Promise.any(attempts), reachable = Promise.any(listening);
  found.catch(() => {});
  reachable.catch(() => {});
  return {
    /** Resolves once any relay can be used, and rejects when none can. */
    reachable,
    found: found.then(f => { closers.forEach(q => q !== f.quit && q()); return f.link; }),
    cancel: () => { stop = true; closers.forEach(q => q()); },
  };
}
