// SHA-256 in plain code. The browser's own version answers only later, which would let the game
// change between asking and answering while a roll is being worked out or checked.
const primes: number[] = [];
for (let n = 2; primes.length < 64; n++) if (primes.every(p => n % p)) primes.push(n);
const part = (x: number) => ((x - Math.floor(x)) * 2 ** 32) | 0;
const K = primes.map(p => part(Math.cbrt(p))), START = primes.slice(0, 8).map(p => part(Math.sqrt(p)));

export function sha256(text: string): Uint8Array {
  const data = new TextEncoder().encode(text), blocks = new Uint8Array(((data.length + 8) >> 6 << 6) + 64), view = new DataView(blocks.buffer);
  blocks.set(data);
  blocks[data.length] = 128;
  view.setUint32(blocks.length - 4, data.length * 8);
  const h = [...START], w = new Int32Array(64), rot = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let at = 0; at < blocks.length; at += 64) {
    for (let i = 0; i < 64; i++) {
      if (i < 16) { w[i] = view.getInt32(at + i * 4); continue; }
      const x = w[i - 15], y = w[i - 2];
      w[i] = w[i - 16] + (rot(x, 7) ^ rot(x, 18) ^ (x >>> 3)) + w[i - 7] + (rot(y, 17) ^ rot(y, 19) ^ (y >>> 10));
    }
    let [a, b, c, d, e, f, g, last] = h;
    for (let i = 0; i < 64; i++) {
      const t = (last + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const u = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      last = g; g = f; f = e; e = (d + t) | 0; d = c; c = b; b = a; a = (t + u) | 0;
    }
    [a, b, c, d, e, f, g, last].forEach((x, i) => { h[i] = (h[i] + x) | 0; });
  }
  const out = new DataView(new ArrayBuffer(32));
  h.forEach((x, i) => out.setInt32(i * 4, x));
  return new Uint8Array(out.buffer);
}
export const hash = (text: string) => Array.from(sha256(text), b => b.toString(16).padStart(2, '0')).join('');
