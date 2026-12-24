interface HeldRedirect {
  guard: object;
  made: Promise<void>;
  make: () => void;
}

//? A guard may stop itself after its redirect with a promise that never settles.
const HOLD_LIMIT_MS = 3000;

/**
 * The route guards running in a CSR app. On the server a redirect throws, so nothing a guard does after it counts; here
 * it returns and the guard goes on. Its redirect is made once it has ended, and no other is taken until then: made
 * earlier, one the guard asks for late could not be told from one of the page it sent the visitor to. Throwing would
 * run the `catch` a guard has around its requests.
 */
export class RouteGuardRuns {
  static readonly #running = new Set<object>();
  static #held: HeldRedirect | null = null;

  static async run(guard: () => unknown): Promise<void> {
    const run = {};
    RouteGuardRuns.#running.add(run);
    try {
      await guard();
    } finally {
      RouteGuardRuns.#end(run);
    }
  }

  static get isHolding(): boolean {
    return RouteGuardRuns.#held !== null;
  }

  /** Makes a redirect's move at once, or when the guard started last has ended. */
  static redirect(move: () => void) {
    const guard = [...RouteGuardRuns.#running].at(-1);
    if (!guard) {
      move();
      return;
    }
    const limit = setTimeout(() => RouteGuardRuns.#end(guard), HOLD_LIMIT_MS);
    let make: () => void = () => undefined;
    const made = new Promise<void>((resolve) => {
      make = () => {
        clearTimeout(limit);
        move();
        resolve();
      };
    });
    RouteGuardRuns.#held = { guard, made, make };
  }

  /** Settles once no redirect is held. */
  static async redirected(): Promise<void> {
    await RouteGuardRuns.#held?.made;
  }

  static #end(run: object) {
    RouteGuardRuns.#running.delete(run);
    const held = RouteGuardRuns.#held;
    if (held?.guard !== run) return;
    RouteGuardRuns.#held = null;
    held.make();
  }
}
