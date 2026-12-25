import type { FetchPolicy } from "akanjs/common";
import { untilAnswered } from "./untilAnswered";

//* For an `untilAnswered` read whose subject can change while it waits: the next one ends the one before, unanswered.
export class LatestRead {
  #waiting = new AbortController();

  next() {
    this.end();
    this.#waiting = new AbortController();
    return { ...untilAnswered, signal: this.#waiting.signal } satisfies FetchPolicy;
  }

  end() {
    this.#waiting.abort();
  }
}
