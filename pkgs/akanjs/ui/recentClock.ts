const minuteMs = 60_000;

//* One timer for every `RecentTime` on the screen, so a list of them is drawn again at once. A label may count seconds
//* while its time is under a minute away, and only then does the timer run by the second.
export class RecentClock {
  static readonly #times = new Map<() => void, number>();
  static #timer: ReturnType<typeof setTimeout> | null = null;
  static #isFast = false;

  static follow(at: number, onTick: () => void): () => void {
    RecentClock.#times.set(onTick, at);
    if (!RecentClock.#timer || (!RecentClock.#isFast && RecentClock.#isNear(at))) RecentClock.#wait();
    return () => {
      RecentClock.#times.delete(onTick);
      if (!RecentClock.#times.size) RecentClock.#stop();
    };
  }

  static #isNear(at: number) {
    return Math.abs(Date.now() - at) < minuteMs;
  }

  static #wait() {
    RecentClock.#stop();
    if (!RecentClock.#times.size) return;
    RecentClock.#isFast = [...RecentClock.#times.values()].some((at) => RecentClock.#isNear(at));
    RecentClock.#timer = setTimeout(
      () => {
        for (const onTick of [...RecentClock.#times.keys()]) onTick();
        RecentClock.#wait();
      },
      RecentClock.#isFast ? 1000 : 10_000,
    );
  }

  static #stop() {
    if (RecentClock.#timer) clearTimeout(RecentClock.#timer);
    RecentClock.#timer = null;
  }
}
