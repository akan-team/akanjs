export class ServerWake {
  static readonly #sources = new Set<() => Promise<number | null>>();

  /**
   * Names, as epoch milliseconds or `null` for never, when this server next has work to start on its own: a host
   * that stopped it idle starts it again for then. Returns the call that takes the source back out.
   */
  static watch(source: () => Promise<number | null>): () => void {
    ServerWake.#sources.add(source);
    return () => {
      ServerWake.#sources.delete(source);
    };
  }

  static async next(): Promise<number | null> {
    const times = await Promise.all([...ServerWake.#sources].map((source) => source()));
    const known = times.filter((time): time is number => time !== null);
    return known.length ? Math.min(...known) : null;
  }
}
