export class ServerHold {
  static readonly #held = new Map<symbol, string>();
  static #waiters: (() => void)[] = [];

  static get count(): number {
    return ServerHold.#held.size;
  }

  static get reasons(): string[] {
    return [...new Set(ServerHold.#held.values())];
  }

  /**
   * Keeps this server up until the returned release runs: a host that stops an idle app leaves it running, and a
   * stop waits for it, up to the shutdown timeout. For work no open request or socket shows, such as a debounced save.
   */
  static acquire(reason: string): () => void {
    const key = Symbol(reason);
    ServerHold.#held.set(key, reason);
    return () => {
      if (!ServerHold.#held.delete(key) || ServerHold.#held.size) return;
      for (const resolve of ServerHold.#waiters.splice(0)) resolve();
    };
  }

  static async during<T>(reason: string, work: () => Promise<T>): Promise<T> {
    const release = ServerHold.acquire(reason);
    try {
      return await work();
    } finally {
      release();
    }
  }

  static async settled(timeoutMs: number): Promise<boolean> {
    if (!ServerHold.#held.size) return true;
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
