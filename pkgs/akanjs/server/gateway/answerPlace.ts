import type { OpenRequestCaller, OpenRequests, OpenRequestTurn } from "./openRequests";

/** The place of one answer among the long ones: asked for once, held until the answer is over. */
export class AnswerPlace {
  //? Any shorter one costs no more than the open request it is.
  static readonly #shortBytes = 256 * 1024;

  readonly #places: OpenRequests;
  readonly #caller: OpenRequestCaller;
  #turn: OpenRequestTurn | null = null;

  constructor(places: OpenRequests, caller: OpenRequestCaller) {
    this.#places = places;
    this.#caller = caller;
  }

  /** Takes the place, or a turn at the next, once `bytes` make it a long one; why not, where as many wait as may. */
  claim(bytes: number): "limit" | "address" | null {
    if (this.#turn || bytes <= AnswerPlace.#shortBytes) return null;
    const turn = this.#places.queue(this.#caller);
    if (typeof turn === "string") return turn;
    this.#turn = turn;
    return null;
  }

  /** Waits for the place before more than `sentBytes` go out; why it cannot have one, if so. */
  async refusal(sentBytes: number): Promise<string | null> {
    if (this.claim(sentBytes)) return "as many long answers wait for a place as may";
    await this.#turn?.admission;
    return null;
  }

  over() {
    this.#turn?.leave();
  }
}
