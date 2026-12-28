// How a player proves who they are. Each device has its own key pair. The private half never leaves
// it: whoever wants to know gets a fresh question signed, so nothing they see can be used again.
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' }, SIGN = { name: 'ECDSA', hash: 'SHA-256' };
const enc = new TextEncoder();
const to64 = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)));
const from64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

export interface Identity { publicKey: string; sign(text: string): Promise<string> }

/** Uses the saved key, or makes one and hands it to `save`. */
export async function identity(saved?: JsonWebKey | null, save?: (key: JsonWebKey) => void): Promise<Identity> {
  let key: CryptoKey | null = null, jwk = saved;
  if (jwk) try { key = await crypto.subtle.importKey('jwk', jwk, ECDSA, false, ['sign']); } catch { /* damaged: make a new one */ }
  if (!key) {
    const pair = await crypto.subtle.generateKey(ECDSA, true, ['sign', 'verify']);
    key = pair.privateKey;
    jwk = await crypto.subtle.exportKey('jwk', key);
    save?.(jwk);
  }
  const { d: _private, key_ops: _ops, ...open } = jwk!;
  const pub = await crypto.subtle.importKey('jwk', open, ECDSA, true, ['verify']);
  const publicKey = to64(await crypto.subtle.exportKey('raw', pub));
  return { publicKey, sign: async text => to64(await crypto.subtle.sign(SIGN, key, enc.encode(text))) };
}

export async function verify(publicKey: string, signature: string, text: string): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey('raw', from64(publicKey), ECDSA, false, ['verify']);
    return await crypto.subtle.verify(SIGN, key, from64(signature), enc.encode(text));
  } catch { return false; }
}

/** A player's name tag in one room. It differs per room, so players cannot be followed between rooms. */
export async function idOf(publicKey: string, code: string): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', enc.encode(`ludo:${code}:${publicKey}`));
  return Array.from(new Uint8Array(h).slice(0, 12), b => b.toString(16).padStart(2, '0')).join('');
}

/** What each side signs. It names the room, the role and both sides' fresh numbers. */
export const oath = (role: 'host' | 'guest', code: string, guestNonce: string, hostNonce: string) => `ludo|${role}|${code}|${guestNonce}|${hostNonce}`;
