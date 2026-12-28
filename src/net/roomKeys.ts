// Everything the public services see about a room is worked out from its code by a deliberately slow
// sum. They never see the code, and trying out codes until one fits takes far too long.
export interface RoomKeys { /** Name of the room at PeerJS. */ peer: string; /** Address at the relays. */ topic: string; /** Mixed into the relay's encryption, so only someone with the code can take part. */ secret: Uint8Array<ArrayBuffer> }

const enc = new TextEncoder(), known = new Map<string, Promise<RoomKeys>>();
const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('');

async function work(code: string): Promise<RoomKeys> {
  const base = await crypto.subtle.importKey('raw', enc.encode(code), 'PBKDF2', false, ['deriveBits']);
  const slow = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('ludo-with-friends/2'), iterations: 200_000 }, base, 256);
  const root = await crypto.subtle.importKey('raw', slow, 'HKDF', false, ['deriveBits']);
  const part = async (info: string, bits: number) => new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: enc.encode(info) }, root, bits));
  const [peer, topic, secret] = await Promise.all([part('peer', 128), part('topic', 128), part('secret', 256)]);
  return { peer: `ludo-${hex(peer)}`, topic: `ludo-ml/2/${hex(topic)}`, secret };
}

export function roomKeys(code: string): Promise<RoomKeys> {
  let k = known.get(code);
  if (!k) { if (known.size > 20) known.clear(); known.set(code, (k = work(code))); }
  return k;
}
