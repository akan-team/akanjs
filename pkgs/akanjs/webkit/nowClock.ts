import { dayjs } from "akanjs/base";
import { startTransition } from "react";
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
  //? Past it the right time is worth more than the server's HTML of a part React has still not taken over.
  static readonly #graceMs = 5_000;
  static readonly #followed = new Set<NowClock>();
  static #timer: ReturnType<typeof setTimeout> | undefined;
  static #wakesAt = Number.POSITIVE_INFINITY;

  #first: number | undefined;
  #at = 0;
  #heldUntil: number | undefined;
  #everyMs = Number.POSITIVE_INFINITY;
  #turnsAt = 0;
  #turn: (at: number) => void = () => undefined;

  readonly first = (): number => {
    this.#first ??= this.#at = Date.now();
    return this.#first;
  };

  /** The moment of the document, on the server and in the browser that takes its HTML over. */
  readonly drawn = (): number => {
    this.#heldUntil = Number.POSITIVE_INFINITY;
    this.#first ??=
      globalThis.__AKAN_DRAWN_AT__ ?? globalThis.__AKAN_REQUEST_STORAGE__?.getStore()?.drawnAt ?? Date.now();
    return this.#first;
  };

  shown(at: number) {
    if (this.#heldUntil && at === this.#at) this.#heldUntil = Number.POSITIVE_INFINITY;
  }

  follow(turn: (at: number) => void, everyMs = Number.POSITIVE_INFINITY): () => void {
    this.#turn = turn;
    this.#everyMs = everyMs > 0 ? everyMs : Number.POSITIVE_INFINITY;
    this.#turnsAt = this.#turnAfter(this.#at);
    this.#catchUp(Date.now());
    if (!NowClock.#followed.size) document.addEventListener("visibilitychange", NowClock.#turnAll);
    NowClock.#followed.add(this);
    NowClock.#wait(this.#dueAt);
    return () => {
      NowClock.#followed.delete(this);
      if (NowClock.#followed.size) return;
      NowClock.#stop();
      document.removeEventListener("visibilitychange", NowClock.#turnAll);
    };
  }

  get #dueAt() {
    return Math.min(this.#turnsAt, this.#heldUntil ?? Number.POSITIVE_INFINITY);
  }

  #turnAfter(at: number): number {
    const now = dayjs(at);
    const day = now.startOf("day");
    const midnight = day.add(1, "day").startOf("day").valueOf();
    const turns = Math.floor(now.diff(day) / this.#everyMs) + 1;
    return Math.min(day.valueOf() + turns * this.#everyMs, midnight);
  }

  #catchUp(now: number) {
    if (now >= this.#at && now < this.#dueAt) return;
    this.#at = now;
    this.#turnsAt = this.#turnAfter(now);
    //? Urgent, a step makes React drop the server's HTML of a part whose code or data is still on its way. A transition
    //? waits for the part, but for an async action or a navigation as well: a clock held past the grace has no more.
    if (this.#heldUntil && now < this.#heldUntil) {
      this.#heldUntil = Math.min(this.#heldUntil, now + NowClock.#graceMs);
      startTransition(() => this.#turn(now));
    } else {
      this.#heldUntil = undefined;
      this.#turn(now);
    }
  }

  static readonly #turnAll = () => {
    NowClock.#stop();
    if (document.visibilityState === "hidden") return;
    const now = Date.now();
    let next = Number.POSITIVE_INFINITY;
    for (const clock of NowClock.#followed) {
      clock.#catchUp(now);
      next = Math.min(next, clock.#dueAt);
    }
    NowClock.#wait(next);
  };

  //? Set anew for each that joins: after a sleep the timer that runs is later than the time it was set for.
  static #wait(until: number) {
    const now = Date.now();
    const wakesAt = Math.min(until, NowClock.#wakesAt, now + NowClock.#longestMs);
    NowClock.#stop();
    if (document.visibilityState === "hidden") return;
    NowClock.#wakesAt = wakesAt;
    NowClock.#timer = setTimeout(NowClock.#turnAll, Math.max(wakesAt - now, 1));
  }

  static #stop() {
    clearTimeout(NowClock.#timer);
    NowClock.#wakesAt = Number.POSITIVE_INFINITY;
  }
}
