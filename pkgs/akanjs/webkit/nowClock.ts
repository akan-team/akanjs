import { type Dayjs, dayjs } from "akanjs/base";
import type {} from "../fetch/requestStorage";

declare global {
  /** When the server drew the document's HTML, in milliseconds. */
  var __AKAN_DRAWN_AT__: number | undefined;
}

//* What one `useNow` answers. One timer turns all of them, and none runs while nobody sees the page. Turns are counted
//* from midnight, so a minute's falls on the minute and the day's is always one of them.
export class NowClock {
  //? A timer stands still while the machine sleeps, and the machine's own clock may be set.
  static readonly #longestMs = 60_000;
  static readonly #followed = new Set<NowClock>();
  static #timer: ReturnType<typeof setTimeout> | undefined;
  static #wakesAt = Number.POSITIVE_INFINITY;

  #now: Dayjs | undefined;
  #drawn: Dayjs | undefined;
  #everyMs = Number.POSITIVE_INFINITY;
  #turnsAt = 0;
  #onTurn: () => void = () => undefined;

  readonly now = (): Dayjs => {
    this.#now ??= dayjs();
    return this.#now;
  };

  /** The moment of the document, on the server and in the browser that takes its HTML over. */
  readonly drawn = (): Dayjs => {
    this.#drawn ??= dayjs(globalThis.__AKAN_DRAWN_AT__ ?? globalThis.__AKAN_REQUEST_STORAGE__?.getStore()?.drawnAt);
    return this.#drawn;
  };

  follow(onTurn: () => void, everyMs = Number.POSITIVE_INFINITY): () => void {
    this.#onTurn = onTurn;
    this.#everyMs = everyMs > 0 ? everyMs : Number.POSITIVE_INFINITY;
    this.#turnsAt = this.#turnAfter(this.now());
    this.#catchUp(dayjs());
    if (!NowClock.#followed.size) document.addEventListener("visibilitychange", NowClock.#turn);
    NowClock.#followed.add(this);
    NowClock.#wait(this.#turnsAt);
    return () => {
      NowClock.#followed.delete(this);
      if (NowClock.#followed.size) return;
      NowClock.#stop();
      document.removeEventListener("visibilitychange", NowClock.#turn);
    };
  }

  #turnAfter(now: Dayjs): number {
    const day = now.startOf("day");
    const midnight = day.add(1, "day").startOf("day").valueOf();
    const turns = Math.floor(now.diff(day) / this.#everyMs) + 1;
    return Math.min(day.valueOf() + turns * this.#everyMs, midnight);
  }

  #catchUp(now: Dayjs) {
    const at = now.valueOf();
    if (at >= this.now().valueOf() && at < this.#turnsAt) return;
    this.#now = now;
    this.#turnsAt = this.#turnAfter(now);
    this.#onTurn();
  }

  static readonly #turn = () => {
    NowClock.#stop();
    if (document.visibilityState === "hidden") return;
    const now = dayjs();
    let next = Number.POSITIVE_INFINITY;
    for (const clock of NowClock.#followed) {
      clock.#catchUp(now);
      next = Math.min(next, clock.#turnsAt);
    }
    NowClock.#wait(next);
  };

  static #wait(until: number) {
    if (until >= NowClock.#wakesAt || document.visibilityState === "hidden") return;
    NowClock.#stop();
    const waitMs = Math.min(Math.max(until - Date.now(), 1), NowClock.#longestMs);
    NowClock.#wakesAt = Date.now() + waitMs;
    NowClock.#timer = setTimeout(NowClock.#turn, waitMs);
  }

  static #stop() {
    clearTimeout(NowClock.#timer);
    NowClock.#wakesAt = Number.POSITIVE_INFINITY;
  }
}
