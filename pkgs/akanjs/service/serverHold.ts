export interface ServerHoldOptions {
  /**
   * `false` for work its owner ends at a stop itself, as a queue worker finishes its job and takes no next one: the
   * stop does not wait for it here, where a worker with a backlog would never let go.
   */
  stopWaits?: boolean;
}

export class ServerHold {
  static readonly #held = new Map<symbol, { reason: string; stopWaits: boolean }>();
  static #waiters: (() => void)[] = [];

  static get count(): number {
    return ServerHold.#held.size;
  }

  static get reasons(): string[] {
    return [...new Set([...ServerHold.#held.values()].map(({ reason }) => reason))];
  }

  static get #awaited(): number {
    return [...ServerHold.#held.values()].filter(({ stopWaits }) => stopWaits).length;
  }

  /**
   * Keeps this server up until the returned release runs: a host that stops an idle app leaves it running, and a
   * stop waits for it, up to the shutdown timeout. For work no open request or socket shows, such as a debounced save.
   */
  static acquire(reason: string, { stopWaits = true }: ServerHoldOptions = {}): () => void {
    const key = Symbol(reason);
    ServerHold.#held.set(key, { reason, stopWaits });
    return () => {
      if (!ServerHold.#held.delete(key) || ServerHold.#awaited) return;
      for (const resolve of ServerHold.#waiters.splice(0)) resolve();
    };
  }

  static async during<T>(reason: string, work: () => Promise<T>, options: ServerHoldOptions = {}): Promise<T> {
    const release = ServerHold.acquire(reason, options);
    try {
      return await work();
    } finally {
      release();
    }
  }

  static async settled(timeoutMs: number): Promise<boolean> {
    if (!ServerHold.#awaited) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const released = new Promise<boolean>((resolve) => {
      ServerHold.#waiters.push(() => resolve(true));
    });
    const expired = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), timeoutMs);
    });
    try {
      return await Promise.race([released, expired]);
    } finally {
      clearTimeout(timer);
    }
  }
}
