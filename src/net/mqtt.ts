// A very small MQTT 3.1.1 client over a WebSocket: connect, subscribe, publish, and nothing else.
const enc = new TextEncoder(), dec = new TextDecoder();
const text = (s: string) => { const b = enc.encode(s); return [b.length >> 8, b.length & 255, ...b]; };

function packet(type: number, body: ArrayLike<number>) {
  const head = [type];
  let n = body.length;
  do { const more = n > 127; head.push((n & 127) | (more ? 128 : 0)); n >>= 7; } while (n);
  const out = new Uint8Array(head.length + body.length);
  out.set(head);
  out.set(body, head.length);
  return out;
}

export interface Mqtt { publish(topic: string, message: string): void; close(): void }

/** Connects and listens to one topic. Resolves once listening; `onDown` fires if it later drops. */
export function listen(url: string, topic: string, onMessage: (message: string) => void, onDown: () => void): Promise<Mqtt> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, 'mqtt');
    ws.binaryType = 'arraybuffer';
    let open = false, over = false, heard = Date.now(), buffer = new Uint8Array(0);
    const end = () => {
      if (over) return;
      over = true;
      clearTimeout(late);
      clearInterval(beat);
      ws.close();
      if (open) onDown(); else reject(new Error('relay unavailable'));
    };
    const late = setTimeout(end, 8000);
    const beat = setInterval(() => {
      if (Date.now() - heard > 50_000) end(); else if (open) ws.send(packet(0xc0, []));
    }, 20_000);
    const client: Mqtt = {
      publish: (to, message) => { if (!over && ws.readyState === WebSocket.OPEN) ws.send(packet(0x30, [...text(to), ...enc.encode(message)])); },
      close: () => {
        if (over) return;
        over = true;
        clearTimeout(late);
        clearInterval(beat);
        if (ws.readyState === WebSocket.OPEN) ws.send(packet(0xe0, []));
        ws.close();
      },
    };
    const id = `ludo-${crypto.randomUUID().slice(0, 18)}`;
    ws.onopen = () => ws.send(packet(0x10, [...text('MQTT'), 4, 2, 0, 60, ...text(id)]));
    ws.onclose = ws.onerror = end;
    ws.onmessage = e => {
      heard = Date.now();
      const piece = new Uint8Array(e.data as ArrayBuffer), joined = new Uint8Array(buffer.length + piece.length);
      joined.set(buffer);
      joined.set(piece, buffer.length);
      buffer = joined;
      // One WebSocket message may hold several packets, or part of one.
      while (!over && buffer.length > 1) {
        let size = 0, at = 1, more = true;
        for (; more && at < 5; at++) {
          if (at >= buffer.length) return;
          size |= (buffer[at] & 127) << (7 * (at - 1));
          more = buffer[at] > 127;
        }
        if (more || size > 100_000) return end();
        if (buffer.length < at + size) return;
        const type = buffer[0] >> 4, body = buffer.slice(at, at + size);
        buffer = buffer.slice(at + size);
        if (type === 2) { if (body[1] !== 0) return end(); ws.send(packet(0x82, [0, 1, ...text(topic), 0])); }
        else if (type === 9) {
          if (body[2] === 0x80) return end();
          open = true;
          clearTimeout(late);
          resolve(client);
        } else if (type === 3) onMessage(dec.decode(body.slice(2 + (body[0] << 8) + body[1])));
      }
    };
  });
}
