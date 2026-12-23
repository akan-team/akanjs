import { isDevHosted } from "../routing/devBuild";

interface DrainOptions {
  budgetMs: number;
  /** Serves the same routes on loopback alone, for the pages still rendering that call their own server over the port. */
  reopen?: (port: number | undefined) => Bun.Server<unknown>;
  /** Answers with no end of their own, which nothing waits for. */
  endless?: () => number;
}

/** Closes a server's port and waits for the answers it still owes, so a stop cuts none of them short. */
export class ListenerDrain {
  static readonly #pollMs = 10;

  //? Under `akan start` every server edit stops one, and the next needs the port at once.
  static budgetOf(shutdownTimeoutMs: number): number {
    return isDevHosted() ? 0 : shutdownTimeoutMs / 2;
  }

  /** How many answers were still owed when the budget ran out. */
  static async run(server: Bun.Server<unknown>, { budgetMs, reopen, endless = () => 0 }: DrainOptions) {
    const owedBy = (bound: Bun.Server<unknown>) => Math.max(0, bound.pendingRequests - endless());
    if (!budgetMs || !owedBy(server)) return 0;
    const deadline = performance.now() + budgetMs;
    //? Read first: a stopped server no longer names its port.
    const { port } = server;
    void server.stop();
    const own = ListenerDrain.#attempt(() => reopen?.(port));
    const settled = async (bound: Bun.Server<unknown>) => {
      while (owedBy(bound) && performance.now() < deadline) await Bun.sleep(ListenerDrain.#pollMs);
      return owedBy(bound);
    };
    const cut = await settled(server);
    if (!own) return cut;
    //? A proxy on this machine reaches the reopened port too, so what it sent meanwhile is finished as well.
    void own.stop();
    const cutLate = await settled(own);
    void own.stop(true);
    return cut + cutLate;
  }

  //? The next server may already hold the port; then a page that has not asked for its data yet fails, as it would have.
  static #attempt(reopen: () => Bun.Server<unknown> | undefined) {
    try {
      return reopen();
    } catch {
      return undefined;
    }
  }
}
