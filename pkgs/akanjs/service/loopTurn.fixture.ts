import { type Mock, spyOn } from "bun:test";

/** A clock only the test moves, so a busy machine neither makes a stretch longer nor makes a caller wait sooner. */
export class LoopClock {
  static #now = 0;
  static #step = 0;
  static #spy: Mock<() => number> | null = null;

  static async start({ step = 0 } = {}) {
    LoopClock.#now = Math.max(LoopClock.#now, performance.now()) + 1000;
    LoopClock.#step = step;
    LoopClock.#spy ??= spyOn(performance, "now").mockImplementation(() => (LoopClock.#now += LoopClock.#step));
    await LoopClock.goRound();
  }

  static stop() {
    LoopClock.#spy?.mockRestore();
    LoopClock.#spy = null;
  }

  static hold(ms: number) {
    LoopClock.#now += ms;
  }

  static async goRound() {
    for (let round = 0; round < 3; round++) await new Promise<void>((resolve) => setImmediate(resolve));
  }

  /** How often the loop went round while `work` ran. */
  static async roundsDuring(work: () => unknown) {
    let rounds = 0;
    let isOver = false;
    const goOn = () => {
      if (isOver) return;
      rounds++;
      setImmediate(goOn);
    };
    setImmediate(goOn);
    await work();
    isOver = true;
    return rounds;
  }
}
