// How the published game connects: directly when the networks allow it, otherwise through a relay.
import { NetError, type Hosting, type JoinError, type Link, type Net } from './link';
import { peerNet } from './peerNet';
import { findOnRelay, hostRelay } from './relay';

/** Direct is quicker, so it gets this long before the relay is used instead. */
const HEAD_START_MS = 2500;
/** How long the host has to answer on a relay after the direct way has failed. */
const RELAY_WAIT_MS = 6000;
/** How long to look for another host on the relays before opening a room there. */
const LOOK_MS = 3500, AGAIN_MS = 15_000;

/** The introduction service is down. Make sure nobody runs this room on the relays already. */
async function freeOnRelay(code: string) {
  const look = findOnRelay(code);
  try {
    await look.reachable;
  } catch { throw new NetError('offline'); }
  const link = await Promise.race([look.found.catch(() => null), new Promise<null>(r => setTimeout(() => r(null), LOOK_MS))]);
  look.cancel();
  if (link) { link.close(); throw new NetError('taken'); }
}

export const net: Net = {
  async host(code, onLink, onLost) {
    let direct: Hosting | null = null, over = false, again: ReturnType<typeof setTimeout> | undefined;
    let relay: ReturnType<typeof hostRelay> | null = null;
    const back = () => { if (!document.hidden) relay?.hurry(); };
    const end = () => {
      over = true;
      clearTimeout(again);
      document.removeEventListener('visibilitychange', back);
      removeEventListener('online', back);
      relay?.close();
    };
    const lost = () => { if (!over) { end(); onLost(); } };
    try {
      direct = await peerNet.host(code, onLink, lost);
    } catch (e) {
      if (!(e instanceof NetError) || e.kind !== 'offline') throw e;
      await freeOnRelay(code);
      // Open on the relays for now, and keep trying to be reachable directly as well.
      const retry = () => {
        again = setTimeout(async () => {
          try {
            const d = await peerNet.host(code, onLink, lost);
            if (over) d.close(true); else direct = d;
          } catch (x) {
            if (over) return;
            if (x instanceof NetError && x.kind === 'taken') lost(); else retry();
          }
        }, AGAIN_MS);
      };
      retry();
    }
    relay = hostRelay(code, onLink);
    document.addEventListener('visibilitychange', back);
    addEventListener('online', back);
    return { close: now => { end(); direct?.close(now); } };
  },

  join: code => new Promise<Link>((resolve, reject) => {
    const relay = findOnRelay(code);
    let over = false, viaRelay: Link | null = null, failed: JoinError | null = null, waited = false, relayGone = false;
    const settle = () => {
      if (over) return;
      if (viaRelay && (failed || waited)) { over = true; return resolve(viaRelay); }
      if (failed && relayGone) { over = true; relay.cancel(); reject(new NetError(failed)); }
    };
    setTimeout(() => { waited = true; settle(); }, HEAD_START_MS);
    peerNet.join(code).then(
      link => {
        if (over) return link.close();
        over = true;
        relay.cancel();
        viaRelay?.close();
        resolve(link);
      },
      e => {
        failed = e instanceof NetError ? e.kind as JoinError : 'offline';
        setTimeout(() => { relayGone = true; settle(); }, RELAY_WAIT_MS);
        settle();
      });
    relay.found.then(link => { if (over) link.close(); else { viaRelay = link; settle(); } }, () => { relayGone = true; settle(); });
  }),
};
