interface Slot {
  since: number;
  /** `null` while the value is still worked on. */
  send: (() => void) | null;
  passed?: () => void;
  isPassed: boolean;
  timer?: ReturnType<typeof setTimeout>;
}

/** Sends what one key was given in the order it was given, though the work on a value may end in another. */
export class SendOrder {
  //? Work that never ends would hold its key for good, so past this the values behind it go ahead of it.
  static readonly #holdMs = 10_000;
  readonly #lanes = new Map<string, Slot[]>();

  /**
   * Settles once the value went out. `passed` runs in its place when the values behind it went ahead, and the value is
   * dropped; without `passed` it is sent late, whenever it is ready.
   */
  async send<T>(key: string, work: Promise<T>, send: (value: T) => void, passed?: () => void): Promise<void> {
    const settled = Promise.withResolvers<void>();
    const settling = (run: () => void) => () => {
      try {
        run();
        settled.resolve();
      } catch (error) {
        settled.reject(error);
      }
    };
    const slot: Slot = {
      since: performance.now(),
      send: null,
      passed: passed && settling(passed),
      isPassed: false,
    };
    const lane = this.#lanes.get(key) ?? [];
    this.#lanes.set(key, lane);
    lane.push(slot);
    this.#run(key);
    work.then(
      (value) => {
        slot.send = settling(() => send(value));
        if (!slot.isPassed) this.#run(key);
        else if (!passed) slot.send();
      },
      (error: unknown) => {
        settled.reject(error);
        slot.send = () => undefined;
        this.#run(key);
      },
    );
    await settled.promise;
  }

  #run(key: string) {
    const lane = this.#lanes.get(key);
    if (!lane) return;
    for (let head = lane[0]; head; head = lane[0]) {
      if (!head.send) {
        if (lane.length === 1 || this.#holds(key, head)) return;
        head.isPassed = true;
      }
      clearTimeout(head.timer);
      lane.shift();
      if (head.isPassed) head.passed?.();
      else head.send?.();
    }
    if (this.#lanes.get(key) === lane) this.#lanes.delete(key);
  }

  #holds(key: string, head: Slot) {
    const left = head.since + SendOrder.#holdMs - performance.now();
    if (left <= 0) return false;
    head.timer ??= setTimeout(() => {
      head.timer = undefined;
      this.#run(key);
    }, left);
    return true;
  }
}
