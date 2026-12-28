/** One open connection between two devices. */
export interface Link {
  send(message: unknown): void;
  /** Close after the last message has gone, or at once when the page itself is closing. */
  close(now?: boolean): void;
  onMessage: (message: unknown) => void;
  onClose: () => void;
}
export interface Hosting { close(now?: boolean): void }

export type HostError = 'taken' | 'offline' | 'unsupported';
export type JoinError = 'notFound' | 'blocked' | 'offline' | 'unsupported';
export class NetError extends Error {
  constructor(readonly kind: HostError | JoinError) { super(kind); }
}

/** How devices find each other. The real one is peerNet; tests use a pretend one. */
export interface Net {
  /** Open a room under this code. Rejects with 'taken' when someone already runs it. */
  host(code: string, onLink: (link: Link) => void, onLost: () => void): Promise<Hosting>;
  join(code: string): Promise<Link>;
}
