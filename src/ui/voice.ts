// Plays the voice clips, one at a time so that two players never talk over each other.
import { audio } from './sound';

const urls = Object.fromEntries(Object.entries(import.meta.glob<string>('../assets/voice/*.mp3', { eager: true, query: '?url', import: 'default' }))
  .map(([path, url]) => [path.split('/').pop()!.replace('.mp3', ''), url]));
const files = new Map<string, Promise<ArrayBuffer>>();
const load = (file: string) => {
  let f = files.get(file);
  if (!f) {
    f = fetch(urls[file]).then(r => { if (!r.ok) throw Error(String(r.status)); return r.arrayBuffer(); });
    files.set(file, f);
    f.catch(() => files.delete(file)); // try again next time
  }
  return f;
};
/** Fetches the clips one after another when a game starts, so they play the moment they are wanted. */
export async function loadVoices() {
  for (const file of Object.keys(urls)) try { await load(file); } catch { return; }
}

const LINE = 3, STALE_MS = 8000;
let line: { file: string; at: number }[] = [], playing = false, now: AudioBufferSourceNode | null = null;

export async function speak(file: string) {
  if (line.length >= LINE || !audio()) return;
  line.push({ file, at: Date.now() });
  if (playing) return;
  playing = true;
  for (let next; (next = line.shift());) {
    try {
      const data = await load(next.file), c = audio();
      if (!c || Date.now() - next.at > STALE_MS) continue;
      const clip = await c.decodeAudioData(data.slice(0));
      if (!audio()) continue;
      const s = now = c.createBufferSource();
      s.buffer = clip;
      s.connect(c.destination);
      await new Promise<void>(done => { s.onended = () => done(); setTimeout(done, clip.duration * 1000 + 500); s.start(); });
      s.disconnect();
    } catch { /* this clip could not be fetched: the words were still shown */ }
  }
  now = null;
  playing = false;
}

/** Stops at once, and forgets what was waiting. */
export function hush() {
  line = [];
  try { now?.stop(); } catch { /* it had not started */ }
}
