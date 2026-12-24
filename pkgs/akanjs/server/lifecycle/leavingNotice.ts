type Answer = Response | undefined;
type Handler = (...args: never[]) => Answer | Promise<Answer>;

/**
 * The time a server that is about to stop goes on answering, each answer closing its connection, so a proxy that keeps
 * connections open moves to another server between two requests rather than in the middle of one.
 */
export class LeavingNotice {
  static readonly quietMs = 1_000;
  static readonly #pollMs = 20;
  static readonly #defaultMs = 3_000;

  /** How long nobody may have asked before the port closes; less and less of it is needed the longer that takes. */
  static readonly #unaskedMs = 30;
  static readonly #holdMs = 120;
  //? A turn the machine had no time for says little about who is asking, so it counts for no more than this.
  static readonly #turnMs = 5;

  readonly #forMs: number;
  #askedAt = 0;
  #asked = 0;
  #held: Promise<void> | null = null;

  constructor(forMs: number) {
    this.#forMs = forMs;
  }

  /** `AKAN_STOP_NOTICE_MS` sets it, `0` for none; it is part of the time a stop has for answers, never more than half. */
  static msOf(budgetMs: number, env: Record<string, string | undefined> = process.env): number {
    const raw = env.AKAN_STOP_NOTICE_MS?.trim();
    const configured = raw ? Number(raw) : Number.NaN;
    return Math.min(budgetMs / 2, configured >= 0 ? configured : LeavingNotice.#defaultMs);
  }

  handler<H extends Handler>(handle: H): H {
    return (async (...args: Parameters<H>) => {
      this.#askedAt = performance.now();
      this.#asked += 1;
      await this.#held;
      return LeavingNotice.#closing(await handle(...args));
    }) as unknown as H;
  }

  routes<Table extends object>(table: Table): Table {
    const wrap = (route: unknown): unknown => {
      if (typeof route === "function") return this.handler(route as Handler);
      if (route instanceof Response) return this.handler(() => route.clone());
      if (route === null || typeof route !== "object" || Object.getPrototypeOf(route) !== Object.prototype)
        return route;
      return Object.fromEntries(Object.entries(route).map(([method, handle]) => [method, wrap(handle)]));
    };
    return Object.fromEntries(Object.entries(table).map(([path, route]) => [path, wrap(route)])) as Table;
  }

  /** Ends early once nobody has asked for `quietMs`: whoever sent requests has gone elsewhere, or there was nobody. */
  async given() {
    const since = performance.now();
    this.#askedAt = Math.max(this.#askedAt, since);
    const until = since + this.#forMs;
    while (performance.now() < Math.min(until, this.#askedAt + LeavingNotice.quietMs))
      await Bun.sleep(LeavingNotice.#pollMs);
  }

  /**
   * Runs `stop` once nobody has asked for a moment. A port that closes resets the connections whose request was not
   * read yet, and under load there always are some while the answers are worked out; so for that moment requests are
   * only read, and answered right after. A caller that takes longer than that between connecting and asking is still
   * cut: before its first byte Linux tells this process of no connection.
   */
  async stopUnread(stop: () => void) {
    const { promise, resolve } = Promise.withResolvers<void>();
    this.#held = promise;
    //? Callers that know nothing of each other never pause together, and waiting for it would only hold them up.
    const needed = (heldMs: number) => LeavingNotice.#unaskedMs * (1 - heldMs / LeavingNotice.#holdMs);
    for (let unaskedMs = 0, heldMs = 0; unaskedMs < needed(heldMs);) {
      const asked = this.#asked;
      const turnMs = await LeavingNotice.#turn();
      heldMs += turnMs;
      unaskedMs = asked === this.#asked ? unaskedMs + turnMs : 0;
    }
    stop();
    this.#held = null;
    resolve();
  }

  static async #turn() {
    const since = performance.now();
    await Bun.sleep(1);
    //? Twice: Bun runs an immediate asked for from a timer before it looks at its sockets again.
    for (let passes = 0; passes < 2; passes++) await new Promise((resolve) => setImmediate(resolve));
    return Math.min(performance.now() - since, LeavingNotice.#turnMs);
  }

  static #closing(answer: Answer): Answer {
    //? 101 has no answer to close after: the connection is a websocket by then.
    if (!answer || answer.status === 101) return answer;
    try {
      answer.headers.set("connection", "close");
      return answer;
    } catch {
      const headers = new Headers(answer.headers);
      headers.set("connection", "close");
      return new Response(answer.body, { status: answer.status, statusText: answer.statusText, headers });
    }
  }
}
