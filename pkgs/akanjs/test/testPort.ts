/** The port of a process's test server, chosen before the server boots because its fetch client is built first. */
export class TestPort {
  //? Under 30000: Linux hands ports from 32768 and macOS from 49152 to outgoing connections and `port: 0` servers.
  static readonly #base = 24_080;
  static readonly #step = 1000;
  static readonly #tries = 5;
  static readonly #chosen = new Map<number, number>();

  static of(workerId: number): number {
    const chosen = TestPort.#chosen.get(workerId);
    if (chosen !== undefined) return chosen;
    const candidates = Array.from(
      { length: TestPort.#tries },
      (_, idx) => TestPort.#base + workerId + idx * TestPort.#step,
    );
    const port = candidates.find((candidate) => TestPort.#isFree(candidate)) ?? candidates[0];
    TestPort.#chosen.set(workerId, port);
    return port;
  }

  static #isFree(port: number): boolean {
    try {
      Bun.listen({ hostname: "0.0.0.0", port, socket: { data: () => undefined } }).stop(true);
      return true;
    } catch {
      return false;
    }
  }
}
