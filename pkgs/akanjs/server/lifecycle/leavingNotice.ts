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

  static readonly #holdMs = 250;
  static readonly #emptyTurns = 3;
  static readonly #turnMs = 1;

  readonly #forMs: number;
  #askedAt = 0;
  #asked = 0;
  #held: PromiseWithResolvers<void> | null = null;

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
      await this.#held?.promise;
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
   * Runs `stop` with no request left unread. A port that closes resets the connections that reached it and were not
   * accepted, and under load there always are some while the answers are worked out; so for these few milliseconds
   * requests are only read, and answered right after.
   */
  async stopUnread(stop: () => void) {
    const held = Promise.withResolvers<void>();
    this.#held = held;
    const until = performance.now() + LeavingNotice.#holdMs;
    let turned = performance.now();
    for (let empty = 0; empty < LeavingNotice.#emptyTurns && turned < until;) {
      const asked = this.#asked;
      await new Promise((resolve) => setImmediate(resolve));
      const now = performance.now();
      empty = asked === this.#asked && now - turned < LeavingNotice.#turnMs ? empty + 1 : 0;
      turned = now;
    }
    stop();
    this.#held = null;
    held.resolve();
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
