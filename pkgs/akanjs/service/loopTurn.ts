type LoopWork = "read" | "write";

interface LoopState {
  since: number;
  isMarked: boolean;
  resumedAt: number;
  waiting: (() => void)[];
  /** Each goes on after those of `waiting` that were there when it became the next, or once a round is spent. */
  transactions: (() => void)[];
  /** How many of `waiting` still go before the next of `transactions`. */
  ahead: number;
  /** Calls to `#resumeNext` on their way. */
  calls: number;
  /** Callers told to wait who have not gone on yet. */
  held: number;
}

// Pinned to `process`, as the statement probe is: the app bundle and the framework runtime may each load this file.
const pinned = process as { __akanLoopTurn?: LoopState };
pinned.__akanLoopTurn ??= {
  since: Number.NEGATIVE_INFINITY,
  isMarked: false,
  resumedAt: 0,
  waiting: [],
  transactions: [],
  ahead: 0,
  calls: 0,
  held: 0,
};
const loop = pinned.__akanLoopTurn;

/**
 * Lets the event loop go round between the statements of a caller that never waits for anything. SQLite answers on the
 * thread every request runs on, so a thousand reads in a row are one chain of microtasks: until its end no socket is
 * read and no timer fires.
 */
export class LoopTurn {
  /** How long the loop may have been held before the next piece of work waits for it to go round. */
  static readonly #limitMs: Record<LoopWork | "transaction", number> = {
    //? At 10, a pass full of short requests is long enough to make some of them wait.
    read: 20,
    //? Past a read's, so that a write still follows the read it goes by at once, as it does in a short chain.
    write: 50,
    //? Everyone else's writes wait for an open transaction, and another process gives up on its lock after 5 s.
    transaction: 100,
  };
  /** How long a caller goes on while others wait for their turn. */
  static readonly #shareMs = 2;
  //? An immediate on every pass would be one for every short request.
  static readonly #markEveryMs = 2;
  /** Tests only: every statement lets the others go first, as one that travels to a database server does. */
  static readonly #isInterleaved = process.env.NODE_ENV === "test" && process.env.AKAN_TEST_INTERLEAVE === "1";
  static readonly #callsAtMost = 1000;
  static readonly #pieceOf = 64;

  /** What `work` waits for before it runs, or `null` when it may run now. `isInTransaction` is asked only when it is late. */
  static before(work: LoopWork, isInTransaction?: () => boolean): Promise<void> | null {
    if (LoopTurn.#isInterleaved) return LoopTurn.#held((goOn) => setImmediate(() => setImmediate(goOn)));
    const now = performance.now();
    if (!loop.isMarked) {
      if (Math.abs(now - loop.since) >= LoopTurn.#markEveryMs) LoopTurn.#mark(now);
      return null;
    }
    const isShared = work === "read" && LoopTurn.#awaited > 0 && now - loop.resumedAt >= LoopTurn.#shareMs;
    if (!isShared && now - loop.since < LoopTurn.#limitMs[work]) return null;
    const isOpen = isInTransaction?.() ?? false;
    if (isOpen && now - loop.since < LoopTurn.#limitMs.transaction) return null;
    return LoopTurn.#held((goOn) => {
      if (isOpen && !loop.transactions.length) loop.ahead = loop.waiting.length;
      (isOpen ? loop.transactions : loop.waiting).push(goOn);
      if (loop.calls >= LoopTurn.#callsAtMost) return;
      loop.calls++;
      //? Twice: Bun runs an immediate asked for from a timer or a file read before it looks at its sockets again.
      setImmediate(() => setImmediate(LoopTurn.#resumeNext));
    });
  }

  /**
   * Resolves once nobody waits any more and `isBusy` is over, for whoever closes the database they asked. A caller that
   * goes on for longer than `withinMs` is left behind.
   */
  static async quiet(withinMs: number, isBusy: () => boolean = () => false) {
    for (const end = performance.now() + withinMs; performance.now() < end;)
      if (loop.held > 0) await new Promise<void>((resolve) => setImmediate(resolve));
      else if (isBusy()) await Bun.sleep(1);
      else return;
  }

  static #held(wait: (goOn: () => void) => void) {
    loop.held++;
    return new Promise<void>((resolve) =>
      wait(() => {
        loop.held--;
        resolve();
      }),
    );
  }

  /** `items.map(each)`, where a long list that was read already is waited for in between. */
  static map<Item, Mapped>(items: Item[], each: (item: Item) => Mapped, isInTransaction?: () => boolean) {
    if (items.length <= LoopTurn.#pieceOf) return items.map((item) => each(item));
    return LoopTurn.#mapInPieces(items, each, isInTransaction);
  }

  static async #mapInPieces<Item, Mapped>(
    items: Item[],
    each: (item: Item) => Mapped,
    isInTransaction?: () => boolean,
  ) {
    const mapped: Mapped[] = [];
    for (const item of items) {
      const turn = mapped.length % LoopTurn.#pieceOf ? null : LoopTurn.before("write", isInTransaction);
      if (turn) await turn;
      mapped.push(each(item));
    }
    return mapped;
  }

  static get #awaited() {
    return loop.waiting.length + loop.transactions.length;
  }

  static #mark(now: number) {
    loop.isMarked = true;
    loop.since = now;
    setImmediate(LoopTurn.#wentRound);
  }

  static readonly #wentRound = () => {
    loop.isMarked = false;
    if (LoopTurn.#awaited) LoopTurn.#mark(performance.now());
  };

  //? A call each, and not one for all: microtasks run out between two immediates, so whoever goes on gets as far as its
  //? next wait before another does, and what it does between two waits stays in one piece.
  static readonly #resumeNext = () => {
    const now = performance.now();
    const isSpent = now - loop.since >= LoopTurn.#limitMs.read;
    loop.resumedAt = now;
    const isAhead = !isSpent && loop.ahead > 0;
    const next = isAhead ? loop.waiting.shift() : loop.transactions.shift();
    if (isAhead) loop.ahead--;
    else if (next) loop.ahead = loop.waiting.length;
    (next ?? (isSpent ? undefined : loop.waiting.shift()))?.();
    if (LoopTurn.#awaited >= loop.calls) setImmediate(LoopTurn.#resumeNext);
    else loop.calls--;
  };
}
